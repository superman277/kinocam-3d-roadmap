/**
 * SolidWorks-style section view.
 * Section → click any face of the hardware: the cut plane lies on that face
 * (its normal is the face normal, pointing at you). Drag the offset to cut into
 * the part, flip the kept side, look "Normal to" the plane, re-pick or close.
 * Only the hardware is cut (rig, LED heads, holders), never the floor or the rays.
 */
import * as T from 'three';

export function createSectionTool({getSceneView, button, panel}) {
  const $ = s => panel.querySelector(s);
  const plane = new T.Plane(new T.Vector3(0, 0, 1), 0);
  const st = {on: false, picking: false, picked: null, base: new T.Vector3(), n: new T.Vector3(0, 0, 1), offset: 0, range: 60,
    flip: false, mats: new Map(), timer: 0, helper: null, target: null};
  const raycaster = new T.Raycaster();

  /* ---------- clipping on the hardware materials ---------- */
  function applyClip() {
    const v = getSceneView?.();
    if (!v || !st.picked) return;
    v.renderer.localClippingEnabled = true;
    for (const root of v.sectionRoots?.() || []) root.traverse(o => {
      if (!o.isMesh || o === st.helper) return;
      for (const m of [o.material].flat()) {
        if (!m || st.mats.has(m)) continue;
        st.mats.set(m, {planes: m.clippingPlanes, side: m.side, shadows: m.clipShadows});
        m.clippingPlanes = [plane];
        m.clipShadows = true;
        // Show the inside of cut solids.
        if (m.side === T.FrontSide) m.side = T.DoubleSide;
        m.needsUpdate = true;
      }
    });
    v.invalidate?.();
  }
  function clearClip() {
    for (const [m, s] of st.mats) { m.clippingPlanes = s.planes; m.side = s.side; m.clipShadows = s.shadows; m.needsUpdate = true; }
    st.mats.clear();
    const v = getSceneView?.();
    if (v) { v.renderer.localClippingEnabled = false; v.invalidate?.(); }
  }
  function updatePlane() {
    const n = st.n.clone().multiplyScalar(st.flip ? 1 : -1);
    // The kept side is behind the picked face; the offset moves the cut into the part (mm).
    const p = st.base.clone().addScaledVector(st.n, -st.offset / 1000);
    plane.setFromNormalAndCoplanarPoint(n, p);
    if (st.helper) {
      st.helper.position.copy(p);
      st.helper.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), st.n);
    }
    $('.sec-offset-val').textContent = st.offset.toFixed(1) + ' mm';
    getSceneView?.()?.invalidate?.();
  }

  /* ---------- picking ---------- */
  function hitFace(ev) {
    const v = getSceneView?.();
    if (!v) return null;
    const r = v.canvas.getBoundingClientRect();
    const ndc = new T.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, v.camera);
    const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
    const hits = raycaster.intersectObjects(v.sectionRoots?.() || [], true)
      .filter(h => h.object.isMesh && h.face && shown(h.object) && !/Airflow|Coolant_Flow|Fan_Blur|Heat_Cell/.test(h.object.name));
    const h = hits[0];
    if (!h) return null;
    const m = h.object.matrixWorld.clone();
    if (h.instanceId != null && h.object.isInstancedMesh) {
      const im = new T.Matrix4();
      h.object.getMatrixAt(h.instanceId, im);
      m.multiply(im);
    }
    const n = h.face.normal.clone().applyMatrix3(new T.Matrix3().getNormalMatrix(m)).normalize();
    if (n.dot(raycaster.ray.direction) > 0) n.negate();          // towards the viewer
    return {point: h.point.clone(), n, object: h.object};
  }
  function onClick(ev) {
    if (!st.picking || ev.button !== 0) return;
    const f = hitFace(ev);
    if (!f) { $('.sec-hint').textContent = 'No hardware under the cursor. Click a face of the rig or the LED head.'; return; }
    ev.preventDefault(); ev.stopPropagation();
    st.picking = false;
    st.picked = f.object; st.base.copy(f.point); st.n.copy(f.n); st.offset = 0; st.flip = false;
    // Offset range: the size of the picked part's assembly.
    let root = f.object;
    while (root.parent && !/^LED_Bar_|^LED_Mount_|Gantry|Custom_Heatsink_Assembly/.test(root.name) && root.parent.type !== 'Scene') root = root.parent;
    st.target = root;
    const box = new T.Box3().setFromObject(root);
    st.range = Math.max(10, Math.min(400, 1000 * box.getSize(new T.Vector3()).length()));
    const slider = $('.sec-offset');
    slider.min = String(-Math.round(st.range * .1)); slider.max = String(Math.round(st.range)); slider.value = '0';
    ensureHelper();
    applyClip(); updatePlane();
    clearInterval(st.timer);
    st.timer = setInterval(applyClip, 600);            // materials swapped by other views
    render();
  }
  function ensureHelper() {
    const v = getSceneView?.();
    if (!v) return;
    if (!st.helper) {
      const g = new T.PlaneGeometry(1, 1);
      st.helper = new T.Mesh(g, new T.MeshBasicMaterial({color: 0x38bdf8, transparent: true, opacity: .14, side: T.DoubleSide, depthWrite: false}));
      st.helper.add(new T.LineSegments(new T.EdgesGeometry(g), new T.LineBasicMaterial({color: 0x7dd3fc, transparent: true, opacity: .8})));
      st.helper.name = 'Section_Plane_Helper';
      st.helper.renderOrder = 10;
    }
    const s = st.range / 1000 * .9;
    st.helper.scale.set(s, s, 1);
    st.helper.visible = $('.sec-show').checked;
    if (st.helper.parent !== v.scene) v.scene.add(st.helper);
  }

  /* ---------- panel ---------- */
  function render() {
    button.setAttribute('aria-pressed', String(st.on));
    button.classList.toggle('is-active', st.on);
    panel.hidden = !st.on;
    panel.classList.toggle('is-picking', st.picking);
    $('.sec-hint').textContent = st.picking ? 'Click a face: the section plane lies on it, like SolidWorks.' : 'Drag the offset to cut into the part.';
    for (const el of panel.querySelectorAll('[data-sec-needs-plane]')) el.disabled = !st.picked;
    const v = getSceneView?.();
    if (v) v.canvas.style.cursor = st.picking ? 'crosshair' : '';
    if (st.on) place();
  }
  function place() {
    const v = getSceneView?.();
    if (!v) return;
    const r = v.canvas.getBoundingClientRect();
    panel.style.left = Math.round(r.left + r.width / 2) + 'px';
    panel.style.top = Math.round(r.top + 12) + 'px';
  }
  function open() {
    st.on = true; st.picking = true;
    render();
  }
  function close() {
    st.on = false; st.picking = false; st.picked = null; st.target = null;
    clearInterval(st.timer);
    clearClip();
    st.helper?.removeFromParent();
    render();
  }
  button.addEventListener('click', () => (st.on ? close() : open()));
  $('.sec-offset').addEventListener('input', e => { st.offset = Number(e.target.value); updatePlane(); });
  $('.sec-flip').addEventListener('click', () => { st.flip = !st.flip; updatePlane(); });
  $('.sec-repick').addEventListener('click', () => { st.picking = true; render(); });
  $('.sec-close').addEventListener('click', close);
  $('.sec-show').addEventListener('change', e => { if (st.helper) st.helper.visible = e.target.checked; getSceneView?.()?.invalidate?.(); });
  $('.sec-normal').addEventListener('click', () => {
    // "Normal to": look straight at the section plane.
    const v = getSceneView?.();
    if (!v?.frameBox || !st.target) return;
    const b = new T.Box3().setFromObject(st.target), c = st.base.clone().addScaledVector(st.n, -st.offset / 1000);
    const half = b.getSize(new T.Vector3()).multiplyScalar(.5);
    const min = c.clone().sub(half).multiplyScalar(1000), max = c.clone().add(half).multiplyScalar(1000);
    v.frameBox(min.toArray(), max.toArray(), st.n.toArray());
  });
  window.addEventListener('pointerdown', ev => {
    const v = getSceneView?.();
    if (st.picking && v && ev.target === v.canvas) onClick(ev);
  }, true);
  window.addEventListener('resize', () => st.on && place());
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && st.on) close(); });
  return {open, close, place, isOn: () => st.on, refresh: () => st.picked && applyClip()};
}
