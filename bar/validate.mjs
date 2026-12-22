// The earlier B01 bar only. The new UV head is checked in test.mjs.
import {B01_DESIGN,NIR_DESIGN, SINKS,b01Optics,thermalGeometry,traceConfig,checkClearances} from './js/lens_config.js';
import {duct} from './js/flow.js';import {traceBar,lineMetrics} from './js/optics_core.js';
import {makeLoads} from './js/loads.js';import {buildModel,steady,transient} from './js/thermal_core.js';
import assert from 'node:assert/strict';
const d=process.env.BAND==='nir'?NIR_DESIGN:B01_DESIGN;
const sweep=process.argv[2]==='drive';
for(let n of [10,20,40]){let {q,Re,v,pressure,hose,fins,effective,C}=duct({N:n});console.log(JSON.stringify({n,q,Re,v,pressure,hose,fins,effective,C}))}
if(process.argv[2]==='opt'){
for(let nLed=4;nLed<=8;nLed++)for(let optic of b01Optics)for(let L of [32,34,40]){
 const a={...d,nLed,optic,L},g=traceBar(traceConfig(a),{nRays:L===34?1000000:200000,keepPaths:0}),m=lineMetrics(g);
 const total=[g.flour,...Object.values(g.loss),...Object.values(g.absorbed)].reduce((a,b)=>a+b,0);
 assert(Math.abs(total-1)<1e-8 && m.etaBand>0 && m.etaBand<g.flour);
 console.log(JSON.stringify({optic,nLed,L,eta:m.etaBand,U:m.U,FWHM:m.fwhm,filt:g.absorbed.filter??0,clear:checkClearances(a)}))
}
}else for(let current of sweep?[.4,.5,.6,.7,.8]:[d.current])for(let sink of process.argv.slice(3)){
 const h=sweep?1:Number(process.argv[2]),a={...d,current,sink,hs:SINKS[sink]},g=traceBar(traceConfig(a),{nRays:1000000,keepPaths:0}),model=buildModel(thermalGeometry(a,h)),loads=makeLoads(a,g,model);
 let st=steady(model,loads),q=st.heat.q.reduce((a,b)=>a+b)*2,pl=st.heat.pEl*a.nLed,po=st.heat.pOpt*a.nLed;
 let r={current,hotLine:2*po*lineMetrics(g).etaBand,sink,h,cells:model.nNodes,tj:st.tj,filter:st.stats.filter?.max??null,board:st.stats.board.max,sinkC:st.stats.heatsink.mean,pl,po,q,balance:q+po*(g.flour+g.loss.escaped)-pl};
 console.log(JSON.stringify(r));assert(Math.abs(r.balance)<.001 && st.tj>25 && st.tj<350)
}
