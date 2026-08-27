# Boy, It's Mobile

### Force Desktop as Mobile

<img src="boy-its-mobile.png" alt="A crowned phone standing over a defeated desktop monitor" width="180" align="right">

Make **any site** treat **a tab** as a phone — while the window stays exactly as big as
you sized it. No viewport shrinking, no device toolbar, no 390px column.

Click the toolbar icon on any site, flip the switch, done. No config file, no rebuild.

## Scope model

| Scope | What it covers | Backed by |
|---|---|---|
| **This tab** (default) | Only the tab you flipped it on in. Another tab of the same site stays desktop. Gone when the tab closes. | `sessionStorage` + DNR **session** rules keyed on `tabIds` |
| **This site** (opt-in) | Every tab of that site, now and later. | `localStorage` + DNR **dynamic** rules |

Everything is off until you switch it on, per site, per tab.

**The device belongs to the scope, not to the extension.** One tab can be a Pixel 8
while another is an iPhone and a third is a desktop, all at once. The device picker in
Settings only sets the default applied to a *newly* enabled tab or site.

## The two layers

A site has to be lied to in two different places, and they need different machinery:

| Layer | What it is | Handled by |
|---|---|---|
| **HTTP** | `User-Agent` + `Sec-CH-UA-*` request headers — what server-side detection reads | `background.js` via declarativeNetRequest |
| **JS** | `navigator.userAgent`, `navigator.userAgentData`, touch support, `matchMedia('(pointer: coarse)')` — what client-side detection reads | `core.js`, MAIN world, `document_start` |

---

## Install

Not on the Chrome Web Store, so you load it yourself. It takes about a minute and needs
no build tools — the download is the finished extension.

**1. Download the build**

Go to the [latest release](https://github.com/anishhs-gh/boy-its-mobile/releases/latest)
and download `boy-its-mobile-<version>.zip` from **Assets**.

**2. Unzip it**

Double-click the zip. You should end up with a folder containing `manifest.json`.

> **Keep that folder somewhere permanent** — `Documents`, not `Downloads`. Chrome loads
> the extension from that exact path every time it starts, so moving or deleting the
> folder uninstalls it.

**3. Open the extensions page**

Type `chrome://extensions` in the address bar. (Or ⋮ menu → **Extensions** →
**Manage Extensions**.)

**4. Turn on Developer mode**

The switch at the **top right**. Without it, the **Load unpacked** button doesn't appear.

**5. Load unpacked**

Click **Load unpacked**, then select the folder you unzipped in step 2 — **the folder
itself**, not `manifest.json` inside it. A card titled *Boy, It's Mobile* appears.

**6. Pin it to the toolbar**

Click the puzzle-piece icon in Chrome's toolbar, then the pin next to Boy, It's Mobile.
The crowned phone is now one click away.

That's it. Open any site, click the icon, flip **Mobile mode**. The extension ships with
**no site access at all** — Chrome asks for permission to a site the first time you switch
it on there.

### Updating

Download the new zip, replace the folder's contents, and click **Reload** ↻ on the
extension's card at `chrome://extensions`.

### Things Chrome will tell you

- **"Disable developer mode extensions"** on start-up. That's Chrome's blanket warning
  for anything not from the Web Store. Dismissing it leaves the extension working.
- **Enable user scripts** — only if you want the user-scripts feature: the card's
  **Details** page has an **Allow user scripts** switch. Everything else works without it.

### Building it yourself

The zip is just `extension/` compressed, so you can skip the download entirely:

```bash
git clone https://github.com/anishhs-gh/boy-its-mobile
cd boy-its-mobile
node scripts/package.js      # -> dist/boy-its-mobile-<version>.zip
```

Or point **Load unpacked** straight at the `extension/` folder in your checkout — no
packaging needed, and edits take effect on **Reload**. The build is reproducible: the
same source always produces a byte-identical zip, so you can check the SHA256 in the
release notes against your own.

## Use

Click the toolbar icon:

- **Mobile mode** — the master switch.
- **Applies to** — `This tab` or `This site`.
- **Device** — which phone, for this scope.
- **Signals** — the extra spoofs and auto-reload, also in the popup.
- **All settings** — the full options page.

Badge: **`TAB`** / **`SITE`** / blank when off.

The first time you switch a site on, Chrome asks for access to it. **Chrome closes the
popup to show that prompt**, so the popup records what you were about to do before
asking; the service worker completes the toggle and reloads the tab as soon as the grant
lands. One click, not two.

**Auto-reload** is on by default and can be switched off in either the popup or Settings.
A user agent is only read at navigation time, so a change does nothing until the page
reloads; with it off, the popup says so and leaves the reload to you — useful when a page
has form state you don't want to lose. It also suppresses the one-time reload `sync.js`
does on a first visit to a remembered subdomain.

## Devices

| Profile | Notable because |
|---|---|
| Pixel 8 · Android 14 | the default |
| Galaxy S24 · Android 14 | different `Sec-CH-UA-Model`, narrower screen |
| Galaxy Tab S9 · Android tablet | `Sec-CH-UA-Mobile: ?0` and no `Mobile` token — how sites tell tablet from phone |
| iPhone 15 · iOS 18.5 | Safari sends no Client Hints at all |
| iPhone SE | same, small screen |
| iPad · iPadOS 18.5 | the "Request Mobile Website" UA — detectors read this as a tablet |
| iPad · desktop-class UA | reports a **desktop Macintosh** UA. Real iPads do this by default, which is why detectors call them "Desktop / macOS"; the only tell is `platform: MacIntel` with `maxTouchPoints > 1`. Pick it to test that case, not to look like a tablet |

**Custom devices** are built in Settings: start from a built-in, change what you need.
Both factories live in `config.js` and the built-ins go through them too, so a custom
device is assembled exactly like a shipped one — the Client Hint headers are *derived*
from the same fields as the JS overrides, and the two can't drift apart.

---

## User scripts

Your own JavaScript, run in the page at `document_start` — but only in a tab where mobile
mode is on, and only *after* the device overrides are in place, so `navigator` already
reads as the phone when your code runs. Written in Settings, with a syntax-highlighted
editor and a syntax check on save.

The check runs in a **sandboxed page**, not the settings page: MV3 forbids evaluating a
string on an extension page (`script-src 'self'`), so `new Function()` there raises a CSP
error instead of checking anything. A sandboxed page has its own relaxed CSP and no
`chrome.*` access, so the parse is both permitted and contained — and `new Function`
compiles without running the body, so the script is never executed to be checked.

They go through **`chrome.userScripts`**, not page-injected code: a page's own CSP blocks
`eval` in the MAIN world, which would fail on exactly the hardened sites this is most
useful on. Chrome gates that API behind a per-extension switch — `chrome://extensions` →
**Boy, It's Mobile** → **Details** → **Allow user scripts**. Settings shows a notice until
it's on.

Each script targets specific hosts or every enabled site. The gate and the ordering are
handled by a wrapper the worker generates:

```js
// your code runs inside this
if (!mobileModeIsOnForThisTab) return;
if (window.__forceMobileApplied) run();
else document.addEventListener('forcemobile:ready', run, { once: true });
```

## Verify

There is nothing to install and nothing to run — check it in the browser:

1. Open a site, switch mobile mode on, and read the gold `👑 Boy, It's Mobile` banner in the
   page console (`👑 Boy, It's Mobile`). It lists every signal that was overridden.
2. Confirm the header half in DevTools → **Network** → reload → click the top document
   request → **Request Headers**. Look for the phone `user-agent`, and `sec-ch-ua-mobile:
   ?1` on an Android profile (Safari profiles strip the Client Hints instead).
3. Confirm the off state: with mobile mode off there should be **no banner at all** and
   the request headers should be your real Mac ones. `core.js` returns before touching
   anything when page storage holds no payload.
4. `navigator.userAgent`, `navigator.userAgentData`, `navigator.maxTouchPoints`,
   `matchMedia('(pointer: coarse)').matches` and `innerWidth` in the console cover the
   rest in one glance — the last one should still be your real window width.

## How per-tab actually works

The MAIN-world script has to decide **synchronously at `document_start`**, before the
site's own scripts run. `chrome.storage` is async and unreachable from that world, and
content-script registration is origin-scoped, not tab-scoped — so neither can answer
"is this *tab* enabled?" in time.

`sessionStorage` can. It's scoped to tab **and** origin, readable synchronously at
`document_start`, survives reloads of that tab, doesn't leak to a second tab of the same
origin, and clears on cross-origin navigation — which is exactly the semantics wanted,
including the teardown. So the service worker plants a payload there and `core.js` reads
it; no payload means the page is left completely alone.

`sync.js` (isolated world) reconciles the other direction: it refreshes the stored
payload for remembered sites so a profile change propagates, and clears a stale payload
for a site you've forgotten.

## Brand

Palette sampled from the artwork rather than guessed:

| | | |
|---|---|---|
| `#F2C21A` | gold | the crown — every "on" state: switches, badges, primary buttons |
| `#1A2F51` | navy | the phone's body — headings and links |
| `#B3CFED` | slate | the beaten monitor — muted and "off" states |
| `#0E1626` | ink | outlines — dark-mode ground, and text on gold |

Icons are generated from `boy-its-mobile.png`, not hand-drawn: 16/32/48 crop to the
crowned face (the whole phone is too tall and thin to fill a square), 128 keeps both
characters. The off-state icon is the same art desaturated and dimmed, so the toolbar
reads at a glance without the shape changing.

Internally the code still uses the `force-mobile` namespace — the storage key
`__force_mobile__`, the script ids, and the `forcemobile:ready` event that user scripts
listen for. Those are deliberately untouched: renaming them would orphan every enabled
tab's state and break any user script already written against the event.

## Safety properties

- **No site access by default.** `optional_host_permissions` only — the extension can
  read exactly the sites you switched it on for. Fixed permissions are
  `declarativeNetRequest`, `scripting`, `storage`, `activeTab`; no `tabs`, no
  `webRequest`, no remote code, no network calls of its own.
- **Inert without a payload.** `core.js` returns before touching anything if page storage
  has no instruction — verified against a live site as byte-identical to a clean browser
  across user agent, platform, touch points, `userAgentData` and pointer media queries.
- **Durable toggle intent.** The permission prompt destroying the popup can't lose your
  toggle: the intent is recorded first and completed by `permissions.onAdded`. It carries
  a 2-minute TTL and is discarded if the tab navigated away in the meantime.
- **Serialized state changes.** Chrome fires `onInstalled`, `onStartup`, and a cold
  worker start independently. All entry points go through one promise queue, and every
  operation tears down before it arms. (Concurrent `updateDynamicRules` calls each seeing
  zero existing rules is what produced *"Rule with id 1 does not have a unique ID"*.)
- **Off is really off.** Disabling removes the DNR rule *and* the page payload.
- **Page-safe failure.** `core.js` is wrapped end to end; a thrown override logs and
  leaves the page alone. It also guards against double injection.
- **Host normalization.** Schemes, paths, ports, `www.`, and case are stripped before a
  host becomes a permission or a rule, so `https://www.primevideo.com/storefront` can't
  become a rule that misses plain `primevideo.com`.

## Known limits

- **The browser *engine* cannot be disguised.** Under a Safari profile the page still
  has `window.chrome`, so "true browser core" detectors (deviceinfo.me among them) will
  correctly say Chromium. That property is **non-configurable** in Chrome — `delete`
  returns `false` and `defineProperty` throws — so it can't be hidden at any price. Same
  goes for JS-engine and CSS-support fingerprinting. This tool changes what a browser
  *claims to be*, not what it *is*.
- **CSS `@media (pointer: coarse)` still evaluates as desktop.** JS can change what
  `window.matchMedia()` *returns*, not how the engine applies stylesheets. Most sites
  branch in JS; if yours branches purely in CSS, launch Chrome with (quit it first):
  ```bash
  open -na "Google Chrome" --args --touch-events=enabled
  ```
- **Viewport-width media queries are untouched by design.** If a site keys off
  `(max-width: 768px)` alone, nothing here helps — only narrowing the window will.
- **First visit to a new subdomain of a remembered site reloads once.** Page storage is
  per exact origin, so `sync.js` seeds it and refreshes. Guarded against looping.
- Fingerprint-grade signals (WebGL renderer, font metrics, audio context,
  `deviceorientation`) are not spoofed.

## Layout

```
extension/
  manifest.json    static — no build step
  background.js    service worker: permissions, per-tab state, DNR rules, registration
  core.js          MAIN world, document_start — the overrides
  sync.js          isolated world — reconciles remembered sites and stale payloads
  popup.html/js    per-site controls: master switch, scope, device, signals
  options.html/js  default device, signals, custom devices, always-on sites, site access
  config.js        device profiles + the two factories the custom editor reuses
  ui.css           shared styling incl. switches and the code editor
  sandbox.html/js  syntax check for user scripts, where evaluating a string is allowed
  validate.js      host normalization, shared by worker and popup
  icons/           generated
  about.html/js    about, privacy and terms
boy-its-mobile.png  the brand artwork; icons are derived from it
scripts/            not shipped; Node built-ins only, no dependencies
  check.js         the test suite — what CI runs
  package.js       builds the release zip (hand-rolled, reproducible)
  build-icons.js   crops and downscales the artwork into extension/icons/*.png
  icons.js         PNG writer
  png-read.js      PNG reader
```

No dependencies, no build step, no package manager: `extension/` is the whole thing.

```bash
node scripts/check.js         # everything CI checks; needs Node 20+, nothing else
node scripts/package.js       # -> dist/boy-its-mobile-<version>.zip
node scripts/build-icons.js   # only after changing the artwork
```

## About

Built by **Anish Shekh** — [GitHub](https://github.com/anishhs-gh) ·
[LinkedIn](https://www.linkedin.com/in/anishsh)

- [Privacy](PRIVACY.md) — collects nothing, sends nothing, no server. Everything stays
  in your browser, and the extension makes no network request of its own.
- [Terms](TERMS.md) — MIT, no warranty, and a developer tool you're responsible for
  using lawfully.
- [Contributing](CONTRIBUTING.md) — layout, guidelines, and how releases are cut.
- [Changelog](CHANGELOG.md)
- [Licence](LICENSE) — MIT

The same About, Privacy and Terms are in the extension itself: **Settings → About,
privacy & terms**, or the **About** link in the popup.
