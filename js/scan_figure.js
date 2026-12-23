/**
 * Small drawing in the Data panel: how much of the belt the line covers, and how the lines follow each other along the belt.
 * Red: flour that no line sees.
 */
const NS = 'http://www.w3.org/2000/svg', W = 264, MM = W / 58, PITCH = 26.4;

export function createScanFigure(host) {
  if (!host) return {update() {}};
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} 104`);
  svg.setAttribute('role', 'img');
  const add = (name, attrs, parent = svg) => { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.append(e); return e; };
  const clip = add('clipPath', {id: 'scan-figure-clip'}); add('rect', {x: 0, y: 62, width: W, height: 24, rx: 2}, clip);
  const belt = add('rect', {class: 'fig-belt', y: 6, height: 26, rx: 2}), missL = add('rect', {class: 'fig-miss', y: 6, height: 26}), missR = add('rect', {class: 'fig-miss', y: 6, height: 26});
  const line = add('rect', {class: 'fig-line', y: 15, height: 8, rx: 1.5});
  const beltText = add('text', {class: 'fig-text', x: 0, y: 46}), lineText = add('text', {class: 'fig-text fig-text--line', x: W, y: 46, 'text-anchor': 'end'});
  add('rect', {class: 'fig-gap', x: 0, y: 62, width: W, height: 24, rx: 2});
  const run = add('g', {class: 'fig-run'}, add('g', {'clip-path': 'url(#scan-figure-clip)'}));
  const strips = Array.from({length: 12}, (_, i) => add('rect', {class: 'fig-strip', x: (i - 1) * PITCH, y: 62, height: 24}, run));
  const stepText = add('text', {class: 'fig-text', x: 0, y: 100}), gapText = add('text', {class: 'fig-text fig-text--gap', x: W, y: 100, 'text-anchor': 'end'});
  host.replaceChildren(svg);
  const mm = v => v < .1 ? (v * 1000).toFixed(1) + ' µm' : v.toFixed(2) + ' mm', put = (e, x, w) => { e.style.x = x.toFixed(2) + 'px'; e.style.width = Math.max(0, w).toFixed(2) + 'px'; };
  let last = '';
  return {
    update(m, moving = true) {
      const key = [m.belt_width_mm, m.fov_x_mm, m.step_mm, m.dy_eff_mm, m.unsampled_mm, moving].join();
      if (key === last) return;
      last = key;
      const b = m.belt_width_mm * MM, f = Math.min(W, m.fov_x_mm * MM), miss = Math.max(0, (b - f) / 2);
      put(belt, (W - b) / 2, b); put(line, (W - f) / 2, f);
      put(missL, (W - b) / 2, miss); put(missR, (W + b) / 2 - miss, miss);
      const share = Math.min(1, m.dy_eff_mm / m.step_mm);
      for (const [i, s] of strips.entries()) put(s, (i - 1) * PITCH, PITCH * share - (share > .985 ? .9 : 0));
      beltText.textContent = `belt ${Math.round(m.belt_width_mm)} mm`;
      lineText.textContent = `line ${m.fov_x_mm.toFixed(1)} mm`;
      stepText.textContent = `a line every ${mm(m.step_mm)}`;
      gapText.textContent = m.unsampled_mm > 0 ? `${mm(m.unsampled_mm)} not seen` : '';
      run.style.animationPlayState = moving ? 'running' : 'paused';
      svg.setAttribute('aria-label', `The line covers ${Math.min(100, m.belt_coverage_pct).toFixed(0)} percent of the belt. ${stepText.textContent}. ${gapText.textContent || 'No gaps'}.`);
    },
  };
}
