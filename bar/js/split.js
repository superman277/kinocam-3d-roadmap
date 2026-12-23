import * as T from 'three';
import {disposeBar} from './bar.js';
import {heatSurface,createHeatVolume} from './heat_look.js';
import {refine} from '../../js/finishes.js';

// Ordered from lens to cooler. Offsets are visual only and always along the local PCB normal.
// The material IDs match thermal_core. Zero leaves hardware in its actual finish.
const layers=[
  [/^(rod8|ellipse|pcx)_Hex/, 'Shoe screws',0],
  [/^shoe_/, 'End shoes',1],
  [/^09_/, 'Ø8 × 61 mm rod',5], [/^10_/, 'Cylindrical lens',5], [/^11_/, 'Reflector',1],
  [/^core_Hex[0-389]$/, 'Keeper and shell screws',0],
  [/^07_/, 'Filter keeper',1],
  [/^edge_pad_1/, 'Front compression pad',0],
  [/^06_/, 'ZWB2 · 50 × 12 × 2 mm',4],
  [/^edge_pad_0/, 'Window gasket',0],
  [/^04_|^05_|^tail_/, 'Holder and cable gland',1],
  [/^rear_seal/, 'Rear perimeter seal',0],
  [/^(ceramic|bezel|die)/, 'LED packages',6],
  [/^(03_|board_M2)/, 'LED board',2],
  [/^02_/, 'Board interface',0],
  [/^(01_|core_Hex[4-7])/, 'Spreader and sink screws',3],
  [/^08_/, 'Sink interface',0],
  [/^12_/, 'Heatsink',3],
  [/^(duct_top|plenum)/, 'Duct cover and plenums',0],
  [/^duct_/, 'Remote blower hoses and clamps',0]
];

export function splitLayer(name){
  const rank=layers.findIndex(([pattern])=>pattern.test(name));
  if(rank<0)return {rank,label:'Rail mount',id:0};
  const [,label,id]=layers[rank];
  return {rank,label,id:/^(05_|tail_|board_M2|core_Hex)/.test(name)?0:id};
}

// Every pixel takes the temperature of its place in the assembled bar, from the cells of its own part. A colour per
// corner would miss the hot centre of the filter, which has very few triangles across its face.
const surface=(volume,id,origin)=>heatSurface({...volume.uniforms,part:{value:id},origin:{value:origin}},volume.glsl+`
  uniform int part; uniform vec3 origin;
  float level(vec3 p,vec3 n){
    if(part==6)return junction;
    vec3 q=p+origin;
    return solved(vec3(q.x,q.y,-q.z),part);
  }`);

export function inspection(scene){
  const root=new T.Group();
  scene.add(root);
  root.visible=false;
  root.rotation.x=-Math.PI/2;
  const volume=createHeatVolume();
  let pieces=[],view='',showHeat=true,current=null;
  function finish(){
    for(const p of pieces)p.mesh.material=showHeat&&current&&p.color?p.color:p.original;
  }
  function paint(s){
    current=root.visible&&s?.T&&showHeat?s:null;
    if(current)volume.show(s);
    finish();
  }
  const tip=document.getElementById('split-part');
  const ray=new T.Raycaster();
  const names=new Map();
  function identify(event,camera){
    tip.hidden=true;
    if(!view||event.buttons)return;
    const r=event.currentTarget.getBoundingClientRect();
    const x=event.clientX-r.left,y=event.clientY-r.top;
    ray.setFromCamera(new T.Vector2(2*x/r.width-1,1-2*y/r.height),camera);
    const first=ray.intersectObject(root,true)[0];
    if(!first)return;
    tip.textContent=names.get(first.object);
    tip.hidden=false;
    tip.style.left=Math.max(5,Math.min(x+15,r.width-tip.offsetWidth-5))+'px';
    tip.style.top=Math.max(8,y-35)+'px';
  }
  function clear(){
    tip.hidden=true;names.clear();
    for(const p of pieces){p.mesh.material=p.source;p.original.dispose();p.color?.dispose()}
    pieces=[];
    for(const obj of [...root.children])disposeBar(obj);
    volume.dispose();current=null;
  }
  function build(assemble,d,kind){
    clear();
    view=kind;root.visible=!!kind;
    if(!kind||!assemble)return;
    const mounted=kind==='mount';
    if(mounted){
      const mount=assemble(d,0,true);
      for(const m of mount.children)names.set(m,m.name.startsWith('13_')?'Yoke · Ø5 tether eye':m.name.startsWith('14_')?'Clamp jaw':m.name.startsWith('rail_')?'M4 × 30 clamp screw':'M2 × 10 spreader screw');
      root.add(mount);
      const rail=new T.Mesh(new T.BoxGeometry(18,114,16),refine(new T.MeshStandardMaterial({name:'Satin aluminium'})));
      names.set(rail,'Fixed rail · 18 × 16 mm');
      rail.userData.ownGeometry=true;rail.position.set(-100,0,20);root.add(rail);
    }
    for(const side of (mounted?[-1,1]:[1])){
      const bar=assemble(d);
      if(mounted){
        const angle=side*35*Math.PI/180;
        bar.rotation.x=-angle;bar.scale.y=side;
        bar.position.set(0,34*Math.sin(angle),34*Math.cos(angle));
      }
      root.add(bar);
      for(const mesh of bar.children){
        const {rank,label,id}=splitLayer(mesh.name);
        const n=mesh.name;
        names.set(mesh,n.startsWith('core_Hex')?(/Hex[4-7]$/.test(n)?'M3 × 8 sink screw':label):
          n.startsWith('01_')?'Spreader':n.startsWith('05_')?'Moulded cable gland':n.startsWith('04_')?'LED holder':
          n.startsWith('tail_')?'Power lead':n.startsWith('board_M2')?'M2 × 4 board screw':label);
        const origin=mesh.position.clone();
        const original=mesh.material.clone();
        original.clippingPlanes=[];
        pieces.push({mesh,rank,origin,original,source:mesh.material,color:id?surface(volume,id,origin):null});
        mesh.material=original;
      }
    }
    const order=Array.from(new Set(pieces.map(p=>p.rank))).sort((a,b)=>a-b);
    for(const p of pieces)p.offset=order.indexOf(p.rank)-(order.length-1)/2;
  }
  function spacing(gap,heat){
    tip.hidden=true;showHeat=heat;
    for(const p of pieces)p.mesh.position.z=p.origin.z+(view==='bar'?gap*p.offset:0);
    finish();
  }
  /** free: share of the width between the panel at the left and the window at the right. */
  function fit(camera,controls,free,reset){
    if(!root.children.length)return;
    const box=new T.Box3().setFromObject(root);
    const dir=reset?new T.Vector3(...(view==='mount'?[-.6,.62,1]:[.44,-.38,1])):camera.position.clone().sub(controls.target);
    box.getCenter(controls.target);
    camera.position.copy(controls.target).add(dir.normalize());
    camera.lookAt(controls.target);
    const inv=camera.quaternion.clone().invert();
    const tan=Math.tan(camera.fov*Math.PI/360);
    let distance=0;
    for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
      const v=new T.Vector3(x,y,z).sub(controls.target).applyQuaternion(inv);
      distance=Math.max(distance,v.z+Math.max(Math.abs(v.y)/.83,Math.abs(v.x)/(camera.aspect*free)/.92)/tan);
    }
    camera.position.copy(controls.target).addScaledVector(dir,distance);
    controls.update();
  }
  return {build,paint,spacing,fit,identify,hideTip(){tip.hidden=true}};
}
