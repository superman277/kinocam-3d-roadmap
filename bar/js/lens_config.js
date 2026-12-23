import {opticalStack} from './stack.js';
import {duct} from './flow.js';
import eff from '../../js/effi_section.js';
import {HEAD, HEAD_FAN, HEADS} from './uvhead_optics.js';
import {LEDS, headLed} from './leds.js';
export {LEDS};
/**
 * Shared configuration of the two light heads: optics, the standard designs and the builders that turn a
 * design into ray-trace elements (optics_core, uvhead_optics) and voxel parts (thermal_core). The LEDs are in leds.js.
 * Both stations start with the head without fan ('rodbox'), whose housing is the cooler. UV station, options: the head with two heatsinks ('rodlens'),
 * with fans ('rodfan') or water-cooled ('rodwater'). Comparison at both stations: the earlier B01 bar with its four inserts.
 * All lengths in mm, angles in degrees.
 */

export const OPTICS = {
 rodbox:{label:'UV head without fan · the housing is the cooler, made for 1.5 W/cm², 2.0 for 10 minutes',short:'UV head without fan',type:'head',gap:0,level:1.5,
  nir:{label:'NIR head without fan · the housing is the cooler, no filter',short:'NIR head without fan',level:0}},
 rodlens:{label:'UV head with heatsinks · two large heatsinks are its long walls',short:'UV head with heatsinks',type:'head',gap:0},
 rodfan:{label:'UV head with fans · half as high as the one with heatsinks',short:'UV head with fans',type:'head',gap:0},
 rodwater:{label:'UV head, water-cooled · small cooling unit, made for 1.5 W/cm²',short:'UV head, water-cooled',type:'head',gap:0,level:1.5},
 ellipse:{label:'B01 · machined ellipse',short:'Machined ellipse',plain:'Machined mirror',type:'ellipse',gap:6.6},
 rod8:{label:'B01 · Ø8 fused silica rod',short:'Ø8 rod',plain:'Glass rod, Ø8 mm',type:'rod',D:8,gap:4.2},
 pcx:{label:'B01 · PCX cylinder',short:'PCX cylinder',plain:'Cylinder lens',type:'pcx',gap:5.8,ct:3.4,R:3.65,H:7},
 bare:{label:'B01 · no front optic',short:'Bare',plain:'No lens',type:'bare',gap:0}
};
/** The same, in the words of a station. */
export const opticAt=(optic,led)=>led==='nir'&&OPTICS[optic].nir?{...OPTICS[optic],...OPTICS[optic].nir}:OPTICS[optic];
export const SINKS={
 passive:{label:'Standard passive',base:5,finH:35,finT:1.5,n:6,uIn:16,uOut:16},
 large:{label:'Tall passive',base:5,finH:48,finT:1.5,n:7,uIn:19,uOut:19},
 duct:{label:'Remote blower',base:5,finH:20,finT:1.3125,n:8,uIn:14,uOut:14},
 eff:{label:'Effilux · photo estimate',base:5,finH:44,finT:1.5,n:10,uIn:14,uOut:37}
};
for(let p of Object.values(SINKS))p.finPitch=(p.uIn+p.uOut-p.finT)/(p.n-1)
/** Heatsink of the UV head with heatsinks, fins upright. */
export const HEAD_SINK={label:'Fischer SK 47 · 200 × 40 × 150 mm',base:10,finH:30,finT:2.7,n:18,finPitch:10,uIn:0,uOut:0};
/** Cooler of the UV head with fans: a closed tube with the fins inside, air blown through it. */
export const FAN_SINK={label:'Fischer LAM 4 tube with 24 V fan',base:3,finH:34,finT:1,n:0,finPitch:0,uIn:0,uOut:0};
/** Cooler of the UV head without fan: its hood, roof and side walls in one folded sheet. */
export const HOOD_SINK={label:'Hood of the head · 3 mm aluminium',base:3,finH:0,finT:1,n:0,finPitch:0,uIn:0,uOut:0};
/** Cooler of the water-cooled UV head: a channel through each carrier and a small unit with radiator, pump and fans. */
export const WATER_SINK={label:'Water channel, small cooling unit',base:0,finH:0,finT:1,n:0,finPitch:0,uIn:0,uOut:0};
/** The UV head with heatsinks: 8 LEDs per bar at 1.1 A per string, one T-Light per bar. */
export const UV_DESIGN = {led:'nichia',nLed:8,current:1.1,bars:2,optic:'rodlens',gap:0,L:HEAD.L,tilt:HEAD.tilt,yAim:0,
 filter:'led',filterT:HEAD.filter.t,filterW:HEAD.filter.width,filterZ0:HEAD.filter.w0,xm:HEAD.mirrorX,Rend:HEAD.mirrorR,hFlour:0,fanSpeed:1,hoseLength:1,sink:'sk47',hs:HEAD_SINK,ambient:25};
/** The UV head with fans. airQ: air per bar in m³/h (16 with new filter mats). safe: cooler only as good as its data sheet, poor contacts. */
export const UV_FAN_DESIGN = {...UV_DESIGN,optic:'rodfan',L:HEAD_FAN.L,tilt:HEAD_FAN.tilt,filterZ0:HEAD_FAN.filter.w0,sink:'lam4',hs:FAN_SINK,airQ:16,safe:false};
const {airQ:_air,...LIGHT_PARTS}=UV_FAN_DESIGN;
/** Two heads for less light: 1.5 W/cm² in the middle of the line for hours, 2.0 at most. Light path and camera gap are those of the head with fans. safe: the pessimistic case.
 * Without fan: the housing is the cooler. */
export const UV_BOX_DESIGN={...LIGHT_PARTS,optic:'rodbox',current:.42,sink:'hood',hs:HOOD_SINK};
/** The same head at the NIR station: 980 nm LEDs on the same boards, nothing in the seat of the filter. The LEDs are placeholders, the light and heat of this version were never simulated on their own. */
export const NIR_BOX_DESIGN={...UV_BOX_DESIGN,led:'nir',filter:'empty',filterT:0,current:.70};
/** Water-cooled. flow: water through the head in l/min (1.5 with 5 m of tube there and back). nirOn: the NIR lamp hangs on the same cooling unit. */
export const UV_WATER_DESIGN={...LIGHT_PARTS,optic:'rodwater',current:.39,sink:'water',hs:WATER_SINK,flow:1.5,nirOn:false};
/** The earlier B01 bar, kept as a comparison. */
export const B01_DESIGN = {led:'nichia',nLed:6,current:.80,bars:2,optic:'rod8',gap:4.2,L:34,tilt:35,yAim:0,
 filter:'led',filterT:2,filterW:12,filterZ0:.6,xm:25.5,Rend:0,hFlour:0,fanSpeed:1,hoseLength:1,sink:'passive',hs:SINKS.passive,ambient:25};
export const NIR_DESIGN = {...B01_DESIGN,led:'nir',filter:'empty',filterT:0,current:.70};
/** What a station carries when the page opens. */
export const START = Object.freeze({nichia:UV_BOX_DESIGN,nir:NIR_BOX_DESIGN});
export const isHead=d=>OPTICS[d?.optic]?.type==='head';
export const isFan=d=>d?.optic==='rodfan',isBox=d=>d?.optic==='rodbox',isWater=d=>d?.optic==='rodwater';
export const headOf=d=>HEADS[d.optic]??HEAD;
export const b01Optics=Object.keys(OPTICS).filter(k=>OPTICS[k].type!=='head');
/** What can be chosen at a station, the standard first. Only the head without fan exists for both. */
export const opticsFor=led=>led==='nir'?['rodbox',...b01Optics]:['rodbox','rodlens','rodfan','rodwater',...b01Optics];
/** The design a station starts from with this optic. */
const HEAD_DESIGNS={nichia:{rodlens:UV_DESIGN,rodfan:UV_FAN_DESIGN,rodbox:UV_BOX_DESIGN,rodwater:UV_WATER_DESIGN},nir:{rodbox:NIR_BOX_DESIGN}};
export const baseFor=(led,optic)=>HEAD_DESIGNS[led]?.[optic]??(led==='nir'?NIR_DESIGN:B01_DESIGN);
/** Highest current the viewer lets one set. The head without fan could not carry more than this away. */
export const maxCurrent=d=>d.led==='nir'?.70:isBox(d)?.65:isHead(d)?1.2:1;
/** Same station with another optic. Changing the head brings the other head's own geometry, current and cooler. Heads made for the same light keep the current that was set. */
export function withOptic(d,optic){
 const {nLed,ambient,hFlour}=d,head=OPTICS[optic].type==='head',own=optic===d.optic||!head&&!isHead(d),keep=head&&isHead(d)&&baseFor(d.led,optic).current===baseFor(d.led,d.optic).current;
 return {...(own?d:{...baseFor(d.led,optic),nLed,ambient,hFlour,...(keep?{current:d.current}:{})}),optic,gap:OPTICS[optic].gap};
}
/** T-Light: two channels of 18 W, one per LED string. One T-Light per bar. */
export const CHANNEL_W=18,CABLE_DROP=.8;
export const stringPower=d=>{const n=Math.ceil(d.nLed/2),v=n*headLed(d.led,d.current,25).pEl/d.current+CABLE_DROP*d.current/1.1;return {leds:n,volts:v,watts:v*d.current}};
export const SLOT_HALF=3.5,WALL_IN=6,WALL_OUT=10.5,BOARD_T=1.6;
export const traceConfig=d=>isHead(d)?{kind:'head',head:d.optic,...(d.led==='nir'?{led:'nir'}:{}),nLed:d.nLed,hFlour:d.hFlour,xm:HEAD.mirrorX,tilt:headOf(d).tilt,L:headOf(d).L}:({nLed:d.nLed,xm:d.xm,emit:1,mLambert:1,Rend:0,uWall:6,tilt:d.tilt,L:d.L,yAim:0,hFlour:d.hFlour,
elements:opticalStack(d.optic,OPTICS[d.optic].gap,d.led)});
export function lensLayout(d){
 const g=OPTICS[d.optic].gap;
 return d.optic==='rod8'?{wc:8.2,R:4,w0:g,w1:g+8,half:4}:d.optic==='pcx'?{w0:g,w1:9.2,half:3.5}:d.optic==='ellipse'?{w0:3.8,w1:12,half:7.6}:{w0:3.8,w1:3.8,half:0}
}
export function holderOutline(d){
 const z=12.03+d.hs.finH,lens=lensLayout(d),metal=[
  {u0:-12,u1:12,w0:-7,w1:-2.93},{u0:-10.5,u1:10.5,w0:-2.93,w1:5.4},
  {u0:-d.hs.uIn,u1:d.hs.uOut,w0:-z,w1:-7}];
 if(d.optic!=='bare')metal.push({u0:-10,u1:10,w0:3.2,w1:13.45})
 const glass=d.led==='nir'?[]:[{u0:-6,u1:6,w0:.6,w1:2.6}];
 if(['rod8','pcx'].includes(d.optic))glass.push({u0:-lens.half,u1:lens.half,w0:lens.w0,w1:lens.w1});
 return {metal,glass}
}
export function toWorld(d, u, w) {
  const t = d.tilt * Math.PI / 180;
  return [d.yAim + (d.L - w) * Math.sin(t) + u * Math.cos(t), (d.L - w) * Math.cos(t) - u * Math.sin(t)];
}

/** Camera keep-out (|Y| >= 1.5 + 0.06 Z, repo) and flour clearances (metal 3.5 mm, glass 7.5 mm). */
export function checkClearances(d) {
  if (isHead(d)) {                                          // checked in the CAD of the head
    const {camera: keepout, metal, glass} = headOf(d).clear, metalZ = metal - d.hFlour, glassZ = glass - d.hFlour;
    return {keepout, metalZ, glassZ, ok: keepout >= .3 && metalZ >= 3.5 && glassZ >= 7.5};
  }
  const o = holderOutline(d);
  let ko = 1e9, zm = 1e9, zg = 1e9;
  const pts = (r) => [[r.u0, r.w0], [r.u0, r.w1], [r.u1, r.w0], [r.u1, r.w1]];
  for (const r of o.metal) for (const [u, w] of pts(r)) { const [Y, Z] = toWorld(d, u, w); ko = Math.min(ko, Y - (1.5 + 0.06 * Z)); zm = Math.min(zm, Z); }
  for (const r of o.glass) for (const [u, w] of pts(r)) { const [Y, Z] = toWorld(d, u, w); ko = Math.min(ko, Y - (1.5 + 0.06 * Z)); zg = Math.min(zg, Z); }
  zm-=d.hFlour;zg-=d.hFlour;return {keepout: ko, metalZ: zm, glassZ: zg, ok: ko >= 0.3 && zm >= 3.5 && zg >= 7.5};
}
export function thermalGeometry(d,h=.5){
 const {hs:s}=d,tip=-12.03-s.finH,parts=[];
 function rect(x0,x1,u0,u1,w0,w1,mat){parts.push({type:'box',x0,x1,u0,u1,w0,w1,mat})}
 rect(0,40,-12,12,-7.03,-2.93,3);
 rect(0,40,-s.uIn,s.uOut,-12.03,-7.03,3);
 if(d.sink==='eff'){
   // Scale photo outline to its reference extent.
   parts.push({type:'section',outline:eff[0].map(([y,z])=>[y+11.5,-12.03-(25.35-z)*44/49]),x0:0,x1:40,u0:-14,u1:37,w0:tip,w1:-12.03,mat:3});
 }else for(let j=0;j<s.n;j++){
   let u=-s.uIn+j*s.finPitch;
   rect(0,d.sink==='duct'?40:37,u,u+s.finT,tip,-12.03,3);
 }
 rect(0,28,-7,7,-2.93,-1.23,2);
 rect(0,34,-10.5,10.5,-2.93,3.8,1);
 rect(0,28,-7,7,-2.93,-1.23,2);
 rect(0,24.1,-3.5,3.5,-1.23,.6,0);
 if(d.led==='nir')rect(0,25,-6.25,6.25,.4,3.2,0);
 else rect(0,25,-6,6,.6,2.6,4);
 rect(0,24.1,-4.85,4.85,2.6,3.8,0);
 if(d.optic!=='bare') rect(26,34,-10,10,3.2,13.45,1);
 if(d.optic==='rod8')parts.push({type:'cyl',uc:0,wc:8.2,R:4,mat:5,x1:30.5});
 if(d.optic==='pcx')parts.push({type:'cyl',uc:0,wc:5.55,R:3.65,w0:5.8,w1:9.2,half:3.5,mat:5,x1:30.5});
 if(d.optic==='ellipse')for(let w=3.8;w<12;w+=h){
   let u=6.6*Math.sqrt(1-((w+.5*h-17.35)/Math.hypot(16.65,6.6))**2);
   for(let sg of [-1,1])rect(0,27.3,sg*(u+.625)-.625,sg*(u+.625)+.625,w,w+h,1);
 }
 return {h,xEnd:40,xm:25,nLed:d.nLed,pad:3.5,tilt:35,L:d.L,yAim:0,parts,boardTopW:-1.23,
 bounds:{u0:-s.uIn,u1:s.uOut,w0:Math.floor(tip),w1:14},
 finZone:{u0:-s.uIn,u1:s.uOut,w0:tip,w1:-12.03},cavity:{uHalf:6,w0:-1.23,w1:3.8},
 finGap:s.finPitch-s.finT,finLen:s.finH,plate:{t:0,yMax:-1,zMin:0,zMax:0},
 fan:d.sink==='duct'?duct({speed:d.fanSpeed,length:d.hoseLength}):null,rGlass:.0012};
}
/** LED operating point per LED at a junction temperature. */
export function ledPoint(d, Tj) {
  if (isHead(d)) { const I = Math.min(d.current, LEDS[d.led].iMax), p = headLed(d.led, I, Tj); return {I, ...p, vf: p.pEl / Math.max(I, 1e-9)}; }
  const led = LEDS[d.led];
  const I = Math.min(d.current,led.iMax);
  const pEl = I * led.vf(I, Tj);
  const pOpt = led.pOpt(I, Tj);
  return {I, pEl, pOpt, vf: led.vf(I, Tj)};
}
