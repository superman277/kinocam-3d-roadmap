import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
const $=s=>document.getElementById('rod-'+s)
const heat=['#182e67','#286ab2','#16b7c8','#6ed092','#f4e469','#ef8132','#ca282c','#ffb9cf']
const uv=['#091323','#32125a','#6334a4','#bc419a','#f56262','#ffa63b','#fbea69','#fffde8']
export function palette(s,kind='uv'){
 const a=kind==='uv'?uv:heat, f=Math.min(1,Math.max(0,s))*(a.length-1)
 const i=Math.min(a.length-2,Math.floor(f));let p=parseInt(a[i].slice(1),16),q=parseInt(a[i+1].slice(1),16)
 return [16,8,0].map(x=>Math.round(((p>>x)&255)*(1-f+i)+((q>>x)&255)*(f-i)))
}
export const css=(s,k)=>'rgb('+palette(s,k).join(',')+')'
const V=(...a)=>new T.Vector3(...a), mat=(color,opacity=1,metalness=.15)=>new T.MeshStandardMaterial({color,opacity,transparent:opacity<1,depthWrite:opacity===1,roughness:.56,metalness,side:T.DoubleSide})
const plain=(color,opacity=1)=>new T.MeshBasicMaterial({color,opacity,transparent:opacity<1,depthWrite:opacity===1,side:T.DoubleSide})
export function init(){
 const host=$('viewer'),renderer=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true})
 renderer.setPixelRatio(Math.min(2,devicePixelRatio));host.append(renderer.domElement)
 const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,25000),ctrl=new OrbitControls(camera,renderer.domElement)
 const g=new T.Group();scene.add(g);let result,hi,state,thermal=[],led=[],pane='cad',span=100
 scene.add(new T.HemisphereLight(0xe4f3ff,0x8996a9,2.1))
 for(const [x,y,z,c,s] of [[85,140,80,0xfff9ef,2.2],[-70,30,-100,0x93d4ff,2.3],[35,-90,10,0xa3b7d6,1.3]]){
  const light=new T.DirectionalLight(c,s);light.position.set(x,y,z);scene.add(light)
 }
 const render=()=>renderer.render(scene,camera)
 ctrl.addEventListener('change',render)
 function size(){
  const w=host.clientWidth,h=host.clientHeight
  if(!w||!h)return
  renderer.setSize(w,h)
  camera.top=span*.5;camera.bottom=-span*.5;camera.left=-span*w/h*.5;camera.right=-camera.left;camera.updateProjectionMatrix();render()
 }
 new ResizeObserver(size).observe(host)
 function preset(which='iso'){
  if(!result)return
  const d=result.d,single=state.single,deg=d.deg*Math.PI/180
  const box=new T.Box3()
  for(let o of g.children)if(o.userData.fit)box.expandByObject(o)
  const center=box.getCenter(V()),extent=box.getSize(V()),aspect=Math.max(.5,host.clientWidth/host.clientHeight)
  if(!single)center.y=Math.max(1,box.max.y*.5)
  let dir=V(.74,.54,1.24)
  if(which==='parts')dir=V(.58,.1,1.45)
  if(which==='side')dir=V(0,0,1)
  if(which==='end')dir=V(1,0,0)
  if(which==='front')dir=single?V(0,-Math.cos(deg),-Math.sin(deg)):V(0,-1,.02)
  if(which==='top')dir=V(0,1,.01)
  if(which==='contact')dir=V(.58,-.52,-.99)
  const dist=Math.max(350,extent.length()*1.5)
  camera.position.copy(center).add(dir.normalize().multiplyScalar(dist))
  camera.up.set(0,1,0);camera.zoom=1
  ctrl.target.copy(center);ctrl.update()
  let maxY=0,maxX=0
  for(let o of g.children)if(o.userData.fit){
   o.updateMatrixWorld(true)
   o.traverse(c=>{
    if(!c.geometry||!c.isMesh)return
    if(c.isInstancedMesh){c.computeBoundingBox()}else if(!c.geometry.boundingBox)c.geometry.computeBoundingBox()
    let bb=c.isInstancedMesh?c.boundingBox:c.geometry.boundingBox
    let m=camera.matrixWorldInverse.clone().multiply(c.matrixWorld)
    for(let x of [bb.min.x,bb.max.x])for(let y of [bb.min.y,bb.max.y])for(let z of [bb.min.z,bb.max.z]){
     let p=V(x,y,z).applyMatrix4(m);maxY=Math.max(maxY,Math.abs(p.y));maxX=Math.max(maxX,Math.abs(p.x))
    }
   })
  }
  span=Math.max(45,2.90*maxY,2.23*maxX/aspect)
  if(pane==='light'&&!single)span=Math.max(span,(box.max.y+9)*1.37)
  if(which==='parts')span*=1.06
  if(which==='detail'){span=75;ctrl.target.set(0,d.L*Math.cos(deg)-4,d.L*Math.sin(deg));camera.position.copy(ctrl.target).add(V(.8,-.35,1.1).normalize().multiplyScalar(dist));ctrl.update()}
  size()
 }
 // The clipping plane is in world millimetres and applies to rays and temperature cells too.
 let guide=null, moving=[],step=0;
 function section(axis='off',mm=0,sign=1,show=true){
  if(guide){scene.remove(guide);guide.dispose();guide=null}
  renderer.clippingPlanes=[];
  if(axis!=='off'){
    const n=V();n[axis]=-sign;
    const p=new T.Plane(n,mm*sign);
    renderer.clippingPlanes=[p];
    if(show){
      guide=new T.PlaneHelper(p.clone(),Math.min(360,Math.max(130,(result?.d.span||100)*1.22)),0xe04622);
      guide.children[0].material.opacity=.075;
      guide.children[0].material.depthWrite=false;
      scene.add(guide);
    }
  }
  render()
 }
 function move(b,stage,dx,dw){
  moving.push({b,stage,dx,dw,x:b.position.x,z:b.position.z});
  return b;
 }
 function explode(amount,fit=false){
  step=amount;
  for(const {b,stage,dx,dw,x,z} of moving){
    const t=T.MathUtils.smoothstep(amount,stage-1,stage);
    b.position.set(x+dx*t,b.position.y,z+dw*t);
  }
  if(fit)preset('parts');else render();
 }
 function clear(){
  moving=[];
  g.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material){o.material.map?.dispose();o.material.dispose()}if(o.isInstancedMesh)o.dispose()})
  g.clear();thermal=[];led=[]
 }
 function draw(data,page,options,fit=true){
  clear();result=data;const D=data.d;state=options;pane=page
  const isHeat=page==='heat',sd=options.single,eff=D.sink==='eff'
  const theta=D.deg*Math.PI/180,si=Math.sin(theta),co=Math.cos(theta)
  const X=D.span*.5, c=D.g+4
  hi=Math.max(60,Math.ceil(Math.max(...data.hist.at(-1).slice(1,6))/5)*5)
  const mesh=(o,geo,material,x=0,u=0,w=0)=>{let b=new T.Mesh(geo,material);b.position.set(x,u,w);o.add(b);return b}
  const rect=(o,x,u,w,l,b,h,m)=>mesh(o,new T.BoxGeometry(l,b,h),m,x,u,w)
  const rod=(o,x,u,w,r,l,m,axis='x')=>{let b=mesh(o,new T.CylinderGeometry(r,r,l,48),m,x,u,w);if(axis==='x')b.rotation.z=Math.PI/2;else b.rotation.x=Math.PI/2;return b}
  const al=mat(0x71899d,1,.52),fin=mat(0x678094,1,.63),holder=mat(0x354c63,1,.55),pcb=mat(0x227e73),tim=plain(0x5ef3cd),bolt=mat(0xc8d7e4,1,.69),ear=mat(0x354c63)
  for(const s of sd?[1]:[1,-1]){
   const o=new T.Group();o.matrixAutoUpdate=false
   o.matrix.set(1,0,0,0,0,-si,-co,D.L*co,0,s*co,-s*si,s*D.L*si,0,0,0,1)
   o.userData.fit=true;g.add(o)
   const pad=eff?D.gap:.05
   if(!isHeat){
    // Model the actual clearance pattern and the depth of the rear taps.
    const xs=[-19,0,19],us=[-9,9];
    function plate(x,y,w,l,depth,h,m,r,drill=0){
      const shape=new T.Shape();
      shape.moveTo(x-l/2,y-depth/2);shape.lineTo(x+l/2,y-depth/2);
      shape.lineTo(x+l/2,y+depth/2);shape.lineTo(x-l/2,y+depth/2);shape.closePath();
      if(r)for(const xx of (eff?[-19,19]:xs))for(const yy of (eff?[-5,5]:us)){
        if(Math.abs(yy-y)+r>depth/2)continue;
        const hole=new T.Path();hole.absarc(xx,yy,r,0,Math.PI*2,true);shape.holes.push(hole);
      }
      return mesh(o,new T.ExtrudeGeometry(shape,{depth:h,bevelEnabled:false,curveSegments:20}),m,0,0,w);
    }
    if(eff){
     const path=new T.Shape(data.effi.map(([y,w])=>new T.Vector2(y,w)))
     const extr=new T.ExtrudeGeometry(path,{depth:D.span,bevelEnabled:false})
     extr.applyMatrix4(new T.Matrix4().set(0,0,1,-X,1,0,0,0,0,1,0,0,0,0,0,1))
     const b=move(mesh(o,extr,al),2,0,-48)
     b.add(new T.LineSegments(new T.EdgesGeometry(extr,28),new T.LineBasicMaterial({color:0xabcae2,transparent:true,opacity:.32})))
    }else{
     const u=D.depth/2-D.inset,blind=Math.min(8.5,D.base-.8)
     move(plate(0,u,-2.98-blind,D.span,D.depth,blind,al,1.025),2,0,-48)
     move(rect(o,0,u,-2.98-(D.base+blind)/2,D.span,D.depth,D.base-blind,al),2,0,-48)
     for(let i=0;i<D.fins;i++){
      const x=-X+D.thick/2+i*(D.span-D.thick)/(D.fins-1)
      move(rect(o,x,u,-2.98-D.base-D.height/2,D.thick,D.depth,D.height,fin),2,0,-48)
     }
    }
    for(const [a,b] of eff?data.lands:[[-12,12]])move(plate(0,(a+b)/2,-2.93-pad,Math.min(72,D.span),b-a,pad,tim,1.45),3,0,-34)
    move(plate(0,0,-2.93,72,24,1.6,pcb,1.45),4,0,-23)
    for(let x of D.xs){
     move(rect(o,x,0,-.665,3.5,3.5,1.33,mat(0xe6e1d5)),4,0,-23)
     move(rect(o,x,0,.01,1.3,1.3,.05,plain(0xc3acff)),4,0,-23)
    }
    for(let x of eff?[-19,19]:xs)for(let u of eff?[-5,5]:us){
      const w=eff?-1.33:5.2,len=eff?6:14
      if(eff)move(rect(o,x,u,-5.7,4.4,4.3,1.4,bolt),2,0,-48)
      move(rod(o,x,u,w-len/2,eff?1:1.25,len,bolt,'w'),1,0,24)
      move(rod(o,x,u,w+1.25,eff?1.8:2.25,2.5,bolt,'w'),1,0,24)
      move(rod(o,x,u,w+2.51,1.03,.04,holder,'w'),1,0,24)
    }
    for(let sgn of [-1,1]){
      plate(0,sgn*9.1,-1.33,60,5.8,6.53,holder,eff?0:1.45)
      rect(o,0,sgn*5.3,(5.2+D.face)/2,60,1.8,5.2-D.face,holder)
      move(rect(o,0,sgn*4.25,(D.face-D.t-1.33)/2,49,3,D.face-D.t+1.33,mat(0x96a6a8)),5,0,-15)
      let shape=new T.Shape();shape.moveTo(-9.5,-4.43);shape.lineTo(9.5,-4.43);shape.lineTo(9.5,5.4);shape.lineTo(-9.5,5.4);shape.closePath()
      let hole=new T.Path();hole.absarc(0,0,4.08,0,Math.PI*2,false);shape.holes.push(hole)
      let geo=new T.ExtrudeGeometry(shape,{depth:5.5,bevelEnabled:false,curveSegments:36})
      geo.applyMatrix4(new T.Matrix4().set(0,0,1,0,1,0,0,0,0,1,0,0,0,0,0,1))
      mesh(o,geo,ear,sgn===1?24.5:-30,0,c)
      move(rod(o,sgn*30.25,6,c,3,.5,bolt),7,sgn*70,0)
      move(rod(o,sgn*31.5,6,c,1.9,2,bolt),7,sgn*70,0)
    }
    move(rect(o,0,0,D.face-D.t/2,50,12,D.t,mat(0x692ab0,.82)),6,0,-8)
    move(rod(o,0,0,c,4,59.5,mat(0x94d8fc,.46,.05)),8,63,0)
    if(options.rays){
     const pts=[]
     for(let line of data.op.paths){
       for(let j=1;j<line.length;j++)pts.push(...line[j-1],...line[j])
     }
     let geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(pts,3))
     o.add(new T.LineSegments(geo,new T.LineBasicMaterial({color:0xbda6ff,transparent:true,opacity:.34,blending:T.AdditiveBlending,depthWrite:false})))
    }
   }else{
    const rows=[]
    for(let [i,[k,x,u,w,dx,du,dw]] of data.boxes.entries()){
     if(options.isolate&&options.isolate!==k)continue
     if(k===5&&!options.isolate)continue
     if(k===5)u+=D.offset
     for(let side of [-1,1])rows.push([i,x*side,u,w,dx,du,dw])
    }
    if(rows.length){
     let cells=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial({color:0xffffff}),rows.length)
     let trans=new T.Matrix4()
     rows.forEach(([i,x,y,z,l,b,h],j)=>{trans.makeScale(l*.997,b*.997,h*.997);trans.setPosition(x,y,z);cells.setMatrixAt(j,trans)})
     o.add(cells);thermal.push([cells,rows.map(r=>r[0])])
    }
    if(!options.isolate||options.isolate===2)D.xs.forEach((x,i)=>{
     const middle=Math.floor(D.n/2)
     led.push([rect(o,x,0,-.665,3.5,3.5,1.33,plain(0xffffff)),x<0?middle-1-i+ D.n%2:i-middle])
    })
   }
  }
  if(!isHeat&&!options.assembly){
   let grid=new T.GridHelper(260,26,0x638096,0x405b74);grid.material.opacity=.31;grid.material.transparent=true;grid.position.y=D.h-.16;g.add(grid)
   let bed=mesh(g,new T.BoxGeometry(153,1,78),mat(0x344354),0,D.h-.53,0)
   let im=data.op.im,arr=new Uint8Array(128*96*4)
   const max=Math.max(...im.flat())
   for(let i=0;i<128;i++)for(let j=0;j<96;j++)arr.set([...palette(im[i][j]/Math.max(1e-12,max)),255],(j*128+i)*4)
   let tex=new T.DataTexture(arr,128,96,T.RGBAFormat);tex.colorSpace=T.SRGBColorSpace;tex.magFilter=T.LinearFilter;tex.needsUpdate=true
   let plane=mesh(g,new T.PlaneGeometry(64,24),new T.MeshBasicMaterial({map:tex,side:T.DoubleSide}),0,D.h+.012,0);plane.rotation.x=-Math.PI/2
   if(options.camera){
    const points=[]
    for(let x of [-25,25])for(let sign of [-1,1])points.push(x,0,sign*1.5,x,110,sign*8.1)
    let geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(points,3))
    g.add(new T.LineSegments(geo,new T.LineBasicMaterial({color:0x5fffdb})))
   }
  }
  const sc=(isHeat?heat:uv).join(',')
  $('scale').style.background='linear-gradient(to right,'+sc+')'
  $('low').textContent=isHeat?D.Ta+'°':'0'
  $('high').textContent=isHeat?hi+'°C':(Math.max(...data.op.im.flat())*1600*data.hist.at(-1)[8]).toFixed(2)+' W/cm²'
  if(fit)preset(options.assembly?'parts':'iso')
  render()
 }
 function paint(idx){
  if(pane!=='heat')return
  const C=new T.Color(),ta=result.d.Ta
  function c(t){const [r,g,b]=palette((t-ta)/(hi-ta),'heat');return C.setRGB(r/255,g/255,b/255,T.SRGBColorSpace)}
  const w=result.boxes.length
  for(let [mesh,ids] of thermal){
   for(let i=0;i<ids.length;i++)mesh.setColorAt(i,c(result.values[idx*w+ids[i]]))
   mesh.instanceColor.needsUpdate=true
  }
  for(let [mesh,j] of led)mesh.material.color.copy(c(result.led[idx][Math.ceil(result.d.n/2)+j]))
  render()
 }
 return {draw,paint,preset,size,section,explode}
}
