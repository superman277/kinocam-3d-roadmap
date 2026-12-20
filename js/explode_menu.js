/**
 * Explode header menu (own dropdown, like Report): the UV head's service sequence,
 * step by step, with a scrubber and play. Works in every tab.
 */
export function createExplodeMenu({uvHead, getSceneView, jumpCameraPreset, menu}) {
  const $ = s => menu.querySelector(s);
  const list = $('#explode-steps'), slider = $('#explode-slider'), play = $('#btn-explode-play'), note = $('#explode-note');
  let raf = 0, goal = 0;
  list.innerHTML = uvHead.STEPS.map((s, i) => `<button type="button" class="tb-menu__item explode-step" data-explode-step="${i}">
    <span class="explode-step__n">${i}</span><span>${s}</span></button>`).join('');

  function show(p) {
    uvHead.setExplode(p);
    slider.value = String(p);
    slider.style.setProperty('--fill', (100 * p / 8) + '%');
    const k = Math.round(p);
    for (const b of list.querySelectorAll('[data-explode-step]')) {
      const i = Number(b.dataset.explodeStep);
      b.classList.toggle('is-active', i === k);
      b.classList.toggle('is-done', i > 0 && i < p - .01);
    }
    note.textContent = k === 0 ? 'Assembled on the rig.' : `Step ${k} of 8 · ${uvHead.STEPS[k]}`;
  }
  function ensureView() {
    const v = getSceneView?.();
    if (!uvHead.isInstalled()) uvHead.install();
    if (v && !v.opticsInView?.('uv')) { v.setFocusBand?.('uv'); jumpCameraPreset?.('led'); }
  }
  function animateTo(target) {
    goal = Math.max(0, Math.min(8, target));
    cancelAnimationFrame(raf);
    let last = performance.now();
    const tick = now => {
      const p = uvHead.state.explode, dt = Math.min(.05, (now - last) / 1000);
      last = now;
      const next = p + Math.sign(goal - p) * Math.min(Math.abs(goal - p), dt * 1.6);
      show(next);
      if (Math.abs(goal - next) > 1e-4) raf = requestAnimationFrame(tick);
      else { raf = 0; play.textContent = goal >= 8 ? '◀ Assemble' : '▶ Explode'; }
    };
    play.textContent = '❚❚';
    raf = requestAnimationFrame(tick);
  }
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-explode-step]');
    if (!b) return;
    ensureView();
    animateTo(Number(b.dataset.explodeStep));
  });
  slider.addEventListener('input', () => { cancelAnimationFrame(raf); raf = 0; ensureView(); show(Number(slider.value)); });
  play.addEventListener('click', () => {
    ensureView();
    if (raf) { cancelAnimationFrame(raf); raf = 0; play.textContent = '▶ Explode'; return; }
    animateTo(uvHead.state.explode >= 7.99 ? 0 : 8);
  });
  $('#btn-explode-prev').addEventListener('click', () => { ensureView(); animateTo(Math.ceil(uvHead.state.explode - 1.001)); });
  $('#btn-explode-next').addEventListener('click', () => { ensureView(); animateTo(Math.floor(uvHead.state.explode + 1.001)); });
  $('#btn-explode-reset').addEventListener('click', () => animateTo(0));
  menu.addEventListener('toggle', () => { if (menu.open) { ensureView(); show(uvHead.state.explode); } });
  show(0);
  // Deferred so the click that asked for it does not close it again.
  return {open() { setTimeout(() => { menu.open = true; ensureView(); }, 0); }, show};
}
