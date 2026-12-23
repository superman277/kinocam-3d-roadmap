/**
 * Camera movement for the machine view.
 *
 * createFlight: takes the camera to a pose {aim, position, fov}. Distance, direction, aim and lens each follow a critically
 * damped spring: the camera leaves from rest, arrives without a stop, goes around the machine instead of through it, and simply
 * bends its way when the goal moves while it is flying (a slider is being dragged, a panel opens).
 *
 * smoothWheel: the mouse wheel sets a distance and the camera glides there. OrbitControls alone jumps with every notch.
 */
import * as T from 'three';

const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** One value of a critically damped spring. Returns the new value, vel[i] keeps its speed. */
function damp(now, goal, vel, i, smooth, dt) {
  const w = 2 / smooth, x = w * dt, e = 1 / (1 + x + .48 * x * x + .235 * x * x * x);
  const off = now - goal, t = (vel[i] + w * off) * dt;
  vel[i] = (vel[i] - w * t) * e;
  return goal + (off + t) * e;
}
/** log distance, turn around Z, angle from Z. */
function polar(position, aim) {
  const x = position.x - aim.x, y = position.y - aim.y, z = position.z - aim.z, r = Math.hypot(x, y, z) || 1e-6;
  return [Math.log(r), Math.atan2(y, x), Math.acos(T.MathUtils.clamp(z / r, -1, 1))];
}
const wrap = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export function createFlight(camera, controls) {
  const vel = new Float64Array(8);
  let goal = null, smooth = .28;

  function land() {
    controls.target.copy(goal.aim);
    camera.position.copy(goal.position);
    camera.fov = goal.fov;
    goal = null;
    vel.fill(0);
  }
  return {
    get goal() { return goal; },
    /** Sets off, or bends the way of a flight that is under way. pace > 1 is slower. */
    to(pose, pace = 1) {
      const fresh = !goal;
      goal = pose;
      if (calm.matches) { land(); return; }
      const a = polar(camera.position, controls.target), b = polar(pose.position, pose.aim);
      const way = Math.abs(a[0] - b[0]) + Math.abs(wrap(a[1] - b[1])) * Math.sin(Math.max(a[2], b[2], .2)) + Math.abs(a[2] - b[2]) +
        controls.target.distanceTo(pose.aim) / Math.exp(Math.max(a[0], b[0]));
      const next = T.MathUtils.clamp(.17 + .075 * way, .17, .36) * pace;
      smooth = fresh || pace > 1 ? next : Math.max(smooth, next);
    },
    cancel() { goal = null; vel.fill(0); },
    /** One frame of dt seconds. The caller updates controls and projection afterwards. */
    step(dt) {
      if (!goal || dt <= 0) return;
      dt = Math.min(dt, .06);
      const aim = controls.target, now = polar(camera.position, aim), to = polar(goal.position, goal.aim);
      const size = Math.exp(to[0]);
      // landed when the rest of the way is less than about a third of a pixel: the still picture (stage.js) can begin
      let rest = Math.abs(camera.fov - goal.fov) < .015 && Math.abs(vel[7]) < .09;
      for (const [i, k] of [[0, 'x'], [1, 'y'], [2, 'z']]) {
        rest &&= Math.abs(aim[k] - goal.aim[k]) < 2.6e-4 * size && Math.abs(vel[i]) < 2.6e-3 * size;
        aim[k] = damp(aim[k], goal.aim[k], vel, i, smooth, dt);
      }
      const turn = to[1] + wrap(now[1] - to[1]);             // the short way round
      const p = [damp(now[0], to[0], vel, 3, smooth, dt), damp(turn, to[1], vel, 4, smooth, dt), damp(now[2], to[2], vel, 5, smooth, dt)];
      for (let i = 0; i < 3; i++) rest &&= Math.abs(p[i] - to[i]) < 3.5e-4 && Math.abs(vel[3 + i]) < 3e-3;
      camera.fov = damp(camera.fov, goal.fov, vel, 7, smooth, dt);
      if (rest) { land(); return; }
      const r = Math.exp(p[0]), s = Math.sin(p[2]);
      camera.position.set(aim.x + r * s * Math.cos(p[1]), aim.y + r * s * Math.sin(p[1]), aim.z + r * Math.cos(p[2]));
    },
  };
}

/** onStart runs with every turn of the wheel, like the start of a drag. */
export function smoothWheel(canvas, camera, controls, onStart) {
  let want = 0;
  function wheel(e) {
    if (!controls.enabled || !controls.enableZoom) return;
    e.preventDefault();
    e.stopImmediatePropagation();                            // OrbitControls would jump there
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1, pinch = e.ctrlKey ? 10 : 1;
    const notch = T.MathUtils.clamp(e.deltaY * unit * pinch, -240, 240);
    onStart?.();
    const d = want || camera.position.distanceTo(controls.target);
    want = T.MathUtils.clamp(d * Math.pow(.95, -notch * .012 * controls.zoomSpeed), controls.minDistance, Math.min(controls.maxDistance, 1e6));
  }
  canvas.addEventListener('wheel', wheel, {capture: true, passive: false});
  return {
    get busy() { return want > 0; },
    stop() { want = 0; },
    step(dt) {
      if (!want) return;
      const v = camera.position.clone().sub(controls.target), d = v.length();
      const next = calm.matches ? want : d * Math.pow(want / d, 1 - Math.exp(-13 * Math.min(dt, .1)));
      if (Math.abs(next / want - 1) < 6e-4) { v.setLength(want); want = 0; } else v.setLength(next);
      camera.position.copy(controls.target).add(v);
    },
    dispose() { canvas.removeEventListener('wheel', wheel, {capture: true}); },
  };
}
