/**
 * The industrial PC: live screen and required specification.
 *
 * Screen: what the acquisition software would show. Each camera frame of the simulation adds one line of the push-broom image,
 * sampled from exactly the pattern on the belt (flour or test card) under the VIS slit: N pixels across the imaged line (pitch
 * dx = line length / N) and the frame's footprint along the belt (dy: slit width image + travel during the exposure, line
 * pitch = travel per frame). The larger motion preview integrates the full line-spread function.
 *
 * The two images live in ring buffers on the graphics card: a new line is one row of pixels, and the picture slides on evenly
 * between two lines. The sensor picture and the spectra are worked out there from the newest line. Painting the texts and bars
 * around them takes much longer than a frame, so that is only done when one of them changes.
 *
 * The monitor and computer menu share the same cropped USB stream.
 */
import * as T from 'three';
import {highAware} from './look.js';

const W = 1024, H = 626;                       // logical screen layout (monitor aspect ~1.64)
const SCALE = 1.6;                             // 600 * 1.6 = 960 device px -> exact 1:1 sensor pixel mapping across X
const ROWS = 1024;                             // lines kept per camera
const MM = .001;
// where things are on the screen
const VIS = {x: 16, y: 66, w: 600, h: 432}, NIR = {x: 636, y: 66, w: 372, h: 132}, SENSOR = {x: 16, y: 543, w: 600, h: 44};
const PLOT_V = {x: 636, y: 256, w: 179, h: 92}, PLOT_N = {x: 829, y: 256, w: 179, h: 92}, COUNT = {x: 250, y: 599, w: 230, h: 24}, LAMP = {x: 852, y: 13, w: 16, h: 16};
const SPAN_V = [350, 720], SPAN_N = [700, 1100];           // nm
const NAMES = {colors: 'COLOUR MATRIX', bars: 'RESOLUTION BARS', star: 'SIEMENS STAR', image: 'IMAGE'};

/** Requirements of the acquisition PC for the current settings. */
export function pcRequirements(m, pc = {}, spatialPx = m.spatial_px ?? 960) {
  const sx = spatialPx, sy = m.spectral_rows ?? pc.roi_px?.[1] ?? 1080;
  const px = sx * sy, bits = pc.bit_depth || 12, cams = 2;
  const fps = Math.min(1 / Math.max(m.period_s, 1e-6), m.cam_max_fps || 1e9);
  const design = m.readout_fps ?? pc.design_fps ?? 60;
  const rate = f => px * f * bits / 8 / 1e6;             // MB/s per camera, packed
  const perCam = rate(fps), total = perCam * cams, perCamDesign = rate(design);
  const bands = Math.round(sy / 4);                      // 4x spectral binning in software after USB transfer
  const cube = spatialPx * bands * 2 * fps * cams / 1e6; // MB/s of calibrated cube lines (uint16)
  const gflops = px * fps * cams * 30 / 1e9;             // dark, flat, smile/keystone remap, binning
  const delay = 160 / Math.max(m.speed_mm_s, 1e-6);      // s between VIS and NIR seeing the same flour
  const link = 'USB 3.0';
  return {px, bits, fps, design, perCam, total, perCamDesign, totalDesign: perCamDesign * cams, bands, cube, gflops, delay,
    // Ring buffers (2 s raw per camera) + VIS/NIR registration buffer + OS, app and GPU staging.
    link, ramMinGB: Math.max(16, Math.ceil((total * 2 + cube * Math.max(delay, 1) + 6000) / 1000 / 8) * 8),
    storageMBs: total, recordMin: 2e6 / Math.max(total, 1e-6) / 60, spatialPx, roi: [sx, sy]};
}

/**
 * Brightness of one line of flour. Same harmonics and powder scales as the 3D flour (no exact phase needed). What depends on the
 * place across the belt is worked out once per picture width.
 */
const WAVES = [[5, .02, 1, 1], [9, -.05, .65, .9], [16, .069, .4, 1.1], [27, -.11, .24, 0]];    // turns per 568 mm, slant, height, slope
const cell = (a, b) => { let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296 - .5; };
const widths = new Map();                                 // one entry per camera, they have different numbers of pixels
function flourLine(u, fov, N, out) {
  let columns = widths.get(N);
  if (columns?.fov !== fov) {
    const x = Float32Array.from({length: N}, (_, i) => (i + .5) / N * fov - fov / 2);
    columns = {fov, cos: WAVES.map(w => x.map(v => Math.cos(w[1] * v))), sin: WAVES.map(w => x.map(v => Math.sin(w[1] * v))),
      coarse: Int32Array.from(x, v => Math.floor(v * 2.7)), fine: Int32Array.from(x, v => Math.floor(v * 8))};
    widths.set(N, columns);
  }
  out.fill(.8);
  WAVES.forEach(([n, , height, slope], j) => {
    const a = n * 2 * Math.PI / 568 * u, s = Math.sin(a), c = Math.cos(a), C = columns.cos[j], S = columns.sin[j];
    const p = .05 * height * s + .06 * slope * c, q = .05 * height * c - .06 * slope * s;
    for (let i = 0; i < N; i++) out[i] += p * C[i] + q * S[i];
  });
  const j1 = Math.floor(u * 2.7), j2 = Math.floor(u * 8);
  for (let i = 0, ka = NaN, kb = NaN, a = 0, b = 0; i < N; i++) {
    if (columns.coarse[i] !== ka) { ka = columns.coarse[i]; a = .12 * cell(ka, j1); }
    if (columns.fine[i] !== kb) { kb = columns.fine[i]; b = .07 * cell(kb, j2); }
    out[i] += a + b;
  }
  return out;
}

const screenVertex = /* glsl */`
  varying vec2 vUV;
  void main() { vUV = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
/** Newest line on top. phase: how much of the next line has already passed, so the picture slides instead of jumping. */
const screenFragment = /* glsl */`
  varying vec2 vUV;
  uniform sampler2D map;
  uniform float rows, across, head, lines, phase, filled;
  uniform vec3 beam;
  void main() {
    vec2 foot = vec2(fwidth(vUV.x), fwidth(vUV.y) * lines);
    float y0 = (1. - vUV.y) * lines - phase;
    vec3 sum = vec3(0.);
    // average over the area of one screen pixel: sharp from near, no shimmer from far
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      vec2 o = (vec2(float(i), float(j)) + .5) / 4. - .5;
      float y = y0 + o.y * foot.y, x = clamp(vUV.x + o.x * foot.x, .5 / across, 1. - .5 / across);
      if (y < 0.) sum += beam * .16;                          // the line that is being exposed
      else if (y < filled) sum += texture2D(map, vec2(x, (mod(head - floor(y), rows) + .5) / rows)).rgb;
    }
    vec3 c = sum / 16.;
    c = mix(c, beam, .85 * (1. - smoothstep(0., 1.6 * max(foot.y, lines * .0012), abs(y0))));
    gl_FragColor = vec4(c, 1.);
    /*HIGH_OUT*/
    #include <colorspace_fragment>
  }`;

/**
 * Light of the newest line by wavelength. VIS: fluorescence of the flour (or the card's inks) excited at 365 nm, only inside
 * 400-650 nm; the 365 nm excitation itself is blocked before the sensor. NIR: the 980 nm LED band reflected by the product.
 */
const lightGLSL = /* glsl */`
  uniform sampler2D map; uniform float rows, head, card;
  vec3 newest(float x) { return pow(texture2D(map, vec2(x, (head + .5) / rows)).rgb, vec3(1. / 2.2)); }
  float bell(float l, float at, float w) { float d = (l - at) / w; return exp(-d * d); }
  float glow(float l, vec3 p) {
    float band = clamp((l - 400.) / 12., 0., 1.) * clamp((650. - l) / 25., 0., 1.);
    float inks = .9 * p.b * bell(l, 455., 32.) + .8 * p.g * bell(l, 530., 34.) + .75 * p.r * bell(l, 605., 30.);
    float flour = (.95 * bell(l, 445., 42.) + .35 * bell(l, 520., 55.)) * (p.r + p.g + p.b) / 2.2;
    return band * mix(flour, inks, card);
  }
  /** Colour of a wavelength as a display shows it. */
  vec3 hue(float l) {
    vec3 c = mix(vec3(.30, .12, .60), vec3(.43, .16, .86), smoothstep(350., 398., l));
    c = mix(c, vec3(.15, .39, .92), smoothstep(405., 465., l));
    c = mix(c, vec3(.09, .66, .30), smoothstep(490., 532., l));
    c = mix(c, vec3(.93, .72, .05), smoothstep(545., 590., l));
    c = mix(c, vec3(.88, .16, .14), smoothstep(600., 650., l));
    return mix(c, vec3(.50, .12, .12), smoothstep(690., 760., l));
  }`;
/** What the sensor sees of one line: across the belt from left to right, wavelength from top to bottom. */
const sensorFragment = lightGLSL + /* glsl */`
  varying vec2 vUV;
  void main() {
    float l = mix(650., 400., vUV.y), step = max(fwidth(vUV.x), 1. / 480.);
    vec3 p = (newest(clamp(vUV.x - .3 * step, 0., 1.)) + newest(clamp(vUV.x + .3 * step, 0., 1.))) / 2.;
    gl_FragColor = vec4(pow(hue(l) * min(1., 1.25 * glow(l, p)), vec3(2.2)), 1.);
    /*HIGH_OUT*/
    #include <colorspace_fragment>
  }`;
/** Spectrum of the centre pixel. */
const plotFragment = lightGLSL + /* glsl */`
  varying vec2 vUV;
  uniform vec2 span; uniform vec3 centre; uniform float infrared;
  void main() {
    float l = mix(span.x, span.y, vUV.x);
    float f = infrared > .5 ? centre.r * bell(l, 980., 24.) : glow(l, centre);
    float top = .045 + .86 * min(1., f), d = vUV.y - top;
    float edge = 1. - smoothstep(.55, 1.5, abs(d) / max(fwidth(d), 1e-5));
    vec3 ink = infrared > .5 ? mix(vec3(.55, .13, .13), vec3(.95, .30, .26), bell(l, 980., 60.)) : hue(l);
    vec3 c = mix(vec3(.062, .078, .106), ink, d < 0. ? .36 : 0.);
    if (infrared < .5) c = mix(c, vec3(.66, .55, .98), (1. - smoothstep(.5, 1.2, abs(l - 365.) / max(fwidth(l), 1e-5))) * step(.45, fract(vUV.y * 14.)) * .8);
    gl_FragColor = vec4(pow(mix(c, ink, edge), vec3(2.2)), 1.);
    /*HIGH_OUT*/
    #include <colorspace_fragment>
  }`;
/**
 * A painted canvas. Browsers need some 50 ms to copy a canvas of this size into an sRGB texture and 3 ms into a plain one, so it is
 * plain and turned into light values here.
 */
const canvasFragment = /* glsl */`
  varying vec2 vUV;
  uniform sampler2D map;
  void main() {
    vec3 c = texture2D(map, vUV).rgb;
    gl_FragColor = vec4(mix(pow((c + .055) / 1.055, vec3(2.4)), c / 12.92, step(c, vec3(.04045))), 1.);
    /*HIGH_OUT*/
    #include <colorspace_fragment>
  }`;
const lampFragment = /* glsl */`
  varying vec2 vUV;
  uniform vec3 colour; uniform float pulse;
  void main() {
    float r = length(vUV - .5) * 2., a = 1. - smoothstep(.52, .66, r);
    gl_FragColor = vec4(mix(vec3(.0054, .0080, .0144), colour * mix(.35, 1., pulse), max(a, .5 * pulse * (1. - smoothstep(.5, 1., r)))), 1.);
    /*HIGH_OUT*/
    #include <colorspace_fragment>
  }`;

/** One camera image: a ring of lines and the shader that shows it. */
function lineImage(N, beam) {
  const data = new Uint8Array(N * ROWS * 4);
  const map = new T.DataTexture(data, N, ROWS, T.RGBAFormat);
  map.colorSpace = T.SRGBColorSpace;
  map.magFilter = map.minFilter = T.LinearFilter;
  map.wrapT = T.RepeatWrapping;
  map.needsUpdate = true;
  const u = {map: {value: map}, rows: {value: ROWS}, across: {value: N}, head: {value: 0}, lines: {value: 90}, phase: {value: 0}, filled: {value: 0}, beam: {value: new T.Color(beam)}};
  const material = highAware(new T.ShaderMaterial({uniforms: u, vertexShader: screenVertex, fragmentShader: screenFragment, toneMapped: false}), 'screen line');
  let whole = true;                               // all of it has to go to the graphics card, not only single lines
  map.onUpdate = () => { whole = false; };
  return {
    N, data, uniforms: u, material,
    write(k, row) {
      const at = ((k % ROWS) + ROWS) % ROWS * N * 4;
      data.set(row, at);
      if (!whole) map.addUpdateRange(at, N * 4);
      map.needsUpdate = true;
    },
    /** Sends the whole picture with the next frame. */
    all() { whole = true; map.clearUpdateRanges(); map.needsUpdate = true; },
    row: k => data.subarray((((k % ROWS) + ROWS) % ROWS) * N * 4, (((k % ROWS) + ROWS) % ROWS + 1) * N * 4),
  };
}

export function createPcScreen({getMetrics, getTarget, getSpatialPx}) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * SCALE); canvas.height = Math.round(H * SCALE);
  const ctx = canvas.getContext('2d');
  const texture = new T.CanvasTexture(canvas);
  texture.anisotropy = 8;
  const N = getSpatialPx(), vis = lineImage(N, '#9d86ff'), nir = lineImage(N >> 1, '#ff7a5c');
  // The parts that change all the time, each with its own plate on the monitor
  const card = {value: 0}, shader = (fragmentShader, uniforms) => highAware(new T.ShaderMaterial({vertexShader: screenVertex, fragmentShader, uniforms, toneMapped: false}), 'screen');
  const {map, rows, head: headU} = vis.uniforms, newestLine = {map, rows, head: headU, card};
  const sensor = shader(sensorFragment, newestLine);
  const plotV = shader(plotFragment, {...newestLine, span: {value: new T.Vector2(...SPAN_V)}, centre: {value: new T.Vector3(.5, .5, .5)}, infrared: {value: 0}});
  const plotN = shader(plotFragment, {...newestLine, span: {value: new T.Vector2(...SPAN_N)}, centre: {value: new T.Vector3(.5, .5, .5)}, infrared: {value: 1}});
  const lamp = shader(lampFragment, {colour: {value: new T.Color('#34d399')}, pulse: {value: 1}});
  const counter = document.createElement('canvas'); counter.width = COUNT.w * 2; counter.height = COUNT.h * 2;
  const cctx = counter.getContext('2d'), counterTexture = new T.CanvasTexture(counter);
  counterTexture.anisotropy = 4;
  let view = null, mesh = null, belt = null, pcInfo = null, spacing = 160;
  let head = 0, lastFrame = -1, lastTrail = 0, lastPaint = -1e9, lastCount = -1e9, paintKey = '', shape = '', valid = 0, todo = null;
  const tmp = [0, 0, 0], shade = new Float32Array(N), shade2 = new Float32Array(N), rowV = new Uint8ClampedArray(N * 4), rowN = new Uint8ClampedArray((N >> 1) * 4);

  /** Plane on the front of the monitor for a rectangle of the screen layout. */
  function plate(w, h, r) {
    const geo = new T.PlaneGeometry(w * r.w / W, h * r.h / H);
    geo.rotateX(Math.PI / 2);                    // width along X, height along Z
    geo.rotateZ(Math.PI / 2);                    // width along Y, facing +X (the monitor front)
    geo.translate(0, ((r.x + r.w / 2) / W - .5) * w, (.5 - (r.y + r.h / 2) / H) * h);
    return geo;
  }
  function attach(v) {
    view = v;
    const monitor = v.scene.getObjectByName('PC_Monitor_Hypercube');
    const d = v.getConfig();
    pcInfo = d.pc_indus;
    spacing = d.station_spacing_mm;
    belt = v.getBelt?.();
    if (!monitor || mesh) return;
    const w = (pcInfo.monitor_width_mm - 13) * MM, h = (pcInfo.monitor_height_mm - 13) * MM;
    mesh = new T.Mesh(plate(w, h, {x: 0, y: 0, w: W, h: H}), shader(canvasFragment, {map: {value: texture}}));
    mesh.name = 'PC_Live_Screen';
    mesh.userData.stage = 'moving';              // drawn anew in every picture, on top of the machine at rest (stage.js)
    mesh.position.x = (pcInfo.monitor_depth_mm * .55 + 1.4) * MM;
    for (const [material, r, name] of [[vis.material, VIS, 'VIS'], [nir.material, NIR, 'NIR'], [sensor, SENSOR, 'Sensor'], [plotV, PLOT_V, 'Spectrum_VIS'], [plotN, PLOT_N, 'Spectrum_NIR'],
      [lamp, LAMP, 'Lamp'], [shader(canvasFragment, {map: {value: counterTexture}}), COUNT, 'Counter']]) {
      const m = new T.Mesh(plate(w, h, r), material);
      m.name = 'PC_Live_' + name;
      m.position.x = .35 * MM;
      m.userData.hole = null;                    // lies inside the opening of the whole screen
      mesh.add(m);
    }
    monitor.add(mesh);
    v.canvas?.addEventListener('webglcontextrestored', () => { vis.all(); nir.all(); });
    refill(getMetrics());
    while (todo) work(60);                       // the loading veil is still closed: the monitor starts with a whole picture
    paint(getMetrics());
    count(getMetrics());
  }

  /** One line as a camera takes it, written to out (RGBA). */
  function sampleLine(m, travel, yStation, infrared, n, out) {
    const fov = m.fov_x_mm, dx = fov / n, halfBelt = m.belt_width_mm / 2, target = getTarget();
    const u0 = belt ? belt.beltCoord(yStation, travel) : yStation - travel;
    if (!target) {
      // Two places along the belt stand for the footprint of slit and travel.
      const q = Math.hypot(m.dy_slit_mm, m.dy_mm) / Math.sqrt(12);
      const a = flourLine(u0 - q, fov, n, shade), b = flourLine(u0 + q, fov, n, shade2);
      for (let i = 0; i < n; i++) {
        const o = 4 * i, x = -fov / 2 + (i + .5) * dx;
        out[o + 3] = 255;
        if (Math.abs(x) > halfBelt) { out[o] = out[o + 1] = out[o + 2] = 0; continue; }
        const v = (a[i] + b[i]) / 2;
        // Flour seen through the VIS camera under 365 nm: blue-white fluorescence. NIR camera: grey reflectance at 980 nm.
        if (infrared) out[o] = out[o + 1] = out[o + 2] = 255 * Math.min(1, .895 * v);
        else { const f = 1.0054 * v; out[o] = 255 * .58 * f; out[o + 1] = 255 * .68 * f; out[o + 2] = 255 * Math.min(1, 1.02 * f); }
      }
      return out;
    }
    for (let i = 0; i < n; i++) {
      const o = 4 * i, x = -fov / 2 + (i + .5) * dx;
      out[o + 3] = 255;
      if (Math.abs(x) > halfBelt) { out[o] = out[o + 1] = out[o + 2] = 0; continue; }
      target.sampleBox(x, u0, dx, m.dy_slit_mm, m.dy_mm, tmp);
      let [r, g, b] = tmp;
      // monochrome reflectance at 980 nm (organic dyes go bright, carbon stays dark)
      if (infrared) r = g = b = Math.min(1, .25 * r + .3 * g + .15 * b + .35 * Math.max(r, g, b));
      out[o] = 255 * r; out[o + 1] = 255 * g; out[o + 2] = 255 * b;
    }
    return out;
  }
  /** copies: so many older lines show the same for now. */
  function take(m, k, travel, copies = 1) {
    sampleLine(m, travel, 0, false, vis.N, rowV); sampleLine(m, travel, spacing, true, nir.N, rowN);
    for (let j = 0; j < copies; j++) { vis.write(k - j, rowV); nir.write(k - j, rowN); }
  }

  /** Lines that fill the picture from top to bottom, true proportions. */
  const linesFor = (m, r) => Math.min(ROWS - 16, Math.max(.6, r.h * m.fov_x_mm / (r.w * Math.max(m.step_mm, 1e-6))));
  /** Order of the work: first line, distance, lines that show it for now. Some 20 lines come first, so the picture is whole at once, and then it gets sharper. */
  function passes(n) {
    const far = 2 ** Math.max(0, Math.ceil(Math.log2(n / 24))), out = [[0, far, far]];
    for (let d = far; d > 1; d /= 2) out.push([d / 2, d, d / 2]);
    return out;
  }
  /** What the lines depend on. While the camera glides to another height the picture is worked out for every place on the way. */
  const shapeOf = s => [s.fov_x_mm, s.step_mm, s.dy_mm, s.dy_slit_mm, s.belt_width_mm].join();
  /** Works the whole picture out again after a change. */
  function refill(s) {
    if (!s?.fov_x_mm || !(s.step_mm > 0)) return;
    const newest = s.slices?.at(-1);
    lastTrail = newest ? newest.trail_mm : s.belt_mm || 0;
    const from = newest ? (newest.lead_mm + newest.trail_mm) / 2 : s.belt_mm || 0;
    lastFrame = s.frame_index != null ? (newest ? newest.frame_index : s.frame_index - 1) : -1;
    const n = Math.min(ROWS - 8, Math.ceil(linesFor(s, VIS)) + 3);
    todo = {m: s, head, from, n, order: passes(n), pass: 0, i: 0}; shape = shapeOf(s);
    vis.all(); nir.all();
    work(5);
  }
  function work(ms) {
    if (!todo) return;
    const end = performance.now() + ms, {m, from, n} = todo;
    do {
      const [first, step, copies] = todo.order[todo.pass], k = first + step * todo.i++;
      if (k < n) take(m, todo.head - k, from - k * m.step_mm, Math.min(copies, n - k));
      else { todo.pass++; todo.i = 0; }
    } while (!todo.pass || todo.pass < todo.order.length && performance.now() < end);
    valid = n + head - todo.head;
    if (todo.pass >= todo.order.length) todo = null;
    show(m, true);
    view?.invalidate?.();
  }
  function show(s, jump = false) {
    const progress = s.belt_mm != null && s.step_mm > 0 ? (s.belt_mm - lastTrail) / s.step_mm : 0;
    for (const [image, r] of [[vis, VIS], [nir, NIR]]) {
      const u = image.uniforms;
      u.head.value = ((head % ROWS) + ROWS) % ROWS;
      u.lines.value = linesFor(s, r);
      u.phase.value = Math.min(1, Math.max(0, progress));
      u.filled.value = Math.min(valid, ROWS - 1);
    }
    card.value = getTarget() ? 1 : 0;
    // the spectra follow the centre pixel softly
    const a = vis.row(head), b = nir.row(head), i = 4 * (N >> 1), j = 4 * (nir.N >> 1), soft = jump ? 1 : .18;
    plotV.uniforms.centre.value.lerp(tone.set(a[i] / 255, a[i + 1] / 255, a[i + 2] / 255), soft);
    plotN.uniforms.centre.value.lerp(tone.setScalar(b[j] / 255), soft);
    const still = s.animated === false;
    lamp.uniforms.colour.value.set(still ? '#f5b04a' : '#34d399');
    lamp.uniforms.pulse.value = still ? .6 : .5 + .5 * Math.sin(performance.now() / 260);
  }
  const tone = new T.Vector3();

  /** Called with every simulation frame (physics snapshot). */
  function onFrame(s) {
    if (!view || !mesh) return;
    // Sample completed exposures at their actual centres, independent of display FPS.
    if (s.frame_index < lastFrame || shape !== shapeOf(s)) refill(s);
    else {
      for (const slice of s.slices) {
        if (slice.frame_index <= lastFrame) continue;
        take(s, ++head, (slice.lead_mm + slice.trail_mm) / 2);
        lastFrame = slice.frame_index; lastTrail = slice.trail_mm;
        valid = Math.min(ROWS - 1, valid + 1);
      }
      work(5);
    }
    show(s);
    const now = performance.now();
    if (now - lastCount > 180) { lastCount = now; count(s); }
    if (now - lastPaint > 160) { lastPaint = now; paint(s); }
  }

  /** Running number of the newest line. */
  function count(s) {
    cctx.setTransform(2, 0, 0, 2, 0, 0);
    cctx.fillStyle = '#121620'; cctx.fillRect(0, 0, COUNT.w, COUNT.h);
    cctx.font = '12px Consolas, monospace'; cctx.textBaseline = 'middle'; cctx.fillStyle = '#9aa3b2';
    cctx.fillText(`VIS + NIR  ·  line ${s?.frame_index?.toLocaleString('en-US') ?? 0}`, 0, COUNT.h / 2);
    counterTexture.needsUpdate = true;
  }

  /** Everything that stands still: only painted when something in it changes. */
  function paint(s) {
    if (!s?.fov_x_mm) return;
    const fov = s.fov_x_mm, req = pcInfo ? pcRequirements(s, pcInfo, N) : null, target = getTarget();
    const shown = Math.min(todo ? todo.n : valid, Math.ceil(linesFor(s, VIS)));
    const key = [fov, s.step_mm, s.speed_mm_s, s.exp_ms, s.phase, s.belt_coverage_pct, s.animated, target?.id, shown, req?.fps].join();
    if (key === paintKey) return;
    paintKey = key;
    const title = '600 13px "Segoe UI", sans-serif', mono = '12px Consolas, monospace', small = '11px Consolas, monospace';
    const text = (t, x, y, font, color, align = 'left') => { ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(t, x, y); };
    const um = v => v < 1 ? (v * 1000).toFixed(0) + ' µm' : v.toFixed(2) + ' mm';
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0b0d12'; ctx.fillRect(0, 0, W, H);
    // Header
    ctx.fillStyle = '#121620'; ctx.fillRect(0, 0, W, 42);
    text('KinoCam  ·  Live hyperspectral cube', 18, 21, '600 17px "Segoe UI", sans-serif', '#e8ebf1');
    text(target ? 'TARGET  ·  ' + (NAMES[target.id] || target.id) : 'FLOUR', 400, 21, '500 13px Consolas, monospace', '#9aa3b2');
    text(s.animated === false ? 'PAUSED' : `SIMULATED  ${req ? req.fps.toFixed(0) : '–'} fps`, W - 153, 21, '500 13px Consolas, monospace', '#9aa3b2');
    // VIS image: the pixels are drawn by its own plane, newest line on top.
    text(s.phase === 2 ? 'VIS · 4 UV · interleaved' : 'VIS · 365 nm', VIS.x, 54, title, '#c9d1dd');
    text(`${shown} lines  ·  Δx ${um(fov / N)}  ·  Δy ${um(s.step_mm)}`, VIS.x + VIS.w, 54, mono, '#8b95a5', 'right');
    ctx.fillStyle = '#000'; ctx.fillRect(VIS.x, VIS.y, VIS.w, VIS.h);
    text(`NIR 980 nm  ·  ${Math.round(spacing)} mm downstream`, NIR.x, 54, title, '#c9d1dd');
    ctx.fillStyle = '#000'; ctx.fillRect(NIR.x, NIR.y, NIR.w, NIR.h);
    ctx.strokeStyle = '#2a3140'; ctx.lineWidth = 1;
    for (const r of [VIS, NIR]) ctx.strokeRect(r.x - .5, r.y - .5, r.w + 1, r.h + 1);
    // 10 mm scale under the image
    const bar = 10 * VIS.w / fov, ys = VIS.y + VIS.h + 13;
    ctx.fillStyle = '#8b95a5'; ctx.fillRect(VIS.x, ys - 1, bar, 2); ctx.fillRect(VIS.x, ys - 4, 1.5, 8); ctx.fillRect(VIS.x + bar - 1.5, ys - 4, 1.5, 8);
    text('10 mm', VIS.x + bar + 8, ys, small, '#8b95a5');
    text(`line ${fov.toFixed(1)} mm`, VIS.x + VIS.w, ys, small, '#8b95a5', 'right');

    // Names and scales of the parts that are drawn by their own plates
    text('Sensor picture of the newest line', VIS.x, SENSOR.y - 11, title, '#c9d1dd');
    text('across the belt →   wavelength ↓ 400–650 nm', VIS.x + VIS.w, SENSOR.y - 11, mono, '#8b95a5', 'right');
    ctx.strokeStyle = '#2a3140'; ctx.strokeRect(SENSOR.x - .5, SENSOR.y - .5, SENSOR.w + 1, SENSOR.h + 1);
    const rx = NIR.x, rw = NIR.w, under = PLOT_V.y + PLOT_V.h;
    text('Spectra  ·  centre pixel', rx, PLOT_V.y - 36, title, '#c9d1dd');
    text('VIS fluorescence', PLOT_V.x, PLOT_V.y - 12, small, '#8b95a5');
    text('NIR reflectance', PLOT_N.x, PLOT_N.y - 12, small, '#8b95a5');
    const at365 = PLOT_V.x + PLOT_V.w * (365 - SPAN_V[0]) / (SPAN_V[1] - SPAN_V[0]);
    text('365 excitation', at365 - 6, under + 11, small, '#a78bfa');
    text(SPAN_V[1] + ' nm', PLOT_V.x + PLOT_V.w - 1, under + 11, small, '#6b7383', 'right');
    text(String(SPAN_N[0]), PLOT_N.x + 1, under + 11, small, '#6b7383');
    text(SPAN_N[1] + ' nm', PLOT_N.x + PLOT_N.w - 1, under + 11, small, '#6b7383', 'right');

    // Data rates
    if (req) {
      let y = under + 40;
      text('Acquisition', rx, y, title, '#c9d1dd'); y += 21;
      for (const [k, v, f] of [
        ['Camera links', `${req.total.toFixed(0)} MB/s`, req.total / 760],
        ['Cube engine (GPU)', `${req.gflops.toFixed(1)} GFLOP/s`, req.gflops / 2400],
        ['Cube out → client', `${req.cube.toFixed(0)} MB/s`, req.cube / 290],
      ]) {
        text(k, rx, y, mono, '#8b95a5'); text(v, rx + rw, y, mono, '#e8ebf1', 'right');
        ctx.fillStyle = '#1b2230'; ctx.fillRect(rx, y + 9, rw, 5);
        ctx.fillStyle = f > .85 ? '#ef4444' : f > .6 ? '#f59e0b' : '#34d399'; ctx.fillRect(rx, y + 9, Math.max(3, rw * Math.min(1, f)), 5);
        y += 28;
      }
      // Settings of this run
      y += 6;
      const facts = [['Belt', (s.speed_mm_s / 10).toFixed(2) + ' cm/s'], ['Exposure', +s.exp_ms.toPrecision(4) + ' ms'], ['Line pitch', um(s.step_mm)], ['Coverage', Math.min(100, s.belt_coverage_pct).toFixed(0) + ' %']], cw = (rw - 24) / 4;
      facts.forEach(([k, v], i) => {
        const x = rx + i * (cw + 8);
        ctx.fillStyle = '#121620'; ctx.fillRect(x, y, cw, 42);
        text(k, x + 8, y + 13, '11px "Segoe UI", sans-serif', '#8b95a5'); text(v, x + 8, y + 29, '600 12px Consolas, monospace', '#e8ebf1');
      });
    }
    // Footer: frame counter and cube band strip
    ctx.fillStyle = '#121620'; ctx.fillRect(0, H - 30, W, 30);
    for (let k = 0; k < 24; k++) { ctx.fillStyle = `hsl(${270 - k * 11}, 75%, ${45 + (k % 3) * 6}%)`; ctx.fillRect(18 + k * 9, H - 22, 7, 14); }
    ctx.textAlign = 'left';
    texture.needsUpdate = true;
    view?.invalidate?.();
  }

  return {
    texture, attach, onFrame,
    /** The settings or the target changed: the next frame works the picture out again. The texts follow a little later, so a dragged slider stays smooth. */
    reset() { shape = ''; view?.invalidate?.(); },
    redraw() { paint(getMetrics()); },
  };
}
