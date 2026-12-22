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
  varying float vFacing;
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
    // Seen from its edge the sheet is thinner than a pixel and would only flicker. The cone of the aperture shows the beam then.
    alpha *= smoothstep(.03, .17, vFacing);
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
  const geo = new T.PlaneGeometry(1,1,48,1), upright = uniform(new T.Vector3(0,1,0));
  const mesh = new T.Mesh(geo,effect(fanFragment,{...uniforms,lighting:uniform(+lighting),upright},
    `${bedGLSL}
     varying vec2 vUV;
     varying float vFacing;
     uniform vec3 upright;
     void main(){
       vUV=uv;
       vec4 p=modelViewMatrix*vec4(position,1.);
       vFacing=abs(dot(normalize(normalMatrix*upright),normalize(p.xyz)));
       gl_Position=projectionMatrix*p;
     }`));
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  parent.add(mesh);
  return (z, y, topWidth, bottomWidth) => {
    const pos = geo.attributes.position, t = topWidth/2, b = bottomWidth/2;
    upright.value.set(0,z-.2,-y).normalize();                // square to the sheet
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
    float edge = min(vUV.y,1.-vUV.y), px = fwidth(vUV.y);
    // the bright edges of strips that are only a pixel or two wide would beat into a pattern
    float line = (1.-smoothstep(.0,max(.016,.68*px),edge)) * (1.-smoothstep(.10,.30,px));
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

/** Two 28-exposure histories plus gaps and active sweep in one draw. */
function stripBatch(parent,surface) {
  const quad = new T.PlaneGeometry(1,1,40,4);
  const geo = new T.InstancedBufferGeometry();
  geo.setIndex(quad.index);
  geo.setAttribute('position',quad.attributes.position);
  geo.setAttribute('uv',quad.attributes.uv);
  const bounds = new T.InstancedBufferAttribute(new Float32Array(128*4),4);
  const ink = new T.InstancedBufferAttribute(new Float32Array(128*3),3);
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
    let far = 0;
    // The camera reads out for a moment after each exposure, but the width of the slit covers that way: no gap on the flour, and
    // none in the picture, where hundreds of hairlines would beat with the screen pixels.
    const seam = s.unsampled_mm > 0 ? 0 : Math.max(0,s.step_mm-s.dy_mm);
    for (const slice of s.slices) far = Math.max(far,slice.y1_mm);
    for (const slice of s.slices) {
      let fade = Math.max(.23,1-.7*slice.y0_mm/(1.24*s.ruler_mm));
      if (!displayPhase2) {                                  // the oldest strips leave softly instead of ending at an edge
        const t = Math.min(1,Math.max(0,(slice.y0_mm/Math.max(far,1e-6)-.35)/.65));
        fade *= 1-t*t*(3-2*t);
      }
      push(slice.y0_mm,slice.y1_mm+(displayPhase2 ? 0 : seam),displayPhase2 ? slice.color : cyan,.67*fade,0);
    }
    // The projected slit covers half its width on either side of the sweep.
    for (const gap of s.gaps)
      push(gap.y0_mm+s.dy_slit_mm/2,gap.y1_mm-s.dy_slit_mm/2,gap.color,.96,1);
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
  const linePower=uniform(1);
  const line = new T.Mesh(new T.PlaneGeometry(1,1,48,12),effect(slitFragment,{
    ...base, power:linePower, slit:uniform(0), extent:uniform(0),span,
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
  let beltClose = (led.mount_mode || 'belt_close') === 'belt_close', veil = 1;
  return {
    root,
    /** Strength of the light sheets, 0 to 1. The line on the flour stays. */
    setVeil(v) { veil = v; },
    setLedGeometry(zMm, yMm, isClose = true) {
      if (Number.isFinite(zMm)) ledZ = zMm;
      if (Number.isFinite(yMm)) ledY = Math.abs(yMm);
      beltClose = Boolean(isClose);
      oldLedSig = '';
    },
    /** beltMm: width of the belt as drawn, while it changes. */
    update(s, projection, beltMm = s.belt_width_mm) {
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
      linePower.value = s.shutter_open ? 1 : .34;
      base.power.value = linePower.value * veil;
      light.power.value = veil * (!pulsed ? 1 : s.exposure_open ?
        .66+.62*Math.exp(-4*s.sweep_mm/Math.max(.000001,s.dy_mm)) : .08);
      // Only the projected slit can overhang the belt. The accumulated signal
      // and the unscanned sample intervals stop at the two flour edges.
      strips(s,Math.min(w,beltMm),end-y,pulsed);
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
 * Relative track-length density in the actual 3D trace, in millimetres.
 * Integrate ds, not a count of vertices: refractions split a path without
 * creating a bright dot at every glass interface. The supplemental hits in a
 * KRAY file deliberately oversample the target and must not enter this field.
 */
export function rayDensityVolume(paths, weight) {
  let sy=0, sz=0;
  for (const p of paths) {
    sy=Math.max(sy,Math.abs(p[1]));
    sz=Math.max(sz,p[2]);
  }
  // Fine grid across a lens, coarser along the 52 mm array. A guard band
  // around the head limits work on escaped rays and lets the tails fade.
  const halfY=Math.max(11,Math.ceil(sy+6)), height=Math.ceil(sz+3);
  const nx=64, ny=8*halfY, nz=4*height;
  const stride=nx*ny, size=stride*nz;
  const field=new Float32Array(size), tmp=new Float32Array(size);
  const sx=nx/60;
  for(const p of paths) {
    const transmission=weight ? weight(p) : 1;
    if(!(transmission>0))continue;
    for(let i=3;i<p.length;i+=3) {
      const x0=p[i-3],y0=p[i-2],z0=p[i-1];
      const dx=p[i]-x0,dy=p[i+1]-y0,dz=p[i+2]-z0;
      const n=Math.max(1,Math.ceil(Math.max(Math.abs(dx)*sx,4*Math.abs(dy),4*Math.abs(dz))));
      const ds=transmission*Math.hypot(dx,dy,dz)/n;
      for(let j=0;j<n;j++){
        const t=(j+.5)/n;
        const x=(x0+t*dx)*sx+nx*.5-.5, y=(y0+t*dy)*4+ny*.5-.5;
        const z=Math.max(0,(z0+t*dz)*4-.5);
        if(x<0 || x>=nx-1 || y<0 || y>=ny-1 || z>=nz-1)continue;
        const ix=x|0, iy=y|0, iz=z|0, k=ix+nx*iy+stride*iz;
        const u=x-ix, v=y-iy, w=z-iz;
        const a=ds*(1-u),b=ds*u,c=(1-v)*(1-w),d=v*(1-w),e=(1-v)*w,f=v*w;
        field[k]+=a*c; field[k+1]+=b*c;
        field[k+nx]+=a*d; field[k+nx+1]+=b*d;
        field[k+stride]+=a*e; field[k+stride+1]+=b*e;
        field[k+stride+nx]+=a*f; field[k+stride+nx+1]+=b*f;
      }
    }
  }
  // Separable binomial kernel. Clamp each scan line separately so no
  // contributions wrap from one row or layer into the next.
  function blur(src,dst,step,len) {
    const block=step*len;
    for(let start=0;start<size;start+=block)for(let j=0;j<len;j++){
      const lo=start+j*step,hi=lo+step;
      const a=j<2?-j*step:-2*step, b=j===0?0:-step;
      const c=j===len-1?0:step, d=j>=len-2?(len-j-1)*step:2*step;
      for(let i=lo;i<hi;i++)
        dst[i]=(src[i+a]+4*(src[i+b]+src[i+c])+6*src[i]+src[i+d])*.0625;
    }
  }
  blur(field,tmp,1,nx);
  blur(tmp,field,nx,ny);
  blur(field,tmp,stride,nz);
  let peak=0;
  for(let i=0;i<size;i++) if(tmp[i]>peak)peak=tmp[i];
  // Smooth volumetric edge fade prevents hard rectangular box cutoffs on the glow cloud.
  const data=new Uint8Array(size);
  const fadeW=10;
  const smooth=u=>{const c=Math.max(0,Math.min(1,u));return c*c*(3-2*c);};
  if(peak>0)for(let z=0,i=0;z<nz;z++){
    const fz=smooth((nz-1-z)/fadeW);
    for(let y=0;y<ny;y++){
      const fy=smooth(Math.min(y,ny-1-y)/fadeW)*fz;
      for(let x=0;x<nx;x++,i++){
        if(tmp[i]>0){
          const fx=smooth(Math.min(x,nx-1-x)/fadeW);
          data[i]=Math.round(255*Math.sqrt(tmp[i]/peak)*fx*fy);
        }
      }
    }
  }
  return {data,nx,ny,nz,halfY,height,peak};
}

/**
 * Interactive 3D overlays from Claude's uv_line_sim Monte Carlo ray-trace:
 *  - Traced target & spill ray paths in KinoCam mm coordinates (lines or a
 *    relative path-density volume), with contact at the moving flour surface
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
  const viewport = uniform(new T.Vector2(1000, 800)), tint = color('#997bff'), rayHalfBelt = uniform(20);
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
    uniform float halfBelt;
    // The trace ends on the mean plane. Clip/slide downward ray segments onto
    // the displayed flour relief over the belt, and clamp escaped rays at z = 0
    // so no ray stabs beneath the flour skirt into the conveyor rail.
    vec3 drape(vec3 a, vec3 b){
      vec3 d = b - a;
      if (abs(d.z) < 1e-5) return b;
      bool onBelt = abs(b.x) <= halfBelt + 0.25;
      bool hitsMean = abs(b.z) <= 1e-3;
      if (d.z < -1e-5 && !onBelt && b.z < 0.0 && a.z > 0.0) {
        return a + clamp((0.0 - a.z) / d.z, 0., 1.) * d;
      }
      if (bed.z <= 0. || !onBelt) return b;
      float hz = relief(b.xy).x;
      bool belowCrest = d.z < -1e-5 && b.z < hz + 0.06 && a.z > hz;
      if (!hitsMean && !belowCrest) return b;
      float t = hitsMean ? 1. : clamp((hz - a.z) / d.z, 0., 1.);
      for (int i = 0; i < 6; i++) {
        float h = relief(a.xy + t * d.xy).x + 0.08;
        t = (h - a.z) / d.z;
      }
      vec3 hit = a + clamp(t, 0., hitsMean ? 1.25 : 1.0) * d;
      hit.z = max(hit.z, relief(hit.xy).x + 0.08);
      return hit;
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
    varying float offset;
    varying float weight;
    varying float along;
    void main(){
      float d = offset * offset;
      float a;
      vec3 c;
      float core = exp(-16. * d);
      float halo = exp(-4.2 * d);
      a = intensity * weight * (.89 * core + .24 * halo);
      c = mix(tint, vec3(1.), .28 * core);
      gl_FragColor = vec4(c, a);
      #include <colorspace_fragment>
    }`;
  function rayMaterial(ink) {
    return effect(rayFragment, {...surface, tint: ink, viewport, halfBelt: rayHalfBelt, intensity: uniform(.7), halfWidth: uniform(5.1)}, rayVertex);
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
  // Composite back-to-front slices through one continuous 3D field. Choose
  // the most face-on axis on orbit. Normal depth testing then occludes the
  // volume at the belt and opaque hardware, including at grazing angles.
  const beams=new T.Group();
  beams.name='Beam_Density';
  root.add(beams);
  const volume=uniform(null), extent=uniform(new T.Vector3()), axis=uniform(0);
  const layers=uniform(1), direction=uniform(1), infrared=uniform(false);
  const beamMat=effect(`
    uniform highp sampler3D density;
    uniform bool infrared;
    varying vec3 coord;
    varying float thickness;
    void main() {
      float raw=texture(density,coord).r;
      if(raw<.028)discard;
      float core=smoothstep(.12,.81,raw);
      vec3 violet=mix(vec3(.32,.08,.84),vec3(.78,.44,1.),core);
      vec3 amber=mix(vec3(.84,.09,.19),vec3(1.,.55,.29),core);
      vec3 ink=mix(infrared?amber:violet,vec3(1.,.94,1.),smoothstep(.50,.96,raw)*.88);
      float alpha=1.-exp(-.30*thickness*raw*raw);
      gl_FragColor=vec4(ink*alpha,alpha);
    }`,{...surface,density:volume,extent,axis,layers,direction,infrared},`
    ${bedGLSL}
    attribute float layer;
    uniform float axis, layers, direction;
    uniform vec3 extent;
    varying vec3 coord;
    varying float thickness;
    void main(){
      float t=.5+direction*((layer+.5)/layers-.5);
      vec3 n;
      if(axis<.5){coord=vec3(t,uv);n=vec3(1.,0.,0.);}
      else if(axis<1.5){coord=vec3(uv.x,t,uv.y);n=vec3(0.,1.,0.);}
      else {coord=vec3(uv,t);n=vec3(0.,0.,1.);}
      vec3 p=(coord-vec3(.5,.5,0.))*extent;
      if(p.z<5.)p.z+=(1.-smoothstep(0.,5.,p.z))*relief(p.xy).x;
      vec4 mv=modelViewMatrix*vec4(p,1.);
      float cosView=abs(dot(normalize(normalMatrix*n),normalize(mv.xyz)));
      thickness=dot(n,extent)/(layers*max(.35,cosView));
      gl_Position=projectionMatrix*mv;
    }`);
  beamMat.premultipliedAlpha=true;
  // Composite the soft field at its own resolution. A stack of translucent
  // layers at full MSAA resolution is expensive on integrated graphics.
  // Only the density uses this pass. The glass, belt and map stay at full DPI.
  const buffer=new T.WebGLRenderTarget(1,1,{depthBuffer:true});
  const composite=effect(`
    varying vec2 vUV;
    uniform sampler2D lightMap;
    void main(){gl_FragColor=texture2D(lightMap,vUV);}
  `,{lightMap:uniform(buffer.texture)},`
    varying vec2 vUV;
    void main(){vUV=uv;gl_Position=vec4(position.xy,0.,1.);}
  `);
  composite.premultipliedAlpha=true;
  composite.depthTest=false;
  composite.side=T.FrontSide;
  const screen=new T.Mesh(new T.PlaneGeometry(2,2),composite);
  screen.name='Ray_Density_Composite';
  screen.renderOrder=7;
  screen.visible=screen.frustumCulled=false;
  root.add(screen);
  const pass=new T.Scene(), blockers=new T.Group();
  const depthOnly=new T.MeshBasicMaterial({colorWrite:false,side:T.DoubleSide});
  const product=new T.Mesh(new T.PlaneGeometry(1,1,44,72),new T.ShaderMaterial({
    uniforms:{...surface,beltWidth:uniform(40)},colorWrite:false,side:T.DoubleSide,
    vertexShader:`${bedGLSL}
      uniform float beltWidth;
      void main(){
        vec2 xy=position.xy*vec2(beltWidth,84.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(xy,relief(xy).x,1.);
      }`,
    fragmentShader:'void main(){gl_FragColor=vec4(0.);}'
  }));
  product.frustumCulled=false;
  product.matrixAutoUpdate=false;
  pass.add(product,blockers);
  let sourceHead=null,sourceVer=-1,proxy=null;
  const savedColor=new T.Color();
  function clearBlockers(){
    for(const c of blockers.children) if(c.isInstancedMesh) c.dispose();
    blockers.clear();
  }
  function prepareDensity(renderer,camera,head){
    screen.visible=false;
    const mesh=beams.children[0];
    beams.visible=Boolean(mesh && state.smooth && state.rays && state.powerScale>0);
    if(!root.visible || !beams.visible)return;
    // At rig scale use normal scene depth for all surrounding components.
    const span=camera.position.distanceTo(root.position)*2000*Math.tan(camera.fov*Math.PI/360);
    if(span>135)return;
    const ver=head?.userData?.blockerVersion||0;
    if(head!==sourceHead || ver!==sourceVer){
      clearBlockers();
      sourceHead=head;
      sourceVer=ver;
      head.updateWorldMatrix(true,true);
      head.traverseVisible(o=>{
        if(!o.isMesh || o.material?.transparent || !/LED_(Emitter|Housing)|UV_Ceramic/.test((o.parent?.name||'')+' '+o.name))return;
        let stop;
        if(o.isInstancedMesh){
          stop=new T.InstancedMesh(o.geometry,depthOnly,o.count);
          stop.instanceMatrix.copy(o.instanceMatrix);
          stop.instanceMatrix.needsUpdate=true;
        }else{
          stop=new T.Mesh(o.geometry,depthOnly);
        }
        stop.matrixAutoUpdate=false;
        stop.matrix.copy(o.matrixWorld);
        blockers.add(stop);
      });
    }
    if(!proxy || proxy.geometry!==mesh.geometry){
      proxy?.removeFromParent();
      proxy=new T.Mesh(mesh.geometry,beamMat);
      proxy.onBeforeRender=mesh.onBeforeRender;
      proxy.frustumCulled=proxy.matrixAutoUpdate=false;
      pass.add(proxy);
    }
    root.updateWorldMatrix(true,false);
    proxy.matrix.copy(root.matrixWorld);
    product.matrix.copy(root.matrixWorld);
    product.material.uniforms.beltWidth.value=state.width;
    const h=Math.round(Math.min(340,viewport.value.y,540/camera.aspect));
    buffer.setSize(Math.max(1,Math.round(h*camera.aspect)),Math.max(1,h));
    const previous=renderer.getRenderTarget(),alpha=renderer.getClearAlpha(),shadow=renderer.shadowMap.needsUpdate;
    renderer.getClearColor(savedColor);
    try {
      renderer.setRenderTarget(buffer);
      renderer.setClearColor(0,0);
      renderer.shadowMap.needsUpdate=false;
      renderer.render(pass,camera);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(savedColor,alpha);
      renderer.shadowMap.needsUpdate=shadow;
    }
    beams.visible=false;
    screen.visible=true;
  }
  function clearBeams(){
    proxy?.removeFromParent();
    proxy=null;
    screen.visible=false;
    for(const o of beams.children)o.geometry.dispose();
    beams.clear();
    volume.value?.dispose();
    volume.value=null;
  }
  function buildDensity(rays,hits,spill){
    // Use the unbiased population, including recorded spill and losses.
    // The small legacy JSON fallback has only hit/spill paths.
    const paths=state.missRays ? (rays?.uniform || hits.concat(spill)) : hits;
    if(!paths.length)return;
    const {data,nx,ny,nz,halfY,height,peak}=rayDensityVolume(paths,state.rayWeight);
    if(!(peak>0))return;
    const tex=new T.Data3DTexture(data,nx,ny,nz);
    tex.format=T.RedFormat;
    tex.minFilter=tex.magFilter=T.LinearFilter;
    tex.unpackAlignment=1;
    tex.needsUpdate=true;
    volume.value=tex;
    extent.value.set(60,halfY*2,height);
    infrared.value=state.band==='nir';
    const plane=new T.PlaneGeometry(1,1,32,14);
    const geo=new T.InstancedBufferGeometry();
    geo.setIndex(plane.index);
    for(const key of ['position','uv'])geo.setAttribute(key,plane.attributes[key]);
    geo.setAttribute('layer',new T.InstancedBufferAttribute(Float32Array.from({length:128},(_,i)=>i),1));
    const mesh=new T.Mesh(geo,beamMat);
    mesh.name='MC_Ray_Density';
    mesh.userData.paths=paths.length;
    mesh.frustumCulled=false;
    mesh.renderOrder=7;
    mesh.onBeforeRender=(_renderer,_scene,camera)=>{
      const m=camera.matrixWorld.elements;
      const a=Math.abs(m[8]),b=Math.abs(m[9]),c=Math.abs(m[10]);
      const k=a>=b && a>=c ? 0 : b>=c ? 1 : 2;
      axis.value=k;
      direction.value=m[8+k]>0?1:-1;
      // Along the LED arrays the density varies slowly. Increase resolution
      // for oblique and cross-belt views without changing integrated opacity.
      layers.value=geo.instanceCount=k===0 ? (a>.98 ? 16 : 32) : Math.min(48,k===1?ny:nz);
    };
    beams.add(mesh);
  }
  function styleRays() {
    const n=Math.max(1,root.userData.displayed);
    for(const [mat,dim] of [[hitMat,1],[missMat,.64],[lostMat,.4]]){
      mat.uniforms.halfWidth.value=5.1;
      mat.uniforms.intensity.value=Math.max(.31,Math.min(1,17/Math.sqrt(n)))*dim;
    }
  }
  // Uniform is a balanced *display* sample across both rows at the installed package pitch.
  // Never synthesize intersections or reweight the radiometry.
  function sample(paths, n) {
    if (!state.uniform) return paths.slice(0, n);
    const {leds_per_row: count, led_pitch_mm: pitch} = presetData.thermal_model;
    const bins = Array.from({length: 2 * count}, () => []);
    for (const p of paths) {
      const x = Math.min(count-1, Math.max(0, Math.floor(p[0]/pitch + count/2)));
      bins[2 * x + (p[1] > 0 ? 1 : 0)].push(p);
    }
    const result = [];
    for (let i = 0; i < paths.length && result.length < n; i++) {
      let any = false;
      for (let j = 0; j < bins.length && result.length < n; j++) {
        const p = bins[(j * 11 + 5) % bins.length][i];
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
  function rebuild(updatePaths = true) {
    if (!presetData) return;
    const rays = raySource();
    const fits = p => Math.abs(p[p.length - 3]) <= state.width / 2;
    const hits=(rays?.hit || []).filter(fits);
    const spill=(rays?.miss || []).filter(fits);
    rayField=computeRayField(hits,spill);
    uploadField();
    // Changing the drive scales the heatmap but not the relative density.
    if(!updatePaths)return;
    for(const lines of [hitLines,missLines,lostLines])if(lines){lines.removeFromParent();lines.geometry.dispose();}
    hitLines=missLines=lostLines=null;
    clearBeams();
    root.userData.displayed=0;
    if(state.smooth) {
      drawnRays=null;
      buildDensity(rays,hits,spill);
      return;
    }
    let hitSel, missSel, lostSel=[];
    if (rays?.uniform) {
      // Unbiased sample in emission order: N rays are the first N emitted,
      // whatever they do (line, outside it, lost), so the picture follows the
      // source's real angular emission and the real share of each fate.
      const inLine = p => p.fate === 0 && fits(p);
      const pop = state.missRays ? rays.uniform : rays.uniform.filter(inLine);
      const drawn = sample(pop,state.count);
      hitSel = drawn.filter(inLine);
      missSel = drawn.filter(p => p.fate === 1 || (p.fate === 0 && !fits(p)));
      lostSel = drawn.filter(p => p.fate === 2);
    } else {
      const outside=state.missRays?spill:[];
      const nSpill=Math.min(outside.length,Math.max(Math.round(state.count*.22),state.count-hits.length));
      hitSel=sample(hits,state.count-nSpill); missSel=sample(outside,nSpill);
    }
    hitLines = buildLineSegments(hitSel, hitMat, 'MC_Rays_Hit');
    missLines = buildLineSegments(missSel, missMat, 'MC_Rays_Spill');
    lostLines = buildLineSegments(lostSel, lostMat, 'MC_Rays_Lost');
    drawnRays = {hit: hitSel, miss: missSel, lost: lostSel, preset: presetData.id, band: state.band, rayWeight: state.rayWeight, showMiss: state.missRays};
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
      void main(){ vec3 p = position; p.z += relief(p.xy).x + .24;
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
    edge(-hx, -hy, hx, -hy, 160); edge(hx, -hy, hx, hy, 12); edge(hx, hy, -hx, hy, 160); edge(-hx, hy, -hx, -hy, 12);
    targetBoxGeo.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
    targetBoxGeo.computeBoundingSphere();
    heat.halfWidth.value = hx;
    rayHalfBelt.value = hx;
  }
  updateTargetFrame(40);

  // Radiometry always uses the full trace and every recorded path, independent
  // of the ray drawing controls. Estimate incidence losses against distance
  // from the centre of the line, pooling the two symmetric boards. Do this
  // separately for the dense hit sample and the unbiased spill sample.
  let rayField=null, emapInfo=null, drawnRays=null;
  function computeRayField(hits,spill) {
    if(!emapInfo)return null;
    const {e,nx,ny,values}=emapInfo;
    const dx=(e.x1-e.x0)/nx,dy=(e.y1-e.y0)/ny;
    const rowPower=new Float64Array(nx), gain=new Float64Array(nx).fill(1);
    const v=new Float32Array(values.length);
    const distance=i=>Math.abs(e.x0+(i+.5)*dx);
    const onBelt=j=>Math.abs(e.y0+(j+.5)*dy)<=state.width/2;
    const scale=e.vmax_W_cm2*state.powerScale;
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
      if(onBelt(j))rowPower[i]+=values[i*ny+j]*scale*dx*dy/100;
    }
    function transmission(paths,strip,fallback) {
      if(!state.rayWeight)return 1;
      const n=Math.ceil(nx/2), flux=new Float64Array(n), count=new Float64Array(n);
      let total=0;
      for(const path of paths){
        const t=state.rayWeight(path);
        total+=t;
        const k=Math.floor(Math.abs(path[path.length-2])/dx);
        if(k<n){flux[k]+=t; count[k]++;}
      }
      const mean=paths.length ? total/paths.length : fallback;
      let raw=0, attenuated=0;
      for(let i=0;i<nx;i++){
        const d=distance(i);
        if((d<=2)!==strip)continue;
        // A wider kernel where the spill sample thins out. A small prior
        // prevents isolated grazing rays from drawing bright fringes.
        const sigma=strip ? .28 : Math.min(1.8,.45+.08*d);
        let w=12, sum=w*mean;
        for(let k=0;k<n;k++){
          if(!count[k])continue;
          const q=((k+.5)*dx-d)/sigma;
          if(Math.abs(q)>3)continue;
          const g=Math.exp(-.5*q*q);
          w+=count[k]*g;
          sum+=flux[k]*g;
        }
        gain[i]=sum/w;
        raw+=rowPower[i];
        attenuated+=rowPower[i]*gain[i];
      }
      // Preserve the independently integrated transmission of each region.
      // Interpolate toward 0 or 1 to keep all local factors within [0,1].
      const avg=raw>0 ? attenuated/raw : mean;
      for(let i=0;i<nx;i++)if((distance(i)<=2)===strip){
        if(avg>mean)gain[i]*=mean/avg;
        else if(avg<mean)gain[i]+=(1-gain[i])*(mean-avg)/(1-avg);
      }
      return mean;
    }
    const meanT=transmission(hits,true,1);
    transmission(spill,false,meanT);
    let peak=0;
    for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
      const k=i*ny+j;
      v[k]=values[k]*scale*gain[i];
      if(onBelt(j))peak=Math.max(peak,v[k]);
    }
    // Read power from the raw full-resolution integration before the 8-bit
    // display conversion and smoothing. The two maps use the same texture.
    const metrics=presetData['metrics_'+state.band+'_'+state.width+'mm'];
    const p0=metrics ? metrics.P_target_W*state.powerScale :
      rowPower.reduce((p,w,i)=>p+(distance(i)<=2?w:0),0);
    const field=smoothField(v,nx,ny,1.35,false);
    for(let k=0;k<field.length;k++)field[k]=peak>0?Math.min(1,field[k]/peak):0;
    return {nx,ny,values:field,peak_W_cm2:peak,P_target_W:p0*meanT,
      P_target_unfiltered_W:p0,meanT,preset:presetData.id,emap:e,band:state.band,
      x0:e.x0,x1:e.x1,y0:e.y0,y1:e.y1};
  }
  function uploadField() {
    if (!irrField || !irrTex) return;
    const {nx, ny, values} = irrField;
    const v = rayField?.values ?? values;
    const data = irrTex.image.data;
    for (let ix = 0; ix < nx; ix++) for (let col = 0; col < ny; col++)
      data[ix * ny + col] = Math.round(255 * v[ix * ny + ny - 1 - col]);
    irrTex.needsUpdate = true;
    heat.bicubic.value = 1;
  }

  // 3. Camera Keep-Out Wedge: bottom edge drapes smoothly onto the moving flour relief
  const koGroup = new T.Group();
  koGroup.name = 'Camera_KeepOut_Wedge';
  koGroup.visible = false;
  const koZ0 = .15, koZ1 = 70;
  const koY0 = .60 + .0035 * koZ0, koY1 = Math.max(.60 + .0035 * koZ1, .2875 + .0085625 * koZ1);
  const koX = 26.0, koSegs = 48;
  const koPos = [], koEdgePos = [];
  for (const s of [1, -1]) {
    for (let i = 0; i < koSegs; i++) {
      const xa = -koX + (2 * koX * i) / koSegs;
      const xb = -koX + (2 * koX * (i + 1)) / koSegs;
      if (s > 0) {
        koPos.push(xa, s * koY0, koZ0, xb, s * koY0, koZ0, xb, s * koY1, koZ1,
                   xa, s * koY0, koZ0, xb, s * koY1, koZ1, xa, s * koY1, koZ1);
      } else {
        koPos.push(xa, s * koY0, koZ0, xb, s * koY1, koZ1, xb, s * koY0, koZ0,
                   xa, s * koY0, koZ0, xa, s * koY1, koZ1, xb, s * koY1, koZ1);
      }
      koEdgePos.push(xa, s * koY0, koZ0, xb, s * koY0, koZ0,
                     xa, s * koY1, koZ1, xb, s * koY1, koZ1);
    }
    koEdgePos.push(-koX, s * koY0, koZ0, -koX, s * koY1, koZ1,
                    koX, s * koY0, koZ0,  koX, s * koY1, koZ1);
  }
  const koGeo = new T.BufferGeometry();
  koGeo.setAttribute('position', new T.Float32BufferAttribute(koPos, 3));
  koGeo.computeVertexNormals();
  const koEdgeGeo = new T.BufferGeometry();
  koEdgeGeo.setAttribute('position', new T.Float32BufferAttribute(koEdgePos, 3));
  const koVertex = /* glsl */`
    ${bedGLSL}
    void main(){
      vec3 p = position;
      if (p.z < 1.0) p.z = max(p.z, relief(p.xy).x + 0.14);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    }`;
  const koMat = new T.ShaderMaterial({
    uniforms: {...surface}, vertexShader: koVertex,
    fragmentShader: `void main(){ gl_FragColor = vec4(0.22, 0.74, 0.97, 0.15); }`,
    transparent: true, side: T.DoubleSide, depthWrite: false, toneMapped: false,
  });
  const koEdgeMat = new T.ShaderMaterial({
    uniforms: {...surface}, vertexShader: koVertex,
    fragmentShader: `void main(){ gl_FragColor = vec4(0.22, 0.74, 0.97, 0.56); }`,
    transparent: true, depthWrite: false, toneMapped: false,
  });
  const koMesh = new T.Mesh(koGeo, koMat);
  koMesh.renderOrder = 6;
  const koEdges = new T.LineSegments(koEdgeGeo, koEdgeMat);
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
    uniform: true, band: 'uv', smooth: true, raySet: null};
  const style = {showRays: 'rays', showMissRays: 'missRays', showIrradiance: 'irradiance',
    showKeepout: 'keepout', uniformRays: 'uniform', rayCount: 'count', band: 'band', beltWidthMm: 'width',
    smooth: 'smooth', raySet: 'raySet', rayWeight: 'rayWeight', powerScale: 'powerScale'};
  return {
    root,prepareDensity,
    setPreset(p) { this.setOptions({preset: p}); },
    setViewport(w, h) { viewport.value.set(w, h); },
    isSmooth: () => state.smooth && state.rays,
    /** Complete trace, with a display-only low-pass filter. */
    getField: () => rayField,
    /** Exact individual ray paths currently drawn in 3D when smooth density is off. */
    getDrawnRays: () => drawnRays,
    getViewport: () => viewport.value,
    setStation(yMm) { surface.station.value = yMm; root.position.y = yMm * MM; },
    setOptions(opts = {}) {
      let reload = opts.preset && opts.preset !== presetData, redraw = false, powerChanged = false;
      for (const [name, key] of Object.entries(style)) {
        if (opts[name] === undefined || opts[name] === state[key]) continue;
        state[key] = opts[name];
        if (key === 'band') reload = true;
        if (key === 'width') updateTargetFrame(state.width);
        if (key === 'powerScale') powerChanged = true;
        if (key === 'missRays' || key === 'count' || key === 'uniform' || key === 'width' || key === 'raySet' ||
            key === 'rayWeight' || key === 'smooth') redraw = true;
      }
      if (reload) setPreset(opts.preset || presetData);
      if (redraw || reload || powerChanged) rebuild(Boolean(redraw || reload));
      const light = state.rays && state.powerScale>0;
      beams.visible=light && state.smooth;
      if (hitLines) hitLines.visible = light;
      if (missLines) missLines.visible = light && state.missRays;
      if (lostLines) lostLines.visible = light && state.missRays;
      irrGroup.visible = state.irradiance && state.powerScale>0;
      koGroup.visible = state.keepout;
      return state.rays ? root.userData.displayed || 0 : 0;
    },
    setColor(hex) {
      tint.value.set(state.band === 'nir' ? '#ff634a' : hex || '#9166ff');
    },
    dispose() {
      clearBeams(); beamMat.dispose();
      clearBlockers(); depthOnly.dispose();
      product.geometry.dispose(); product.material.dispose();
      buffer.dispose(); screen.geometry.dispose(); composite.dispose();
      if (hitLines) hitLines.geometry.dispose();
      if (missLines) missLines.geometry.dispose();
      if (lostLines) lostLines.geometry.dispose();
      if (irrMesh) irrMesh.geometry.dispose();
      if (irrTex) irrTex.dispose();
      hitMat.dispose(); missMat.dispose(); lostMat.dispose(); heatMat.dispose(); lut.dispose();
      targetBoxGeo.dispose(); frameMat.dispose();
      koGeo.dispose(); koMat.dispose(); koEdgeGeo.dispose(); koEdgeMat.dispose();
    },
  };
}

// A closed moving product bed with PBR real-time shadows + GTAO-compatible geometry.
// Built in true physical mm (40 mm base width scaled by width/40) so GTAO depth/normal
// passes see the exact belt footprint while the PBR pass displaces the moving flour relief.
export function createBeltDetail(center,length,thickness=16){
  const BASE_W = 40;
  const bed=uniform(new T.Vector3(0,length,5));
  const sharedUniforms={bed, station:uniform(center), sizeMM:uniform(new T.Vector2(BASE_W,length)),
    travel:uniform(0), thickness:uniform(thickness),
    // Printed test card instead of the flour (targets.js), tile in mm.
    targetMap:uniform(null), targetOn:uniform(0), targetSize:uniform(new T.Vector2(50,100))};
  const group=new T.Group();
  group.position.set(0,center*MM,0);
  group.scale.setScalar(MM);
  group.name='Moving_flour';

  function makeFlourMaterial(side) {
    const mat = new T.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.93,
      metalness: 0.0,
      envMapIntensity: 0.32,
      side: T.DoubleSide,
    });
    const uSide = uniform(side);
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, sharedUniforms, { side: uSide });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          ${bedGLSL}
          uniform vec2 sizeMM;
          uniform float thickness;
          uniform float side;
          varying vec3 vFlourPos;
          varying vec3 vFlourNorm;`)
        .replace('#include <beginnormal_vertex>', `
          vec2 flourXY = vec2(position.x * (sizeMM.x / 40.0), position.y);
          vec3 flourH = relief(flourXY);
          vec3 objectNormal = side > 0.5 ? normal : normalize(vec3(-flourH.y * (sizeMM.x / 40.0), -flourH.z, 1.0));
          vFlourNorm = side > 0.5 ? normal : normalize(vec3(-flourH.yz, 1.0));`)
        .replace('#include <begin_vertex>', `
          float flourZ = position.z < -0.5 ? -thickness : flourH.x;
          vec3 transformed = vec3(position.x, position.y, flourZ);
          vFlourPos = vec3(flourXY, flourZ);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vFlourPos;
          varying vec3 vFlourNorm;
          uniform vec2 sizeMM;
          uniform float travel;
          uniform float side;
          uniform sampler2D targetMap;
          uniform float targetOn;
          uniform vec2 targetSize;
          float fHash(vec2 p){
            vec3 p3=fract(p.xyx*vec3(.1031,.11369,.13787));
            p3+=dot(p3,p3.yzx+19.19);
            return fract((p3.x+p3.y)*p3.z);
          }
          float fPowder(vec2 s){
            vec2 i=floor(s),f=fract(s);
            f=f*f*(3.-2.*f);
            return mix(mix(fHash(i),fHash(i+vec2(1,0)),f.x),
                       mix(fHash(i+vec2(0,1)),fHash(i+1.),f.x),f.y)-.5;
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          vec2 fp = vFlourPos.xy - vec2(0., travel);
          if(side > .5) fp = abs(vFlourNorm.x) > .5 ? vec2(vFlourPos.z, fp.y) : vec2(fp.x, vFlourPos.z);
          float faa = max(length(dFdx(fp)), length(dFdy(fp)));
          float ffleck = fPowder(fp * 8.5) * (1. - smoothstep(.05, .24, faa));
          float fcrumb = fPowder(fp * 2.8) * (1. - smoothstep(.20, .65, faa));
          float fdust  = fPowder(fp * .72) * (1. - smoothstep(.65, 1.9, faa));
          float fedge = sizeMM.x * .5 - abs(vFlourPos.x);
          float ftrough = 1. - .22 * exp(-abs(fedge) * .85);
          float frib = abs(mod(fp.y + abs(fedge - 1.6) * .8 + 10., 20.) - 10.);
          float fstripe = (1. - smoothstep(.14, .46 + faa, frib)) * (1. - smoothstep(1., 3., fedge)) * (1. - side);
          float fgrain = 1.0 + .16 * ffleck + .13 * fcrumb + .08 * fdust;
          fgrain *= ftrough * (1. - .34 * fstripe * (1. - smoothstep(.6, 2., faa)));
          fgrain *= mix(1., .56 + .28 * smoothstep(-16., 3., vFlourPos.z), side);
          vec3 flourAlbedo = vec3(.78, .66, .48) * fgrain;
          if(targetOn > .5){
            vec2 fq = vFlourPos.xy - vec2(0., travel);
            if(side < .5){
              // Seen from above, the print reads the right way round. The texture repeats by itself: a fract() here would
              // draw a dotted line across the card where the pattern starts again.
              vec2 tuv = vec2(.5 - vFlourPos.x / targetSize.x, -fq.y / targetSize.y);
              vec3 print = texture2D(targetMap, tuv).rgb;    // plain texture, see setBeltTarget()
              flourAlbedo = mix(pow((print + .055) / 1.055, vec3(2.4)), print / 12.92, step(print, vec3(.04045))) * 0.92;
            } else {
              flourAlbedo = vec3(.76, .74, .70) * mix(1., .56 + .28 * smoothstep(-16., 3., vFlourPos.z), side);
            }
          }
          diffuseColor.rgb = flourAlbedo;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (targetOn < .5) {
            normal = normalize(normal + vec3(ffleck * .26 + fcrumb * .14, fdust * .08 - fcrumb * .16, 0.));
          }`);
    };
    mat.customProgramCacheKey = () => 'kinocam-pbr-flour-' + side;
    return mat;
  }

  function buildSkirtGeo(stepsX, stepsY) {
    const pts=[], idx=[];
    for(const s of [-1,1]) for(const across of [false,true]){
      const steps = across ? stepsX : stepsY;
      for(let i=0;i<=steps;i++){
        const u=(i/steps-.5)*s;
        const x=(across?-u:s*.5)*BASE_W, y=(across?s*.5:u)*length;
        const j=pts.length/3;
        pts.push(x,y,0,x,y,-thickness);
        if(i)idx.push(j-2,j-1,j,j,j-1,j+1);
      }
    }
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(pts,3));
    g.setIndex(idx);g.computeVertexNormals();
    return g;
  }

  const topMat = makeFlourMaterial(0);
  const sideMat = makeFlourMaterial(1);
  const topMesh = new T.Mesh(new T.PlaneGeometry(BASE_W, length, 48, 560), topMat);
  topMesh.name = 'Flour_Top';
  topMesh.frustumCulled = false;
  topMesh.receiveShadow = true;
  topMesh.castShadow = false;
  const skirtMesh = new T.Mesh(buildSkirtGeo(48, 560), sideMat);
  skirtMesh.name = 'Flour_Skirt';
  skirtMesh.frustumCulled = false;
  skirtMesh.receiveShadow = true;
  skirtMesh.castShadow = false;
  group.add(topMesh, skirtMesh);

  let isHighRes = false;
  return {mesh:group,bed,center,length,
    /** Belt coordinate (mm) of the point at world Y = y (mm) for a belt travel. */
    beltCoord:(y,travel)=>y-center-travel%14000,
    setHighRes(on){
      const hi = Boolean(on);
      if (hi === isHighRes) return;
      isHighRes = hi;
      const nx = hi ? 96 : 48, ny = hi ? 840 : 560;
      const oldTop = topMesh.geometry, oldSkirt = skirtMesh.geometry;
      topMesh.geometry = new T.PlaneGeometry(BASE_W, length, nx, ny);
      skirtMesh.geometry = buildSkirtGeo(nx, ny);
      oldTop.dispose(); oldSkirt.dispose();
    },
    setTarget(texture,sizeMM=[50,100]){
      sharedUniforms.targetMap.value=texture||null;
      sharedUniforms.targetOn.value=texture?1:0;
      sharedUniforms.targetSize.value.set(sizeMM[0],sizeMM[1]);
    },
    update(width,travel,sigma){
      sharedUniforms.sizeMM.value.set(width,length);
      sharedUniforms.travel.value=travel%14000;
      topMesh.scale.x = skirtMesh.scale.x = width / BASE_W;
      bed.value.set(travel%length,length,sigma);
    }};
}


export function createStudioEnvironment(renderer, highRes = false) {
  const room = new T.Scene();
  room.background = new T.Color(.12, .145, .185);
  const panel = new T.PlaneGeometry();
  function box(pos, w, h, col, intensity) {
    const material = new T.MeshBasicMaterial({color: new T.Color(col).multiplyScalar(intensity)});
    const m = new T.Mesh(panel, material);
    m.position.fromArray(pos);
    m.lookAt(0, 0, 0);
    m.scale.set(w, h, 1);
    room.add(m);
  }
  const boost = highRes ? 1.12 : 1.0;
  // Overhead warm studio softbox (key)
  box([2.2, -1.8, 3.2], 4.0, 3.4, 0xfff5e8, 5.4 * boost);
  // Wide cool architectural rim strip (separates matte-black housings from dark slate background)
  box([-2.2, 1.4, 1.8], 5.6, .95, 0xc0ddff, 7.6 * boost);
  // Right-side specular strip (highlights beveled CNC edges & anodized chamfers)
  box([2.6, 2.2, 1.2], 2.2, 4.4, 0xe8f2ff, 3.2 * boost);
  // Front-left architectural fill strip (brightens KinoCam decals & objective knurling cleanly)
  box([2.4, -0.2, 0.75], 1.4, 3.2, 0xf2f7ff, 2.4 * boost);
  // Rear-left accent rim
  box([-1.2, -3.0, 0.6], .75, 3.8, 0xc2dfff, 4.6 * boost);
  // Overhead fill diffuser
  box([0, 0.2, 4.2], 4.5, 4.5, 0xdce8fa, 1.35 * boost);
  // Warm bench indirect bounce card (true studio GI underfill)
  box([0, 0, -2.8], 8.5, 8.5, 0x3b485c, (highRes ? 0.95 : 0.68));
  const pmrem = new T.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, highRes ? .020 : .028, .1, 12, {size: highRes ? 512 : 256});
  pmrem.dispose();
  panel.dispose();
  for (const m of room.children) m.material.dispose();
  return env;
}

/** Dynamic analytic contact shadows matching active rig hardware (gantry, Phase 2 T-Link, remote water cooler). */
export function studioFloor(dim, stationSpacing) {
  const mid = stationSpacing / 2;
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  let texture = null;
  const shadowUniform = uniform(null);

  let curState = { frameOn: true, phase2: false, waterOn: false, twoBoxes: true, highRes: false };

  function redraw(next = {}) {
    const prev = curState;
    curState = { ...curState, ...next };
    const wantSize = curState.highRes ? 2048 : 1024;
    const resized = !texture || c.width !== wantSize;
    if (!resized && curState.frameOn === prev.frameOn && curState.phase2 === prev.phase2 &&
        curState.waterOn === prev.waterOn && curState.twoBoxes === prev.twoBoxes && curState.highRes === prev.highRes && c._drawn) {
      return;
    }
    if (resized) c.width = c.height = wantSize;
    c._drawn = true;
    const scale = wantSize / 512;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, 512, 512);
    const extent = dim.conveyor.end_allowance_mm;
    function contact(x, y, rx, ry, opacity) {
      ctx.save();
      ctx.translate(256 + x * .32, 256 + (mid - y) * .32);
      ctx.scale(rx * .32, ry * .32);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, 'rgba(0,0,0,' + opacity + ')');
      g.addColorStop(.55, 'rgba(0,0,0,' + opacity * .56 + ')');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
    const pc = dim.pc_indus, t = dim.t_light;
    const pcY = stationSpacing + extent + pc.clearance_from_outlet_mm + pc.width_y_mm / 2;
    const driverY = -extent - t.clearance_from_inlet_mm - Math.max(t.width_y_mm, dim.t_link.width_y_mm) / 2;
    const xStep = t.pitch_x_mm;
    // Conveyor body & feet
    contact(-16, mid, 108, mid + extent + 95, .60);
    for (const s of [-1, 1]) contact(0, mid + s * (mid + extent - 56), 103, 37, .88);
    // Industrial PC & monitor pole foot
    contact(pc.center_x_mm, pcY, pc.depth_x_mm * .92, pc.width_y_mm * .88, .87);
    // Both leads on a head share one B01 driver enclosure.
    // The new UV head has two T-Lights, one per bar.
    if (curState.twoBoxes) for (const i of [0, 1]) contact(t.center_x_mm + i * xStep, driverY, 66, 82, .90);
    for (const i of curState.twoBoxes ? [2.5] : [.5, 2.5]) {
      const x = t.center_x_mm + i * xStep;
      contact(x, driverY, 139, 91, .90);
      contact(x + 54, driverY + 101, 19, 10, .80);
    }
    // Suggested mounting frame feet (ONLY drawn when frame is visible!)
    if (curState.frameOn) {
      for (const s of [-1, 1]) {
        contact(-dim.gantry.backset_mm, mid + s * (mid + dim.gantry.post_outset_mm), 78, 52, .87);
      }
    }
    // Phase 2 T-Link sync hub (ONLY drawn when Phase 2 is active!)
    if (curState.phase2) {
      const xLink = t.center_x_mm - xStep;
      contact(xLink, driverY, dim.t_link.depth_x_mm * .96, dim.t_link.width_y_mm * .88, .90);
    }
    // Remote liquid cooler behind gantry (ONLY drawn when Water cooling is active!)
    if (curState.waterOn) {
      contact(-dim.gantry.backset_mm - 200, mid, 92, 118, .84);
    }
    // WebGL2 allocates CanvasTexture storage immutably via texStorage2D; replace
    // the texture whenever the backing canvas dimensions change (High Res toggle).
    if (resized) {
      const old = texture;
      texture = new T.CanvasTexture(c);
      texture.minFilter = T.LinearMipmapLinearFilter;
      texture.magFilter = T.LinearFilter;
      texture.generateMipmaps = true;
      shadowUniform.value = texture;
      if (old) old.dispose();
    } else {
      texture.needsUpdate = true;
    }
  }
  redraw();

  const material = new T.ShaderMaterial({
    uniforms: { shadow: shadowUniform }, vertexShader: vertex, toneMapped: false,
    fragmentShader: /* glsl */`
      varying vec2 vUV;
      uniform sampler2D shadow;
      void main() {
        vec2 st = (vUV - .5) * 3.6;
        float halo = exp(-dot(st, st) * 2.5);
        float occlusion = texture2D(shadow, st + .5).a;
        vec3 col = mix(vec3(.007, .010, .017), vec3(.072, .092, .124), halo);
        gl_FragColor = vec4(col * (1. - .92 * occlusion), 1.);
        #include <colorspace_fragment>
      }`
  });
  const floor = new T.Mesh(new T.PlaneGeometry(5.76, 5.76), material);
  floor.name = 'Studio_floor';
  floor.position.set(0, mid * MM, dim.conveyor.floor_z_mm * MM - .0001);
  floor.userData.updateState = redraw;
  return floor;
}

