# Changelog

All notable changes to Boy, It's Mobile are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] — 2026-08-27

Initial release.

### Added

- **Per-tab mobile mode.** Switch any site into a phone from the toolbar popup.
  Enabling it on one tab leaves every other tab alone — including a second tab
  of the same site — and it clears itself when the tab navigates elsewhere or
  closes. Opt into **This site** to cover every tab of a site, now and later.
- **Any site, no configuration.** Ships with zero site access and asks for one
  site at a time, the first time you switch it on there. Nothing to edit, no
  rebuild, no allowlist file.
- **Both detection layers.** Rewrites the outgoing `User-Agent` and
  `Sec-CH-UA-*` request headers through declarativeNetRequest, *and* overrides
  `navigator.userAgent`, `navigator.userAgentData`, `platform`, `vendor`,
  `maxTouchPoints`, `ontouchstart`, `window.orientation` and the
  `pointer`/`hover` media queries in the page — so server-side and client-side
  detection agree.
- **The viewport is never touched.** `innerWidth`/`innerHeight` and width media
  queries stay real, so the page lays out at your actual window size.
- **Seven device profiles**, including a Galaxy Tab that reports
  `Sec-CH-UA-Mobile: ?0`, and both iPad user agents — the mobile one and the
  desktop-class one real iPads send by default.
- **Custom devices.** Start from a built-in and edit the user agent, platform,
  vendor, touch points, screen and Client Hints. Headers are derived from the
  same fields as the JavaScript, so the two cannot disagree.
- **User scripts.** Your own JavaScript at `document_start`, gated to tabs where
  mobile mode is on and ordered strictly after the device overrides, with a
  syntax-highlighted editor and a syntax check before it will save.
- **Auto-reload toggle**, since a user agent is only read at navigation time.
- Popup and settings in light and dark, and an About page covering privacy and
  terms.

### Notes

- Not published to the Chrome Web Store. Install the release build, or the
  `extension/` folder from source — see the README.
- The browser *engine* cannot be disguised: `window.chrome` is non-configurable
  in Chromium, so detectors that fingerprint the engine will correctly report
  Chromium under a Safari profile.
