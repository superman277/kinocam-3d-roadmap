import * as T from 'three';
import {createDimsController} from '../../js/dims.js';
import {OPTICS,opticAt,lensLayout,toWorld,isHead,isFan,isBox,isWater,headOf} from './lens_config.js';

/** Dimensions of a line head. Bar on the near side (+z of the view). */
function headGroups(d,tab){
  const HEAD=headOf(d),nir=d.led==='nir',fan=isFan(d),slim=d.optic!=='rodlens',f=d.hFlour,p=(x,u,w)=>{const [y,z]=toWorld(d,u,w);return [x,z,y]},along=[1,0,0],up=[0,1,0],across=[0,0,1];
  const m=(name,tag,a,b,dir,off=5)=>({name,tag,a,b,dir,off,value:Math.hypot(...a.map((v,i)=>v-b[i]))}),only=(name,value,unit)=>({name,value,unit,noDraw:true});
  const led=p(0,0,0),[offset,z]=toWorld(d,0,0),L=HEAD.lens,F=HEAD.filter,R=HEAD.rod,end=L.w0+L.ct;
  const list=[
    {id:'led',name:'Rows & aim ('+opticAt(d.optic,d.led).short+')',view:[1,.11,.08],color:'#7dd3fc',dims:[
      m('LED height above flour','Height',led,[0,f,offset],across,30),
      m('Row offset from the line','Offset',led,[0,z,0],up,8),
      m('LED to line centre','Aim',[0,z,-offset],[0,f,0],across,-10),
      {name:'Light angle from vertical',value:HEAD.tilt,deg:true,noDraw:true},
      only('LED pitch',50.5/d.nLed),
      m('Scan length','Line',[-25,f,0],[25,f,0],across,8),
      m('Scan width','Width',[25,f,-2],[25,f,2],along)
    ]},
    {id:'optics',name:nir?'Rod and lens':'Rod, filter, lens',color:'#c6a9ff',view:[1,.1,.2],dims:[
      m('Rod diameter','Rod Ø',p(25,-R.R,R.wc),p(25,R.R,R.wc),along,4),only('Rod length',R.len),
      ...(nir?[]:[m('Filter width','Filter',p(25,-F.width/2,F.w0),p(25,F.width/2,F.w0),along,9),only('Filter length',F.len),only('Filter thickness',F.t)]),
      m('Lens width','Lens',p(25,-L.width/2,L.w0),p(25,L.width/2,L.w0),along,14),only('Lens thickness, middle',L.ct),only('Lens length (two pieces)',50),
      m('Lens to line centre','To line',p(12,0,end),[12,f,0],along,0)
    ]},
    {id:'clear',name:'Free space',color:'#7ce0b8',view:[1,.06,.12],dims:[
      m('Lowest metal above flour','Metal',[27,HEAD.clear.metal,3.2],[27,f,3.2],along,8),
      m('Lowest glass above flour','Glass',[25,HEAD.clear.glass,slim?14.3:13.4],[25,f,slim?14.3:13.4],along,14),
      only('Camera opening, extra margin per side',HEAD.clear.camera)
    ]},
    fan?{id:'head',name:'Whole head',view:[1,.3,.8],color:'#ffc573',dims:[
      m('Length along the line','X',[-97.5,97,77.2],[101.5,97,77.2],up,8),
      m('Depth along the belt','Y',[101.5,97,-77.2],[101.5,97,77.2],up,8),
      m('Top above flour','Top',[101.5,95,77.2],[101.5,f,77.2],along,10),only('Weight',1.72,'kg')
    ]}:{id:'head',name:'Whole head',view:[1,.3,.8],color:'#ffc573',dims:[
      m('Length along the line','X',[-100,184,77.2],[100,184,77.2],up,8),
      m('Depth along the belt','Y',[100,184,-77.2],[100,184,77.2],up,8),
      m('Top above flour','Top',[100,182,77.2],[100,f,77.2],along,10),only('Weight',4.25,'kg')
    ]},
    fan?{id:'sink',name:'Closed tube LAM 4 with fan',view:[.6,.3,1],color:'#69edc1',dims:[
      m('Tube length','Tube',[-62,40,77.2],[38,40,77.2],across,8),m('Tube height','Height',[-62,40,77.2],[-62,80,77.2],across,6),only('Tube depth',40),
      m('Fan','Fan',[38,40,77.2],[66,40,77.2],across,8),m('Air box at each end','Box',[66,35,77.2],[101.5,35,77.2],across,8),m('Air box height','Box height',[101.5,35,77.2],[101.5,95,77.2],along,8)
    ]}:{id:'sink',name:'Heatsink SK 47',view:[.6,.3,1],color:'#69edc1',dims:[
      m('Length','Length',[-100,32,77.2],[100,32,77.2],across,8),m('Height','Height',[-100,32,77.2],[-100,182,77.2],along,-8),
      m('Depth with fins','Depth',[100,32,37.2],[100,32,77.2],along,8),only('Fins per heatsink',18,''),only('Fin pitch',10)
    ]}
  ];
  if(isBox(d)){
    const t=91.6,w=44.5,a=-127,b=57.25;
    list[3]={id:'head',name:'Whole head',view:[1,.3,.8],color:'#ffc573',dims:[
      m('Length along the line','X',[a,t,w],[b,t,w],up,8),m('Depth along the belt','Y',[b,t,-w],[b,t,w],up,8),m('Top above flour','Top',[b,t,w],[b,f,w],along,10),only('Weight',1.44,'kg')]};
    list[4]={id:'sink',name:'Hood, the cooler',view:[.6,.3,1],color:'#69edc1',dims:[
      m('Side beside the light bars','Side',[-58.5,8,w],[b,8,w],across,8),m('Part over the plugs','Over the plugs',[a,32,w],[-58.5,32,w],across,8),m('Height of the side','Height',[b,8,w],[b,t,w],along,8),
      only('Sheet thickness',3),only('Opening for the camera, along the line',60),only('Opening for the camera, along the belt',20.8)]};
  }
  if(isWater(d)){
    const t=78.4,w=43,a=-76.2,b=77.8;
    list[3]={id:'head',name:'Whole head',view:[1,.3,.8],color:'#ffc573',dims:[
      m('Length along the line, with fittings','X',[a,t,w],[b,t,w],up,8),m('Depth along the belt','Y',[57.25,t,-w],[57.25,t,w],up,8),m('Top above flour','Top',[57.25,t,w],[57.25,f,w],along,24),only('Weight',1.0,'kg')]};
    list[4]={id:'sink',name:'Water channel and cooling unit',view:[.6,.3,1],color:'#69edc1',dims:[
      m('Channel through the carrier','Channel',[-57.75,67,29.2],[57.75,67,29.2],up,24),only('Channel diameter',6),only('Tube outside',8),only('Tube inside',6),
      only('Cooling unit, length',385.5),only('Cooling unit, width',156),only('Cooling unit, height',64)]};
  }
  for(const g of list)for(const x of g.dims)x.color=g.color;
  return tab==='thermal'?[list[4],list[3],list[1],list[0],list[2]]:list;
}
function groups(d,tab){
  if(isHead(d))return headGroups(d,tab);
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
    const width=host.clientWidth,height=host.clientHeight,left=host._inset||0;   // left: covered by the side panel
    const key=[width,height,left,...camera.matrixWorld.elements,...camera.projectionMatrix.elements].join(',');
    if(key===prev)return;
    prev=key;
    const scale=Math.min(2,devicePixelRatio);
    canvas.width=width*scale;canvas.height=height*scale;
    ctx.scale(scale,scale);ctx.textAlign='center';ctx.textBaseline='middle';
    const point=new T.Vector3(),mm=1,chipLog=[],later=[],clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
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
      x=clamp(x,left+w/2+3,width-w/2-3);
      y=clamp(y,h/2+3,height-h/2-3);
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
      const onScreen=(x,y)=>x>=left+cw/2 && x<=width-cw/2 && y>=chh/2 && y<=height-chh/2;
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
      const size=chipSize(dm.text);chipLog.push([px,py,...size]);later.push(()=>chip(px,py,dm.text,col,'rgba(255,255,255,.18)',true));
    }
    function drawDims(){
      const groups=new Map();
      for(const dm of dims){ if(!groups.has(dm.group)) groups.set(dm.group,[]); groups.get(dm.group).push(dm); }
      for(const list of groups.values()) for(const dm of list) drawDim(dm,chipLog);
    }
    drawDims();
    for(const label of later)label();                     // labels last: no line runs through a number
  }
  scene.setOverlay(draw);
  return controller;
}
