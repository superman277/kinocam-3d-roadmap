// Exercise controller transitions with a numerical worker stub and no browser.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {layout} from '../js/rod_markup.js';
import {defaults,profiles,prepare,envelope,trace} from '../js/rod_trace.js';
import {thermal} from '../js/rod_heat.js';
const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
const markup=read('index.html')+layout();
const noop=()=>{};
const ctx=new Proxy({},{get:()=>noop});
class Element{
 constructor(){this.style={};this.dataset={};this.classList={remove:noop,add:noop,toggle:noop};this.value=0;this.hidden=false;this.handlers={}}
 showModal(){this.open=true}close(){this.open=false}
 addEventListener(k,f){this.handlers[k]=f}
 click(){this.handlers.click?.()}
 closest(){return this}
 append(){}focus(){}select(){}
 getContext(){return ctx}
 setAttribute(k,v){this[k]=v}
 querySelector(){return this}
 querySelectorAll(q){return q.includes('[name]')?fields.filter(a=>q==='[name]'||a.range):[]}
}
const els=new Map([...markup.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
const fields=[...layout().matchAll(/<(input|select) [^>]*name="([^"]+)"[^>]*>/g)].map(m=>Object.assign(new Element(),{name:m[2],range:m[1]==='input'}));
const get=id=>els.get('rod-'+id);
get('params').elements=Object.assign(Object.fromEntries(fields.map(a=>[a.name,a])),{namedItem:k=>fields.find(a=>a.name===k)});
get('axis').value='x';
const render={draw:noop,paint:noop,section:noop,preset:noop,explode:noop};
const result=thermal(prepare({}),trace(prepare({})));
globalThis.document={createElement:()=>new Element(),getElementById:id=>els.get(id),querySelectorAll:()=>[],documentElement:{dataset:{},removeAttribute:noop}};
globalThis.window={matchMedia:()=>({matches:false})};globalThis.innerWidth=1400;
globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=noop;
globalThis.Worker=class{terminate(){} postMessage(params){assert.equal(params.n,8);assert.equal(params.span,200);this.onmessage({data:{result}})}};
const body=read('js/rod_lab.js').replace(/^import .*$/gm,'').replace('export function','function').replace('import.meta.url',"'https://example.org/js/rod_lab.js'");
const create=Function('layout','defaults','profiles','prepare','envelope','init','palette',body+'\nreturn createRodLab')(layout,defaults,profiles,prepare,envelope,()=>render,()=>[0,0,0]);
let page='studio',enabled=false;
const lab=create({switchTab:t=>lab.syncTab(page=t),setAdvancedMode:v=>enabled=v,current:()=>page,belt:()=>50});
get('rays').click();assert.equal(get('pin').open,true);
for(let pin of ['000000','123456']){
 get('code').value=pin;await get('pin-form').onsubmit({preventDefault:noop});
 assert.equal(enabled,pin==='123456');
}
await new Promise(r=>setTimeout(r,20));
assert.equal(page,'optics');assert.ok(get('kpi').innerHTML.includes('UV on line'),get('status').textContent);
get('section').click();assert.equal(get('slicer').hidden,false);
get('assembly').click();assert.equal(get('motion').hidden,false);
get('heat').click();assert.equal(page,'thermal');assert.equal(get('motion').hidden,true);
get('play').click();lab.lock();assert.equal(lab.isUnlocked(),false);
assert.equal(els.get('thermal-layout').hidden,false);
get('assembly').click();assert.equal(get('pin').open,true);
console.log('PIN rejection, unlock, optical run, section, explode, heat, relock passed.');
