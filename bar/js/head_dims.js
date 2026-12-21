import * as T from 'three';
import {createDimsController} from '../../js/dims.js';
import {OPTICS,lensLayout,toWorld} from './lens_config.js';

function groups(d,tab){
  const [offset,z]=toWorld(d,0,0), f=d.hFlour,s=d.hs;
  const point=(x,u,w)=>{const [y,z]=toWorld(d,u,w);return [x,z,y]};
  const led=point(0,0,0), along=[1,0,0], up=[0,1,0], across=[0,0,1];
  function measure(name,tag,a,b,dir,off=5){
    return {name,tag,a,b,dir,off,value:Math.hypot(...a.map((v,i)=>v-b[i]))};
  }
  const lens=lensLayout(d),ch=d.led==='nir'?'NIR':'UV';
  const list=[
    {id:'led',name:'Rows & aim ('+ch+' head)',view:[1,.11,.08],color:'#7dd3fc',dims:[
      measure('LED height above flour','Height',led,[0,f,offset],across,12),
      measure('Row offset from the line','Offset',led,[0,z,0],up,7),
      measure('LED to line centre','Aim',[0,z,-offset],[0,f,0],across,-8),
      {name:'Row tilt from vertical',value:d.tilt,deg:true,noDraw:true},
      {name:'LED pitch',value:50/d.nLed,noDraw:true},
      measure('Scan length','Line',[-25,f,0],[25,f,0],across,6),
      measure('Scan width','Width',[25,f,-2],[25,f,2],along)
    ]},
    {id:'optics',name:OPTICS[d.optic].short+' / '+(ch==='UV'?'ZWB2':'open seat'),color:'#c6a9ff',view:[1,.1,.2],dims:[
      measure('Clear slot','Slot',point(0,-3.5,0),point(0,3.5,0),up,8),
      measure('Filter seat length','Seat',point(-25,6,.6),point(25,6,.6),across,5),
      ...(ch==='UV'?[{name:'Filter width',value:d.filterW,noDraw:true},
         measure('Filter thickness','Glass',point(0,6,.6),point(0,6,2.6),across,8)]:[]),
      ...(d.optic==='rod8'?[{name:'Rod diameter',value:8,noDraw:true},{name:'Rod length',value:61,noDraw:true}]:[]),
      ...(lens.half?[measure('Insert depth','Insert',point(0,0,lens.w0),point(0,0,lens.w1),across,-10)]:[])
    ]},
    {id:'board',name:'LED board & spreader',view:[.6,.7,1],color:'#ffc573',dims:[
      measure('Board length','Board',point(-28,0,-1.23),point(28,0,-1.23),up,7),
      measure('Board width','Width',point(28,-7,-1.23),point(28,7,-1.23),along),
      {name:'Board thickness',value:1.6,noDraw:true},
      measure('Spreader length','Spreader',point(-40,12,-6.93),point(40,12,-6.93),up,-12),
      {name:'Spreader width',value:24,noDraw:true},{name:'Spreader thickness',value:4,noDraw:true}
    ]},
    {id:'sink',name:s.label,view:[.85,.7,1],color:'#69edc1',dims:[
      measure('Length','Length',point(-40,0,-12.03-s.finH),point(40,0,-12.03-s.finH),up,5),
      measure('Width','Width',point(40,-s.uIn,-12.03),point(40,s.uOut,-12.03),along),
      measure('Fin height','Fins',point(40,s.uOut,-12.03),point(40,s.uOut,-12.03-s.finH),across,8),
      {name:'Base',value:5,noDraw:true},
      ...(d.sink==='eff'?[]:[{name:'Fin pitch',value:s.finPitch,noDraw:true},{name:'Fin thickness',value:s.finT,noDraw:true}])
    ]}
  ];
  for(const group of list)for(const m of group.dims)m.color=group.color;
  return tab==='thermal'?[list[3],list[2],list[1],list[0]]:list;
}

export function headDimensions(scene,design){
  const {camera,controls,renderer}=scene;
  let dims=[],prev='';
  const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
  canvas.className='dimensions-overlay';
  const view={
    getConfig:design,
    setDimensions(list){dims=list;prev='';canvas.hidden=!list.length},
    frameBox(min,max,direction){
      const size=new T.Vector3(...max).sub(new T.Vector3(...min)).length();
      controls.target.set(...min.map((v,i)=>(v+max[i])/2));
      camera.position.set(...direction).normalize().multiplyScalar(
        Math.max(78,size*2.35/Math.min(1,camera.aspect))).add(controls.target);
      controls.update();
    }
  };
  const controller=createDimsController({getSceneView:()=>view,groupsForTab:tab=>groups(design(),tab)});
  function draw(){
    const host=renderer.domElement.parentElement;
    canvas.hidden=!dims.length||scene.inspecting();
    if(canvas.hidden||!host.clientWidth)return;
    if(canvas.parentElement!==host){host.append(canvas);prev=''}
    const width=host.clientWidth,height=host.clientHeight;
    const key=[width,height,...camera.matrixWorld.elements,...camera.projectionMatrix.elements].join(',');
    if(key===prev)return;
    prev=key;
    const scale=Math.min(2,devicePixelRatio);
    canvas.width=width*scale;canvas.height=height*scale;
    ctx.scale(scale,scale);ctx.textAlign='center';ctx.textBaseline='middle';
    const point=new T.Vector3(),mm=1,chipLog=[],clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
    function project(x,y,z) {
      point.set(x*mm,y*mm,z*mm).project(camera);
      return [(1+point.x)*width/2,(1-point.y)*height/2,point.z];
    }
    function line(a,b,col,w=1) {
      ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]);
      ctx.strokeStyle=col; ctx.lineWidth=w; ctx.stroke();
    }
    function chip(x,y,text,fg,out,small=false) {
      ctx.font=small?'600 11px "Inter","Segoe UI",sans-serif':'600 12px "Inter","Segoe UI",sans-serif';
      const w=ctx.measureText(text).width+(small?13:20),h=small?19:24;
      x=clamp(x,w/2+3,width-w/2-3);
      y=clamp(y,h/2+3,height-h/2-3);
      chipLog.push([x,y,w,h]);
      ctx.beginPath(); ctx.roundRect(x-w/2,y-h/2,w,h,4);
      ctx.fillStyle='rgba(16,16,19,.92)'; ctx.fill();
      ctx.strokeStyle=out; ctx.lineWidth=1; ctx.stroke();
      ctx.fillStyle=fg; ctx.fillText(text,x,y);
    }
    function arrow(tip, angle, col) {
      const a=tip[0], b=tip[1], dx=Math.cos(angle)*6, dy=Math.sin(angle)*6;
      ctx.beginPath(); ctx.moveTo(a,b);
      ctx.lineTo(a-dx+.5*dy,b-dy-.5*dx); ctx.lineTo(a-dx-.5*dy,b-dy+.5*dx);
      ctx.closePath(); ctx.fillStyle=col; ctx.fill();
    }
    // Engineering dimension: extension lines from a and b, offset along dir by
    // off (mm), dimension line with arrows, tagged value chip. Chips never
    // overlap: a chip slides along its own dimension line, then steps aside,
    // until it is clear of every chip already drawn (HUD chips included).
    function chipSize(text){ctx.font='600 11px "Inter","Segoe UI",sans-serif';return [ctx.measureText(text).width+13,19];}
    function drawDim(dm,placed){
      const off=dm.off??10, dir=dm.dir||[0,0,1], col=dm.color||'#7dd3fc';
      const a=dm.a, b=dm.b;
      const ao=[a[0]+dir[0]*off,a[1]+dir[1]*off,a[2]+dir[2]*off], bo=[b[0]+dir[0]*off,b[1]+dir[1]*off,b[2]+dir[2]*off];
      const pa=project(...a), pb=project(...b), qa=project(...ao), qb=project(...bo);
      if([pa,pb,qa,qb].some(p=>p[2]>1 || p[2]<-1)) return;
      const len=Math.hypot(qb[0]-qa[0],qb[1]-qa[1]);
      if(len<6) return;
      const ext=(p,q)=>{const dx=q[0]-p[0],dy=q[1]-p[1],l=Math.hypot(dx,dy)||1;return [q[0]+dx/l*4,q[1]+dy/l*4];};
      if(off){
        ctx.setLineDash([3,3]);
        for(const [p,q] of [[pa,qa],[pb,qb]]){line(p,ext(p,q),'rgba(10,12,16,.6)',2.2);line(p,ext(p,q),col,.9);}
        ctx.setLineDash([]);
      }
      line(qa,qb,'rgba(10,12,16,.75)',3.2);line(qa,qb,col,1.3);
      const ang=Math.atan2(qb[1]-qa[1],qb[0]-qa[0]);
      if(len>26){arrow(qa,ang+Math.PI,col);arrow(qb,ang,col);}
      const [cw,chh]=chipSize(dm.text);
      const hit=(x,y)=>placed.some(r=>Math.abs(r[0]-x)<(r[2]+cw)/2+2 && Math.abs(r[1]-y)<(r[3]+chh)/2+1);
      let px=0,py=0,found=false;
      for(const t of [.5,.35,.65,.22,.78,.12,.88]){
        px=qa[0]+(qb[0]-qa[0])*t; py=qa[1]+(qb[1]-qa[1])*t;
        if(!hit(px,py)){found=true;break;}
      }
      const onScreen=(x,y)=>x>=cw/2 && x<=width-cw/2 && y>=chh/2 && y<=height-chh/2;
      if(!found){
        // Step aside: up and down first, then sideways, nearest spot first.
        const mx=(qa[0]+qb[0])/2, my=(qa[1]+qb[1])/2, spots=[];
        for(let j=-2;j<=2;j++) for(let k=-6;k<=6;k++) if(j||k) spots.push([mx+j*(cw+4),my+k*(chh+2)]);
        spots.sort((u,v)=>Math.hypot(u[0]-mx,(u[1]-my)*1.6)-Math.hypot(v[0]-mx,(v[1]-my)*1.6));
        const free=spots.find(([x,y])=>onScreen(x,y) && !hit(x,y));
        // No room left: the line stays, the value is in the table (never stacked labels).
        if(!free) return;
        [px,py]=free;
        line([mx,my],[px,py],col,.8);
      }
      // A label whose line is off screen is not pinned to the edge.
      if(!onScreen(px,py)) return;
      chip(px,py,dm.text,col,'rgba(255,255,255,.18)',true);
    }
    function drawDims(){
      const groups=new Map();
      for(const dm of dims){ if(!groups.has(dm.group)) groups.set(dm.group,[]); groups.get(dm.group).push(dm); }
      for(const list of groups.values()) for(const dm of list) drawDim(dm,chipLog);
    }
    drawDims();
  }
  scene.setOverlay(draw);
  return controller;
}
