/**
 * Number fields that look the same in every browser language. A field of type "number" shows "23,0" in a French browser while the
 * rest of the page writes 23.0. These fields always write a point, and take a comma as well. Arrow keys change the value.
 */
export function numberField(el) {
  if (!el || el.type !== 'number') return el;
  const lo = el.min === '' ? -Infinity : Number(el.min), hi = el.max === '' ? Infinity : Number(el.max), step = Number(el.step);
  const start = el.getAttribute('value') ?? '';
  el.type = 'text';
  el.inputMode = 'decimal';
  el.autocomplete = 'off';
  el.spellcheck = false;
  if (!el.value) el.value = start;
  Object.defineProperty(el, 'valueAsNumber', {
    get: () => /\d/.test(el.value) ? Number(el.value) : NaN,
    set: v => { el.value = String(v); },
  });
  const tell = type => el.dispatchEvent(new Event(type, {bubbles: true}));
  el.addEventListener('beforeinput', e => { if (e.data && /[^\d.,+\-eE\s]/.test(e.data)) e.preventDefault(); });
  el.addEventListener('input', () => {
    if (!el.value.includes(',')) return;
    const at = el.selectionStart;
    el.value = el.value.replace(/,/g, '.');
    el.setSelectionRange(at, at);
  }, true);
  el.addEventListener('focus', () => el.select());
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter') { tell('change'); el.blur(); return; }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const now = el.valueAsNumber;
    if (!Number.isFinite(now)) return;
    // without a fixed step: one unit of the second digit (0.35 -> 0.36, 24 -> 25)
    const by = (step > 0 ? step : 10 ** Math.floor(Math.log10(Math.max(Math.abs(now), 1e-3)) - 1)) * (e.shiftKey ? 10 : 1);
    const next = Math.min(hi, Math.max(lo, now + (e.key === 'ArrowUp' ? by : -by)));
    el.value = String(+next.toPrecision(10));
    tell('input');
  });
  return el;
}
