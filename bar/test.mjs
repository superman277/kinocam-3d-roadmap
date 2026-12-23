import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import {duct} from './js/flow.js';
import {UV_DESIGN,UV_FAN_DESIGN,UV_BOX_DESIGN,NIR_BOX_DESIGN,UV_WATER_DESIGN,START,LEDS,maxCurrent,B01_DESIGN as UV,NIR_DESIGN as NIR,thermalGeometry,ledPoint,traceConfig,checkClearances,b01Optics,opticsFor,withOptic,isHead,stringPower,toWorld} from './js/lens_config.js';
import {traceBar,lineMetrics} from './js/optics_core.js';
import {traceHead,HEAD,HEADS,HEAD_ASSETS,sameLight,filterAlpha} from './js/uvhead_optics.js';
import {unpackHeat,headHeat,headEnd,finHeat,hoodHeat,HEAD_T_END,LOST_NIR,headYZ} from './js/uvhead_heat.js';
const near=(a,b,tol,what)=>assert(Math.abs(a-b)<=tol,`${what}: ${a} instead of ${b}`);
const closes=t=>Math.abs([...Object.values(t.loss),...Object.values(t.absorbed)].reduce((v,x)=>v+x,t.flour)-1)<1e-8;

// ---- both stations start with the head without fan
assert.deepEqual(Object.entries(START).map(([led,d])=>[led,d.led,d.optic,d.nLed]),[['nichia','nichia','rodbox',8],['nir','nir','rodbox',8]]);
// ---- B01 bar, for comparison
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

// ---- the two heads for 1.5 W/cm²: they trace like the head with fans, which was checked above
for(const d of [UV_BOX_DESIGN,UV_WATER_DESIGN]){
 assert.equal(sameLight(d.optic),'rodfan');assert.equal(HEADS[d.optic],HEADS.rodfan);assert(checkClearances(d).ok);assert.equal(d.airQ,undefined);
 const a=traceHead(traceConfig(d),{nRays:20000,keepPaths:0}),b=traceHead(traceConfig(UV_FAN_DESIGN),{nRays:20000,keepPaths:0});assert.equal(a.flour,b.flour);
}
/** Light in the middle of the line, W/cm²: 23.26 W of UV from both bars belong to 4.0. */
const middle=(d,tj)=>4*2*d.nLed*ledPoint(d,tj).pOpt/23.26;
/** The reports compare at the same light: the current that gives B W/cm² with warm LEDs. */
const lit=(D,d,B=1.5)=>{let H,c=d.current;for(let i=0;i<12;i++){H=headHeat(D,{...d,current:c});c*=B/middle({...d,current:c},H.tj)}return H};

// ---- without fan: heat, against the numbers of its simulation report
{
 const D=fields(HEAD_ASSETS.rodbox),at=(o,B)=>lit(D,{...UV_BOX_DESIGN,...o},B),H=at({}),s=H.steady,bad=at({safe:true}),hot=at({ambient:35}),worst=at({ambient:35,safe:true});
 near(s.chip,60.8,.4,'LED chip');near(s.worst,62.6,.4,'hottest LED');near(s.fins,50.5,.4,'hood');near(s.filter,66.8,1,'filter');near(s.lens,63.8,1,'lens');near(s.probe,54,.5,'probe');near(middle(UV_BOX_DESIGN,headHeat(D,UV_BOX_DESIGN).tj),1.5,.02,'W/cm² in the middle at the standard current');
 near(bad.steady.chip,68.5,.6,'LED chip, pessimistic');near(bad.steady.worst,70.4,.6,'hottest LED, pessimistic');near(bad.steady.fins,55,.5,'hood, pessimistic');
 near(hot.steady.worst,73.2,.5,'hottest LED in a room at 35 °C');near(hot.steady.filter,77,1.2,'filter, 35 °C');near(worst.steady.worst,81,.8,'the same, pessimistic');near(at({ambient:35},2).steady.worst,87.2,1,'2.0 W/cm² for hours, 35 °C');
 near(hoodHeat(s.S,25,D.box.sim),s.P,.01,'the hood gives away all heat');
 let last=0;for(const {t,hist} of H.snaps){assert(hist.tj>=last-1e-6&&hist.tj<=H.tj+.01);last=hist.tj;assert(t<=headEnd('rodbox'))}
 near(H.t95/60,74.5,5,'minutes until 95 % warm');near(bad.t95/60,87.9,6,'the same, pessimistic');
 const f=H.field(H.at(Infinity));near(f.filter(0,24),s.filter,1.2,'middle of the filter');for(const [x,y,z,v] of [[20,43,60,51.1],[-120,43,60,48.5],[20,43,34,50.3],[0,30,90,53.2]])near(f.sink(x,y,z),v,.5,'hood at '+[x,y,z]);assert(f.carrier(0,35,60)>f.sink(0,43,60),'heat flows from the carrier to the hood');
}
// ---- the same head at the NIR station: 980 nm LEDs, no filter. No report exists for it, so these checks are about physics, not about numbers of a design
{
 for(let nLed=4;nLed<=8;nLed++){
  const d={...NIR_BOX_DESIGN,nLed},t=traceHead(traceConfig(d),{nRays:200000,keepPaths:200}),m=lineMetrics(t);
  near(m.etaBand,.409,.004,nLed+' NIR LEDs, share on the line');assert(closes(t));assert.equal(t.absorbed.filter,0);assert(checkClearances(d).ok);
  near(1-t.flour-t.loss.escaped,LOST_NIR,.004,'NIR light that stays in the head');
  for(const {pts,status} of t.paths)if(status==='flour')near(toWorld(d,...pts.at(-1).slice(1))[1],0,1e-6,'ray ends on the flour');
 }
 assert.equal(sameLight('rodbox','nir'),'rodbox');assert.equal(maxCurrent(NIR_BOX_DESIGN),.7);
 const D=fields(HEAD_ASSETS.rodbox),H=headHeat(D,NIR_BOX_DESIGN),s=H.steady,p=ledPoint(NIR_BOX_DESIGN,s.chip);
 near(p.pEl,.7*LEDS.nir.vf(.7,s.chip),1e-9,'NIR LED');near(s.P,8*(p.pEl-p.pOpt*(1-LOST_NIR)),.01,'all power that is not light leaving the head is heat');near(hoodHeat(s.S,25,D.box.sim),s.P,.01,'the hood gives away all heat');
 assert(s.P<headHeat(D,UV_BOX_DESIGN).steady.P,'less heat than with UV');assert(s.chip>s.board&&s.board>s.carrier&&s.carrier>s.fins&&s.rails>s.leg);assert(s.chip<LEDS.nir.tjMax&&headHeat(D,{...NIR_BOX_DESIGN,ambient:35,safe:true}).steady.worst<LEDS.nir.tjMax);
 assert.equal(s.filter,null);near(s.lens,s.rails,1e-9,'no filter, so the lens is as warm as its rails');
 let last=0;for(const {t,hist} of H.snaps){assert(hist.tj>=last-1e-6&&hist.tj<=H.tj+.01);last=hist.tj;assert.equal(hist.filterMax,null);assert(t<=headEnd('rodbox'))}assert(H.t95>1800&&H.t95<headEnd('rodbox'));
 const f=H.field(H.at(Infinity)),end=H.at(headEnd('rodbox'));near(f.lens(0,26.5),s.rails,1.5,'field of the lens');near(end.lensMax,s.lens,1,'lens at the end of the warm-up');near(end.chip,s.chip,1,'LED at the end of the warm-up');assert(Object.values(f).every(v=>typeof v!=='number'||Number.isFinite(v)));
}
// ---- water-cooled: heat, against the numbers of its simulation report
{
 const D=fields(HEAD_ASSETS.rodwater),at=(o,B)=>lit(D,{...UV_WATER_DESIGN,...o},B),H=at({}),s=H.steady,bad=at({safe:true}),nir={nirOn:true,flow:D.water.qNir};
 near(s.chip,36.3,.3,'LED chip');near(s.worst,37.9,.3,'hottest LED');near(s.fins,26.7,.2,'water into the head');near(s.filter,45.5,.8,'filter');near(s.probe,30.2,.3,'probe');near(middle(UV_WATER_DESIGN,headHeat(D,UV_WATER_DESIGN).tj),1.5,.02,'W/cm² in the middle at the standard current');assert(s.waterOut>s.fins&&s.waterOut<s.fins+.3);
 near(bad.steady.chip,40.7,.6,'LED chip, pessimistic');near(bad.steady.worst,42.3,.6,'hottest LED, pessimistic');near(at({ambient:35}).steady.worst,48.2,.5,'hottest LED in a room at 35 °C');near(at({ambient:35,safe:true}).steady.worst,52.9,.7,'the same, pessimistic');
 near(at({...nir,ambient:35}).steady.worst,52.9,.6,'with the NIR lamp, 35 °C');near(at({...nir,ambient:35,safe:true}).steady.worst,64.8,1,'the same, pessimistic');near(at({ambient:35},2).steady.worst,52.7,.7,'2.0 W/cm², 35 °C');near(headHeat(D,{...UV_WATER_DESIGN,current:1.1,ambient:35}).steady.worst,73.3,2,'the old 1.1 A, 35 °C');
 for(let q=.35,p=Infinity;q<=2;q+=.05){const t=headHeat(D,{...UV_WATER_DESIGN,flow:q}).tj;assert(t<p+1e-6,'more water, cooler LEDs');p=t}
 let last=0;for(const {t,hist} of H.snaps){assert(hist.tj>=last-1e-6&&hist.tj<=H.tj+.01);last=hist.tj;assert(t<=headEnd('rodwater'))}
 near(H.t95/60,6.3,2,'minutes until 95 % warm');near(bad.t95/60,16.2,4,'the same, pessimistic');
}
assert.equal(maxCurrent(UV_BOX_DESIGN),.65);assert.equal(maxCurrent(UV_DESIGN),1.2);assert.equal(maxCurrent(NIR),.7);assert.equal(maxCurrent(UV),1);

// ---- changing the optic keeps the station and its LEDs, and brings the right head
for(const led of ['nichia','nir'])for(const optic of opticsFor(led)){
 const from=led==='nir'?NIR:UV_DESIGN,d=withOptic({...from,nLed:5,ambient:30},optic);
 assert.equal(d.led,led);assert.equal(d.nLed,5);assert.equal(d.ambient,30);assert.equal(d.L,isHead(d)?HEADS[optic].L:34);
}
assert.deepEqual(opticsFor('nir').filter(k=>HEADS[k]),['rodbox']);assert.deepEqual(opticsFor('nichia').slice(0,4).sort(),Object.keys(HEADS).sort());for(const led in START)assert.equal(opticsFor(led)[0],START[led].optic);
assert.equal(withOptic({...UV_DESIGN,current:.9},'rodfan').current,.9);
// a head for less light comes with its own current, and the way back too
assert.equal(withOptic(UV_DESIGN,'rodbox').current,.42);assert.equal(withOptic(UV_BOX_DESIGN,'rodwater').current,.39);assert.equal(withOptic(UV_WATER_DESIGN,'rodlens').current,1.1);
assert.equal(withOptic(UV_WATER_DESIGN,'rodbox').flow,undefined);assert.equal(withOptic(UV_FAN_DESIGN,'rodwater').airQ,undefined);
const line=(d,tj)=>JSON.parse(read(new URL('./assets/presets/index.json',import.meta.url)))[[d.led,d.nLed,d.optic].join('-')].eta*2*d.nLed*ledPoint(d,tj).pOpt;
near(line(UV_DESIGN,H.tj),5.9,.1,'W on the line, whole head');
near(line(UV_FAN_DESIGN,57.8),6.2,.1,'W on the line, head with fans');
near(line(UV_BOX_DESIGN,60.8),2.33,.04,'W on the line, head without fan');near(line(NIR_BOX_DESIGN,50.3),2.76,.03,'W on the line, NIR head without fan');near(line(UV_WATER_DESIGN,36.3),2.33,.04,'W on the line, water-cooled head');
console.log('new UV heads, standard, with fans, without fan and water-cooled: share, drive, heat and warm-up agree with the design');
