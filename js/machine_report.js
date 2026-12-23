/**
 * Data for the machine report and the dimension export: the two light heads as they are mounted now, with their calculated light
 * and heat, and the sizes measured on the 3D models. Nothing has been measured on a real part yet.
 */
import {START, CHANNEL_W, OPTICS, isHead, ledPoint, stringPower} from '../bar/js/lens_config.js';
import {preset, presetTj} from '../bar/js/presets.js';
import {loadHeat, headHeat} from '../bar/js/uvhead_heat.js';

const LINE_CM2 = 5 * .4;                                     // the 50 x 4 mm line
const DRAWER_MM = 130;                                      // of the line heads, from their CAD
const HEAD_NOTE = {rodlens: '4.25 kg. The two heatsinks are its long walls.', rodfan: '1.7 kg. Air goes in at +X and out at -X, beside the belt: leave about 100 mm free in front of the grilles.',
  rodbox: '1.4 kg. The housing is the cooler and gets 50 to 65 °C hot: leave 50 mm free on both sides and never cover it.', rodwater: '1.0 kg. Two water tubes of 8 mm leave at the rear and run to a small cooling unit outside the enclosure.'};
const HEAD_NAME = {rodlens: 'UV line head with heatsinks', rodfan: 'UV line head with fans', rodbox: 'UV line head without fan', rodwater: 'UV line head, water-cooled'};
/** The housing of the UV head at the NIR station. It runs cooler there, and nobody has drawn it as a NIR head yet. */
const NIR_HEAD = {name: 'NIR line head without fan', note: '1.4 kg. Sizes of the UV version, a NIR version has not been drawn yet. The housing is the cooler: leave 50 mm free on both sides and never cover it.'};

/**
 * Numbers of the head at a station. designs and results: what the Lighting Lab last sent (ui.js). Without them, or when the head was
 * changed since, the stored light of the same head is used.
 */
export async function headNumbers(led, designs, results) {
  const d = designs.get(led) || START[led], told = results.get(led), head = isHead(d);
  const shown = told && JSON.stringify(told.design) === JSON.stringify(d) ? told : null;
  const stored = shown ? null : await preset({...d}), heat = head ? headHeat(await loadHeat(d.optic), d) : null;
  const Tj = shown?.Tj ?? heat?.tj ?? presetTj(d) ?? 75, lamp = ledPoint(d, Tj), lm = shown || {eta: stored.lm.etaBand, fwhm: stored.lm.fwhm, U: stored.lm.U};
  const light = d.bars * d.nLed * lamp.pOpt, pLine = lm.eta * light, string = head ? stringPower(d) : null;
  return {led, d, head, Tj, light, pLine, E: pLine / LINE_CM2, eta: lm.eta, fwhm: lm.fwhm, U: lm.U, input: d.bars * d.nLed * ledPoint(d, 25).pEl, string, heat: heat?.steady ?? null, t95: heat?.t95 ?? null,
    name: head ? (led === 'nir' ? NIR_HEAD.name : HEAD_NAME[d.optic]) : 'B01 bar, ' + OPTICS[d.optic].short};
}

/** One table for both heads: [item, UV station, NIR station]. */
export function headTable(uv, nir) {
  const row = (item, f) => [item, f(uv), f(nir)], n = (v, digits, unit) => v == null ? '–' : v.toFixed(digits) + ' ' + unit;
  return [
    row('Head', h => h.name),
    row('LEDs', h => `${h.d.bars} × ${h.d.nLed} · ${h.led === 'nir' ? '980 nm, placeholder data' : 'Nichia NVSU233B, 365 nm'}`),
    row('Current per LED', h => n(h.d.current, 2, 'A')),
    row('Electrical input, cold', h => n(h.input, 1, 'W')),
    row('Driver', h => h.head ? `2 T-Lights, one per bar, ${h.string.watts.toFixed(1)} of ${CHANNEL_W} W per channel` : '1 driver for both bars'),
    row('Optic', h => h.head ? 'Ø10 mm quartz rod, ' + (h.led === 'nir' ? 'no filter' : 'ZWB2 filter 2 mm') + ', cylinder lens' : OPTICS[h.d.optic].label.replace('B01 · ', '') + (h.led === 'nir' ? ', no filter' : ', ZWB2 filter 2 mm')),
    row('Light leaving the LEDs, warm', h => n(h.light, 1, 'W')),
    row('Light on the 50 × 4 mm line', h => n(h.pLine, 2, 'W')),
    row('Share that reaches the line', h => n(100 * h.eta, 1, '%')),
    row('Mean irradiance on the line', h => n(h.E, 2, 'W/cm²')),
    row('Width of the light, half maximum', h => n(h.fwhm, 1, 'mm')),
    row('Evenness along the middle 46 mm, lowest / highest', h => n(100 * h.U, 0, '%')),
    row('LED chip, warm', h => n(h.Tj, 0, '°C')),
    row('Hottest point of the filter', h => n(h.heat?.filter, 0, '°C')),
    row('Cooler: heatsink, hood or water', h => n(h.heat?.fins, 0, '°C')),
    row('95 % warm after', h => h.t95 == null ? '–' : (h.t95 / 60).toFixed(0) + ' min'),
  ];
}

/**
 * Envelopes for the enclosure: cameras, mounted heads, one station, both stations. In mm, X along the imaged line, Y along the belt,
 * Z up from the mean flour. view: the 3D scene, heights: camera heights to list.
 */
export function mountedDimensions(view, m, heads) {
  const d = view.getConfig(), k = d.kinocam, o = d.objective, A = o.pupil_to_mount_mm, S = d.station_spacing_mm, t = d.t_light, ears = k.width_y_mm + 31;
  const rows = [], box = {}, size = b => ({x: b.max[0] - b.min[0], y: b.max[1] - b.min[1], z: b.max[2] - b.min[2], zFrom: b.min[2], zTo: b.max[2]});
  for (const [name, y] of [['VIS', 0], ['NIR', S]]) {
    rows.push({part: `KinoCam ${name} body (without objective)`, x: k.depth_x_mm, y: k.width_y_mm, z: k.height_mm,
      note: `Axis at Y = ${Math.round(y)} mm. Mounting ears add 15.5 mm on each side in Y (about 81 mm across the ears).` + (name === 'NIR' ? ' Same camera as VIS.' : '')});
    rows.push({part: `${name} objective (Thorlabs MVL16M23)`, x: o.barrel_diameter_mm, y: o.barrel_diameter_mm, z: A,
      note: 'Ø 33.5 mm; M27 × 0.5 filter thread at the front' + (name === 'NIR' ? ' (700 nm long-pass goes here).' : ' (400–420 nm long-pass recommended).')});
    rows.push({part: `${name} camera + objective`, x: k.depth_x_mm, y: ears, z: A + k.height_mm, zFrom: m.height_mm, zTo: m.height_mm + A + k.height_mm,
      note: `Objective front ${m.height_mm} mm above the flour (adjustable 200–400 mm). Allow about 30 mm above for the M12 connector and the cable bend.`});
  }
  for (const [ch, h, station] of [['UV', heads[0], 'VIS'], ['NIR', heads[1], 'NIR']]) {
    const b = box[ch] = view.objectBoxMM(view.getLedHardware(ch).bar);
    if (!b) continue;
    rows.push({part: `${ch} head as mounted: ${h.name} (under ${station})`, ...size(b), note: h.head
      ? `${ch === 'NIR' ? NIR_HEAD.note : HEAD_NOTE[h.d.optic]} Plugs and cables leave at the rear (-X), room for them is not included. The glass drawers slide out to +X: leave about ${DRAWER_MM} mm free on that side for service.`
      : `${h.d.bars} × ${h.d.nLed} LEDs with heatsinks and optic. Bracket and cables not included.`});
  }
  if (box.UV && box.NIR) {
    rows.push({part: 'Free gap between the two heads along the belt', y: box.NIR.min[1] - box.UV.max[1], exact: true, note: 'From the UV head to the NIR head, both as mounted.'});
    for (const H of [...new Set([m.height_mm, 400])]) {
      const top = H + A + k.height_mm + 10;
      const around = (b, y) => ({min: [Math.min(b.min[0], -k.depth_x_mm / 2) - 10, Math.min(b.min[1], y - ears / 2) - 10, Math.max(0, b.min[2] - 10)], max: [Math.max(b.max[0], k.depth_x_mm / 2) + 10, Math.max(b.max[1], y + ears / 2) + 10, top]});
      const a = around(box.UV, 0), b = around(box.NIR, S);
      rows.push({part: `VIS station (camera + UV head) at camera height ${H} mm, +10 mm all round`, ...size(a), note: 'Add about 30 mm above the camera for the cable.'});
      rows.push({part: `NIR station (camera + NIR head) at camera height ${H} mm, +10 mm all round`, ...size(b), note: 'Add about 30 mm above the camera for the cable.'});
      rows.push({part: `FULL ENCLOSURE, both stations, at camera height ${H} mm, +10 mm all round`, ...size({min: a.min.map((v, i) => Math.min(v, b.min[i])), max: a.max.map((v, i) => Math.max(v, b.max[i]))}),
        note: `From the UV head to the NIR head (${Math.round(S)} mm between the axes). Add about 30 mm above the cameras for the cables, and the service room of the drawers.`});
    }
  }
  rows.push({part: 'Pitch between the two station axes (VIS → NIR)', y: S, exact: true, note: 'Two enclosures side by side along the belt must fit this pitch, or share one enclosure.'});
  const two = heads.filter(h => h.head).map(h => h.led === 'nir' ? 'NIR' : 'UV');
  if (two.length) rows.push({part: `T-Light driver (two for the ${two.join(' head, two for the ')} head)`, x: t.depth_x_mm, y: t.width_y_mm, z: t.height_mm, exact: true, note: 'Stands outside the enclosure, 5 m cable to the head.'});
  if (heads[0].d.optic === 'rodwater') rows.push({part: 'Cooling unit of the water-cooled UV head', x: 385.5, y: 156, z: 64, exact: true, note: 'Stands outside the enclosure in clean, dry air, up to 10 m away. Two tubes of 8 mm to the head. The NIR head can use the same unit.'});
  return rows;
}
