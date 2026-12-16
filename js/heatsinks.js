/**
 * Heatsink forms for the tilted LED rows, in each row's optical frame (mm):
 * u across the board (board fixed at u = -2.25 .. 4.75), w along the optical
 * axis (negative = away from the flour). The base starts behind the 1.6 mm
 * MCPCB at w = -2.83 and the fins grow further from the belt. All sinks are
 * 64 mm long along the bar, like the drawn one. One sink per row, two per head.
 *
 * type: 'xcut'  plate fins across the bar (vertical channels)
 *       'long'  plate fins along the bar (extruded profile)
 *       'pin'   round pins on a square grid
 */
export const BASE_LENGTH_MM = 64;
export const BOARD_U = Object.freeze([-2.25, 4.75]);
export const BASE_W0 = -2.83;

export const HEATSINKS = Object.freeze([
  {
    id: 'comb', short: 'Drawn comb', label: 'Drawn comb (as modelled)', type: 'xcut', glb: true,
    base: {u: [-2.25, 4.75], t: 5}, fin: {t: 1.15, n: 15, h: 30},
    note: '15 cross-cut plates on a base only as wide as the LED board (the GLB heatsink).',
  },
  {
    id: 'xcut', short: 'Cross-cut plates', label: 'Cross-cut plate fins', type: 'xcut',
    base: {u: [-6, 22], t: 5}, fin: {t: 1.2, n: 12, h: 32},
    note: 'Plates across the bar leave vertical channels: the classic passive choice for this tilt.',
  },
  {
    id: 'extrusion', short: 'Extruded profile', label: 'Extruded profile (fins along the bar)', type: 'long',
    base: {u: [-6, 22], t: 5}, fin: {t: 1.6, n: 6, h: 32},
    note: 'Standard extrusion cut to 64 mm. Cheapest; air must enter from the ends and sides.',
  },
  {
    id: 'pins', short: 'Pin fins', label: 'Round pin fins', type: 'pin',
    base: {u: [-6, 22], t: 4}, fin: {d: 2.5, nu: 5, ny: 11, h: 30},
    note: 'Forged or machined pins at 5.6 mm pitch: air reaches them from every side, good when tilted.',
  },
  {
    id: 'study', short: 'Large passive', label: 'Large passive (sizing-study class)', type: 'xcut',
    base: {u: [-12, 30], t: 6}, fin: {t: 1.6, n: 11, h: 40},
    note: 'About the 80 × 50 × 40 mm per side sink of the thermal sizing study.',
  },
  {
    id: 'skived', short: 'Skived dense', label: 'Skived dense fins (fan-ready)', type: 'xcut',
    base: {u: [-4, 20], t: 4}, fin: {t: 0.5, n: 40, h: 25},
    note: '0.5 mm fins at 1.6 mm pitch: chokes natural convection, best with fans.',
  },
]);

/**
 * Ducted fans pulling air through the fins and exhausting away from the flour
 * (along -w, up and outwards), so no airflow reaches the product.
 * Representative 30 x 30 x 10 mm axial fan (5 V / 12 V class).
 */
export const FAN = Object.freeze({
  size_mm: 30, depth_mm: 10, per_row: 2, gap_mm: 4,
  q_max_m3s: 1.9e-3,   // free-air flow of one fan (~4 CFM)
  p_max_pa: 22,        // static pressure of one fan
  power_w: 0.45, rpm: 7500, blades: 7,
  label: '2 × 30 mm fans per row, pulling; exhaust ducted away from the flour',
});

export function heatsinkById(id) {
  return HEATSINKS.find(h => h.id === id) || HEATSINKS[0];
}

/** Derived geometry of one sink (mm). */
export function heatsinkGeometry(hs) {
  const [b0, b1] = hs.base.u, width = b1 - b0, L = BASE_LENGTH_MM;
  const wBase1 = BASE_W0 - hs.base.t, wTip = wBase1 - hs.fin.h;
  const g = {b0, b1, width, L, wBase0: BASE_W0, wBase1, wTip, type: hs.type};
  if (hs.type === 'xcut') {
    g.pitchY = L / hs.fin.n;
    g.gap = g.pitchY - hs.fin.t;
    g.fill = hs.fin.t / g.pitchY;                   // solid fraction of the fin layer
  } else if (hs.type === 'long') {
    g.pitchU = width / hs.fin.n;
    g.gap = g.pitchU - hs.fin.t;
    g.fill = hs.fin.t / g.pitchU;
  } else {
    g.pitchU = width / hs.fin.nu;
    g.pitchY = L / hs.fin.ny;
    g.gap = Math.min(g.pitchU, g.pitchY) - hs.fin.d;
    g.fill = Math.PI * hs.fin.d ** 2 / 4 / (g.pitchU * g.pitchY);
  }
  return g;
}
