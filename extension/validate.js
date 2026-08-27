/* =========================================================================
 * force-mobile — config validation. Shared by the service worker and the
 * build script. Keeps a typo in config.js from silently arming a broken or
 * over-broad rule.
 * ========================================================================= */
(function (root) {
  // A registrable-looking domain: labels of a-z0-9-, not starting/ending in
  // '-', at least two of them. Deliberately rejects wildcards and bare TLDs.
  const DOMAIN_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

  function normalizeHost(raw) {
    let h = String(raw ?? '').trim().toLowerCase();
    h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // scheme
    h = h.split(/[/?#]/)[0];                      // path / query / fragment
    h = h.replace(/^\*\./, '');                   // leading *.
    h = h.replace(/:\d+$/, '');                   // port
    h = h.replace(/^\.+|\.+$/g, '');              // stray dots
    // Drop a leading 'www.' so pasting a full URL still covers the apex domain:
    // 'www.netflix.com' would otherwise never match plain 'netflix.com'. The
    // generated patterns cover all subdomains, so this only ever widens to what
    // the user already gets for a bare domain.
    if (h.startsWith('www.') && h.split('.').length > 2) h = h.slice(4);
    return h;
  }

  function validateConfig(cfg) {
    const errors = [];

    if (!cfg || typeof cfg !== 'object') {
      return { errors: ['config.js did not define FORCE_MOBILE_CONFIG'], hosts: [], profile: null };
    }

    const known = Object.keys(cfg.profiles || {});
    const profile = cfg.profiles?.[cfg.profile] ?? null;
    if (!profile) {
      errors.push(`unknown profile ${JSON.stringify(cfg.profile)} — expected one of: ${known.join(', ') || '(none defined)'}`);
    } else if (typeof profile.ua !== 'string' || !profile.ua) {
      errors.push(`profile "${cfg.profile}" has no user-agent string`);
    }

    const hosts = [];
    for (const raw of Array.isArray(cfg.hosts) ? cfg.hosts : []) {
      const h = normalizeHost(raw);
      if (!h) {
        errors.push(`empty host entry: ${JSON.stringify(raw)}`);
      } else if (h.includes('*')) {
        errors.push(`wildcards are not supported: ${JSON.stringify(raw)} — use the bare domain, subdomains are covered automatically`);
      } else if (!DOMAIN_RE.test(h)) {
        errors.push(`not a valid domain: ${JSON.stringify(raw)}`);
      } else if (!hosts.includes(h)) {
        hosts.push(h);
      }
    }
    if (!hosts.length) errors.push('no valid hosts configured — nothing would be spoofed');

    return { errors, hosts, profile };
  }

  // Chrome match patterns / DNR domains derived from a validated host list.
  const matchPatterns = (hosts) => hosts.flatMap((h) => [`*://${h}/*`, `*://*.${h}/*`]);

  root.FORCE_MOBILE_VALIDATE = { normalizeHost, validateConfig, matchPatterns };
})(globalThis);
