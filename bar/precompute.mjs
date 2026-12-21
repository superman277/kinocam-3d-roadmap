// Run node bar/precompute.mjs after changing the fixed head geometry or optical model.
import {mkdirSync, writeFileSync} from 'node:fs';
import {DEFAULT_DESIGN, NIR_DESIGN, OPTICS, traceConfig} from './js/lens_config.js';
import {traceBar, lineMetrics} from './js/optics_core.js';
const out = new URL('./assets/presets/',import.meta.url);
mkdirSync(out,{recursive:true});
const index = {};
for(const head of [DEFAULT_DESIGN,NIR_DESIGN]) for(let nLed=4;nLed<=8;nLed++){
  for(const [optic,{gap}] of Object.entries(OPTICS)){
    const d={...head, nLed, optic, gap}, key=[d.led,nLed,optic].join('-');
    const res=traceBar(traceConfig(d),{nRays:1000000,seed:1,keepPaths:8192});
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
    index[key]={...stats,eta:lineMetrics(res).etaBand,bytes:buf.length};
    writeFileSync(new URL(key+'.bin',out),buf);
  }
  console.log(head.led,nLed);
}
writeFileSync(new URL('index.json',out),JSON.stringify(index,null,2)+'\n');
