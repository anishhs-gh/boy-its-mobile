# Privacy Policy

**Boy, It's Mobile** — last updated 27 August 2026.

The short version: this extension collects nothing, sends nothing, and has no
server. Everything it knows stays in your browser.

## What is collected

**Nothing.** There is no analytics, no telemetry, no crash reporting, no
account, and no network request of any kind made by the extension itself.

## What is stored, and where

All of it is local to your browser, via Chrome's own storage APIs.

| What | Where | Why | Cleared when |
|---|---|---|---|
| Chosen device, signal toggles, auto-reload | `chrome.storage.local` | your settings | you remove the extension |
| Always-on sites and their devices | `chrome.storage.local` | so those sites stay on | you forget the site, or remove the extension |
| Custom devices and user scripts you write | `chrome.storage.local` | so they survive a restart | you delete them, or remove the extension |
| Which tabs are switched on | `chrome.storage.session` | per-tab state | you close the browser |
| The active device payload | the page's own `sessionStorage` / `localStorage` | the page-side script must read it synchronously before the site's scripts run | the tab closes, or you switch the site off |

None of this leaves your machine, and none of it is readable by the author.

## What the extension can see

The extension ships with **no site access at all**. It asks for permission to
one site at a time, only when you switch it on there, and it can read only the
sites you have granted. `chrome://extensions` → **Details** → **Site access**
shows the current list, and Settings → **Site access** lets you revoke any of
them.

On a site you have granted, the extension rewrites your outgoing `User-Agent`
and `Sec-CH-UA-*` request headers, and overrides device-related JavaScript
properties in the page. It does not read page content, form input, cookies, or
credentials, and it does not modify responses.

## Permissions, and why each exists

| Permission | Why |
|---|---|
| `declarativeNetRequest` | rewrite the request headers, through Chrome's rules engine — the extension never sees the requests themselves |
| `scripting` | register the page-side script on sites you enabled |
| `storage` | remember your settings |
| `activeTab` | read the address of the tab you are on, when you click the toolbar icon, so it can ask for permission to that site |
| `userScripts` | run the scripts you write yourself, if you use that feature |
| optional host permissions | granted by you, per site, at the moment you switch it on |

## User scripts

Scripts you write run in the pages you enabled them for, with the same reach as
the page's own JavaScript. They are yours: the extension stores them locally,
never uploads them, and never fetches scripts from anywhere. Only run code you
understand.

## Children

The extension is a developer tool, is not directed at children, and collects no
personal information from anyone.

## Changes

Material changes to this policy will be noted in
[CHANGELOG.md](CHANGELOG.md) and this file's date updated.

## Contact

Anish Shekh — [github.com/anishhs-gh](https://github.com/anishhs-gh) ·
[linkedin.com/in/anishsh](https://www.linkedin.com/in/anishsh)
