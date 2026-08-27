/* =========================================================================
 * force-mobile — service worker. The authority for all state.
 *
 * Scope model
 * -----------
 *   tab    the default. Enabling on one tab affects that tab only — not
 *          another tab of the same site. Backed by sessionStorage (tab +
 *          origin scoped) and DNR *session* rules conditioned on tabIds.
 *   site   opt-in. Every tab of that site, now and later. Backed by
 *          localStorage and DNR *dynamic* rules.
 *
 * The device profile belongs to the scope, not to the extension: two tabs can
 * be two different phones at once. `settings.profile` is only the default
 * applied to newly enabled scopes.
 *
 * Permissions are optional and requested per site on first use.
 *
 * Every entry point funnels through one serialized queue: Chrome fires
 * onInstalled/onStartup and cold-starts this worker independently, and two
 * concurrent updateDynamicRules() calls each see zero existing rules and both
 * try to add the same id.
 * ========================================================================= */
importScripts('config.js', 'validate.js');

const KEY = '__force_mobile__';
const MAIN_SCRIPT_ID = 'force-mobile-core';
const SYNC_SCRIPT_ID = 'force-mobile-sync';
const PENDING_TTL_MS = 2 * 60 * 1000;
const USER_SCRIPT_PREFIX = 'fm-user-';

const RESOURCE_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font',
  'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other',
];

// Crown gold when armed, beaten-monitor slate when not.
const COLOR = { on: '#F2C21A', off: '#8494AD' };

const CFG = globalThis.FORCE_MOBILE_CONFIG;
const { fromCustom } = globalThis.FORCE_MOBILE_PROFILE_FACTORY;
const { normalizeHost } = globalThis.FORCE_MOBILE_VALIDATE;

const patternsFor = (host) => [`*://${host}/*`, `*://*.${host}/*`];
const hostOf = (url) => {
  try { return normalizeHost(new URL(url || '').hostname); } catch { return ''; }
};

/* -- serialized task queue ------------------------------------------------ */
let queue = Promise.resolve();
const serialize = (task) => (queue = queue.then(task).catch((err) => {
  console.error('[force-mobile]', err);
}));

/* -- persisted state ------------------------------------------------------ */
async function getState() {
  const s = await chrome.storage.local.get(
    ['settings', 'remembered', 'ruleIds', 'custom', 'scripts']);

  // v2 stored `remembered` as a bare array of hosts, before profiles were
  // per-scope. Carry those over rather than dropping them.
  let remembered = s.remembered || {};
  if (Array.isArray(remembered)) {
    remembered = Object.fromEntries(remembered.map((h) => [h, {}]));
  }

  return {
    settings: {
      profile: s.settings?.profile ?? CFG.defaults.profile,
      autoReload: s.settings?.autoReload ?? CFG.defaults.autoReload,
      options: { ...CFG.defaults.options, ...(s.settings?.options || {}) },
    },
    remembered,
    ruleIds: s.ruleIds || {},
    custom: Array.isArray(s.custom) ? s.custom : [],
    scripts: Array.isArray(s.scripts) ? s.scripts : [],
  };
}

async function getTabs() {
  const s = await chrome.storage.session.get('tabs');
  return s.tabs || {};
}
const setTabs = (tabs) => chrome.storage.session.set({ tabs });

/* -- profiles ------------------------------------------------------------- */
async function profileMap() {
  const { custom } = await getState();
  const map = { ...CFG.profiles };
  for (const spec of custom) map[spec.id] = fromCustom(spec);
  return map;
}

async function resolveProfile(key) {
  const map = await profileMap();
  return map[key] || map[CFG.defaults.profile] || Object.values(map)[0];
}

const profileList = (map) =>
  Object.entries(map).map(([id, p]) => ({ id, label: p.label, custom: id.startsWith('custom:') }));

/* -- payload -------------------------------------------------------------- */
async function buildPayload(profileKey, scope) {
  const { settings } = await getState();
  const p = await resolveProfile(profileKey);
  return {
    v: 3, on: true, scope,
    label: p.label, ua: p.ua, platform: p.platform, vendor: p.vendor,
    maxTouchPoints: p.maxTouchPoints, uaData: p.uaData,
    screen: p.screen, hardware: p.hardware,
    options: settings.options,
  };
}

/* Writes or clears the payload in a tab's page storage. Content scripts share
   the page's DOM storage, so this needs no MAIN-world access. */
async function writePayload(tabId, store, json) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (key, area, value) => {
      try {
        if (value === null) window[area].removeItem(key);
        else window[area].setItem(key, value);
      } catch {}
    },
    args: [KEY, store, json],
  }).catch(() => { /* tab gone, or a page we may not script */ });
}

/* -- host permissions ----------------------------------------------------- */
async function grantedHosts() {
  const { origins = [] } = await chrome.permissions.getAll();
  const hosts = new Set();
  for (const o of origins) {
    const h = normalizeHost(o.replace(/^\*:\/\/(\*\.)?/, '').replace(/\/\*$/, ''));
    if (h) hosts.add(h);
  }
  return [...hosts];
}

const isGranted = (host) =>
  chrome.permissions.contains({ origins: patternsFor(host) }).catch(() => false);

/* -- content script registration ------------------------------------------ */
async function syncRegistrations() {
  const matches = (await grantedHosts()).flatMap(patternsFor);

  const existing = await chrome.scripting
    .getRegisteredContentScripts({ ids: [MAIN_SCRIPT_ID, SYNC_SCRIPT_ID] })
    .catch(() => []);
  if (existing.length) {
    await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  }
  if (!matches.length) return;

  await chrome.scripting.registerContentScripts([
    {
      id: MAIN_SCRIPT_ID,
      matches,
      js: ['core.js'],
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
      // Re-registered on every worker start; persisting would only create
      // duplicate-id conflicts to clean up.
      persistAcrossSessions: false,
    },
    {
      id: SYNC_SCRIPT_ID,
      matches,
      js: ['sync.js'],
      runAt: 'document_start',
      allFrames: false,
      persistAcrossSessions: false,
    },
  ]);
}

/* -- user scripts ---------------------------------------------------------
 * Registered through chrome.userScripts rather than injected as page code,
 * because a page's own CSP blocks eval in the MAIN world — which would fail on
 * exactly the hardened sites this is most useful on.
 *
 * Registration is origin-scoped, so the same page-storage payload that gates
 * core.js gates these too. The wrapper also waits for the overrides to be in
 * place, so user code never races them.
 * ------------------------------------------------------------------------ */
const userScriptsAvailable = () => Boolean(chrome.userScripts);

const wrapUserCode = (code) => `(() => {
  var __gate = false;
  try {
    var __raw = sessionStorage.getItem(${JSON.stringify(KEY)})
             || localStorage.getItem(${JSON.stringify(KEY)});
    var __p = __raw && JSON.parse(__raw);
    __gate = !!(__p && __p.on);
  } catch (e) { __gate = false; }
  if (!__gate) return;

  var __run = function () {
    try {
${code}
    } catch (e) {
      console.error('[force-mobile] user script failed:', e);
    }
  };

  if (window.__forceMobileApplied) __run();
  else document.addEventListener('forcemobile:ready', __run, { once: true });
})();`;

async function syncUserScripts() {
  if (!userScriptsAvailable()) return;

  try { await chrome.userScripts.unregister(); } catch { /* nothing registered */ }

  const granted = await grantedHosts();
  const { scripts } = await getState();

  const regs = [];
  for (const script of scripts) {
    if (!script.enabled) continue;
    const hosts = script.hosts?.length
      ? script.hosts.filter((h) => granted.includes(h))
      : granted;
    if (!hosts.length) continue;
    regs.push({
      id: USER_SCRIPT_PREFIX + script.id,
      matches: hosts.flatMap(patternsFor),
      js: [{ code: wrapUserCode(script.code || '') }],
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: false,
    });
  }
  if (regs.length) await chrome.userScripts.register(regs);
}

/* -- header rules --------------------------------------------------------- */
async function headerActionFor(profileKey) {
  const p = await resolveProfile(profileKey);
  return {
    type: 'modifyHeaders',
    requestHeaders: [
      { header: 'user-agent', operation: 'set', value: p.ua },
      ...(p.headers || []),
    ],
  };
}

/* Per-tab: session rules keyed by tabId (tabIds conditions are session-only).
   Each tab gets its own profile's headers. */
async function syncSessionRules() {
  const tabs = await getTabs();
  const existing = await chrome.declarativeNetRequest.getSessionRules();

  const addRules = [];
  for (const [tabId, t] of Object.entries(tabs)) {
    if (!t.on) continue;
    addRules.push({
      id: Number(tabId),
      priority: 2, // above any site rule for the same request
      action: await headerActionFor(t.profile),
      condition: {
        tabIds: [Number(tabId)],
        requestDomains: [t.host],
        resourceTypes: RESOURCE_TYPES,
      },
    });
  }

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules,
  });
}

/* Remembered sites: dynamic rules, no tab condition. */
async function syncDynamicRules() {
  const { remembered, ruleIds } = await getState();

  let next = Math.max(0, ...Object.values(ruleIds)) + 1;
  const ids = { ...ruleIds };
  for (const host of Object.keys(remembered)) if (!ids[host]) ids[host] = next++;
  await chrome.storage.local.set({ ruleIds: ids });

  const addRules = [];
  for (const [host, entry] of Object.entries(remembered)) {
    addRules.push({
      id: ids[host],
      priority: 1,
      action: await headerActionFor(entry.profile),
      condition: { requestDomains: [host], resourceTypes: RESOURCE_TYPES },
    });
  }

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules,
  });
}

/* -- toolbar badge -------------------------------------------------------- */
async function paintTab(tabId, url) {
  const { remembered } = await getState();
  const tabs = await getTabs();
  const host = hostOf(url);

  const perTab = tabs[tabId]?.on && tabs[tabId]?.host === host;
  const site = Boolean(host && remembered[host]);
  const on = Boolean(perTab || site);

  const icons = (state) => Object.fromEntries(
    [16, 32, 48, 128].map((s) => [s, `icons/icon-${state}-${s}.png`])
  );

  await Promise.all([
    chrome.action.setBadgeText({ tabId, text: on ? (perTab ? 'TAB' : 'SITE') : '' }),
    chrome.action.setBadgeBackgroundColor({ tabId, color: on ? COLOR.on : COLOR.off }),
    // Gold needs dark text; the slate off-state needs light.
    chrome.action.setBadgeTextColor({ tabId, color: on ? '#0E1626' : '#FFFFFF' }).catch(() => {}),
    chrome.action.setIcon({ tabId, path: icons(on ? 'on' : 'off') }).catch(() => {}),
  ]).catch(() => {});
}

const repaintActive = () => chrome.tabs.query({ active: true })
  .then((list) => Promise.all(list.map((t) => paintTab(t.id, t.url))))
  .catch(() => {});

/* -- operations ----------------------------------------------------------- */
async function setTabEnabled(tabId, url, on, profileKey) {
  const host = hostOf(url);
  if (!host) return;
  const { settings } = await getState();
  const profile = profileKey || settings.profile;

  const tabs = await getTabs();
  if (on) tabs[tabId] = { host, on: true, profile };
  else delete tabs[tabId];
  await setTabs(tabs);

  await writePayload(
    tabId, 'sessionStorage',
    on ? JSON.stringify(await buildPayload(profile, 'this tab')) : null
  );
  await syncSessionRules();
  await paintTab(tabId, url);
}

async function setSiteEnabled(host, on, profileKey, tabId) {
  const { settings, remembered } = await getState();
  const next = { ...remembered };
  if (on) next[host] = { profile: profileKey || remembered[host]?.profile || settings.profile };
  else delete next[host];
  await chrome.storage.local.set({ remembered: next });
  await syncDynamicRules();

  if (tabId != null) {
    await writePayload(
      tabId, 'localStorage',
      on ? JSON.stringify(await buildPayload(next[host].profile, 'this site')) : null
    );
  }
}

/* -- pending intent -------------------------------------------------------
 * Chrome tears the popup down when it shows a permission prompt, so the
 * request's promise never resolves there and the toggle is lost. The popup
 * records what it was about to do BEFORE asking; permissions.onAdded then
 * finishes the job even though the popup is gone.
 * ------------------------------------------------------------------------ */
const clearPending = () => chrome.storage.session.remove('pending');

async function applyPending() {
  const { pending } = await chrome.storage.session.get('pending');
  if (!pending) return false;

  if (Date.now() - pending.ts > PENDING_TTL_MS) { await clearPending(); return false; }
  if (!(await isGranted(pending.host))) return false;   // prompt still open, or denied

  const tab = await chrome.tabs.get(pending.tabId).catch(() => null);
  if (!tab || hostOf(tab.url) !== pending.host) { await clearPending(); return false; }

  if (pending.scope === 'site') {
    await setSiteEnabled(pending.host, true, pending.profile, tab.id);
  } else {
    await setTabEnabled(tab.id, tab.url, true, pending.profile);
  }
  await clearPending();
  const { settings } = await getState();
  if (settings.autoReload) await chrome.tabs.reload(tab.id).catch(() => {});
  await paintTab(tab.id, tab.url);
  return true;
}

/* -- settings changes ----------------------------------------------------- */
/* Global signal options are shared, so push them into every live scope. The
   profile is per-scope and deliberately not touched here. */
async function refreshOpenTabs() {
  const { remembered } = await getState();
  const tabs = await getTabs();

  for (const tab of await chrome.tabs.query({}).catch(() => [])) {
    const host = hostOf(tab.url);
    if (!host) continue;
    if (remembered[host]) {
      await writePayload(tab.id, 'localStorage',
        JSON.stringify(await buildPayload(remembered[host].profile, 'this site')));
    }
    if (tabs[tab.id]?.on) {
      await writePayload(tab.id, 'sessionStorage',
        JSON.stringify(await buildPayload(tabs[tab.id].profile, 'this tab')));
    }
  }
}

/* -- lifecycle ------------------------------------------------------------ */
async function init() {
  await syncRegistrations();
  await syncUserScripts();
  await syncDynamicRules();
  await syncSessionRules();
  await repaintActive();
}

chrome.runtime.onInstalled.addListener(() => serialize(init));
chrome.runtime.onStartup.addListener(() => serialize(init));
serialize(init);

chrome.permissions.onAdded.addListener(() => serialize(async () => {
  await syncRegistrations();
  await syncUserScripts();
  await applyPending();
  await repaintActive();
}));
chrome.permissions.onRemoved.addListener(() => serialize(async () => {
  await syncRegistrations();
  await syncUserScripts();
  await repaintActive();
}));

chrome.tabs.onRemoved.addListener((tabId) => serialize(async () => {
  const tabs = await getTabs();
  if (!tabs[tabId]) return;
  delete tabs[tabId];
  await setTabs(tabs);
  await syncSessionRules();
}));

chrome.tabs.onActivated.addListener(({ tabId }) => serialize(async () => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab) await paintTab(tab.id, tab.url);
}));

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  serialize(async () => {
    // A tab navigated away from the host it was enabled for: the per-tab
    // switch does not follow it. sessionStorage and the requestDomains
    // condition already stop applying; this clears our bookkeeping.
    const tabs = await getTabs();
    if (tabs[tabId] && tabs[tabId].host !== hostOf(tab.url)) {
      delete tabs[tabId];
      await setTabs(tabs);
      await syncSessionRules();
    }
    await paintTab(tabId, tab.url);
  });
});

/* -- messages ------------------------------------------------------------- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  serialize(async () => {
    const { settings, remembered, custom, scripts } = await getState();
    const map = await profileMap();

    switch (msg?.type) {
      /* From sync.js, in the page. */
      case 'payload': {
        const host = hostOf(msg.origin);
        const entry = remembered[host];
        sendResponse({
          remembered: Boolean(entry),
          autoReload: settings.autoReload,
          payload: entry ? await buildPayload(entry.profile, 'this site') : null,
        });
        break;
      }

      /* From the popup. */
      case 'state': {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const host = hostOf(tab?.url);
        const tabs = await getTabs();
        const tabEntry = tabs[tab?.id];
        const tabOn = Boolean(tabEntry?.on && tabEntry.host === host);
        const siteOn = Boolean(host && remembered[host]);
        sendResponse({
          tabId: tab?.id ?? null,
          host,
          scriptable: Boolean(host),
          granted: host ? await isGranted(host) : false,
          tabOn, siteOn,
          scope: siteOn ? 'site' : 'tab',
          profile: (siteOn ? remembered[host].profile : tabEntry?.profile) || settings.profile,
          settings,
          profiles: profileList(map),
        });
        break;
      }

      case 'setPending': {
        await chrome.storage.session.set({ pending: { ...msg.intent, ts: Date.now() } });
        sendResponse({ ok: true });
        break;
      }
      case 'applyPending': { sendResponse({ applied: await applyPending() }); break; }
      case 'clearPending': { await clearPending(); sendResponse({ ok: true }); break; }

      case 'apply': {
        // Set the full desired state for the active tab in one call.
        const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
        if (!tab) { sendResponse({ ok: false }); break; }
        const host = hostOf(tab.url);

        if (msg.scope === 'site') {
          await setTabEnabled(tab.id, tab.url, false);
          await setSiteEnabled(host, msg.on, msg.profile, tab.id);
        } else {
          await setSiteEnabled(host, false, null, tab.id);
          await setTabEnabled(tab.id, tab.url, msg.on, msg.profile);
        }
        await paintTab(tab.id, tab.url);
        if (settings.autoReload) await chrome.tabs.reload(tab.id).catch(() => {});
        sendResponse({ ok: true, reloaded: settings.autoReload });
        break;
      }

      case 'setSettings': {
        await chrome.storage.local.set({
          settings: {
            profile: msg.settings.profile ?? settings.profile,
            autoReload: msg.settings.autoReload ?? settings.autoReload,
            options: { ...CFG.defaults.options, ...(msg.settings.options || {}) },
          },
        });
        await refreshOpenTabs();
        sendResponse({ ok: true });
        break;
      }

      case 'options': {
        sendResponse({
          settings, custom, scripts,
          userScripts: userScriptsAvailable(),
          remembered: Object.entries(remembered).map(([host, e]) => ({
            host, profile: e.profile || settings.profile,
          })),
          granted: await grantedHosts(),
          profiles: profileList(map),
        });
        break;
      }

      case 'saveCustom': {
        const list = custom.filter((c) => c.id !== msg.spec.id);
        list.push(msg.spec);
        await chrome.storage.local.set({ custom: list });
        await syncDynamicRules();
        await syncSessionRules();
        await refreshOpenTabs();
        sendResponse({ ok: true });
        break;
      }

      case 'deleteCustom': {
        await chrome.storage.local.set({ custom: custom.filter((c) => c.id !== msg.id) });
        // Anything still pointing at it falls back to the default profile.
        await syncDynamicRules();
        await syncSessionRules();
        sendResponse({ ok: true });
        break;
      }

      case 'addSite': {
        // Adding an always-on site straight from the options page. The page
        // requests the host permission itself before sending this.
        await setSiteEnabled(msg.host, true, msg.profile);
        await syncRegistrations();
        await syncUserScripts();
        sendResponse({ ok: true });
        break;
      }

      case 'saveScript': {
        const list = scripts.filter((s) => s.id !== msg.script.id);
        list.push(msg.script);
        await chrome.storage.local.set({ scripts: list });
        await syncUserScripts();
        sendResponse({ ok: true, registered: userScriptsAvailable() });
        break;
      }

      case 'deleteScript': {
        await chrome.storage.local.set({ scripts: scripts.filter((s) => s.id !== msg.id) });
        await syncUserScripts();
        sendResponse({ ok: true });
        break;
      }

      case 'toggleScript': {
        await chrome.storage.local.set({
          scripts: scripts.map((s) => (s.id === msg.id ? { ...s, enabled: msg.enabled } : s)),
        });
        await syncUserScripts();
        sendResponse({ ok: true });
        break;
      }

      case 'setSiteProfile': {
        await setSiteEnabled(msg.host, true, msg.profile);
        sendResponse({ ok: true });
        break;
      }

      case 'forget': {
        await setSiteEnabled(msg.host, false);
        sendResponse({ ok: true });
        break;
      }

      case 'revoke': {
        await setSiteEnabled(msg.host, false);
        await chrome.permissions.remove({ origins: patternsFor(msg.host) }).catch(() => {});
        await syncRegistrations();
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: 'unknown message' });
    }
  });
  return true; // responding asynchronously
});
