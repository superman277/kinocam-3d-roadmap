import * as T from 'three';
import {disposeBar} from './bar.js';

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

// The assembled point is interpolated per fragment. Corner-only vertex colours would
// miss the hot centre of the filter, which has very few triangles across its face.
function surface(uniforms,id,origin){
  return new T.ShaderMaterial({
    uniforms:{...uniforms,part:{value:id},origin:{value:origin}},
    vertexShader:`
      uniform vec3 origin;
      varying vec3 localPoint;
      varying vec3 viewPoint;
      void main(){
        localPoint = position + origin;
        viewPoint = (modelViewMatrix * vec4(position,1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader:`
      uniform highp sampler3D field;
      uniform vec3 gridMin, junction;
      uniform float cell;
      uniform int part;
      varying vec3 localPoint;
      varying vec3 viewPoint;
      void main(){
        vec3 col = junction;
        if(part != 6){
          vec3 q = (vec3(abs(localPoint.x),localPoint.y,-localPoint.z)-gridMin)/cell;
          ivec3 base = ivec3(floor(q));
          ivec3 lim = textureSize(field,0);
          float best = 100.;
          col = vec3(.12,.15,.19);
          // Prefer the closest cell of the same solid at material boundaries.
          for(int k=-1;k<=1;k++)for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){
            ivec3 p = base+ivec3(i,j,k);
            if(any(lessThan(p,ivec3(0)))||any(greaterThanEqual(p,lim)))continue;
            vec3 diff = vec3(p)+.5-q;
            float d = dot(diff,diff);
            if(d>=best)continue;
            vec4 value = texelFetch(field,p,0);
            if(int(round(value.a*255.))==part){col=value.rgb;best=d;}
          }
        }
        float light=.48+.52*abs(dot(normalize(cross(dFdx(viewPoint),dFdy(viewPoint))),normalize(vec3(.13,.38,1.))));
        gl_FragColor=vec4(pow(col,vec3(2.2))*light,1.);          // the scale is sRGB: same colours as the legend
        #include <colorspace_fragment>
      }`
  });
}

export function inspection(scene){
  const root=new T.Group();
  scene.add(root);
  root.visible=false;
  root.rotation.x=-Math.PI/2;
  const uniforms={field:{value:null},gridMin:{value:new T.Vector3()},cell:{value:1},junction:{value:new T.Color()}};
  let pieces=[],view='',showHeat=true,model=null,current=null,volume=null;
  function finish(){
    for(const p of pieces)p.mesh.material=showHeat&&current&&p.color?p.color:p.original;
  }
  function paint(s,lut){
    if(!root.visible||!s?.T||!showHeat){current=null;finish();return}
    if(current===s.T&&model===s&&lastLo===s.lo&&lastHi===s.hi){finish();return}
    if(s!==model){
      volume?.dispose();
      model=s;
      const {nx,nu,nw,h,uMin,wMin}=s.info;
      volume=new T.Data3DTexture(new Uint8Array(s.mat.length*4),nx,nu,nw);
      uniforms.field.value=volume;
      uniforms.cell.value=h;
      uniforms.gridMin.value.set(0,uMin,wMin);
      for(let q=0;q<s.mat.length;q++)volume.image.data[4*q+3]=s.mat[q];
    }
    const data=volume.image.data;
    const index=t=>3*Math.max(0,Math.min(255,Math.round(255*(t-s.lo)/(s.hi-s.lo))));
    for(let q=0;q<s.mat.length;q++){
      const n=s.nodeOf[q];if(n<0)continue;
      const k=index(s.T[n]);
      for(let c=0;c<3;c++)data[4*q+c]=Math.round(255*lut[k+c]);
    }
    uniforms.junction.value.fromArray(lut,index(s.tj));
    volume.needsUpdate=true;
    current=s.T;lastLo=s.lo;lastHi=s.hi;
    finish();
  }
  let lastLo,lastHi;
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
    volume?.dispose();volume=null;current=null;model=null;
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
      const rail=new T.Mesh(new T.BoxGeometry(18,114,16),new T.MeshStandardMaterial({color:0x8693a4,metalness:.48,roughness:.36}));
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
        pieces.push({mesh,rank,origin,original,source:mesh.material,color:id?surface(uniforms,id,origin):null});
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
  function fit(camera,controls,w,h,reset){
    if(!root.children.length||!w||!h)return;
    const box=new T.Box3().setFromObject(root);
    const dir=reset?new T.Vector3(...(view==='mount'?[-.6,.62,1]:[.44,-.38,1])):camera.position.clone().sub(controls.target);
    box.getCenter(controls.target);
    camera.position.copy(controls.target).add(dir.normalize());
    camera.lookAt(controls.target);
    const inv=camera.quaternion.clone().invert();
    const tan=Math.tan(camera.fov*Math.PI/360);
    const win=document.getElementById('th-map-window');
    const space=w>742&&!win.classList.contains('is-min')?Math.min(win.offsetWidth+20,w*.46):0;
    camera.clearViewOffset();
    if(space)camera.setViewOffset(w,h,space/2,0,w,h);
    camera.updateProjectionMatrix();
    let distance=0;
    for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
      const v=new T.Vector3(x,y,z).sub(controls.target).applyQuaternion(inv);
      distance=Math.max(distance,v.z+Math.max(Math.abs(v.y)/.83,Math.abs(v.x)*h/(w-space)/.92)/tan);
    }
    camera.position.copy(controls.target).addScaledVector(dir,distance);
    controls.update();
  }
  return {build,paint,spacing,fit,identify,hideTip(){tip.hidden=true}};
}
