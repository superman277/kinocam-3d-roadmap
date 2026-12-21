import {opticalStack} from './stack.js';
import {duct} from './flow.js';
import eff from '../../js/effi_section.js';
/**
 * Shared configuration of the rod-lens UV bar: LEDs, catalog optics, the default design and the
 * builders that turn a design into ray-trace elements (optics_core) and voxel parts (thermal_core).
 * All lengths in mm, angles in degrees.
 */

// ------------------------------------------------------------------ LEDs (365 nm)
// Nichia NVSU233B: 1450 mW and 3.85 V at 1 A (datasheet typ.), IF max 1.4 A, Tj max 130 °C, Rth j-s 3.9 K/W.
export const LEDS = Object.freeze({
  nichia: {label: 'Nichia NVSU233B · Flat', pkgH: 1.23, emit: 1.0, m: 1.0, iMax: 1.4, tjMax: 130, rthJs: 3.9, rthBasis: 'electrical',
    vf: (I, Tj) => 3.35 + 0.5 * I - 0.002 * (Tj - 25),
    pOpt: (I, Tj) => 1.45 * Math.pow(Math.max(I, 0), 0.93) * Math.max(0.2, 1 - 0.0025 * (Tj - 25))},
  // Parametric placeholder pending a measured 980 nm package, Vf, WPE and Rth.
  nir: {label:'NIR 980 · estimate',pkgH:1.23,emit:1,m:1,iMax:.70,tjMax:100,rthJs:6,rthBasis:'heat',
    vf:(I,Tj)=>1.55-.0015*(Tj-25),
    pOpt:(I,Tj)=>1.55*I*.42*Math.max(.2,1-.003*(Tj-25))}
});

export const OPTICS = {
 ellipse:{label:'Machined ellipse',short:'Machined ellipse',type:'ellipse',gap:6.6},
 rod8:{label:'Ø8 fused silica',short:'Ø8 rod',type:'rod',D:8,gap:4.2},
 pcx:{label:'PCX cylinder',short:'PCX cylinder',type:'pcx',gap:5.8,ct:3.4,R:3.65,H:7},
 bare:{label:'No front optic',short:'Bare',type:'bare',gap:0}
};
export const SINKS={
 passive:{label:'Standard passive',base:5,finH:35,finT:1.5,n:6,uIn:16,uOut:16},
 large:{label:'Tall passive',base:5,finH:48,finT:1.5,n:7,uIn:19,uOut:19},
 duct:{label:'Remote blower',base:5,finH:20,finT:1.3125,n:8,uIn:14,uOut:14},
 eff:{label:'Effilux · photo estimate',base:5,finH:44,finT:1.5,n:10,uIn:14,uOut:37}
};
for(let p of Object.values(SINKS))p.finPitch=(p.uIn+p.uOut-p.finT)/(p.n-1)
export const DEFAULT_DESIGN = {led:'nichia',nLed:6,current:.80,bars:2,optic:'rod8',gap:4.2,L:34,tilt:35,yAim:0,
 filter:'led',filterT:2,filterW:12,filterZ0:.6,xm:25.5,Rend:0,hFlour:0,fanSpeed:1,hoseLength:1,sink:'passive',hs:SINKS.passive,ambient:25};
export const NIR_DESIGN = {...DEFAULT_DESIGN,led:'nir',filter:'empty',filterT:0,current:.70};
export const SLOT_HALF=3.5,WALL_IN=6,WALL_OUT=10.5,BOARD_T=1.6;
export const traceConfig=d=>({nLed:d.nLed,xm:d.xm,emit:1,mLambert:1,Rend:0,uWall:6,tilt:d.tilt,L:d.L,yAim:0,hFlour:d.hFlour,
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
  const led = LEDS[d.led];
  const I = Math.min(d.current,led.iMax);
  const pEl = I * led.vf(I, Tj);
  const pOpt = led.pOpt(I, Tj);
  return {I, pEl, pOpt, vf: led.vf(I, Tj)};
}
