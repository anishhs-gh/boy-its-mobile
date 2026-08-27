/* =========================================================================
 * force-mobile — reconciler. ISOLATED world, document_start.
 *
 * The MAIN-world script can only read page storage, and the service worker is
 * the authority on what should be enabled. This bridges the two: it refreshes
 * the stored payload for remembered sites so a settings change propagates,
 * and clears a stale payload for a site that has been forgotten.
 * ========================================================================= */
(() => {
  const KEY = '__force_mobile__';
  const SEEDED = '__force_mobile_seeded__';

  // Read BEFORE any await — this is what the MAIN-world script saw a moment
  // ago, and therefore whether it applied on this load.
  let hadPayload = null;
  try {
    hadPayload = localStorage.getItem(KEY) || sessionStorage.getItem(KEY);
  } catch { return; } // storage unavailable (sandboxed frame) — nothing to do

  chrome.runtime.sendMessage({ type: 'payload', origin: location.origin })
    .then((res) => {
      if (!res) return;

      if (!res.remembered) {
        // Forgotten site: drop the leftover so it can't linger.
        try { localStorage.removeItem(KEY); } catch {}
        return;
      }

      const json = JSON.stringify(res.payload);
      try { localStorage.setItem(KEY, json); } catch { return; }

      // First visit to this exact origin (a new subdomain of a remembered
      // site, say): the payload didn't exist when the page started, so nothing
      // was spoofed. Reload once — guarded, so this can never loop. Skipped
      // entirely when auto-reload is off; the next load picks it up instead.
      if (!hadPayload && res.autoReload !== false) {
        let seeded = null;
        try { seeded = sessionStorage.getItem(SEEDED); } catch {}
        if (!seeded) {
          try { sessionStorage.setItem(SEEDED, '1'); } catch {}
          location.reload();
        }
      }
    })
    .catch(() => { /* worker asleep or extension reloading — harmless */ });
})();
