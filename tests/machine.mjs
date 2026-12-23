// Machine report and dimension export. They have to describe the heads that are mounted now, whatever the screen shows.
// Run from the repository root with node tests/machine.mjs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mountedDimensions, headTable} from '../js/machine_report.js';
import {UV_DESIGN, UV_BOX_DESIGN, NIR_BOX_DESIGN, UV_WATER_DESIGN, NIR_DESIGN, stringPower} from '../bar/js/lens_config.js';

const config = {...JSON.parse(readFileSync('config/dimensions.json', 'utf8')), station_spacing_mm: 160};
const boxes = {UV: {min: [-100, -77.2, 4], max: [100, 77.2, 182]}, NIR: {min: [-42, 100.5, 11], max: [42, 219.5, 75.6]}};
const view = {getConfig: () => config, getLedHardware: ch => ({bar: ch}), objectBoxMM: ch => boxes[ch]};
const uv = {led: 'nichia', d: UV_DESIGN, head: true, name: 'UV line head', Tj: 77.3, light: 21.8, pLine: 5.85, E: 2.92, eta: .2686, fwhm: 3.5, U: .82, input: 68.3, string: stringPower(UV_DESIGN), heat: {filter: 93, fins: 55}, t95: 3300};
const nir = {led: 'nir', d: NIR_DESIGN, head: false, name: 'B01 bar, Ø8 rod', Tj: 47, light: 5.1, pLine: .77, E: .38, eta: .15, fwhm: 4, U: .61, input: 13, string: null, heat: null, t95: null};

const rows = mountedDimensions(view, {height_mm: 230}, [uv, nir]), row = text => { const r = rows.filter(x => x.part.includes(text)); assert.equal(r.length, 1, text); return r[0]; };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' is not ' + b);
near(row('UV head as mounted').x, 200); near(row('UV head as mounted').y, 154.4); near(row('UV head as mounted').z, 178);
near(row('Free gap between').y, 23.3);
for (const H of [230, 400]) {
  const all = row('FULL ENCLOSURE, both stations, at camera height ' + H), top = H + config.objective.pupil_to_mount_mm + config.kinocam.height_mm + 10;
  near(all.x, 220); near(all.y, 219.5 + 77.2 + 20); near(all.zTo, top); near(all.zFrom, 0);
  // the enclosure takes in every part it is meant for
  for (const part of ['VIS station', 'NIR station']) { const s = rows.find(r => r.part.startsWith(part) && r.part.includes('height ' + H)); assert.ok(s && s.x <= all.x + 1e-9 && s.y <= all.y + 1e-9 && s.zTo <= all.zTo + 1e-9); }
}
assert.ok(rows.every(r => !/NaN|undefined/.test(JSON.stringify(r))));

// every head has its own note, and only the water-cooled one brings a cooling unit
for (const [d, word] of [[UV_BOX_DESIGN, 'never cover it'], [UV_WATER_DESIGN, 'small cooling unit']]) {
  const list = mountedDimensions(view, {height_mm: 230}, [{...uv, d}, nir]);
  assert.ok(list.find(r => r.part.includes('UV head as mounted')).note.includes(word)); assert.equal(list.filter(r => r.part.startsWith('Cooling unit')).length, d === UV_WATER_DESIGN ? 1 : 0);
}

// both stations as the viewer starts: the NIR head says that it has no drawings of its own, and no filter
const nirHead = {...nir, d: NIR_BOX_DESIGN, head: true, name: 'NIR line head without fan', string: stringPower(NIR_BOX_DESIGN), heat: {filter: null, fins: 42}, t95: 4680};
const both = mountedDimensions(view, {height_mm: 230}, [{...uv, d: UV_BOX_DESIGN}, nirHead]), start = headTable({...uv, d: UV_BOX_DESIGN}, nirHead), of = name => start.find(r => r[0].startsWith(name));
assert.match(both.find(r => r.part.includes('NIR head as mounted')).note, /has not been drawn yet/); assert.ok(both.some(r => r.part === 'T-Light driver (two for the UV head, two for the NIR head)'));
assert.match(of('Optic')[1], /ZWB2/); assert.match(of('Optic')[2], /no filter/); assert.match(of('Driver')[2], /one per bar, 4\.7 of 18 W/); assert.equal(of('Hottest point')[2], '–'); assert.equal(of('Cooler')[2], '42 °C');
assert.ok(rows.some(r => r.part === 'T-Light driver (two for the UV head)'));

const table = headTable(uv, nir), cell = name => table.find(r => r[0].startsWith(name));
assert.ok(table.every(r => r.length === 3 && r.every(v => typeof v === 'string' && !/NaN|undefined|null/.test(v))));
assert.deepEqual(cell('Light on the').slice(1), ['5.85 W', '0.77 W']);
assert.deepEqual(cell('Hottest point').slice(1), ['93 °C', '–']);
assert.match(cell('Driver')[1], /18\.0 of 18 W/);
console.log('machine report: ' + rows.length + ' sizes and ' + table.length + ' head values agree with the mounted heads');
