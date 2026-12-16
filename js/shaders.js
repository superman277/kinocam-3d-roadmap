/** KinoCam overlay primitives. Local scan geometry uses mm, parent transforms use metres. */
import * as T from 'three';
import {OPTICS} from './physics_engine.js';

const MM = 0.001;
const vertex = /* glsl */`
  varying vec2 vUV;
  void main() {
    vUV = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

function effect(fragmentShader, uniforms, vertexShader = vertex) {
  return new T.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    side: T.DoubleSide, forceSinglePass: true, toneMapped: false,
  });
}
const uniform = value => ({value});
const color = hex => uniform(new T.Color(hex));

// Same harmonics as blender/build_scene.py. Distinct integral periods give
// zero mean at every X, even as the belt translates. bed.z is the total
// top-to-bottom (peak-to-valley) height: 4.2959620498 is the peak-to-valley
// of the raw harmonic sum across the widest (50 mm) belt, so the surface
// spans exactly +-bed.z/2 around the mean plane.
export const FLOUR_PV_UNIT = 4.2959620498;
const bedGLSL = /* glsl */`
  uniform vec3 bed; // phase displacement, period and peak-to-valley in mm
  uniform float station;
  vec3 wave(vec2 p,float k,float b,float a){
    vec2 g=vec2(b,k*6.28318530718/bed.y);
    float t=dot(g,p);
    return a*vec3(sin(t),g*cos(t));
  }
  vec3 relief(vec2 xy){
    if (bed.z<=0.) return vec3(0.);
    vec2 p=xy+vec2(0.,station-bed.x);
    return bed.z/4.2959620498*(wave(p,5.,.02,1.)+wave(p,9.,-.05,.65)
      +wave(p,16.,.069,.4)+wave(p,27.,-.11,.24)
      +wave(p,51.,.22,.13)+wave(p,83.,.46,.075));
  }`;
const raisedVertex = /* glsl */`
  ${bedGLSL}
  varying vec2 vUV;
  uniform vec2 span;
  void main(){
    vUV=uv;
    vec3 p=position;
    p.z+=relief(p.xy*span).x+.17;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  }`;

const fanFragment = /* glsl */`
  varying vec2 vUV;
  uniform vec3 tint;
  uniform float power;
  uniform float lighting;
  void main() {
    float x = abs(2. * vUV.x - 1.);
    float edge = smoothstep(1.-max(.013,1.3*fwidth(x)),1.,x);
    float intensity = mix(.135+.065*vUV.y, .054+.025*(1.-vUV.y), lighting);
    float alpha = intensity + edge * mix(.65,.22,lighting);
    // The sheet dissolves into the lit line instead of draping over the
    // flour relief (the footprint on the flour is drawn by the strips).
    alpha *= smoothstep(0., .28, vUV.y);
    gl_FragColor = vec4(mix(tint,vec3(1.),.14*edge),alpha*power);
    #include <colorspace_fragment>
  }`;

// The f/4 marginal-ray envelope is angular. The field fan below it has a
// separate footprint set by the slit image. Do not equate their widths.
const coneFragment = /* glsl */`
  varying vec2 vUV;
  uniform vec3 tint;
  uniform float power;
  void main() {
    float rim = pow(1.-vUV.y,18.);
    float side = abs(sin(6.2831853 * vUV.x));
    float a = .022 + .078 * pow(side,16.) + .14 * rim;
    gl_FragColor = vec4(tint, a*power);
    #include <colorspace_fragment>
  }`;

function fan(parent, name, uniforms, lighting) {
  const geo = new T.PlaneGeometry(1,1,48,1);
  const mesh = new T.Mesh(geo,effect(fanFragment,{...uniforms,lighting:uniform(+lighting)},
    `${bedGLSL}
     varying vec2 vUV;
     void main(){
       vUV=uv;
       vec3 p=position;
       gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
     }`));
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  parent.add(mesh);
  return (z, y, topWidth, bottomWidth) => {
    const pos = geo.attributes.position, t = topWidth/2, b = bottomWidth/2;
    for(let i=0;i<=48;i++){
      const u=i/24-1;
      pos.setXYZ(i,t*u,y,z);
      pos.setXYZ(i+49,b*u,0,.2);
    }
    pos.needsUpdate = true;
  };
}

const slitFragment = /* glsl */`
  varying vec2 vUV;
  uniform vec3 tint;
  uniform float power;
  uniform float slit;
  uniform float extent;
  void main() {
    float d = abs(vUV.y - .5) * extent;
    float aa = max(.001, fwidth(vUV.y)*extent);
    float core = 1.-smoothstep(.5*slit-.5*aa,.5*slit+.5*aa,d);
    float bloom = exp(-d * 1.12);
    gl_FragColor = vec4(mix(tint,vec3(1.),.12*core),
                        min(1.,.94*core+.56*bloom)*power);
    #include <colorspace_fragment>
  }`;

const stripVertex = /* glsl */`
  ${bedGLSL}
  attribute vec4 bounds; // y0, y1, alpha, gap
  attribute vec3 ink;
  varying vec3 vInk;
  varying vec2 vUV;
  varying vec2 vStyle;
  uniform float width;
  void main() {
    vInk = ink; vUV = uv; vStyle = bounds.zw;
    vec3 local=vec3(position.x*width,mix(bounds.x,bounds.y,uv.y),.24);
    local.z+=relief(local.xy).x;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(local,1.);
  }`;
const stripFragment = /* glsl */`
  varying vec3 vInk;
  varying vec2 vUV;
  varying vec2 vStyle;
  void main() {
    float edge = min(vUV.y,1.-vUV.y);
    float line = 1.-smoothstep(.0,max(.016,.68*fwidth(vUV.y)),edge);
    float alpha = vStyle.x;
    if(vStyle.y > .5){
      float dash = step(.36,fract(vUV.x*17.));
      alpha *= .38+.62*dash*line;
    } else {
      alpha = mix(alpha,min(1.,alpha+.24),line);
    }
    gl_FragColor = vec4(vInk,alpha);
    #include <colorspace_fragment>
  }`;

/** One draw call for up to 28 history strips, 28 gaps and the active exposure. */
function stripBatch(parent,surface) {
  const quad = new T.PlaneGeometry(1,1,40,4);
  const geo = new T.InstancedBufferGeometry();
  geo.setIndex(quad.index);
  geo.setAttribute('position',quad.attributes.position);
  geo.setAttribute('uv',quad.attributes.uv);
  const bounds = new T.InstancedBufferAttribute(new Float32Array(64*4),4);
  const ink = new T.InstancedBufferAttribute(new Float32Array(64*3),3);
  geo.setAttribute('bounds',bounds.setUsage(T.DynamicDrawUsage));
  geo.setAttribute('ink',ink.setUsage(T.DynamicDrawUsage));
  const width = uniform(0);
  const strips = new T.Mesh(geo, effect(stripFragment,{width,...surface},stripVertex));
  strips.name = 'Exposure_history';
  strips.renderOrder = 5;
  strips.frustumCulled = false;
  parent.add(strips);
  const rgb = new T.Color();
  let n, limit;
  function push(a,b,hex,alpha,gap) {
    a = Math.max(a,0); b = Math.min(b,limit);
    if (b <= a || n >= bounds.count) return;
    rgb.set(hex);
    bounds.setXYZW(n,a,b,alpha,gap);
    ink.setXYZ(n,rgb.r,rgb.g,rgb.b);
    n++;
  }
  return (s,span,end,displayPhase2) => {
    n = 0;
    limit = end;
    width.value = span;
    const cyan = '#05CBE8';
    for (const slice of s.slices) {
      const fade = Math.max(.23,1-.7*slice.y0_mm/(.62*s.ruler_mm));
      push(slice.y0_mm,slice.y1_mm,displayPhase2 ? slice.color : cyan,.67*fade,0);
    }
    if (s.limited) for (const gap of s.gaps)
      push(gap.y0_mm,gap.y1_mm,gap.color,.96,1);
    if (s.exposure_open) push(0,s.sweep_mm,displayPhase2 ? s.active_uv_color : cyan,.98,0);
    geo.instanceCount = n;
    bounds.needsUpdate = ink.needsUpdate = true;
  };
}

export function createOpticalPath(key,y,end,led,bed=uniform(new T.Vector3(0,560,5))) {
  const surface={bed,station:uniform(y)};
  const root = new T.Group();
  root.name = 'Optical_Path_'+key;
  root.position.y = y * MM;
  root.scale.setScalar(MM);
  const uv = key === 'UV';
  const base = {...surface,tint:color(uv ? '#8D76FF' : '#FF583E'),power:uniform(1)};
  const light = {...surface,tint:color(uv ? '#8959FC' : '#FF442B'),power:uniform(1)};
  const collection = fan(root,'CollectionFan',base,false);
  const illuminationA = fan(root,'IlluminationFanA',light,true);
  const illuminationB = fan(root,'IlluminationFanB',light,true);
  const cone = new T.Mesh(new T.ConeGeometry(1,1,32,1,true),effect(coneFragment,base));
  cone.name = 'Aperture_f4';
  // Object-side marginal cone: apex on the scan line, base = the 4 mm entrance
  // pupil. (f/4's 7.1 deg half-angle is on the image side; drawing it here
  // painted a misleading 58 mm disc on the belt at H = 230 mm.)
  cone.rotation.x = -Math.PI / 2;
  cone.renderOrder = 3;
  const span=uniform(new T.Vector2());
  const line = new T.Mesh(new T.PlaneGeometry(1,1,48,12),effect(slitFragment,{
    ...base, slit:uniform(0), extent:uniform(0),span,
  },raisedVertex));
  line.frustumCulled=false;
  line.name = 'ProjectedSlit';
  line.position.z = .085;
  line.renderOrder = 6;
  root.add(cone,line);
  const strips = stripBatch(root,surface);
  let oldHeight, oldLedSig = '';
  let ledZ = led.led_window_height_mm ?? 20.53;
  let ledY = Math.abs(led.offset_y_mm ?? 14.63);
  let beltClose = (led.mount_mode || 'belt_close') === 'belt_close';
  return {
    root,
    setLedGeometry(zMm, yMm, isClose = true) {
      if (Number.isFinite(zMm)) ledZ = zMm;
      if (Number.isFinite(yMm)) ledY = Math.abs(yMm);
      beltClose = Boolean(isClose);
      oldLedSig = '';
    },
    update(s, projection) {
      const {height_mm:h, fov_x_mm:w, dy_slit_mm:dy, cone_half_angle_rad:theta} = projection;
      const ledSig = `${h}:${ledZ}:${ledY}:${beltClose}`;
      if (h !== oldHeight || ledSig !== oldLedSig) {
        oldHeight = h;
        oldLedSig = ledSig;
        collection(h,0,OPTICS.focal_length_mm/OPTICS.f_number,w);
        if (beltClose) {
          const span = Math.min(w, 50);
          illuminationA(ledZ, -ledY, 50, span);
          illuminationB(ledZ,  ledY, 50, span);
          root.getObjectByName('IlluminationFanB').visible = true;
        } else {
          illuminationA(h - (led.drop_from_pupil_mm ?? 47), -(Math.abs(led.offset_y_mm ?? 52)), (led.length_x_mm ?? 90) - 8, w);
          root.getObjectByName('IlluminationFanB').visible = false;
        }
        const radius = OPTICS.focal_length_mm/OPTICS.f_number/2;
        cone.position.z = h/2;
        cone.scale.set(radius,h,radius);
        cone.userData.halfAngle = Math.atan(radius/h);
        cone.userData.imageSideHalfAngle = theta;
        line.scale.set(w,dy+8,1);
        span.value.set(w,dy+8);
        line.userData.slit_mm = [w,dy];
        line.material.uniforms.extent.value = dy+8;
        line.material.uniforms.slit.value = dy;
      }
      const pulsed = uv && s.phase === 2;
      if (uv) {
        base.tint.value.set(pulsed ? s.active_uv_color : '#8270FF');
        light.tint.value.set(s.active_uv_color);
      }
      base.power.value = s.shutter_open ? 1 : .34;
      light.power.value = !pulsed ? 1 : s.exposure_open ?
        .66+.62*Math.exp(-4*s.sweep_mm/Math.max(.000001,s.dy_mm)) : .08;
      // Only the projected slit can overhang the belt. The accumulated signal
      // and the unscanned sample intervals stop at the two flour edges.
      strips(s,Math.min(w,s.belt_width_mm),end-y,pulsed);
    },
  };
}

// Inferno-like LUT matching Claude's uv_line_sim irradiance visualisations
export const INFERNO_LUT = [
  [0,0,4],[40,11,84],[101,21,110],[159,42,99],[212,72,66],[245,125,21],[250,193,39],[252,255,164],
];
export function infernoSample(t) {
  const s = Math.max(0, Math.min(1, t)) * (INFERNO_LUT.length - 1);
  const i = Math.min(INFERNO_LUT.length - 2, Math.floor(s));
  const f = s - i;
  const a = INFERNO_LUT[i], b = INFERNO_LUT[i + 1];
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

/** 256 x 1 sRGB lookup texture for a colour map given as [r,g,b] stops. */
export function colormapTexture(sample = infernoSample) {
  const px = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = sample(i / 255);
    px.set([r, g, b, 255], 4 * i);
  }
  const tex = new T.DataTexture(px, 256, 1, T.RGBAFormat);
  tex.colorSpace = T.SRGBColorSpace;
  tex.magFilter = tex.minFilter = T.LinearFilter;
  tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Normalised irradiance (0..1) of a stored map, row-major [ix * ny + iy]. */
export function decodeEmap(e) {
  const bin = atob(e.data), out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) / 255;
  return out;
}

/**
 * Energy-preserving separable Gaussian blur of a map (edge-clamped), renormalised
 * to its own peak. Used only for display: statistics always come from the raw trace.
 */
export function smoothField(v, nx, ny, sigma = 1.1, normalize = true) {
  if (!(sigma > 0)) return v;
  const r = Math.ceil(3 * sigma), k = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const w = Math.exp(-i * i / (2 * sigma * sigma)); k.push(w); sum += w; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(v.length), out = new Float32Array(v.length);
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
    let a = 0;
    for (let j = -r; j <= r; j++) a += k[j + r] * v[ix * ny + Math.min(ny - 1, Math.max(0, iy + j))];
    tmp[ix * ny + iy] = a;
  }
  let peak = 0;
  for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
    let a = 0;
    for (let j = -r; j <= r; j++) a += k[j + r] * tmp[Math.min(nx - 1, Math.max(0, ix + j)) * ny + iy];
    out[ix * ny + iy] = a;
    peak = Math.max(peak, a);
  }
  if (!normalize) return out;
  const scale = peak > 0 ? 1 / peak : 1;
  for (let i = 0; i < out.length; i++) out[i] *= scale;
  return out;
}

/**
 * KRAY binary written by blender/integrate_claude_optics.py (flour frame, mm).
 * v2: the first paths are an unbiased sample in emission order, each with its
 * fate (0 in the line, 1 on the flour outside it, 2 lost: absorbed in the
 * housing or escaped); extra line hits follow, for the irradiance statistics.
 * v1 (older files): line hits then spill, no lost rays.
 */
export function parseRayFile(buffer, step = 0.005) {
  const head = new Uint32Array(buffer, 0, 4);
  if (head[0] !== 0x5941524B || (head[1] !== 1 && head[1] !== 2)) throw new Error('Not a KRAY ray file');
  const v2 = head[1] === 2, n = head[2] + head[3];
  const lens = new Uint8Array(buffer, 16, n);
  const fates = v2 ? new Uint8Array(buffer, 16 + n, n) : null;
  let total = 0;
  for (const c of lens) total += c;
  const meta = v2 ? 2 * n : n;
  const offset = 16 + meta + ((4 - meta % 4) % 4);
  const raw = new Int16Array(buffer, offset, 3 * total);
  const all = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) all[i] = raw[i] * step;
  const paths = [];
  let k = 0;
  for (const c of lens) { paths.push(all.subarray(k, k + 3 * c)); k += 3 * c; }
  if (!v2) return { hit: paths.slice(0, head[2]), miss: paths.slice(head[2]) };
  const uniform = paths.slice(0, head[2]), extra = paths.slice(head[2]);
  uniform.forEach((p, i) => { p.fate = fates[i]; });
  extra.forEach(p => { p.fate = 0; p.extra = true; });
  return {
    uniform,
    hit: [...uniform.filter(p => p.fate === 0), ...extra],
    miss: uniform.filter(p => p.fate === 1),
    lost: uniform.filter(p => p.fate === 2),
  };
}

/**
 * Interactive 3D overlays from Claude's uv_line_sim Monte Carlo ray-trace:
 *  - Traced target & spill ray paths in KinoCam mm coordinates (lines or a
 *    smooth additive light field), their last point draped on the flour relief
 *  - 2D Inferno belt irradiance heatmap draped on the same moving flour as the
 *    instrument (bicubic, optional display smoothing) + 4 mm target frame
 *  - Translucent cyan camera keep-out wedge
 * The trace itself is evaluated on the mean flour plane (Z = 0).
 */
export function createLedOpticsOverlay(yStationMm = 0, {bed} = {}) {
  const root = new T.Group();
  root.name = 'LED_Optics_Overlay';
  root.position.y = yStationMm * MM;
  root.scale.setScalar(MM);
  const surface = {bed: bed || uniform(new T.Vector3(0, 560, 0)), station: uniform(yStationMm)};

  // Pixel-sized analytic ribbons keep both the core and its soft edge
  // continuous at shallow angles. Each instance is one traced path segment.
  const viewport = uniform(new T.Vector2(1000, 800)), tint = color('#997bff');
  const rayVertex = /* glsl */`
    ${bedGLSL}
    attribute vec3 startPt;
    attribute vec3 endPt;
    attribute float order;
    varying float offset;
    varying float weight;
    varying float along;
    uniform vec2 viewport;
    uniform float halfWidth;
    // The trace ends on the mean plane. Slide that end point along the ray
    // onto the displayed relief so rays land on the flour, never inside it.
    vec3 drape(vec3 a, vec3 b){
      vec3 d = b - a;
      if (abs(b.z) > 1e-3 || abs(d.z) < 1e-5 || bed.z <= 0.) return b;
      float t = 1.;
      for (int i = 0; i < 4; i++) t = (relief(a.xy + t * d.xy).x - a.z) / d.z;
      return a + clamp(t, 0., 1.25) * d;
    }
    void main(){
      vec3 e = drape(startPt, endPt);
      vec4 a = projectionMatrix * modelViewMatrix * vec4(startPt, 1.);
      vec4 b = projectionMatrix * modelViewMatrix * vec4(e, 1.);
      if (min(a.w, b.w) < .0001) { gl_Position = vec4(2., 2., 2., 1.); return; }
      vec2 dir = (b.xy / b.w - a.xy / a.w) * viewport;
      vec2 ortho = vec2(-dir.y, dir.x) / max(.001, length(dir));
      vec4 p = mix(a, b, uv.x);
      offset = (uv.y - .5) * 2.;
      along = uv.x;
      weight = pow(.88, order);
      p.xy += ortho * offset * halfWidth * p.w / viewport;
      gl_Position = p;
    }`;
  const rayFragment = /* glsl */`
    uniform vec3 tint;
    uniform float intensity;
    uniform float soft;
    varying float offset;
    varying float weight;
    varying float along;
    void main(){
      float d = offset * offset;
      float a;
      vec3 c;
      if (soft > .5) {
        // Smooth mode: every recorded path as a thin, faint line summed in a
        // float buffer, then blurred (createSmoothRayFX). Density of paths,
        // not ribbon width, makes the continuous light field.
        a = intensity * weight * exp(-2.2 * d);
        c = tint;
      } else {
        float core = exp(-19. * d);
        float halo = exp(-4.2 * d);
        a = intensity * weight * (.84 * core + .23 * halo);
        c = mix(tint, vec3(1.), .26 * core);
      }
      gl_FragColor = vec4(c, a);
      #include <colorspace_fragment>
    }`;
  function rayMaterial(ink) {
    return effect(rayFragment, {...surface, tint: ink, viewport, intensity: uniform(.48), halfWidth: uniform(4.2),
      soft: uniform(0)}, rayVertex);
  }
  const hitMat = rayMaterial(tint), missMat = rayMaterial(color('#71bde6')), lostMat = rayMaterial(color('#8e97a3'));
  let hitLines, missLines, lostLines, presetData;
  function buildLineSegments(paths, material, name) {
    let n = 0;
    for (const p of paths) n += Math.max(0, p.length / 3 - 1);
    const first = new Float32Array(3 * n), last = new Float32Array(3 * n), order = new Float32Array(n);
    let k = 0;
    for (const p of paths) for (let i = 3; i < p.length; i += 3, k++) {
      first[3 * k] = p[i - 3]; first[3 * k + 1] = p[i - 2]; first[3 * k + 2] = p[i - 1];
      last[3 * k] = p[i]; last[3 * k + 1] = p[i + 1]; last[3 * k + 2] = p[i + 2];
      order[k] = i / 3 - 1;
    }
    const geo = new T.InstancedBufferGeometry(), quad = new T.PlaneGeometry(1, 1, 1, 1);
    geo.setIndex(quad.index);
    for (const key of ['position', 'uv']) geo.setAttribute(key, quad.attributes[key]);
    geo.setAttribute('startPt', new T.InstancedBufferAttribute(first, 3));
    geo.setAttribute('endPt', new T.InstancedBufferAttribute(last, 3));
    geo.setAttribute('order', new T.InstancedBufferAttribute(order, 1));
    geo.instanceCount = n;
    const mesh = new T.Mesh(geo, material);
    mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = 9;
    mesh.userData.paths = paths.length;
    root.add(mesh);
    return mesh;
  }
  function styleRays() {
    const soft = state.smooth;
    // One brightness per ray for every fate, so the picture keeps the real
    // proportions of line, outside and lost rays (a uniform emission sample).
    const nAll = Math.max(1, [hitLines, missLines, lostLines].reduce((s, l) => s + (l?.userData.paths || 0), 0));
    const nHit = Math.max(1, hitLines?.userData.paths || 1);
    for (const [mat, lines, dim] of [[hitMat, hitLines, 1], [missMat, missLines, .62], [lostMat, lostLines, .5]]) {
      const u = mat.uniforms;
      u.soft.value = soft ? 1 : 0;
      // Smooth: float accumulation (createSmoothRayFX), so a
      // ray's weight is a share of the total light, not a display opacity.
      u.halfWidth.value = soft ? 1.7 : 4.2;
      u.intensity.value = soft
        ? 240 / nHit * dim
        : Math.min(.99, 8.5 / Math.sqrt(nAll)) * dim;
      const blending = soft ? T.AdditiveBlending : T.NormalBlending;
      if (mat.blending !== blending) { mat.blending = blending; mat.needsUpdate = true; }
      lines?.layers.set(soft ? 1 : 0);
    }
  }
  // Uniform is a balanced *display* sample across both rows and 13 packages.
  // Never synthesize intersections or reweight the radiometry.
  function sample(paths, n) {
    if (!state.uniform) return paths.slice(0, n);
    const bins = Array.from({length: 26}, () => []);
    for (const p of paths) {
      const x = Math.min(12, Math.max(0, Math.round(p[0] / 4) + 6));
      bins[2 * x + (p[1] > 0 ? 1 : 0)].push(p);
    }
    const result = [];
    for (let i = 0; i < paths.length && result.length < n; i++) {
      let any = false;
      for (let j = 0; j < 26 && result.length < n; j++) {
        const p = bins[(j * 11 + 5) % 26][i];
        if (p) { result.push(p); any = true; }
      }
      if (!any) break;
    }
    return result;
  }
  function raySource() {
    if (state.raySet) return state.raySet;
    return state.band === 'nir' ? presetData?.rays_nir_mm : presetData?.rays_kino_mm;
  }
  function rebuild() {
    if (!presetData) return;
    for (const lines of [hitLines, missLines, lostLines]) if (lines) { lines.removeFromParent(); lines.geometry.dispose(); }
    const rays = raySource();
    const fits = p => Math.abs(p[p.length - 3]) <= state.width / 2;
    let hitSel, missSel, lostSel = [], mapHit, mapMiss;
    if (rays?.uniform) {
      // Unbiased sample in emission order: N rays are the first N emitted,
      // whatever they do (line, outside it, lost), so the picture follows the
      // source's real angular emission and the real share of each fate.
      const inLine = p => p.fate === 0 && fits(p);
      const pop = state.missRays ? rays.uniform : rays.uniform.filter(inLine);
      const drawn = state.smooth ? pop : sample(pop, state.count);
      hitSel = drawn.filter(inLine);
      missSel = drawn.filter(p => p.fate === 1 || (p.fate === 0 && !fits(p)));
      lostSel = drawn.filter(p => p.fate === 2);
      // The map uses the drawn line hits; Smooth adds every recorded line hit.
      mapHit = state.smooth ? rays.hit.filter(fits) : hitSel;
      mapMiss = missSel.filter(fits);
    } else {
      const hit = (rays?.hit || []).filter(fits);
      const spill = state.missRays ? (rays?.miss || []).filter(fits) : [];
      const count = state.smooth ? hit.length + spill.length : state.count;
      const nSpill = state.smooth ? spill.length
        : Math.min(spill.length, Math.max(Math.round(count * .22), count - hit.length));
      hitSel = sample(hit, count - nSpill); missSel = sample(spill, nSpill);
      mapHit = hitSel; mapMiss = missSel;
    }
    hitLines = buildLineSegments(hitSel, hitMat, 'MC_Rays_Hit');
    missLines = buildLineSegments(missSel, missMat, 'MC_Rays_Spill');
    lostLines = buildLineSegments(lostSel, lostMat, 'MC_Rays_Lost');
    rayField = computeRayField(mapHit, mapMiss);
    uploadField();
    root.userData.displayed = hitLines.userData.paths + missLines.userData.paths + lostLines.userData.paths;
    styleRays();
  }

  // 2. 2D belt irradiance heatmap draped on the flour + 4 mm target frame.
  const irrGroup = new T.Group();
  irrGroup.name = 'Irradiance_Heatmap_Group';
  irrGroup.visible = false;
  root.add(irrGroup);
  const lut = colormapTexture();
  const heat = {
    ...surface, map: uniform(null), lut: uniform(lut), texel: uniform(new T.Vector2(1, 1)),
    opacity: uniform(.92), bicubic: uniform(0), halfWidth: uniform(20), lift: uniform(.12),
    meshOffset: uniform(new T.Vector2()),
  };
  const heatVertex = /* glsl */`
    ${bedGLSL}
    uniform float lift;
    uniform vec2 meshOffset; // plane centre in the station frame (mm)
    varying vec2 vUV;
    varying float vX;
    void main(){
      vUV = uv;
      vec3 p = position;
      vec2 local = position.xy + meshOffset;
      p.z += relief(local).x + lift;
      vX = local.x;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    }`;
  const heatFragment = /* glsl */`
    uniform sampler2D map;
    uniform sampler2D lut;
    uniform vec2 texel;
    uniform float opacity;
    uniform float bicubic;
    uniform float halfWidth;
    varying vec2 vUV;
    varying float vX;
    // Cubic B-spline from four bilinear taps (Sigg & Hadwiger).
    float cubic(vec2 uv){
      vec2 st = uv / texel - .5;
      vec2 i = floor(st), f = st - i;
      vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6.;
      vec2 w1 = (4. - 6. * f * f + 3. * f * f * f) / 6.;
      vec2 w2 = (1. + 3. * f + 3. * f * f - 3. * f * f * f) / 6.;
      vec2 w3 = f * f * f / 6.;
      vec2 g0 = w0 + w1, g1 = w2 + w3;
      vec2 h0 = (i - 1. + w1 / g0 + .5) * texel;
      vec2 h1 = (i + 1. + w3 / g1 + .5) * texel;
      return g0.y * (g0.x * texture2D(map, h0).r + g1.x * texture2D(map, vec2(h1.x, h0.y)).r)
           + g1.y * (g0.x * texture2D(map, vec2(h0.x, h1.y)).r + g1.x * texture2D(map, h1).r);
    }
    void main(){
      if (abs(vX) > halfWidth) discard;
      float v = bicubic > .5 ? cubic(vUV) : texture2D(map, vUV).r;
      float a = bicubic > .5 ? smoothstep(.012, .05, v) : step(.03, v);
      a *= min(235., 40. + 215. * pow(max(v, 0.), .72)) / 255.;
      vec3 c = texture2D(lut, vec2(clamp(v, 0., 1.), .5)).rgb;
      gl_FragColor = vec4(c, a * opacity);
      #include <colorspace_fragment>
    }`;
  const heatMat = new T.ShaderMaterial({
    uniforms: heat, vertexShader: heatVertex, fragmentShader: heatFragment,
    transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide,
  });
  let irrMesh = null, irrTex = null, irrField = null;
  const frameMat = new T.ShaderMaterial({
    uniforms: {...surface}, transparent: true, depthWrite: false, toneMapped: false,
    vertexShader: `${bedGLSL}
      void main(){ vec3 p = position; p.z += relief(p.xy).x + .16;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.); }`,
    fragmentShader: `void main(){ gl_FragColor = vec4(1., 1., 1., .92); }`,
  });
  const targetBoxGeo = new T.BufferGeometry();
  const targetBox = new T.LineLoop(targetBoxGeo, frameMat);
  targetBox.name = 'Target_Line_Frame';
  targetBox.renderOrder = 9;
  targetBox.frustumCulled = false;
  irrGroup.add(targetBox);

  function updateTargetFrame(beltWidthMm = 40) {
    const hx = beltWidthMm * 0.5, hy = 2.0, pts = [];
    const edge = (x0, y0, x1, y1, n) => { for (let i = 0; i < n; i++) pts.push(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, 0); };
    edge(-hx, -hy, hx, -hy, 80); edge(hx, -hy, hx, hy, 4); edge(hx, hy, -hx, hy, 80); edge(-hx, hy, -hx, -hy, 4);
    targetBoxGeo.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    targetBoxGeo.computeBoundingSphere();
    heat.halfWidth.value = hx;
  }
  updateTargetFrame(40);

  /**
   * Irradiance map from the displayed paths: each path lands with a power
   * share of the full trace (target strip and spill normalised separately on
   * the 2.08 M-ray map), times its filter transmission. Fewer rays give the
   * Monte Carlo noise you would expect; all recorded rays converge on the
   * full-trace map.
   */
  let rayField = null, emapInfo = null;
  function computeRayField(hitSel, missSel) {
    if (!emapInfo) return null;
    const {e, nx, ny, values} = emapInfo;
    const dx = (e.x1 - e.x0) / nx, dy = (e.y1 - e.y0) / ny, dA = dx * dy / 100;   // cm^2 per bin
    let pStrip = 0, pRest = 0;
    for (let ix = 0; ix < nx; ix++) for (let iy = 0; iy < ny; iy++) {
      const xc = e.x0 + (ix + .5) * dx, yc = e.y0 + (iy + .5) * dy;
      if (Math.abs(yc) > state.width / 2) continue;   // same span as the displayed paths
      const p = values[ix * ny + iy] * e.vmax_W_cm2 * dA;
      if (Math.abs(xc) <= 2) pStrip += p; else pRest += p;
    }
    const weight = state.rayWeight, scale = state.powerScale;
    const acc = new Float32Array(nx * ny);
    let pTarget = 0, pTarget0 = 0, tSum = 0;
    const land = (paths, w) => {
      for (const p of paths) {
        const X = p[p.length - 3], Y = p[p.length - 2];
        const t = weight ? weight(p) : 1;
        const ix = Math.floor((Y - e.x0) / dx), iy = Math.floor((-X - e.y0) / dy);
        if (ix >= 0 && ix < nx && iy >= 0 && iy < ny) acc[ix * ny + iy] += w * t;
        if (paths === hitSel && Math.abs(X) <= state.width / 2) { pTarget += w * t; pTarget0 += w; tSum += t; }
      }
    };
    land(hitSel, hitSel.length ? pStrip * scale / hitSel.length : 0);
    if (missSel.length) land(missSel, pRest * scale / missSel.length);
    for (let k = 0; k < acc.length; k++) acc[k] /= dA;
    const field = smoothField(acc, nx, ny, state.smooth ? 2.4 : 1.6, false);
    let peak = 0;
    for (const v of field) peak = Math.max(peak, v);
    const norm = new Float32Array(field.length);
    for (let k = 0; k < field.length; k++) norm[k] = peak > 0 ? field[k] / peak : 0;
    return {nx, ny, x0: e.x0, x1: e.x1, y0: e.y0, y1: e.y1, values: norm, peak_W_cm2: peak,
      P_target_W: pTarget, P_target_unfiltered_W: pTarget0, meanT: hitSel.length ? tSum / Math.max(1, hitSel.filter(p => Math.abs(p[p.length - 3]) <= state.width / 2).length) : 1,
      rays: hitSel.length + missSel.length};
  }
  function uploadField() {
    if (!irrField || !irrTex) return;
    const {nx, ny, values} = irrField;
    const v = rayField ? rayField.values : state.smooth ? (irrField.smooth ??= smoothField(values, nx, ny, 1.1)) : values;
    const data = irrTex.image.data;
    for (let ix = 0; ix < nx; ix++) for (let col = 0; col < ny; col++)
      data[ix * ny + col] = Math.round(255 * v[ix * ny + ny - 1 - col]);
    irrTex.needsUpdate = true;
    heat.bicubic.value = state.smooth ? 1 : 0;
  }

  // 3. Camera Keep-Out Wedge: |Y| < 1.5 + 0.06 * Z (mm), X in [-26, +26] mm, Z in [0.1, 44] mm
  const koGroup = new T.Group();
  koGroup.name = 'Camera_KeepOut_Wedge';
  koGroup.visible = false;
  const koZ0 = .15, koZ1 = 70;
  const koY0 = .60 + .0035 * koZ0, koY1 = Math.max(.60 + .0035 * koZ1, .2875 + .0085625 * koZ1);
  const koX = 26.0;
  const koGeo = new T.BufferGeometry();
  const koVerts = new Float32Array([
    -koX,  koY0, koZ0,   koX,  koY0, koZ0,   koX,  koY1, koZ1,
    -koX,  koY0, koZ0,   koX,  koY1, koZ1,  -koX,  koY1, koZ1,
    -koX, -koY0, koZ0,   koX, -koY1, koZ1,   koX, -koY0, koZ0,
    -koX, -koY0, koZ0,  -koX, -koY1, koZ1,   koX, -koY1, koZ1,
  ]);
  koGeo.setAttribute('position', new T.BufferAttribute(koVerts, 3));
  koGeo.computeVertexNormals();
  const koMat = new T.MeshBasicMaterial({
    color: 0x38bdf8, transparent: true, opacity: 0.16, side: T.DoubleSide, depthWrite: false,
  });
  const koMesh = new T.Mesh(koGeo, koMat);
  koMesh.renderOrder = 6;
  const koEdges = new T.LineSegments(
    new T.EdgesGeometry(koGeo, 15),
    new T.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.58, depthWrite: false }),
  );
  koEdges.renderOrder = 7;
  koGroup.add(koMesh, koEdges);
  root.add(koGroup);

  function setPreset(preset) {
    if (!preset) return;
    presetData = preset;
    if (irrMesh) { irrMesh.removeFromParent(); irrMesh.geometry.dispose(); irrMesh = null; }
    if (irrTex) { irrTex.dispose(); irrTex = null; }
    irrField = null; rayField = null; emapInfo = null;
    const e = state.band === 'nir' ? preset.emap_nir : preset.emap;
    if (e && e.data) {
      const nx = e.nx, ny = e.ny;
      irrField = {nx, ny, values: decodeEmap(e)};
      emapInfo = {e, nx, ny, values: irrField.values};
      // Plane UV: U along KinoCam X = -y_c (columns ny-1..0), V along KinoCam Y = +x_c (rows 0..nx-1)
      irrTex = new T.DataTexture(new Uint8Array(nx * ny), ny, nx, T.RedFormat, T.UnsignedByteType);
      irrTex.magFilter = irrTex.minFilter = T.LinearFilter;
      irrTex.wrapS = irrTex.wrapT = T.ClampToEdgeWrapping;
      irrTex.unpackAlignment = 1;
      heat.map.value = irrTex;
      heat.texel.value.set(1 / ny, 1 / nx);
      uploadField();
      const spanX = e.y1 - e.y0, spanY = e.x1 - e.x0;
      irrMesh = new T.Mesh(new T.PlaneGeometry(spanX, spanY, 160, 60), heatMat);
      irrMesh.name = 'Irradiance_Heatmap_Plane';
      irrMesh.position.set(-(e.y0 + e.y1) * 0.5, (e.x0 + e.x1) * 0.5, 0);
      heat.meshOffset.value.set(irrMesh.position.x, irrMesh.position.y);
      irrMesh.renderOrder = 8;
      irrMesh.frustumCulled = false;
      irrGroup.add(irrMesh);
    }
  }

  const state = {rayWeight: null, powerScale: 1, rays: true, missRays: false, irradiance: true, keepout: false, width: 40, count: 128,
    uniform: true, band: 'uv', smooth: false, raySet: null};
  const style = {showRays: 'rays', showMissRays: 'missRays', showIrradiance: 'irradiance',
    showKeepout: 'keepout', uniformRays: 'uniform', rayCount: 'count', band: 'band', beltWidthMm: 'width',
    smooth: 'smooth', raySet: 'raySet', rayWeight: 'rayWeight', powerScale: 'powerScale'};
  return {
    root,
    setPreset(p) { this.setOptions({preset: p}); },
    setViewport(w, h) { viewport.value.set(w, h); },
    /** Smooth light field active: rays live on layer 1 and need createSmoothRayFX. */
    isSmooth: () => state.smooth && state.rays && Boolean(hitLines || missLines),
    /** Irradiance map built from the displayed paths (see computeRayField). */
    getField: () => rayField,
    getViewport: () => viewport.value,
    setStation(yMm) { surface.station.value = yMm; root.position.y = yMm * MM; },
    setOptions(opts = {}) {
      let reload = opts.preset && opts.preset !== presetData, redraw = false, restyle = false;
      for (const [name, key] of Object.entries(style)) {
        if (opts[name] === undefined || opts[name] === state[key]) continue;
        state[key] = opts[name];
        if (key === 'band') reload = true;
        if (key === 'width') updateTargetFrame(state.width);
        if (key === 'smooth') { restyle = true; uploadField(); }
        if (key === 'missRays' || key === 'count' || key === 'uniform' || key === 'width' || key === 'raySet' ||
            key === 'rayWeight' || key === 'powerScale' || key === 'smooth') redraw = true;
      }
      if (reload) setPreset(opts.preset || presetData);
      if (redraw || reload) rebuild();
      else if (restyle) styleRays();
      if (hitLines) hitLines.visible = state.rays;
      if (missLines) missLines.visible = state.rays && state.missRays;
      if (lostLines) lostLines.visible = state.rays && state.missRays;
      irrGroup.visible = state.irradiance;
      koGroup.visible = state.keepout;
      return state.rays ? root.userData.displayed || 0 : 0;
    },
    setColor(hex) {
      tint.value.set(state.band === 'nir' ? '#ff634a' : hex || '#9166ff');
    },
    dispose() {
      if (hitLines) hitLines.geometry.dispose();
      if (missLines) missLines.geometry.dispose();
      if (lostLines) lostLines.geometry.dispose();
      if (irrMesh) irrMesh.geometry.dispose();
      if (irrTex) irrTex.dispose();
      hitMat.dispose(); missMat.dispose(); lostMat.dispose(); heatMat.dispose(); lut.dispose();
      targetBoxGeo.dispose(); frameMat.dispose();
      koGeo.dispose(); koMat.dispose();
    },
  };
}

/**
 * Continuous light-field rendering for the traced rays. The rays (layer 1) are
 * summed additively into a float buffer that holds the scene's
 * depth (so hardware still occludes them), then composited with a hue-
 * preserving Reinhard curve: dense regions saturate to the band colour instead
 * of clipping to white, sparse ones stay continuous.
 */
export function createSmoothRayFX(renderer) {
  const rt = new T.WebGLRenderTarget(2, 2, {type: T.HalfFloatType, depthBuffer: true, samples: 0});
  rt.texture.minFilter = rt.texture.magFilter = T.LinearFilter;
  // Separable Gaussian at half resolution (ping-pong): turns the dense bundle
  // of thin paths into a continuous light field without visible line structure.
  const half = () => new T.WebGLRenderTarget(2, 2, {type: T.HalfFloatType, depthBuffer: false});
  const blurA = half(), blurB = half();
  for (const t of [blurA, blurB]) t.texture.minFilter = t.texture.magFilter = T.LinearFilter;
  const depthOnly = new T.MeshBasicMaterial({colorWrite: false, side: T.DoubleSide});
  const quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const fullVert = `varying vec2 vUV; void main(){ vUV = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
  const blurMat = new T.ShaderMaterial({
    uniforms: {src: uniform(null), dir: uniform(new T.Vector2())},
    vertexShader: fullVert,
    fragmentShader: /* glsl */`
      uniform sampler2D src;
      uniform vec2 dir;      // one texel along the blur axis
      varying vec2 vUV;
      void main(){
        // 9 taps folded into 5 bilinear fetches, sigma ~ 2 texels.
        vec3 c = texture2D(src, vUV).rgb * .2270270270;
        c += (texture2D(src, vUV + dir * 1.3846153846).rgb + texture2D(src, vUV - dir * 1.3846153846).rgb) * .3162162162;
        c += (texture2D(src, vUV + dir * 3.2307692308).rgb + texture2D(src, vUV - dir * 3.2307692308).rgb) * .0702702703;
        gl_FragColor = vec4(c, 1.);
      }`,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const compMat = new T.ShaderMaterial({
    uniforms: {light: uniform(rt.texture), soft: uniform(blurA.texture), gain: uniform(1)},
    vertexShader: fullVert,
    fragmentShader: /* glsl */`
      uniform sampler2D light;
      uniform sampler2D soft;
      uniform float gain;
      varying vec2 vUV;
      void main(){
        // Mostly the blurred field, with a little of the sharp one so the
        // beam edges and the focal line on the flour stay crisp.
        vec3 a = (.88 * texture2D(soft, vUV).rgb + .12 * texture2D(light, vUV).rgb) * gain;
        float m = max(a.r, max(a.g, a.b));
        if (m < 1e-4) discard;
        // Exposure curve on the brightest channel, hue kept: light saturates
        // to the band colour, only the densest core whitens slightly.
        float e = 1. - exp(-1.6 * m);
        vec3 c = a / m * e;
        c = mix(c, vec3(e), .16 * smoothstep(.75, 1., e));
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
    blending: T.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), compMat);
  const quadScene = new T.Scene();
  quadScene.add(quad);
  function pass(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  }
  const size = new T.Vector2(), clear = new T.Color(), saved = new T.Vector2();
  return {
    render(scene, camera, overlay) {
      renderer.getDrawingBufferSize(size);
      // Full resolution: a half-size depth buffer left stair-steps along the reflector edges.
      const w = Math.max(2, size.x), h = Math.max(2, size.y);
      if (rt.width !== w || rt.height !== h) {
        rt.setSize(w, h);
        blurA.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
        blurB.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
      }
      const prevTarget = renderer.getRenderTarget(), prevAuto = renderer.autoClear;
      const prevAlpha = renderer.getClearAlpha();
      renderer.getClearColor(clear);
      const layers = camera.layers.mask;
      const bg = scene.background;
      // 1. Depth of the opaque scene (overlays hidden), no colour.
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      scene.background = null;
      overlay.root.visible = false;
      // Glass and other see-through parts must not hide the rays inside them.
      const seeThrough = [];
      scene.traverseVisible(o => {
        if (o.isMesh && [o.material].flat().some(m => m?.transparent)) seeThrough.push(o);
      });
      for (const o of seeThrough) o.visible = false;
      scene.overrideMaterial = depthOnly;
      camera.layers.set(0);
      renderer.render(scene, camera);
      scene.overrideMaterial = null;
      for (const o of seeThrough) o.visible = true;
      overlay.root.visible = true;
      // 2. Rays only, additive, depth-tested against step 1.
      renderer.autoClear = false;
      saved.copy(overlay.getViewport());
      overlay.setViewport(w, h);
      camera.layers.set(1);
      renderer.render(scene, camera);
      overlay.setViewport(saved.x, saved.y);
      camera.layers.mask = layers;
      scene.background = bg;
      // 3. Blur: full-res accumulation -> half-res X -> half-res Y.
      renderer.autoClear = true;
      // Two separable iterations (sigma ~6 px at full resolution in total).
      let src = rt.texture;
      for (const k of [3, 2]) {
        blurMat.uniforms.src.value = src;
        blurMat.uniforms.dir.value.set(k / w, 0);
        pass(blurMat, blurB);
        blurMat.uniforms.src.value = blurB.texture;
        blurMat.uniforms.dir.value.set(0, k / h);
        pass(blurMat, blurA);
        src = blurA.texture;
      }
      // 4. Composite over the frame that is already on screen.
      renderer.autoClear = false;
      pass(compMat, prevTarget);
      renderer.autoClear = prevAuto;
      renderer.setClearColor(clear, prevAlpha);
    },
    dispose() {
      rt.dispose(); blurA.dispose(); blurB.dispose(); depthOnly.dispose();
      quad.geometry.dispose(); blurMat.dispose(); compMat.dispose();
    },
  };
}

// A closed moving product bed. The skirts share the same displacement as
// the top surface, with a fixed base at the polyurethane belt.
export function createBeltDetail(center,length,thickness=16){
  const bed=uniform(new T.Vector3(0,length,5));
  const uniforms={bed, station:uniform(center), sizeMM:uniform(new T.Vector2(40,length)),
    travel:uniform(0), thickness:uniform(thickness),
    // Printed test card instead of the flour (targets.js), tile in mm.
    targetMap:uniform(null), targetOn:uniform(0), targetSize:uniform(new T.Vector2(50,100))};
  const group=new T.Group();
  group.position.set(0,center*MM,0);
  group.scale.setScalar(MM);
  group.name='Moving_flour';
  const vertexShader=/* glsl */`
    ${bedGLSL}
    varying vec3 vNorm;
    varying vec3 vPos;
    uniform vec2 sizeMM;
    uniform float thickness;
    uniform float side;
    void main(){
      vec2 xy=position.xy*sizeMM;
      vec3 h=relief(xy);
      float z=position.z<-.5 ? -thickness : h.x;
      vPos=vec3(xy,z);
      vNorm=side>.5 ? normal : normalize(vec3(-h.yz,1.));
      gl_Position=projectionMatrix*modelViewMatrix*vec4(vPos,1.);
    }`;
  const fragmentShader=/* glsl */`
    varying vec3 vNorm;
    varying vec3 vPos;
    uniform vec2 sizeMM;
    uniform float travel;
    uniform float side;
    uniform float station;
    uniform sampler2D targetMap;
    uniform float targetOn;
    uniform vec2 targetSize;
    float hash(vec2 p){
      vec3 p3=fract(p.xyx*vec3(.1031,.11369,.13787));
      p3+=dot(p3,p3.yzx+19.19);
      return fract((p3.x+p3.y)*p3.z);
    }
    float powder(vec2 s){
      vec2 i=floor(s),f=fract(s);
      f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                 mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y)-.5;
    }
    void main(){
      vec2 p=vPos.xy-vec2(0.,travel);
      if(side>.5) p=abs(vNorm.x)>.5 ? vec2(vPos.z,p.y) : vec2(p.x,vPos.z);
      float aa=max(length(dFdx(p)),length(dFdy(p)));
      float fleck=powder(p*8.)*(1.-smoothstep(.06,.22,aa));
      float crumb=powder(p*2.7)*(1.-smoothstep(.22,.6,aa));
      float dust=powder(p*.68)*(1.-smoothstep(.7,1.8,aa));
      vec3 n=normalize(vNorm+vec3(fleck*.48+crumb*.21,dust*.1-crumb*.26,0.));
      float key=max(0.,dot(n,normalize(vec3(.44,-.68,.78))));
      float light=.42+.65*key+.18*fleck+.14*crumb+.085*dust;
      float edge=sizeMM.x*.5-abs(vPos.x);
      float trough=1.-.25*exp(-abs(edge)*.8);
      float rib=abs(mod(p.y+abs(edge-1.6)*.8+10.,20.)-10.);
      float stripe=(1.-smoothstep(.14,.46+aa,rib))*(1.-smoothstep(1.,3.,edge))*(1.-side);
      light*=trough*(1.-.36*stripe*(1.-smoothstep(.6,2.,aa)));
      light*=mix(1.,.51+.28*smoothstep(-16.,3.,vPos.z),side);
      vec3 col=vec3(.91,.823,.68)*light;
      if(targetOn>.5){
        // Card on the belt: u = belt coordinate (moves with the belt).
        vec2 q=vPos.xy-vec2(0.,travel);
        float lit=.6+.48*max(0.,dot(normalize(vNorm),normalize(vec3(.44,-.68,.78))));
        if(side<.5){
          vec2 tuv=vec2(vPos.x/targetSize.x+.5,1.-fract(q.y/targetSize.y));
          col=texture2D(targetMap,tuv).rgb*lit;
        } else col=vec3(.86,.85,.82)*lit*mix(1.,.51+.28*smoothstep(-16.,3.,vPos.z),side);
      }
      gl_FragColor=vec4(col,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  function add(geo,side){
    const material=new T.ShaderMaterial({vertexShader,fragmentShader,
      uniforms:{...uniforms,side:uniform(side)},side:T.DoubleSide});
    const mesh=new T.Mesh(geo,material);
    mesh.frustumCulled=false;
    group.add(mesh);
  }
  add(new T.PlaneGeometry(1,1,48,560),0);
  const pts=[],idx=[];
  for(const s of [-1,1]) for(const across of [false,true]){
    const steps=across?48:560;
    for(let i=0;i<=steps;i++){
      const u=(i/steps-.5)*s, x=across?-u:s*.5, y=across?s*.5:u;
      const j=pts.length/3;
      pts.push(x,y,0,x,y,-1);
      if(i)idx.push(j-2,j-1,j,j,j-1,j+1);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pts,3));
  geo.setIndex(idx);geo.computeVertexNormals();add(geo,1);
  return {mesh:group,bed,center,length,
    /** Belt coordinate (mm) of the point at world Y = y (mm) for a belt travel. */
    beltCoord:(y,travel)=>y-center-travel%14000,
    setTarget(texture,sizeMM=[50,100]){
      uniforms.targetMap.value=texture||null;
      uniforms.targetOn.value=texture?1:0;
      uniforms.targetSize.value.set(sizeMM[0],sizeMM[1]);
    },
    update(width,travel,sigma){
    uniforms.sizeMM.value.set(width,length);
    uniforms.travel.value=travel%14000;
    bed.value.set(travel%length,length,sigma);
  }};
}


export function createStudioEnvironment(renderer) {
  const room = new T.Scene();
  room.background=new T.Color(.14,.16,.20);
  const panel = new T.PlaneGeometry();
  function box(pos,w,h,col,intensity) {
    const material = new T.MeshBasicMaterial({color:new T.Color(col).multiplyScalar(intensity)});
    const m = new T.Mesh(panel,material);
    m.position.fromArray(pos);
    m.lookAt(0,0,0);
    m.scale.set(w,h,1);
    room.add(m);
  }
  box([2.4,-2,3],3.7,3.2,0xfff3e5,5.1);
  box([-2,1.3,1.6],5,.76,0xbfdcff,7.2);
  box([1,3,1],1.7,4,0xe8f1ff,2.4);
  box([-1,-3,.5],.52,3.6,0xc0dcff,4.2);
  box([2,.4,.35],.32,2.5,0xf5f9ff,1.5);
  box([0,0,-3],8,8,0x293449,.54);
  const pmrem = new T.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room,.028,.1,12,{size:256});
  pmrem.dispose();
  panel.dispose();
  for (const m of room.children) m.material.dispose();
  return env;
}

/** Analytic contact shadows, baked once to a small texture in local XY. */
export function studioFloor(dim, stationSpacing) {
  const c = document.createElement('canvas');
  c.width=c.height=1024;
  const ctx = c.getContext('2d');
  ctx.scale(2,2);
  const mid = stationSpacing/2, extent = dim.conveyor.end_allowance_mm;
  function contact(x,y,rx,ry,opacity) {
    ctx.save();
    ctx.translate(256+x*.32,256+(mid-y)*.32);
    ctx.scale(rx*.32,ry*.32);
    const g = ctx.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,'rgba(0,0,0,'+opacity+')');
    g.addColorStop(.58,'rgba(0,0,0,'+opacity*.58+')');
    g.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }
  const pc=dim.pc_indus, t=dim.t_light;
  const pcY=stationSpacing+extent+pc.clearance_from_outlet_mm+pc.width_y_mm/2;
  const driverY=-extent-t.clearance_from_inlet_mm-Math.max(t.width_y_mm,dim.t_link.width_y_mm)/2;
  contact(-20,mid,110,mid+extent+100,.63);
  contact(pc.center_x_mm,pcY,pc.depth_x_mm*.92,pc.width_y_mm*.88,.87);
  for(let i=0;i<2;i++){
    const x=t.center_x_mm-i*(t.depth_x_mm+30);
    contact(x,driverY,t.depth_x_mm*.94,t.width_y_mm*.86,.92);
    contact(x,driverY+107,45,24,.87);
  }
  for(const s of [-1,1]) {
    contact(0,mid+s*(mid+extent-56),103,37,.88);
    contact(-dim.gantry.backset_mm,mid+s*(mid+dim.gantry.post_outset_mm),78,52,.87);
  }
  const texture = new T.CanvasTexture(c);
  const material = new T.ShaderMaterial({
    uniforms:{shadow: uniform(texture)}, vertexShader:vertex, toneMapped:false,
    fragmentShader: /* glsl */`
      varying vec2 vUV;
      uniform sampler2D shadow;
      void main() {
        // 5.76 m plane: st matches the former 19.2 m plane ((vUV-.5)*12 there).
        // Beyond |st| = 1.8 the halo is < 2e-4, i.e. identical to the backdrop.
        vec2 st = (vUV-.5)*3.6;
        float halo = exp(-dot(st,st)*2.6);
        float occlusion = texture2D(shadow,st+.5).a;
        vec3 col=mix(vec3(.006,.009,.016),vec3(.066,.084,.114),halo);
        gl_FragColor = vec4(col*(1.-.94*occlusion),1.);
        #include <colorspace_fragment>
      }`
  });
  const floor = new T.Mesh(new T.PlaneGeometry(5.76,5.76),material);
  floor.name = 'Studio_floor';
  floor.position.set(0,mid*MM,dim.conveyor.floor_z_mm*MM-.0001);
  return floor;
}

