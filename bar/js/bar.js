import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import eff from '../../js/effi_section.js';
const at=file=>new URL('../assets/'+file,import.meta.url);
let library;
export function getBar(){
 return library??=Promise.all([new GLTFLoader().loadAsync(at('bar.glb?v=mount1').href),fetch(at('groups.json?v=mount1')).then(r=>r.json())]).then(([g,keys])=>{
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
  if(old.name==='alu'||old.name==='graphite') { mat.metalness=.38;mat.color.multiplyScalar(1.7); }
  if(old.name==='ink') { mat.color.setHex(0x2f3744); mat.metalness=.42; mat.roughness=.46; mat.side=T.DoubleSide; }
  let mesh=new T.Mesh(obj.geometry,mat);mesh.name=name;mesh.castShadow=mesh.receiveShadow=true;assets.push([mesh,key])
 });
 return function assemble(d,explode=0,mountOnly=false){
  const root=new T.Group();
  for(let [src,k] of assets)if(mountOnly?k==='mount':['core','row'+d.nLed,d.optic,d.sink].includes(k)){
    let part=src.clone(),name=part.name;
    part.userData.rear=k===d.sink;
    if(d.led==='nir'){
      if(/^(06_ZWB2|edge_pad)/.test(name))continue;
      if(name.startsWith('die')){
        if(!src.nirMat){src.nirMat=src.material.clone();src.nirMat.emissive.set(0xec4316)}
        part.material=src.nirMat;
      }
    }
    part.position.z=explode*(k===d.sink?15:k===d.optic?-41:/04_|05_|tail_|rear_seal/.test(name)?-8:/edge_pad|06_/.test(name)?-18:/07_|core_Hex[0-389]$/.test(name)?-26:0);
    if(k===d.optic && name.startsWith('shoe'))part.position.x=(name.includes('-')?-8:8)*explode;
    root.add(part);
  }
  if(!mountOnly&&d.sink==='duct'){
   const hoseMat=new T.MeshStandardMaterial({color:0x1b2028,roughness:.68,metalness:.14});
   const ribMat=new T.MeshStandardMaterial({color:0x252c36,roughness:.58,metalness:.22});
   const clampMat=new T.MeshStandardMaterial({color:0x9aa4b2,roughness:.30,metalness:.78});
   const ringMat=new T.MeshStandardMaterial({color:0x38bdf8,roughness:.40,metalness:.35});
   const cuffMat=new T.MeshStandardMaterial({color:0x303846,roughness:.44,metalness:.50});
   const addDuct=(geo,mat,name)=>{
    const m=new T.Mesh(geo,mat);
    m.name=name;m.castShadow=m.receiveShadow=true;
    m.userData.rear=true;m.userData.ownGeometry=true;m.userData.ductPart=true;
    root.add(m);return m;
   };
   const ez=15*explode;
   for(const sg of [-1,1]){
    // Machined stainless hose-clamp collar + screw boss around the Ø21 mm spigot end
    const clamp=addDuct(new T.CylinderGeometry(10.85,10.85,5.2,24),clampMat,'duct_clamp_'+(sg>0?'p':'n'));
    clamp.rotation.z=Math.PI/2;clamp.position.set(sg*70.2,0,21.28+ez);
    const lug=addDuct(new T.BoxGeometry(3.4,3.8,3.6),clampMat,'duct_lug_'+(sg>0?'p':'n'));
    lug.position.set(sg*70.2,9.8,26.8+ez);
    // Smooth 18 mm OD flexible extraction/supply hose sweeping clear of gantry & opposite station
    const xBend=sg<0?-81.5:85.0, xEnd=sg<0?-77.5:81.0;
    const curve=new T.CatmullRomCurve3([
     new T.Vector3(sg*70.5,0,21.28+ez),
     new T.Vector3(sg*77.8,1.2,22.4+ez),
     new T.Vector3(xBend,7.5,31.2+ez),
     new T.Vector3(xEnd,14.0,45.5+ez),
    ]);
    addDuct(new T.TubeGeometry(curve,28,9.35,20,false),hoseMat,'duct_hose_'+(sg>0?'p':'n'));
    // Subtle elastomer corrugation rings along the curved flex hose
    const up=new T.Vector3(0,1,0);
    for(let i=2;i<=11;i++){
     const t=i/12, pt=curve.getPoint(t), tan=curve.getTangent(t);
     const rib=addDuct(new T.TorusGeometry(9.35,0.52,8,20),ribMat,'duct_rib_'+(sg>0?'p':'n')+'_'+i);
     rib.position.copy(pt);
     rib.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),tan);
    }
    // Machined bulkhead cuff + subtle airflow-direction accent band at the remote-manifold termination
    const endPt=curve.getPoint(1), endTan=curve.getTangent(1);
    const cuff=addDuct(new T.CylinderGeometry(10.4,10.4,4.2,22),cuffMat,'duct_cuff_'+(sg>0?'p':'n'));
    cuff.position.copy(endPt);cuff.quaternion.setFromUnitVectors(up,endTan);
    const cap=addDuct(new T.CircleGeometry(8.2,20),new T.MeshStandardMaterial({color:0x0f1218,roughness:.85,metalness:.1,side:T.DoubleSide}),'duct_cap_'+(sg>0?'p':'n'));
    cap.position.copy(endPt).addScaledVector(endTan,2.15);
    cap.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),endTan);
    const band=addDuct(new T.TorusGeometry(10.55,0.45,8,22),ringMat,'duct_ring_'+(sg>0?'p':'n'));
    band.position.copy(endPt).addScaledVector(endTan,-1.1);
    band.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),endTan);
   }
  }
  if(!mountOnly&&d.sink==='eff'){
   const outline=new T.Shape(eff[0].map(([y,z])=>new T.Vector2(y+11.5,12.03+(25.35-z)*44/49)));
   const geo=new T.ExtrudeGeometry(outline,{depth:80,bevelEnabled:false});
   geo.applyMatrix4(new T.Matrix4().set(0,0,1,-40,1,0,0,0,0,1,0,0,0,0,0,1));
   const mat=new T.MeshStandardMaterial({color:0x485261,roughness:.42,metalness:.5}),part=new T.Mesh(geo,mat);
   const base=new T.Mesh(new T.BoxGeometry(80,51,5),mat);base.position.set(0,11.5,9.53+15*explode);part.position.z=15*explode;
   part.name='12_sink_eff';base.name='12_sink_eff_base';
   for(let p of [base,part]){p.userData.rear=true;p.userData.ownGeometry=true;root.add(p)}
  }
  return root;
 };
 });
}
export function disposeBar(root){root.traverse(o=>{if(o.userData.ownGeometry)o.geometry?.dispose();if(o.userData.ownGeometry||o.userData.ownMaterial)for(const m of [o.material].flat())m?.dispose()});root.removeFromParent()}
