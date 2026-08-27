/* force-mobile — syntax checker, sandboxed.
   Parses a candidate user script and reports whether it would throw at load.
   new Function() compiles without executing the body, so nothing here runs. */
window.addEventListener('message', (event) => {
  const { id, code } = event.data || {};
  if (typeof id !== 'number' || typeof code !== 'string') return;

  let ok = true;
  let error = null;
  try {
    new Function(code); // eslint-disable-line no-new-func -- parse only
  } catch (err) {
    ok = false;
    error = String(err && err.message ? err.message : err);
  }

  event.source?.postMessage({ id, ok, error }, '*');
});
