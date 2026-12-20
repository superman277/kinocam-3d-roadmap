// node tests/rod.mjs with Node >=22.12. Numerical and geometry tests, no GPU or DOM required.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as Three from '../vendor/cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js';
import {prepare,profiles,trace,envelope} from '../js/rod_trace.js';
import {thermal} from '../js/rod_heat.js';
import {layout} from '../js/rod_markup.js';
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8')+layout();
const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(v=>v[1]);
const text=name=>fs.readFileSync(new URL('../js/rod_'+name+'.js',import.meta.url),'utf8');
for(const id of ids.filter(id=>id.startsWith('rod-')))assert.equal(ids.filter(a=>a===id).length,1,id);
for(const a of (text('lab')+text('view')).matchAll(/(?:\$|btn|display|pressed)\('([a-z0-9-]+)'/g))if(!a[1].endsWith('-'))assert.ok(ids.includes('rod-'+a[1]),a[1]);
assert.ok(!html.includes('chk-high-res'));
const near=(a,b,t)=>assert.ok(Math.abs(a-b)<t,a+' vs '+b);
assert.throws(()=>prepare({g:2.66}));
assert.throws(()=>prepare({span:55}));
const noop=()=>{},map={};
globalThis.document={getElementById:k=>map[k]??=({clientWidth:940,clientHeight:510,style:{},append:noop})};
globalThis.ResizeObserver=class{observe(){}};
globalThis.devicePixelRatio=1;
let frames=0,scene,renderer;
const T={...Three,WebGLRenderer:class{
 constructor(){renderer=this}
 setSize(){} setPixelRatio(){} render(g,camera){
   frames++;scene=g;
   assert.ok(camera.top>0&&Number.isFinite(camera.top)&&Number.isFinite(camera.position.x));
   g.updateMatrixWorld(true);
   g.traverse(o=>{
     if(o.isInstancedMesh&&o.instanceColor)assert.ok(o.instanceColor.array.every(Number.isFinite));
     assert.ok(o.matrixWorld.elements.every(Number.isFinite));
   });
 }
}};
class Controls{
 constructor(c){this.c=c;this.target=new Three.Vector3()}
 addEventListener(){} update(){this.c.lookAt(this.target);this.c.updateMatrixWorld()}
}
const source=text('view').split('\n').slice(2).join('\n').replaceAll('export ','');
const v=Function('T','OrbitControls',source+'\nreturn init()')(T,Controls);
let count=0;
for(let [input,ref] of [
  [{},[.134602,57.930,76.381]],
  [{t:1},[.15073,57.690,67.273]],
  [{sink:'compact',...profiles.compact},[.134602,70.091,87.688]],
  [{sink:'wide',...profiles.wide},[.089123,54.951,73.617]],
  [{sink:'eff',...profiles.eff},[.033642,54.965,73.996]],
  [{n:5,layout:'edge',Ta:25,I:.5}],
  [{n:4,sink:'eff',...profiles.eff,mount:'gap',span:80}],
  [{n:6,t:1,span:100,fins:11}],
  [{n:7,g:4,Ta:25,I:1,deg:33,h:2.5}]
]){
  const d=prepare(input),op=trace(d),r=thermal(d,op),s=r.hist.at(-1);
  assert.ok(op.paths.length>0&&op.exit>=op.eta&&op.eta>=op.eta40);
  assert.ok(envelope(d).every(Number.isFinite));
  near(op.heat.reduce((a,v)=>a+v,0)*2,op.absorb,1e-8);
  near(op.im.slice(14,114).reduce((t,row)=>t+row.slice(40,56).reduce((a,v)=>a+v,0),0),op.eta,1e-7);
  for(let path of op.paths){
    const [,u,w]=path.at(-1);
    near((d.L-w)*Math.cos(d.deg*Math.PI/180)-u*Math.sin(d.deg*Math.PI/180),d.h,1e-6);
    for(const [,y,z] of path.slice(3,5))near(y*y+(z-d.g-4)**2,16,1e-6);
  }
  if(ref){near(op.eta,ref[0],.0015);near(s[5],ref[1],.1);near(s[3],ref[2],.6)}
  assert.ok(r.info.energyError<.0002&&r.hist.every(row=>row.every(Number.isFinite)));
  assert.ok(s[5]>s[4]&&s[4]>s[2]);
  assert.equal(r.hist[0][3],d.Ta);
  for(let heat of [false,true]){
    v.draw(r,heat?'heat':'light',{rays:true,single:false,isolate:0});
    for(let dir of ['iso','front','top','end','detail'])v.preset(dir);
    for(let axis of ['x','y','z','off'])v.section(axis,3.1,-1,true);
    assert.deepEqual(renderer.clippingPlanes,[]);
    if(heat){for(let j of [0,10,r.hist.length-1])v.paint(j)}
    else{
      v.draw(r,'light',{assembly:true,single:true});
      const obj=scene.children.find(o=>o.isGroup).children[0];
      const prev=obj.children.map(o=>o.position.clone());
      v.explode(8,true);
      assert.ok(obj.children.some((o,j)=>o.position.distanceTo(prev[j])>35));
      for(let j=8;j>=0;j-=.5)v.explode(j);
      obj.children.forEach((o,j)=>near(o.position.distanceTo(prev[j]),0,1e-9));
    }
  }
  count++;
}
console.log(count,'solver configurations, 5 CUDA comparisons and',frames,'geometry frames passed.');
