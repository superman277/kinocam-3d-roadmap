/**
 * Second tab of the Studio menu: the solvers for heat, light and air of the UV line heads. They run in the page of the light heads (bar/js/simulate.js);
 * this file starts them, tells how long it will take, and shows numbers, curves and what they are checked against.
 */
import {controls, clock, el} from './panel.js';
import {measure, chipName, speeds} from './speed.js';

const STORE = 'kinocam.sim.v1', DEFAULTS = {power: 1, heatMode: 'warm', heatCells: 'coarse', goal: 1e8, live: true, airCells: 10, airMode: 'smoke', airDense: 1};
const CELLS = {coarse: [2, .5], medium: [1, .25], fine: [.67, .17], finest: [.5, .125]};
const ICON = {
  heat: '<svg viewBox="0 0 24 24" fill="none" stroke="#ff8a4c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 14.5V5a2.5 2.5 0 0 0-5 0v9.500a4.500 4.500 0 1 0 5 0Z"/><path d="M11.500 9v7"/><path d="M18 5h2M18 9h2M18 13h2"/></svg>',
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="#a88bff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3h8l-1.500 5h-5z"/><path d="M9.500 11 6 21M12 11v10M14.500 11 18 21"/></svg>',
  air: '<svg viewBox="0 0 24 24" fill="none" stroke="#7dd3fc" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h11a2.700 2.700 0 1 0-2.700-2.700"/><path d="M3 13h15a2.700 2.700 0 1 1-2.700 2.700"/><path d="M3 17h7.500a2.200 2.200 0 1 1-2.200 2.200"/></svg>'};
/** What takes the heat away, by head: as a name and in a sentence. */
const COOLER = {rodlens: ['Fins', 'fins'], rodfan: ['Tube', 'tube'], rodbox: ['Hood', 'hood'], rodwater: ['Water', 'water']};
const many = n => n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0) + ' billion' : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' million' : n >= 1e3 ? Math.round(n / 1e3) + ' thousand' : String(Math.round(n));
const pause = ms => new Promise(r => setTimeout(r, ms)), busy = i => ['running', 'paused', 'building'].includes(i?.state);

/** head(): window of the light heads or null. go(tab): opens a tab of the console, wake(): loads the light heads in the background. renderer(): of the machine view. */
export function createSimPanel(host, {head, go, wake, renderer}) {
  let s = {...DEFAULTS}, on = false, timer = 0, bench = null; try { s = {...s, ...JSON.parse(localStorage.getItem(STORE))}; } catch { /* first time */ }
  const api = () => { try { return head()?.KinoCamSim ?? null; } catch { return null; } }, parts = () => api()?.parts ?? null;
  const C = controls(() => s, patch => { s = {...s, ...patch}; try { localStorage.setItem(STORE, JSON.stringify(s)); } catch { /* fine */ } C.refresh(); applied(patch); tick(); });
  function applied(p) { const q = parts(); if (!q) return; if ('power' in p) for (const k of ['heat', 'light', 'air']) q[k].power = s.power; if ('airMode' in p) q.air.mode = s.airMode; if ('airDense' in p) q.air.dense = s.airDense; if ('live' in p) q.light.live = s.live; if ('airCells' in p && q.air.on) start.air(); }

  // ------------------------------------------------ the three cards
  const intro = el('div', 'sim-intro', '<div class="sim-chip"><span>Graphics chip</span><strong>…</strong></div>'); intro.append(C.seg('power', 'Work of the chip', [[1, 'Normal', 'The 3D view stays smooth'], [2, 'Full', 'Finished sooner, the 3D view gets slower']]));
  const note = el('p', 'sim-note'); note.hidden = true; intro.append(note); host.append(intro);
  function card(key, title, text, rows, numbers, chart = true) {
    const c = el('section', 'sim-card', `<header class="sim-head"><div class="sim-icon">${ICON[key]}</div><div><h3>${title}</h3><p>${text}</p></div></header>`), b = el('div', 'sim-body'); c.dataset.sim = key; b.append(...rows);
    b.append(el('div', 'sim-eta', '<span data-eta></span><span data-left></span>'), el('div', 'prog-bar', '<div class="prog-bar__fill" style="width:0"></div>'), el('div', 'sim-go', '<button type="button" class="btn-primary" data-run>Run</button><button type="button" class="btn-sm" data-pause hidden>Pause</button>'));
    const more = el('div', 'sim-more'); more.append(el('div', 'sim-numbers', numbers.map(([k, l]) => `<div><span>${l}</span><strong data-n="${k}">–</strong></div>`).join(''))); if (chart) more.append(el('canvas', 'sim-chart')); more.append(el('p', 'sim-check')); more.hidden = true; b.append(more); c.append(b); host.append(c);
    const $ = q => c.querySelector(q); $('[data-run]').onclick = () => { const q = parts()?.[key]; if (busy(q?.info)) { q.stop(); tick(); } else start[key](); }; $('[data-pause]').onclick = () => { const q = parts()?.[key]; if (q) q.hold(q.info.state !== 'paused'); tick(); };
    return {root: c, $, more, bar: $('.prog-bar__fill'), eta: $('[data-eta]'), left: $('[data-left]'), run: $('[data-run]'), hold: $('[data-pause]'), check: $('.sim-check'), chart: $('.sim-chart'), name: (k, v) => { const e = $(`[data-n="${k}"]`).previousElementSibling; if (e.textContent !== v) e.textContent = v; }, set: (k, v) => { const e = $(`[data-n="${k}"]`); if (e.textContent !== v) e.textContent = v; }};
  }
  const heat = card('heat', 'Heat', 'How the head warms up: metal and glass, cell by cell.', [C.seg('heatMode', 'Result', [['warm', 'Warm-up', 'Every step from cold to warm. The time slider then runs through it'], ['final', 'Final state', 'Only the warm head. Much faster']]), C.seg('heatCells', 'Cells', [['coarse', '2 mm', 'Glass 0.5 mm'], ['medium', '1 mm', 'Glass 0.25 mm'], ['fine', '0.7 mm', 'Glass 0.17 mm, needs 1 GB on the graphics card'], ['finest', '0.5 mm', 'Glass 0.13 mm, needs 2.5 GB on the graphics card']], 'Size of the cells in the metal. The glass gets cells of a quarter of that')], [['led', 'LED'], ['fins', 'Fins'], ['filter', 'UV filter'], ['balance', 'Heat out / in']]);
  const show = el('div', 'st-row'); show.append(el('span', 'st-label', 'On screen')); const pick = el('div', 'seg st-seg', '<button type="button" class="seg__btn" data-use="1">This run</button><button type="button" class="seg__btn" data-use="0">Design calculation</button>'); show.append(pick); heat.check.before(show); for (const b of pick.children) b.onclick = () => { parts()?.heat.use(b.dataset.use === '1'); tick(); };
  const light = card('light', 'Light', 'Rays from the LEDs through rod, filter and lens down to the flour.', [C.seg('goal', 'Rays', [[1e7, '10 M'], [1e8, '100 M'], [1e9, '1 G'], [1e10, '10 G']], 'The design used 1 million. More rays make the light map finer'), C.toggle('live', 'Show the rays', 'Draws fresh rays in the 3D view while they are followed')], [['share', 'On the line'], ['power', 'Power'], ['irr', 'Irradiance'], ['rate', 'Rays per second']]);
  const air = card('air', 'Air', 'Warm air rising from the head, or blown by its fans, as smoke in the 3D view.', [C.seg('airCells', 'Cells', [[10, '10'], [7.5, '7.5'], [5, '5'], [3.75, '3.8'], [2.5, '2.5']], 'Size in mm. Small cells show more swirls and need a fast graphics card'), C.seg('airMode', 'Show', [['smoke', 'Smoke'], ['heat', 'Warmth'], ['speed', 'Speed']]), C.slider('airDense', 'Density', [.2, 3, .1], v => Math.round(100 * v) + ' %')], [['heat', 'Heat into the air'], ['flow', 'Through both coolers'], ['top', 'Fastest air'], ['flour', 'At the flour']], false);
  const legend = el('div', 'sim-legend', '<span></span><i></i><span></span>'); air.check.before(legend);

  /** Opens the tab where the result can be seen and waits until the head is there. */
  async function open(tab) {
    wake(); go(tab); const t = performance.now(); while (!(api()?.ready && api().tab === tab)) { if (api() && api().head === '' && performance.now() - t > 1500) throw Error('These solvers are for the UV line heads. Choose UV 365 and one of them under Optics in the Lighting Lab.'); if (performance.now() - t > 30000) throw Error('The light head did not load.'); await pause(120); }
    const q = await api().load(); q.light.live = s.live; return q;
  }
  function say(text) { note.textContent = text; note.hidden = !text; clearTimeout(say.t); if (text) say.t = setTimeout(() => say(''), 9000); }
  const start = {
    async heat() { try { const q = await open('thermal'), [body, drawer] = CELLS[s.heatCells]; q.heat.start({body, drawer, mode: s.heatMode, end: api().end, power: s.power}); tick(); } catch (e) { say(e.message); } },
    async light() { try { const q = await open('optics'); q.light.start({goal: s.goal, power: s.power}); tick(); } catch (e) { say(e.message); } },
    async air() { try { const q = await open(['optics', 'thermal'].includes(api()?.tab) ? api().tab : 'thermal'); api().whole(); await q.air.start({h: s.airCells, mode: s.airMode, power: s.power, dense: s.airDense, slices: speeds().cell < 3e-6 ? 128 : 56}); tick(); } catch (e) { say(e.message); } },
  };

  // ------------------------------------------------ what is going on
  const deg = v => v === undefined || v === null ? '–' : v.toFixed(1) + ' °C';
  function state(c, i, ready, labels) {
    const going = busy(i); c.root.classList.toggle('is-running', going); c.bar.parentElement.hidden = !going && i?.state !== 'done'; c.bar.style.width = (100 * (i?.k ?? 0)).toFixed(1) + '%'; const text = going ? 'Stop' : i?.state === 'done' ? 'Run again' : labels; if (c.run.textContent !== text) c.run.textContent = text; c.run.disabled = !ready && !going; c.run.classList.toggle('is-stop', going); c.hold.hidden = !going || i.state === 'building'; c.hold.textContent = i?.state === 'paused' ? 'Go on' : 'Pause'; return going;
  }
  function tick() {
    const q = parts(), a = api(); if (!q || !a.head || !a.known) { for (const c of [heat, light, air]) { state(c, null, false, 'Run'); c.eta.textContent = a && !a.head ? 'Only for the UV line heads. Choose UV 365 and one of them in the Lighting Lab.' : 'Loading the light head…'; c.left.textContent = ''; c.more.hidden = true; } return; }
    { // heat
      const i = q.heat.info, going = state(heat, i, true, 'Run'), [body, drawer] = CELLS[s.heatCells], [Name, name] = COOLER[a.head] ?? COOLER.rodlens, p = going ? null : q.heat.plan({body, drawer, mode: s.heatMode, end: a.end, power: s.power}), run = q.heat.run;
      heat.eta.textContent = i.state === 'paused' ? 'Paused' : going ? i.phase + (i.mode === 'warm' && i.t ? ' · minute ' + (i.t / 60).toFixed(i.t < 600 ? 1 : 0) + ' of ' + i.end / 60 : '') : i.state === 'failed' ? i.error : p ? many(p.sizes.body + p.sizes.drawer) + ' cells' : ''; heat.left.textContent = going ? 'about ' + clock(i.left) + ' left' : i.state === 'done' && run?.made === undefined && i.seconds ? 'took ' + clock(i.seconds) : p ? 'about ' + clock(p.total / 1000) : '';
      const n = i.now ?? (run?.use ? {led: run.H.steady.chip, fins: run.H.steady.fins, filter: run.H.steady.filter} : null); heat.more.hidden = !n; if (n) { heat.set('led', deg(n.led)); heat.name('fins', Name); heat.set('fins', deg(n.fins)); heat.set('filter', deg(n.filter)); heat.set('balance', i.balance ? (100 * i.balance).toFixed(1) + ' %' : '–'); heat.chart.hidden = i.mode !== 'warm'; if (!heat.chart.hidden) curve(heat.chart, i, a); }
      show.hidden = !run; if (run) for (const b of pick.children) { const x = (b.dataset.use === '1') === run.use; b.classList.toggle('is-active', x); b.setAttribute('aria-pressed', String(x)); }
      if (run && i.state === 'done') { const d = q.heat.design, r = run.H.steady, off = r.chip - d.led; heat.check.innerHTML = `Design calculation: LED ${d.led.toFixed(0)} °C, ${name} ${d.fins.toFixed(0)} °C, filter ${d.filter.toFixed(0)} °C. <b${Math.abs(off) > 8 ? ' class="is-off"' : ''}>${Math.abs(off) < .5 ? 'The same LED temperature' : `LED ${Math.abs(off).toFixed(0)} °C ${off < 0 ? 'cooler' : 'warmer'} here`}</b>${off >= -1 ? '.' : a.head === 'rodlens' ? ': real fins spread the heat, and some leaves through rails and lens. The design leaves both out to be on the safe side.' : ': some heat leaves through rails and lens. The design leaves that out to be on the safe side.'}`; } else heat.check.textContent = '';
    }
    { // light
      const i = q.light.info, going = state(light, i, true, 'Run'), r = q.light.result, lm = q.light.lm; light.eta.textContent = i.state === 'paused' ? 'Paused' : going ? many(i.rays) + ' of ' + many(i.goal) + ' rays' : i.state === 'failed' ? i.error2 : many(s.goal) + ' rays'; light.left.textContent = going ? 'about ' + clock(i.left) + ' left' : i.state === 'done' ? 'took ' + clock(i.seconds) : 'about ' + clock(q.light.forecast(s.goal));
      light.more.hidden = !i.share; if (i.share) { const k = head().document.getElementById('kpi-line')?._to, e = head().document.getElementById('kpi-irr')?._to; light.set('share', (100 * i.share).toFixed(2) + ' %'); light.set('power', k ? k.toFixed(2) + ' W' : '–'); light.set('irr', e ? e.toFixed(2) + ' W/cm²' : '–'); light.set('rate', many(i.perSecond)); converge(light.chart, i); const d = q.light.design, off = d ? i.share - d.eta : 0, noise = d ? 3 * Math.hypot(i.error, Math.sqrt(d.eta / d.rays)) + .0004 : 1; light.check.innerHTML = `Statistical error ±${(100 * i.error).toFixed(3)} points. ${d ? `Design calculation: ${(100 * d.eta).toFixed(1)} % with ${many(d.rays)} rays. <b${Math.abs(off) > noise ? ' class="is-off"' : ''}>${Math.abs(off) > noise ? `${off > 0 ? '+' : '−'}${Math.abs(100 * off).toFixed(2)} points` : 'The same within the error'}</b>. ` : ''}${r?.done ? 'The light map on screen comes from this run.' : ''}`; }
    }
    { // air
      const i = q.air.info, able = q.air.able, going = state(air, i, able, 'Start'), m = i.numbers, hood = a.head === 'rodbox'; air.eta.textContent = !able ? 'The water carries the heat away. There is hardly any warm air to show.' : i.state === 'failed' ? i.error : i.state === 'building' ? i.phase + '…' : i.state === 'paused' ? 'Paused' : going ? (i.t ?? 0).toFixed(1) + ' s of air · ' + (i.speed >= .97 ? 'real time' : (100 * (i.speed ?? 0)).toFixed(0) + ' % of real time') : many(q.air.cells(s.airCells)) + ' cells'; const f = able ? q.air.forecast(s.airCells) : 0;
      air.left.textContent = !able ? '' : going ? (i.left > .5 ? 'settled in ' + clock(i.left) : i.numbers ? 'settled' : '') : f ? f >= .97 ? 'in real time' : 'about ' + Math.max(1, Math.round(100 * f)) + ' % of real time' : ''; air.bar.parentElement.hidden = !going || i.k >= 1; air.more.hidden = !m || !going;
      if (m && going) { const fan = a.head === 'rodfan', x = q.air.expected(); air.set('heat', (fan ? i.blown.heat : m.heat).toFixed(1) + ' W'); air.set('flow', (fan ? 2 * i.blown.flow : hood ? m.lid : m.lift).toFixed(fan ? 0 : 1) + ' m³/h'); air.name('flow', hood ? 'Rising above the head' : 'Through both coolers'); air.set('top', m.top.toFixed(2) + ' m/s'); air.set('flour', m.flour < .01 ? 'under 0.01 m/s' : m.flour.toFixed(2) + ' m/s'); const [lo, hi] = i.mode === 'speed' ? ['0', i.fast.toFixed(2) + ' m/s'] : [Math.round(i.room) + ' °C', Math.round(i.room + i.scale) + ' °C']; legend.children[0].textContent = lo; legend.children[2].textContent = hi;
        air.check.innerHTML = hood ? `The heat is that of the design: ${m.heat.toFixed(0)} W into the air, ${q.air.shine.toFixed(0)} W more as heat radiation. The way of the air is solved here.` : fan ? 'The fans blow beside the belt. The air above the flour is only drawn along.' : x && i.k >= 1 ? `Formula of the design for these fins: ${x.toFixed(0)} W. <b${Math.abs(m.heat / x - 1) > .15 ? ' class="is-off"' : ''}>${Math.abs(m.heat / x - 1) < .03 ? 'The same' : (100 * (m.heat / x - 1) > 0 ? '+' : '−') + Math.abs(100 * (m.heat / x - 1)).toFixed(0) + ' %'}</b> from the moving air, without that formula.` : 'The air starts at rest.'; }
    }
  }

  // ------------------------------------------------ curves
  function sheet(c) { const r = Math.min(2, devicePixelRatio || 1), W = c.clientWidth, H = c.clientHeight; if (!W) return null; if (c.width !== W * r || c.height !== H * r) { c.width = W * r; c.height = H * r; } const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H); g.font = '9.5px "JetBrains Mono", monospace'; return [g, W, H]; }
  function curve(c, i, a) {
    const q = sheet(c); if (!q) return; const [g, W, H] = q, end = i.end, L = 28, R = 58, T = 8, B = 15, d = parts().heat.design, hot = Math.max(d.led, d.filter, ...i.hist.map(h => Math.max(h.led, h.filter))), top = Math.max(50, Math.ceil((hot + 6) / 10) * 10), each = top > 95 ? 30 : top > 65 ? 20 : 10, lines = [20]; while (lines.at(-1) + each <= top) lines.push(lines.at(-1) + each); const x = t => L + (W - L - R) * t / end, y = v => T + (H - T - B) * (1 - (v - 20) / (top - 20)); g.strokeStyle = 'rgba(255,255,255,.07)'; g.fillStyle = '#8b8f9c'; g.textBaseline = 'middle'; g.textAlign = 'right'; for (const v of lines) { g.beginPath(); g.moveTo(L, y(v)); g.lineTo(W - R, y(v)); g.stroke(); g.fillText(v + '°', L - 5, y(v)); }
    if (!i.hist.length) return; g.textAlign = 'center'; for (const k of [0, .5, 1]) g.fillText(Math.round(k * end / 60) + (k ? '' : ' min'), x(k * end), H - 6);
    const ends = []; for (const [key, name, col] of [['filter', 'filter', '#b28cff'], ['led', 'LED', '#ff7a45'], ['fins', (COOLER[a.head] ?? COOLER.rodlens)[1], '#a0aabe']]) { g.strokeStyle = col; g.lineWidth = 1.7; g.beginPath(); i.hist.forEach((h, k) => { k ? g.lineTo(x(h.t), y(h[key])) : g.moveTo(x(h.t), y(h[key])); }); g.stroke(); const l = i.hist.at(-1); g.fillStyle = col; g.beginPath(); g.arc(x(l.t), y(l[key]), 2.6, 0, 7); g.fill(); ends.push([y(l[key]), name, col]); }
    ends.sort((p, q) => p[0] - q[0]); for (let k = 1; k < ends.length; k++) ends[k][0] = Math.max(ends[k][0], ends[k - 1][0] + 11); g.textAlign = 'left'; const tx = W - R + 8; for (const [yy, name, col] of ends) { g.fillStyle = col; g.fillText(name, tx, Math.min(H - 8, yy)); }
  }
  function converge(c, i) {
    const q = sheet(c); if (!q || i.hist.length < 1) return; const [g, W, H] = q, L = 38, R = 8, T = 8, B = 15, l = i.hist.at(-1), w = Math.max(3.2 * i.hist[Math.min(1, i.hist.length - 1)][2], 4e-5), x = n => L + (W - L - R) * n / i.goal, y = v => T + (H - T - B) * (1 - (v - l[1] + w) / (2 * w)); g.strokeStyle = 'rgba(255,255,255,.07)'; g.fillStyle = '#8b8f9c'; g.textBaseline = 'middle'; g.textAlign = 'right'; for (const k of [-.7, 0, .7]) { const v = l[1] + k * w; g.beginPath(); g.moveTo(L, y(v)); g.lineTo(W - R, y(v)); g.stroke(); g.fillText((100 * v).toFixed(2), L - 5, y(v)); }
    g.beginPath(); g.rect(L, T - 2, W - L - R + 4, H - T - B + 4); g.save(); g.clip(); g.fillStyle = 'rgba(168,139,255,.20)'; g.beginPath(); i.hist.forEach(([n, v, e], k) => { k ? g.lineTo(x(n), y(v + 2 * e)) : g.moveTo(x(n), y(v + 2 * e)); }); for (let k = i.hist.length - 1; k >= 0; k--) { const [n, v, e] = i.hist[k]; g.lineTo(x(n), y(v - 2 * e)); } g.fill(); g.strokeStyle = '#a88bff'; g.lineWidth = 1.7; g.beginPath(); i.hist.forEach(([n, v], k) => { k ? g.lineTo(x(n), y(v)) : g.moveTo(x(n), y(v)); }); g.stroke(); g.restore(); g.fillStyle = '#a88bff'; g.beginPath(); g.arc(x(l[0]), y(l[1]), 2.6, 0, 7); g.fill(); g.fillStyle = '#8b8f9c'; g.textAlign = 'left'; g.fillText('% on the line, with twice the error', L, H - 6);
  }

  return {
    show(now) {
      on = now; clearInterval(timer); if (!on) return; tick(); timer = setInterval(tick, 200);
      const r = renderer(); if (r && !bench) { intro.querySelector('.sim-chip strong').textContent = chipName(r); bench = measure(r).then(tick); }
      if (!parts()) { wake(); (async () => { for (let k = 0; k < 200 && !parts(); k++) { if (api()?.head) { try { await api().load(); } catch { /* next time */ } } await pause(150); } tick(); })(); }
    },
    /** Starts a solver from outside: 'heat', 'light' or 'air'. */
    start: k => start[k]?.(),
  };
}
