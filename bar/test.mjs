import assert from 'node:assert/strict';
import {duct} from './js/flow.js';
import {DEFAULT_DESIGN as UV,NIR_DESIGN as NIR,thermalGeometry,ledPoint,traceConfig,checkClearances,SINKS,OPTICS} from './js/lens_config.js';
import {traceBar,lineMetrics} from './js/optics_core.js';
for(const d of [UV,NIR]){
 for(let nLed=4;nLed<=8;nLed++)for(const optic of Object.keys(OPTICS)){
  const a={...d,nLed,optic};
  const trace=traceBar(traceConfig(a),{nRays:10000,keepPaths:0}), line=lineMetrics(trace);
  assert(line.etaBand>0 && line.etaBand<trace.flour && line.U>=0 && line.U<=1);
  assert.equal(!!trace.absorbed.filter,a.led==='nichia');
  assert.equal(thermalGeometry(a).parts.some(t=>t.mat===4),a.led==='nichia');
  assert(Math.abs([...Object.values(trace.loss),...Object.values(trace.absorbed)].reduce((v,t)=>v+t,trace.flour)-1)<1e-8);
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
