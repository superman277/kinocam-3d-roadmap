// Run from the repository root with node bar/check_presets.mjs.
import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {unpack,traceFile} from './js/presets.js';
import {UV_DESIGN,UV_FAN_DESIGN,UV_BOX_DESIGN,NIR_BOX_DESIGN,UV_WATER_DESIGN,B01_DESIGN,NIR_DESIGN,SINKS,OPTICS,b01Optics,thermalGeometry} from './js/lens_config.js';
import {buildModel} from './js/thermal_core.js';
import {quickHeat} from './js/quick_heat.js';
import {makeLoads} from './js/loads.js';
import {firstNm,stepNm,counts} from './js/flour_spectrum.js';
import {mWPerCount,referenceMs,referenceE,cameraCounts} from './js/fluorescence.js';

const dir='./bar/assets/presets/',index=JSON.parse(read(dir+'index.json'));
assert.equal(Object.keys(index).length,65);                 // 55 files: three of the UV line heads share their rays
assert.ok(Object.values(index).every(i=>i.tj>25&&i.tj<130));
// the line heads: one trace per LED count, ray points inside the head or on their way to the flour
for(const [design,share,tj] of [[UV_DESIGN,.2686,77],[UV_FAN_DESIGN,.2665,57.8],[UV_BOX_DESIGN,.2665,60.8],[UV_WATER_DESIGN,.2665,36.3],[NIR_BOX_DESIGN,.4091,50.3]])for(let nLed=4;nLed<=8;nLed++){
  const key=[design.led,nLed,design.optic].join('-'),{res,lm}=unpack(read(dir+traceFile({...design,nLed})).buffer,index[key],{...design,nLed});
  if(nLed===8)assert.ok(Math.abs(index[key].tj-tj)<1,key+' stored LED temperature');
  assert.ok(Math.abs(lm.etaBand-index[key].eta)<1e-8&&Math.abs(lm.etaBand-share)<.0015,key);
  assert.ok(res.paths.length>8000&&res.paths.every(p=>p.pts.length>0&&p.pts[0][2]===0));
  assert.ok(lm.prof.length===res.nx&&lm.prof[0]<lm.prof[res.nx>>1]);
}
console.log('line heads: 25 settings OK');
const near=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),a+' is not '+b);
assert.ok(counts.length===141&&counts.every(v=>v>=0&&v<=255));
const at450=samples=>{const v=samples.filter((_,i)=>Math.abs(firstNm+stepNm*i-450)<=10).map(s=>s.mean);return v.reduce((a,b)=>a+b)/v.length};
const ref=cameraCounts(referenceE(),referenceMs);
near(Math.max(...ref.samples.map(s=>s.mean)),Math.max(...counts));
assert.equal(ref.clipped,false);
// the calibration itself: 200 counts at 450 nm take 200 times the UV of one, also behind any head
near(at450(cameraCounts(mWPerCount*200/1000,referenceMs).samples),200);
near(at450(cameraCounts(1,10).samples),1000/mWPerCount*10/referenceMs);
const dim=cameraCounts(referenceE()/2,referenceMs);
near(dim.peak,ref.peak/2);
near(dim.clipMs,2*ref.clipMs);
near(cameraCounts(referenceE(),referenceMs/2).peak,dim.peak);
assert.equal(cameraCounts(0,500).peak,0);
// a line that is 1.3 times brighter at one spot clips 1.3 times sooner, its mean stays
const uneven=cameraCounts(referenceE(),referenceMs,{spread:1.3});
near(uneven.peak,1.3*ref.peak);near(uneven.clipMs,ref.clipMs/1.3);near(at450(uneven.samples),at450(ref.samples));
near(cameraCounts(1,10,{cal:2*mWPerCount}).peak,cameraCounts(1,10).peak/2);
assert.equal(cameraCounts(referenceE(),ref.clipMs*.99999).clipped,false);
const limit=cameraCounts(referenceE(),ref.clipMs);
assert.ok(limit.clipped&&limit.peak===255);
assert.ok(limit.samples.some(s=>s.clipped&&s.mean===null));
assert.ok(limit.samples.some(s=>!s.clipped&&s.mean!==null));
let tested=0;
const half=process.argv[2];                              // nichia or nir: only one of the two stations
for(const head of [B01_DESIGN,NIR_DESIGN].filter(h=>!half||h.led===half)) for(let nLed=4;nLed<=8;nLed++){
  for(const optic of b01Optics){
    const {gap}=OPTICS[optic];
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
      if(sink==='passive')assert.ok(Math.abs(steady.tj-index[key].tj)<.01,key+' stored LED temperature');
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
