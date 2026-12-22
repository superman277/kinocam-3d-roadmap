/**
 * KinoCam Z-up raster viewport. Use an import map or bundler providing "three"
 * and "three/addons/" from the SAME package (tested with r180).
 *
 *   import {createScene3D} from './scene3d.js';
 *   const view = await createScene3D(container, {params: {phase: 1}, onFrame});
 *   view.setParams({height_mm: 283, belt_width_mm: 50});
 *   view.setPreset('belt'); view.fitRulerToDy(); view.setAnimated(false);
 *   await view.swapLEDBar('UV', 'led_bar_uv.glb'); // or URL, File, ArrayBuffer
 *   const {position, target, fov} = view.getCameraState(); // metres, vertical degrees
 *   view.dispose();
 *
 * getRenderState() also includes the displayed slider values and cam_* keys.
 * Use the same aspect ratio in Cycles. onFrame receives the physics snapshot.
 * Options: dimensions, dimensionsURL, modelBase, onFallback, onFrame, onProgress,
 * params, simulation, preset, maxPixelRatio, adaptiveResolution, autoStart.
 */
import {getBar,disposeBar} from '../bar/js/bar.js';
import {getUvHead,isMount} from '../bar/js/uvhead.js';
import {isHead,isFan,UV_DESIGN,NIR_DESIGN} from '../bar/js/lens_config.js';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {SMAAPass} from 'three/addons/postprocessing/SMAAPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {ConveyorSimulation, projectSlit} from './physics_engine.js';
import {HEAD_W, wallPlugEfficiency} from './led_sources.js';
import {createHeatsinkAssembly, createRemoteCooler} from './heatsink3d.js';
import {holderEnvelope} from './holder.js';
import {createOpticalPath, createBeltDetail, createLedOpticsOverlay, studioFloor, createStudioEnvironment} from './shaders.js';
import {createFlight, smoothWheel} from './flight.js';
import {createWipe} from './wipe.js';

const mm = .001;
const vec = (x,y,z) => new T.Vector3(x,y,z);
const xyz = (x,y,z) => vec(x*mm,y*mm,z*mm);
const clamp = T.MathUtils.clamp;
const lerp = T.MathUtils.lerp;
const modelRoot = new URL('../assets/models/',import.meta.url);
const modelHdRoot = new URL('../assets/models_hd/',import.meta.url);
// '../config' works for server.py (/js -> /config), the bundle and a sub-path
// host such as GitHub Pages (/repo/js -> /repo/config); '../../config' is the
// repository layout (web/js -> config).
const configURLs = [new URL('../config/dimensions.json',import.meta.url),new URL('../../config/dimensions.json',import.meta.url)];
const LIGHTS = ['UV','NIR'];
export const CAMERA_PRESETS = Object.freeze({
  isometric:'Isometric',front:'Front Optics',belt:'Belt Δy Cutaway',led:'LED Close-Up',top:'Top Plan',
  power:'T-Light & Sync',camera:'KinoCam Detail',screen:'PC Screen',labEnd:'Optical End View',
});

// Snapshot for a static web/ bundle with no config route. Prefer supplied JSON
// or the shared file. Pivots and morph endpoints come from the GLBs themselves.
const defaults = {
  station_spacing_mm: 160,
  height_mm: 200,
  belt_width_mm: 40,
  kinocam: {"reference":"KinoCam","depth_x_mm":50,"width_y_mm":50,"height_mm":140,"interface":"USB 3.0"},
  objective: {"reference":"Thorlabs MVL16M23","focal_length_mm":16,"f_number":4,"grating_diameter_mm":5,"slit_length_mm":3,"slit_width_mm":0.05,"barrel_diameter_mm":33.5,"pupil_to_mount_mm":36.6},
  led_bar: {"mount_mode":"belt_close","default_optics":"side_ellipse_sheet","nichia_part":"Nichia NVSU233B U365","length_x_mm":52,"width_y_mm":44,"height_mm":22,"cylindrical_lens_diameter_mm":4,"diodes":24,"leds_per_bar":12,"bars_per_head":2,"mount_lift_mm":0,"flour_margin_mm":1,"min_clearance_mm":3.5,"glass_clearance_mm":7.5,"led_window_height_mm":20.654,"clearance_mm":3.5,"row_tilt_deg":35,"offset_y_mm":-14.63,"drop_from_pupil_mm":179.47,"cooling_port_diameter_mm":8,"uv_nm":[365,375,385,395],"nir_nm":980},
  t_light: {"reference":"GoyaLab T-Light (Electrical LED Driver)","depth_x_mm":60,"width_y_mm":80,"height_mm":40,"channels":2,"channel_drive_w":18,"channel_max_w":20,"max_power_w":40,"drive_w":36,"units_per_bar":1,"units_per_head":[2,2],"pitch_x_mm":94,"clearance_from_inlet_mm":128,"center_x_mm":-142},
  t_link: {"depth_x_mm":74,"width_y_mm":84,"height_mm":32},
  pc_indus: {"depth_x_mm":210,"width_y_mm":260,"height_mm":118,"center_x_mm":-80,"clearance_from_outlet_mm":43,"monitor_width_mm":360,"monitor_height_mm":225,"monitor_depth_mm":24,"stand_height_mm":48,"monitor_yaw_deg":-13,"roi_px":[960,1080],"bit_depth":12,"design_fps":60,"spatial_px":960},
  gantry: {"backset_mm":100,"post_width_mm":32,"beam_depth_mm":25,"beam_height_mm":40,"post_outset_mm":115,"slide_width_mm":22},
  conveyor: {"end_allowance_mm":204,"roller_diameter_mm":42,"belt_thickness_mm":2,"flour_thickness_mm":3,"flour_pv_mm":5,"rail_width_mm":9,"rail_height_mm":31,"rail_gap_mm":2,"floor_z_mm":-83,"foot_span_mm":164},
};
const modules = [
  ['gantry.glb','Gantry_Z_Carriage','Station1_VIS','Station2_NIR','KinoCam_VIS','KinoCam_NIR',
   'LED_Mount_UV','LED_Mount_NIR','LED_Bar_UV','LED_Bar_NIR','LED_Emitter_UV','LED_Emitter_NIR',
   'Cooling_Port_UV','Cooling_Port_NIR','Objective_16mm_VIS','Objective_16mm_NIR'],
  ['conveyor.glb','Conveyor_Assembly','Conveyor_Frame','Belt_Surface','Flour_Bed','Roller_In','Roller_Out'],
  ['t_lights.glb','TLight_1','TLight_1_Aux','TLight_2','TLight_2_Aux','SPI_Power_Cables',
    'LED_Power_UV_A','LED_Power_UV_B','LED_Power_NIR_A','LED_Power_NIR_B'],
  ['external_pc.glb','External_PC_Group','PC_Indus_Chassis','PC_Monitor_Hypercube','Cam_Cables_T1_T2','Speed_IO_Cable'],
  ['phase2.glb','Phase2_Group','TLink_Box','TLink_24V_Cable','TLink_Trig_Cables'],
];

function release(root) {
  const resources = new Set();
  root.traverse(o => {
    if (o.geometry) resources.add(o.geometry);
    for (const mat of [o.material].flat()) if (mat) {
      resources.add(mat);
      for (const v of Object.values(mat)) if (v?.isTexture) resources.add(v);
      for (const u of Object.values(mat.uniforms || {})) if (u.value?.isTexture) resources.add(u.value);
    }
  });
  for (const r of resources) r.dispose();
}

async function dimensions(options) {
  if (options.dimensions) return options.dimensions;
  for (const url of options.dimensionsURL ? [options.dimensionsURL] : configURLs) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch { /* The offline bundle can embed the config through options.dimensions. */ }
  }
  return defaults;
}

function group(parent,name,x=0,y=0,z=0) {
  const g = new T.Group();
  g.name = name;
  g.position.set(x*mm,y*mm,z*mm);
  parent.add(g);
  return g;
}

/** One independently replaceable proxy tree per absent/invalid GLB. */
function proxy(index,d) {
  const root = new T.Group(), S = d.station_spacing_mm, H = d.height_mm, W = d.belt_width_mm;
  const {kinocam:k, objective:o, led_bar:l, gantry:g, t_light:t, pc_indus:p, conveyor:c} = d;
  const floor = c.floor_z_mm, E = c.end_allowance_mm, length = S+2*E;
  const A = o.pupil_to_mount_mm, B = g.backset_mm, R = c.roller_diameter_mm/2;
  const zx = -c.flour_thickness_mm-c.belt_thickness_mm-R;
  const tx = t.center_x_mm, ty = -E-t.clearance_from_inlet_mm-Math.max(t.width_y_mm,d.t_link.width_y_mm)/2;
  const tz=floor+2+t.height_mm/2, step=t.pitch_x_mm;
  const px = p.center_x_mm, py = S+E+p.clearance_from_outlet_mm+p.width_y_mm/2;
  const metal = 0x9eafbf, shell = 0x293848, black = 0x101924, cyan = 0x4fe3ff;
  const accents = [0x926bff,0xff624c];
  function shape(parent,name,geo,pos,color,glow=false) {
    const mat = new T.MeshStandardMaterial({color,roughness:.37,metalness:color===metal ? .76 : .27});
    if (glow) { mat.emissive.set(color); mat.emissiveIntensity = 1.35; }
    const mesh = new T.Mesh(geo,mat);
    mesh.name = name;
    mesh.position.copy(xyz(...pos));
    parent.add(mesh);
    return mesh;
  }
  function box(parent,name,pos,size,col,glow=false) {
    return shape(parent,name,new T.BoxGeometry(...size.map(v=>v*mm)),pos,col,glow);
  }
  function tube(parent,name,pos,r,h,col,axis='z',glow=false) {
    const geo = new T.CylinderGeometry(r*mm,r*mm,h*mm,24);
    if (axis==='z') geo.rotateX(Math.PI/2);
    if (axis==='x') geo.rotateZ(Math.PI/2);
    return shape(parent,name,geo,pos,col,glow);
  }
  function cable(parent,name,path,col,moving=false) {
    const curve = new T.CatmullRomCurve3(path.map(pt=>xyz(...pt)));
    const geo = new T.TubeGeometry(curve,36,.0024,6);
    if (moving) {
      const attr = geo.attributes.position.clone();
      for (let j=0;j<attr.count;j++)
        attr.setZ(j,attr.getZ(j)+.2*clamp((attr.getZ(j)-.04)/.08,0,1));
      attr.name = 'GantryTravel';
      geo.morphAttributes.position = [attr];
    }
    return shape(parent,name,geo,[0,0,0],col);
  }
  if (index===0) {
    const base=group(root,'Gantry_Base'), lift=group(root,'Gantry_Z_Carriage',0,0,H);
    const top=A+k.height_mm/2, out=g.post_outset_mm;
    for (const y of [-out,S+out]) {
      box(base,'Foot',[-B,y,floor+8],[99,64,16],shell);
      box(base,'Upright',[-B,y,(floor+H+top)/2],[g.post_width_mm,g.post_width_mm,H+top-floor],metal);
      box(lift,'Slide',[-B,y,top-130],[g.slide_width_mm,g.slide_width_mm,260],shell);
    }
    box(lift,'Z_Slide',[-B,S/2,top],[g.beam_depth_mm,S+2*out+g.post_width_mm,g.beam_height_mm],shell);
    box(base,'Rail',[-B,S/2,20],[18,S+2*out,16],metal);
    LIGHTS.forEach((key,i)=>{
      const suffix=i?'NIR':'VIS', accent=accents[i];
      const station=group(lift,'Station'+(i+1)+'_'+suffix,0,S*i);
      box(station,'Arm',[-B/2,0,top],[B,30,26],metal);
      const cam=group(station,'KinoCam_'+suffix,0,0,A);
      box(cam,'Case',[0,0,k.height_mm/2],[k.depth_x_mm,k.width_y_mm,k.height_mm],shell);
      box(cam,'ID',[0,0,6],[k.depth_x_mm+1,k.width_y_mm+1,3],accent);
      box(cam,'Face',[k.depth_x_mm/2,0,k.height_mm*.54],[1,k.width_y_mm*.76,k.height_mm*.48],black);
      box(cam,'Mark',[k.depth_x_mm/2+1,0,k.height_mm*.65],[1,k.width_y_mm*.53,2],accent,true);
      const lens=group(station,'Objective_16mm_'+suffix);
      tube(lens,'Barrel',[0,0,A/2],o.barrel_diameter_mm/2,A,black);
      for (const u of [.1,.65,.95]) tube(lens,'Ring',[0,0,A*u],o.barrel_diameter_mm/2+1,2,metal);
      const mount=group(base,'LED_Mount_'+key,0,S*i,l.mount_lift_mm);
      mount.userData.mount_mode='belt_close';
      const bar=group(mount,'LED_Bar_'+key);
      for(const sign of [-1,1]){
        const row=group(bar,'LED_Row',0,sign*14.63,20.53);
        row.rotation.x=-sign*35*Math.PI/180;
        box(row,'Housing',[0,0,2],[57,8,3],shell);
        const pitch=l.length_x_mm/l.leds_per_bar;
        for(let j=0;j<l.leds_per_bar;j++)
          box(row,'LED_Emitter_'+key,[(j-(l.leds_per_bar-1)/2)*pitch,0,-1],[3.5,3.5,1.3],accent,true);
        for(let j=0;j<15;j++)box(row,'Heatsink',[(j-7)*4,0,18],[1.2,7,30],metal);
      }
      tube(bar,'Cooling_Port_'+key,[-30,14,20],4,9,cyan,'x');
      // The station adapter comes from the same STEP export as the bar.
    });
  } else if (index===1) {
    const frame=group(root,'Conveyor_Assembly'), rails=group(frame,'Conveyor_Frame');
    const railX=W/2+c.rail_gap_mm+c.rail_width_mm/2;
    box(frame,'Belt_Surface',[0,S/2,-c.flour_thickness_mm-c.belt_thickness_mm/2],[W,length,c.belt_thickness_mm],black).userData.span=true;
    box(frame,'Flour_Bed',[0,S/2,-c.flour_thickness_mm/2],[W,length-8,c.flour_thickness_mm],0xf6e6c6).userData.span=true;
    for (const sign of [-1,1]) {
      const y=S/2+sign*length/2;
      const rail=box(rails,'Rail',[sign*railX,S/2,zx],[c.rail_width_mm,length+28,c.rail_height_mm],metal);
      rail.userData.rail=sign;
      const roll=group(frame,sign>0?'Roller_Out':'Roller_In',0,y,zx);
      tube(roll,'Drum',[0,0,0],R,W+2,black,'x');
      tube(roll,'Axle',[0,0,0],8,railX*2+20,metal,'x');
      box(roll,'Spoke',[railX+10.2,0,3.8],[.8,1.3,7],cyan,true);
      roll.userData.span=true;
      box(rails,'Stand',[0,y-sign*55,(floor+zx)/2],[c.foot_span_mm,31,zx-floor],shell);
    }
  } else if (index===2) {
    const cables=group(root,'SPI_Power_Cables');
    for(let j=0;j<4;j++) {
      const i=Math.floor(j/2),x=tx+j*step,sign=j%2?1:-1;
      const unit=group(root,'TLight_'+(i+1)+(j%2?'_Aux':''),x,ty,tz);
      box(unit,'Driver',[0,0,0],[t.depth_x_mm,t.width_y_mm,t.height_mm],shell);
      box(unit,'Status',[0,0,t.height_mm/2],[33,55,1],0xf97523);
      box(unit,'AC_DC',[0,107,-6],[56,25,20],shell);
      cable(cables,'Supply',[[x,ty+42,tz],[x,ty+97,tz-6]],black);
      const lane=tx-step-59-j*10, run=ty-80-j*11, guide=S*i+sign*42, y=S*i+sign*14;
      cable(cables,'LED_Power_'+(i?'NIR':'UV')+'_'+(j%2?'B':'A'),
        [[x,ty-40,tz],[x,run,tz],[lane,run,floor+5],[lane,guide,floor+5],
         [-147,guide,44],[-88,guide,44],[-63,y,18.5],[-29,y,18.5]],black);
    }
  } else if (index===3) {
    const pc=group(root,'External_PC_Group'), z=floor+8+p.height_mm;
    box(pc,'PC_Indus_Chassis',[px,py,z-p.height_mm/2],[p.depth_x_mm,p.width_y_mm,p.height_mm],shell);
    box(pc,'Frame_Grabber',[px+p.depth_x_mm/2,py-25,z-p.height_mm*.6],[4,100,35],black);
    box(pc,'Pedestal',[px,py,z+p.stand_height_mm/2],[24,56,p.stand_height_mm],metal);
    const display=group(pc,'PC_Monitor_Hypercube',px,py,z+p.stand_height_mm+p.monitor_height_mm/2);
    display.rotation.z=p.monitor_yaw_deg*Math.PI/180;
    box(display,'Monitor',[0,0,0],[p.monitor_depth_mm,p.monitor_width_mm,p.monitor_height_mm],black);
    for (let n=0;n<12;n++)
      box(display,'Spectrum',[p.monitor_depth_mm/2+1,n*8-44,n*2-11],[2,7,92],new T.Color().setHSL(.74-n*.065,.85,.53),true);
    const cam=group(pc,'Cam_Cables_T1_T2');
    for (const i of [0,1]) cable(cam,'T'+(i+1),[[0,i*S,H+A+k.height_mm],[0,i*S,H+A+k.height_mm+55],
      [-148,i*S,H+A+k.height_mm],[-150,S+100,H],[-150,S+110,0],[px,py,0]],accents[i],true);
    cable(pc,'Speed_IO_Cable',[[px,py,-30],[-131,S+E,-62],[-W/2,S+E-40,zx]],black);
  } else {
    const phase=group(root,'Phase2_Group'), link=d.t_link;
    const z=floor+2+link.height_mm/2,x=tx-step;
    box(phase,'TLink_Box',[x,ty,z],[link.depth_x_mm,link.width_y_mm,link.height_mm],shell);
    cable(phase,'TLink_24V_Cable',[[px,py,0],[-260,py,floor+6],[-260,ty,floor+6],[x,ty,z]],0xffa322);
    const trig=group(phase,'TLink_Trig_Cables');
    for(let j=0;j<4;j++){
      const i=Math.floor(j/2);
      cable(trig,'Sync',[[x+14-i*28,ty+42,z],[x,ty+87-i*12,z],[tx+j*step,ty+82,tz]],0xffa322);
    }
  }
  return root;
}


// Project true world locations into a non-interactive overlay. Only redraw when
// the view, ruler or measurement changes. No per-frame texture uploads for text.
function annotations(canvas, camera) {
  const ctx=canvas.getContext('2d'), q=new T.Quaternion(), matrix=new T.Matrix4();
  const point=vec(0,0,0);
  let width, height, last='', chipLog=[], later=[], quiet=false, inset=0, corner=null;
  function project(x,y,z) {
    point.set(x*mm,y*mm,z*mm).project(camera);
    return [(1+point.x)*width/2,(1-point.y)*height/2,point.z];
  }
  function line(a,b,col,w=1) {
    ctx.beginPath(); ctx.moveTo(a[0],a[1]); ctx.lineTo(b[0],b[1]);
    ctx.strokeStyle=col; ctx.lineWidth=w; ctx.stroke();
  }
  const free=(p,m=0)=>p[0]>inset-m && p[0]<width+m && p[1]>-m && p[1]<height+m;
  function chip(x,y,text,fg,out,small=false) {
    ctx.font=small?'600 11px "Inter","Segoe UI",sans-serif':'600 12px "Inter","Segoe UI",sans-serif';
    const w=ctx.measureText(text).width+(small?13:20),h=small?19:24;
    x=clamp(x,inset+w/2+3,width-w/2-3);
    y=clamp(y,h/2+3,height-h/2-3);
    // never on top of another label or of the readout in the corner: up, one step after the other
    const hit=()=>chipLog.find(r=>Math.abs(r[0]-x)<(r[2]+w)/2+2 && Math.abs(r[1]-y)<(r[3]+h)/2+1);
    for(let k=0,r;k<6 && (r=hit());k++) y=r[1]-(r[3]+h)/2-3;
    if(y<h/2) return;
    chipLog.push([x,y,w,h]);
    // painted after all lines, so no line runs through a number
    const font=ctx.font;
    later.push(()=>{
      ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.beginPath(); ctx.roundRect(x-w/2,y-h/2,w,h,4);
      ctx.fillStyle='rgba(16,16,19,.92)'; ctx.fill();
      ctx.strokeStyle=out; ctx.lineWidth=1; ctx.stroke();
      ctx.fillStyle=fg; ctx.fillText(text,x,y);
    });
  }
  function arrow(tip, angle, col) {
    const a=tip[0], b=tip[1], dx=Math.cos(angle)*6, dy=Math.sin(angle)*6;
    ctx.beginPath(); ctx.moveTo(a,b);
    ctx.lineTo(a-dx+.5*dy,b-dy-.5*dx); ctx.lineTo(a-dx-.5*dy,b-dy+.5*dx);
    ctx.closePath(); ctx.fillStyle=col; ctx.fill();
  }
  function drawTriad() {
    q.copy(camera.quaternion).invert();
    const cx=inset+42,cy=height-42;
    const axes=[[vec(1,0,0),'X','#e05252'],[vec(0,1,0),'Y','#4ade80'],[vec(0,0,1),'Z','#60a5fa']];
    for (const [v] of axes) v.applyQuaternion(q);
    ctx.save(); ctx.translate(cx,cy);
    ctx.beginPath();ctx.arc(0,0,30,0,Math.PI*2);ctx.fillStyle='rgba(16,16,19,.55)';ctx.fill();
    ctx.strokeStyle='rgba(255,255,255,.10)';ctx.lineWidth=1;ctx.stroke();
    for(const [v,label,col] of axes.sort((a,b)=>a[0].z-b[0].z)) {
      const tip=[v.x*19,-v.y*19];
      line([0,0],tip,col,1.6);
      if(Math.hypot(...tip)>6) arrow(tip,Math.atan2(tip[1],tip[0]),col);
      ctx.font='600 10px "Inter","Segoe UI",sans-serif';ctx.fillStyle=col;
      ctx.fillText(label,v.x*25,-v.y*25);
    }
    ctx.restore();
  }
  let simpleHud=true,mode='simple',dims=[],dimsVersion=0;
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
    const onScreen=(x,y)=>x>=inset+cw/2 && x<=width-cw/2 && y>=chh/2 && y<=height-chh/2;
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
  return {
    setDims(list){ dims=list||[]; dimsVersion++; last=''; },
    setSimple(on){ simpleHud=Boolean(on); last=''; },
    setMode(m){ mode=m; last=''; },
    /** Close-up of a head: no belt measures across the hardware. */
    setQuiet(on){ quiet=Boolean(on); last=''; },
    /** Width (px) at the left that is covered by the side panel. */
    setInset(px){ inset=px; last=''; },
    /** Readout in the lower left corner, {left, bottom, width, height} in px from the free part of the stage. */
    setCorner(box){ corner=box; last=''; },
    resize(w,h){
      const dpr=clamp(window.devicePixelRatio || 1,1.5,2);
      width=w; height=h;
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
      ctx.setTransform(dpr,0,0,dpr,0,0);
      last='';
    },
    draw(s,W,end,inlet){
      const signature=[W,s.dy_mm,s.ruler_mm,s.fov_x_mm,camera.fov,width,height,inset,simpleHud,mode,quiet,dimsVersion].join('|');
      if(last===signature && matrix.equals(camera.matrixWorld)) return;
      last=signature; matrix.copy(camera.matrixWorld);
      ctx.clearRect(0,0,width,height);
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineCap='round';
      chipLog=corner?[[inset+corner.left+corner.width/2,height-corner.bottom-corner.height/2,corner.width+8,corner.height+8]]:[];later=[];
      const measured=dims.some(x=>x.group==='line');        // the dimension lines already say how wide belt and line are
      // HUD first (belt width, Line, Δy), then the dimension labels around its chips.
      if(mode==='simple' && !quiet) (()=>{
      const side=camera.position.x<0?-1:1, x=side*W/2;
      const origin=project(0,0,0), edge=project(x,0,0);
      const zoom=Math.hypot(origin[0]-edge[0],origin[1]-edge[1]);
      const yellow='#f5c451', ice='#d4d4d8', dark='#111114';
      if (!simpleHud) drawTriad();
      if (origin[2]<1 && origin[2]>-1 && camera.position.z>-.001 && free(origin,30)) {
        const yy=-Math.min(inlet-10,zoom>64 ? Math.max(W*.61,s.ruler_mm*.32) : inlet*.57);
        const a=project(-x,yy,.4),b=project(x,yy,.4);
        if (!measured && free(a) && free(b)) {
          line(a,b,dark,3.2);line(a,b,ice,1.2);
          for(const j of [-x,x]) {
            const m=project(j,yy-(zoom>64 ? .8 : 5),.4),n=project(j,yy+(zoom>64 ? .8 : 5),.4);
            line(m,n,dark,3.0);line(m,n,ice,1.2);
          }
          chip(b[0]-10,b[1]+17,Math.round(W)+' mm',ice,'rgba(255,255,255,.22)',true);
        }
        if (!simpleHud) {
          ctx.font='600 10px "Inter","Segoe UI",sans-serif';
          let prev, previousLabel;
          for(const y of s.viewer.ticks_mm) {
            if (y < -inlet || y > end) continue;
            const p=project(x,y,.4),r=project(x+side*2.35,y,.4);
            if(prev && Math.hypot(prev[0]-p[0],prev[1]-p[1])<3) continue;
            line(p,r,dark,2.2);line(p,r,'#e4e4e7',1.1);
            if(zoom>60 && (!previousLabel || Math.hypot(previousLabel[0]-p[0],previousLabel[1]-p[1])>29)) {
              previousLabel=p;
              const t=project(x+side*4.4,y,.4);
              ctx.strokeStyle=dark;ctx.lineWidth=3;
              const label=String(+y.toFixed(3));
              ctx.strokeText(label,t[0],t[1]);ctx.fillStyle='#e4e4e7';ctx.fillText(label,t[0],t[1]);
            }
            prev=p;
          }
        }
        // Imaging line: the slit footprint along X on the flour, same style as dy.
        {
          const hx=s.fov_x_mm/2, lift=zoom>64 ? 1.2 : 3;
          const la=project(-hx,0,lift), lb=project(hx,0,lift);
          if(!measured && la[2]<1 && lb[2]<1 && Math.hypot(lb[0]-la[0],lb[1]-la[1])>24 && free([(la[0]+lb[0])/2,(la[1]+lb[1])/2])){
            const cyan='#67e8f9';
            for(const xx of [-hx,hx]){const m=project(xx,-(zoom>64?1.2:4),lift),n=project(xx,zoom>64?1.2:4,lift);line(m,n,dark,3);line(m,n,cyan,1.3);}
            line(la,lb,dark,3.4);line(la,lb,cyan,1.4);
            const ang=Math.atan2(lb[1]-la[1],lb[0]-la[0]);
            arrow(la,ang+Math.PI,cyan);arrow(lb,ang,cyan);
            const cx=(la[0]+lb[0])/2, cy=(la[1]+lb[1])/2;
            const ty=cy-(cy<46?-22:22);
            line([cx,cy],[cx,ty],cyan,1);
            chip(cx,ty,'Line  '+s.fov_x_mm.toFixed(1)+' mm',cyan,'rgba(103,232,249,.5)');
          }
        }
        const offset=zoom>64 ? 7 : 22;
        const dy=Math.min(s.dy_mm,end);
        const u=project(x+side*offset,0,.4),v=project(x+side*offset,dy,.4);
        const direction=Math.atan2(v[1]-u[1],v[0]-u[0]), length=Math.hypot(u[0]-v[0],u[1]-v[1]);
        const cos=Math.cos(direction),sin=Math.sin(direction);
        ctx.setLineDash([2,3]); line(edge,u,yellow);line(project(x,dy,0),v,yellow);ctx.setLineDash([]);
        const ext=length<23 ? 15 : 0;
        const start=[u[0]-cos*ext,u[1]-sin*ext], stop=[v[0]+cos*ext,v[1]+sin*ext];
        line(start,stop,dark,3.6);line(start,stop,yellow,1.6);
        arrow(u,direction+(ext?0:Math.PI),yellow);
        arrow(v,direction+(ext?Math.PI:0),yellow);
        const value=s.dy_mm<.1 ? +(s.dy_mm*1000).toPrecision(4)+' µm' : +s.dy_mm.toPrecision(4)+' mm';
        const mx=(u[0]+v[0])/2,my=(u[1]+v[1])/2;
        if(!free([mx,my])) return;
        let ly=my>height-36 ? my-24 : my+24;
        // Clear of the belt-width and Line chips.
        const clash=y=>chipLog.some(r=>Math.abs(r[0]-mx)<(r[2]+96)/2 && Math.abs(r[1]-y)<(r[3]+24)/2);
        for(let k=0;k<4 && clash(ly);k++) ly+=(my>height-36?-1:1)*26;
        line([mx,my],[mx,ly],yellow);
        chip(mx,ly,'Δy  '+value,yellow,'rgba(245,196,81,.55)');
      }
      })();
      drawDims();
      for(const label of later)label();
    },
  };
}

// Finish detail in object space. Mipmaps filter the grain below one pixel,
// so a wide shot does not shimmer when the camera or gantry moves.
function brushedFinish(){
  const grain=new Uint8Array(256*256*4);
  let seed=8731;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let y=0;y<256;y++){
    const line=rand()*21;
    for(let x=0;x<256;x++){
      const n=(y*256+x)*4;
      grain[n]=Math.floor(167+rand()*74);
      grain[n+1]=Math.floor(177+line+55*rand());
      grain[n+2]=240;grain[n+3]=255;
    }
  }
  const tex=new T.DataTexture(grain,256,256);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.generateMipmaps=true;
  tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter;
  tex.anisotropy=4;tex.needsUpdate=true;
  return tex;
}
function applyTextureAnisotropy(root, level) {
  if (!root) return;
  root.traverse(o => {
    if (!o.isMesh) return;
    for (const mat of [o.material].flat()) if (mat) {
      for (const tex of [mat.map, mat.roughnessMap, mat.normalMap, mat.metalnessMap, mat.bumpMap, mat.emissiveMap]) {
        if (!tex) continue;
        tex.anisotropy = level;
        tex.generateMipmaps = true;
        tex.minFilter = T.LinearMipmapLinearFilter;
        tex.needsUpdate = true;
      }
    }
  });
}

function prepare(root, { anisotropy = 8 } = {}) {
  let grain;
  const converted=new Map();
  root.traverse(o=>{
    if(!o.isMesh)return;
    const mat=o.material;
    o.castShadow=!mat.transparent && !mat.transmission;
    o.receiveShadow=o.castShadow;
    for(const tex of [mat.map,mat.roughnessMap,mat.normalMap,mat.metalnessMap]){
      if(!tex)continue;
      tex.anisotropy=anisotropy;tex.generateMipmaps=true;tex.minFilter=T.LinearMipmapLinearFilter;
      tex.needsUpdate=true;
    }
    if(mat.map && /T-Light|T-Link/i.test(mat.name)){
      // Matte print on the horizontal lids needs less direct glare.
      mat.roughness=.74;mat.metalness=.025;mat.envMapIntensity=.46;
      mat.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',
          '#include <map_fragment>\n diffuseColor.rgb=pow(diffuseColor.rgb,vec3(1.38))*.72;');
      };
    }
    if(!mat.map && !mat.normalMap && !mat.roughnessMap && !mat.transmission &&
       /anodized|Lens black|aluminium|Ground steel|Graphite|knurled|jacket|PU \|/i.test(mat.name)){
      const geo=o.geometry;
      const {position:p,normal:n}=geo.attributes;
      const uv=new Float32Array(p.count*2);
      for(let j=0;j<p.count;j++){
        const alongZ=Math.abs(n.getZ(j))>.7;
        uv[2*j]=(Math.abs(n.getX(j))>.65?p.getY(j):p.getX(j))*32;
        uv[2*j+1]=(alongZ?p.getY(j):p.getZ(j))*56;
      }
      geo.setAttribute('uv',new T.BufferAttribute(uv,2));
      if(!mat.roughnessMap){
        mat.roughnessMap=grain??=brushedFinish();
        mat.roughness=Math.min(1,mat.roughness*1.22);
        mat.bumpMap=grain;mat.bumpScale=.000028;
      }
    }
    if(mat.transmission>0) {
      if(!converted.has(mat)) {
        const glass=new T.MeshStandardMaterial({name:mat.name, color:mat.color, metalness:.26,
          roughness:.18, transparent:true, opacity:.48, depthWrite:false});
        converted.set(mat,glass);
      }
      o.material=converted.get(mat);
    }
  });
  for (const old of converted.keys()) old.dispose();
}

/**
 * Merge rigid, static meshes that share a material into one draw call, in the
 * frame of their rigid parent. Morph-target meshes, the LED heads, hangers
 * and ports (swapped, hidden or recoloured at run time) are left untouched.
 * Pixels are identical; only the number of draw calls and state changes drops.
 */
function batchStatic(root, skip=/^(LED_Mount_|Bar_Hanger_|Cooling_Port_|Z_Slide|Gantry_Cable_Ties|Slide$|Arm$|Hanger$|Cam_Cables_|Speed_IO_|TLink_.*Cable)/) {
  if(!root) return 0;
  root.updateMatrixWorld(true);
  const inv=new T.Matrix4().copy(root.matrixWorld).invert();
  const groups=new Map();
  (function walk(o){
    for(const c of o.children){
      if(skip.test(c.name)) continue;
      if(c.isMesh && !c.isInstancedMesh && !c.isSkinnedMesh && !c.morphTargetInfluences &&
         !Array.isArray(c.material) && c.visible && c.renderOrder===0){
        const g=c.geometry, attrs=Object.keys(g.attributes).sort().join(',');
        const key=[c.material.uuid,attrs,c.castShadow,c.receiveShadow,g.index?1:0].join('|');
        if(!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(c);
      }
      walk(c);
    }
  })(root);
  let removed=0;
  const m=new T.Matrix4();
  for(const meshes of groups.values()){
    if(meshes.length<2) continue;
    const geos=meshes.map(o=>{
      const g=o.geometry.clone();
      m.multiplyMatrices(inv,o.matrixWorld);
      g.applyMatrix4(m);
      if(m.determinant()<0 && g.index){       // mirrored part: keep front faces outward
        const ix=g.index.array;
        for(let i=0;i<ix.length;i+=3){const t=ix[i+1];ix[i+1]=ix[i+2];ix[i+2]=t;}
      }
      return g;
    });
    const merged=mergeGeometries(geos,false);
    for(const g of geos) g.dispose();
    if(!merged) continue;
    const mesh=new T.Mesh(merged,meshes[0].material);
    mesh.name=root.name+'_batch';
    mesh.castShadow=meshes[0].castShadow;mesh.receiveShadow=meshes[0].receiveShadow;
    root.add(mesh);
    for(const o of meshes){o.removeFromParent();o.geometry.dispose();removed++;}
    removed--;
  }
  return removed;
}

// Preserve the four routed bar leads. Each pair terminates on one supply.
function fitDrivers(root) {
 const loom=root.getObjectByName('SPI_Power_Cables');
 if(!loom)return;
 const leads=new Set();
 for(const band of ['UV','NIR']) for(const side of ['A','B']){
   const lead=root.getObjectByName('LED_Power_'+band+'_'+side);
   if(lead){loom.attach(lead);leads.add(lead)}
 }
 for(const o of loom.children)if(!leads.has(o))o.visible=false;
 for(let i=0;i<2;i++){
   const a=root.getObjectByName('TLight_'+(i+1)),b=root.getObjectByName('TLight_'+(i+1)+'_Aux');
   if(!a||!b)continue;
   a.visible=false;b.visible=false;
   const band=i?'NIR':'UV', unit=new T.Group();
   unit.name='Driver_'+band;unit.position.lerpVectors(a.position,b.position,.5);root.add(unit);
   const p=(x,y,z)=>new T.Vector3(x*mm,y*mm,z*mm);
   const shell=new T.MeshStandardMaterial({color:0x282f38,roughness:.48,metalness:.44});
   const trim=new T.MeshStandardMaterial({color:0x11151c,roughness:.62});
   function add(geo,mat,x,y,z){
     let ob=new T.Mesh(geo,mat);ob.position.copy(p(x,y,z));unit.add(ob);ob.castShadow=true;ob.receiveShadow=true;return ob;
   }
   function block(w,h,z,m,offset){add(new T.BoxGeometry(w*mm,h*mm,z*mm),m,0,0,offset)}
   block(146,98,36,shell,0);block(142,94,5,trim,-19.5);block(144,96,2,trim,19);
   const cv=document.createElement('canvas');cv.width=896;cv.height=600;
   const ctx=cv.getContext('2d');ctx.fillStyle='#212731';ctx.fillRect(0,0,896,600);
   ctx.fillStyle=i?'#fc7146':'#b29aff';ctx.fillRect(38,42,820,14);
   ctx.font='bold 56px Segoe UI';ctx.fillStyle='#eef1fa';ctx.fillText('KinoCam',55,160);
   ctx.font='bold 112px Segoe UI';ctx.fillText(band,53,315);
   ctx.font='38px Consolas';ctx.fillText('LED DRIVER   /   HEAD 0'+(i+1),54,391);
   ctx.fillStyle='#a1afc5';ctx.fillText('BAR A',90,558);ctx.fillText('BAR B',680,558);
   const tex=new T.CanvasTexture(cv);tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=8;
   add(new T.PlaneGeometry(.142,.094),new T.MeshStandardMaterial({map:tex,roughness:.6}),0,0,20.05);
   for(let sign of [-1,1]){
     let x=sign*47;
     add(new T.CylinderGeometry(.005,.005,.012,16),trim,x,-54,0).rotation.x=Math.PI/2;
     add(new T.CylinderGeometry(.004,.004,.003,16),new T.MeshStandardMaterial({color:i?0xf16a3b:0xaf8bff}),x,-60,0).rotation.x=Math.PI/2;
   }
   add(new T.CylinderGeometry(.006,.006,.014,16),trim,0,54,0).rotation.x=Math.PI/2;
   const mains=new T.CatmullRomCurve3([p(0,59,0),p(0,78,-6),p(15,100,-18),p(50,101,-19)]);
   add(new T.TubeGeometry(mains,24,.0028,10,false),trim,0,0,0);
   add(new T.BoxGeometry(.021,.013,.011),trim,54,101,-16);
   for(let v of [97,105])add(new T.CylinderGeometry(.0018,.0018,.014,10),shell,70,v,-16).rotation.z=Math.PI/2;
 }
}

function indexRig(scene,d) {
  const get=name=>scene.getObjectByName(name);
  const carriage=get('Gantry_Z_Carriage');
  const mounts=LIGHTS.map(k=>get('LED_Mount_'+k));
  const rollers=[get('Roller_In'),get('Roller_Out')];
  const phase=get('Phase2_Group'), materials=new Set();
  phase.traverse(o=>{ if(o.isMesh) {
    o.material.transparent=true;
    o.material.forceSinglePass=true;
    materials.add(o.material);
  }});
  const morphs=[],spans=[],rails=[];
  scene.traverse(o=>{
    for(const [control,i] of Object.entries(o.morphTargetDictionary||{})) {
      if(!['GantryTravel','BeltWidth'].includes(control)) continue;
      let parent=o;
      while(parent.parent && !parent.userData.slider) parent=parent.parent;
      const {from_mm,to_mm}=parent.userData;
      const travel=control==='GantryTravel';
      morphs.push({o,i,travel,from:from_mm??(travel?d.height_mm:d.belt_width_mm),to:to_mm??(travel?400:50)});
    }
    if(o.userData.span) spans.push(o);
    if(o.userData.rail) rails.push([o,o.position.x]);
  });
  let emitters=[], nirEmitters=[];
  let heatsinksOn=true,glbHeatsinkHidden=false;
  function refreshEmitters(){
    emitters=[];nirEmitters=[];
    mounts.forEach((mount,i)=>mount.traverse(o=>{
      if(!o.isMesh)return;
      // Multi-material glTF primitives inherit the parent node's name.
      // Avoid matching the UV suffix on reflector, PCB and cooling materials.
      for(const mat of [o.material].flat()){
        if(!mat.emissive || !/emitter|die|glow/i.test(mat.name+' '+o.name+' '+o.parent?.name))continue;
        if(!i)emitters.push(mat);
        else{mat.color.set('#ff5037');mat.emissive.set('#ff3923');nirEmitters.push(mat);}
      }
    }));
    setHeatsinksVisible(heatsinksOn);
  }
  // The drawn (GLB) heatsink hides when another heatsink form is fitted.
  // Procedural assemblies (Custom_*) manage their own visibility.
  function setHeatsinksVisible(on){
    heatsinksOn=Boolean(on);
    for(const m of mounts) if(m) m.traverse(o=>{
      if(/^Custom_/.test(o.name)) return;
      if(/Heatsink/i.test(o.name)) o.visible=heatsinksOn && !glbHeatsinkHidden;
      // The integrated holder's end plates replace the drawn optics carrier.
      else if(o.isMesh && /Optics_Carrier_Frame/.test([o.material].flat().map(x=>x?.name).join(' '))) o.visible=!glbHeatsinkHidden;
    });
  }
  function setGlbHeatsinkHidden(hidden){glbHeatsinkHidden=Boolean(hidden);setHeatsinksVisible(heatsinksOn);}
  refreshEmitters();
  return {mounts,refreshEmitters,setHeatsinksVisible,setGlbHeatsinkHidden,update(h,w,fade,s,uvScale=1,nirScale=1) {
    carriage.position.z=h*mm;
    for(const mount of mounts) {
      if(mount.userData.mount_mode==='gantry_high')
        mount.rotation.x=Math.atan2(-mount.position.y,h*mm+mount.position.z);
    }
    for(const {o,i,travel,from,to} of morphs)
      o.morphTargetInfluences[i]=clamp(((travel?h:w)-from)/(to-from),0,1);
    for(const o of spans) o.scale.x=w/d.belt_width_mm;
    for(const [o,x] of rails) o.position.x=x+o.userData.rail*(w-d.belt_width_mm)*mm/2;
    for(const o of rollers)o.rotation.x=-s.belt_mm/(d.conveyor.roller_diameter_mm/2+d.conveyor.belt_thickness_mm);
    phase.visible=fade>0;
    for(const m of materials) m.opacity=fade;
    const energy=s.phase===1?2.45:s.exposure_open?1.3+3.1*Math.exp(-4*s.sweep_mm/s.dy_mm):.055;
    for(const mat of nirEmitters) mat.emissiveIntensity=2.2*nirScale;
    for(const mat of emitters) {
      mat.emissive.set(s.active_uv_color);
      mat.emissiveIntensity=energy*uvScale;
    }
  }};
}

/** Rectangle on the plane z covered by the light's orthographic shadow frustum. */
function shadowFootprint(light,z) {
  light.updateMatrixWorld(true);light.target.updateMatrixWorld(true);
  const cam=light.shadow.camera;
  cam.position.copy(light.position);cam.lookAt(light.target.position);
  cam.updateMatrixWorld(true);cam.updateProjectionMatrix();
  const dir=light.target.position.clone().sub(light.position).normalize();
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
  for(let k=0;k<8;k++){
    const p=vec(k&1?1:-1,k&2?1:-1,k&4?1:-1).unproject(cam);
    const t=(z-p.z)/dir.z;
    p.addScaledVector(dir,t);
    x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);
  }
  const geo=new T.PlaneGeometry(x1-x0,y1-y0);
  geo.translate((x0+x1)/2,(y0+y1)/2,0);
  return geo;
}

function presetName(name) {
  const id=Object.keys(CAMERA_PRESETS).find(k=>k===name || CAMERA_PRESETS[k]===name);
  if(!id) throw new RangeError('Unknown camera preset '+name);
  return id;
}

function viewPose(id, d, state, aspect) {
  const S=d.station_spacing_mm, h=state.height_mm, g=d.gantry;
  const top=h+d.objective.pupil_to_mount_mm+d.kinocam.height_mm+68;
  const floor=d.conveyor.floor_z_mm, E=d.conveyor.end_allowance_mm;
  let dir, aim, box, fov=22;
  if(id==='power'||id==='camera'){
    const driver=id==='power',t=d.t_light;
    const sync=state.phase===2;
    const row=-E-t.clearance_from_inlet_mm-Math.max(t.width_y_mm,d.t_link.width_y_mm)/2;
    aim=driver?xyz(t.center_x_mm+(sync?1:1.5)*t.pitch_x_mm,row+8,floor+18):xyz(0,S/2,h+94);
    dir=driver?vec(.2,-1,2.4):vec(1,-.25,-.06);
    fov=29;
    const size=driver?Math.max(300,(sync?570:475)/aspect):Math.max(244,(S+90)/aspect);
    return {aim,position:aim.clone().addScaledVector(dir.normalize(),size*mm/(2*Math.tan(fov*Math.PI/360))),fov};
  }
  if(id==='screen' && state.monitor) {
    // Square on to the live screen, its width filling ~80 % of the view.
    const p=d.pc_indus, m=state.monitor;
    m.updateMatrixWorld(true);
    aim=new T.Vector3().setFromMatrixPosition(m.matrixWorld);
    const normal=new T.Vector3(1,0,0).transformDirection(m.matrixWorld).setZ(0).normalize();
    fov=26;
    const half=Math.max(p.monitor_height_mm*.62,p.monitor_width_mm*.62/aspect)*mm;
    const dist=half/Math.tan(fov*Math.PI/360);
    return {aim,position:aim.clone().addScaledVector(normal,dist).add(vec(0,0,dist*.04)),fov};
  }
  if(id==='belt') {
    // Scale smoothly with ruler_mm so changing speed in 1–6 cm/s visibly adjusts
    // the close-up framing around Δy while keeping both belt edges and the slit in view.
    fov=34;
    const r=Math.max(1,state.ruler_mm||5);
    const zoom=clamp(Math.log10(r),0,1.4)/1.4;
    const baseSpan=Math.max(state.fov_x_mm,state.belt_width_mm);
    const span=baseSpan+10+26*zoom;
    const along=Math.min(2*E,Math.max(46+48*zoom,r*1.35));
    const dist=Math.max(span,along/aspect)/(2*Math.tan(fov*Math.PI/360));
    aim=xyz(2,Math.min(18,2+r*.28),0);
    dir=vec(.58,-.16,1).normalize();
    return {aim,position:aim.clone().addScaledVector(dir,dist*mm*1.06),fov};
  }
  if(id==='led'||id==='labEnd') {
    const yy=state.labBand==='nir'?S:0, k=state.ledScale||1;
    if(state.opticalDetail) {
      // The reference height is the LED face, not the top of the heatsink.
      // Look almost down the cylinders so both refracting surfaces are visible.
      const end=id==='labEnd', z=state.ledHeight||20.65, y=state.ledOffset||14.63;
      fov=end?8:17;
      aim=xyz(0,yy+Math.min(4.5,y*.46),z*.54+1);
      const span=Math.max(end?29:34,z*(end?1.54:1.75)+9,(2*y+27)/aspect+6);
      const dist=span/(2*Math.tan(fov*Math.PI/360));
      dir=end?vec(1,0,.033):vec(1,-.093,.115);
      return {aim,position:aim.clone().addScaledVector(dir.normalize(),dist*mm),fov};
    }
    fov=30;
    if(state.thermalDetail){
      // Look towards both strain reliefs from the wired end of the head.
      aim=xyz(-11,yy,30+12*(k-1));
      const dist=k*Math.max(108,150/aspect)/(2*Math.tan(fov*Math.PI/360));
      return {aim,position:aim.clone().addScaledVector(vec(-1,yy?-.36:.36,.74).normalize(),dist*mm),fov};
    }
    // the whole head that is mounted at this station
    const [tall,wide,mid,...look]=state.headSpan||[118,160,36,1,-.46,.48];
    aim=xyz(0,yy,mid);
    const dist=Math.max(tall,wide/aspect)/(2*Math.tan(fov*Math.PI/360));
    return {aim,position:aim.clone().addScaledVector(vec(...look).normalize(),dist*mm),fov};
  }
  if(id==='front') {
    dir=vec(1,-.075,.14);
    box=[[-g.backset_mm-30,-g.post_outset_mm-20,floor],[54,S+g.post_outset_mm+20,top]];
  } else {
    // A 0.23 degree offset keeps Blender's single-precision Z-up tracking
    // out of the pole singularity while preserving the plan orientation.
    dir=id==='top'?vec(.004,0,1):vec(1,-.485,.575);
    const t=d.t_light, p=d.pc_indus;
    const minY=-E-t.clearance_from_inlet_mm-Math.max(t.width_y_mm,d.t_link.width_y_mm)-94;
    const maxY=S+E+p.clearance_from_outlet_mm+(p.width_y_mm+p.monitor_width_mm)/2;
    box=[[-g.backset_mm-70,minY,floor],[83,maxY,top]];
  }
  dir.normalize();
  const right=vec(0,0,0).crossVectors(vec(0,0,1),dir).normalize();
  const up=vec(0,0,0).crossVectors(dir,right);
  aim=xyz(...box[0]).lerp(xyz(...box[1]),.5);
  const tangent=Math.tan(fov*Math.PI/360);
  let distance=0;
  // Fit each occupied envelope separately; the tall camera assembly is central.
  const areas=id==='front'?[box]:[
    [[-160,-g.post_outset_mm-25,floor],[56,S+g.post_outset_mm+24,top]],
    [[-347,box[0][1],floor],[202,-E,20]],
    [[-160,S+E,floor],[65,box[1][1],floor+8+d.pc_indus.height_mm+d.pc_indus.stand_height_mm+d.pc_indus.monitor_height_mm]],
  ];
  const pts=[];
  for(const area of areas) for(let j=0;j<8;j++)
    pts.push(xyz(area[j&1][0],area[(j>>1)&1][1],area[(j>>2)&1][2]));
  for(let n=0;n<4;n++) {
    distance=0;
    const local=pts.map(pt=>pt.clone().sub(aim));
    for(const r of local) distance=Math.max(distance,r.dot(dir)+
      Math.max(Math.abs(r.dot(up)),Math.abs(r.dot(right))/aspect)/(.89*tangent));
    for(const axis of [right,up]) {
      const coords=local.map(r=>r.dot(axis)/(distance-r.dot(dir)));
      aim.addScaledVector(axis,distance*(Math.min(...coords)+Math.max(...coords))/2);
    }
  }
  return {aim,position:aim.clone().addScaledVector(dir,distance),fov};
}


/**
 * Pose that fits a set of world points (metres) seen from dir: the points are
 * centred in the frame, horizontally and vertically, and the tightest axis
 * fills `fill` of the view. Same projection fit as the overview presets.
 */
function fitPose(points, dir, aspect, fov=26, fill=.84) {
  const d=vec(...dir).normalize();
  const right=vec(0,0,0).crossVectors(vec(0,0,1),d).normalize();
  const up=vec(0,0,0).crossVectors(d,right);
  const aim=new T.Vector3();
  for(const p of points) aim.add(p);
  aim.divideScalar(points.length);
  const tangent=Math.tan(fov*Math.PI/360);
  let distance=0;
  for(let n=0;n<5;n++){
    const local=points.map(p=>p.clone().sub(aim));
    distance=0;
    for(const r of local) distance=Math.max(distance,r.dot(d)+Math.max(Math.abs(r.dot(up)),Math.abs(r.dot(right))/aspect)/(fill*tangent));
    for(const axis of [right,up]){
      const coords=local.map(r=>r.dot(axis)/(distance-r.dot(d)));
      aim.addScaledVector(axis,distance*(Math.min(...coords)+Math.max(...coords))/2);
    }
  }
  return {aim,position:aim.clone().addScaledVector(d,distance),fov};
}
const boxCorners=(min,max)=>Array.from({length:8},(_,k)=>xyz(k&1?max[0]:min[0],k&2?max[1]:min[1],k&4?max[2]:min[2]));

/**
 * Refocus and shift a camera pose so its subject centers cleanly inside the
 * unobstructed viewport rectangle (normalized insets left/right/top/bottom).
 */
function offsetPoseForSafeRect(pose, aspect, rect) {
  if (!rect) return pose;
  const l = clamp(rect.left || 0, 0, .65), r = clamp(rect.right || 0, 0, .65);
  const t = clamp(rect.top || 0, 0, .60), b = clamp(rect.bottom || 0, 0, .60);
  const fw = Math.max(.24, 1 - l - r), fh = Math.max(.32, 1 - t - b);
  if (fw > .98 && fh > .98 && Math.abs(l - r) < .015 && Math.abs(t - b) < .015) return pose;
  const aim = pose.aim.clone(), position = pose.position.clone();
  const forward = aim.clone().sub(position);
  const baseDist = forward.length();
  if (!(baseDist > 1e-6)) return pose;
  forward.divideScalar(baseDist);
  const dist = baseDist / fh;
  position.copy(aim).addScaledVector(forward, -dist);
  const cxNdc = l - r, cyNdc = b - t;
  const halfH = dist * Math.tan(pose.fov * Math.PI / 360);
  const halfW = halfH * aspect;
  const right = new T.Vector3().crossVectors(forward, vec(0, 0, 1));
  if (right.lengthSq() < 1e-6) right.set(0, 1, 0);
  right.normalize();
  const up = new T.Vector3().crossVectors(right, forward).normalize();
  const shift = right.multiplyScalar(-cxNdc * halfW).addScaledVector(up, -cyNdc * halfH);
  aim.add(shift);
  position.add(shift);
  return { aim, position, fov: pose.fov };
}

let current = null;

/** Last mounted viewport, or use instance.getCameraState() for multiple views. */
export function getCameraState() {
  if(!current) throw new Error('Await createScene3D() before getting a camera state');
  return current.getCameraState();
}

export async function createScene3D(element,options={}) {
  const host=typeof element==='string'?document.querySelector(element):element;
  if(!host) throw new TypeError('Expected a viewport container or canvas');
  const supplied=host instanceof HTMLCanvasElement;
  const container=supplied?host.parentElement:host;
  const canvas=supplied?host:document.createElement('canvas');
  const overlay=document.createElement('canvas');
  const d=await dimensions(options);
  const sim=options.simulation || new ConveyorSimulation(options.params);
  const base=new URL(options.modelBase || modelRoot,document.baseURI);
  if(!base.pathname.endsWith('/')) base.pathname+='/';
  const hdBase=new URL(modelHdRoot,document.baseURI);
  if(!hdBase.pathname.endsWith('/')) hdBase.pathname+='/';
  const loader=new GLTFLoader();
  const fallbackModules=[];
  const gl=canvas.getContext('webgl2',{alpha:false, antialias:true, powerPreference:'high-performance'});
  if(!gl) throw new Error('The KinoCam viewport requires WebGL2');
  const renderer=new T.WebGLRenderer({canvas,context:gl,antialias:true});
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 8);
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.04;
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.needsUpdate=true;
  const scene=new T.Scene();
  scene.background=new T.Color(.006,.009,.016);
  let env=createStudioEnvironment(renderer,false);
  scene.environment=env.texture;
  scene.environmentIntensity=.96;
  const key=new T.DirectionalLight(0xfff0dc,2.45);
  const rim=new T.DirectionalLight(0xbcdcff,2.10);
  const fill=new T.DirectionalLight(0xdcebff,0.68);
  const hemi=new T.HemisphereLight(0xe4eeff,0x708096,.40);
  key.position.set(.66,-.48,1.42);
  key.target.position.set(-.04,.08,.08);
  key.castShadow=true;
  Object.assign(key.shadow.camera,{left:-.69,right:.69,top:.64,bottom:-.64,near:.25,far:2.55});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(2048,2048);
  key.shadow.bias=-.00018;key.shadow.normalBias=.00046;key.shadow.radius=2.8;
  rim.position.set(-1.12,.58,.96);
  fill.position.set(1.35,-.15,.65);
  scene.add(key,key.target,rim,fill,hemi);

  // The files of the machine, one after the other: 0 to 1 for a progress bar.
  let filesDone=0;
  const step=()=>options.onProgress?.(Math.min(1,++filesDone/(modules.length+2)));
  async function loadModuleSet(baseUrl, { highRes = false, allowFallback = true } = {}) {
    const aniso = highRes ? maxAniso : Math.min(8, maxAniso);
    const loaded = await Promise.all(modules.map(async ([name,...required],i)=>{
      const file=d.assets?.modules?.[i] || name;
      let root;
      try {
        root=(await loader.loadAsync(new URL(file,baseUrl).href)).scene;
        for(const node of required) if(!root.getObjectByName(node))
          throw new Error('Missing required GLB node '+node);
        prepare(root,{anisotropy:aniso});
      } catch(error) {
        if(root) release(root);
        if(!allowFallback) throw error;
        root=proxy(i,d);
        fallbackModules.push(file);
        if(options.onFallback) options.onFallback(file,error);
        else console.warn('KinoCam: using procedural geometry for '+file,error);
      }
      root.name=file;
      step();
      return root;
    }));
    fitDrivers(loaded[2]);
    let batched=0;
    for(const root of loaded){
      for(const name of ['Gantry_Base','Gantry_Z_Carriage','External_PC_Group','TLight_1','TLight_1_Aux','TLight_2','TLight_2_Aux','Phase2_Group']) {
        const sub = root.name === name ? root : root.getObjectByName(name);
        if(sub) batched += batchStatic(sub);
      }
    }
    return { assets: loaded, batched };
  }

  let highRes = false;
  const tierCache = { standard: null, hd: null };
  // Load both light heads in parallel with the rig, so they are mounted before frame 0
  // and the old bars of the GLB never flash.
  const [stdSet] = await Promise.all([
    loadModuleSet(base, { highRes: false, allowFallback: true }),
    getBar().catch(() => null).finally(step),
    getUvHead().catch(() => null).finally(step),
  ]);
  tierCache.standard = stdSet.assets;
  let activeAssets = stdSet.assets;
  scene.add(...activeAssets);
  scene.userData.batchedDrawCalls = stdSet.batched;

  let rig = indexRig(scene, d);
  const spacing=scene.getObjectByName('Station2_NIR').position.y/mm;
  const inlet=-scene.getObjectByName('Roller_In').position.y/mm;
  const end=scene.getObjectByName('Roller_Out').position.y/mm;
  const dims={...d,station_spacing_mm:spacing};
  const floor=studioFloor(dims,spacing);
  const shadowFloor=new T.Mesh(shadowFootprint(key,floor.position.z),new T.ShadowMaterial({opacity:.18,depthWrite:false}));
  shadowFloor.position.z=floor.position.z+.000028;
  shadowFloor.receiveShadow=true;
  const belt=createBeltDetail((end-inlet)/2,end+inlet-8,d.conveyor.flour_thickness_mm);
  scene.getObjectByName('Flour_Bed').visible=false;
  scene.add(floor,shadowFloor,belt.mesh);
  const paths=LIGHTS.map((k,i)=>{
    const m=rig.mounts[i];
    const isClose=(m.userData.mount_mode || d.led_bar?.mount_mode || 'belt_close')==='belt_close';
    const optical=createOpticalPath(k,spacing*i,end-4,{
      ...d.led_bar,
      mount_mode: isClose ? 'belt_close' : 'gantry_high',
      offset_y_mm: isClose ? (d.led_bar?.offset_y_mm ?? -14.63) : m.position.y/mm,
      drop_from_pupil_mm: isClose ? (d.led_bar?.drop_from_pupil_mm ?? 179.47) : -m.position.z/mm,
    },belt.bed);
    scene.add(optical.root);
    return optical;
  });
  // The lab draws its heatmap and rays on the very same moving flour bed.
  const ledOverlay=createLedOpticsOverlay(0,{bed:belt.bed});
  scene.add(ledOverlay.root);
  // Peak-to-valley flour height (mm). Old configs stored an RMS sigma instead.
  const c0=d.conveyor;
  let pv=c0.flour_pv_mm ?? (c0.flour_sigma_mm!=null ? c0.flour_sigma_mm/0.9117634013*4.2959620498 : 5);
  let pvNow=pv;
  let labBand='uv',cutaway=false,ledHeight=20.65,ledOffset=14.63;
  let lightingMode='simple',labHeatsinks=true;
  const bufferSize=new T.Vector2();
  let hangers=[], supports=[], harness=[];
  function collectRigRefs() {
    hangers = LIGHTS.map(k => scene.getObjectByName('Bar_Hanger_' + k));
    // The exported support arm and end block share a front face. Give
    // the painted end block priority at grazing angles and in close-ups.
    for(const hanger of hangers) hanger?.traverse(o=>{
      if(!o.isMesh || !o.material || Array.isArray(o.material) || o.userData.hangerOffset) return;
      if(/steel|stainless/i.test(o.material.name)){
        o.material=o.material.clone();
        Object.assign(o.material,{polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:3});
        o.userData.hangerOffset=true;
      }
    });
    supports = []; harness = [];
    scene.traverse(o => {
      if (/^(Gantry_Cable_Ties|Slide|Arm|Hanger)$/.test(o.name)) supports.push(o);
      if (/^(SPI_Power_Cables|Cam_Cables_T1_T2|Speed_IO_Cable|TLink_24V_Cable|TLink_Trig_Cables)$/.test(o.name)) harness.push(o);
    });
    const fb = scene.getObjectByName('Flour_Bed');
    if (fb) fb.visible = false;
  }
  collectRigRefs();
  const previousPosition=container.style.position;
  if(getComputedStyle(container).position==='static') container.style.position='relative';
  const oldStyle=canvas.getAttribute('style');
  const oldSize=['width','height'].map(k=>canvas.getAttribute(k));
  if(supplied && canvas.clientWidth===canvas.width && canvas.clientHeight===canvas.height &&
      !canvas.style.width && !canvas.style.height) {
    // Prevent intrinsic buffer size changes feeding back into a bare canvas.
    canvas.style.width='100%';
    canvas.style.height='100%';
  }
  if(!supplied) {
    Object.assign(canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',display:'block'});
    canvas.setAttribute('aria-label','KinoCam inline VIS and NIR inspection system');
    container.append(canvas);
  }
  Object.assign(overlay.style,{position:'absolute',pointerEvents:'none',display:'block'});
  overlay.setAttribute('aria-hidden','true');
  canvas.after(overlay);
  const camera=new T.PerspectiveCamera(22,1,.005,35);
  camera.up.set(0,0,1);
  camera.position.set(1.5,-.7,.8);
  const controls=new OrbitControls(camera,canvas);
  controls.enableDamping=true;
  controls.dampingFactor=.115;
  controls.minDistance=.022;
  controls.maxDistance=20;
  controls.minPolarAngle=.0035;
  controls.maxPolarAngle=Math.PI*.522;
  controls.zoomSpeed=.96;
  controls.screenSpacePanning=true;
  const hud=annotations(overlay,camera);

  let dirty=true,width=1,height=1,raf=0,previous=0,disposed=false,suspended=false;
  let frameWipe=null,headWipe=null;
  const customHS=[null,null];   // procedural holder / fan assemblies per LED bar
  let hsSpec=null,cooler=null,beltTexture=null,filterGroup=null,ghostOn=false;
  let uvScale=1, nirScale=1, uvFit=null, uvKit=null;
  const holderGhosts=new Map(), holderHidden=new Set(), ghosted=new Map();
  let state=sim.snapshot(),h=state.height_mm,wide=state.belt_width_mm,blend=state.phase-1;
  let preset=null,frameTime=0,sampleCount=0;
  const flight=createFlight(camera,controls),wheel=smoothWheel(canvas,camera,controls,()=>manual());
  let safeRect={left:0,right:0,top:0,bottom:0};
  // Width (px) at the left that the side panel covers, now and when it has stopped moving.
  let inset=0,insetGoal=0;
  const freeWidth=()=>Math.max(60,width-insetGoal);
  let cap=1,dpr=0,minimum=1,stable=0,ceiling=Infinity,ceilingUntil=0,resting=false;
  // Budget the raster surface independently of the high-DPI measuring layer: as sharp as the graphics chip can draw smoothly.
  const adaptive=options.adaptiveResolution!==false;
  function safeFitAspect() {
    const fw=Math.max(.24,1-(safeRect.left||0)-(safeRect.right||0));
    const fh=Math.max(.32,1-(safeRect.top||0)-(safeRect.bottom||0));
    return freeWidth()/height*fw/fh;
  }
  /** The middle of the picture sits in the middle of the part that the side panel leaves free. Nothing is drawn under the panel. */
  function applyInset() {
    if(inset>.5) camera.setViewOffset(width,height,-inset/2,0,width,height);
    else {camera.clearViewOffset();camera.aspect=width/height;}
    camera.updateProjectionMatrix();
    renderer.setScissor(Math.floor(inset),0,width,height);
    renderer.setScissorTest(inset>.5);
    hud.setInset(inset);
    dirty=true;
  }
  function setInset(now,end=now) {
    const moved=Math.abs(end-insetGoal)>.5;
    if(!moved && Math.abs(now-inset)<.05) return;
    inset=now;insetGoal=end;
    applyInset();
    if(moved && preset) reframe();
  }
  function setPose(pose) {
    controls.target.copy(pose.aim);
    camera.position.copy(pose.position);
    camera.fov=pose.fov;
    camera.updateProjectionMatrix();
  }
  function reframe(immediate=false) {
    if(!preset) return;
    const band=lightingMode!=='simple'?labBand:'uv';
    const ledScale=Math.min(1.9,Math.max(1,(customHS[band==='nir'?1:0]?.span||0)/72));
    const raw=viewPose(preset,dims,{...sim.metrics,labBand:band,thermalDetail:lightingMode==='thermal',opticalDetail:lightingMode==='raytraced',ledScale,headSpan:headSpan(band==='nir'?1:0),ledHeight,ledOffset,monitor:scene.getObjectByName('PC_Monitor_Hypercube')},safeFitAspect());
    const pose=offsetPoseForSafeRect(raw,freeWidth()/height,safeRect);
    wheel.stop();
    if(immediate) { flight.cancel(); setPose(pose); }
    else flight.to(pose);
    dirty=true;
  }
  function setPreset(name,immediate=false) {
    if(preset===name && name==='belt' && cutaway && !immediate && lightingMode==='simple'){
      reframe();
      return;
    }
    preset=presetName(name);
    closeUp=preset==='led';hud.setQuiet(closeUp);
    cutaway=preset==='belt' && lightingMode==='simple';
    applyLightingMode();
    options.onPreset?.(preset);
    // Flush damping so a previous drag cannot displace the new pose.
    controls.enableDamping=false;
    controls.update();
    controls.enableDamping=true;
    reframe(immediate);
    if(immediate) render(0);
  }
  // A pointer-down cancels the camera tween, not the inspection. Restore the
  // near head only after leaving the line, or on an explicit view change.
  function manual(){
    preset=null;flight.cancel();
    if(turning)setTurntable(false);
    options.onPreset?.('manual');
  }
  /** Turns slowly around what is in the middle, for presentations. Any drag stops it. */
  let turning=false,closeUp=false;
  function setTurntable(on){
    turning=Boolean(on);
    controls.autoRotate=turning;controls.autoRotateSpeed=1.15;
    dirty=true;options.onTurntable?.(turning);
  }
  /** First sight of the machine: the camera comes in from a little further away. */
  function arrive(){
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const pose={aim:controls.target.clone(),position:camera.position.clone(),fov:camera.fov};
    camera.position.sub(pose.aim).multiplyScalar(1.24).applyAxisAngle(vec(0,0,1),-.34).add(pose.aim);
    flight.to(pose,2.6);
  }
  const drag=()=>{wheel.stop();manual();};
  controls.addEventListener('start',drag);
  function resetView(){setPreset('isometric');}
  canvas.addEventListener('dblclick',resetView);

  let composer=null, renderPass=null, gtaoPass=null, outputPass=null, smaaPass=null;
  function syncComposerSize() {
    if (!composer) return;
    composer.setPixelRatio(dpr);
    composer.setSize(width, height);
  }
  function ensureComposer() {
    if (composer) return composer;
    const rt = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
    composer = new EffectComposer(renderer, rt);
    renderPass = new RenderPass(scene, camera);
    gtaoPass = new GTAOPass(scene, camera, 1, 1);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    gtaoPass.blendIntensity = 0.56;
    gtaoPass.updateGtaoMaterial({
      radius: 0.022,
      distanceExponent: 1.6,
      thickness: 0.032,
      scale: 1.0,
      samples: 16,
      distanceFallOff: 0.85,
    });
    gtaoPass.updatePdMaterial({
      lumaPhi: 8,
      depthPhi: 2,
      normalPhi: 3,
      radius: 4,
      radiusExponent: 1,
      rings: 2,
      samples: 16,
    });
    // Keep non-solid optical overlays (fans, volumetric ray-density quad, heatmap, filter plate)
    // out of GTAOPass's normal/depth prepass so AO only hugs solid hardware and the flour bed.
    const origGtaoRender = gtaoPass.render.bind(gtaoPass);
    gtaoPass.render = (r, writeBuf, readBuf, delta, mask) => {
      const hidden = [];
      for (const obj of [...paths.map(p => p.root), ledOverlay.root, filterGroup, shadowFloor]) {
        if (obj && obj.visible) { obj.visible = false; hidden.push(obj); }
      }
      try {
        origGtaoRender(r, writeBuf, readBuf, delta, mask);
      } finally {
        for (const obj of hidden) obj.visible = true;
      }
    };
    outputPass = new OutputPass();
    smaaPass = new SMAAPass();
    composer.addPass(renderPass);
    composer.addPass(gtaoPass);
    composer.addPass(outputPass);
    composer.addPass(smaaPass);
    syncComposerSize();
    return composer;
  }

  let sizeKey='';
  function resize() {
    const rect=canvas.getBoundingClientRect();
    const parent=container.getBoundingClientRect();
    suspended=rect.width<1 || rect.height<1;
    if(suspended) return;                                  // the tab is hidden: keep picture and buffers
    const key=[rect.width,rect.height,rect.left-parent.left,rect.top-parent.top,window.devicePixelRatio,highRes,lightingMode].join();
    if(key===sizeKey) {dirty=true;return;}                 // same size: nothing to rebuild, a flight goes on
    sizeKey=key;
    width=Math.max(1,Math.round(rect.width)); height=Math.max(1,Math.round(rect.height));
    Object.assign(overlay.style,{
      width:width+'px',height:height+'px',
      left:(rect.left-parent.left-container.clientLeft+container.scrollLeft)+'px',
      top:(rect.top-parent.top-container.clientTop+container.scrollTop)+'px',
    });
    const baseDpr = highRes
      ? clamp(Math.max(1.5, window.devicePixelRatio || 1), 1.5, 2.0)
      : Math.min(Math.max(lightingMode==='raytraced'?1:1.45,window.devicePixelRatio||1),options.maxPixelRatio||2);
    const pixels=freeWidth()*height;
    cap=(adaptive && !highRes)
      ? Math.min(baseDpr,Math.max(1,Math.sqrt((lightingMode==='raytraced'?1050000:2950000)/pixels)))
      : baseDpr;
    minimum=Math.min(cap, highRes ? 1.5 : .9);
    dpr=highRes ? cap : clamp(dpr||cap,minimum,cap);
    stable=sampleCount=frameTime=0;
    resting=false;
    renderer.setPixelRatio(dpr);
    renderer.setSize(width,height,false);
    camera.aspect=width/height;
    hud.resize(width,height);
    applyInset();
    syncComposerSize();
    reframe(true);
  }
  let ready=false;
  const observer=new ResizeObserver(()=>{
    if(disposed) return;
    resize();
    if(ready && !suspended) render(0);
  });
  observer.observe(canvas);
  inset=insetGoal=options.inset||0;
  resize();

  function adapt(dt) {
    if (!adaptive || highRes || dt<=0 || dt>.15) return;
    frameTime+=Math.min(.08,dt);
    if(++sampleCount<30) return;
    const avg=frameTime/sampleCount,now=performance.now();
    stable=avg<.0172 ? stable+1 : 0;
    let next=dpr;
    if(avg>.0195) {                                        // too slow: down in one step, and not back up for a while
      next=dpr*clamp(Math.sqrt(.0172/avg),.72,.95);
      ceiling=dpr*.96;ceilingUntil=now+45000;
    } else if(stable>=8) {
      if(now>ceilingUntil) ceiling=Infinity;
      next=Math.min(dpr*1.06,ceiling);
    }
    setRatio(next);
    sampleCount=frameTime=0;
  }
  function setRatio(next) {
    next=clamp(next,minimum,cap);
    if(Math.abs(next-dpr)<=.02) return;
    usePixels(dpr=next);
    stable=0;
  }
  /** Pixels per screen point. The renderer keeps the clip area in real pixels, so it has to be set again. */
  function usePixels(ratio) {
    renderer.setPixelRatio(ratio);
    renderer.setScissor(Math.floor(inset),0,width,height);
    dirty=true;                                            // a new drawing buffer starts blank, also while paused
  }
  /** A few timed pictures behind the loading screen, so that a slow graphics chip starts at the right sharpness at once. */
  function calibrate() {
    if(!adaptive || highRes || suspended || document.hidden) return;
    const gl=renderer.getContext(),px=new Uint8Array(4);
    const look=()=>{render(0);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);};
    look();look();
    const start=performance.now();
    look();look();look();
    setRatio(dpr*Math.sqrt(15/((performance.now()-start)/3)));
  }
  function render(dt) {
    if(disposed) return;
    if(cooler?.root.visible) cooler.tick(Math.min(.1,dt));
    const prevH=h,prevBlend=blend,prevW=wide;
    const s=dt>0?sim.step(dt,true):sim.snapshot();
    const f=1-Math.exp(-7*dt);
    if(closeUp&&!preset&&camera.position.distanceTo(controls.target)>.8){closeUp=false;hud.setQuiet(false)}
    h=lerp(h,s.height_mm,f);
    if(Math.abs(h-s.height_mm)<.025) h=s.height_mm;
    wide=lerp(wide,s.belt_width_mm,f);
    if(Math.abs(wide-s.belt_width_mm)<.02) wide=s.belt_width_mm;
    const w=wide;
    blend=clamp(blend+dt*(s.phase===2?3.5:-3.5),0,1);
    const fade=blend*blend*(3-2*blend);
    const projection=h===s.height_mm?s:projectSlit(h,s.belt_width_mm);
    if (projection!==s) Object.assign(s,projection,{
      dx_mm:projection.fov_x_mm/s.spatial_px,dy_eff_mm:s.dy_mm+projection.dy_slit_mm,
      unsampled_mm:Math.max(0,s.gap_mm-projection.dy_slit_mm)
    });
    state=s;
    rig.update(h,w,fade,s,uvScale,nirScale);
    barPairs.forEach((pair,i)=>{
      if(!pair)return;
      if(pair.parent!==rig.mounts[i])rig.mounts[i].add(pair);
      pair.position.z=-rig.mounts[i].position.z; // Remove the original bar's mounting shim.
      installed[i].visible=false;
      if(ports[i])ports[i].visible=false;
      if(!i)pair.traverse(o=>{if(o.material?.name==='die'||o.material?.name==='led_chip'){o.material.emissive.set(s.active_uv_color);o.material.emissiveIntensity=s.phase===1?1.5:s.exposure_open?2.45:.06}});
    });
    const wiping=[frameWipe,headWipe].map(x=>x?.step(dt)).some(Boolean);
    if(headWipe)paths[0].setVeil(headWipe.amount);
    if(prevH!==h||prevBlend!==blend||prevW!==w||wiping)renderer.shadowMap.needsUpdate=true;
    if((prevBlend>0.01)!==(blend>0.01)) syncFloorShadow();
    pvNow=Math.abs(pvNow-pv)<.01?pv:lerp(pvNow,pv,dt>0?f:1);        // the flour levels out or rises softly
    belt.update(w,s.belt_mm,pvNow);
    for(const path of paths)if(path.root.visible)path.update(s,projection,w);
    for(const a of customHS)if(a?.animated && a.root.visible)a.tick(Math.min(.1,dt));
    if(ledOverlay.root.visible){
      renderer.getDrawingBufferSize(bufferSize);
      ledOverlay.setViewport(bufferSize.x,bufferSize.y);
      ledOverlay.setColor(s.active_uv_color);
    }
    flight.step(dt);
    wheel.step(dt);
    controls.update(turning&&!flight.goal?dt:0);
    camera.near=clamp(camera.position.distanceTo(controls.target)*.035,.00025,.1);
    camera.updateProjectionMatrix();
    if(cutaway && !preset && (controls.target.distanceTo(camera.position)>.45 ||
        !boxInView([-state.belt_width_mm/2,-3,0],[state.belt_width_mm/2,3,2],.145))){
      cutaway=false;
      applyLightingMode();
    }
    if(ledOverlay.root.visible)ledOverlay.prepareDensity(renderer,camera,installed[labBand==='nir'?1:0]);
    if(highRes && composer && lightingMode!=='thermal') {
      gtaoPass.enabled = true;
      gtaoPass.blendIntensity = lightingMode === 'raytraced' ? 0.36 : 0.56;
      composer.render();
    } else {
      renderer.render(scene,camera);
    }
    hud.draw(state,w,end,inlet);
    sceneFrames++;
    options.onFrame?.(state);
  }
  let lastRendered=false, sceneFrames=0;
  // A chip that cannot draw the full sharpness 60 times a second draws lighter pictures while something moves. As soon as the
  // view rests, only belt and monitor go on: then every second picture is enough, at twice the pixels.
  let lastMove=0,restGain=1.42,restTime=0,restCount=0;
  const moves=()=>{lastMove=performance.now();};
  controls.addEventListener('change',moves);
  function setResting(on) {
    if(resting===on) return;
    resting=on;restTime=restCount=0;
    usePixels(on?Math.min(cap,dpr*restGain):dpr);
  }
  function loop(now) {
    raf=requestAnimationFrame(loop);
    if(suspended || document.hidden) {previous=0;return;}
    const dt=previous?Math.max(0,(now-previous)/1000):0;
    if(flight.goal || wheel.busy || turning || frameWipe?.moving || headWipe?.moving || h!==sim.metrics.height_mm || pvNow!==pv ||
       wide!==sim.metrics.belt_width_mm || blend!==sim.metrics.phase-1 || Math.abs(inset-insetGoal)>.5) moves();
    const calm=now-lastMove>320;
    if(!calm) setResting(false);
    else if(adaptive && !highRes && dpr<cap*.96) {
      setResting(true);
      if(previous && dt<.0295) return;                     // time goes on, the next picture makes the bigger step
      restTime+=Math.min(.2,dt);
      if(++restCount>=24) {
        if(restTime/restCount>.044 && restGain>1.05) {restGain=Math.max(1,restGain*.86);usePixels(Math.min(cap,dpr*restGain));}
        restTime=restCount=0;
      }
    }
    previous=now;
    if(sim.animated || !calm || dirty || controls.update(0) || customHS.some(a=>a?.animated && a.root.visible) || cooler?.root.visible) {
      // Frame times only mean something on frames that render (not while paused).
      if(!resting) adapt(lastRendered?dt:0);
      dirty=false;
      render(dt);
      lastRendered=true;
      if(dirty && !resting){dirty=false;render(0);}         // the buffer was resized by adapt()
    } else lastRendered=false;
  }
  const invalidate=()=>{dirty=true;};
  controls.addEventListener('change',invalidate);
  function start(){if(!raf && !disposed) {previous=0;dirty=true;raf=requestAnimationFrame(loop);}}
  function stop(){cancelAnimationFrame(raf);raf=0;}
  function setParams(patch) {
    const old=sim.metrics;
    const m=sim.setParams(patch);
    if(m.phase!==old.phase && preset==='power')reframe();
    if(m.height_mm!==old.height_mm || (preset==='belt' &&
        (m.ruler_mm!==old.ruler_mm || m.belt_width_mm!==old.belt_width_mm))) reframe();
    dirty=true;
    return m;
  }
  function setAnimated(on){sim.setAnimated(on); previous=0; dirty=true;}
  function fitRulerToDy() {
    const value=sim.fitRulerToDy();
    if(preset==='belt') reframe();
    dirty=true;
    return value;
  }
  function cameraState() {
    return {position:camera.position.toArray(),target:controls.target.toArray(),fov:camera.getEffectiveFOV()};
  }
  function getRenderState() {
    const {position,target,fov}=cameraState();
    const {height_mm,belt_width_mm,phase,dy_mm,active_uv_nm}=state;
    return {cam_pos:position,cam_target:target,cam_fov:fov,height_mm,belt_width_mm,phase,dy_mm,active_uv_nm};
  }

  let original = rig.mounts.map((o,i)=>o.getObjectByName('LED_Bar_'+LIGHTS[i]));
  // The carrier's port belongs to the mount, independent of which optical
  // insert is installed. Preserve its world transform when swapping heads.
  scene.updateMatrixWorld(true);
  let ports = rig.mounts.map((mount,i)=>{
    const port=mount.getObjectByName('Cooling_Port_'+LIGHTS[i]);
    if(port){mount.attach(port);port.visible=false;}
    return port;
  });
  let installed = original.slice();
  // UV station: the new UV head. NIR station: the B01 bars. They replace the old 12-LED bars of the GLB permanently.
  const b01Mode = true;
  for(const bar of original) if(bar) bar.visible = false;
  rig.setGlbHeatsinkHidden(true);
  let frameOn=options.showFrame ?? true;
  const barPairs=[null,null],barVersion=[0,0],barConfigs=[{...UV_DESIGN},{...NIR_DESIGN}];
  /** Height, width and middle (mm) of the head at a station, and from where to look at it. */
  function headSpan(i){return isFan(barConfigs[i])?[190,330,48,1,-.62,.40]:isHead(barConfigs[i])?[272,330,86,1,-.62,.40]:[124,176,36,1,-.46,.48]}
  const cable=(points,material,radius=.0022)=>{
    const m=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p).multiplyScalar(mm)),false,'centripetal'),64,radius,14,false),material);
    m.userData.ownGeometry=m.userData.noBox=true;m.castShadow=m.receiveShadow=true;return m;
  };
  /**
   * Wiring of a station: every lead runs from its driver up to the plug of the head that is really mounted.
   * The leads of the GLB end at the old bars, so their last stretch is left out and drawn here.
   */
  function fitWiring(i){
    const pair=barPairs[i],band=LIGHTS[i],fresh=isHead(barConfigs[i]),fan=isFan(barConfigs[i]);
    if(!pair)return;
    // new head: one T-Light per bar. B01: one box for both bars.
    const box=scene.getObjectByName('Driver_'+band),a=scene.getObjectByName('TLight_'+(i+1)),b=scene.getObjectByName('TLight_'+(i+1)+'_Aux');
    if(box)box.visible=!fresh;
    if(a)a.visible=fresh;if(b)b.visible=fresh;
    for(const old of pair.children.filter(o=>o.name==='Lead_end')){old.geometry.dispose();old.removeFromParent()}
    scene.updateMatrixWorld(true);
    const y0=i?spacing:0,v=new T.Vector3();
    for(const [side,s] of [['A',-1],['B',1]]){
      const lead=scene.getObjectByName('LED_Power_'+band+'_'+side);
      let jacket=null;
      lead?.traverse(o=>{
        if(!o.isMesh)return;
        if(/jacket/i.test(o.material.name))jacket=o.material;
        const store=o.userData.runs??={full:o.geometry},key=fresh?'fresh':'b01';
        if(!store[key]){
          const g=store.full.clone(),p=g.attributes.position,src=store.full.index,n=src?src.count:p.count,keep=[];
          for(let k=0;k<n;k+=3){
            let hi=-Infinity,right=-Infinity,near=Infinity;const t=[0,1,2].map(q=>src?src.getX(k+q):k+q);
            for(const q of t){v.fromBufferAttribute(p,q).applyMatrix4(o.matrixWorld).multiplyScalar(1000);hi=Math.max(hi,v.z);right=Math.max(right,v.x);near=Math.min(near,v.y-y0)}
            if(near>-110&&(fresh?hi>31||right>-100:right>-99.4))continue;
            keep.push(...t);
          }
          g.setIndex(keep);store[key]=g;
        }
        o.geometry=store[key];
      });
      if(!jacket)continue;
      const path=fan
        ?[[-136.6,42*s,30],[-134.4,41*s,48],[-131,36*s,64],[-122,26*s,76],[-110,20.5*s,81],[-98,19.5*s,82]]
        :fresh
        ?[[-136.6,42*s,30],[-134.4,42*s,54],[-131,38*s,80],[-122,28.5*s,100],[-110,25*s,107.4],[-98,24.5*s,108]]
        :[[-100,42*s,44],[-90,41*s,43.4],[-77,35*s,39],[-64,25*s,32.5],[-54,20.2*s,28.8],[-44,19.8*s,28.3]];
      const end=cable(path,jacket);end.name='Lead_end';pair.add(end);
    }
  }
  /** M12 sockets on the cables of the new head. With fans: also the two fan leads, which leave over the air boxes. */
  function plugs(fan){
    const y=fan?19.5:24.5,z=fan?82:108;
    const g=new T.Group(),dark=new T.MeshStandardMaterial({color:0x2a2f38,roughness:.5,metalness:.15}),nut=new T.MeshStandardMaterial({color:0xb9b6ac,roughness:.3,metalness:.8});
    for(const s of [-1,1])for(const [r,len,x,mat] of [[7.2,11,-72,nut],[6.4,22,-88,dark],[4.2,7,-102,dark]]){
      const m=new T.Mesh(new T.CylinderGeometry(r*mm,r*mm,len*mm,r>7?18:24),mat);
      m.rotation.z=Math.PI/2;m.position.set(x*mm,y*s*mm,z*mm);m.castShadow=true;m.userData.ownGeometry=m.userData.ownMaterial=m.userData.noBox=true;g.add(m);
    }
    if(fan)for(const s of [-1,1]){
      const m=new T.Mesh(new T.CylinderGeometry(4.6*mm,4.6*mm,20*mm,20),dark);m.rotation.z=Math.PI/2;m.position.set(52*mm,57.2*s*mm,86.2*mm);m.castShadow=true;m.userData.ownGeometry=m.userData.noBox=true;
      g.add(m,cable([[43,57.2*s,86.2],[30,57.2*s,88],[12,57*s,97],[-10,56*s,108],[-42,54*s,113],[-86,50*s,110],[-113,46*s,90],[-128,43.5*s,60],[-134,42.6*s,30]],dark,.0017));
    }
    return g;
  }
  async function setBarDesign(d){
    const idx=d.led==='nir'?1:0,token=++barVersion[idx],fresh=isHead(d);
    barConfigs[idx]={...d};
    const [assemble,lib]=await Promise.all([getBar(),fresh?getUvHead(d.optic):null]);
    if(token!==barVersion[idx]||disposed)return;
    const pair=new T.Group();pair.name=idx?'NIR_Head':'UV_Head';
    if(fresh){
      const body=lib.buildMerged(d.nLed,u=>!isMount(u)),mount=lib.buildMerged(d.nLed,isMount);
      body.scale.setScalar(mm);mount.scale.setScalar(mm);
      mount.name='FixedRailMount';mount.visible=frameWipe?.shown??frameOn;mount.traverse(o=>{o.userData.noBox=true});
      pair.add(body,mount,plugs(isFan(d)));
      lib.onTexture.add(()=>{dirty=true});
    }else for(let sign of [-1,1]){
      const part=assemble(d),a=35*Math.PI/180;
      part.rotation.x=-a;part.scale.set(mm,mm,mm);
      part.position.set(0,d.L*mm*Math.sin(a),d.L*mm*Math.cos(a));
      // Mirror Bar B (sign = -1) across Y = 0 so both bars are exact reflections even for asymmetric sinks.
      if(sign<0){
        const mirror=new T.Group();mirror.scale.set(1,-1,1);mirror.add(part);pair.add(mirror);
      }else{
        pair.add(part);
      }
    }
    // The machined yoke locates the nominal pair only. A changed aim needs a new hole pattern.
    if(!fresh&&Math.abs(d.L-34)<.001){
      const adapter=assemble(d,0,true);
      adapter.name='FixedRailMount';adapter.scale.setScalar(mm);adapter.visible=frameWipe?.shown??frameOn;
      adapter.traverse(o=>{o.userData.noBox=true});
      pair.add(adapter);
    }
    if(hangers[idx])hangers[idx].visible=false;
    if(barPairs[idx])disposeBar(barPairs[idx]);
    pair.position.z=-rig.mounts[idx].position.z;
    barPairs[idx]=pair;rig.mounts[idx].add(pair);
    if(installed[idx])installed[idx].visible=false;
    if(ports[idx])ports[idx].visible=false;
    const tilt=d.tilt*Math.PI/180;
    paths[idx].setLedGeometry(d.L*Math.cos(tilt),-d.L*Math.sin(tilt),true);
    fitWiring(idx);syncFloorShadow();
    if(frameWipe){frameWipe.dress(pair.getObjectByName('FixedRailMount'));if(!idx)dressHead();}
    if(preset==='led')reframe();
    renderer.shadowMap.needsUpdate=dirty=true;
  }
  await Promise.all(barConfigs.map(cfg => setBarDesign(cfg))).catch(() => {});
  const serial = [0,0];
  let currentLedSource = [null, null], currentLedLift = [0, 0];
  let lastFilterArgs = null;

  // Suggested mounting frame (posts, rails, Z slide, camera arms and plates,
  // LED hangers). Keep the same user setting across all three views.
  let gantryBase=scene.getObjectByName('Gantry_Base'), zSlide=scene.getObjectByName('Z_Slide');
  function syncFloorShadow() {
    floor.userData.updateState?.({
      frameOn,
      phase2: blend > 0.01 || sim.metrics.phase === 2,
      waterOn: Boolean(cooler?.root.visible),
      twoBoxes: isHead(barConfigs[0]),
      highRes,
    });
  }
  // The frame builds itself up from the floor and dissolves again. The near head does the same for the line close-up.
  frameWipe=createWipe({low:(d.conveyor.floor_z_mm-6)*mm,high:()=>(h+232)*mm,seconds:.9,onEnd:()=>applyFrame()});
  headWipe=createWipe({low:(d.conveyor.floor_z_mm-6)*mm,high:()=>.194,seconds:.62,tint:0x9a7bff,edge:.005,onEnd:()=>applyLightingMode()});
  if(!frameOn)frameWipe.set(false,true);
  function dressFrame(){
    if(gantryBase) for(const c of gantryBase.children) if(c.isMesh) frameWipe.dress(c);
    frameWipe.dress(zSlide);
    for(const o of supports) frameWipe.dress(o);
    for(const pair of barPairs) frameWipe.dress(pair?.getObjectByName('FixedRailMount'));
  }
  function dressHead(){
    headWipe.dress(barPairs[0]);
    for(const row of ['A','B']) headWipe.dress(scene.getObjectByName('LED_Power_UV_'+row));
  }
  dressFrame();dressHead();
  function applyFrame(){
    const show=frameWipe.shown;
    if(gantryBase) for(const c of gantryBase.children) if(c.isMesh) c.visible=show;
    if(zSlide) zSlide.visible=show;
    for(const o of supports) o.visible=show;
    for(let i=0;i<2;i++) {
      if(hangers[i])hangers[i].visible=show && !barPairs[i] && !(cutaway && i===0);
      const mount=barPairs[i]?.getObjectByName('FixedRailMount');
      if(mount)mount.visible=show;
    }
    syncFloorShadow();
    renderer.shadowMap.needsUpdate=true;
    dirty=true;
  }

  // Both windows share the installed hardware. Only the diagnostic cutaway
  // removes the near head and only the lab substitutes the mean-plane study.
  function applyLightingMode(instant=false){
    const lab=lightingMode==='raytraced', thermal=lightingMode==='thermal';
    headWipe?.set(!cutaway,instant || !sceneFrames);
    rig.setHeatsinksVisible(!lab||labHeatsinks);
    for(const a of customHS)if(a)a.root.visible=!lab||labHeatsinks;
    if(cooler)cooler.root.visible=hsSpec?.cooling==='water';
    applyFrame();
    // Clear the optical section only. The thermal view and overviews show the wiring.
    for(const o of harness) o.visible=!lab || preset==='isometric' || preset==='power' || preset==='top';
    for(const row of ['A','B']){
      const lead=scene.getObjectByName('LED_Power_UV_'+row);
      if(lead)lead.visible=headWipe?.shown??!cutaway;
    }
    ghostHolder(lab);
    for(let i=0;i<2;i++){
      const hidden=i===0 && (headWipe?!headWipe.shown:cutaway);
      rig.mounts[i].visible=!hidden;
      if(hangers[i])hangers[i].visible=(frameWipe?.shown??frameOn) && !barPairs[i] && !hidden;
      paths[i].root.visible=!lab && !thermal;
      for(const name of ['IlluminationFanA','IlluminationFanB','Aperture_f4','CollectionFan'])
        paths[i].root.getObjectByName(name).visible=!hidden;
    }
    ledOverlay.root.visible=lab;
    hud.setMode(lightingMode);
    renderer.shadowMap.needsUpdate=dirty=true;
  }
  function setLightingMode(mode) {
    lightingMode=['raytraced','thermal'].includes(mode)?mode:'simple';
    cutaway=lightingMode==='simple' && (preset==='belt' || (!preset && cutaway));
    applyLightingMode();
    ghostOptics(lightingMode==='raytraced');
  }
  function setSimpleHud(on) {
    hud.setSimple(on);
    dirty=true;
  }
  applyLightingMode();
  applyFrame();

  // liftMm: height of this optic's frame above the mounted default (mm). Heads
  // with refractive optics sit slightly higher to clear the flour peaks.
  async function swapLEDBar(channel,source=null,{liftMm=0}={}) {
    if (b01Mode && typeof source === 'string' && source.includes('assets/models/led_optics/')) return false;
    const i=LIGHTS.indexOf(channel);
    if(i<0) throw new RangeError('Expected UV or NIR');
    const ticket=++serial[i];
    let bar=original[i];
    if(source!==null) {
      const file=source instanceof Blob?await source.arrayBuffer():source;
      let gltf;
      if (file instanceof ArrayBuffer) {
        gltf = await loader.parseAsync(file, base.href);
      } else {
        const stdHref = new URL(file, /^(?:\.\/)?assets\//.test(file) ? document.baseURI : base).href;
        if (highRes && typeof file === 'string' && file.includes('assets/models/led_optics/')) {
          const hdFile = file.replace('assets/models/led_optics/', 'assets/models_hd/led_optics/');
          const hdHref = new URL(hdFile, document.baseURI).href;
          try { gltf = await loader.loadAsync(hdHref); } catch { gltf = await loader.loadAsync(stdHref); }
        } else {
          gltf = await loader.loadAsync(stdHref);
        }
      }
      if(disposed || serial[i]!==ticket) {release(gltf.scene);return false;}
      bar=gltf.scene;
      if(channel==='NIR')bar.traverse(o=>{
        if(/^LED_/.test(o.name))o.name=o.name.replace(/_UV(?=_|$)/,'_NIR');
      });
      if(!bar.getObjectByName('LED_Bar_'+channel))bar.name='LED_Bar_'+channel;
      prepare(bar,{anisotropy: highRes ? maxAniso : Math.min(8, maxAniso)});
    }
    currentLedSource[i] = source;
    currentLedLift[i] = liftMm;
    // Restore the original materials and detach any custom heatsink BEFORE
    // disposing or caching the outgoing bar (original[i] is reused, so leaving
    // a custom assembly inside it would create a duplicate "zombie" holder!).
    ghostOptics(false);
    ghostHolder(false);
    if(i===0) removeUvKit();
    if(customHS[i]){ customHS[i].dispose(); customHS[i]=null; }
    for(const stray of installed[i].children.filter(c=>c.name==='Custom_Heatsink_Assembly')) stray.removeFromParent();
    if(ports[i])ports[i].visible=!bar.getObjectByName('Cooling_Port_'+channel) && hsSpec?.form.kind!=='mono';
    if(bar!==original[i])bar.position.z=liftMm*mm;
    installed[i].removeFromParent();
    if(installed[i]!==original[i]) release(installed[i]);
    rig.mounts[i].add(bar);
    installed[i]=bar;
    buildCustomHeatsink(i);
    updateCooler();
    if (i === 0 && lastFilterArgs?.on) setExcitationFilter(true, lastFilterArgs);
    rig.refreshEmitters();
    applyLightingMode();
    ghostOptics(lightingMode==='raytraced');
    return true;
  }
  const holderModel = i => (i === 1 && hsSpec?.nirTm) || hsSpec?.tm;
  function hsSignature(i){
    return hsSpec ? [hsSpec.form.id,hsSpec.cooling,holderModel(i).F1.join(','),holderModel(i).a.join(','),hsSpec.liftMm||0,highRes?1:0,installed[i].uuid].join('|') : '';
  }
  const wantsAssembly=spec=>spec && (spec.form.kind==='mono' || spec.cooling==='fan');
  function buildCustomHeatsink(i){
    customHS[i]?.dispose();
    customHS[i]=null;
    for(const stray of installed[i].children.filter(c=>c.name==='Custom_Heatsink_Assembly')) stray.removeFromParent();
    if(b01Mode || !wantsAssembly(hsSpec)) return;
    const a=createHeatsinkAssembly({form:hsSpec.form,tm:holderModel(i),cooling:hsSpec.cooling,liftMm:hsSpec.liftMm||0,highRes});
    a.signature=hsSignature(i);
    const envBox=holderEnvelope(hsSpec.form,holderModel(i));
    a.span=Math.max(envBox.y[1]-envBox.y[0],envBox.z[1]-envBox.z[0]+20);
    installed[i].add(a.root);
    customHS[i]=a;
  }
  // Remote liquid cooler on the bench behind the gantry, shared by both heads.
  function updateCooler(){
    const on=hsSpec?.cooling==='water' && customHS.every(a=>a?.hasWater);
    if(!on){ if(cooler) cooler.root.visible=false; syncFloorShadow(); return; }
    if(!cooler){
      cooler=createRemoteCooler({floorZ:d.conveyor.floor_z_mm,back:d.gantry.backset_mm,outset:d.gantry.post_outset_mm,spacing});
      cooler.root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=true;}});
      scene.add(cooler.root);
    }
    scene.updateMatrixWorld(true);
    cooler.setHoses(customHS.map((a,i)=>a.fittings.map(f=>({...f,pos:f.pos.clone().applyMatrix4(installed[i].matrixWorld)}))));
    cooler.root.visible=true;
    syncFloorShadow();
    renderer.shadowMap.needsUpdate=true;
  }
  /**
   * Fit a holder design (holder.js) to both LED heads:
   * {form, tm: preset.thermal_model, cooling: 'passive'|'fan'|'water', liftMm}.
   * Integrated designs replace the drawn comb and the optics carrier.
   * Pass null to go back to the drawn hardware.
   */
  function setHeatsinkDesign(spec){
    if(b01Mode){
      rig.setGlbHeatsinkHidden(true);
      for(let i=0;i<2;i++){
        if(installed[i])installed[i].visible=false;
        if(ports[i])ports[i].visible=false;
        if(customHS[i]){customHS[i].dispose();customHS[i]=null;}
      }
      return;
    }
    hsSpec=spec?.form?spec:null;
    const mono=hsSpec?.form.kind==='mono';
    rig.setGlbHeatsinkHidden(Boolean(mono));
    for(let i=0;i<2;i++){
      if(ports[i])ports[i].visible=!mono && !installed[i].getObjectByName('Cooling_Port_'+LIGHTS[i]);
      if(!wantsAssembly(hsSpec)){
        if(customHS[i]){customHS[i].dispose();customHS[i]=null;}
        for(const stray of installed[i].children.filter(c=>c.name==='Custom_Heatsink_Assembly')) stray.removeFromParent();
        continue;
      }
      if(customHS[i]?.signature!==hsSignature(i)) buildCustomHeatsink(i);
    }
    updateCooler();
    applyLightingMode();
    if(preset==='led'||preset==='labEnd')reframe();
  }
  function setLedOpticsOverlay(opts) {
    // Background map updates (including power changes) must never steer the thermal camera.
    if(lightingMode==='raytraced' && opts.band && opts.band!==labBand){
      labBand=opts.band;
      ledOverlay.setStation(labBand==='nir'?spacing:0);
      if(preset==='led'||preset==='labEnd')reframe();
    }
    dirty=true;
    const shown=ledOverlay.setOptions(opts);
    ghostOptics(lightingMode==='raytraced');
    return shown;
  }
  // Lighting Lab: the holder / heatsink turns to faint glass so the optics read;
  // hide small front/rear fasteners instead of turning them into bright bokeh circles near the lens.
  function ghostHolder(on){
    for(const [o,mat] of holderGhosts){for(const g of [o.material].flat())g.dispose();o.material=mat;}
    holderGhosts.clear();
    for(const o of holderHidden) o.visible=true;
    holderHidden.clear();
    if(!on) return;
    const glassy=old=>{const g=old.clone();Object.assign(g,{transparent:true,opacity:.055,depthWrite:false,metalness:.15,roughness:.65});return g;};
    for(let i=0;i<2;i++){
      const roots=[customHS[i]?.root,installed[i]].filter(Boolean);
      for(const r of roots) r.traverse(o=>{
        if(!o.isMesh || holderGhosts.has(o) || holderHidden.has(o) || /Airflow|Coolant|Fan_Blur/.test(o.name)) return;
        const names=[o.name,o.parent?.name,...[o.material].flat().map(x=>x?.name)].join(' ');
        const fixing=(/LED_Housing/.test(names) && /Fastener_Stainless|Hex_Socket_Dark/.test(names))
          || /Custom_Holder_(fastener|hex_socket)/i.test(names);
        if(fixing){
          if(o.visible){ o.visible=false; holderHidden.add(o); }
          return;
        }
        if(!/Custom_|Heatsink|Optics_Carrier_Frame|Fan|Holder|hood/i.test(names) || /LED_Optics_/.test(o.parent?.name||'')) return;
        holderGhosts.set(o,o.material);
        o.material=Array.isArray(o.material)?o.material.map(glassy):glassy(o.material);
      });
    }
  }
  function removeUvKit() {
    if (!uvKit) return;
    for (const [obj,visible] of uvKit.hidden) obj.visible=visible;
    for (const [mesh, original] of uvKit.moved) {
      mesh.geometry.dispose();
      mesh.geometry=original;
    }
    uvKit.root.removeFromParent();
    uvKit.root.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    release(uvKit.root);
    uvKit.bar.userData.blockerVersion = (uvKit.bar.userData.blockerVersion || 0) + 1;
    uvKit=null;
  }

  // Local coordinates in mm, normal out of the PCB. Both package drawings
  // reference the same solder plane, 1.23 mm behind the original window.
  function setUvPackage(choice, tm, lift) {
    if (!tm) return;
    uvFit=[choice,tm,lift];
    uvScale=choice.uv_flux_W/(HEAD_W*wallPlugEfficiency(HEAD_W));
    nirScale=choice.P_el_W/HEAD_W;
    dirty=true;
    const bar=installed[0], led=choice.led;
    if (uvKit?.bar===bar && uvKit.id===choice.id && uvKit.tm===tm && uvKit.highRes===highRes) return;
    if (!led.vf && !uvKit) return;
    removeUvKit();
    if (led.vf) {
      const root=new T.Group(), hidden=[], moved=[];
      root.name='UV_Array_'+led.model;
      bar.traverse(o=>{
        if(!o.isMesh) return;
        const names=[o.name,o.parent?.name,o.material?.name].join(' ');
        if(/NVSU233B_Ceramic|Kovar_Window_Bezel|LED_Emitter_UV|LED_Die_Core_UV/i.test(names)){
          hidden.push([o,o.visible]); o.visible=false;
        }
        // The GLB contains both mirror-image rows in each material primitive.
        // Shift each half in bar-local coordinates, preserving the original
        // buffer for the reference LED, HD swap and other station.
        if (tm.setback && /^LED_(Housing|Heatsink)_UV/.test(o.parent?.name || '') &&
            !/Optics_Carrier_Frame/.test(names) && !hidden.some(([m])=>m===o)) {
          moved.push([o,o.geometry]);
          const geom=o.geometry=o.geometry.clone(), pos=geom.attributes.position;
          for(let k=0;k<pos.count;k++){
            if(/Fastener_Stainless|Hex_Socket_Dark/.test(names) && pos.getX(k)<-29*mm) continue;
            const y=pos.getY(k), z=pos.getZ(k), d=tm.setback*mm;
            pos.setY(k,y-Math.sign(y)*tm.a[0]*d);
            pos.setZ(k,z-tm.a[1]*d);
          }
          geom.computeBoundingBox();
          geom.computeBoundingSphere();
        }
      });
      const matrices=[];
      for (const sign of [-1,1]) {
        const n=vec(0,sign*tm.a[0],tm.a[1]).normalize(), x=vec(1,0,0);
        const base=new T.Matrix4().makeBasis(x,vec(0,0,0).crossVectors(n,x),n);
        for(let j=0;j<tm.leds_per_row;j++){
          const p=vec((j-(tm.leds_per_row-1)/2)*tm.led_pitch_mm,sign*tm.F1[0],tm.F1[1]-lift);
          matrices.push(base.clone().setPosition(p.addScaledVector(n,-1.23).multiplyScalar(mm)));
        }
      }
      const part=(name,geometry,mat)=>{
        geometry.scale(mm,mm,mm);
        const mesh=new T.InstancedMesh(geometry,mat,matrices.length);
        mesh.name=name; mesh.castShadow=!mat.transparent; mesh.receiveShadow=true;
        matrices.forEach((m,i)=>mesh.setMatrixAt(i,m));
        root.add(mesh);
      };
      const box=(x,y,h,z)=>new T.BoxGeometry(x,y,h).translate(0,0,z);
      const dome=led.shape==='Dome', base=dome ? .55 : .80;
      part('UV_Ceramic',box(3.5,3.5,base,base/2),new T.MeshStandardMaterial({color:0xe7e6dd,roughness:.43}));
      part('Cathode_mark',new T.CircleGeometry(.125,16).translate(1.46,1.46,base+.003),
        new T.MeshStandardMaterial({color:0x303442,roughness:.55}));
      const die=new T.MeshStandardMaterial({name:'UV emitter',color:0x9582e0,roughness:.26,emissive:0x8054ff});
      part('LED_Die_Core_UV',box(1.25,1.25,.04,base+.022),die);
      const lens=new T.MeshPhysicalMaterial({color:0xd9d3ff,roughness:.12,transparent:true,opacity:.46,
        clearcoat:1,depthWrite:false,envMapIntensity:1.75,side:T.DoubleSide});
      const cap=dome ? new T.SphereGeometry(1.45,highRes?36:24,highRes?18:12,0,2*Math.PI,0,Math.PI/2)
        .rotateX(Math.PI/2).translate(0,0,base) : box(2.64,2.64,.30,.95);
      part(dome?'UV_Silicone_Dome':'UV_Flat_Window',cap,lens);
      uvKit={bar,root,hidden,moved,tm,id:choice.id,highRes};
      bar.add(root);
      bar.userData.blockerVersion = (bar.userData.blockerVersion || 0) + 1;
    }
    rig.refreshEmitters();
  }

  // Clear window-to-lens gaps (mm) for legacy NVSU233B (zero PCB setback) on close lenses.
  const LEGACY_LENS_GAP = Object.freeze({
    cat_rod4_fq: 0.48, cat_rod5_bk7: 0.72, side_asph: 0.36, cat_os1010: 0.28, cat_eo13469: 0.22,
  });
  function setExcitationFilter(on,{tm=null,liftMm=0,emitter=null,presetId=null,family=null}={}){
    lastFilterArgs = on && tm ? { on: true, tm, liftMm, emitter, presetId, family } : null;
    if(filterGroup){filterGroup.traverse(o=>{o.geometry?.dispose();o.material?.dispose?.();});filterGroup.removeFromParent();filterGroup=null;}
    if(!on || !tm){dirty=true;return;}
    filterGroup=new T.Group();
    filterGroup.name='Excitation_Filter_UV';
    const mat=new T.MeshPhysicalMaterial({color:0x604aff,emissive:0x281473,metalness:.18,roughness:.16,transparent:true,opacity:emitter?.vf ? .44 : .78,
      iridescence:.65,iridescenceIOR:1.85,iridescenceThicknessRange:[180,420],depthWrite:false,side:T.DoubleSide,name:'UV excitation plate'});
    const [ax,az]=tm.a,F=[tm.F1[0],tm.F1[1]-liftMm];
    const isReflector = family === 'side_ellipse' || family === 'side_facet' ||
      /^(side_ellipse|cat_facet)/.test(presetId || '');
    const isDome = emitter?.shape === 'Dome';
    // Keep plate centered on the optical axis (u = 0) and strictly inside reflector
    // walls and end mirrors (51.4 mm length clears End_Mirror_Al at x = -25.78 mm).
    const plateLen = 51.4;
    const plateW = isReflector ? (isDome ? 4.10 : 3.20) : 4.20;
    const legacyGap = !tm.setback && !emitter?.vf ? LEGACY_LENS_GAP[presetId] : null;
    const plateThick = legacyGap ? Math.min(0.60, legacyGap * 0.68) : 0.60;
    const w = legacyGap ? legacyGap * 0.50 : 0.55 + (emitter?.height ?? 1.23) - 1.23;
    for(const s of [1,-1]){
      const g=new T.BoxGeometry(plateLen*mm,plateW*mm,plateThick*mm);
      const m=new T.Mesh(g,mat);
      const cy=F[0]+w*ax, cz=F[1]+w*az;
      m.position.set(0,s*cy*mm,cz*mm);
      m.rotation.x=s*Math.atan2(ax,-az);
      m.name='UV_Filter_Plate_'+(s>0?'A':'B');
      const rim=new T.LineSegments(new T.EdgesGeometry(g),
        new T.LineBasicMaterial({color:0xc2b2ff,transparent:true,opacity:.92,depthWrite:false}));
      m.renderOrder=10; rim.renderOrder=11;
      m.add(rim);
      filterGroup.add(m);
    }
    installed[0].add(filterGroup);
    dirty=true;
  }

  let highResSerial = 0;
  async function setHighRes(enabled) {
    const on = Boolean(enabled);
    if (on === highRes) return true;
    const ticket = ++highResSerial;
    highRes = on;

    // 1. Rebuild Studio GI PMREM environment (512px HD vs 256px Standard) & studio lighting
    const oldEnv = env;
    env = createStudioEnvironment(renderer, on);
    scene.environment = env.texture;
    scene.environmentIntensity = on ? 1.16 : 0.96;
    oldEnv.dispose();
    key.intensity = on ? 2.60 : 2.45;
    rim.intensity = on ? 2.38 : 2.10;
    fill.intensity = on ? 0.88 : 0.68;
    hemi.intensity = on ? 0.48 : 0.40;

    // 2. Upgrade/restore Shadow Map resolution (4096x4096 PCFSoft in High Res vs 2048x2048)
    const sSize = on ? 4096 : 2048;
    key.shadow.mapSize.set(sSize, sSize);
    key.shadow.bias = on ? -0.00014 : -0.00018;
    key.shadow.normalBias = on ? 0.00040 : 0.00046;
    key.shadow.radius = on ? 2.4 : 2.8;
    if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; }

    // 3. Upgrade procedural flour mesh subdivision (96x840 vs 48x560) & floor shadows
    belt.setHighRes(on);

    // 4. Load / swap Blender HD GLB rig modules (gracefully keep standard if models_hd unavailable offline)
    const targetTier = on ? 'hd' : 'standard';
    let nextAssets = tierCache[targetTier];
    if (!nextAssets && on) {
      try {
        const loaded = await loadModuleSet(hdBase, { highRes: true, allowFallback: false });
        if (disposed || highResSerial !== ticket) {
          for (const a of loaded.assets) release(a);
          return false;
        }
        tierCache.hd = loaded.assets;
        nextAssets = loaded.assets;
      } catch (err) {
        console.info('KinoCam: HD GLB models unavailable, keeping standard geometry with HD WebGL2 graphics.', err?.message || err);
        nextAssets = activeAssets;
      }
    }

    if (nextAssets && nextAssets !== activeAssets) {
      // Preserve live PC screen mesh, detach temporary overlays/heatsinks cleanly
      ghostOptics(false);
      ghostHolder(false);
      removeUvKit();
      const liveScreen = scene.getObjectByName('PC_Live_Screen');
      if (liveScreen) liveScreen.removeFromParent();
      if (filterGroup) filterGroup.removeFromParent();
      for (let i = 0; i < 2; i++) {
        if (customHS[i]) { customHS[i].dispose(); customHS[i] = null; }
        if (installed[i] !== original[i]) {
          installed[i].removeFromParent();
          release(installed[i]);
          rig.mounts[i].add(original[i]);
          installed[i] = original[i];
        }
      }
      for (const a of activeAssets) a.removeFromParent();
      activeAssets = nextAssets;
      scene.add(...activeAssets);
      collectRigRefs();
      rig = indexRig(scene, d);
      gantryBase = scene.getObjectByName('Gantry_Base');
      zSlide = scene.getObjectByName('Z_Slide');
      original = rig.mounts.map((o, i) => o.getObjectByName('LED_Bar_' + LIGHTS[i]));
      scene.updateMatrixWorld(true);
      ports = rig.mounts.map((mount, i) => {
        const port = mount.getObjectByName('Cooling_Port_' + LIGHTS[i]);
        if (port) mount.attach(port);
        return port;
      });
      installed = original.slice();
      if (liveScreen) {
        const newMon = scene.getObjectByName('PC_Monitor_Hypercube');
        if (newMon) newMon.add(liveScreen);
      }
      // Restore any non-default LED optics selection in matching HD/Standard tier
      for (let i = 0; i < 2; i++) {
        if (currentLedSource[i]) {
          await swapLEDBar(LIGHTS[i], currentLedSource[i], { liftMm: currentLedLift[i] });
        }
      }
      if (disposed || highResSerial !== ticket) return false;
      rig.setGlbHeatsinkHidden(Boolean(hsSpec?.form?.kind === 'mono'));
      for (let i = 0; i < 2; i++) { if (barPairs[i]) rig.mounts[i].add(barPairs[i]); fitWiring(i); }
      for (let i = 0; i < 2; i++) buildCustomHeatsink(i);
      updateCooler();
      if (uvFit) setUvPackage(...uvFit);
      if (lastFilterArgs?.on) setExcitationFilter(true, lastFilterArgs);
      rig.refreshEmitters();
    } else {
      // Rebuild procedural custom heatsinks and UV package geometry at matching resolution
      for (let i = 0; i < 2; i++) if (wantsAssembly(hsSpec)) buildCustomHeatsink(i);
      updateCooler();
      if (uvFit) setUvPackage(...uvFit);
    }

    // 5. Apply max anisotropic filtering (up to 16x) across every texture in the scene
    applyTextureAnisotropy(scene, on ? maxAniso : Math.min(8, maxAniso));
    if (beltTexture) { beltTexture.anisotropy = on ? maxAniso : Math.min(8, maxAniso); beltTexture.needsUpdate = true; }

    // 6. Enable HDR EffectComposer (GTAO ambient occlusion + SMAA anti-aliasing + supersampled DPR)
    if (on) ensureComposer();
    applyLightingMode();
    ghostOptics(lightingMode === 'raytraced');
    syncFloorShadow();
    resize();
    renderer.shadowMap.needsUpdate = true;
    dirty = true;
    render(0);
    return true;
  }
  /** Place across the free part of the stage, -1 to 1. */
  const freeX=x=>((x+1)*width/2-inset)/Math.max(1,width-inset)*2-1;
  /** A world box (mm) is on screen at a useful size (centre in view, > frac of the frame). */
  function boxInView(min,max,frac=.12){
    camera.updateMatrixWorld();
    const c=xyz(...min).lerp(xyz(...max),.5).project(camera);
    if(c.z<-1 || c.z>1 || Math.abs(freeX(c.x))>.85 || Math.abs(c.y)>.85) return false;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(const p of boxCorners(min,max)){p.project(camera);x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);}
    return Math.max(x1-x0,y1-y0)>frac;
  }
  /** The LED head is on screen at a useful size (centre in view, > 6 % of the frame). */
  function opticsInView(band='uv'){
    const i=band==='nir'?1:0;
    const bar=barPairs[i]||installed[i];
    if(!bar) return false;
    const optics=bar.getObjectByName(band==='nir'?'LED_Optics_NIR':'LED_Optics_UV')||bar.getObjectByName('LED_Optics_UV')||bar;
    bar.updateMatrixWorld(true);
    const b=new T.Box3().setFromObject(optics);
    if(b.isEmpty()) return false;
    camera.updateMatrixWorld();
    const c=b.getCenter(new T.Vector3()).project(camera);
    if(c.z>1 || Math.abs(freeX(c.x))>.85 || Math.abs(c.y)>.85) return false;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(let k=0;k<8;k++){
      const p=new T.Vector3(k&1?b.max.x:b.min.x,k&2?b.max.y:b.min.y,k&4?b.max.z:b.min.z).project(camera);
      x0=Math.min(x0,p.x);x1=Math.max(x1,p.x);y0=Math.min(y0,p.y);y1=Math.max(y1,p.y);
    }
    return Math.max(x1-x0,y1-y0)>.12;
  }
  function focusOptics(band='uv'){
    const i=band==='nir'?1:0;
    const bar=barPairs[i]||installed[i];
    const optics=bar.getObjectByName(band==='nir'?'LED_Optics_NIR':'LED_Optics_UV')||bar.getObjectByName('LED_Optics_UV')||bar;
    bar.updateMatrixWorld(true);
    const b=new T.Box3().setFromObject(optics);
    if(b.isEmpty()) return;
    api.frameBox(b.min.clone().multiplyScalar(1000).toArray(),b.max.clone().multiplyScalar(1000).toArray(),[1,-.32,.36]);
  }
  // Keep the glass visible while fading the rear end mirror in the lab.
  function ghostOptics(on){
    on=Boolean(on);
    if(on===ghostOn && (!on || [...ghosted.keys()].every(o=>o.parent)))return;
    for(const [o,mat] of ghosted){o.material.dispose();o.material=mat;}
    ghosted.clear();
    ghostOn=on;
    if(on) for(const bar of installed) bar.traverse(o=>{
      if(!o.isMesh || !/^LED_Optics_/.test(o.parent?.name||o.name))return;
      const old=o.material, g=old.clone();
      Object.assign(g,{transparent:true,opacity:/End_Mirror/.test(old.name) ? .075 : .55,depthWrite:false,side:T.DoubleSide});
      g.envMapIntensity=(old.envMapIntensity??1)*1.6;
      ghosted.set(o,old);
      o.material=g;
    });
    dirty=true;
  }
  function setHeatsinksVisible(on){
    if(labHeatsinks===Boolean(on))return;
    labHeatsinks=Boolean(on);
    applyLightingMode();
  }
  function setLedOpticalGeometry(zMm, yMm, isClose = true) {
    if(zMm!==ledHeight || yMm!==ledOffset){
      ledHeight=zMm; ledOffset=yMm;
      if(lightingMode==='raytraced' && (preset==='led'||preset==='labEnd'))reframe();
    }
    if(!b01Mode) for(const path of paths) path.setLedGeometry(zMm, yMm, isClose);   // the mounted heads have their own (setBarDesign)
    dirty=true;
  }
  function dispose() {
    if(disposed) return;
    disposed=true; stop(); observer.disconnect();
    controls.removeEventListener('change',invalidate);
    controls.removeEventListener('change',moves);
    controls.removeEventListener('start',drag);
    wheel.dispose();
    canvas.removeEventListener('dblclick',resetView);
    controls.dispose();
    ledOverlay.dispose();
    for(const a of customHS)a?.dispose();
    cooler?.dispose();
    for(let i=0;i<2;i++) {
      if(installed[i]!==original[i]) release(original[i]);
    }
    for (const tier of Object.values(tierCache)) {
      if (tier && tier !== activeAssets) for (const a of tier) release(a);
    }
    if (composer) { gtaoPass?.dispose?.(); composer.dispose(); }
    release(scene);key.shadow.dispose();env.dispose();renderer.dispose();
    overlay.remove();
    if(!supplied) canvas.remove();
    else ['style','width','height'].forEach((key,i)=>{
      const old=[oldStyle,...oldSize][i];
      if(old===null) canvas.removeAttribute(key); else canvas.setAttribute(key,old);
    });
    container.style.position=previousPosition;
    if(current===api) current=null;
  }
  const api={
    canvas,scene,camera,renderer,controls,simulation:sim,fallbackModules,
    setParams,setState:setParams,setPreset,setCameraPreset:setPreset,fitRulerToDy,
    setBarDesign,resetView,setAnimated,swapLEDBar,setUvPackage,setLedOpticsOverlay,setHeatsinksVisible,setLedOpticalGeometry,
    setLightingMode,setSimpleHud,setTurntable,isTurning:()=>turning,setHighRes,isHighRes:()=>highRes,start,stop,resize,dispose,
    setDimensions(list){hud.setDims(list);dirty=true;},
    setCornerReadout(box){hud.setCorner(box);dirty=true;},
    /** Fly to a box (mm, world), seen from dir (default 3/4 view). */
    frameBox(min,max,dir=[1,-.485,.575]){
      preset=null; options.onPreset?.('manual');
      if(cutaway){cutaway=false;applyLightingMode();}
      wheel.stop();
      flight.to(offsetPoseForSafeRect(fitPose(boxCorners(min,max),dir,safeFitAspect(),28,.8),freeWidth()/height,safeRect));
      dirty=true;
    },
    /** Width (px) at the left that is covered by the side panel: now, and when the panel has stopped. */
    setInset,
    /** Set normalized overlay insets so framed presets center & fit inside the unobstructed viewport. */
    setSafeRect(rect,{animate=true}={}){
      const next={
        left:clamp(rect?.left||0,0,.65),
        right:clamp(rect?.right||0,0,.65),
        top:clamp(rect?.top||0,0,.60),
        bottom:clamp(rect?.bottom||0,0,.60),
      };
      if(Math.abs(next.left-safeRect.left)<.004 && Math.abs(next.right-safeRect.right)<.004 &&
         Math.abs(next.top-safeRect.top)<.004 && Math.abs(next.bottom-safeRect.bottom)<.004) return;
      safeRect=next;
      if(preset){
        reframe(!animate);
        dirty=true;
      }
    },
    /** World box (mm) of the visible meshes under an object. Flow lines, brackets, plugs and cables of a head do not count. */
    objectBoxMM(obj){
      if(typeof obj==='string') obj=scene.getObjectByName(obj);
      if(!obj) return null;
      obj.updateMatrixWorld(true);
      const b=new T.Box3(),t=new T.Box3();
      // Parts that are switched off do not count. The head itself does, also while the line close-up takes it out of sight.
      const shown=o=>{for(let p=o;p&&p!==obj.parent;p=p.parent)if(!p.visible)return false;return true;};
      obj.traverse(o=>{
        if(!o.isMesh || !shown(o) || o.userData.noBox || /Airflow|Coolant_Flow|Fan_Blur/.test(o.name)) return;
        if(!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        t.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); b.union(t);
      });
      return b.isEmpty()?null:{min:b.min.multiplyScalar(1000).toArray(),max:b.max.multiplyScalar(1000).toArray()};
    },
    getBelt:()=>belt,
    getLedField:()=>ledOverlay.getField(),
    getLedRays:()=>ledOverlay.getDrawnRays(),
    /** JPEG snapshots of camera presets (3D + overlay), then the view is restored. */
    captureViews(names=['isometric'],{width=1600,hide=[]}={}){
      // The pictures always show the complete machine, also when the screen shows the line close-up without the near head.
      const wasCut=cutaway;
      if(wasCut || headWipe.moving){cutaway=false;applyLightingMode(true);paths[0].setVeil(1);paths[0].update(state,state);}
      // Objects left out of the shots (for example the PC beside a station).
      const hidden=hide.map(n=>scene.getObjectByName(n)).filter(o=>o?.visible);
      for(const o of hidden) o.visible=false;
      renderer.shadowMap.needsUpdate=true;
      // A fixed 16:9 drawing buffer for the shots (the CSS size never changes,
      // and everything is restored in the same task, before the next paint).
      resting=false;
      const saved={position:camera.position.clone(),target:controls.target.clone(),fov:camera.fov,
        ratio:dpr,size:renderer.getSize(new T.Vector2())};
      const height=Math.round(width*9/16), out=[];
      renderer.setScissorTest(false);
      camera.clearViewOffset();
      renderer.setPixelRatio(1);
      renderer.setSize(width,height,false);
      camera.aspect=width/height;camera.updateProjectionMatrix();
      // Points on every visible mesh: a tight frame from any direction.
      const meshCorners=objs=>{
        const pts=[],b=new T.Box3();
        const shown=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true;};
        for(let obj of objs){
          if(typeof obj==='string') obj=scene.getObjectByName(obj);
          obj?.updateMatrixWorld(true);
          obj?.traverse(o=>{
            if(!o.isMesh || !shown(o) || /Airflow|Coolant_Flow|Fan_Blur/.test(o.name)) return;
            const pos=o.geometry.attributes.position;
            if(o.isInstancedMesh || !pos){
              // Instances: the corners of the instanced bounds.
              if(!o.boundingBox) o.computeBoundingBox?.();
              b.copy(o.boundingBox||o.geometry.boundingBox||new T.Box3()).applyMatrix4(o.matrixWorld);
              if(b.isEmpty()) return;
              for(let k=0;k<8;k++) pts.push(vec(k&1?b.max.x:b.min.x,k&2?b.max.y:b.min.y,k&4?b.max.z:b.min.z));
              return;
            }
            // Sampled vertices follow the real shape (a curved cable's box is mostly air).
            const step=Math.max(1,Math.floor(pos.count/160));
            for(let k=0;k<pos.count;k+=step) pts.push(vec(pos.getX(k),pos.getY(k),pos.getZ(k)).applyMatrix4(o.matrixWorld));
          });
        }
        return pts;
      };
      for(const item of names){
        const name=typeof item==='string'?item:item.name;
        try{
          const pts=item?.objects?meshCorners(item.objects):null;
          if(pts?.length) setPose(fitPose(pts,item.dir||[1,-.485,.575],camera.aspect,item.fov||24,item.fill||.86));
          else if(typeof item==='object' && item.min) setPose(fitPose(boxCorners(item.min,item.max),item.dir||[1,-.485,.575],camera.aspect,item.fov||24,item.fill||.86));
          else setPose(viewPose(presetName(item),dims,{...sim.metrics,labBand,ledScale:Math.min(1.9,Math.max(1,(customHS[labBand==='nir'?1:0]?.span||0)/72)),
            monitor:scene.getObjectByName('PC_Monitor_Hypercube')},camera.aspect));
        }catch{continue;}
        // Aim at the new target (controls.update() would only do it on the next frame).
        camera.lookAt(controls.target);
        camera.near=clamp(camera.position.distanceTo(controls.target)*.035,.00025,.1);camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        if(ledOverlay.root.visible)ledOverlay.prepareDensity(renderer,camera,installed[labBand==='nir'?1:0]);
        renderer.render(scene,camera);
        out.push({name,url:canvas.toDataURL('image/jpeg',.88)});
      }
      renderer.setPixelRatio(saved.ratio);
      renderer.setSize(saved.size.x,saved.size.y,false);
      camera.position.copy(saved.position);controls.target.copy(saved.target);camera.lookAt(saved.target);camera.fov=saved.fov;
      for(const o of hidden) o.visible=true;
      if(wasCut){cutaway=true;applyLightingMode(true);}
      applyInset();
      renderer.shadowMap.needsUpdate=true;
      dirty=true;render(0);
      return out;
    },
    setExcitationFilter,focusOptics,opticsInView,
    /** Suggested aluminium mounting frame. instant: without the build-up, for pictures. */
    setFrameVisible(on,{instant=false}={}){frameOn=Boolean(on);frameWipe.set(frameOn,instant||!sceneFrames);applyFrame();},
    isFrameVisible:()=>frameOn,
    /** The parts of the mounting frame, without the cameras and heads that it carries. */
    frameParts:()=>[...(gantryBase?.children.filter(c=>c.isMesh)??[]),zSlide,...supports].filter(Boolean),
    /** The VIS imaging line is visible inside the viewport FOV (including full-rig views). */
    lineInView(){const w=state.belt_width_mm||40;return boxInView([-w/2,-3,0],[w/2,3,2],.03);},
    /** Test card on the belt (targets.js tile) or null for the flour. */
    setBeltTarget(canvas,sizeMM=[50,100]){
      if(beltTexture){beltTexture.dispose();beltTexture=null;}
      if(canvas){
        beltTexture=new T.CanvasTexture(canvas);           // no sRGB texture: copying 4 million pixels into one takes 0.2 s
        beltTexture.anisotropy=renderer.capabilities.getMaxAnisotropy();
        beltTexture.wrapS=T.ClampToEdgeWrapping;beltTexture.wrapT=T.RepeatWrapping;
      }
      belt.setTarget(beltTexture,sizeMM);
      dirty=true;
    },
    getConfig:()=>dims,
    setFocusBand(band){const b=band==='nir'?'nir':'uv';if(b!==labBand){labBand=b;ledOverlay.setStation(b==='nir'?spacing:0);if(preset==='led'||preset==='labEnd')reframe();}dirty=true;},
    setFlourPV(value){pv=clamp(value,0,5);dirty=true;},
    setFlourSigma(value){pv=clamp(value,0,5);dirty=true;},
    getFlourPV:()=>pv,
    getLedHardware(channel='UV'){const i=LIGHTS.indexOf(channel);return {mount:rig.mounts[i],bar:barPairs[i]||installed[i],heatsink:customHS[i]};},
    setHeatsinkDesign,
    invalidate(){dirty=true;},
    stats(){return {...renderer.info.render,sceneFrames,pixelRatio:renderer.getPixelRatio()};},
    isBeltCutaway(){return cutaway;},
    getCameraState:cameraState,getRenderState,getState:()=>state,
    renderFrame(seconds=0){render(seconds);return state;},
  };
  current=api;
  // The graphics card builds its programs in the background. Doing it with the first picture would freeze the page.
  await renderer.compileAsync(scene,camera).catch(()=>{});
  ready=true;
  setPreset(options.preset||'isometric',true);
  calibrate();
  arrive();
  if(options.autoStart!==false) start();
  return api;
}

export {createScene3D as initScene3D};
export default createScene3D;
