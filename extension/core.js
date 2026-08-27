/* =========================================================================
 * force-mobile — page-side overrides. MAIN world, document_start, all frames.
 *
 * Reads its instructions from a payload the service worker plants in page
 * storage, and does nothing at all if there isn't one:
 *
 *   sessionStorage  → this tab only (the per-tab toggle)
 *   localStorage    → every tab of this origin (a remembered site)
 *
 * Page storage is the only channel that is readable *synchronously* at
 * document_start from the MAIN world — chrome.storage is async and not
 * reachable here, and by the time an async read resolved the site's own
 * scripts would already have sniffed the browser.
 *
 * Nothing here touches window size, innerWidth/innerHeight, or layout.
 * ========================================================================= */
(() => {
 try {
  const KEY = '__force_mobile__';
  const FLAG = '__forceMobileApplied';

  // A document can run this more than once (same-document navigations,
  // about:blank frames inheriting the realm). Stacking getters on our own
  // getters would be a mess.
  if (Object.prototype.hasOwnProperty.call(window, FLAG)) return;

  // ---- payload -----------------------------------------------------------
  const readPayload = () => {
    for (const store of ['sessionStorage', 'localStorage']) {
      try {
        const raw = window[store]?.getItem(KEY);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.on && typeof parsed.ua === 'string') return parsed;
      } catch { /* storage can throw in sandboxed / partitioned frames */ }
    }
    return null;
  };

  const P = readPayload();
  if (!P) return; // not enabled for this tab or origin — leave the page alone

  const OPT = P.options || {};
  const applied = [];
  const nativeToString = Function.prototype.toString;

  try {
    Object.defineProperty(window, FLAG, { value: true, configurable: true });
  } catch { /* non-fatal */ }

  /* Define an own property that shadows the prototype getter. */
  const def = (obj, prop, getter) => {
    try {
      Object.defineProperty(obj, prop, { get: getter, configurable: true, enumerable: true });
      applied.push(prop);
    } catch (e) {
      console.warn('[force-mobile] could not override', prop, e);
    }
  };

  /* Make a patched function stringify like a native one, so `fn.toString()`
     sniffing doesn't reveal the patch. */
  const masquerade = (patched, original) => {
    try {
      Object.defineProperty(patched, 'toString', {
        value: () => nativeToString.call(original),
        configurable: true, writable: true,
      });
      Object.defineProperty(patched, 'name', { value: original.name, configurable: true });
      Object.defineProperty(patched, 'length', { value: original.length, configurable: true });
    } catch {}
    return patched;
  };

  // ---- 1. User agent strings --------------------------------------------
  def(navigator, 'userAgent', () => P.ua);
  def(navigator, 'appVersion', () => P.ua.replace(/^Mozilla\//, ''));
  def(navigator, 'platform', () => P.platform);
  def(navigator, 'vendor', () => P.vendor);
  def(navigator, 'oscpu', () => undefined); // Firefox-only; keep it quiet

  // ---- 2. navigator.userAgentData (Client Hints, JS side) ----------------
  if (P.uaData) {
    const brands = Object.freeze(P.uaData.brands.map((b) => Object.freeze({ ...b })));
    const high = P.uaData.highEntropy || {};
    const uaData = {
      get brands() { return brands; },
      get mobile() { return P.uaData.mobile; },
      get platform() { return P.uaData.platform; },
      getHighEntropyValues(hints) {
        const out = { brands, mobile: P.uaData.mobile, platform: P.uaData.platform };
        for (const h of hints || []) if (h in high) out[h] = high[h];
        return Promise.resolve(out);
      },
      toJSON() {
        return { brands, mobile: P.uaData.mobile, platform: P.uaData.platform };
      },
    };
    Object.defineProperty(uaData, Symbol.toStringTag, { value: 'NavigatorUAData' });
    def(navigator, 'userAgentData', () => uaData);
  } else {
    // Safari/iOS exposes no userAgentData at all — remove it entirely so that
    // `'userAgentData' in navigator` is false, not merely undefined.
    try { delete Navigator.prototype.userAgentData; applied.push('userAgentData (removed)'); } catch {}
    try { delete navigator.userAgentData; } catch {}
  }

  // Note on `window.chrome`: under a Safari user agent it is a flat
  // contradiction, and it is what "true browser core" detectors read. It is
  // also non-configurable in Chrome — `delete` returns false and
  // defineProperty throws — so it cannot be hidden from here at any price.
  // Engine identity is not spoofable from page script; see the README.

  // ---- 3. Touch capability ----------------------------------------------
  def(navigator, 'maxTouchPoints', () => P.maxTouchPoints);
  def(navigator, 'msMaxTouchPoints', () => P.maxTouchPoints);

  // `'ontouchstart' in window` is the classic Modernizr-style probe.
  if (!('ontouchstart' in window)) {
    try {
      Object.defineProperty(window, 'ontouchstart', { value: null, writable: true, configurable: true });
      applied.push('ontouchstart');
    } catch {}
  }
  // Legacy probes some older bundles still use.
  for (const fn of ['createTouch', 'createTouchList']) {
    if (typeof document[fn] !== 'function') {
      try { document[fn] = masquerade(function () { return {}; }, function () {}); } catch {}
    }
  }
  // `window.orientation` exists only on mobile browsers.
  if (!('orientation' in window)) def(window, 'orientation', () => 0);

  // ---- 4. Media queries (JS side) ---------------------------------------
  // Desktop answers (pointer: fine) / (hover: hover); phones answer
  // (pointer: coarse) / (hover: none). Sites branch on this constantly.
  // Width queries are deliberately left alone — the viewport is real.
  const forcedAnswer = (query) => {
    const q = String(query).toLowerCase().replace(/\s+/g, '');
    let result = null;
    const set = (v) => { result = result === null ? v : result && v; };
    if (q.includes('pointer:coarse')) set(true);
    if (q.includes('pointer:fine')) set(false);
    if (q.includes('pointer:none')) set(false);
    if (q.includes('hover:none')) set(true);
    if (q.includes('hover:hover')) set(false);
    return result; // null => let the real engine answer
  };

  const realMatchMedia = window.matchMedia;
  if (typeof realMatchMedia === 'function') {
    const patched = function matchMedia(query) {
      const mql = realMatchMedia.call(window, query);
      const forced = forcedAnswer(query);
      if (forced === null || !mql) return mql;
      return new Proxy(mql, {
        get(target, key) {
          if (key === 'matches') return forced;
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
    window.matchMedia = masquerade(patched, realMatchMedia);
    applied.push('matchMedia');
  }

  // ---- 5. Optional extras ------------------------------------------------
  if (OPT.spoofHardware && P.hardware) {
    if (P.hardware.hardwareConcurrency !== undefined) {
      def(navigator, 'hardwareConcurrency', () => P.hardware.hardwareConcurrency);
    }
    def(navigator, 'deviceMemory', () => P.hardware.deviceMemory);
  }

  if (OPT.spoofScreen && P.screen) {
    const s = P.screen;
    // screen.* only — innerWidth/innerHeight are never touched, so the page
    // still lays out at the real window size.
    def(screen, 'width', () => s.width);
    def(screen, 'height', () => s.height);
    def(screen, 'availWidth', () => s.width);
    def(screen, 'availHeight', () => s.height);
    def(screen, 'colorDepth', () => s.colorDepth);
    def(screen, 'pixelDepth', () => s.pixelDepth);
  }

  // Let user scripts run strictly after the overrides are in place. They
  // listen for this rather than racing us at document_start.
  try {
    document.dispatchEvent(new CustomEvent('forcemobile:ready', { detail: { label: P.label } }));
  } catch {}

  if (OPT.verbose) {
    console.log(
      `%c👑 Boy, It's Mobile %c ${P.label} · ${P.scope || 'this tab'}\n%coverrode: ${applied.join(', ')}`,
      'background:#F2C21A;color:#0E1626;padding:2px 6px;border-radius:3px;font-weight:700',
      'color:#1A2F51;font-weight:bold', 'color:#888'
    );
  }
 } catch (err) {
    // Never take the host page down with us.
    console.error('[force-mobile] aborted:', err);
  }
})();
