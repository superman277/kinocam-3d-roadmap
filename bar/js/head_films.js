/**
 * How the cooler of a UV line head takes the heat, as films for one step of the heat solver (simulate.js): fins in still air, tube with fan, hood, or water.
 * The values are those of the design calculations (docs/uv-head*, source/thermal). No three.js here, so that the tests can use it too.
 */
import {finFilm, hoodHeat, between, PAD_DROP, WATER} from './uvhead_heat.js';

/** K over the graphite pad under the LED board in the pessimistic case of the heads without fan and with water, at the reference heat. */
const PAD_POOR = 1.6;
/**
 * Water in the channel of the carrier: l/min, and W/m2K at 28 °C from the wall to the coolant (docs/uv-head-water/source/thermal/watercool.py). CALM: textbook for
 * calm flow, which is also the pessimistic case. LIVELY: above 1 l/min as in the flow simulation of the design. LOOP: J/K of the coolant in the whole circuit and of the radiator.
 */
const FLOW = [.14, .2, .3, .45, .65, .84, 1.1, 1.5, 2], CALM = [724, 828, 966, 1124, 1288, 1413, 1556, 1735, 1917], LIVELY = [724, 828, 966, 1124, 1288, 1413, 1420, 1598, 2116], LOOP = 3877;

/** geo: outlines of the head, D: its stored heat data, d: the setting. */
export function coolerOf(geo, D, d) {
  const room = d.ambient, sink = geo.sink, fan = sink.kind === 'tube' ? (d.safe ? D.fan.safe : D.fan.sim) : null, hood = D.box ? (d.safe ? D.box.safe : D.box.sim) : null, W = D.water;
  // water: flow through the head, W/K of the cooling unit, W that pump and NIR lamp put into it, K per W along one bar
  const flow = W ? (d.flow ?? W.q0) * (d.safe ? W.worse : 1) : 0, wet = W ? {flow, unit: d.safe ? W.unitWorst : W.unit, own: W.pump + (d.nirOn ? W.nir : 0), warms: 1 / (WATER * flow)} : null;
  return {
    wet, extra: (hood || W) && d.safe ? (PAD_POOR - PAD_DROP) / D.heat.led : 0,
    /**
     * Films (W/m2K) of both classes of faces for the next step, and their air or water in K above the room: at the middle, for the second class, and how much
     * the first gains from one end of the grid to the other. a: grid of the metal {area, heat, sym, wall, x0, n, h}. s: state of the run {S: mean rise of the
     * cooler, water, toLegs: W from the drawer, fa: temperature times film areas and heat capacity}; for water S is set here. led: W of the LEDs, dt: s.
     */
    film(a, s, led, dt = Infinity) {
      if (fan) {
        const at = key => between(D.fan.q, fan[key], d.airQ ?? D.fan.q0), len = a.n[0] * a.h, P = led + s.toLegs, R = at('R'), w = at('air'), span = sink.x1 - sink.x0;
        s.air = w * P; return {film: [1 / (a.area[0] * (R - w / 2)), 0], air: [w * P * (sink.x1 - (a.x0 + len / 2)) / span, 0, -w * P * len / span]};
      }
      if (hood) {                                            // the hood gives away what the design found at this mean rise. Inside it is warmer than outside: what counts is where the heat really sits
        const S = Math.max(.3, s.S), all = hoodHeat(S, room, hood), conv = hood.conv * (S / hood.S) ** 1.25, on = c => s.fa && s.S > .05 ? s.fa[c] / s.S : a.area[c];
        return {film: [conv / (S * on(0)), (all - conv) / (S * on(1))], air: [0, 0, 0]};
      }
      if (wet) {                                             // metal and water, both in one piece, one step ahead: that is where the water will be
        const h = between(FLOW, d.safe ? CALM : LIVELY, flow) * (1 + .0098 * (room + s.S - 25)), G = h * a.wall, per = Number.isFinite(dt) ? 1 / dt : 0, C = a.sym * a.heat * per, L = LOOP * per, was = s.fa ? s.fa[2] / a.heat : 0;
        const A = [C + G, -G, led + s.toLegs + C * was], B = [-2 * G, L + 2 * G + wet.unit, wet.own + L * s.water], det = A[0] * B[1] - A[1] * B[0], metal = (A[2] * B[1] - A[1] * B[2]) / det;
        s.water = (A[0] * B[2] - B[0] * A[2]) / det; const into = Math.max(0, G * (metal - s.water)); s.S = s.water + wet.warms * into;      // the second bar gets the water that the first one has warmed
        return {film: [G / a.area[0], 0], air: [s.S + wet.warms * into / 2, 0, wet.warms * into]};
      }
      const f = finFilm(Math.max(.3, s.S), room); return {film: [f.h, f.tips + f.rad * .2 * .15 / (a.area[1] * a.sym) / Math.max(.3, s.S)], air: [0, 0, 0]};
    },
  };
}
