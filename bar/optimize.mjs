import {traceBar,lineMetrics} from './js/optics_core.js';
import {opticalStack} from './js/stack.js';
for(let [key,lo,hi] of [['ellipse',6.6,8.2],['rod8',4.2,6.2],['pcx',4.2,9],['bare',0,0]]){
 let results=[];
 for(let j=lo;j<=hi+.001;j+=.2){
  let g=+j.toFixed(2), vals=[], u=[];
  for(let nLed of [4,6,8])for(let L of [32,34,36]){
    let t=traceBar({elements:opticalStack(key,g),tilt:35,L,nLed,xm:25.5,uWall:6},{nRays:45000,seed:123+nLed,keepPaths:0}),m=lineMetrics(t);
    vals.push(m.etaBand);u.push(m.U)
  }
  results.push([g,vals.reduce((a,b)=>a+b)/vals.length,Math.min(...vals),vals[4],u[4]])
 }
 results.sort((a,b)=>b[1]-a[1]);console.log(key,results.slice(0,1))
}
