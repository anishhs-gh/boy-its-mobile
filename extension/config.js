/* =========================================================================
 * force-mobile — device profiles.
 *
 * Built-in profiles are assembled by the same two factories the custom-profile
 * editor uses, so a hand-made profile is a first-class citizen rather than a
 * degraded one. Everything a site can read is derived from one spec: the JS
 * overrides and the Client Hint request headers can't drift apart.
 *
 * Version strings age. They are trivial to bump here, and the custom editor
 * lets you do it without touching this file.
 * ========================================================================= */
(function (root) {

  /* Chromium-based mobile browser: has navigator.userAgentData and sends
     Sec-CH-UA-* request headers. */
  function chromium(spec) {
    const major = String(spec.chromeVersion).split('.')[0];
    const full = spec.chromeVersion;
    const brands = [
      { brand: 'Not)A;Brand', version: '99' },
      { brand: 'Google Chrome', version: major },
      { brand: 'Chromium', version: major },
    ];
    const fullVersionList = [
      { brand: 'Not)A;Brand', version: '99.0.0.0' },
      { brand: 'Google Chrome', version: full },
      { brand: 'Chromium', version: full },
    ];
    const quoted = (list) => list.map((b) => `"${b.brand}";v="${b.version}"`).join(', ');

    return {
      label: spec.label,
      ua: spec.ua,
      platform: spec.platform ?? 'Linux armv8l',
      vendor: spec.vendor ?? 'Google Inc.',
      maxTouchPoints: spec.maxTouchPoints ?? 5,
      screen: spec.screen,
      hardware: spec.hardware ?? { hardwareConcurrency: 8, deviceMemory: 8 },
      uaData: {
        mobile: spec.mobile !== false,
        platform: spec.chPlatform ?? 'Android',
        brands,
        highEntropy: {
          architecture: '', bitness: '', wow64: false,
          model: spec.model ?? '',
          platformVersion: spec.platformVersion ?? '',
          uaFullVersion: full,
          fullVersionList,
        },
      },
      headers: [
        { header: 'sec-ch-ua', operation: 'set', value: quoted(brands) },
        { header: 'sec-ch-ua-mobile', operation: 'set', value: spec.mobile === false ? '?0' : '?1' },
        { header: 'sec-ch-ua-platform', operation: 'set', value: `"${spec.chPlatform ?? 'Android'}"` },
        { header: 'sec-ch-ua-platform-version', operation: 'set', value: `"${spec.platformVersion ?? ''}"` },
        { header: 'sec-ch-ua-model', operation: 'set', value: `"${spec.model ?? ''}"` },
        { header: 'sec-ch-ua-full-version-list', operation: 'set', value: quoted(fullVersionList) },
      ],
    };
  }

  /* Safari: implements no Client Hints at all — so userAgentData is removed
     from the page, and the headers are stripped rather than rewritten. */
  function safari(spec) {
    return {
      label: spec.label,
      ua: spec.ua,
      platform: spec.platform ?? 'iPhone',
      vendor: spec.vendor ?? 'Apple Computer, Inc.',
      maxTouchPoints: spec.maxTouchPoints ?? 5,
      screen: spec.screen,
      hardware: spec.hardware ?? { hardwareConcurrency: 4, deviceMemory: undefined },
      uaData: null,
      headers: [
        'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform',
        'sec-ch-ua-platform-version', 'sec-ch-ua-model', 'sec-ch-ua-full-version-list',
      ].map((header) => ({ header, operation: 'remove' })),
    };
  }

  /* A stored custom spec -> a profile. Same output shape as the built-ins. */
  function fromCustom(spec) {
    const base = {
      label: spec.label || 'Custom',
      ua: spec.ua || '',
      platform: spec.platform,
      vendor: spec.vendor,
      maxTouchPoints: Number(spec.maxTouchPoints) || 0,
      screen: spec.screen,
    };
    return spec.clientHints
      ? chromium({
          ...base,
          chromeVersion: spec.clientHints.chromeVersion || '138.0.0.0',
          chPlatform: spec.clientHints.platform || 'Android',
          platformVersion: spec.clientHints.platformVersion || '',
          model: spec.clientHints.model || '',
          mobile: spec.clientHints.mobile !== false,
        })
      : safari(base);
  }

  const CHROME = '138.0.0.0';
  const IOS_UA = (v) =>
    `Mozilla/5.0 (iPhone; CPU iPhone OS ${v.replace(/\./g, '_')} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v} Mobile/15E148 Safari/604.1`;
  const ANDROID_UA = (model, tablet) =>
    `Mozilla/5.0 (Linux; Android 14; ${model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME} ${tablet ? '' : 'Mobile '}Safari/537.36`;

  root.FORCE_MOBILE_PROFILE_FACTORY = { chromium, safari, fromCustom };

  root.FORCE_MOBILE_CONFIG = {
    defaults: {
      profile: 'pixel-8',
      // A user agent is only read at navigation time, so a toggle does nothing
      // until the page reloads. On by default; off leaves the reload to you.
      autoReload: true,
      options: {
        // Report a phone-ish core count / RAM.
        spoofHardware: false,
        // Lie about screen.width/height (NOT innerWidth/innerHeight — the
        // window stays exactly as large as you sized it).
        spoofScreen: false,
        // Log a banner to the page console listing what was overridden.
        verbose: true,
      },
    },

    profiles: {
      'pixel-8': chromium({
        label: 'Pixel 8 · Android 14',
        ua: ANDROID_UA('Pixel 8'),
        model: 'Pixel 8', platformVersion: '14.0.0', chromeVersion: CHROME,
        screen: { width: 412, height: 915, pixelDepth: 24, colorDepth: 24 },
      }),

      'galaxy-s24': chromium({
        label: 'Galaxy S24 · Android 14',
        ua: ANDROID_UA('SM-S921B'),
        model: 'SM-S921B', platformVersion: '14.0.0', chromeVersion: CHROME,
        screen: { width: 360, height: 780, pixelDepth: 24, colorDepth: 24 },
      }),

      'android-tablet': chromium({
        label: 'Galaxy Tab S9 · Android tablet',
        ua: ANDROID_UA('SM-X710', true),
        model: 'SM-X710', platformVersion: '14.0.0', chromeVersion: CHROME,
        // Android tablets send Sec-CH-UA-Mobile: ?0 and omit "Mobile" from the
        // UA — which is exactly how sites tell tablet from phone.
        mobile: false,
        screen: { width: 800, height: 1280, pixelDepth: 24, colorDepth: 24 },
      }),

      'iphone-15': safari({
        label: 'iPhone 15 · iOS 18.5',
        ua: IOS_UA('18.5'),
        screen: { width: 393, height: 852, pixelDepth: 32, colorDepth: 32 },
      }),

      'iphone-se': safari({
        label: 'iPhone SE · small screen',
        ua: IOS_UA('18.5'),
        screen: { width: 375, height: 667, pixelDepth: 32, colorDepth: 32 },
      }),

      'ipad': safari({
        label: 'iPad · iPadOS 18.5',
        // iPad's "Request Mobile Website" user agent. Detectors read this as a
        // tablet, which is what you want when you pick "iPad".
        ua: 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
        platform: 'iPad',
        screen: { width: 1024, height: 1366, pixelDepth: 24, colorDepth: 24 },
      }),

      'ipad-desktop': safari({
        label: 'iPad · desktop-class UA (reads as a Mac)',
        // Not a mistake, and not a bug to report: since iPadOS 13 this is what
        // Safari on iPad sends by default. Every UA-based detector calls it
        // "Desktop / macOS", because the only tell is platform 'MacIntel'
        // together with maxTouchPoints > 1. Pick this one to test how a site
        // treats that case; pick plain 'iPad' to be seen as a tablet.
        ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
        platform: 'MacIntel',
        screen: { width: 1024, height: 1366, pixelDepth: 24, colorDepth: 24 },
      }),
    },
  };
})(globalThis);
