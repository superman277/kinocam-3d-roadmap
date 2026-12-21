/**
 * Three.js view of the rod-lens UV head: both bars (A at +Y, B mirrored), the belt with the traced
 * irradiance, rays, the camera keep-out and the solved 0.5 mm voxel temperature surface.
 * three.x = X along the line, three.y = Z height above the belt, three.z = Y across the belt (mm).
 */
import {getBar,disposeBar} from './bar.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {LEDS, OPTICS, SLOT_HALF, WALL_IN, WALL_OUT, BOARD_T, lensLayout} from './lens_config.js';
import {turbo, inferno} from './colormaps.js';
import {densityMesh} from './density.js';
import {voxelSurface} from './voxel_surface.js';

/** Bar frame (x, u, w) to three for bar A; mirror z for bar B; mirror x for the other half of a half model. */
export function barMatrix(d, bar = 'A', mirrorX = false) {
  const t = d.tilt * Math.PI / 180, st = Math.sin(t), ct = Math.cos(t);
  const m = new THREE.Matrix4().set(
    1, 0, 0, 0,
    0, -st, -ct, d.L * ct,
    0, ct, -st, d.yAim + d.L * st,
    0, 0, 0, 1);
  if (bar === 'B') m.premultiply(new THREE.Matrix4().makeScale(1, 1, -1));
  if (mirrorX) m.multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
  return m;
}

const MATS = {
  board: new THREE.MeshStandardMaterial({color: 0xe8e8e4, roughness: 0.55, metalness: 0.05}),
  led: new THREE.MeshStandardMaterial({color: 0xf6f6f2, roughness: 0.4}),
  emitter: new THREE.MeshStandardMaterial({color: 0xb69bff, emissive: 0x7b4dff, emissiveIntensity: 1.2}),
  holder: new THREE.MeshStandardMaterial({color: 0x2a2b30, roughness: 0.55, metalness: 0.5}),
  sink: new THREE.MeshStandardMaterial({color: 0x1f2024, roughness: 0.6, metalness: 0.5}),
  plate: new THREE.MeshStandardMaterial({color: 0x34363d, roughness: 0.5, metalness: 0.55, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide}),
  mirror: new THREE.MeshStandardMaterial({color: 0xdfe6ee, roughness: 0.08, metalness: 1.0}),
  filter: new THREE.MeshPhysicalMaterial({color: 0x3a1460, roughness: 0.15, transmission: 0.2, transparent: true, opacity: 0.72}),
  rod: new THREE.MeshPhysicalMaterial({color: 0xdff2ff, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.38, ior: 1.47}),
  belt: new THREE.MeshStandardMaterial({color: 0xcfc6b0, roughness: 0.95}),
};

export function createScene(host) {
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: false, preserveDrawingBuffer: true});
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x242a34);
  renderer.localClippingEnabled = true;
  renderer.domElement.className = 'three-host';
  host.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  let dirty=true;
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 4000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.dampingFactor = 0.12;
  scene.add(new THREE.HemisphereLight(0xdfe7ff, 0x8193ac, 2.45));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(80, 120, 120); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9ab4ff, 0.8); rim.position.set(-120, 60, -90); scene.add(rim);

  const cad = new THREE.Group(), rays = new THREE.Group(), heat = new THREE.Group(), ko = new THREE.Group();
  scene.add(cad, rays, heat, ko);

  // belt with irradiance texture (±32 × ±12 mm), on a wider belt
  const beltBg = new THREE.Mesh(new THREE.PlaneGeometry(200, 120), MATS.belt);
  beltBg.rotation.x = -Math.PI / 2; beltBg.position.y = -0.05; scene.add(beltBg);
  const irrCanvas = document.createElement('canvas'); irrCanvas.width = 128; irrCanvas.height = 96;
  const irrTex = new THREE.CanvasTexture(irrCanvas); irrTex.colorSpace = THREE.SRGBColorSpace;
  const irrMat = new THREE.MeshBasicMaterial({map: irrTex, transparent: true, opacity: 0.95, side: THREE.DoubleSide});
  const irr = new THREE.Mesh(new THREE.PlaneGeometry(64, 24), irrMat);
  irr.rotation.x = -Math.PI / 2; irr.position.y = 0.02; scene.add(irr);
  const grid = new THREE.GridHelper(200, 20, 0x4a4a52, 0x33333a); grid.position.y = 0.01; grid.material.transparent = true; grid.material.opacity = 0.35; scene.add(grid);

  let design = null, mode = 'optics', heatState = null, clip = {on: false, i: Infinity};
  const view = {closeup: {pos:[213,51,13],tgt:[0,36,0]},overview:{pos:[185,126,150],tgt:[0,33,0]},service:{pos:[184,-156,212],tgt:[0,29,25]}};
  let lastPreset='closeup',manual=false;
  function preset(name) {
    dirty=true;
    lastPreset=name;manual=false;
    section(name==='closeup'); const p = view[name]||view.closeup; camera.position.set(...p.pos); controls.target.set(...p.tgt); fitHead(); controls.update();
  }
  let slicing=true,showSink=true,showMap=true,overlay=null;
  function setSink(on){
    dirty=true;
    showSink=on;
    cad.traverse(o=>{if(o.userData.rear)o.visible=on&&(!o.userData.cap||slicing)});
  }
  function setMap(on){
    dirty=true;
    showMap=on;irr.visible=mode==='optics'&&!exploded&&on;
  }
  function section(flag){
    slicing=flag;
    cad.traverse(o=>{if(o.isMesh){if(o.userData.cap){o.visible=flag;return}o.visible=!(flag&&o.name.startsWith('shoe')&&!o.name.includes('-'));
      o.material.clippingPlanes=flag?[new THREE.Plane(new THREE.Vector3(-1,0,0),design.nLed%2?0:25/design.nLed)]:[];o.material.needsUpdate=true}});setSink(showSink);
  }
  preset('closeup');

  function clear(g) {
    for (const c of [...g.children]) { g.remove(c); c.traverse?.(o => { if (o.geometry) o.geometry.dispose(); }); }
  }
  let assemble, exploded=false;
  getBar().then(fn=>{assemble=fn;if(design)buildCad(design)}).catch(e=>{host.insertAdjacentText('beforeend',e.message);console.error(e)});
  function buildCad(d) {
    dirty=true;
    irr.visible=false;for(let child of [...cad.children])disposeBar(child);
    clear(ko);
    beltBg.position.y=d.hFlour-.06;grid.position.y=d.hFlour-.01;irr.position.y=d.hFlour+.03;
    if(!assemble)return;
    for(const k of (exploded?['A']:['A','B'])){
      const part=assemble(d,exploded?1:0);
      // Fill the material faces where the section cuts through a package.
      const cut=d.nLed%2?0:25/d.nLed;
      const cap=(pts,col)=>{
        const sh=new THREE.Shape(pts.map(([u,z])=>new THREE.Vector2(u,z)));
        const geo=new THREE.ShapeGeometry(sh);
        geo.applyMatrix4(new THREE.Matrix4().set(0,0,1,cut+.003,1,0,0,0,0,1,0,0,0,0,0,1));
        const ob=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:col,side:THREE.DoubleSide}));
        ob.userData.ownGeometry=true;ob.userData.cap=true;ob.userData.rear=pts.every(([,z])=>z>7);part.add(ob);
      };
      const box=(u0,u1,z0,z1,col)=>cap([[u0,z0],[u1,z0],[u1,z1],[u0,z1]],col);
      const s=d.hs;
      box(-12,12,2.93,6.93,0x697b90);box(-7,7,1.23,2.83,0x509987);
      box(-s.uIn,s.uOut,7.03,12.03,0x596a80);
      if(d.sink!=='eff')for(let j=0;j<s.n;j++){
        const u=-s.uIn+j*s.finPitch;box(u,u+s.finT,12.03,12.03+s.finH,0x637790)
      }
      box(-1.75,1.75,.18,1.23,0xe5e5e0);box(-1.45,1.45,0,.18,d.led==='nir'?0xff8664:0xedc1ff);
      if(d.led!=='nir')box(-6,6,-2.6,-.6,0x8855c4);
      for(let sg of [-1,1]){
        box(sg*7.15,sg*10.5,.93,2.93,0x374756);box(sg*3.5,sg*10.5,-.4,.93,0x42546a);
        box(sg*6.25,sg*10.5,-3.2,-.4,0x435369);box(sg*4.85,sg*10.5,-3.8,-3.2,0x8899ac);
      }
      if(d.optic==='rod8')cap(Array.from({length:80},(_,i)=>[4*Math.cos(i*Math.PI/40),-8.2+4*Math.sin(i*Math.PI/40)]),0x92c9e8);
      if(d.optic==='pcx')cap(Array.from({length:61},(_,i)=>{let u=i*7/60-3.5;return [u,-5.55-Math.sqrt(3.65**2-u*u)]}).concat([[3.5,-5.8],[-3.5,-5.8]]),0x92c9e8);
      part.matrixAutoUpdate=false;part.matrix.copy(barMatrix(d,k)).multiply(new THREE.Matrix4().makeScale(1,1,-1));cad.add(part);
    }
    section(slicing);
    // camera keep-out wedge |Y| < 1.5 + 0.06 Z (to Z = 120 mm)
    const kz = 90, kx = 34;
    const verts = new Float32Array([
      -kx, 0, -1.5, kx, 0, -1.5, kx, 0, 1.5, -kx, 0, 1.5,
      -kx, kz, -(1.5 + 0.06 * kz), kx, kz, -(1.5 + 0.06 * kz), kx, kz, 1.5 + 0.06 * kz, -kx, kz, 1.5 + 0.06 * kz]);
    const kg = new THREE.BufferGeometry(); kg.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    kg.setIndex([0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 4, 5, 6, 4, 6, 7]);
    ko.add(new THREE.Mesh(kg, new THREE.MeshBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.045, side: THREE.DoubleSide, depthWrite: false})));
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(kg), new THREE.LineBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.35}));
    ko.add(edges);
  }

  /** Rays from the trace (bar frame, x unfolded at the end mirrors). */
  function setRays(paths, d, {show = true, spill = true, maxRays = 400,smooth=false,uniform=false} = {}) {
    dirty=true;
    for(const m of new Set(rays.children.map(c=>c.material)))m.dispose();
    clear(rays);
    if (!show || !paths) return;
    if(smooth){
      const mesh=densityMesh(paths,d,spill);
      if(mesh)rays.add(mesh);
      return;
    }
    if(uniform){
      const buckets=Array.from({length:d.nLed},()=>[]);
      for(const path of paths){
        const bin=Math.max(0,Math.min(d.nLed-1,Math.floor((path.pts[0][0]/(2*d.xm)+.5)*d.nLed)));
        buckets[bin].push(path);
      }
      paths=[];
      for(let i=0;i<Math.max(...buckets.map(b=>b.length));i++)
        for(const b of buckets)if(b[i])paths.push(b[i]);
    }
    const pos = [], col = [];
    const fold=x=>x;
    const t = d.tilt * Math.PI / 180;
    const cTarget = d.led==='nir'?[1,.19,.065]:[0.62, 0.48, 1.0], cSpill = [0.36, 0.33, 0.55], cLost = [0.45, 0.48, 0.53];
    const n = paths.length;let shown=0;
    for (let p = 0; p < n; p++) {
      const {pts, status} = paths[p];
      const last = pts[pts.length - 1];
      const Y = d.yAim + (d.L - last[2]) * Math.sin(t) + last[1] * Math.cos(t);
      const inBand = status === 'flour' && Math.abs(Y) <= 2 && Math.abs(fold(last[0])) <= 25;
      if (!inBand && !spill || Math.abs(last[0])>110|| Math.abs(Y)>78) continue;
      if(shown++>=maxRays)break;
      const c = status !== 'flour' ? cLost : inBand ? cTarget : cSpill;
      for (let s = 0; s + 1 < pts.length; s++) {
        let a = pts[s], b = pts[s + 1];
        pos.push(...a,...b);col.push(...c,...c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mat = new THREE.LineBasicMaterial({vertexColors: true, transparent: true, opacity: spill ? .27 : .65, depthWrite: false});
    for (const bar of (d.bars === 2 ? ['A', 'B'] : ['A'])) {
      const l = new THREE.LineSegments(geo, mat); l.matrixAutoUpdate = false; l.matrix.copy(barMatrix(d, bar)); rays.add(l);
    }
  }

  function setIrradiance(head, nx, ny, maxV) {
    dirty=true;
    irrCanvas.width = nx; irrCanvas.height = ny;
    const ctx = irrCanvas.getContext('2d'), img = ctx.createImageData(nx, ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const v = head[iy * nx + ix] / maxV, [r, g, b] = inferno(Math.sqrt(Math.max(0, v)) * 0.98 + 0.02);
      // row 0 of the image is +Y (three z = +12 is toward the viewer side of bar A)
      const o = ((ny - 1 - iy) * nx + ix) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = v > 0.004 ? 255 : 60;
    }
    ctx.putImageData(img, 0, 0);
    irrTex.needsUpdate = true;setMap(showMap);
    irr.rotation.x = -Math.PI / 2;   // plane +y (image top) -> three -z; flip so image top is +z (Y)
    irr.scale.set(1, -1, 1);
  }

  /** Heat surface: one geometry in the bar frame, drawn four times (two bars, two halves). */
  function setHeatModel(info, nodeOf, mat, nodeU, nodeW, plateT, d) {
    heatState = {info, nodeOf, mat, nodeU, nodeW, plateT, d, T: null, lo: 25, hi: 130};
    rebuildHeat();
  }
  function makeHeatGeo(s) {
    const geo = new THREE.BufferGeometry();
    const nF = s.n, pos = s.pos, idx = new Uint32Array(nF * 6), colors = new Float32Array(nF * 12);
    for (let f = 0; f < nF; f++) { const b = f * 4; idx.set([b, b + 1, b + 2, b, b + 2, b + 3], f * 6); }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.userData.node = s.node; geo.userData.mat = s.mat;
    return geo;
  }
  const heatMat = new THREE.MeshBasicMaterial({vertexColors: true, side: THREE.DoubleSide});
  // Retain the temperature hue but separate fin faces in a nearly isothermal sink.
  heatMat.onBeforeCompile=shader=>{
    shader.vertexShader='varying float faceLight;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n faceLight = 0.48 + 0.52 * abs(dot(normalize(normalMatrix*normal), normalize(vec3(0.13,0.38,1.))));'
    );
    shader.fragmentShader='varying float faceLight;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>','#include <color_fragment>\n diffuseColor.rgb *= faceLight;'
    );
  };
  function rebuildHeat() {
    dirty=true;
    clear(heat);
    if (!heatState) return;
    const {info, nodeOf, mat, nodeU, nodeW, plateT, d} = heatState;
    const full = voxelSurface(info, nodeOf, mat, {withPlate: true, nodeU, nodeW, plateT});
    const gFull = makeHeatGeo(full);
    const gCut = clip.on ? makeHeatGeo(voxelSurface(info, nodeOf, mat, {iCut: clip.i, withPlate: false, nodeU, nodeW, plateT})) : gFull;
    heatState.geos = [gFull, gCut];
    for (const bar of (d.bars === 2 ? ['A', 'B'] : ['A'])) for (const mx of [false, true]) {
      const mesh = new THREE.Mesh(mx ? gFull : gCut, heatMat);
      mesh.matrixAutoUpdate = false; mesh.matrix.copy(barMatrix(d, bar, mx)); heat.add(mesh);
    }
    if (heatState.T) colorHeat(heatState.T, heatState.lo, heatState.hi);
  }
  function colorHeat(T, lo, hi) {
    dirty=true;
    if (!heatState) return;
    heatState.T = T; heatState.lo = lo; heatState.hi = hi;
    const lut = new Float32Array(256 * 3);
    for (let i = 0; i < 256; i++) lut.set(turbo(i / 255), i * 3);
    for (const geo of new Set(heatState.geos)) {
      const node = geo.userData.node, col = geo.attributes.color.array;
      for (let f = 0; f < node.length; f++) {
        const v = T[node[f]], q = Math.max(0, Math.min(255, Math.round(255 * (v - lo) / (hi - lo)))) * 3;
        for (let k = 0; k < 4; k++) { col[f * 12 + k * 3] = lut[q]; col[f * 12 + k * 3 + 1] = lut[q + 1]; col[f * 12 + k * 3 + 2] = lut[q + 2]; }
      }
      geo.attributes.color.needsUpdate = true;
    }
  }
  function setCut(on, xCut) {
    if (!heatState) { clip = {on, i: Infinity}; return; }
    clip = {on, i: on ? Math.max(1, Math.round(xCut / heatState.info.h)) : Infinity};
    rebuildHeat();
  }

  function setMode(m) {
    dirty=true;
    mode = m;
    heat.visible = m === 'thermal';
    cad.visible = m !== 'thermal';
    rays.visible = m==='optics'&&!exploded;setMap(showMap);
    ko.visible = m === 'optics' && koOn;
  }
  let koOn = false;
  function setKeepout(v) {
    dirty=true; koOn = v; ko.visible = v && mode === 'optics'; }

  function attach(newHost) {
    if (renderer.domElement.parentElement !== newHost) newHost.prepend(renderer.domElement);
    resize();
  }
  function fitHead(){
    const host=renderer.domElement.parentElement;
    if(!host.clientWidth||!host.clientHeight)return;
    const w=host.clientWidth,h=host.clientHeight,space=w>742?Math.min(410,w*.42):0;
    const radius=lastPreset==='overview'?175:lastPreset==='service'?185: (design?.hs.finH>40?155:137);
    const dist=Math.max(new THREE.Vector3(...view[lastPreset].pos).distanceTo(controls.target),
      radius/(2*Math.tan(camera.fov*Math.PI/360)*Math.max(.4,(w-space)/h)));
    camera.position.sub(controls.target).setLength(dist).add(controls.target);
  }
  function resize() {
    dirty=true;
    const host = renderer.domElement.parentElement; if (!host) return;
    const w = host.clientWidth || 800, h = host.clientHeight || 600;
    renderer.setSize(w, h, false); camera.aspect=w/h;camera.clearViewOffset();if(w>742)camera.setViewOffset(w,h,Math.min(w*.15,161),0,w,h);camera.updateProjectionMatrix();
  }
  const observer=new ResizeObserver(()=>{resize();if(!manual)fitHead()});
  controls.addEventListener('start',()=>{manual=true});
  observer.observe(host);
  observer.observe(document.getElementById('thermal-viewport-stage'));
  controls.addEventListener('change',()=>{dirty=true});
  renderer.domElement.addEventListener('webglcontextrestored',()=>{dirty=true});
  function loop(){
    if(window.frameElement?.hidden!==true && document.body.clientWidth && !document.hidden){
      controls.update();
      if(dirty){renderer.render(scene,camera);dirty=false}
      overlay?.();
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  return {
    explode(on){exploded=on;buildCad(design);beltBg.visible=grid.visible=!on;setMode(mode);preset(on?'service':'closeup')},
    setDesign(d) { design = d; buildCad(d); if(!manual)fitHead(); },
    setOverlay(fn){overlay=fn},setMap,setSink,
    setRays, setIrradiance, setHeatModel, colorHeat, setCut, setMode, setKeepout, preset, attach, resize,
    hasHeat: () => !!heatState, renderer, camera, controls,
  };
}
