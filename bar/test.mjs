import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {duct} from './js/flow.js';
import {UV_DESIGN,UV_FAN_DESIGN,B01_DESIGN as UV,NIR_DESIGN as NIR,thermalGeometry,ledPoint,traceConfig,checkClearances,b01Optics,opticsFor,withOptic,isHead,stringPower,toWorld} from './js/lens_config.js';
import {traceBar,lineMetrics} from './js/optics_core.js';
import {traceHead,HEAD,HEADS,filterAlpha} from './js/uvhead_optics.js';
import {unpackHeat,headHeat,finHeat,HEAD_T_END,headYZ} from './js/uvhead_heat.js';
const near=(a,b,tol,what)=>assert(Math.abs(a-b)<=tol,`${what}: ${a} instead of ${b}`);
const closes=t=>Math.abs([...Object.values(t.loss),...Object.values(t.absorbed)].reduce((v,x)=>v+x,t.flour)-1)<1e-8;

// ---- B01 bar: NIR station and comparison
for(const d of [UV,NIR]){
 for(let nLed=4;nLed<=8;nLed++)for(const optic of b01Optics){
  const a={...d,nLed,optic};
  const trace=traceBar(traceConfig(a),{nRays:10000,keepPaths:0}), line=lineMetrics(trace);
  assert(line.etaBand>0 && line.etaBand<trace.flour && line.U>=0 && line.U<=1);
  assert.equal(!!trace.absorbed.filter,a.led==='nichia');
  assert.equal(thermalGeometry(a).parts.some(t=>t.mat===4),a.led==='nichia');
  assert(closes(trace));
  assert(checkClearances(a).ok);
 }
}
assert.equal(12*ledPoint(UV,25).pEl,36);
assert.equal(16*ledPoint({...UV,current:1},25).pEl,61.6);
for(let speed of [.5,.75,1])for(let length of [.5,1,2,3]){
 const {pressure,q,v,Re,hose,fins,effective}=duct({speed,length});
 assert(Math.abs(hose+fins-pressure)<1e-6&&pressure>0&&q>0&&Re<2300);
 assert(duct({speed,length:length+.1}).q<q && duct({speed:speed*.9,length}).q<q);
 console.log(JSON.stringify({speed,length,pressure,q,v,Re,hose,fins,effective}));
}
assert(Math.abs(duct({N:40}).q/duct({N:10}).q-1)<.001);

// ---- new UV head: light. The design calculation gives 26.9 % on 50 x 4 mm, its independent check 26.86 %.
for(let nLed=4;nLed<=8;nLed++){
 const d={...UV_DESIGN,nLed},t=traceHead(traceConfig(d),{nRays:200000,keepPaths:200}),m=lineMetrics(t);
 near(m.etaBand,.2686,.004,nLed+' LEDs, share on the line'); assert(closes(t)); assert(checkClearances(d).ok);
 for(const {pts,status} of t.paths){
  assert.deepEqual(pts[0].slice(1).map(v=>Math.abs(v)<=HEAD.glow/2),[true,true]);
  if(status!=='flour')continue;
  const [,z]=toWorld(d,...pts.at(-1).slice(1)); near(z,0,1e-6,'ray ends on the flour');
  assert(pts.slice(0,-1).every(([x])=>Math.abs(x)<=HEAD.mirrorX+1e-6),'end mirrors keep the light inside');         // only the last 4 mm above the flour are open
 }
}
// the head with fans: the design calculation gives 26.68 %, its independent check 26.7 %
for(let nLed=4;nLed<=8;nLed++){
 const d={...UV_FAN_DESIGN,nLed},t=traceHead(traceConfig(d),{nRays:200000,keepPaths:200}),m=lineMetrics(t);
 near(m.etaBand,.2665,.004,nLed+' LEDs, fans, share on the line'); assert(closes(t)); assert(checkClearances(d).ok);
 for(const {pts,status} of t.paths)if(status==='flour')near(toWorld(d,...pts.at(-1).slice(1))[1],0,1e-6,'ray ends on the flour');
}
near(lineMetrics(traceHead({nLed:8,hFlour:2.5},{nRays:100000,keepPaths:0})).etaBand,.235,.02,'flour 2.5 mm higher');
near(Math.exp(-2*filterAlpha())*(1-((1.565-1)/(1.565+1))**2)**2,.75,1e-9,'filter transmission');
near(headYZ(0,HEAD.L)[1],0,1e-9,'the light axis meets the line');
assert.deepEqual(toWorld(UV_DESIGN,3,7).map(v=>v.toFixed(9)),headYZ(3,7).map(v=>v.toFixed(9)));

// ---- new UV head: drive. 1.1 A is the full 18 W of a T-Light channel with the 5 m cable.
near(stringPower(UV_DESIGN).watts,18,.1,'W per channel'); near(stringPower(UV_DESIGN).volts,16.4,.1,'V per channel');
near(2*8*ledPoint(UV_DESIGN,25).pEl,68.3,.1,'W per head');

// ---- new UV head: heat, against the numbers of the design
const fields=dir=>{const at=f=>new URL('./assets/'+dir+'/'+f,import.meta.url),b=read(at('heat.bin'));return unpackHeat(JSON.parse(read(at('heat.json'))),b.buffer.slice(b.byteOffset,b.byteOffset+b.length))};
const D=fields('uvhead');
const H=headHeat(D,UV_DESIGN),s=H.steady;
near(s.chip,77,1,'LED chip'); near(s.worst,82,1,'hottest LED'); near(s.filter,93,1.5,'filter'); near(s.fins,55,1,'fins'); near(s.pOpt,10.9,.1,'UV per bar');
near(finHeat(s.S,25),s.P,.01,'fins give away all heat');
near(headHeat(D,{...UV_DESIGN,current:1.15}).tj,79,1.2,'1.15 A'); near(headHeat(D,{...UV_DESIGN,ambient:35}).tj,88,1,'35 °C room');
let last=0;for(const {t,hist} of H.snaps){assert(hist.tj>=last-1e-6&&hist.tj<=H.tj+.01);last=hist.tj;assert(t<=HEAD_T_END)}
assert.equal(H.snaps[0].hist.tj,25); assert(H.t95>1800&&H.t95<HEAD_T_END);
const f=H.field(H.at(Infinity));near(f.filter(0,23),s.filter,1.2,'middle of the filter');near(f.sink(0,42,60),s.fins,4,'heatsink behind the LEDs');assert(f.filter(5.8,23)<f.filter(0,23)-6);

// ---- the head with fans: heat, against the numbers of its simulation report
{
 const D=fields('uvhead-fan'),H=headHeat(D,UV_FAN_DESIGN),s=H.steady,safe=headHeat(D,{...UV_FAN_DESIGN,safe:true}).steady;
 near(s.chip,57.8,.5,'LED chip'); near(s.worst,62.9,.5,'hottest LED'); near(s.filter,78.7,1,'filter'); near(s.lens,72,1.5,'lens'); near(s.probe,39,1,'probe'); near(s.airOut,31,1,'air leaves at');
 near(safe.chip,71.9,.6,'LED chip, data sheet'); near(safe.worst,77.1,.6,'hottest LED, data sheet'); near(safe.probe,52,1,'probe, data sheet');
 near(headHeat(D,{...UV_FAN_DESIGN,ambient:35}).tj,68.2,.6,'35 °C room'); near(headHeat(D,{...UV_FAN_DESIGN,airQ:7.3}).tj,68,1.5,'mat full'); near(headHeat(D,{...UV_FAN_DESIGN,airQ:25}).tj,54,1,'no mat');
 let last=0;for(const {t,hist} of H.snaps){assert(hist.tj>=last-1e-6&&hist.tj<=H.tj+.01);last=hist.tj;assert(t<=3600)}
 near(H.t95/60,8,1,'minutes until 95 % warm');near(headHeat(D,{...UV_FAN_DESIGN,safe:true}).t95/60,17.3,1.5,'the same, data sheet');
 const f=H.field(H.at(Infinity));near(f.filter(0,24),s.filter,1.2,'middle of the filter');near(f.sink(0,57,60),s.fins,3,'tube');assert(f.sink(30,57,60)<f.sink(-50,57,60),'the air warms up on its way to -X');
 near(headYZ(0,HEADS.rodfan.L,HEADS.rodfan)[1],0,1e-9,'the light axis meets the line');
}

// ---- changing the optic keeps the station and its LEDs, and brings the right head
for(const led of ['nichia','nir'])for(const optic of opticsFor(led)){
 const from=led==='nir'?NIR:UV_DESIGN,d=withOptic({...from,nLed:5,ambient:30},optic);
 assert.equal(d.led,led);assert.equal(d.nLed,5);assert.equal(d.ambient,30);assert.equal(d.L,isHead(d)?HEADS[optic].L:34);
}
assert(!opticsFor('nir').includes('rodlens')&&!opticsFor('nir').includes('rodfan'));
assert.equal(withOptic({...UV_DESIGN,current:.9},'rodfan').current,.9);
const line=(d,tj)=>JSON.parse(read(new URL('./assets/presets/index.json',import.meta.url)))[[d.led,d.nLed,d.optic].join('-')].eta*2*d.nLed*ledPoint(d,tj).pOpt;
near(line(UV_DESIGN,H.tj),5.9,.1,'W on the line, whole head');
near(line(UV_FAN_DESIGN,57.8),6.2,.1,'W on the line, head with fans');
console.log('new UV heads, standard and with fans: share, drive, heat and warm-up agree with the design');
