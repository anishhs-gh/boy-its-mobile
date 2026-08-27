/* force-mobile — per-site controls. */
const $ = (id) => document.getElementById(id);
const { normalizeHost } = globalThis.FORCE_MOBILE_VALIDATE;
const patternsFor = (host) => [`*://${host}/*`, `*://*.${host}/*`];
const OPTION_IDS = ['spoofScreen', 'spoofHardware', 'verbose'];

const send = (msg) => chrome.runtime.sendMessage(msg);
let state = null;

function setHint(text, warn = false) {
  $('hint').textContent = text || '';
  $('hint').classList.toggle('warn', warn);
}

async function render() {
  state = await send({ type: 'state' });

  if (!state?.scriptable) {
    $('site').textContent = 'Not a web page';
    $('sub').textContent = 'Open a site to use this';
    for (const el of document.querySelectorAll('input, select')) el.disabled = true;
    return;
  }

  const on = state.tabOn || state.siteOn;
  $('site').textContent = state.host;
  $('sub').textContent = state.siteOn ? 'on for every tab of this site'
    : state.tabOn ? 'on for this tab' : 'off';

  $('power').checked = on;
  $('scopeTab').checked = state.scope !== 'site';
  $('scopeSite').checked = state.scope === 'site';
  $('scopeNote').textContent = state.scope === 'site'
    ? 'Every tab of this site, now and later'
    : 'This tab only — other tabs stay desktop';
  for (const el of [$('scopeTab'), $('scopeSite')]) el.disabled = !on;

  const sel = $('profile');
  sel.innerHTML = '';
  for (const p of state.profiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.custom ? `${p.label} (custom)` : p.label;
    sel.append(opt);
  }
  sel.value = state.profile;

  for (const id of OPTION_IDS) $(id).checked = Boolean(state.settings.options[id]);
  $('autoReload').checked = state.settings.autoReload !== false;

  $('footNote').textContent = !on ? ''
    : state.settings.autoReload !== false ? 'changes reload the tab'
    : 'reload by hand to apply';
  setHint(state.granted ? '' : 'Chrome will ask for access to this site.');
}

const currentScope = () => ($('scopeSite').checked ? 'site' : 'tab');

/* Chrome tears this popup down when it shows the permission prompt, so the
   request below may never resolve here. Record the intent first — the service
   worker finishes the job on permissions.onAdded either way. */
async function ensurePermission(intent) {
  if (state.granted) return true;
  await send({ type: 'setPending', intent });
  const ok = await chrome.permissions.request({ origins: patternsFor(state.host) })
    .catch(() => false);
  if (!ok) await send({ type: 'clearPending' });
  return ok;
}

async function apply({ on, scope, profile }) {
  const intent = { host: state.host, tabId: state.tabId, scope, profile };

  if (on && !(await ensurePermission(intent))) {
    setHint('Access denied, so nothing was changed.', true);
    await render();
    return;
  }
  if (on && !state.granted) {
    // Permission was just granted and we are somehow still alive.
    await send({ type: 'applyPending' });
    window.close();
    return;
  }

  const res = await send({ type: 'apply', tabId: state.tabId, on, scope, profile });
  if (res?.reloaded) {
    window.close();
  } else {
    // Auto-reload is off, so nothing has changed on screen yet — stay open and
    // say so rather than closing on what looks like a no-op.
    await render();
    setHint('Saved. Reload the page to apply.');
  }
}

$('power').addEventListener('change', (e) =>
  apply({ on: e.target.checked, scope: currentScope(), profile: $('profile').value }));

for (const el of [$('scopeTab'), $('scopeSite')]) {
  el.addEventListener('change', () =>
    apply({ on: true, scope: currentScope(), profile: $('profile').value }));
}

$('profile').addEventListener('change', async (e) => {
  if ($('power').checked) {
    await apply({ on: true, scope: currentScope(), profile: e.target.value });
  } else {
    // Nothing is enabled here — remember it as the default for next time.
    await send({ type: 'setSettings', settings: { profile: e.target.value } });
    await render();
    setHint('Saved as the default device.');
  }
});

for (const id of OPTION_IDS) {
  $(id).addEventListener('change', async () => {
    await send({
      type: 'setSettings',
      settings: {
        options: Object.fromEntries(OPTION_IDS.map((k) => [k, $(k).checked])),
      },
    });
    setHint('Saved. Reload the page to see it apply.');
  });
}

$('autoReload').addEventListener('change', async (e) => {
  await send({ type: 'setSettings', settings: { autoReload: e.target.checked } });
  await render();
});

$('opts').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('about').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('about.html') });
});

render();
