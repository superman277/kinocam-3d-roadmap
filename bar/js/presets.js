import {lineMetrics} from './optics_core.js';
import {traceConfig,opticsFor,withOptic,checkClearances} from './lens_config.js';

const url=name=>new URL('../assets/presets/'+name+'?v=uvh4',import.meta.url);
const slug=(d,optic=d.optic)=>[d.led,d.nLed,optic].join('-');
let manifest;
const cache=new Map();
async function request(name){
  const r=await fetch(url(name));
  if(!r.ok)throw Error('Missing trace '+name);
  return r;
}
export function unpack(buffer,stats,d){
  if(buffer.byteLength!==stats.bytes)throw Error('Incomplete preset');
  const {nx,ny,nfx,nfu}=stats;
  const map=new Float32Array(buffer,0,nx*ny);
  const filtMap=new Float32Array(buffer,map.byteLength,nfx*nfu);
  const words=new Int16Array(buffer,map.byteLength+filtMap.byteLength);
  const paths=[];
  for(let i=0;i<words.length;){
    const len=words[i++],pts=[];
    for(let j=0;j<Math.abs(len);j++)pts.push([words[i++]/100,words[i++]/100,words[i++]/100]);
    paths.push({pts,status:len>0?'flour':'lost'});
  }
  const res={...stats,cfg:traceConfig(d),map,filtMap,paths};
  return {res,lm:lineMetrics(res,{bars:d.bars})};
}
/** Steady LED temperature (°C) of the standard setting in a 25 °C room, stored with the traces. */
export const presetTj=d=>known?.[slug(d)]?.tj??null;
let known=null;
export async function preset(d){
  const key=slug(d);
  manifest??=request('index.json').then(r=>r.json()).catch(e=>{manifest=null;throw e});
  if(!cache.has(key)){
    if(cache.size>=6)cache.delete(cache.keys().next().value);
    cache.set(key,request(key+'.bin').then(r=>r.arrayBuffer()).catch(e=>{cache.delete(key);throw e}));
  }
  const [index,buf]=await Promise.all([manifest,cache.get(key)]);
  known=index;
  const list={};
  for(const optic of opticsFor(d.led)){
    const candidate=withOptic(d,optic),{eta,tj}=index[slug(d,optic)];
    list[optic]={eta,tj,clear:checkClearances(candidate),d:candidate};
  }
  return {...unpack(buf,index[key],d),list};
}
