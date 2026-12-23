/**
 * Three.js view of the light heads at the real KinoCam flour conveyor: the new UV head and the
 * earlier B01 bar (NIR station and comparison), with traced irradiance draped over the moving
 * flour bed, rays / volumetric density, camera keep-out, solved temperatures, and a
 * SolidWorks-style surface-pick Section View with interactive 3D depth drag.
 * three.x = X along the line, three.y = Z height above the belt, three.z = Y across the belt (mm).
 */
import {getBar, disposeBar} from './bar.js';
import {blowerRun} from './blower.js';
import {inspection} from './split.js';
import {createHeadView, OPEN_X} from './uvhead_scene.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {isHead} from './lens_config.js';
import {turbo, inferno} from './colormaps.js';
import {densityMesh, SLICES, COVER} from './density.js';
import {rayBundle} from './ray_bundle.js';
import {voxelSurface} from './voxel_surface.js';
import {heatSurface, createHeatVolume} from './heat_look.js';
import {createBeltDetail} from '../../js/shaders.js';
import {smoothWheel} from '../../js/flight.js';
import {installLook, createStudioLight, U, highAware} from '../../js/look.js';
import {createStage, createPlaneLight} from '../../js/stage.js';
import {createStudioView} from '../../js/studio/view.js';
import {createBench, createBackdrop} from '../../js/bench.js';
import {refineAll} from '../../js/finishes.js';
import {weld, partsOf, weldMaterial} from '../../js/weld.js';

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

const BED_GLSL = /* glsl */`
  uniform vec3 bed;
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

/** Closest point parameter t on ray P(t) = o + t*dir to another ray (ro, rd). */
function closestAxisT(axisOrigin, axisDir, rayOrigin, rayDir) {
  const w0 = new THREE.Vector3().subVectors(axisOrigin, rayOrigin);
  const a = axisDir.dot(axisDir);
  const b = axisDir.dot(rayDir);
  const c = rayDir.dot(rayDir);
  const d = axisDir.dot(w0);
  const e = rayDir.dot(w0);
  const denom = a * c - b * b;
  if (Math.abs(denom) < 1e-6) return 0;
  return (b * e - c * d) / denom;
}

export function createScene(host) {
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: false, powerPreference: 'high-performance'});
  installLook(renderer);
  renderer.setClearColor(0x101216);
  renderer.toneMappingExposure = 1;
  renderer.localClippingEnabled = true;
  renderer.domElement.className = 'three-host';
  host.prepend(renderer.domElement);

  // The same studio as in the machine view (js/look.js). Here one unit is one mm and Y points up.
  const scene = new THREE.Scene(), studio = createStudioLight(renderer);
  U.uMm.value = 1; U.uFrame.value.set(1, 0, 0, 0, 0, -1, 0, 1, 0); U.uRoom.value.set(0, 60, 0, .0012); U.uEnvGain.value = .84;
  const sun = {dir: new THREE.Vector3(.62, 1.22, .60), color: new THREE.Color(1.30, 1.26, 1.20), spread: .135, blur: 1.3};
  const flourLight = createPlaneLight({z: .4, box: [-34, -210, 34, 370], size: [64, 544], blur: 1.6, up: 'y'});
  const benchLight = createPlaneLight({z: -83, box: [-520, -460, 520, 620], size: [520, 540], blur: 11, up: 'y'});
  const bench = createBench({z: -83.1, light: benchLight, up: 'y', middle: [0, 80], reach: 2600}), backdrop = createBackdrop();
  scene.add(backdrop.mesh, bench);

  let dirty = true, exploded = false;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const camera = new THREE.PerspectiveCamera(32, 1, 4, 9000);
  const stage = createStage({renderer, scene, camera, up: 'y', sun, planes: [flourLight, benchLight], live: {pixels: 1.3e6, min: .7}, onRatio: () => clipPanel()});
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minDistance = 24; controls.maxDistance = 2600;
  const wheel = smoothWheel(renderer.domElement, camera, controls, () => { manual = true; fly = null; if (controls.autoRotate) setTurn(false); });

  const inspector=inspection(scene);
  let splitView='',splitGap=8,heatOn=true;
  let rigHold=false;                                       // the bar is still on its way back together: belt and frame wait
  const rigShown=()=>!splitView&&!exploded&&!rigHold, apart=()=>rigHold||exploded||splitView==='bar';
  const lut = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i++) lut.set(turbo(i / 255), i * 3);
  function inspect(kind,gap,show){
    const changed=kind!==splitView,refit=changed||gap!==splitGap;
    dirty=true;
    splitView=kind;heatOn=show;splitGap=gap;
    if(isHead(design)){
      if(changed){
        const back=!kind&&head.anim.explode.v>.05;           // the parts go back first, then the machine appears around them
        if(!back)stage.dissolve(.45);
        inspector.build(null,null,'');rigHold=back;slideOpen(false,true);
        if(kind==='bar'){head.setSpread(gap/8);head.animate('explode',true)}
        else if(kind==='mount'){head.setSpread(1);head.anim.explode.v=head.anim.explode.to=0}
        poseHead();setMode(mode);manual=false;
        if(!kind){head.animate('explode',false);resize();preset('closeup');return}
      }
      if(!kind)return;
      if(kind==='bar')head.setSpread(gap/8);
      head.setHeat(mode==='thermal'&&show);shadows();
      if(refit){manual=false;if(changed){const from={pos:camera.position.clone(),tgt:controls.target.clone()};fitHead(true);glide(from)}else reFit(!fly)}
      return;
    }
    fly=null;
    if(changed){
      stage.dissolve(.45);
      inspector.build(assemble,design,kind);
      setMode(mode);
      manual=false;
      if(!kind){resize();preset('closeup');return}
    }
    if(!kind)return;
    inspector.spacing(gap,show);
    inspector.paint(mode==='thermal'?heatState:null,lut);
    if(refit){manual=false;fitHead(changed)}
  }

  const adapter = new THREE.Group();
  adapter.rotation.x = -Math.PI/2;
  const blower = new THREE.Group(); blower.rotation.x = -Math.PI / 2;      // hoses and remote blower of the B01 bar
  scene.add(adapter, blower);
  const cad = new THREE.Group();
  const rays = new THREE.Group();
  const heat = new THREE.Group();
  const ductGhost = new THREE.Group();
  const ko = new THREE.Group();
  scene.add(cad, rays, heat, ductGhost, ko);
  rays.userData.stage = ko.userData.stage = 'glow';          // light and lines: drawn anew in every picture
  // the line heads: standard without fan, with heatsinks, with fans, water-cooled. Only the chosen one is loaded and shown
  const headSet = Object.fromEntries(['rodbox', 'rodlens', 'rodfan', 'rodwater'].map(kind => [kind, createHeadView(kind)]));
  let head = headSet.rodbox;
  for (const h of Object.values(headSet)) scene.add(h.root);
  // a piece of the 18 x 16 mm gantry rail for the mounting view
  const railPiece = new THREE.Mesh(new THREE.BoxGeometry(18, 16, 176), new THREE.MeshStandardMaterial({name: 'Satin aluminium'}));
  railPiece.position.set(-100, 20, 0); railPiece.castShadow = railPiece.receiveShadow = true; railPiece.visible = false; scene.add(refineAll(railPiece));
  /** Something that stands still has changed: its look, or (true) its shape or place. */
  const changed = shape => { stage.touch(shape); dirty = true; }, shadows = () => changed(true);

  /* ---------------- Real KinoCam Flour & Conveyor Setup ---------------- */
  // Coordinates inside rigGroup match scene3d.js (metres, Z-up, Station1_VIS at Y=0, Station2_NIR at Y=0.160).
  // Rotating X by -90 deg & scaling by 1000 maps (X_m, Y_m, Z_m) -> (X_mm, Z_up_mm, -Y_downstream_mm).
  const rigGroup = new THREE.Group();
  rigGroup.name = 'Flour_Conveyor_Setup';
  rigGroup.rotation.x = -Math.PI / 2;
  rigGroup.scale.setScalar(1000);
  scene.add(rigGroup);

  // Real animated 3D textured flour bed (identical shader & relief harmonics to Instrument tab)
  const belt = createBeltDetail(80, 560, 3, flourLight);
  rigGroup.add(belt.mesh);

  // Flour-conforming 2D irradiance heatmap mesh (shares belt.bed uniform so it hugs 5 mm flour relief!)
  const irrCanvas = document.createElement('canvas');
  irrCanvas.width = 128;
  irrCanvas.height = 96;
  const irrTex = new THREE.CanvasTexture(irrCanvas);
  irrTex.colorSpace = THREE.SRGBColorSpace;
  const irrStation = {value: 0};
  const irrBeltHalf = {value: 19.7}, irrGain = {value: 1};
  const irrMat = highAware(new THREE.ShaderMaterial({
    uniforms: {
      map: {value: irrTex},
      bed: belt.bed,
      station: irrStation,
      uBeltHalf: irrBeltHalf,
      gain: irrGain,
    },
    vertexShader: /* glsl */`
      ${BED_GLSL}
      varying vec2 vUV;
      varying float vLocalX;
      void main() {
        vUV = uv;
        vLocalX = position.x;
        vec3 p = position;
        p.z += relief(p.xy).x + 0.28;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D map;
      uniform float uBeltHalf, gain;
      varying vec2 vUV;
      varying float vLocalX;
      void main() {
        float edgeMask = 1.0 - smoothstep(uBeltHalf - 0.5, uBeltHalf, abs(vLocalX));
        if (edgeMask <= 0.002) discard;
        vec4 c = texture2D(map, vec2(vUV.x, vUV.y));
        c.a *= edgeMask * gain;
        if (c.a < 0.004) discard;
        gl_FragColor = c;
        /*HIGH_OUT*/
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }), 'light map');
  const irr = new THREE.Mesh(new THREE.PlaneGeometry(64, 24, 64, 24), irrMat);
  irr.scale.setScalar(0.001);
  irr.renderOrder = 7;                 // a measured picture: on top of the light in the air, so its colours are those of the scale
  irr.visible = false; irr.userData.stage = 'glow';
  rigGroup.add(irr);

  // Rig state synced from parent Instrument tab
  const rigState = {
    belt_width_mm: 40,
    height_mm: 230,
    speed_mm_s: 30,
    phase: 1,
    animated: true,
    showFrame: true,
    flour_pv_mm: 5,
  };
  let beltTravelMm = 0;
  let rigRefs = {rollers: [], morphs: [], spans: [], rails: [], carriage: null, frameNodes: [], otherMount: [null, null]};


  let rigWas = '';
  function applyRigState(force = true) {
    dirty = true;
    const now = [rigState.belt_width_mm, rigState.height_mm, rigState.showFrame, rigState.flour_pv_mm].join(); if (!force && now === rigWas) return; rigWas = now;
    const w = rigState.belt_width_mm || 40;
    const h = rigState.height_mm || 230;
    const pv = rigState.flour_pv_mm ?? 5;
    belt.update(w, beltTravelMm, pv);
    irrBeltHalf.value = Math.max(4, w * 0.5 - 0.3);
    if (rigRefs.carriage) rigRefs.carriage.position.z = h * 0.001;
    for (const {o, i, travel, from, to} of rigRefs.morphs) {
      const val = travel ? h : w;
      const k = o.morphTargetInfluences[i] = Math.max(0, Math.min(1, (val - from) / Math.max(1e-6, to - from)));
      if (travel) U.uMorph.value.x = k; else U.uMorph.value.y = k;
    }
    for (const o of rigRefs.spans) o.scale.x = w / 40;
    for (const [o, x] of rigRefs.rails) o.position.x = x + o.userData.rail * (w - 40) * 0.001 / 2;
    for (const o of rigRefs.rollers) o.rotation.x = -beltTravelMm / 23;
    adapter.visible = rigShown() && Boolean(rigState.showFrame);
    if (head.ready) head.setPose({mount: Boolean(rigState.showFrame)});
    shadows();
    for (const o of rigRefs.frameNodes) o.visible = Boolean(rigState.showFrame);
  }

  // Load real conveyor.glb + gantry.glb (browser-cached from Instrument tab)
  const gltfLoader = new GLTFLoader();
  const modelsBase = new URL('../../assets/models/', import.meta.url);
  Promise.all([
    gltfLoader.loadAsync(new URL('conveyor.glb?v=box1', modelsBase).href).catch(() => null),
    gltfLoader.loadAsync(new URL('gantry.glb?v=box1', modelsBase).href).catch(() => null),
  ]).then(([conv, gant]) => {
    if (conv?.scene) {
      const fb = conv.scene.getObjectByName('Flour_Bed');
      if (fb) fb.visible = false;
      rigGroup.add(conv.scene);
    }
    if (gant?.scene) {
      // Hide legacy 12-LED bars, legacy heatsinks, ports, and old hangers so ONLY B01 heads appear
      for (const name of ['LED_Bar_UV', 'LED_Bar_NIR', 'Cooling_Port_UV', 'Cooling_Port_NIR', 'Bar_Hanger_UV', 'Bar_Hanger_NIR']) {
        const obj = gant.scene.getObjectByName(name);
        if (obj) obj.visible = false;
      }
      gant.scene.traverse(o => {
        if (/Heatsink/i.test(o.name)) o.visible = false;
      });
      rigGroup.add(gant.scene);
    }
    // Index morphs, rails, rollers, carriage, frame nodes
    rigRefs.rollers = ['Roller_In', 'Roller_Out'].map(n => rigGroup.getObjectByName(n)).filter(Boolean);
    rigRefs.carriage = rigGroup.getObjectByName('Gantry_Z_Carriage');
    rigRefs.frameNodes = [];
    rigRefs.morphs = [];
    rigRefs.spans = [];
    rigRefs.rails = [];
    rigGroup.traverse(o => {
      if (o === belt.mesh || o === irr) return;
      if (/^(Gantry_Base|Z_Slide|Gantry_Cable_Ties|Slide|Arm|Hanger)$/.test(o.name)) {
        rigRefs.frameNodes.push(o);
      }
      for (const [control, i] of Object.entries(o.morphTargetDictionary || {})) {
        if (!['GantryTravel', 'BeltWidth'].includes(control)) continue;
        let p = o;
        while (p.parent && !p.userData.slider) p = p.parent;
        const travel = control === 'GantryTravel';
        rigRefs.morphs.push({
          o, i, travel,
          from: p.userData.from_mm ?? (travel ? 200 : 40),
          to: p.userData.to_mm ?? (travel ? 400 : 50),
        });
      }
      if (o.userData.span) rigRefs.spans.push(o);
      if (o.userData.rail) rigRefs.rails.push([o, o.position.x]);
    });
    // finish of the real parts, then a few big meshes instead of hundreds of small ones
    for (const model of [conv?.scene, gant?.scene]) if (model) refineAll(model);
    const at = n => rigGroup.getObjectByName(n), frame = /^(Gantry_Base|Z_Slide|Gantry_Cable_Ties|Slide|Arm|Hanger)$/, old = /^(LED_Mount_UV|LED_Mount_NIR|Bar_Hanger_UV|Bar_Hanger_NIR|Flour_Bed)$/;
    if (at('Gantry_Base')) { weld(at('Gantry_Base'), at('Gantry_Base').children.filter(o => o.isMesh), {name: 'Frame_Base'}); at('LED_Mount_UV')?.removeFromParent(); at('LED_Mount_NIR')?.removeFromParent(); }
    if (rigRefs.carriage) {
      const held = []; rigRefs.carriage.traverse(o => { if (frame.test(o.name)) held.push(...partsOf(o)); });
      const w = weld(rigRefs.carriage, held, {name: 'Frame_Carriage'}); if (w) rigRefs.frameNodes.push(w);
      weld(rigRefs.carriage, partsOf(rigRefs.carriage, frame), {name: 'Cameras'});
    }
    if (at('Conveyor_Assembly')) weld(at('Conveyor_Assembly'), partsOf(at('Conveyor_Assembly'), /^(Roller_In|Roller_Out|Flour_Bed)$/), {name: 'Conveyor'});
    for (const o of rigRefs.rollers) { o.userData.stage = 'moving'; weld(o, partsOf(o), {name: o.name + '_Weld'}); }
    applyRigState();
  });

  function syncRigPosition(d) {
    if (!d) return;
    const isNir = d.led === 'nir';
    rigGroup.position.set(0, d.hFlour || 0, isNir ? 160 : 0);
    // bench, flour and their shadows go along
    const y = d.hFlour || 0, off = isNir ? -160 : 0;
    bench.position.set(0, y - 83.1, -(80 + off)); bench.material.uniforms.middle.value.set(0, 80 + off);
    flourLight.z = y + .4; flourLight.box = [-34, -210 + off, 34, 370 + off]; benchLight.z = y - 83; benchLight.box = [-520, -460 + off, 520, 620 + off];
    for (const l of [flourLight, benchLight]) l.uniforms.uPlaneBox.value.set(...l.box);
    irr.position.set(0, isNir ? 0.160 : 0, 0);
    irrStation.value = isNir ? 160 : 0;
    rigGroup.visible = rigShown();
    shadows();
  }

  /* ---------------- SolidWorks-Style Surface-Pick Section View ---------------- */
  const sec = {
    active: false,
    panelOpen: false,
    picking: false,
    placed: false,
    origin: new THREE.Vector3(0, 32, 0),
    normal: new THREE.Vector3(-1, 0, 0), // points INTO the solid as depth increases
    depth: 0,
    flipped: false,
    showGizmo: false, // hidden automatically once a plane is selected
    plane: new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0),
    onChange: null,
  };

  /** The new head in the open view is cut just past the glass, so the light path can be seen. */
  const openPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), OPEN_X), ledPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 3.16);
  const cadMaterial = weldMaterial.clone(); cadMaterial.name = 'weld B01'; cadMaterial.userData = {keep: true};
  let appliedCut = null; const SHUT_X = 116, headOpen = () => isHead(design) && head.ready && cutAt < SHUT_X - .01 && !splitView && head.anim.explode.v < .001 && head.anim.explode.to === 0;
  let cutAt = OPEN_X, cutTo = OPEN_X;
  /** Opens or shuts the head. now: at once, when the picture changes over anyway. */
  function slideOpen(open, now = false) {
    cutTo = open ? OPEN_X : SHUT_X; if (now || calm.matches || !shownOnce || !head.ready) cutAt = cutTo; openPlane.constant = cutAt;
    if (head.ready) head.setPose({open: open && cutAt === cutTo});      // the front plates are there until the cut has passed them
  }
  /** One picture of that movement. Returns true while it goes on. */
  function slideStep(dt) {
    if (cutAt === cutTo) return false; const way = SHUT_X - OPEN_X, k = Math.min(1, Math.max(.02, Math.abs(cutTo - cutAt) / way)), v = way / .55 * (.35 + 1.3 * Math.sin(Math.PI * Math.min(.93, Math.max(.07, k))));
    cutAt = cutTo > cutAt ? Math.min(cutTo, cutAt + v * dt) : Math.max(cutTo, cutAt - v * dt); openPlane.constant = cutAt;
    if (cutAt === cutTo) { head.setPose({open: cutTo === OPEN_X}); applySectionClipping(); } else if (cutPlane() !== appliedCut) applySectionClipping();
    shadows(); return true;
  }
  function cutPlane() {
    if (sec.active && sec.placed) return sec.plane;
    if (!splitView && mode === 'thermal' && clip.on) return isHead(design) ? ledPlane : slicePlane;
    return headOpen() ? openPlane : null;
  }
  // Hover preview gizmo (translucent cyan face indicator + normal arrow while picking)
  const hoverGizmo = new THREE.Group();
  hoverGizmo.visible = false;
  const hoverQuad = new THREE.Mesh(
    new THREE.PlaneGeometry(46, 46),
    new THREE.MeshBasicMaterial({color: 0x38bdf8, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false})
  );
  const hoverEdge = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(46, 46)),
    new THREE.LineBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.9})
  );
  const hoverShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 0.9, 18, 12),
    new THREE.MeshBasicMaterial({color: 0x7dd3fc})
  );
  hoverShaft.rotation.x = Math.PI / 2;
  hoverShaft.position.z = 9;
  const hoverHead = new THREE.Mesh(
    new THREE.ConeGeometry(2.8, 7, 14),
    new THREE.MeshBasicMaterial({color: 0x7dd3fc})
  );
  hoverHead.rotation.x = Math.PI / 2;
  hoverHead.position.z = 21;
  hoverGizmo.add(hoverQuad, hoverEdge, hoverShaft, hoverHead);
  hoverGizmo.renderOrder = 20; hoverGizmo.userData.stage = 'glow';
  scene.add(hoverGizmo);

  // Active SolidWorks section plane outline + compact draggable 3D normal drag arrow (shown only when Overlay is enabled)
  const activeGizmo = new THREE.Group();
  activeGizmo.visible = false;
  const planeFrameFill = new THREE.Mesh(
    new THREE.PlaneGeometry(116, 86),
    new THREE.MeshBasicMaterial({color: 0x38bdf8, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false})
  );
  const planeFrameEdge = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.PlaneGeometry(116, 86)),
    new THREE.LineBasicMaterial({color: 0x38bdf8, transparent: true, opacity: 0.72})
  );
  // Compact 3D SolidWorks drag arrow pointing outward (toward the cut-away side)
  const arrowMat = new THREE.MeshBasicMaterial({color: 0x38bdf8, depthTest: false});
  const arrowGroup = new THREE.Group();
  const aShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 14, 14), arrowMat);
  aShaft.rotation.x = Math.PI / 2;
  aShaft.position.z = 7;
  const aCone = new THREE.Mesh(new THREE.ConeGeometry(2.1, 5.8, 16), arrowMat);
  aCone.rotation.x = Math.PI / 2;
  aCone.position.z = 16.5;
  const aDot = new THREE.Mesh(new THREE.SphereGeometry(1.3, 14, 14), arrowMat);
  // Generous invisible cylinder for easy mouse grabbing
  const arrowHit = new THREE.Mesh(
    new THREE.CylinderGeometry(6.5, 6.5, 26, 10),
    new THREE.MeshBasicMaterial({visible: false})
  );
  arrowHit.rotation.x = Math.PI / 2;
  arrowHit.position.z = 11;
  arrowGroup.add(aShaft, aCone, aDot, arrowHit);
  arrowGroup.renderOrder = 25;
  for (const ch of arrowGroup.children) ch.renderOrder = 25;
  activeGizmo.add(planeFrameFill, planeFrameEdge, arrowGroup); activeGizmo.userData.stage = 'glow';
  scene.add(activeGizmo);

  const zAxis = new THREE.Vector3(0, 0, 1);
  const tmpQuat = new THREE.Quaternion();
  const tmpPt = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();

  /** Looking into a cut part shows its inside faces: the shader paints them as the cut face (js/look.js). The program changes only when a cut comes or goes. */
  function cutMaterial(m, planes) {
    const was = m.clippingPlanes?.length || 0; m.clippingPlanes = planes; if (was === planes.length) return;
    if (m.isMeshStandardMaterial) { m.userData.side ??= m.side; m.side = planes.length ? THREE.DoubleSide : m.userData.side; }
    m.needsUpdate = true;
  }
  /** The light ends at the cut, like the head it comes from. */
  let cutLight = [];
  function glowPlanes(planes) { cutLight = planes; rays.traverse(o => { if (o.material) cutMaterial(o.material, planes); }); }

  function emitSectionState() {
    sec.onChange?.({
      active: sec.active,
      panelOpen: sec.panelOpen,
      picking: sec.picking,
      placed: sec.placed,
      depth: sec.depth,
      flipped: sec.flipped,
      showGizmo: sec.showGizmo,
      normal: sec.normal.toArray(),
    });
  }

  /** soft: the picture before the cut fades over the new one. */
  function applySectionClipping(soft = false) {
    if (soft === true) stage.dissolve(.3);
    dirty = true;
    const on = sec.active && sec.placed;
    if (on) {
      tmpPt.copy(sec.origin).addScaledVector(sec.normal, sec.depth);
      tmpNorm.copy(sec.normal);
      if (sec.flipped) tmpNorm.negate();
      // a hair into the material: a plane that lies exactly on the picked face would cut it at random
      sec.plane.setFromNormalAndCoplanarPoint(tmpNorm, tmpPt.clone().addScaledVector(tmpNorm, .06));
      tmpQuat.setFromUnitVectors(zAxis, tmpNorm.clone().negate());

      // Position SolidWorks plane frame + draggable 3D normal arrow (arrow points outward toward cut-away side)
      activeGizmo.position.copy(tmpPt);
      activeGizmo.quaternion.copy(tmpQuat);
    }

    const cut = cutPlane(), planes = cut ? [cut] : []; appliedCut = cut;
    if (isHead(design)) {
      head.setClipping(planes);
    }
    for (const g of [cad, ductGhost]) g.traverse(o => { if (o.material) for (const m of [o.material].flat()) cutMaterial(m, planes); });
    cutMaterial(heatMat, planes);

    recolorHead();
    glowPlanes(planes); stage.touch(true);
    activeGizmo.visible = on && sec.showGizmo;
    hoverGizmo.visible = sec.active && sec.picking && hoverGizmo.userData.hasHit;
    renderer.domElement.style.cursor = draggingArrow ? 'grabbing' : (sec.active && sec.picking ? 'crosshair' : '');
  }

  function setSectionActive(on) {
    const was = sec.active && sec.placed && !on; sec.active = Boolean(on);
    if (sec.active) {
      sec.picking = !sec.placed;
      sec.panelOpen = true;
      sec.showGizmo = false;
    } else {
      sec.panelOpen = false;
      sec.picking = false;
      sec.placed = false;
      sec.showGizmo = false;
      hoverGizmo.userData.hasHit = false;
    }
    applySectionClipping(was);
    emitSectionState();
  }

  function setSectionPanelOpen(open) {
    if (!sec.active) return;
    sec.panelOpen = Boolean(open);
    if (!sec.panelOpen) sec.picking = false;
    applySectionClipping();
    emitSectionState();
  }

  function toggleSectionButton() {
    if (!sec.active) {
      setSectionActive(true);
    } else if (!sec.placed) {
      setSectionActive(false);
    } else {
      setSectionPanelOpen(!sec.panelOpen);
    }
  }

  function startSectionPick() {
    sec.active = true;
    sec.panelOpen = true;
    sec.picking = true;
    sec.showGizmo = false;
    hoverGizmo.userData.hasHit = false;
    applySectionClipping();
    emitSectionState();
  }

  function setSectionDepth(mm) {
    sec.depth = Math.max(-80, Math.min(100, Number(mm) || 0));
    applySectionClipping();
    emitSectionState();
  }

  function flipSection() {
    if (!sec.placed) return;
    sec.flipped = !sec.flipped;
    applySectionClipping(true);
    emitSectionState();
  }

  function setSectionAxis(axis) {
    sec.active = true;
    sec.picking = false;
    sec.placed = true;
    sec.flipped = false;
    sec.depth = 0;
    sec.showGizmo = false;
    sec.panelOpen = false;
    const cy = isHead(design) ? {rodfan: 50, rodbox: 48, rodwater: 42}[design.optic] ?? 60 : design ? design.L * Math.cos(design.tilt * Math.PI / 180) + 4 : 32;
    // across the line: through the LED next to the middle, not through the joint between the two lens halves
    sec.origin.set(axis === 'x' && design ? -(design.nLed % 2 ? .06 : 50.5 / design.nLed / 2) : 0, cy, 0);
    if (axis === 'x') sec.normal.set(-1, 0, 0);
    else if (axis === 'y') sec.normal.set(0, -1, 0);
    else sec.normal.set(0, 0, -1);
    applySectionClipping(true);
    emitSectionState();
  }

  function setSectionGizmoVisible(on) {
    sec.showGizmo = Boolean(on);
    applySectionClipping();
    emitSectionState();
  }

  /* ---------------- Pointer Picking & 3D Arrow Drag ---------------- */
  const raycaster = new THREE.Raycaster(); raycaster.layers.enableAll();
  const pointer = new THREE.Vector2();
  const normalMat = new THREE.Matrix3();
  let downPos = null;
  let draggingArrow = false;
  let dragStartT = 0;
  let dragStartDepth = 0;
  let dragSign = 1;

  function setPointerFromEvent(e) {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
    pointer.y = -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1;
  }

  function snapNormal(n) {
    // Snap within ~2.5° of world cardinal axes for crisp flat-face SolidWorks cuts
    for (const ax of [
      new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
    ]) {
      if (n.dot(ax) > 0.999) return ax;
    }
    return n;
  }

  function pickSurface(e) {
    setPointerFromEvent(e);
    raycaster.setFromCamera(pointer, camera);
    const targets = isHead(design) ? [head.root, belt.mesh] : mode === 'thermal' ? [heat, belt.mesh] : [cad, belt.mesh];
    const hits = raycaster.intersectObjects(targets, true).filter(h => {
      if (!h.object.visible || !h.face || /^(Warm_air|Heat_section)$/.test(h.object.name)) return false;
      // Ignore already-clipped fragments when picking a new face
      if (sec.active && sec.placed && sec.plane.distanceToPoint(h.point) < -0.1) return false;
      return true;
    });
    if (!hits.length) return null;
    const hit = hits[0];
    hit.object.updateMatrixWorld(true);
    normalMat.getNormalMatrix(hit.object.matrixWorld);
    const nOut = hit.face.normal.clone().applyMatrix3(normalMat).normalize();
    // Ensure outward normal points toward the camera (consistent regardless of mirrored Bar B winding)
    const viewDir = camera.position.clone().sub(hit.point).normalize();
    if (nOut.dot(viewDir) < 0) nOut.negate();
    return {point: hit.point.clone(), normalOut: snapNormal(nOut)};
  }

  renderer.domElement.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !sec.active) return;
    setPointerFromEvent(e);
    raycaster.setFromCamera(pointer, camera);
    // Priority 1: grab the 3D SolidWorks drag arrow
    if (sec.placed && sec.showGizmo) {
      const aHits = raycaster.intersectObject(arrowHit, false);
      if (aHits.length) {
        draggingArrow = true;
        controls.enabled = false;
        arrowMat.color.setHex(0xffb347);
        renderer.domElement.style.cursor = 'grabbing';
        renderer.domElement.setPointerCapture(e.pointerId);
        // Drag axis points along -sec.normal (outward) or +sec.normal depending on flip
        const axisDir = sec.normal.clone();
        dragSign = 1;
        dragStartT = closestAxisT(sec.origin, axisDir, raycaster.ray.origin, raycaster.ray.direction);
        dragStartDepth = sec.depth;
        dirty = true;
        e.stopPropagation();
        return;
      }
    }
    if (sec.picking) downPos = [e.clientX, e.clientY];
  });

  renderer.domElement.addEventListener('pointermove', e => {
    if (!sec.active) return;
    setPointerFromEvent(e);
    raycaster.setFromCamera(pointer, camera);

    if (draggingArrow) {
      const t = closestAxisT(sec.origin, sec.normal, raycaster.ray.origin, raycaster.ray.direction);
      const next = Math.round((dragStartDepth + dragSign * (t - dragStartT)) * 2) / 2;
      setSectionDepth(next);
      return;
    }

    // Highlight drag arrow on hover
    if (sec.placed && sec.showGizmo) {
      const onArrow = raycaster.intersectObject(arrowHit, false).length > 0;
      const wantCol = onArrow ? 0xffb347 : 0x38bdf8;
      if (arrowMat.color.getHex() !== wantCol) {
        arrowMat.color.setHex(wantCol);
        dirty = true;
      }
      if (!sec.picking) renderer.domElement.style.cursor = onArrow ? 'grab' : '';
    }

    if (sec.picking) {
      const hit = pickSurface(e);
      if (hit) {
        hoverGizmo.position.copy(hit.point).addScaledVector(hit.normalOut, 0.3);
        tmpQuat.setFromUnitVectors(zAxis, hit.normalOut);
        hoverGizmo.quaternion.copy(tmpQuat);
        hoverGizmo.userData.hasHit = true;
        hoverGizmo.visible = true;
      } else {
        hoverGizmo.userData.hasHit = false;
        hoverGizmo.visible = false;
      }
      dirty = true;
    }
  });

  renderer.domElement.addEventListener('pointerup', e => {
    if (draggingArrow) {
      draggingArrow = false;
      controls.enabled = true;
      arrowMat.color.setHex(0x38bdf8);
      renderer.domElement.style.cursor = '';
      try { renderer.domElement.releasePointerCapture(e.pointerId); } catch {}
      dirty = true;
      return;
    }
    if (sec.active && sec.picking && downPos) {
      const moved = Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]);
      downPos = null;
      if (moved < 5) {
        const hit = pickSurface(e);
        if (hit) {
          sec.origin.copy(hit.point);
          // Normal points INTO the clicked surface so increasing Depth slices into the part
          sec.normal.copy(hit.normalOut).negate().normalize();
          sec.depth = 0;
          sec.flipped = false;
          sec.picking = false;
          sec.placed = true;
          // Auto-hide the plane overlay and fold the Section View box back to the Section button
          sec.showGizmo = false;
          sec.panelOpen = false;
          hoverGizmo.userData.hasHit = false;
          hoverGizmo.visible = false;
          applySectionClipping(true);
          emitSectionState();
        }
      }
    }
  });

  renderer.domElement.addEventListener('pointerleave', () => {
    if (hoverGizmo.visible) {
      hoverGizmo.userData.hasHit = false;
      hoverGizmo.visible = false;
      dirty = true;
    }
  });

  /* ---------------- Camera Presets & Scene State ---------------- */
  let design = null, mode = 'optics', heatState = null, clip = {on: false};
  let rightDockPx = 360;
  const view = {
    closeup: {pos: [186, 68, 76], tgt: [0, 34, 0]},
    overview: {pos: [275, 165, 224], tgt: [0, 42, -10]},
    service: {pos: [184, -156, 212], tgt: [0, 29, 25]},
  };
  // the new head: direction to look from and what has to be in the picture (three.js axes, mm)
  const headViews = {
    closeup: {dir: [1, .15, .34], box: [[-10, -2, -64], [30, 92, 64]]},
    overview: {dir: [1, .34, .70], box: [[-104, 0, -80], [104, 186, 80]]},
    drawer: {dir: [1, .36, -.52], box: [[-100, 0, -80], [198, 184, 80]]},
    service: {dir: [1, -.40, -.80]},                       // from below: LEDs, print and glass can be seen
    mount: {dir: [-1, .30, .62], box: [[-122, 0, -84], [104, 186, 84]]},
    air: {dir: [1, .20, .78], box: [[-110, 0, -90], [110, 330, 90]]},      // with room for the warm air above
  };
  const fanViews = {                                         // half as high, and the tubes reach further out in the open view
    closeup: {dir: [1, .15, .34], box: [[-10, -2, -78], [30, 88, 78]]},
    overview: {dir: [1, .34, .70], box: [[-100, 0, -80], [104, 97, 80]]},
    drawer: {dir: [1, .36, -.52], box: [[-100, 0, -80], [198, 97, 80]]},
    service: headViews.service,
    mount: {dir: [-1, .30, .62], box: [[-122, 0, -84], [104, 97, 84]]},
    air: {dir: [.50, .62, 1], box: [[-330, 0, -95], [120, 130, 95]]},
  };
  const boxViews = {                                         // no fan: slim, and the hood reaches over the plugs
    closeup: {dir: [1, .15, .34], box: [[-10, -2, -50], [30, 95, 50]]},
    overview: {dir: [1, .34, .70], box: [[-128, 0, -48], [68, 95, 48]]},
    drawer: {dir: [1, .36, -.52], box: [[-128, 0, -48], [198, 95, 48]]},
    service: headViews.service,
    mount: {dir: [-1, .30, .62], box: [[-132, 0, -66], [68, 95, 66]]},
    air: {dir: [1, .20, .78], box: [[-120, 0, -70], [70, 250, 70]]},
  };
  const waterViews = {                                       // the lowest head, with its water tubes at the back
    closeup: {dir: [1, .15, .34], box: [[-10, -2, -47], [30, 82, 47]]},
    overview: {dir: [1, .34, .70], box: [[-128, 0, -46], [80, 82, 46]]},
    drawer: {dir: [1, .36, -.52], box: [[-100, 0, -46], [198, 82, 46]]},
    service: headViews.service,
    mount: {dir: [-1, .30, .62], box: [[-137, 0, -66], [80, 82, 66]]},
  };
  const viewsOf = d => ({rodfan: fanViews, rodbox: boxViews, rodwater: waterViews})[d?.optic] ?? headViews;
  let lastPreset = 'closeup', manual = false, fly = null, shownOnce = false;
  function preset(name) {
    dirty = true;
    lastPreset = name;
    manual = false;
    const from = {pos: camera.position.clone(), tgt: controls.target.clone()};
    fly = null;
    if (isHead(design)) {
      poseHead();
      fitHead(true);
    } else {
      const p = view[name] || view.closeup;
      camera.position.set(...p.pos);
      controls.target.set(...p.tgt);
      fitHead();
    }
    glide(from);
  }
  /** Moves the camera smoothly from where it was to the pose just set. */
  function glide(from) {
    const to = {pos: camera.position.clone(), tgt: controls.target.clone()}, seen = renderer.domElement.clientWidth > 0;
    if (!shownOnce || !seen || calm.matches || from.pos.distanceTo(to.pos) < 1) { fly = null; shownOnce = shownOnce || seen; controls.update(); return; }
    const a = from.pos.clone().sub(from.tgt), b = to.pos.clone().sub(to.tgt);
    fly = {k: 0, t0: from.tgt, t1: to.tgt, r0: a.length(), r1: b.length(), d0: a.normalize(), d1: b.normalize(), turn: new THREE.Quaternion().setFromUnitVectors(a, b)};
    camera.position.copy(from.pos); controls.target.copy(from.tgt); controls.update();
  }
  function flyStep(dt) {
    fly.k = Math.min(1, fly.k + dt / .85);
    const e = fly.k < .5 ? 4 * fly.k ** 3 : 1 - (2 - 2 * fly.k) ** 3 / 2, q = new THREE.Quaternion().slerp(fly.turn, e);
    controls.target.lerpVectors(fly.t0, fly.t1, e);
    camera.position.copy(fly.d0).applyQuaternion(q).multiplyScalar(fly.r0 + (fly.r1 - fly.r0) * e).add(controls.target);
    if (fly.k >= 1) fly = null;
    dirty = true;
  }
  const clampUnit = v => Math.max(0, Math.min(1, v));

  /** Open or closed, whole head or one bar, according to the view. */
  let drawerOut = false;
  function poseHead() {
    if (!head.ready) return;
    slideOpen(lastPreset === 'closeup' && !exploded && !splitView && !drawerOut, exploded || Boolean(splitView));
    head.setPose({only: splitView === 'bar' ? 'bar' : '', sinks: showSink, mount: Boolean(rigState.showFrame) || splitView === 'mount'});
    if (!splitView && !exploded) head.anim.explode.to = 0;
    applySectionClipping(); shadows();
  }

  let showSink = true, showMap = true, overlay = null;
  function setSink(on) {
    if (showSink !== on) stage.dissolve(.3);
    dirty = true;
    showSink = on;
    if (isHead(design)) { poseHead(); return; }
    cad.traverse(o => { if (o.userData.rear) o.visible = on; });
    ductGhost.visible = !splitView && mode === 'thermal' && design?.sink === 'duct' && on;
    showBlower(); applySectionClipping();
  }
  function setMap(on) {
    dirty = true;
    showMap = on;
    irr.visible = mode === 'optics' && rigShown() && on && lit;
  }

  function clear(g) {
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse?.(o => { if (o.geometry) o.geometry.dispose(); });
    }
  }

  let assemble, lit = true;
  function loadHead(kind) {
    const h = headSet[kind]; if (h.asked) return; h.asked = true;
    h.load().then(lib => {
      lib.onTexture.add(() => changed());
      if (isHead(design) && head === h) { if (shownOnce) stage.dissolve(.4); buildCad(design); }
      for (const f of readyListeners) f();
    }).catch(e => { h.asked = false; host.insertAdjacentText('beforeend', 'UV head model could not be loaded'); console.error(e); });
  }
  loadHead('rodbox');
  /** The drawer contact: the light is on only while both drawers are in. */
  for (const h of Object.values(headSet)) h.onLight(on => { if (h !== head) return; lit = on; if (on) strike(); setMode(mode); lightListener?.(on); });
  let lightListener = null; const readyListeners = [];
  getBar().then(fn => {
    assemble = fn;
    if (design) buildCad(design);
  }).catch(e => {
    host.insertAdjacentText('beforeend', e.message);
    console.error(e);
  });

  const showBlower = () => { blower.visible = rigShown() && showSink && !isHead(design); };
  function rebuildDuctGhost(d) {
    for (const c of [...blower.children]) disposeBar(c);
    if (d?.sink === 'duct') { const run = blowerRun(d); weld(run, partsOf(run), {name: 'Blower_Weld'}); blower.add(run); } showBlower();
    for (const c of [...ductGhost.children]) {
      ductGhost.remove(c);
      c.traverse?.(o => {
        if (o.userData?.ownGeo) o.geometry?.dispose();
        for (const m of [o.material].flat()) m?.dispose?.();
      });
    }
    if (!assemble || !d || d.sink !== 'duct') {
      ductGhost.visible = false;
      return;
    }
    const shroudMat = new THREE.MeshStandardMaterial({
      color: 0x8cc8e8, transparent: true, opacity: 0.22,
      roughness: 0.35, metalness: 0.25, depthWrite: false, side: THREE.DoubleSide,
    });
    const hoseGhostMat = new THREE.MeshStandardMaterial({
      color: 0x3b485b, transparent: true, opacity: 0.58,
      roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide,
    });
    const edgeMat = new THREE.LineBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.34});
    for (const k of ['A', 'B']) {
      const src = assemble(d, 0);
      const grp = new THREE.Group();
      grp.matrixAutoUpdate = false;
      grp.matrix.copy(barMatrix(d, k)).multiply(new THREE.Matrix4().makeScale(1, 1, -1));
      src.traverse(o => {
        if (!o.isMesh) return;
        const isShell = /^(duct_top|plenum)/.test(o.name);
        const isHose = Boolean(o.userData?.ductPart);
        if (!isShell && !isHose) return;
        const geo = o.geometry.clone();
        const m = new THREE.Mesh(geo, (isShell ? shroudMat : hoseGhostMat).clone());
        m.position.copy(o.position);
        m.quaternion.copy(o.quaternion);
        m.scale.copy(o.scale);
        m.userData.ownGeo = true;
        m.renderOrder = isShell ? 8 : 7;
        grp.add(m);
        if (isShell) {
          const eg = new THREE.EdgesGeometry(geo, 24);
          const ed = new THREE.LineSegments(eg, edgeMat.clone());
          ed.position.copy(o.position);
          ed.quaternion.copy(o.quaternion);
          ed.scale.copy(o.scale);
          ed.userData.ownGeo = true;
          ed.renderOrder = 9;
          grp.add(ed);
        }
      });
      disposeBar(src);
      ductGhost.add(grp);
    }
    shroudMat.dispose();
    hoseGhostMat.dispose();
    edgeMat.dispose();
    ductGhost.visible = !splitView && mode === 'thermal' && showSink;
  }

  let builtFor = '', shownDesign = '';
  function buildCad(d) {
    dirty = true;
    // room temperature, current and air are numbers of the calculation: the parts stay as they are
    const {ambient, current, fanSpeed, hoseLength, airQ, safe, ...shape} = d, key = JSON.stringify([shape, splitView, exploded]);
    if (!isHead(d) && key === builtFor && cad.children.length) return;
    builtFor = isHead(d) ? '' : key;
    irr.visible = false;
    for (const child of [...cad.children]) disposeBar(child);
    clear(ko);
    syncRigPosition(d);
    if (isHead(d) && headSet[d.optic] !== head) { head.root.visible = false; head = headSet[d.optic]; headHeat = null; }
    // the light contact of the chosen head counts; the B01 bar has none, its light is always on
    const on = !isHead(d) || !head.ready || head.lightOn(); if (on !== lit) { lit = on; lightListener?.(on); }
    head.root.visible = isHead(d);
    if (isHead(d)) {
      for (const child of [...adapter.children]) disposeBar(child);
      rebuildDuctGhost(null);
      loadHead(d.optic); head.build(d.nLed, d.led);
      poseHead(); buildKeepout(); setMode(mode);
      return;
    }
    if (!assemble) return;
    if(splitView){
      inspector.build(assemble,d,splitView);
      inspector.spacing(splitGap,heatOn);fitHead();
    }
    for (const child of [...adapter.children]) disposeBar(child);
    if(Math.abs(d.L-34)<.001 && Math.abs(d.hFlour)<.001)adapter.add(assemble(d,0,true));
    for (const k of (exploded ? ['A'] : ['A', 'B'])) {
      const part = assemble(d, exploded ? 1 : 0);
      // Clone materials per cad build so clipping planes never leak across instances
      part.traverse(o => {
        if (!o.isMesh || !o.material) return;
        o.material = o.material.clone();
        o.userData.ownMaterial = true;
      });
      part.matrixAutoUpdate = false;
      part.matrix.copy(barMatrix(d, k)).multiply(new THREE.Matrix4().makeScale(1, 1, -1));
      cad.add(part);
      // one bar in two meshes: the bar, and the cooler that can be taken away
      part.updateMatrixWorld(true); [...partsOf(part)].forEach((o, i) => { const l = o.material.userData.look; if (l) o.material.userData.look = {...l, uPart: {value: i % 7}}; });
      const solid = partsOf(part).filter(o => o.material.name !== 'die');
      for (const rear of [false, true]) { const w = weld(part, solid.filter(o => Boolean(o.userData.rear) === rear), {name: rear ? 'Cooler_weld' : 'Bar_weld', material: cadMaterial}); if (w) w.userData.rear = rear; }
    }
    rebuildDuctGhost(d);
    cad.traverse(o => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = !o.material.transparent; } });
    shadows();
    setSink(showSink);
    buildKeepout();
  }

  /** Camera keep-out wedge |Y| < 1.5 + 0.06 Z. */
  function buildKeepout() {
    const kz = isHead(design) ? {rodfan: 99, rodbox: 94, rodwater: 81}[design.optic] ?? 186 : 90, kx = 34;
    const verts = new Float32Array([
      -kx, 0, -1.5, kx, 0, -1.5, kx, 0, 1.5, -kx, 0, 1.5,
      -kx, kz, -(1.5 + 0.06 * kz), kx, kz, -(1.5 + 0.06 * kz), kx, kz, 1.5 + 0.06 * kz, -kx, kz, 1.5 + 0.06 * kz]);
    const kg = new THREE.BufferGeometry();
    kg.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    kg.setIndex([0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 4, 5, 6, 4, 6, 7]);
    ko.add(new THREE.Mesh(kg, new THREE.MeshBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.045, side: THREE.DoubleSide, depthWrite: false})));
    ko.add(new THREE.LineSegments(new THREE.EdgesGeometry(kg), new THREE.LineBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: 0.35})));
  }

  const flow = {value: 0}, flowOn = {value: 1}, gain = {value: 1};      // running light: time in s, on / off, brightness while it comes up
  /** The light comes up softly instead of jumping on. */
  const strike = () => { gain.value = calm.matches ? 1 : 0; head.setGlow(gain.value); };
  /** Rays from the trace in the bar frame. Bright pulses run along every ray from the LED to the flour. */
  function setRays(paths, d, {show = true, spill = true, maxRays = 400, smooth = false, uniform = false} = {}) {
    dirty = true; stage.regroup();
    if (paths && show && !rays.children.length) strike();
    for (const m of new Set(rays.children.map(c => c.material))) m.dispose();
    clear(rays);
    if (!show || !paths) return;
    if (smooth) {
      const mesh = densityMesh(paths, d, spill, {flow, flowOn, gain, haze: hazeGain});
      if (mesh) { rays.add(mesh); glowPlanes(cutLight); dusty(); }
      return;
    }
    if (uniform) {
      const buckets = Array.from({length: d.nLed}, () => []);
      for (const path of paths) {
        const bin = Math.max(0, Math.min(d.nLed - 1, Math.floor((path.pts[0][0] / (2 * d.xm) + 0.5) * d.nLed)));
        buckets[bin].push(path);
      }
      paths = [];
      for (let i = 0; i < Math.max(...buckets.map(b => b.length)); i++)
        for (const b of buckets) if (b[i]) paths.push(b[i]);
    }
    const bundle = rayBundle(paths, d, {spill, maxRays, flow, flowOn, gain});
    if (!bundle) return;
    for (const bar of (d.bars === 2 ? ['A', 'B'] : ['A'])) {
      const l = new THREE.Mesh(bundle.geometry, bundle.material);
      l.matrixAutoUpdate = false; l.matrix.copy(barMatrix(d, bar)); l.frustumCulled = false; l.renderOrder = 5;
      rays.add(l);
    }
    glowPlanes(cutLight);
  }

  /** Light on the flour in the colours of the 2D map. hits: 'uv' or 'nir' for counted rays instead of W/cm². Where there is little light the flour stays as it is. */
  const HITS = {uv: [[76, 70, 128], [158, 122, 255], [240, 230, 255]], nir: [[107, 53, 44], [255, 120, 80], [255, 216, 168]]};
  function setIrradiance(head, nx, ny, maxV, hits = '') {
    dirty = true;
    irrCanvas.width = nx;
    irrCanvas.height = ny;
    const ctx = irrCanvas.getContext('2d'), img = ctx.createImageData(nx, ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const v = Math.max(0, head[iy * nx + ix] / maxV), q = 2 * Math.sqrt(Math.min(1, v)), k = Math.min(1, q | 0), a = Math.min(1, v / .30);
      const [r, g, b] = hits ? HITS[hits][k].map((c, i) => c + (HITS[hits][k + 1][i] - c) * (q - k)) : inferno(Math.sqrt(v) * 0.98 + 0.02);
      const o = ((ny - 1 - iy) * nx + ix) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b;
      img.data[o + 3] = v <= 0 ? 0 : Math.round(255 * (hits ? .45 + .5 * Math.sqrt(v) : .95 * a * a * (3 - 2 * a)));
    }
    ctx.putImageData(img, 0, 0);
    irrTex.needsUpdate = true;
    setMap(showMap);
  }

  /** Heat surface: one geometry in the bar frame, drawn four times (two bars, two halves). */
  function setHeatModel(info, nodeOf, mat, nodeU, nodeW, plateT, d) {
    heatState = {info, nodeOf, mat, nodeU, nodeW, plateT, d, T: null, lo: 25, hi: 130};
    rebuildHeat();
  }
  function makeHeatGeo(s) {
    const geo = new THREE.BufferGeometry();
    const nF = s.n, pos = s.pos, idx = new Uint32Array(nF * 6), own = new Float32Array(nF * 8); let plate = nF;
    for (let f = 0; f < nF; f++) { const b = f * 4; idx.set([b, b + 1, b + 2, b, b + 2, b + 3], f * 6); if (s.plateFrom !== undefined && f >= s.plateFrom) { plate = Math.min(plate, f); for (let k = 0; k < 4; k++) own[f * 8 + 2 * k + 1] = 1; } }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('own', new THREE.BufferAttribute(own, 2)); geo.userData.plate = plate;
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.userData.node = s.node; geo.userData.mat = s.mat;
    return geo;
  }
  // the solved cells give the colour everywhere, smoothly; the side plate at the end of the bar is solved on its own and keeps its value per face
  const volume = createHeatVolume(), heatMat = heatSurface(volume.uniforms, volume.glsl + /* glsl */`
    float level(vec3 p, vec3 n) { if (abs(p.x) > xEnd - .02 && vOwn.y > .5) return vOwn.x; return solved(p - vOwnN * cell * .45, 0); }`,
    {vary: 'varying vec2 vOwn; varying vec3 vOwnN;', body: 'vOwn = own; vOwnN = normal;', head: 'attribute vec2 own;'});
  /** Cut of the heat view across the line at an LED, for the B01 bar. */
  const slicePlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  function rebuildHeat() {
    dirty = true;
    clear(heat);
    if (!heatState) return;
    const {info, nodeOf, mat, nodeU, nodeW, plateT, d} = heatState;
    const geo = heatState.geo = makeHeatGeo(voxelSurface(info, nodeOf, mat, {withPlate: true, nodeU, nodeW, plateT}));
    for (const bar of (d.bars === 2 ? ['A', 'B'] : ['A'])) for (const mx of [false, true]) {
      const mesh = new THREE.Mesh(geo, heatMat);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(barMatrix(d, bar, mx));
      heat.add(mesh);
    }
    if (heatState.T) colorHeat(heatState.T, heatState.lo, heatState.hi, heatState.tj);
    applySectionClipping();
  }
  function colorHeat(T, lo, hi, tj) {
    dirty = true;
    if (!heatState) return;
    heatState.T = T; heatState.lo = lo; heatState.hi = hi;
    heatState.tj=tj;
    if(splitView)inspector.paint(mode==='thermal'?heatState:null,lut);
    volume.show(heatState);
    const {node, plate} = heatState.geo.userData, own = heatState.geo.attributes.own;      // the plate at the end of the bar
    for (let f = plate; f < node.length; f++) { const v = Math.max(0, Math.min(1, (T[node[f]] - lo) / Math.max(1e-6, hi - lo))); for (let k = 0; k < 4; k++) own.array[f * 8 + 2 * k] = v; }
    if (plate < node.length) { own.addUpdateRange(plate * 8, (node.length - plate) * 8); own.needsUpdate = true; }
    changed();
  }
  /** Colours of the new head at one moment. */
  let headHeat = null;
  function recolorHead() {
    if (!headHeat || !isHead(design) || mode !== 'thermal') return;
    head.paintHeat(...headHeat); changed();
  }
  function setCut(on, xCut) {
    const soft = clip.on !== on && mode === 'thermal'; if (soft) stage.dissolve(.3); clip = {on}; if (Number.isFinite(xCut)) slicePlane.constant = xCut;
    applySectionClipping();
  }

  function setMode(m) {
    dirty = true;
    mode = m;
    const isNew = isHead(design);
    heat.visible = !splitView && m === 'thermal' && !isNew;
    rigGroup.visible = rigShown();
    railPiece.visible = isNew && splitView === 'mount';
    head.root.visible = isNew;
    if (isNew) { head.setHeat(m === 'thermal' && (!splitView || heatOn)); head.setGlow(lit ? gain.value : 0); }
    adapter.visible = rigGroup.visible && Boolean(rigState.showFrame); showBlower();
    if(splitView)inspector.paint(m==='thermal'?heatState:null,lut);
    ductGhost.visible = !splitView && m === 'thermal' && design?.sink === 'duct' && showSink;
    cad.visible = !splitView && m !== 'thermal' && !isNew;
    rays.visible = rigShown() && m === 'optics' && lit;
    setMap(showMap);
    ko.visible = !splitView && m === 'optics' && koOn;
    applySectionClipping();
  }
  let koOn = false;
  function setKeepout(v) {
    dirty = true;
    koOn = v;
    ko.visible = v && mode === 'optics';
  }

  function attach(newHost) {
    if (renderer.domElement.parentElement !== newHost) newHost.prepend(renderer.domElement);
    resize();
  }
  function fitHead(reset=false) {
    const h = renderer.domElement.parentElement;
    if (!h?.clientWidth || !h?.clientHeight) return;
    const w = h.clientWidth, ht = h.clientHeight;
    // asked for in the middle of a flight: the end of the flight counts, or the view would keep a direction nobody chose
    if (fly && !reset) { controls.target.copy(fly.t1); camera.position.copy(fly.t1).addScaledVector(fly.d1, fly.r1); }
    if (isHead(design)) { fitView(w, ht, reset); return; }
    const wide = w - leftGoal;                               // what the panel at the left leaves free
    if(splitView){inspector.fit(camera,controls,Math.max(.24,(wide-dockSpace(wide))/w),reset);return}
    const space = wide > 742 ? Math.min(rightDockPx, wide * 0.42) : 0;
    const isDuct = design?.sink === 'duct';
    const radius = lastPreset === 'overview'
      ? (isDuct ? 264 : 222)
      : lastPreset === 'service'
        ? 188
        : (isDuct ? 176 : (design?.hs.finH > 40 ? 162 : 146));
    const dist = Math.max(
      new THREE.Vector3(...view[lastPreset].pos).distanceTo(controls.target),
      radius / (2 * Math.tan(camera.fov * Math.PI / 360) * Math.max(0.45, (wide - space) / ht))
    );
    camera.position.sub(controls.target).setLength(dist).add(controls.target);
  }
  /** Width taken by the open window on the right. */
  const dockSpace = w => w > 560 ? Math.min(rightDockPx + 14, w * .5) : 0;
  /** Frames the new head: everything that belongs to the view fits beside the window on the right. */
  function fitView(w, ht, reset) {
    const name = splitView === 'mount' ? 'mount' : splitView === 'bar' || exploded ? 'service' : drawerOut ? 'drawer' : lastPreset, views = viewsOf(design), v = views[name] || views.closeup;
    let box;
    if (v.box) { const b = name === 'overview' && !showSink ? [[-70, 0, -46], [70, {rodfan: 97, rodbox: 90, rodwater: 80}[design.optic] ?? 136, 46]] : v.box; box = new THREE.Box3(new THREE.Vector3(...b[0]), new THREE.Vector3(...b[1])); }
    else {                                                   // the bar at full spread
      box = new THREE.Box3(); const t = new THREE.Box3(), k = splitView ? splitGap / 8 : 1;
      for (const {u} of head.parts) if (u.explode && u.bar !== 'N') { const e = u.explode, g = u.geo.boundingBox; t.min.set(g.min.x + e.x * k, g.min.z + e.z * k, -(g.max.y + e.y * k)); t.max.set(g.max.x + e.x * k, g.max.z + e.z * k, -(g.min.y + e.y * k)); box.union(t); }
      if (box.isEmpty()) return;
    }
    const dir = reset ? new THREE.Vector3(...v.dir).normalize() : camera.position.clone().sub(controls.target).normalize();
    box.getCenter(controls.target);
    camera.position.copy(controls.target).add(dir); camera.lookAt(controls.target);
    const inv = camera.quaternion.clone().invert(), tan = Math.tan(camera.fov * Math.PI / 360), free = Math.max(.24, (w - leftGoal - dockSpace(w - leftGoal)) / w), p = new THREE.Vector3();
    let dist = 0;
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      p.set(x, y, z).sub(controls.target).applyQuaternion(inv);
      dist = Math.max(dist, p.z + Math.max(Math.abs(p.y) / .88, Math.abs(p.x) / (camera.aspect * free) / .90) / tan);
    }
    camera.position.copy(controls.target).addScaledVector(dir, dist);
  }
  // The middle of the picture sits between the panel at the left and the open window at the right. Both glide.
  let leftInset = 0, leftGoal = 0, dockNow = 0, stageW = 800, stageH = 600;
  const dockGoal = () => { const wide = stageW - leftGoal; return !(rightDockPx > 0) || wide <= (isHead(design) || splitView ? 560 : 742) ? 0 : isHead(design) || splitView ? dockSpace(wide) / 2 : Math.min(wide * .13, rightDockPx * .36); };
  function applyOffset() {
    const shift = dockNow - leftInset / 2;
    if (Math.abs(shift) > .3) camera.setViewOffset(stageW, stageH, shift, 0, stageW, stageH);
    else { camera.clearViewOffset(); camera.aspect = stageW / stageH; }
    camera.updateProjectionMatrix();
    clipPanel(); stage.setInset(leftInset);
    dirty = true;
  }
  /** Nothing is drawn under the panel at the left. */
  function clipPanel() { if (shooting) { renderer.setScissorTest(false); return; } renderer.setScissor(Math.floor(leftInset), 0, stageW, stageH); renderer.setScissorTest(leftInset > .5); }
  /** Width in px that the panel covers: now, and when it has stopped moving. */
  function setLeftInset(now, goal = now, still = false) {
    const turned = Math.abs(goal - leftGoal) > .5;
    if (!turned && Math.abs(now - leftInset) < .05) return;
    leftInset = now; leftGoal = goal;
    if (still) dockNow = dockGoal();
    applyOffset();
    if (turned && !manual) reFit(still);
  }
  function reFit(still = false) {
    const from = {pos: camera.position.clone(), tgt: controls.target.clone()};
    fitHead();
    if (still) fly = null; else glide(from);
  }
  let lastSize = '';
  function resize() {
    dirty = true;
    const h = renderer.domElement.parentElement;
    if (!h) return;
    const w = h.clientWidth || 800, ht = h.clientHeight || 600, size = [w, ht, window.devicePixelRatio, h.id].join();
    if (size === lastSize) { applyOffset(); return; }        // nothing to rebuild
    lastSize = size;
    renderer.setSize(w, ht, false);
    stageW = w; stageH = ht;
    camera.aspect = w / ht;
    dockNow = dockGoal();
    stage.resize(w, ht, leftInset); backdrop.uniforms.aspect.value = w / ht;
    applyOffset();
    if (splitView && !manual) fitHead(); else if (!manual && design) reFit(!shownOnce);      // another shape of the window: the view that was chosen still has to fit
    if (h.clientWidth && h.clientHeight && !document.hidden) { stage.draw(0, false); dirty = false; }
  }
  function setRightDockWidth(px) {
    const next = Math.max(0, Number(px) || 0);
    if (Math.abs(next - rightDockPx) < 4) return;
    rightDockPx = next;
    dirty = true;
    if (!manual) reFit(!shownOnce);
  }

  preset('closeup');
  const observer = new ResizeObserver(() => { const was = lastSize; resize(); if (lastSize !== was && !manual) { fitHead(); fly = null; } });
  controls.addEventListener('start', () => { manual = true; fly = null; if (controls.autoRotate) setTurn(false); });
  let turnListener = null;
  function setTurn(on) { controls.autoRotate = on; controls.autoRotateSpeed = 1.4; if (on) manual = true; dirty = true; turnListener?.(on); }
  observer.observe(host);
  observer.observe(document.getElementById('thermal-viewport-stage'));
  controls.addEventListener('change', () => { dirty = true;inspector.hideTip(); });
  renderer.domElement.addEventListener('pointermove',e=>{if(isHead(design))nameSoon(e);else if(splitView)inspector.identify(e,camera)});
  renderer.domElement.addEventListener('pointerleave',()=>{inspector.hideTip();hideName()});
  renderer.domElement.addEventListener('pointerdown',hideName);
  /* Name of the part under the pointer */
  const tag = document.createElement('div'); tag.className = 'part-tag'; tag.hidden = true;
  let nameEvent = null;
  function hideName() { nameEvent = null; if (!tag.hidden) tag.hidden = true; if (marked) mark(null); }
  let marked = null;
  const halo = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, clipping: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    vertexShader: '#include <clipping_planes_pars_vertex>\nvarying vec3 n, v; void main() { vec4 mvPosition = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; v = mvPosition.xyz; gl_Position = projectionMatrix * mvPosition;\n#include <clipping_planes_vertex>\n}',
    fragmentShader: '#include <clipping_planes_pars_fragment>\nvarying vec3 n, v; void main() {\n#include <clipping_planes_fragment>\n float e = 1. - abs(dot(normalize(n), normalize(v))); gl_FragColor = vec4(.50, .66, 1., .13 + .62 * e * e * e); }'}));
  halo.name = 'Part_under_the_pointer'; halo.visible = false; halo.matrixAutoUpdate = false; halo.frustumCulled = false; halo.renderOrder = 12; halo.userData.stage = 'glow'; halo.raycast = () => {}; scene.add(halo);
  function mark(m) {
    if (marked === m) return;
    marked = m; halo.visible = Boolean(m) && !m.userData.unit.mat.endsWith('_chip');
    if (halo.visible) { halo.geometry = m.geometry; m.updateWorldMatrix(true, false); halo.matrix.copy(m.matrixWorld); halo.matrixWorldNeedsUpdate = true; const c = cutPlane(); cutMaterial(halo.material, c ? [c] : []); }
    dirty = true;
  }
  function nameSoon(e) { if (e.buttons || sec.picking || draggingArrow || e.pointerType === 'touch') { hideName(); return; } if (!nameEvent) requestAnimationFrame(namePart); nameEvent = e; }
  function namePart() {
    const e = nameEvent; nameEvent = null; if (!e || !head.root.visible) return;
    setPointerFromEvent(e); raycaster.setFromCamera(pointer, camera);
    const cut = cutPlane(), hit = raycaster.intersectObject(head.root, true).find(h => h.object.visible && h.object.userData.unit && (!cut || cut.distanceToPoint(h.point) > -.1));
    const host = renderer.domElement.parentElement; if (tag.parentElement !== host) host.append(tag);
    mark(hit?.object || null); tag.hidden = !hit; if (!hit) return;
    const r = renderer.domElement.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    tag.textContent = hit.object.userData.label;
    tag.style.left = Math.max(6, Math.min(x + 16, r.width - tag.offsetWidth - 6)) + 'px'; tag.style.top = Math.max(8, y - 34) + 'px';
  }
  renderer.domElement.addEventListener('webglcontextrestored', () => { stage.renew(); irrTex.needsUpdate = true; dirty = true; });

  /**
   * A head that comes apart is seen from below, away from the lamps. The whole studio turns with it towards the viewer: 0 as always, 1 turned.
   */
  const upright = U.uFrame.value.clone(), keyDir = sun.dir.clone(), turned = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(.79, -.10, -.61).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 100 * Math.PI / 180)), tq = new THREE.Quaternion(), tm = new THREE.Matrix4(), t3 = new THREE.Matrix3();
  let studioTurn = 0;
  function turnStudio(k) {
    if (Math.abs(k - studioTurn) < 1e-4) return; studioTurn = k; tq.identity().slerp(turned, k * k * (3 - 2 * k));
    t3.setFromMatrix4(tm.makeRotationFromQuaternion(tq)).transpose(); U.uFrame.value.multiplyMatrices(upright, t3); stage.setSun(keyDir.clone().applyQuaternion(tq)); dirty = true;
    U.uEnvGain.value = .84 * (1 - .24 * k); U.uSunColor.value.copy(sun.color).multiplyScalar(1 - .18 * k);      // the lamps are closer to what is seen: less of them, or black parts look grey
  }
  let lastFrameMs = 0, wasAt = {explode: 0, drawer: 0}, lastCut = null, quiet = false;
  /** The cut face follows when the head closes for the exploded view or opens again. */
  function refreshCut() { const c = cutPlane(); if (c === lastCut && c) return; lastCut = c; applySectionClipping(); }
  /* ---------------- High Rendering: a second, richer picture (js/high.js) */
  let shooting = false, dustOn = false; const hazeGain = {value: 1};
  /** Everything bright close to the parts: the line on the flour and the rows of LEDs light their surroundings and are mirrored in metal. */
  function brightThings() {
    if (!design || !lit || mode !== 'optics' || splitView || exploded) return [];
    const nir = design.led === 'nir', k = gain.value, V = (x, y, z) => new THREE.Vector3(x, y, z), colour = (c, f) => new THREE.Color(c).multiplyScalar(f * k), X = V(1, 0, 0);
    const out = [{at: V(0, (design.hFlour || 0) + .8, 0), u: V(Math.min(rigState.belt_width_mm / 2, 25), 0, 0), w: V(0, 0, -2), colour: nir ? colour('#ff3a1c', 2.6) : colour('#5f78ff', 6)}];
    for (const b of design.bars === 2 ? ['A', 'B'] : ['A']) { const m = barMatrix(design, b), way = V(0, 0, 1).transformDirection(m); out.push({at: V(0, 0, 1.5).applyMatrix4(m), u: V(25.2, 0, 0), w: way.clone().cross(X).multiplyScalar(.7), colour: nir ? colour('#ff4a26', 9) : colour('#8a5cff', 15)}); }
    return out;
  }
  let addDust = null;
  /** Dust in the light and more threads of air, for High Rendering. */
  function dusty() { for (const v of rays.children) { const d = v.getObjectByName('Dust'); if (addDust && dustOn && v.material.uniforms?.density && !d) { addDust(v); stage.regroup(); } else if (d && !dustOn) { d.removeFromParent(); d.geometry.dispose(); d.material.dispose(); } } for (const h of Object.values(headSet)) h.air.rich = dustOn; }
  /** Programs for everything that can be seen, built in the background. */
  function buildPrograms() {
    const unseen = []; scene.traverse(o => { if (!o.isMesh) return; let q = o; while (q && q.visible) q = q.parent; if (q || o.userData.welded) unseen.push(o); });
    for (const o of unseen) o.isMesh = false; const built = renderer.compileAsync(scene, camera).catch(() => {}); for (const o of unseen) o.isMesh = true; return built;
  }
  /** What the Studio menu chose for this view (js/studio/view.js). While the view is hidden the change waits. */
  let studioLate = null; const seen = () => window.frameElement?.hidden !== true;
  const studioView = createStudioView({renderer, camera, stage, up: 'y', flour: {light: flourLight, z: () => rigGroup.visible ? design?.hFlour || 0 : -1e5, rect: () => { const w = rigState.belt_width_mm / 2, off = flourLight.box[1]; return [-w, off + 10, w, off + 570]; }}, bench: {light: benchLight, z: () => bench.position.y, mesh: bench}, backdrop,
    areas: brightThings, bloom: () => mode === 'thermal' && (!splitView || heatOn) ? 0 : .055, exact: () => mode === 'thermal' && (!splitView || heatOn) || irr.visible, plane: cutPlane, programs: buildPrograms, dirty: () => { dirty = true; }, focus: () => camera.position.distanceTo(controls.target),
    light(l, dir) { sun.color.setRGB(...l.sun.colour); sun.spread = l.sun.spread; sun.blur = 1.3 * l.sun.spread / .135; keyDir.copy(dir).applyQuaternion(tq.clone().invert()); const k = studioTurn; studioTurn = -1; turnStudio(k); },
    more(s) { if (s && !addDust) import('./dust.js').then(m => { addDust = m.addDust; dusty(); }); dustOn = Boolean(s?.dust); hazeGain.value = s ? s.haze : 1; SLICES.value = s ? 96 : 40; COVER.value = s ? 0 : 1; dusty(); dirty = true; },
    frame: () => [Math.max(60, stageW - leftGoal), stageH, Math.min(2, window.devicePixelRatio || 1)],
    shoot(on, W, H) {
      if (on) { shooting = true; renderer.setScissorTest(false); camera.clearViewOffset(); renderer.setSize(W, H, false); stage.resize(W, H, 0, 1); backdrop.uniforms.aspect.value = W / H; camera.aspect = W / H; camera.updateProjectionMatrix(); }
      else { shooting = false; lastSize = ''; resize(); shadows(); }
    }});
  function setStudio(s, o) { if (!seen()) { studioLate = [s, o]; return Promise.resolve(); } return studioView.apply(s, o); }
  let hiddenFor = 0, airVolume = null, warmed = false; const beats = new Set();
  function loop(now) {
    if (shooting) { lastFrameMs = 0; requestAnimationFrame(loop); return; }
    if (window.frameElement?.hidden !== true && document.body.clientWidth && !document.hidden) {
      if (hiddenFor < 0) resize(); hiddenFor = 0; if (studioLate) { const [s, o] = studioLate; studioLate = null; studioView.apply(s, o); }
      const dt = Math.min(.25, (now - (lastFrameMs || now)) / 1000);
      if (rigState.animated && !quiet && !splitView && !exploded && rigState.speed_mm_s > 0 && lastFrameMs) {
        beltTravelMm = (beltTravelMm + rigState.speed_mm_s * Math.min(.05, dt)) % 560;
        belt.update(rigState.belt_width_mm || 40, beltTravelMm, rigState.flour_pv_mm ?? 5);
        for (const r of rigRefs.rollers) r.rotation.x = -beltTravelMm / 23;
        dirty = true;
      }
      lastFrameMs = now;
      if (fly) flyStep(dt);
      wheel.step(dt);
      if (wheel.busy) dirty = true;
      const dock = dockGoal();
      if (dock !== dockNow) { dockNow = calm.matches || Math.abs(dock - dockNow) < .4 ? dock : dockNow + (dock - dockNow) * (1 - Math.exp(-8 * dt)); applyOffset(); }
      let sliding = false;
      if (rigHold && head.anim.explode.to === 0 && head.anim.explode.v <= dt * 1000 / head.anim.explode.ms) { stage.dissolve(.45); rigHold = false; head.anim.explode.v = 0; head.place(); slideOpen(lastPreset === 'closeup' && !drawerOut, true); setMode(mode); }      // all parts are back: now the machine around them
      if (head.root.visible && slideStep(dt)) { sliding = true; dirty = true; }
      const life = head.root.visible ? head.update(dt) : 0;
      if (life) {
        dirty = true; if (life > 1) stage.touch(life > 2);
        if (head.anim.explode.v !== wasAt.explode || head.anim.drawer.v !== wasAt.drawer) { wasAt = {explode: head.anim.explode.v, drawer: head.anim.drawer.v}; sliding = true; if (!headOpen() || wasAt.explode < .001) refreshCut(); }
      }
      turnStudio(apart() ? 1 : 0);                           // changes over together with the picture, never in sight
      if (rays.visible && flowOn.value && !calm.matches) { flow.value += dt; dirty = true; }
      if (gain.value < 1 && (rays.visible || irr.visible)) { gain.value = Math.min(1, gain.value + dt / .7); irrGain.value = gain.value; head.setGlow(gain.value); stage.touch(); dirty = true; }
      if (controls.autoRotate) dirty = true;
      controls.update(controls.autoRotate && !fly ? dt : 0);
      if (airVolume) airVolume.visible = !exploded && !splitView && !drawerOut; for (const f of beats) if (f(dt)) dirty = true;
      if (dirty || stage.busy) { dirty = false; stage.draw(dt, !sliding); }
      overlay?.();
    } else {
      lastFrameMs = 0;
      // another tab is open: after a moment the memory of the pictures is given back
      if (hiddenFor >= 0 && lastSize && (hiddenFor ||= now) && now - hiddenFor > ((navigator.deviceMemory ?? 8) >= 8 ? 20000 : 2500)) { hiddenFor = -1; lastSize = ''; renderer.setPixelRatio(1); renderer.setSize(2, 2, false); stage.sleep(); }
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  return {
    inspect,inspecting:()=>!!splitView,
    explode(on) {
      if (on && sec.active) setSectionActive(false);
      const back = !on && isHead(design) && head.anim.explode.v > .05; if (!back) stage.dissolve(.45);
      exploded = on; rigHold = back;
      if (isHead(design)) {
        drawerOut = false; head.animate('drawer', false, on);
        head.setSpread(1); poseHead(); head.animate('explode', on);
        setMode(mode); preset(on ? 'service' : 'closeup');
        return;
      }
      buildCad(design);
      setMode(mode);
      preset(on ? 'service' : 'closeup');
    },
    setDesign(d) {
      const look = JSON.stringify([d.led, d.optic, d.nLed, d.sink]); if (design && look !== shownDesign && !(isHead(d) && !headSet[d.optic].ready)) stage.dissolve(.4); shownDesign = look;
      design = d; buildCad(d); if (!manual) fitHead();
    },
    setRigState(next) { Object.assign(rigState, next || {}); applyRigState(false); },
    setOverlay(fn) { overlay = fn; },
    setMap, setSink,
    /** Pulls one glass drawer of the new head out, or pushes it back. */
    setDrawer(on) {
      if (!isHead(design)) return;
      drawerOut = on; if (on && sec.active) setSectionActive(false);
      poseHead(); head.animate('drawer', on); preset(on ? 'drawer' : 'closeup');
    },
    drawerOut: () => drawerOut,
    onLight(fn) { lightListener = fn; },
    onReady(fn) { readyListeners.push(fn); if (head.ready) fn(); },
    headReady: () => head.ready,
    setStudio, studio: studioView, isHigh: () => Boolean(studioView.high),
    /** The belt stands still, so nothing has to be drawn: processor and graphics chip of a laptop share one budget of power. */
    setQuiet(on) { quiet = on; },
    /** Solved air of the Simulation menu instead of the drawn threads. null: the threads come back. */
    setAirVolume(mesh) { if (airVolume) airVolume.removeFromParent(); airVolume = mesh; for (const h of Object.values(headSet)) { h.air.replaced = Boolean(mesh); h.showAir(); } if (mesh) head.root.add(mesh); stage.regroup(); dirty = true; },
    /** Way to the lamp in the frame of the head. */
    lampWay(v) { const d = U.uSunDir?.value ?? sun.dir; return v.set(d.x, -d.z, d.y).normalize(); },
    /** Ends a flight of the camera at once. */
    land() { if (fly) { controls.target.copy(fly.t1); camera.position.copy(fly.t1).addScaledVector(fly.d1, fly.r1); fly = null; } dockNow = dockGoal(); applyOffset(); controls.update(0); dirty = true; },
    /** One picture right now, for a change of the tab. */
    paint() { if (hiddenFor < 0) lastSize = ''; hiddenFor = 0; lastFrameMs = 0; if (studioLate) { const [s, o] = studioLate; studioLate = null; studioView.apply(s, o); } resize(); if (head.root.visible) head.update(0); if (stageW && stageH) { dirty = false; stage.draw(0, false); } },
    /** Builds everything the first picture needs while the page is still hidden. */
    async warm() { await Promise.all([buildPrograms(), stage.warm()]); warmed = true; }, get warmed() { return warmed || shownOnce; },
    /** f(seconds) before every picture. It returns true when something has to be drawn. */
    beat(f) { beats.add(f); return () => beats.delete(f); }, shown: () => seen(),
    setTurn, turning: () => controls.autoRotate, onTurn(fn) { turnListener = fn; },
    setFlow(on) { flowOn.value = on ? 1 : 0; dirty = true; },
    setAir(on) { for (const h of Object.values(headSet)) h.air.wanted = on; head.setHeat(mode === 'thermal' && (!splitView || heatOn)); dirty = true; },
    setHeadHeat(H) { head.setHeatModel(H); },
    colorHead(s, lo, hi) {
      headHeat = [s, lo, hi];
      head.setHeat(mode === 'thermal' && (!splitView || heatOn));
      recolorHead();
    },
    setRays, setIrradiance, setHeatModel, colorHeat, setCut, setMode, setKeepout, preset, attach, resize, setRightDockWidth, setLeftInset,
    // SolidWorks-style Section View API
    setSectionActive,
    setSectionPanelOpen,
    toggleSectionButton,
    startSectionPick,
    setSectionDepth,
    flipSection,
    setSectionAxis,
    setSectionGizmoVisible,
    onSectionChange(fn) { sec.onChange = fn; },
    hasHeat: () => isHead(design) ? head.ready : !!heatState,
    renderer, camera, controls, stage, three: scene,
    stats: () => ({...renderer.info.render, programs: renderer.info.programs.length, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, stage: stage.info()}),
  };
}
