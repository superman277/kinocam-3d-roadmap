/**
 * Computer menu (top bar): the industrial PC the two KinoCam lines need,
 * with the live usage at the current speed, exposure and frame rate.
 * Capacities are practical payload rates, not line rates (estimates).
 */
import {pcRequirements} from './pc_screen.js';
import {morph} from './morph.js';

const CAP = Object.freeze({
  usb3: 380,        // MB/s, dedicated host controller
  nvme: 2000,       // MB/s, sustained writes, NVMe Gen4 (after the SLC cache)
  up25: 290,        // MB/s, 2.5 GbE client uplink
  up10: 1150,       // MB/s, 10 GbE client uplink
  gpu: 2400,        // GFLOP/s usable on an RTX A2000-class embedded GPU (~30 % of 8 TFLOP/s)
});
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const level = f => f < .6 ? 'ok' : f < .85 ? 'warn' : 'bad';

function meter(label, value, unit, cap, capLabel, {ticks = [], note = ''} = {}) {
  const f = value / cap;
  const marks = ticks.map(([v, t]) => `<i class="pcp-tick" style="left:${Math.min(100, 100 * v / cap).toFixed(1)}%" title="${esc(t)}"><b>${esc(t)}</b></i>`).join('');
  return `<div class="pcp-meter pcp-${level(f)}">
    <div class="pcp-meter__head"><span>${esc(label)}</span><strong>${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${unit}</strong></div>
    <div class="pcp-meter__bar${ticks.length ? ' pcp-meter__bar--ticks' : ''}"><span style="width:${Math.max(1, Math.min(100, 100 * f)).toFixed(1)}%"></span>${marks}</div>
    <div class="pcp-meter__foot"><span>${f < .01 ? 'under 1' : (100 * f).toFixed(0)} % of ${esc(capLabel)}</span>${note ? `<span>${note}</span>` : ''}</div>
  </div>`;
}

/** Fill the panel; m = scene metrics, d = config pc_indus, spatialPx = pixels along the line. */
export function renderPcPanel(el, m, d, spatialPx) {
  const q = pcRequirements(m, d, spatialPx);
  const ramRec = Math.max(32, 2 * q.ramMinGB);
  morph(el, `
    <div class="pcp-head">
      <div><h3>Industrial PC</h3><p>2 × KinoCam (USB 3.0) · live hypercube · client feed</p></div>
      <span class="pcp-live"><i></i>Live · ${q.fps.toFixed(1)} fps · ${(m.speed_mm_s / 10).toFixed(1)} cm/s</span>
    </div>

    <h4 class="pcp-sec">Current usage</h4>
    <div class="pcp-meters">
      ${meter('USB 3.0 · per camera', q.perCam, 'MB/s', CAP.usb3, 'one controller',
        {note: `${q.perCamDesign.toFixed(0)} MB/s peak`})}
      ${meter('Both cameras into the PC', q.total, 'MB/s', 2 * CAP.usb3, 'two controllers', {note: 'Dedicated USB 3.0 links'})}
      ${meter('Cube engine (GPU)', q.gflops, 'GFLOP/s', CAP.gpu, 'an RTX A2000', {note: 'calibration and cube'})}
      ${meter('Recording to disk', q.storageMBs, 'MB/s', CAP.nvme, 'NVMe Gen4 sustained', {note: `2 TB full in ${q.recordMin.toFixed(0)} min`})}
      ${meter('Cube lines to the client', q.cube, 'MB/s', q.cube > CAP.up25 * .85 ? CAP.up10 : CAP.up25, q.cube > CAP.up25 * .85 ? '10 GbE' : '2.5 GbE',
        {note: 'Calibrated hypercube stream'})}
      ${meter('Memory in use', q.ramMinGB, 'GB', ramRec, ramRec + ' GB', {note: `with ${q.delay.toFixed(1)} s VIS → NIR buffer`})}
    </div>

    <h4 class="pcp-sec">Required specification</h4>
    <div class="pcp-spec">
      <div><span>CPU</span><strong>8+ performance cores, AVX2</strong><em>acquisition, registration, I/O</em></div>
      <div><span>GPU</span><strong>≥ 8 GB, CUDA / OpenCL</strong><em>cube engine, ${q.gflops.toFixed(0)} GFLOP/s now</em></div>
      <div><span>RAM</span><strong>${ramRec} GB DDR5</strong><em>${q.ramMinGB} GB minimum</em></div>
      <div><span>Storage</span><strong>2 TB NVMe Gen4</strong><em>${q.storageMBs.toFixed(0)} MB/s raw recording</em></div>
      <div><span>Camera ports</span><strong>2 × USB 3.0</strong><em>one dedicated controller per camera</em></div>
      <div><span>Client network</span><strong>${q.cube > CAP.up25 * .85 ? '10' : '2.5'} GbE</strong><em>cube stream ${q.cube.toFixed(0)} MB/s</em></div>
      <div><span>I/O</span><strong>Encoder in · 2 trigger out</strong><em>isolated DIO, 24 VDC</em></div>
      <div><span>Housing</span><strong>Fanless, sealed</strong><em>flour dust, 0–50 °C</em></div>
    </div>`);
}
