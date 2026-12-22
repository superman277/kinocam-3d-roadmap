// Run node bar/precompute.mjs after changing the fixed head geometry, the optical model or the heat model.
// Writes one ray trace per station, LED count and optic, plus the steady LED temperature at the standard setting.
// Run node bar/precompute.mjs head for the new UV head and the one with fans only.
import {mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs';
import {baseFor, opticsFor, withOptic, isHead, traceConfig, thermalGeometry} from './js/lens_config.js';
import {traceBar, lineMetrics} from './js/optics_core.js';
import {traceHead} from './js/uvhead_optics.js';
import {unpackHeat, headHeat} from './js/uvhead_heat.js';
import {buildModel} from './js/thermal_core.js';
import {quickHeat} from './js/quick_heat.js';
import {makeLoads} from './js/loads.js';
const out = new URL('./assets/presets/',import.meta.url), at=(f,kind)=>new URL('./assets/'+(kind==='rodfan'?'uvhead-fan':'uvhead')+'/'+f,import.meta.url);
mkdirSync(out,{recursive:true});
const only=process.argv[2], file=new URL('index.json',out);
const index = existsSync(file)?JSON.parse(readFileSync(file)):{};
const heat=Object.fromEntries(['rodlens','rodfan'].map(kind=>{const b=readFileSync(at('heat.bin',kind));return [kind,unpackHeat(JSON.parse(readFileSync(at('heat.json',kind))),b.buffer.slice(b.byteOffset,b.byteOffset+b.length))]}));
for(const led of ['nichia','nir']) for(let nLed=4;nLed<=8;nLed++) for(const optic of opticsFor(led)){
  const d={...withOptic(baseFor(led,optic),optic), nLed}, key=[led,nLed,optic].join('-');
  if(only==='head'&&!isHead(d))continue;
  const res=(isHead(d)?traceHead:traceBar)(traceConfig(d),{nRays:1000000,seed:1,keepPaths:8192});
  const {map,filtMap,paths,cfg,...stats}=res;
  // Keep radiometry separate from display paths. Coordinates are signed in hundredths of a mm.
  const words=[];
  for (const {pts,status} of paths) {
    words.push(status==='flour'?pts.length:-pts.length);
    for(const point of pts) for(const v of point)
      words.push(Math.max(-32767,Math.min(32767,Math.round(v*100))));
  }
  const buf=Buffer.concat([Buffer.from(Float32Array.from(map).buffer),
    Buffer.from(Float32Array.from(filtMap).buffer),Buffer.from(Int16Array.from(words).buffer)]);
  let tj;
  if(isHead(d))tj=headHeat(heat[optic],d).tj;
  else {const m=buildModel(thermalGeometry(d,1));tj=quickHeat(m,makeLoads(d,res,m),d.ambient).steady.tj}
  index[key]={...stats,eta:lineMetrics(res).etaBand,tj:+tj.toFixed(2),bytes:buf.length};
  writeFileSync(new URL(key+'.bin',out),buf);
  console.log(key,'line',(100*index[key].eta).toFixed(2)+' %','chip',tj.toFixed(1)+' °C');
}
writeFileSync(file,JSON.stringify(index,null,2)+'\n');
