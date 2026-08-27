/* About / Privacy / Terms — the version comes from the manifest so it can
   never drift from what is actually installed. */
document.getElementById('version').textContent = chrome.runtime.getManifest().version;
document.getElementById('back').addEventListener('click', () => chrome.runtime.openOptionsPage());
