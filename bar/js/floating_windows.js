/**
 * Movable, dockable, and resizable floating overlay windows inside 3D stages.
 *
 * - Drag by the header bar to move anywhere inside the stage; windows snap gently
 *   to stage edges (14 px threshold -> 12 px margin) and stay docked wherever left.
 * - Drag any of the 8 edge/corner handles (including left & top when right-docked)
 *   to extend or shrink the window, redrawing internal canvases via onResize().
 * - Double-click the header bar to reset a window back to its default dock & size.
 * - Persists custom positions/sizes safely in localStorage with strict clamping on
 *   restore and on every stage resize so windows can never clip off-screen.
 */

const STORAGE_KEY = 'kinocam.floatingWindows.v1';
const MARGIN = 12;
const MIN_MARGIN = 8;
const SNAP = 14;
const BASE_Z = 16;
const MAX_Z = 24;

let topZ = BASE_Z;
const registry = new Set();

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveStore(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch { /* ignore storage restrictions */ }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function raiseWindow(el) {
  if (++topZ > MAX_Z) {
    // Re-normalize sibling floating windows back into [BASE_Z, MAX_Z]
    const ordered = Array.from(registry)
      .filter((w) => w.el !== el)
      .sort((a, b) => (Number(a.el.style.zIndex) || BASE_Z) - (Number(b.el.style.zIndex) || BASE_Z));
    let z = BASE_Z;
    for (const w of ordered) w.el.style.zIndex = String(z++);
    topZ = Math.min(MAX_Z, z);
  }
  el.style.zIndex = String(topZ);
}

const HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export function makeFloatingWindow(el, {
  id = el?.id,
  handleSelector = '.map-win__head, header',
  minWidth = 260,
  minHeight = 180,
  defaultAnchor = 'bottom-right',
  onResize = null,
  onLayoutChange = null,
} = {}) {
  if (!el || !id) return null;
  const stage = el.parentElement;
  const header = el.querySelector(handleSelector);
  if (!stage || !header) return null;

  el.classList.add('fw-window');
  header.classList.add('fw-head');
  if (!header.title) {
    header.title = 'Drag to move · drag edges or corners to resize · double-click to reset dock';
  }

  // Subtle grip dots at the start of the header bar
  if (!header.querySelector('.fw-grip')) {
    const grip = document.createElement('span');
    grip.className = 'fw-grip';
    grip.setAttribute('aria-hidden', 'true');
    header.prepend(grip);
  }

  // Inject 8 resize handles (all edges + corners so right-docked windows extend inward cleanly)
  for (const dir of HANDLES) {
    if (el.querySelector(`.fw-resizer--${dir}`)) continue;
    const h = document.createElement('div');
    h.className = `fw-resizer fw-resizer--${dir}`;
    h.dataset.fwDir = dir;
    h.setAttribute('aria-hidden', 'true');
    el.appendChild(h);
  }

  let state = loadStore()[id] || null;
  let rafResize = 0;
  let interacting = false;
  let prevHidden = el.hidden;
  let prevMin = el.classList.contains('is-min');

  function notifyLayout() {
    onLayoutChange?.(id, el);
  }

  function scheduleResizeCallback() {
    if (!onResize || rafResize) return;
    rafResize = requestAnimationFrame(() => {
      rafResize = 0;
      if (!el.hidden && !el.classList.contains('is-min')) onResize();
    });
  }

  function stageSize() {
    const r = stage.getBoundingClientRect();
    return { w: Math.max(0, r.width), h: Math.max(0, r.height) };
  }

  /** Left end of the stage for windows: the side panel covers what lies before it (drawer_follow.js). */
  const edge = () => stage._inset || 0;

  function isVisible() {
    if (el.hidden) return false;
    const { w, h } = stageSize();
    return w > 40 && h > 40;
  }

  function persist() {
    const store = loadStore();
    if (state) store[id] = state;
    else delete store[id];
    saveStore(store);
  }

  function captureCurrentRect() {
    const sr = stage.getBoundingClientRect();
    const wr = el.getBoundingClientRect();
    return {
      left: wr.left - sr.left,
      top: wr.top - sr.top,
      width: wr.width,
      height: wr.height,
      stageW: sr.width,
      stageH: sr.height,
    };
  }

  function applyState() {
    if (!state || !isVisible()) return;
    const { w: sw, h: sh } = stageSize(), x0 = edge();
    const minimized = el.classList.contains('is-min');

    el.classList.add('is-floated');
    el.style.right = 'auto';
    el.style.bottom = 'auto';

    if (minimized) {
      el.classList.remove('is-resized');
      el.style.width = '';
      el.style.height = '';
      el.style.maxHeight = '';
    } else if (state.resized && Number.isFinite(state.width) && Number.isFinite(state.height)) {
      const maxW = Math.max(minWidth, sw - x0 - 2 * MIN_MARGIN);
      const maxH = Math.max(minHeight, sh - 2 * MIN_MARGIN);
      const w = clamp(Math.round(state.width), Math.min(minWidth, maxW), maxW);
      const h = clamp(Math.round(state.height), Math.min(minHeight, maxH), maxH);
      el.classList.add('is-resized');
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.maxHeight = `${maxH}px`;
    } else {
      el.classList.remove('is-resized');
      const most = Math.max(160, sw - x0 - 16);
      el.style.width = Number.isFinite(state.width) && state.width > 0 ? `${Math.round(clamp(state.width, Math.min(minWidth, most), most))}px` : '';
      el.style.height = '';
      el.style.maxHeight = `${Math.max(160, Math.round(sh - 2 * MIN_MARGIN))}px`;
    }

    const wr = el.getBoundingClientRect();
    const ww = wr.width || minWidth;
    const wh = wr.height || minHeight;

    let left;
    if (state.anchorX === 'right') left = sw - ww - (state.rightOffset ?? MARGIN);
    else if (state.anchorX === 'left') left = x0 + (state.leftOffset ?? MARGIN);
    else left = Number.isFinite(state.left) ? state.left : sw - ww - MARGIN;

    let top;
    if (state.anchorY === 'bottom') top = sh - wh - (state.bottomOffset ?? MARGIN);
    else if (state.anchorY === 'top') top = state.topOffset ?? MARGIN;
    else top = Number.isFinite(state.top) ? state.top : (defaultAnchor.includes('top') ? MARGIN : sh - wh - MARGIN);

    left = clamp(Math.round(left), Math.round(x0) + MIN_MARGIN, Math.max(Math.round(x0) + MIN_MARGIN, Math.round(sw - ww - MIN_MARGIN)));
    top = clamp(Math.round(top), MIN_MARGIN, Math.max(MIN_MARGIN, Math.round(sh - wh - MIN_MARGIN)));

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    scheduleResizeCallback();
    notifyLayout();
  }

  function updateAnchorsFromBox(left, top, width, height, sw, sh, resized) {
    const x0 = edge();
    let anchorX = 'free', leftOffset = left - x0, rightOffset = sw - (left + width);
    if (leftOffset <= MARGIN + SNAP) { anchorX = 'left'; left = x0 + MARGIN; leftOffset = MARGIN; }
    else if (rightOffset <= MARGIN + SNAP) { anchorX = 'right'; left = Math.max(MIN_MARGIN, sw - width - MARGIN); rightOffset = MARGIN; }

    let anchorY = 'free', topOffset = top, bottomOffset = sh - (top + height);
    if (top <= MARGIN + SNAP) { anchorY = 'top'; top = MARGIN; topOffset = MARGIN; }
    else if (bottomOffset <= MARGIN + SNAP) { anchorY = 'bottom'; top = Math.max(MIN_MARGIN, sh - height - MARGIN); bottomOffset = MARGIN; }

    state = {
      anchorX,
      anchorY,
      left: Math.round(left),
      top: Math.round(top),
      leftOffset: Math.round(leftOffset),
      rightOffset: Math.round(rightOffset),
      topOffset: Math.round(topOffset),
      bottomOffset: Math.round(bottomOffset),
      width: resized ? Math.round(width) : (state?.resized ? state.width : null),
      height: resized ? Math.round(height) : (state?.resized ? state.height : null),
      resized: Boolean(resized || state?.resized),
    };
  }

  function reset() {
    state = null;
    persist();
    el.classList.remove('is-floated', 'is-resized', 'is-dragging', 'is-resizing');
    el.style.left = '';
    el.style.top = '';
    el.style.right = '';
    el.style.bottom = '';
    el.style.width = '';
    el.style.height = '';
    el.style.maxHeight = '';
    scheduleResizeCallback();
    notifyLayout();
  }

  // Bring clicked window above siblings
  el.addEventListener('pointerdown', () => raiseWindow(el));

  // Drag by header bar
  header.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button, select, input, a, label, .fw-resizer')) return;
    e.preventDefault();
    raiseWindow(el);

    const start = captureCurrentRect();
    if (start.stageW < 40 || start.stageH < 40) return;
    const startX = e.clientX, startY = e.clientY;
    let moved = false;
    let curLeft = start.left, curTop = start.top;

    interacting = true;
    el.classList.add('is-dragging');
    header.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      const { w: sw, h: sh } = stageSize();
      const wr = el.getBoundingClientRect(), x0 = edge();
      const ww = wr.width, wh = wr.height;
      el.classList.add('is-floated');
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      let nextL = clamp(start.left + dx, x0 + MIN_MARGIN, Math.max(x0 + MIN_MARGIN, sw - ww - MIN_MARGIN));
      let nextT = clamp(start.top + dy, MIN_MARGIN, Math.max(MIN_MARGIN, sh - wh - MIN_MARGIN));
      // Subtle live magnetic edge snap for effortless docking
      if (Math.abs(nextL - x0 - MARGIN) <= SNAP) nextL = x0 + MARGIN;
      else if (Math.abs(sw - ww - nextL - MARGIN) <= SNAP) nextL = Math.max(MIN_MARGIN, sw - ww - MARGIN);
      if (Math.abs(nextT - MARGIN) <= SNAP) nextT = MARGIN;
      else if (Math.abs(sh - wh - nextT - MARGIN) <= SNAP) nextT = Math.max(MIN_MARGIN, sh - wh - MARGIN);
      curLeft = Math.round(nextL);
      curTop = Math.round(nextT);
      el.style.left = `${curLeft}px`;
      el.style.top = `${curTop}px`;
    };

    const onEnd = (ev) => {
      interacting = false;
      el.classList.remove('is-dragging');
      try { header.releasePointerCapture(ev.pointerId); } catch {}
      header.removeEventListener('pointermove', onMove);
      header.removeEventListener('pointerup', onEnd);
      header.removeEventListener('pointercancel', onEnd);
      if (!moved) return;
      const { w: sw, h: sh } = stageSize();
      const wr = el.getBoundingClientRect();
      updateAnchorsFromBox(curLeft, curTop, wr.width, wr.height, sw, sh, el.classList.contains('is-resized'));
      applyState();
      persist();
    };

    header.addEventListener('pointermove', onMove);
    header.addEventListener('pointerup', onEnd);
    header.addEventListener('pointercancel', onEnd);
  });

  // Double-click header resets back to default docked corner & size
  header.addEventListener('dblclick', (e) => {
    if (e.target.closest('button, select, input, a, label, .fw-resizer')) return;
    reset();
  });

  // Resize from any edge or corner handle
  el.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.fw-resizer');
    if (!handle || e.button !== 0 || el.classList.contains('is-min')) return;
    e.preventDefault();
    e.stopPropagation();
    raiseWindow(el);

    const dir = handle.dataset.fwDir || 'se';
    const start = captureCurrentRect();
    if (start.stageW < 40 || start.stageH < 40) return;
    const startX = e.clientX, startY = e.clientY;
    let curL = start.left, curT = start.top, curW = start.width, curH = start.height;

    interacting = true;
    el.classList.add('is-floated', 'is-resized', 'is-resizing');
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.style.left = `${Math.round(curL)}px`;
    el.style.top = `${Math.round(curT)}px`;
    el.style.width = `${Math.round(curW)}px`;
    el.style.height = `${Math.round(curH)}px`;
    el.style.maxHeight = `${Math.max(minHeight, Math.round(start.stageH - 2 * MIN_MARGIN))}px`;
    handle.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const { w: sw, h: sh } = stageSize();
      const effMinW = Math.min(minWidth, Math.max(180, sw - 2 * MIN_MARGIN));
      const effMinH = Math.min(minHeight, Math.max(140, sh - 2 * MIN_MARGIN));

      let l = start.left, t = start.top, r = start.left + start.width, b = start.top + start.height;
      if (dir.includes('e')) r = clamp(r + dx, l + effMinW, sw - MIN_MARGIN);
      if (dir.includes('w')) l = clamp(l + dx, edge() + MIN_MARGIN, r - effMinW);
      if (dir.includes('s')) b = clamp(b + dy, t + effMinH, sh - MIN_MARGIN);
      if (dir.includes('n')) t = clamp(t + dy, MIN_MARGIN, b - effMinH);

      curL = Math.round(l);
      curT = Math.round(t);
      curW = Math.round(r - l);
      curH = Math.round(b - t);

      el.style.left = `${curL}px`;
      el.style.top = `${curT}px`;
      el.style.width = `${curW}px`;
      el.style.height = `${curH}px`;
      el.style.maxHeight = `${Math.max(effMinH, Math.round(sh - 2 * MIN_MARGIN))}px`;
      scheduleResizeCallback();
    };

    const onEnd = (ev) => {
      interacting = false;
      el.classList.remove('is-resizing');
      try { handle.releasePointerCapture(ev.pointerId); } catch {}
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
      const { w: sw, h: sh } = stageSize();
      updateAnchorsFromBox(curL, curT, curW, curH, sw, sh, true);
      applyState();
      persist();
    };

    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  });

  // Keep docked windows clamped whenever stage resizes or window visibility / minimize toggles
  const ro = new ResizeObserver(() => {
    if (interacting) return;
    if (state && isVisible()) applyState();
    else if (isVisible()) { scheduleResizeCallback(); notifyLayout(); }
  });
  ro.observe(stage);

  const mo = new MutationObserver(() => {
    const nowHidden = el.hidden;
    const nowMin = el.classList.contains('is-min');
    if (nowHidden === prevHidden && nowMin === prevMin) return;
    prevHidden = nowHidden;
    prevMin = nowMin;
    if (interacting) return;
    requestAnimationFrame(() => {
      if (state && isVisible()) applyState();
      else {
        if (isVisible()) scheduleResizeCallback();
        notifyLayout();
      }
    });
  });
  mo.observe(el, { attributes: true, attributeFilter: ['hidden', 'class'] });

  const ctrl = {
    el,
    id,
    sync: () => { if (state && isVisible()) applyState(); else if (isVisible()) scheduleResizeCallback(); },
    reset,
    raise: () => raiseWindow(el),
  };
  registry.add(ctrl);

  if (state && isVisible()) {
    requestAnimationFrame(() => applyState());
  }

  return ctrl;
}
