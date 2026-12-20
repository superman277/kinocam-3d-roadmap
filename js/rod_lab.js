// Advanced-mode PIN lock (presentation lock only: no credentials or authentication service).
// The separate rod overlay is gone: the Nichia head now lives in the Design, Lighting Lab,
// Thermal and Explode views of the app itself (uv_head.js).
const $ = id => document.getElementById('rod-' + id);
const HASH = '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92';

export function createRodLab({setAdvancedMode}) {
  let unlocked = false, pending = null;
  const dialog = $('pin'), code = $('code'), error = $('pin-error');
  function request(done) {
    if (unlocked) { done?.(); return; }
    pending = done;
    if (!dialog.open) { error.textContent = ''; code.value = ''; dialog.showModal(); code.focus(); }
  }
  $('pin-form').onsubmit = async e => {
    e.preventDefault();
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code.value));
    if (!dialog.open) return;
    if ([...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, '0')).join('') !== HASH) {
      error.textContent = 'Incorrect PIN. Try again.'; code.select(); return;
    }
    const action = pending;
    pending = null; code.value = ''; dialog.close();
    unlocked = true; setAdvancedMode(true); action?.();
  };
  dialog.oncancel = () => { pending = null; code.value = ''; };
  $('close-pin').addEventListener('click', () => { pending = null; code.value = ''; dialog.close(); });
  function lock() {
    unlocked = false; pending = null;
    if (dialog.open) dialog.close();
  }
  return {request, lock, isUnlocked: () => unlocked, syncTab: () => false, camera: () => false};
}
