/**
 * The side panel slides over the 3D stage and the picture glides aside with it. The stage keeps its size, so nothing has to be
 * rebuilt while the panel moves.
 *
 * onInset(now, goal): width in px that the panel covers at the left of the stage, now and when it has stopped. On a phone the panel
 * covers most of the stage: then never more than 55 %, or the picture would be squeezed into a slit.
 * The stage carries the covered width as --inset (for everything placed at its left edge) and as stage._inset (floating windows).
 */
export function followDrawer(layout, stage, onInset) {
  const drawer = layout?.querySelector('.leica-drawer');
  if (!drawer || !stage) return {now: () => 0, goal: () => 0, refresh() {}};
  let raf = 0, until = 0, now = -1, goal = -1, covered = -1;

  function measure() {
    const s = stage.getBoundingClientRect();
    if (s.width < 60) return false;                          // the tab is not on screen
    const d = drawer.getBoundingClientRect(), most = s.width * .55, limit = v => Math.max(0, Math.min(most, v));
    const wide = Math.max(0, d.right - s.left), full = layout.classList.contains('is-collapsed') ? 0 : drawer.offsetLeft + drawer.offsetWidth - (s.left - layout.getBoundingClientRect().left);
    const next = limit(wide), end = limit(full);
    if (Math.abs(wide - covered) > .2) { covered = wide; stage.style.setProperty('--inset', wide.toFixed(1) + 'px'); }
    if (Math.abs(next - now) < .3 && Math.abs(end - goal) < .3) return true;
    now = next; goal = end; stage._inset = end;
    onInset?.(now, goal);
    return true;
  }
  function tick(t) {
    measure();
    // a busy or covered page draws few frames: go on until the panel has really arrived
    raf = t < until || Math.abs(now - goal) > .3 && t < until + 8000 ? requestAnimationFrame(tick) : 0;
  }
  function follow() {
    until = performance.now() + 380;
    raf ||= requestAnimationFrame(tick);
  }
  drawer.addEventListener('transitionend', e => { if (e.target === drawer) measure(); });
  new MutationObserver(follow).observe(layout, {attributes: true, attributeFilter: ['class']});
  new ResizeObserver(() => { measure(); follow(); }).observe(stage);
  measure();
  return {now: () => Math.max(0, now), goal: () => Math.max(0, goal), refresh: measure};
}
