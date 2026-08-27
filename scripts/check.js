/* Boy, It's Mobile — repository checks.
 *
 * The extension has no build step and no test framework, so this is what CI
 * runs: everything that can go wrong statically and would only show up as a
 * blank popup or a dead toggle in the browser.
 *
 *   node scripts/check.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildIcons } = require('./build-icons.js');

const root = path.join(__dirname, '..');
const ext = path.join(root, 'extension');
const p = (...s) => path.join(root, ...s);

let failures = 0;
const ok = (msg) => console.log(`  ok    ${msg}`);
const fail = (msg) => { console.log(`  FAIL  ${msg}`); failures++; };

/* ---- manifest ---------------------------------------------------------- */
const manifest = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));

if (/^\d+\.\d+\.\d+$/.test(manifest.version)) ok(`manifest version ${manifest.version}`);
else fail(`manifest version "${manifest.version}" is not MAJOR.MINOR.PATCH`);

for (const key of ['name', 'description', 'background', 'action', 'permissions']) {
  if (manifest[key]) ok(`manifest has ${key}`);
  else fail(`manifest is missing ${key}`);
}

/* ---- every referenced file exists -------------------------------------- */
// core.js and sync.js are registered at runtime, so the manifest never names them.
const refs = new Set(['core.js', 'sync.js']);
const walk = (v) => {
  if (typeof v === 'string') { if (/\.(js|html|png|css)$/.test(v)) refs.add(v); }
  else if (v && typeof v === 'object') Object.values(v).forEach(walk);
};
walk(manifest);
for (const f of fs.readdirSync(ext).filter((f) => f.endsWith('.html'))) {
  for (const m of fs.readFileSync(path.join(ext, f), 'utf8').matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (!/^(https?:|chrome:|#)/.test(m[1])) refs.add(m[1]);
  }
}
const missing = [...refs].filter((r) => !fs.existsSync(path.join(ext, r)));
if (missing.length) fail(`referenced but missing: ${missing.join(', ')}`);
else ok(`all ${refs.size} referenced files exist`);

/* ---- everything parses -------------------------------------------------- */
const jsFiles = [
  ...fs.readdirSync(ext).filter((f) => f.endsWith('.js')).map((f) => path.join(ext, f)),
  ...fs.readdirSync(path.join(root, 'scripts')).map((f) => path.join(root, 'scripts', f)),
].filter((f) => f.endsWith('.js'));

for (const file of jsFiles) {
  try { new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }); }
  catch (e) { fail(`${path.relative(root, file)} does not parse: ${e.message}`); }
}
ok(`${jsFiles.length} JS files parse`);

/* ---- page scripts have the globals they read ---------------------------- */
// A missing <script> tag parses fine and dies at runtime, which is exactly the
// failure this catches.
const PROVIDES = {
  'config.js': ['FORCE_MOBILE_CONFIG', 'FORCE_MOBILE_PROFILE_FACTORY'],
  'validate.js': ['FORCE_MOBILE_VALIDATE'],
};
const ALL_GLOBALS = Object.values(PROVIDES).flat();

for (const page of fs.readdirSync(ext).filter((f) => f.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(ext, page), 'utf8');
  const loaded = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
  const available = new Set(loaded.flatMap((f) => PROVIDES[f] || []));

  for (const file of loaded.filter((f) => !PROVIDES[f])) {
    const src = fs.readFileSync(path.join(ext, file), 'utf8');
    for (const g of ALL_GLOBALS) {
      if (src.includes(`globalThis.${g}`) && !available.has(g)) {
        fail(`${page}: ${file} reads globalThis.${g} but no loaded script defines it`);
      }
    }
  }

  /* ---- every $('id') exists in the markup ------------------------------- */
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  for (const file of loaded.filter((f) => !PROVIDES[f])) {
    const src = fs.readFileSync(path.join(ext, file), 'utf8');
    const used = [...src.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]);
    const absent = [...new Set(used)].filter((id) => !ids.has(id));
    if (absent.length) fail(`${page}: ${file} uses missing ids: ${absent.join(', ')}`);
  }
}
ok('page scripts have their globals and elements');

/* ---- profiles are internally consistent --------------------------------- */
require(p('extension/config.js'));
const CFG = globalThis.FORCE_MOBILE_CONFIG;
for (const [id, profile] of Object.entries(CFG.profiles)) {
  if (!profile.ua) fail(`profile ${id} has no user agent`);
  const mobileHint = (profile.headers || []).find((h) => h.header === 'sec-ch-ua-mobile');
  if (profile.uaData) {
    // Client Hint headers and the JS object must agree, or a site sees a phone
    // in one place and a tablet in the other.
    const expected = profile.uaData.mobile ? '?1' : '?0';
    if (!mobileHint || mobileHint.value !== expected) {
      fail(`profile ${id}: uaData.mobile=${profile.uaData.mobile} but sec-ch-ua-mobile=${mobileHint?.value}`);
    }
  } else if (mobileHint?.operation !== 'remove') {
    fail(`profile ${id}: no userAgentData, so Client Hints must be removed`);
  }
}
if (!CFG.profiles[CFG.defaults.profile]) fail(`default profile "${CFG.defaults.profile}" does not exist`);
ok(`${Object.keys(CFG.profiles).length} device profiles are consistent`);

/* ---- committed icons still match the artwork ---------------------------- */
const { icons } = buildIcons();
let stale = 0;
for (const [name, buf] of icons) {
  const file = path.join(ext, 'icons', name);
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(buf)) stale++;
}
if (stale) fail(`${stale} icon(s) differ from the artwork — run: node scripts/build-icons.js`);
else ok(`${icons.size} icons match the artwork`);

/* ---- the release archive builds and is loadable -------------------------- */
// A broken packager would only show up at release time, when it is expensive.
try {
  const { execFileSync } = require('child_process');
  execFileSync(process.execPath, [p('scripts/package.js')], { stdio: 'pipe' });
  const zip = p('dist', `boy-its-mobile-${manifest.version}.zip`);
  const buf = fs.readFileSync(zip);
  // "Load unpacked" needs manifest.json at the archive root, not nested.
  if (!buf.includes(Buffer.from('\x50\x4b\x03\x04')) || !buf.includes(Buffer.from('manifest.json'))) {
    fail('packaged archive looks malformed');
  } else {
    ok(`packages to ${(buf.length / 1024).toFixed(0)} KB with manifest.json at the root`);
  }
  fs.rmSync(p('dist'), { recursive: true, force: true });
} catch (e) {
  fail(`packaging failed: ${e.message}`);
}

/* ---- the changelog knows about this version ----------------------------- */
const changelog = fs.readFileSync(p('CHANGELOG.md'), 'utf8');
if (changelog.includes(`## [${manifest.version}]`)) ok(`CHANGELOG has an entry for ${manifest.version}`);
else fail(`CHANGELOG has no "## [${manifest.version}]" entry`);

console.log(failures ? `\n${failures} check(s) failed\n` : '\nall checks passed\n');
process.exit(failures ? 1 : 0);
