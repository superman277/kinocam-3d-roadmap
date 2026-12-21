// Run from the repository root with node bar/check_presets.mjs.
import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {unpack} from './js/presets.js';
import {DEFAULT_DESIGN,NIR_DESIGN,SINKS,OPTICS,thermalGeometry} from './js/lens_config.js';
import {buildModel} from './js/thermal_core.js';
import {quickHeat} from './js/quick_heat.js';
import {makeLoads} from './js/loads.js';
import {bands} from './js/flour_spectrum.js';
import {referenceE,cameraCounts} from './js/fluorescence.js';

const dir='./bar/assets/presets/',index=JSON.parse(read(dir+'index.json'));
assert.equal(Object.keys(index).length,40);
assert.ok(bands.every(([v,h])=>v>=0&&v<=h&&h<=255));
const ref=cameraCounts(referenceE(20),25.723);
assert.equal(Math.max(...ref.samples.map(s=>s.mean)),13.48951);
assert.equal(ref.peak,19.96404);
assert.equal(ref.clipped,false);
const dim=cameraCounts(referenceE(20)/2,25.723);
assert.equal(dim.peak,ref.peak/2);
assert.equal(dim.clipMs,2*ref.clipMs);
assert.equal(cameraCounts(referenceE(20),25.723/2).peak,dim.peak);
assert.equal(cameraCounts(0,500).peak,0);
const justBelow=cameraCounts(referenceE(20),ref.clipMs-.001);
assert.equal(justBelow.clipped,false);
const limit=cameraCounts(referenceE(20),ref.clipMs);
assert.ok(limit.clipped&&limit.peak===255);
assert.ok(limit.samples.some(s=>s.clipped&&s.mean===null));
assert.ok(limit.samples.some(s=>!s.clipped&&s.mean!==null));
assert.equal(referenceE(20)/referenceE(40),4);
let tested=0;
for(const head of [DEFAULT_DESIGN,NIR_DESIGN]) for(let nLed=4;nLed<=8;nLed++){
  for(const [optic,{gap}] of Object.entries(OPTICS)){
    const key=[head.led,nLed,optic].join('-');
    const {res,lm}=unpack(read(dir+key+'.bin').buffer,index[key],{...head,optic,nLed,gap});
    assert.ok(Math.abs(lm.etaBand-index[key].eta)<1e-8);
    assert.ok(res.paths.length>100&&res.paths.every(p=>p.pts.length>0));
    for(const [sink,hs] of Object.entries(SINKS)){
      const d={...head,sink,hs,optic,nLed,gap},m=buildModel(thermalGeometry(d,1));
      const {steady,snaps}=quickHeat(m,makeLoads(d,res,m),25);
      assert.ok(steady.tj>25&&steady.T.every(Number.isFinite),key+' '+sink);
      assert.equal(!!steady.stats.filter,head.led==='nichia');
      assert.equal(snaps.at(-1).t,3600);
      assert.equal(snaps[0].hist.heatsinkMean,25);
      let prev=0;
      for(const {hist} of snaps){
        assert.ok(hist.tj>=prev-0.001&&hist.tj<=steady.tj+.001);
        prev=hist.tj;
      }
      tested++;
    }
  }
  console.log(head.led,nLed,'OK');
}
console.log(tested,'thermal cases passed');
