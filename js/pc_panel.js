/**
 * Computer menu (top bar): the industrial PC the two KinoCam lines need,
 * with the live usage at the current speed, exposure and frame rate.
 * Capacities are practical payload rates, not line rates (estimates).
 */
import {pcRequirements} from './pc_screen.js';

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
    <div class="pcp-meter__bar${ticks.length ? ' pcp-meter__bar--ticks' : ''}"><span style="width:${Math.min(100, 100 * f).toFixed(1)}%"></span>${marks}</div>
    <div class="pcp-meter__foot"><span>${(100 * f).toFixed(0)} % of ${esc(capLabel)}</span>${note ? `<span>${note}</span>` : ''}</div>
  </div>`;
}

/** Fill the panel; m = scene metrics, d = config pc_indus, spatialPx = pixels along the line. */
export function renderPcPanel(el, m, d, spatialPx) {
  const q = pcRequirements(m, d, spatialPx);
  const ramRec = Math.max(32, 2 * q.ramMinGB);
  el.innerHTML = `
    <div class="pcp-head">
      <div><h3>Industrial PC</h3><p>2 × KinoCam (USB 3.0 · crop ${q.roi.join(' × ')} px, ${q.bits}-bit) · live hypercube · client feed</p></div>
      <span class="pcp-live"><i></i>Live · ${q.fps.toFixed(2)} fps · ${(m.speed_mm_s / 10).toFixed(1)} cm/s</span>
    </div>

    <h4 class="pcp-sec">Current usage</h4>
    <div class="pcp-meters">
      ${meter('USB 3.0 · per camera', q.perCam, 'MB/s', CAP.usb3, 'one controller',
        {note: `${q.perCamDesign.toFixed(0)} MB/s at ${q.design} fps crop limit`})}
      ${meter('Both cameras into the PC', q.total, 'MB/s', 2 * CAP.usb3, 'two controllers', {note: `Packed ${q.bits}-bit · before binning`})}
      ${meter('Cube engine (GPU)', q.gflops, 'GFLOP/s', CAP.gpu, 'an RTX A2000-class GPU', {note: 'dark, flat, smile / keystone remap, binning'})}
      ${meter('Recording to disk', q.storageMBs, 'MB/s', CAP.nvme, 'NVMe Gen4 sustained', {note: `2 TB full in ${q.recordMin.toFixed(0)} min`})}
      ${meter('Cube lines to the client', q.cube, 'MB/s', q.cube > CAP.up25 * .85 ? CAP.up10 : CAP.up25, q.cube > CAP.up25 * .85 ? '10 GbE' : '2.5 GbE',
        {note: `${q.spatialPx} px × ${q.bands} bands, 16-bit`})}
      ${meter('Memory in use', q.ramMinGB, 'GB', ramRec, ramRec + ' GB recommended', {note: `ring buffers + ${q.delay.toFixed(1)} s VIS → NIR line buffer`})}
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
    </div>

    <h4 class="pcp-sec">Acquisition assumptions</h4>
    <div class="pcp-answer">
      <p>Each station sends ${q.spatialPx} spatial columns × ${q.roi[1]} spectral rows over USB 3.0. No dedicated frame grabber is required. Four-row software binning produces ${q.bands} spectral samples per column.</p>
      <p>Crop ceiling ${q.design} fps · exposure ${m.exp_ms} ms · active rate ${q.fps.toFixed(2)} fps. Verify spectral coverage, row timing and two-stream throughput before sizing the host.</p>
    </div>
    <p class="pcp-muted">Estimates from the current speed, exposure and frame rate. Capacities are practical payload rates.</p>`;
}
