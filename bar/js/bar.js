import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import eff from '../../js/effi_section.js';
const at=file=>new URL('../assets/'+file,import.meta.url);
let library;
export function getBar(){
 return library??=Promise.all([new GLTFLoader().loadAsync(at('bar.glb').href),fetch(at('groups.json')).then(r=>r.json())]).then(([g,keys])=>{
 const assets=[];
 g.scene.traverse(obj=>{
  if(!obj.isMesh)return;
  const name=obj.userData.name||obj.name,key=keys[name];
  if(!key)throw Error('Missing component '+name);
  const old=obj.material,mat=new T.MeshStandardMaterial({name:old.name,color:old.color,metalness:old.metalness,roughness:old.roughness});
  if(old.name==='lens')Object.assign(mat,{transparent:true,opacity:.66,depthWrite:false,roughness:.16,metalness:.1});
  if(old.name==='filter')Object.assign(mat,{transparent:true,opacity:.84,depthWrite:false});
  if(old.name==='die'){mat.emissive.set(0xae75ff);mat.emissiveIntensity=1.35;}
  if(!obj.geometry.attributes.normal){mat.flatShading=true}
  if(old.name==='alu'||old.name==='graphite'||old.name==='ink') { mat.metalness=.38;mat.color.multiplyScalar(1.7); }
  let mesh=new T.Mesh(obj.geometry,mat);mesh.name=name;mesh.castShadow=mesh.receiveShadow=true;assets.push([mesh,key])
 });
 return function assemble(d,explode=0){
  const root=new T.Group();
  for(let [src,k] of assets)if(['core','row'+d.nLed,d.optic,d.sink].includes(k)){
    let part=src.clone(),name=part.name;
    part.userData.rear=k===d.sink;
    if(d.led==='nir'){
      if(/^(06_ZWB2|edge_pad)/.test(name))continue;
      if(name.startsWith('die')){
        if(!src.nirMat){src.nirMat=src.material.clone();src.nirMat.emissive.set(0xec4316)}
        part.material=src.nirMat;
      }
    }
    part.position.z=explode*(k===d.sink?15:k===d.optic?-41:/04_|05_|tail_/.test(name)?-8:/edge_pad|06_/.test(name)?-18:/07_|core_Hex[0-389]$/.test(name)?-26:0);
    if(k===d.optic && name.startsWith('shoe'))part.position.x=(name.includes('-')?-8:8)*explode;
    root.add(part);
  }
  if(d.sink==='eff'){
   const outline=new T.Shape(eff[0].map(([y,z])=>new T.Vector2(y+11.5,12.03+(25.35-z)*44/49)));
   const geo=new T.ExtrudeGeometry(outline,{depth:80,bevelEnabled:false});
   geo.applyMatrix4(new T.Matrix4().set(0,0,1,-40,1,0,0,0,0,1,0,0,0,0,0,1));
   const mat=new T.MeshStandardMaterial({color:0x485261,roughness:.42,metalness:.5}),part=new T.Mesh(geo,mat);
   const base=new T.Mesh(new T.BoxGeometry(80,51,5),mat);base.position.set(0,11.5,9.53+15*explode);part.position.z=15*explode;
   for(let p of [base,part]){p.userData.rear=true;p.userData.ownGeometry=true;root.add(p)}
  }
  return root;
 };
 });
}
export function disposeBar(root){root.traverse(o=>{if(o.userData.ownGeometry)o.geometry?.dispose();if(o.userData.ownGeometry||o.userData.ownMaterial)for(const m of [o.material].flat())m?.dispose()});root.removeFromParent()}
