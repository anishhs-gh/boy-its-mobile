/* Boy, It's Mobile — settings. */
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
const OPTION_IDS = ['spoofScreen', 'spoofHardware', 'verbose'];
const BUILT_IN = globalThis.FORCE_MOBILE_CONFIG.profiles;
const { normalizeHost } = globalThis.FORCE_MOBILE_VALIDATE;
const patternsFor = (host) => [`*://${host}/*`, `*://*.${host}/*`];

let data = null;
let editing = null;       // custom device spec open in the editor
let editingScript = null; // user script open in the editor

/* -- small helpers -------------------------------------------------------- */
function fillProfileSelect(sel, profiles, value) {
  sel.innerHTML = '';
  for (const p of profiles) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.custom ? `${p.label} (custom)` : p.label;
    sel.append(opt);
  }
  if (value) sel.value = value;
}

function button(label, className, onClick) {
  const b = document.createElement('button');
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function listRow(text, controls) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.className = 'grow';
  if (typeof text === 'string') {
    const code = document.createElement('code');
    code.textContent = text;
    span.append(code);
  } else span.append(text);
  li.append(span, ...controls);
  return li;
}

function emptyRow(el, text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  el.append(li);
}

function toggle(checked, onChange) {
  const wrap = document.createElement('span');
  wrap.className = 'switch';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = checked;
  cb.addEventListener('change', () => onChange(cb.checked));
  const track = document.createElement('span');
  track.className = 'track';
  wrap.append(cb, track);
  return wrap;
}

/* -- JS syntax highlighting -----------------------------------------------
 * One combined regex so matches can't overlap: comments and strings win over
 * anything that looks like a keyword inside them.
 * ------------------------------------------------------------------------ */
const TOKENS = new RegExp([
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/,                                        // 1 comment
  /(`(?:\\.|[^`\\])*`|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/,              // 2 string
  /\b(0[xX][\da-fA-F]+|\d+(?:\.\d+)?)\b/,                                 // 3 number
  /\b(const|let|var|function|return|if|else|for|while|do|new|class|extends|super|await|async|try|catch|finally|throw|typeof|instanceof|delete|void|in|of|this|null|undefined|true|false|switch|case|break|continue|yield|get|set|static)\b/,
  /\b(window|document|navigator|screen|location|console|globalThis|Object|Array|JSON|Promise|Proxy|Reflect|Math|Date|setTimeout|setInterval|queueMicrotask|fetch|CustomEvent|Element|HTMLElement)\b/,
].map((r) => r.source).join('|'), 'g');

const escapeHTML = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function highlight(src) {
  let out = '';
  let last = 0;
  let m;
  TOKENS.lastIndex = 0;
  while ((m = TOKENS.exec(src))) {
    out += escapeHTML(src.slice(last, m.index));
    const cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : m[4] ? 'k' : 'g';
    out += `<span class="${cls}">${escapeHTML(m[0])}</span>`;
    last = TOKENS.lastIndex;
  }
  // The trailing newline needs a character after it or the last line collapses.
  return `${out}${escapeHTML(src.slice(last))}\n`;
}

const paintCode = () => { $('s-hl').innerHTML = highlight($('s-code').value); };

/* -- syntax check ---------------------------------------------------------
 * MV3 forbids evaluating a string on an extension page (script-src 'self'),
 * so new Function() here raises a CSP error instead of checking anything. A
 * sandboxed page has its own relaxed CSP and no chrome.* access, so the parse
 * happens there and comes back over postMessage.
 * ------------------------------------------------------------------------ */
let checkerLoaded = false;
let checkSeq = 0;
const awaitingCheck = new Map();

$('checker').addEventListener('load', () => { checkerLoaded = true; }, { once: true });

window.addEventListener('message', (event) => {
  const { id, ok, error } = event.data || {};
  const resolve = awaitingCheck.get(id);
  if (!resolve) return;
  awaitingCheck.delete(id);
  resolve({ ok, error });
});

function checkSyntax(code) {
  return new Promise((resolve) => {
    const post = () => {
      const win = $('checker').contentWindow;
      if (!win) return resolve({ ok: true, skipped: true });
      const id = ++checkSeq;
      awaitingCheck.set(id, resolve);
      win.postMessage({ id, code }, '*');
      // Never block saving on the checker being unavailable.
      setTimeout(() => {
        if (awaitingCheck.delete(id)) resolve({ ok: true, skipped: true });
      }, 1500);
    };
    if (checkerLoaded) post();
    else $('checker').addEventListener('load', post, { once: true });
  });
}

/* -- custom devices ------------------------------------------------------- */
/* A built-in profile is a built object; turn one back into an editable spec. */
const specFromProfile = (profile) => ({
  label: `${profile.label} copy`,
  ua: profile.ua,
  platform: profile.platform,
  vendor: profile.vendor,
  maxTouchPoints: profile.maxTouchPoints,
  screen: { ...(profile.screen || { width: 400, height: 800 }) },
  clientHints: profile.uaData ? {
    platform: profile.uaData.platform,
    mobile: profile.uaData.mobile,
    model: profile.uaData.highEntropy?.model || '',
    platformVersion: profile.uaData.highEntropy?.platformVersion || '',
    chromeVersion: profile.uaData.highEntropy?.uaFullVersion || '138.0.0.0',
  } : null,
});

function openEditor(spec) {
  editing = spec;
  $('f-label').value = spec.label || '';
  $('f-ua').value = spec.ua || '';
  $('f-platform').value = spec.platform || '';
  $('f-vendor').value = spec.vendor || '';
  $('f-touch').value = spec.maxTouchPoints ?? 5;
  $('f-sw').value = spec.screen?.width ?? '';
  $('f-sh').value = spec.screen?.height ?? '';

  const ch = spec.clientHints;
  $('f-ch').checked = Boolean(ch);
  $('f-ch-platform').value = ch?.platform || 'Android';
  $('f-ch-version').value = ch?.platformVersion || '';
  $('f-ch-model').value = ch?.model || '';
  $('f-ch-chrome').value = ch?.chromeVersion || '138.0.0.0';
  $('f-ch-mobile').checked = ch ? ch.mobile !== false : true;

  $('chFields').hidden = !$('f-ch').checked;
  $('editorHint').textContent = '';
  $('editor').hidden = false;
  $('f-label').focus();
}

const closeEditor = () => { editing = null; $('editor').hidden = true; };

const readEditor = () => ({
  id: editing.id || `custom:${Date.now().toString(36)}`,
  label: $('f-label').value.trim(),
  ua: $('f-ua').value.trim(),
  platform: $('f-platform').value.trim(),
  vendor: $('f-vendor').value.trim(),
  maxTouchPoints: Number($('f-touch').value) || 0,
  screen: {
    width: Number($('f-sw').value) || 0,
    height: Number($('f-sh').value) || 0,
    pixelDepth: 24, colorDepth: 24,
  },
  clientHints: $('f-ch').checked ? {
    platform: $('f-ch-platform').value.trim() || 'Android',
    platformVersion: $('f-ch-version').value.trim(),
    model: $('f-ch-model').value.trim(),
    chromeVersion: $('f-ch-chrome').value.trim() || '138.0.0.0',
    mobile: $('f-ch-mobile').checked,
  } : null,
});

/* -- user scripts --------------------------------------------------------- */
const SAMPLE = `// Runs at document_start, after the device overrides are applied.
// navigator already reads as the phone here.
console.log('boy, it\\'s mobile:', navigator.userAgent);

// Example: make a desktop-only global look absent.
// Object.defineProperty(window, 'someDesktopFlag', { get: () => undefined });
`;

function openScriptEditor(script) {
  editingScript = script;
  $('s-label').value = script.label || '';
  $('s-hosts').value = (script.hosts || []).join(', ');
  $('s-code').value = script.code || SAMPLE;
  paintCode();
  $('scriptHint').textContent = '';
  $('scriptEditor').hidden = false;
  $('s-label').focus();
}

const closeScriptEditor = () => { editingScript = null; $('scriptEditor').hidden = true; };

/* -- render --------------------------------------------------------------- */
function renderCustomDevices() {
  const el = $('customList');
  el.innerHTML = '';
  if (!data.custom.length) return emptyRow(el, 'None yet — start from a built-in below.');

  for (const spec of data.custom) {
    el.append(listRow(spec.label || spec.id, [
      button('Edit', 'link', () => openEditor({ ...spec })),
      button('Delete', 'link danger', async () => {
        await send({ type: 'deleteCustom', id: spec.id });
        closeEditor();
        await render();
      }),
    ]));
  }
}

function renderScripts() {
  const notice = $('userScriptsNotice');
  if (!data.userScripts) {
    notice.hidden = false;
    notice.className = 'notice warn';
    notice.innerHTML = 'Chrome has not granted this extension the user-scripts API, so saved '
      + 'scripts will not run yet. Open <code>chrome://extensions</code> → '
      + '<b>Boy, It&rsquo;s Mobile</b> → <b>Details</b>, and turn on <b>Allow user scripts</b>.';
  } else {
    notice.hidden = true;
  }

  const el = $('scriptList');
  el.innerHTML = '';
  if (!data.scripts.length) return emptyRow(el, 'None yet.');

  for (const script of data.scripts) {
    const name = document.createElement('span');
    const strong = document.createElement('b');
    strong.textContent = script.label || script.id;
    const where = document.createElement('div');
    where.className = 'tag';
    where.textContent = script.hosts?.length ? script.hosts.join(', ') : 'every enabled site';
    name.append(strong, where);

    el.append(listRow(name, [
      toggle(script.enabled !== false, async (enabled) => {
        await send({ type: 'toggleScript', id: script.id, enabled });
        await render();
      }),
      button('Edit', 'link', () => openScriptEditor({ ...script })),
      button('Delete', 'link danger', async () => {
        await send({ type: 'deleteScript', id: script.id });
        closeScriptEditor();
        await render();
      }),
    ]));
  }
}

function renderSites() {
  const rl = $('remembered');
  rl.innerHTML = '';
  if (!data.remembered.length) emptyRow(rl, 'None yet.');
  else {
    for (const site of data.remembered) {
      const sel = document.createElement('select');
      fillProfileSelect(sel, data.profiles, site.profile);
      sel.addEventListener('change', async () => {
        await send({ type: 'setSiteProfile', host: site.host, profile: sel.value });
        await render();
      });
      rl.append(listRow(site.host, [
        sel,
        button('Forget', 'link danger', async () => {
          await send({ type: 'forget', host: site.host });
          await render();
        }),
      ]));
    }
  }

  const gl = $('granted');
  gl.innerHTML = '';
  if (!data.granted.length) return emptyRow(gl, 'No sites granted yet.');
  for (const host of data.granted) {
    gl.append(listRow(host, [
      button('Revoke', 'link danger', async () => {
        await send({ type: 'revoke', host });
        await render();
      }),
    ]));
  }
}

async function render() {
  data = await send({ type: 'options' });
  data.scripts = data.scripts || [];

  fillProfileSelect($('defaultProfile'), data.profiles, data.settings.profile);
  fillProfileSelect($('cloneFrom'), data.profiles);
  for (const id of OPTION_IDS) $(id).checked = Boolean(data.settings.options[id]);
  $('autoReload').checked = data.settings.autoReload !== false;

  renderCustomDevices();
  renderScripts();
  renderSites();
}

async function saveSettings() {
  await send({
    type: 'setSettings',
    settings: {
      profile: $('defaultProfile').value,
      autoReload: $('autoReload').checked,
      options: Object.fromEntries(OPTION_IDS.map((id) => [id, $(id).checked])),
    },
  });
  await render();
}

/* -- wiring --------------------------------------------------------------- */
$('defaultProfile').addEventListener('change', saveSettings);
$('autoReload').addEventListener('change', saveSettings);
for (const id of OPTION_IDS) $(id).addEventListener('change', saveSettings);

$('f-ch').addEventListener('change', () => { $('chFields').hidden = !$('f-ch').checked; });

$('newCustom').addEventListener('click', () => {
  const from = $('cloneFrom').value;
  const builtIn = BUILT_IN[from];
  const spec = builtIn
    ? specFromProfile(builtIn)
    : { ...data.custom.find((c) => c.id === from), label: 'Custom copy' };
  delete spec.id;
  openEditor(spec);
});

$('cancelCustom').addEventListener('click', closeEditor);

$('saveCustom').addEventListener('click', async () => {
  const spec = readEditor();
  if (!spec.label) return void ($('editorHint').textContent = 'Give it a name.');
  if (!spec.ua) return void ($('editorHint').textContent = 'A user agent string is required.');
  await send({ type: 'saveCustom', spec });
  closeEditor();
  await render();
});

$('s-code').addEventListener('input', paintCode);
$('s-code').addEventListener('scroll', () => {
  const hl = document.querySelector('.editor .hl');
  hl.scrollTop = $('s-code').scrollTop;
  hl.scrollLeft = $('s-code').scrollLeft;
});
$('s-code').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const ta = e.target;
  const { selectionStart: a, selectionEnd: b } = ta;
  ta.value = `${ta.value.slice(0, a)}  ${ta.value.slice(b)}`;
  ta.selectionStart = ta.selectionEnd = a + 2;
  paintCode();
});

$('newScript').addEventListener('click', () =>
  openScriptEditor({ enabled: true, hosts: [], code: SAMPLE }));

$('cancelScript').addEventListener('click', closeScriptEditor);

$('saveScript').addEventListener('click', async () => {
  const label = $('s-label').value.trim();
  const code = $('s-code').value;
  if (!label) return void ($('scriptHint').textContent = 'Give it a name.');
  if (!code.trim()) return void ($('scriptHint').textContent = 'The script is empty.');

  // Refuse to store something that would only throw at document_start.
  $('scriptHint').textContent = 'Checking…';
  const check = await checkSyntax(code);
  if (!check.ok) {
    $('scriptHint').textContent = `Syntax error: ${check.error}`;
    return;
  }
  $('scriptHint').textContent = '';

  const hosts = $('s-hosts').value.split(',').map(normalizeHost).filter(Boolean);
  await send({
    type: 'saveScript',
    script: {
      id: editingScript.id || `script:${Date.now().toString(36)}`,
      label, code, hosts,
      enabled: editingScript.enabled !== false,
    },
  });
  closeScriptEditor();
  await render();
});

$('addSite').addEventListener('click', async () => {
  const host = normalizeHost($('addHost').value);
  if (!host || !host.includes('.')) {
    $('addHint').textContent = 'Enter a domain, e.g. example.com';
    return;
  }
  // This page is a normal tab, so a permission prompt cannot destroy it.
  const granted = await chrome.permissions.request({ origins: patternsFor(host) }).catch(() => false);
  if (!granted) {
    $('addHint').textContent = 'Access denied, so the site was not added.';
    return;
  }
  await send({ type: 'addSite', host, profile: $('defaultProfile').value });
  $('addHost').value = '';
  $('addHint').textContent = '';
  await render();
});

$('about').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('about.html') });
});

render();
