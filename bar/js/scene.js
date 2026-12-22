/**
 * Three.js view of the light heads at the real KinoCam flour conveyor: the new UV head and the
 * earlier B01 bar (NIR station and comparison), with traced irradiance draped over the moving
 * flour bed, rays / volumetric density, camera keep-out, solved temperatures, and a
 * SolidWorks-style surface-pick Section View with interactive 3D depth drag.
 * three.x = X along the line, three.y = Z height above the belt, three.z = Y across the belt (mm).
 */
import {getBar, disposeBar} from './bar.js';
import {inspection} from './split.js';
import {createHeadView, OPEN_X} from './uvhead_scene.js';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {isHead, isFan} from './lens_config.js';
import {turbo, inferno} from './colormaps.js';
import {densityMesh} from './density.js';
import {voxelSurface} from './voxel_surface.js';
import {createBeltDetail} from '../../js/shaders.js';
import {smoothWheel} from '../../js/flight.js';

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

/** Lightweight Leica dark-studio PMREM environment (matches scene3d.js reflections). */
function createStudioEnv(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x16171d);
  const panel = (w, h, col, pos, look) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({color: col, side: THREE.DoubleSide})
    );
    m.position.set(...pos);
    m.lookAt(...look);
    envScene.add(m);
  };
  panel(12, 8, 0xf2f4f8, [0, 8, 2], [0, 0, 0]);
  panel(7, 5, 0xcbd5e8, [9, 4, 6], [0, 0, 0]);
  panel(7, 5, 0x7c8ca8, [-9, 3, -5], [0, 0, 0]);
  panel(10, 10, 0x1d1f26, [0, -6, 0], [0, 0, 0]);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt;
}

/** Studio dark bench floor matching Instrument tab backdrop. */
function makeBenchFloor() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(256, 256, 20, 256, 256, 256);
  g.addColorStop(0, '#2a2d36');
  g.addColorStop(0.55, '#1d1f26');
  g.addColorStop(1, '#14151a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(2.6, 2.6),
    new THREE.MeshStandardMaterial({map: tex, roughness: 0.92, metalness: 0.04})
  );
  m.position.set(0, 0.08, -0.083);
  m.receiveShadow = true;
  return m;
}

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
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: false, stencil: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x16161a);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.localClippingEnabled = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;                   // the belt moves inside its shader: redraw shadows only when a part moves
  renderer.domElement.className = 'three-host';
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const studioEnv = createStudioEnv(renderer);
  scene.environment = studioEnv.texture;
  scene.environmentIntensity = 0.85;

  let dirty = true;
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minDistance = 24; controls.maxDistance = 2600;
  const wheel = smoothWheel(renderer.domElement, camera, controls, () => { manual = true; fly = null; if (controls.autoRotate) setTurn(false); });

  // Leica studio 3-point lighting matching Instrument tab
  scene.add(new THREE.HemisphereLight(0xe4e9f5, 0x3b404c, 1.25));
  const key = new THREE.DirectionalLight(0xffffff, 2.15);
  key.position.set(140, 260, 120);
  key.castShadow = true;
  Object.assign(key.shadow.camera, {left: -230, right: 230, top: 250, bottom: -170, near: 40, far: 640});
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0006; key.shadow.normalBias = 0.35; key.shadow.radius = 4;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9ab8ff, 0.95);
  rim.position.set(-160, 110, -130);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xdce6f7, 0.55);
  fill.position.set(-80, 70, 160);
  scene.add(fill);

  const inspector=inspection(scene);
  let splitView='',splitGap=8,heatOn=true;
  const lut = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i++) lut.set(turbo(i / 255), i * 3);
  function inspect(kind,gap,show){
    const changed=kind!==splitView,refit=changed||gap!==splitGap;
    dirty=true;
    splitView=kind;heatOn=show;splitGap=gap;
    if(isHead(design)){
      if(changed){
        inspector.build(null,null,'');
        if(kind==='bar'){head.setSpread(gap/8);head.animate('explode',true)}
        else if(kind==='mount'){head.setSpread(1);head.anim.explode.v=head.anim.explode.to=0}
        poseHead();setMode(mode);manual=false;
        if(!kind){head.animate('explode',false);resize();preset('closeup');return}
      }
      if(!kind)return;
      if(kind==='bar')head.setSpread(gap/8);
      head.setHeat(mode==='thermal'&&show);shadows();
      if(refit){manual=false;if(changed){const from={pos:camera.position.clone(),tgt:controls.target.clone()};fitHead(true);glide(from)}else{fly=null;fitHead()}}
      return;
    }
    fly=null;
    if(changed){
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
  scene.add(adapter);
  const cad = new THREE.Group();
  const rays = new THREE.Group();
  const heat = new THREE.Group();
  const ductGhost = new THREE.Group();
  const ko = new THREE.Group();
  const stencilGroup = new THREE.Group();
  scene.add(cad, rays, heat, ductGhost, ko, stencilGroup);
  // the new UV head, and the same head with fans. Only the chosen one is loaded and shown
  const headSet = {rodlens: createHeadView('rodlens'), rodfan: createHeadView('rodfan')};
  let head = headSet.rodlens;
  for (const h of Object.values(headSet)) scene.add(h.root);
  // a piece of the 18 x 16 mm gantry rail for the mounting view
  const railPiece = new THREE.Mesh(new THREE.BoxGeometry(18, 16, 176), new THREE.MeshStandardMaterial({color: 0x9fb0c6, metalness: .45, roughness: .36}));
  railPiece.position.set(-100, 20, 0); railPiece.castShadow = railPiece.receiveShadow = true; railPiece.visible = false; scene.add(railPiece);
  const shadows = () => { renderer.shadowMap.needsUpdate = true; dirty = true; };

  /* ---------------- Real KinoCam Flour & Conveyor Setup ---------------- */
  // Coordinates inside rigGroup match scene3d.js (metres, Z-up, Station1_VIS at Y=0, Station2_NIR at Y=0.160).
  // Rotating X by -90 deg & scaling by 1000 maps (X_m, Y_m, Z_m) -> (X_mm, Z_up_mm, -Y_downstream_mm).
  const rigGroup = new THREE.Group();
  rigGroup.name = 'Flour_Conveyor_Setup';
  rigGroup.rotation.x = -Math.PI / 2;
  rigGroup.scale.setScalar(1000);
  scene.add(rigGroup);

  const benchFloor = makeBenchFloor();
  rigGroup.add(benchFloor);

  // Real animated 3D textured flour bed (identical shader & relief harmonics to Instrument tab)
  const belt = createBeltDetail(80, 560, 3);
  rigGroup.add(belt.mesh);

  // Flour-conforming 2D irradiance heatmap mesh (shares belt.bed uniform so it hugs 5 mm flour relief!)
  const irrCanvas = document.createElement('canvas');
  irrCanvas.width = 128;
  irrCanvas.height = 96;
  const irrTex = new THREE.CanvasTexture(irrCanvas);
  irrTex.colorSpace = THREE.SRGBColorSpace;
  const irrStation = {value: 0};
  const irrBeltHalf = {value: 19.7}, irrGain = {value: 1};
  const irrMat = new THREE.ShaderMaterial({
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
        if (c.a < 0.04) discard;
        gl_FragColor = c;
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const irr = new THREE.Mesh(new THREE.PlaneGeometry(64, 24, 64, 24), irrMat);
  irr.scale.setScalar(0.001);
  irr.renderOrder = 4;
  irr.visible = false;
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
  let otherPair = null;

  function applyRigState() {
    dirty = true;
    const w = rigState.belt_width_mm || 40;
    const h = rigState.height_mm || 230;
    const pv = rigState.flour_pv_mm ?? 5;
    belt.update(w, beltTravelMm, pv);
    irrBeltHalf.value = Math.max(4, w * 0.5 - 0.3);
    if (rigRefs.carriage) rigRefs.carriage.position.z = h * 0.001;
    for (const {o, i, travel, from, to} of rigRefs.morphs) {
      const val = travel ? h : w;
      o.morphTargetInfluences[i] = Math.max(0, Math.min(1, (val - from) / Math.max(1e-6, to - from)));
    }
    for (const o of rigRefs.spans) o.scale.x = w / 40;
    for (const [o, x] of rigRefs.rails) o.position.x = x + o.userData.rail * (w - 40) * 0.001 / 2;
    for (const o of rigRefs.rollers) o.rotation.x = -beltTravelMm / 23;
    adapter.visible = !splitView && !exploded && Boolean(rigState.showFrame);
    if (head.ready) head.setPose({mount: Boolean(rigState.showFrame)});
    shadows();
    for (const o of rigRefs.frameNodes) o.visible = Boolean(rigState.showFrame);
  }

  // Load real conveyor.glb + gantry.glb (browser-cached from Instrument tab)
  const gltfLoader = new GLTFLoader();
  const modelsBase = new URL('../../assets/models/', import.meta.url);
  Promise.all([
    gltfLoader.loadAsync(new URL('conveyor.glb', modelsBase).href).catch(() => null),
    gltfLoader.loadAsync(new URL('gantry.glb', modelsBase).href).catch(() => null),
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
      if (o === belt.mesh || o === irr || o === benchFloor) return;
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
    rigGroup.traverse(o => {
      if (!o.isMesh || o === irr) return;
      o.receiveShadow = true; o.castShadow = o.parent !== belt.mesh && o !== benchFloor;
      // Glass with transmission makes three.js draw the whole scene a second time in every frame, here for two small camera lenses.
      for (const m of [o.material].flat()) if (m.transmission > 0) { m.transmission = 0; m.transparent = true; m.opacity = .62; m.needsUpdate = true; }
    });
    applyRigState();
  });

  function syncRigPosition(d) {
    if (!d) return;
    const isNir = d.led === 'nir';
    rigGroup.position.set(0, d.hFlour || 0, isNir ? 160 : 0);
    irr.position.set(0, isNir ? 0.160 : 0, 0);
    irrStation.value = isNir ? 160 : 0;
    rigGroup.visible = !exploded && !splitView;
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

  // SolidWorks section cap plane (stencil-buffered solid CAD cut face)
  const hatch = (() => {                                   // thin lines at 45 degrees, as on a drawing
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 64, 64); x.strokeStyle = 'rgba(38,50,70,.34)'; x.lineWidth = 5;
    for (const o of [-64, 0, 64]) { x.beginPath(); x.moveTo(o - 8, 72); x.lineTo(o + 72, -8); x.stroke(); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(128, 128); t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const capMat = new THREE.MeshStandardMaterial({
    color: 0x8fa1b8, map: hatch,
    roughness: 0.52,
    metalness: 0.22,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilRef: 0,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.ZeroStencilOp,
    stencilZFail: THREE.ZeroStencilOp,
    stencilZPass: THREE.ZeroStencilOp,
  });
  const capMesh = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), capMat);
  capMesh.renderOrder = 6;
  capMesh.visible = false;
  scene.add(capMesh);

  // Stencil writer materials (positive-det and mirrored negative-det variants)
  function makeStencilMats(flipWinding) {
    const base = {
      depthWrite: false,
      depthTest: false,
      colorWrite: false,
      stencilWrite: true,
      stencilFunc: THREE.AlwaysStencilFunc,
      clippingPlanes: [sec.plane],
    };
    const back = new THREE.MeshBasicMaterial({
      name: 'section_fill', ...base,
      side: flipWinding ? THREE.FrontSide : THREE.BackSide,
      stencilFail: THREE.IncrementWrapStencilOp,
      stencilZFail: THREE.IncrementWrapStencilOp,
      stencilZPass: THREE.IncrementWrapStencilOp,
    });
    const front = new THREE.MeshBasicMaterial({
      ...base,
      side: flipWinding ? THREE.BackSide : THREE.FrontSide,
      stencilFail: THREE.DecrementWrapStencilOp,
      stencilZFail: THREE.DecrementWrapStencilOp,
      stencilZPass: THREE.DecrementWrapStencilOp,
    });
    return {back, front};
  }
  const stencilMatsPos = makeStencilMats(false);
  const stencilMatsNeg = makeStencilMats(true);

  /** The new head in the open view is cut just past the glass, so the light path can be seen. */
  const openPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), OPEN_X), ledPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 3.16);
  const headOpen = () => isHead(design) && head.ready && head.pose.open && !splitView && head.anim.explode.v < .001 && head.anim.explode.to === 0;
  function cutPlane() {
    if (sec.active && sec.placed) return sec.plane;
    if (isHead(design) && !splitView && mode === 'thermal' && clip.on) return ledPlane;
    return headOpen() ? openPlane : null;
  }
  function rebuildStencilCaps() {
    for (const c of [...stencilGroup.children]) stencilGroup.remove(c);
    if (isHead(design)) {                                    // one merged solid: two draws instead of two per part
      const geo = head.ready && cutPlane() ? head.solid() : null; if (!geo) return;
      for (const sm of [stencilMatsPos.back, stencilMatsPos.front]) { const m = new THREE.Mesh(geo, sm); m.rotation.x = -Math.PI / 2; m.renderOrder = 5; m.frustumCulled = false; stencilGroup.add(m); }
      return;
    }
    if (!cad.children.length) return;
    cad.updateMatrixWorld(true);
    cad.traverse(o => {
      if (!o.isMesh || !o.visible || o.material?.transparent) return;
      const mats = o.matrixWorld.determinant() < 0 ? stencilMatsNeg : stencilMatsPos;
      for (const sm of [mats.back, mats.front]) {
        const m = new THREE.Mesh(o.geometry, sm);
        m.matrixAutoUpdate = false;
        m.matrix.copy(o.matrixWorld);
        m.renderOrder = 5;
        stencilGroup.add(m);
      }
    });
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
  hoverGizmo.renderOrder = 20;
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
  activeGizmo.add(planeFrameFill, planeFrameEdge, arrowGroup);
  scene.add(activeGizmo);

  const zAxis = new THREE.Vector3(0, 0, 1);
  const tmpQuat = new THREE.Quaternion();
  const tmpPt = new THREE.Vector3();
  const tmpNorm = new THREE.Vector3();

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

  function applySectionClipping() {
    dirty = true;
    const on = sec.active && sec.placed;
    if (on) {
      tmpPt.copy(sec.origin).addScaledVector(sec.normal, sec.depth);
      tmpNorm.copy(sec.normal);
      if (sec.flipped) tmpNorm.negate();
      sec.plane.setFromNormalAndCoplanarPoint(tmpNorm, tmpPt);

      // Position solid stencil cap plane flush on the cut plane
      capMesh.position.copy(tmpPt).addScaledVector(tmpNorm, 0.02);
      tmpQuat.setFromUnitVectors(zAxis, tmpNorm.clone().negate());
      capMesh.quaternion.copy(tmpQuat);

      // Position SolidWorks plane frame + draggable 3D normal arrow (arrow points outward toward cut-away side)
      activeGizmo.position.copy(tmpPt);
      activeGizmo.quaternion.copy(tmpQuat);
    }

    const cut = cutPlane(), planes = cut ? [cut] : [];
    for (const m of [stencilMatsPos.back, stencilMatsPos.front, stencilMatsNeg.back, stencilMatsNeg.front]) m.clippingPlanes = planes;
    if (cut && !on) {
      cut.coplanarPoint(tmpPt);
      capMesh.position.copy(tmpPt).addScaledVector(cut.normal, -0.02);
      capMesh.quaternion.setFromUnitVectors(zAxis, tmpNorm.copy(cut.normal).negate());
    }
    if (isHead(design)) {
      head.setClipping(planes);
      head.air.clipX = cut && cut !== sec.plane ? cut.constant : 1e4;
    }
    cad.traverse(o => {
      if (!o.isMesh) return;
      for (const mat of [o.material].flat()) {
        if (!mat) continue;
        mat.clippingPlanes = planes;
        mat.needsUpdate = true;
      }
    });
    ductGhost.traverse(o => {
      if (!o.isMesh && !o.isLineSegments) return;
      for (const mat of [o.material].flat()) {
        if (!mat) continue;
        mat.clippingPlanes = planes;
        mat.needsUpdate = true;
      }
    });
    heatMat.clippingPlanes = planes;
    heatMat.needsUpdate = true;

    recolorHead();
    const showCap = Boolean(cut) && mode !== 'thermal';
    stencilGroup.visible = showCap;
    capMesh.visible = showCap;
    activeGizmo.visible = on && sec.showGizmo;
    hoverGizmo.visible = sec.active && sec.picking && hoverGizmo.userData.hasHit;
    renderer.domElement.style.cursor = draggingArrow ? 'grabbing' : (sec.active && sec.picking ? 'crosshair' : '');
  }

  function setSectionActive(on) {
    sec.active = Boolean(on);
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
    applySectionClipping();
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
    applySectionClipping();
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
    const cy = isFan(design) ? 50 : isHead(design) ? 60 : design ? design.L * Math.cos(design.tilt * Math.PI / 180) + 4 : 32;
    sec.origin.set(0, cy, 0);
    if (axis === 'x') sec.normal.set(-1, 0, 0);
    else if (axis === 'y') sec.normal.set(0, -1, 0);
    else sec.normal.set(0, 0, -1);
    rebuildStencilCaps();
    applySectionClipping();
    emitSectionState();
  }

  function setSectionGizmoVisible(on) {
    sec.showGizmo = Boolean(on);
    applySectionClipping();
    emitSectionState();
  }

  /* ---------------- Pointer Picking & 3D Arrow Drag ---------------- */
  const raycaster = new THREE.Raycaster();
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
          rebuildStencilCaps();
          applySectionClipping();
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
  let design = null, mode = 'optics', heatState = null, clip = {on: false, i: Infinity};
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
  };
  const fanViews = {                                         // half as high, and the tubes reach further out in the open view
    closeup: {dir: [1, .15, .34], box: [[-10, -2, -78], [30, 88, 78]]},
    overview: {dir: [1, .34, .70], box: [[-100, 0, -80], [104, 97, 80]]},
    drawer: {dir: [1, .36, -.52], box: [[-100, 0, -80], [198, 97, 80]]},
    service: headViews.service,
    mount: {dir: [-1, .30, .62], box: [[-122, 0, -84], [104, 97, 84]]},
  };
  let lastPreset = 'closeup', manual = false, fly = null, shownOnce = false;
  function preset(name) {
    dirty = true;
    lastPreset = name;
    manual = false;
    const from = {pos: camera.position.clone(), tgt: controls.target.clone()};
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
    fly = {k: 0, t0: from.tgt, t1: to.tgt, r0: a.length(), r1: b.length(), d0: a.normalize(), turn: new THREE.Quaternion().setFromUnitVectors(a, b.normalize())};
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
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  /** Open or closed, whole head or one bar, according to the view. */
  let drawerOut = false;
  function poseHead() {
    if (!head.ready) return;
    head.setPose({open: lastPreset === 'closeup' && !exploded && !splitView && !drawerOut, only: splitView === 'bar' ? 'bar' : '', sinks: showSink, mount: Boolean(rigState.showFrame) || splitView === 'mount'});
    if (!splitView && !exploded) head.anim.explode.to = 0;
    rebuildStencilCaps(); applySectionClipping(); shadows();
  }

  let showSink = true, showMap = true, overlay = null;
  function setSink(on) {
    dirty = true;
    showSink = on;
    if (isHead(design)) { poseHead(); return; }
    cad.traverse(o => { if (o.userData.rear) o.visible = on; });
    ductGhost.visible = !splitView && mode === 'thermal' && design?.sink === 'duct' && on;
    rebuildStencilCaps();
    applySectionClipping();
  }
  function setMap(on) {
    dirty = true;
    showMap = on;
    irr.visible = mode === 'optics' && !exploded && !splitView && on && lit;
  }

  function clear(g) {
    for (const c of [...g.children]) {
      g.remove(c);
      c.traverse?.(o => { if (o.geometry) o.geometry.dispose(); });
    }
  }

  let assemble, exploded = false, lit = true;
  function loadHead(kind) {
    const h = headSet[kind]; if (h.asked) return; h.asked = true;
    h.load().then(lib => {
      lib.onTexture.add(() => { dirty = true; });
      if (isHead(design) && head === h) buildCad(design);
      readyListener?.();
    }).catch(e => { h.asked = false; host.insertAdjacentText('beforeend', 'UV head model could not be loaded'); console.error(e); });
  }
  loadHead('rodlens');
  /** The drawer contact: the light is on only while both drawers are in. */
  for (const h of Object.values(headSet)) h.onLight(on => { if (h !== head) return; lit = on; if (on) strike(); setMode(mode); lightListener?.(on); });
  let lightListener = null, readyListener = null;
  getBar().then(fn => {
    assemble = fn;
    if (design) buildCad(design);
  }).catch(e => {
    host.insertAdjacentText('beforeend', e.message);
    console.error(e);
  });

  function rebuildDuctGhost(d) {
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

  function buildCad(d) {
    dirty = true;
    irr.visible = false;
    for (const child of [...cad.children]) disposeBar(child);
    clear(ko);
    syncRigPosition(d);
    if (isHead(d) && headSet[d.optic] !== head) { head.root.visible = false; head = headSet[d.optic]; headHeat = null; lit = head.lightOn(); }
    head.root.visible = isHead(d);
    if (isHead(d)) {
      for (const child of [...adapter.children]) disposeBar(child);
      rebuildDuctGhost(null);
      loadHead(d.optic); head.build(d.nLed);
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
    }
    rebuildDuctGhost(d);
    cad.traverse(o => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = !o.material.transparent; } });
    shadows();
    setSink(showSink);
    buildKeepout();
  }

  /** Camera keep-out wedge |Y| < 1.5 + 0.06 Z. */
  function buildKeepout() {
    const kz = isFan(design) ? 99 : isHead(design) ? 186 : 90, kx = 34;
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
    dirty = true;
    if (paths && show && !rays.children.length) strike();
    for (const m of new Set(rays.children.map(c => c.material))) m.dispose();
    clear(rays);
    if (!show || !paths) return;
    if (smooth) {
      const mesh = densityMesh(paths, d, spill, {flow, flowOn, gain});
      if (mesh) rays.add(mesh);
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
    const pos = [], col = [], run = [];
    const t = d.tilt * Math.PI / 180;
    const cTarget = d.led === 'nir' ? [1, 0.19, 0.065] : [0.62, 0.48, 1.0];
    const cSpill = [0.36, 0.33, 0.55], cLost = [0.45, 0.48, 0.53];
    let shown = 0;
    for (let p = 0; p < paths.length; p++) {
      const {pts, status} = paths[p];
      const last = pts[pts.length - 1];
      const Y = d.yAim + (d.L - last[2]) * Math.sin(t) + last[1] * Math.cos(t);
      const inBand = status === 'flour' && Math.abs(Y) <= 2 && Math.abs(last[0]) <= 25;
      if (!inBand && !spill || Math.abs(last[0]) > 110 || Math.abs(Y) > 78) continue;
      if (shown++ >= maxRays) break;
      const c = status !== 'flour' ? cLost : inBand ? cTarget : cSpill, phase = (shown * 0.618) % 1 * 60;
      for (let s = 0, way = 0; s + 1 < pts.length; s++) {
        const next = way + Math.hypot(pts[s + 1][0] - pts[s][0], pts[s + 1][1] - pts[s][1], pts[s + 1][2] - pts[s][2]);
        pos.push(...pts[s], ...pts[s + 1]);
        col.push(...c, ...c);
        run.push(way + phase, next + phase); way = next;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('run', new THREE.Float32BufferAttribute(run, 1));
    const mat = new THREE.LineBasicMaterial({vertexColors: true, transparent: true, opacity: spill ? 0.34 : 0.65, depthWrite: false});
    mat.onBeforeCompile = shader => {
      shader.uniforms.flow = flow; shader.uniforms.flowOn = flowOn; shader.uniforms.gain = gain;
      shader.vertexShader = 'attribute float run; varying float vRun;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRun = run;');
      shader.fragmentShader = 'uniform float flow, flowOn, gain; varying float vRun;\n' + shader.fragmentShader.replace('#include <color_fragment>',
        `#include <color_fragment>
        float pulse = smoothstep(.62, 1., fract((vRun - flow * 46.) / 60.));
        diffuseColor.a *= gain * mix(1., .62 + 1.5 * pulse, flowOn); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.), .45 * pulse * flowOn);`);
    };
    for (const bar of (d.bars === 2 ? ['A', 'B'] : ['A'])) {
      const l = new THREE.LineSegments(geo, mat);
      l.matrixAutoUpdate = false;
      l.matrix.copy(barMatrix(d, bar));
      rays.add(l);
    }
  }

  function setIrradiance(head, nx, ny, maxV) {
    dirty = true;
    irrCanvas.width = nx;
    irrCanvas.height = ny;
    const ctx = irrCanvas.getContext('2d'), img = ctx.createImageData(nx, ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const v = head[iy * nx + ix] / maxV, [r, g, b] = inferno(Math.sqrt(Math.max(0, v)) * 0.98 + 0.02);
      const o = ((ny - 1 - iy) * nx + ix) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b;
      img.data[o + 3] = v > 0.015 ? Math.round(255 * Math.min(0.95, 0.25 + 0.72 * Math.sqrt(v))) : 0;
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
    const nF = s.n, pos = s.pos, idx = new Uint32Array(nF * 6), colors = new Float32Array(nF * 12);
    for (let f = 0; f < nF; f++) { const b = f * 4; idx.set([b, b + 1, b + 2, b, b + 2, b + 3], f * 6); }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.userData.node = s.node; geo.userData.mat = s.mat;
    return geo;
  }
  // toneMapped off and the scale taken as sRGB: a colour in the 3D view is exactly the colour in the legend
  const heatMat = new THREE.MeshBasicMaterial({vertexColors: true, side: THREE.DoubleSide, toneMapped: false});
  heatMat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float faceLight;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n faceLight = 0.48 + 0.52 * abs(dot(normalize(normalMatrix*normal), normalize(vec3(0.13,0.38,1.))));'
    );
    shader.fragmentShader = 'varying float faceLight;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = pow(diffuseColor.rgb, vec3(2.2)) * faceLight;'
    );
  };
  function rebuildHeat() {
    dirty = true;
    clear(heat);
    if (!heatState) return;
    const {info, nodeOf, mat, nodeU, nodeW, plateT, d} = heatState;
    const full = voxelSurface(info, nodeOf, mat, {withPlate: true, nodeU, nodeW, plateT});
    const gFull = makeHeatGeo(full);
    const gCut = clip.on ? makeHeatGeo(voxelSurface(info, nodeOf, mat, {iCut: clip.i, withPlate: false, nodeU, nodeW, plateT})) : gFull;
    heatState.geos = [gFull, gCut];
    for (const bar of (d.bars === 2 ? ['A', 'B'] : ['A'])) for (const mx of [false, true]) {
      const mesh = new THREE.Mesh(mx ? gFull : gCut, heatMat);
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
    for (const geo of new Set(heatState.geos)) {
      const node = geo.userData.node, col = geo.attributes.color.array;
      for (let f = 0; f < node.length; f++) {
        const v = T[node[f]], q = Math.max(0, Math.min(255, Math.round(255 * (v - lo) / (hi - lo)))) * 3;
        for (let k = 0; k < 4; k++) { col[f * 12 + k * 3] = lut[q]; col[f * 12 + k * 3 + 1] = lut[q + 1]; col[f * 12 + k * 3 + 2] = lut[q + 2]; }
      }
      geo.attributes.color.needsUpdate = true;
    }
  }
  /** Colours of the new head at one moment. A cut across the line gets the solved section as its face. */
  let headHeat = null;
  function recolorHead() {
    if (!headHeat || !isHead(design) || mode !== 'thermal') return;
    const cut = cutPlane(), x = cut && Math.abs(cut.normal.x) > .999 ? -cut.constant / cut.normal.x : null;
    head.paintHeat(...headHeat, x !== null && Math.abs(x) < 100 ? {x, glass: Math.abs(x) < 25} : null);
    dirty = true;
  }
  function setCut(on, xCut) {
    if (isHead(design)) { clip = {on, i: Infinity}; rebuildStencilCaps(); applySectionClipping(); return; }
    if (!heatState) { clip = {on, i: Infinity}; return; }
    clip = {on, i: on ? Math.max(1, Math.round(xCut / heatState.info.h)) : Infinity};
    rebuildHeat();
  }

  function setMode(m) {
    dirty = true;
    mode = m;
    const isNew = isHead(design);
    heat.visible = !splitView && m === 'thermal' && !isNew;
    rigGroup.visible = !splitView && !exploded;
    railPiece.visible = isNew && splitView === 'mount';
    head.root.visible = isNew;
    if (isNew) { head.setHeat(m === 'thermal' && (!splitView || heatOn)); head.setGlow(lit ? gain.value : 0); }
    adapter.visible = rigGroup.visible && Boolean(rigState.showFrame);
    if(splitView)inspector.paint(m==='thermal'?heatState:null,lut);
    ductGhost.visible = !splitView && m === 'thermal' && design?.sink === 'duct' && showSink;
    cad.visible = !splitView && m !== 'thermal' && !isNew;
    rays.visible = !splitView && m === 'optics' && !exploded && lit;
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
    if (isHead(design)) { fitView(w, ht, reset); return; }
    const wide = w - leftGoal;                               // what the panel at the left leaves free
    if(splitView){inspector.fit(camera,controls,wide,ht,reset);return}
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
    const name = splitView === 'mount' ? 'mount' : splitView === 'bar' || exploded ? 'service' : drawerOut ? 'drawer' : lastPreset, views = isFan(design) ? fanViews : headViews, v = views[name] || views.closeup;
    let box;
    if (v.box) { const b = name === 'overview' && !showSink ? [[-70, 0, -46], [70, isFan(design) ? 97 : 136, 46]] : v.box; box = new THREE.Box3(new THREE.Vector3(...b[0]), new THREE.Vector3(...b[1])); }
    else {                                                   // the bar at full spread
      box = new THREE.Box3(); const t = new THREE.Box3(), k = splitView ? splitGap / 8 : 1;
      for (const {u} of head.parts) if (u.explode && u.bar === 'P') { const e = u.explode, g = u.geo.boundingBox; t.min.set(g.min.x + e.x * k, g.min.z + e.z * k, -(g.max.y + e.y * k)); t.max.set(g.max.x + e.x * k, g.max.z + e.z * k, -(g.min.y + e.y * k)); box.union(t); }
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
  const dockGoal = () => { const wide = stageW - leftGoal; return !(rightDockPx > 0) || wide <= (isHead(design) ? 560 : 742) ? 0 : isHead(design) ? dockSpace(wide) / 2 : Math.min(wide * .13, rightDockPx * .36); };
  function applyOffset() {
    const shift = dockNow - leftInset / 2;
    if (Math.abs(shift) > .3) camera.setViewOffset(stageW, stageH, shift, 0, stageW, stageH);
    else { camera.clearViewOffset(); camera.aspect = stageW / stageH; }
    camera.updateProjectionMatrix();
    renderer.setScissor(Math.floor(leftInset), 0, stageW, stageH);      // nothing is drawn under the panel
    renderer.setScissorTest(leftInset > .5);
    dirty = true;
  }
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
    if (!still) glide(from);
  }
  let lastSize = '';
  function resize() {
    dirty = true;
    const h = renderer.domElement.parentElement;
    if (!h) return;
    const w = h.clientWidth || 800, ht = h.clientHeight || 600, size = [w, ht, renderer.getPixelRatio(), h.id].join();
    if (size === lastSize) { applyOffset(); return; }        // nothing to rebuild
    lastSize = size;
    renderer.setSize(w, ht, false);
    stageW = w; stageH = ht;
    camera.aspect = w / ht;
    dockNow = dockGoal();
    applyOffset();
    if(splitView&&!manual)fitHead();
    if (h.clientWidth && h.clientHeight && !document.hidden) {
      renderer.render(scene, camera);
      dirty = false;
    }
  }
  function setRightDockWidth(px) {
    const next = Math.max(0, Number(px) || 0);
    if (Math.abs(next - rightDockPx) < 4) return;
    rightDockPx = next;
    dirty = true;
    if (!manual) reFit(!shownOnce);
  }

  preset('closeup');
  const observer = new ResizeObserver(() => { const was = lastSize; resize(); if (lastSize !== was && !manual) { fly = null; fitHead(); } });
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
  function mark(m) {
    if (marked === m) return;
    if (marked?.material.emissive && marked.userData.glow) { marked.material.emissive.setHex(marked.userData.glow[0]); marked.material.emissiveIntensity = marked.userData.glow[1]; }
    marked = m;
    if (m?.material.emissive && m.userData.unit.mat !== 'led_chip') { m.userData.glow = [m.material.emissive.getHex(), m.material.emissiveIntensity]; m.material.emissive.setHex(0x8fb7ff); m.material.emissiveIntensity = .22; }
    else if (m) m.userData.glow = null;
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
  renderer.domElement.addEventListener('webglcontextrestored', () => { dirty = true; });

  /** Full sharpness while it runs smoothly, a little less on slow graphics. Never below 85 % of the plain screen pixels. */
  const sharpest = Math.min(2, window.devicePixelRatio || 1), softest = Math.min(sharpest, .85);
  let ratio = sharpest, slowness = 0, calmFrames = 0, wasDrawn = false;
  function adaptSharpness(dt) {
    if (dt <= 0 || dt > .2) return;                         // first frame, or a page in the background
    slowness += (dt - slowness) * .08; calmFrames++;
    if (calmFrames < 24) return;
    const next = slowness > .034 ? Math.max(softest, ratio * .86) : slowness < .0185 ? Math.min(sharpest, ratio * 1.1) : ratio;
    if (Math.abs(next - ratio) > .02) { ratio = next; renderer.setPixelRatio(ratio); calmFrames = 0; resize(); }
  }
  let lastFrameMs = 0, wasAt = {explode: 0, drawer: 0}, lastCut = null;
  /** The cut face follows when the head closes for the exploded view or opens again. */
  function refreshCut() { const c = cutPlane(); if (c === lastCut && c) return; lastCut = c; rebuildStencilCaps(); applySectionClipping(); }
  function loop(now) {
    if (window.frameElement?.hidden !== true && document.body.clientWidth && !document.hidden) {
      if (rigState.animated && !splitView && !exploded && rigState.speed_mm_s > 0 && lastFrameMs) {
        const dt = Math.min(0.05, (now - lastFrameMs) / 1000);
        beltTravelMm = (beltTravelMm + rigState.speed_mm_s * dt) % 560;
        belt.update(rigState.belt_width_mm || 40, beltTravelMm, rigState.flour_pv_mm ?? 5);
        for (const r of rigRefs.rollers) r.rotation.x = -beltTravelMm / 23;
        dirty = true;
      }
      const dt = Math.min(.1, (now - (lastFrameMs || now)) / 1000);
      lastFrameMs = now;
      if (fly) flyStep(dt);
      wheel.step(dt);
      if (wheel.busy) dirty = true;
      const dock = dockGoal();
      if (dock !== dockNow) { dockNow = calm.matches || Math.abs(dock - dockNow) < .4 ? dock : dockNow + (dock - dockNow) * (1 - Math.exp(-8 * dt)); applyOffset(); }
      if (head.root.visible && head.update(dt)) { dirty = true; if (head.anim.explode.v !== wasAt.explode || head.anim.drawer.v !== wasAt.drawer) { wasAt = {explode: head.anim.explode.v, drawer: head.anim.drawer.v}; renderer.shadowMap.needsUpdate = true; if (!headOpen() || wasAt.explode < .001) refreshCut(); } }
      if (rays.visible && flowOn.value && !calm.matches) { flow.value += dt; dirty = true; }
      if (gain.value < 1 && (rays.visible || irr.visible)) { gain.value = Math.min(1, gain.value + dt / .7); irrGain.value = gain.value; head.setGlow(gain.value); dirty = true; }
      if (controls.autoRotate) dirty = true;
      controls.update(controls.autoRotate && !fly ? dt : 0);
      if (dirty) {
        renderer.render(scene, camera);
        dirty = false;
        adaptSharpness(wasDrawn ? dt : 0); wasDrawn = true;
      } else wasDrawn = false;
      overlay?.();
    } else {
      lastFrameMs = 0;
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  return {
    inspect,inspecting:()=>!!splitView,
    explode(on) {
      exploded = on;
      if (on && sec.active) setSectionActive(false);
      if (isHead(design)) {
        drawerOut = false; head.animate('drawer', false);
        head.setSpread(1); poseHead(); head.animate('explode', on);
        setMode(mode); preset(on ? 'service' : 'closeup');
        return;
      }
      buildCad(design);
      rigGroup.visible = !on;
      setMode(mode);
      preset(on ? 'service' : 'closeup');
    },
    setDesign(d) { design = d; buildCad(d); if (!manual) fitHead(); },
    setRigState(next) { Object.assign(rigState, next || {}); applyRigState(); },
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
    onReady(fn) { readyListener = fn; if (head.ready) fn(); },
    headReady: () => head.ready,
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
    renderer, camera, controls,
  };
}
