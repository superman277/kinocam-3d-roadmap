import {layout} from './rod_markup.js';
import {defaults,profiles,prepare,envelope} from './rod_trace.js';
import {init,palette} from './rod_view.js';

// Same 365 nm reference fractions as the mounted presets in led_optics_profiles.json.
const refs=[["Ellipse, sheet",0.5468,0.4527],["Ellipse, machined",0.5579,0.4619],["Ø4 quartz rod",0.1347,0.1137],["Ø5 Edmund rod",0.1154,0.0974],["8 flat strips",0.4349,0.3598],["4 flat strips",0.3407,0.2816],["Custom asphere",0.2225,0.1874],["Thorlabs LJ4918-UV",0.2751,0.2265],["Bare 35°",0.2365,0.197],["OptoSigma f20",0.1197,0.1009],["Edmund f25",0.1074,0.0904]];
const $=id=>document.getElementById('rod-'+id);
const display=(id,t)=>$(id).textContent=t;
const num=(n,d=1)=>Number(n).toFixed(d);
const pct=v=>num(v*100,2)+'%';
const kv=(k,v)=>`<div class="kv-row"><span>${k}</span><strong class="mono-val">${v}</strong></div>`;
const pressed=(id,b)=>$(id).setAttribute('aria-pressed',String(b));
const btn=(id,fn)=>$(id).addEventListener('click',fn);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export function createRodLab({switchTab,setAdvancedMode,current,belt}){
 const root=document.createElement('div');
 root.id='rod-layout';root.className='studio-layout lab-layout adv-only';root.hidden=true;
 root.innerHTML=layout();
 document.getElementById('panel-optics').append(root);
 const all=s=>[...root.querySelectorAll(s)];
 const ctrl=$('params').elements;
 let unlocked=false,pending=null,active=false,mode='optics',view=null,result=null,frame=0,playID=0;
 let slice=false,assembly=false,progress=0,goal=8,raf=0,priorSingle=false;
 let seq=0,timer=0,worker=null,folder=null,chain=Promise.resolve(),busy=false;
 function request(done){
   if(unlocked){done?.();return}
   pending=done;
   if(!$('pin').open){
     display('pin-error','');$('code').value='';$('pin').showModal();$('code').focus();
   }
 }
 // UI lock for demonstrations only. No credentials or authentication service.
 $('pin-form').onsubmit=async e=>{
   e.preventDefault();
   const value=$('code').value;
   const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
   if(!$('pin').open)return;
   if([...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')!=='8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92'){
     display('pin-error','Incorrect PIN. Try again.');$('code').select();return;
   }
   const action=pending;pending=null;$('code').value='';$('pin').close();
   unlocked=true;setAdvancedMode(true);action?.();
 };
 $('pin').oncancel=()=>{pending=null;$('code').value=''};
 btn('close-pin',()=>{pending=null;$('code').value='';$('pin').close()});
 function cancel(){
   seq++;clearTimeout(timer);worker?.terminate();worker=null;busy=false;stopHeat();stopMotion();
 }
 function lock(){
   if(active)exit();
   cancel();unlocked=false;pending=null;folder=null;
   display('connect','Connect local RTX');result=null;
   if($('pin').open)$('pin').close();
 }
 function open(tab){
   request(()=>{active=true;switchTab(tab)});
 }
 function exit(){
   active=false;switchTab(current());
 }
 btn('rays',()=>active&&mode==='optics'?exit():open('optics'));
 btn('heat',()=>active&&mode==='thermal'?exit():open('thermal'));
 btn('exit',exit);
 document.querySelectorAll('[data-rod]').forEach(b=>b.onclick=()=>open(b.dataset.rod));
 function pane(name){
   root.classList.remove('is-collapsed');
   display('title',name);
   all('[data-rod-pane]').forEach(el=>{
     const on=el.dataset.rodPane===name;el.classList.toggle('is-active',on);el.setAttribute('aria-pressed',on);
   });
   all('[data-rod-page]').forEach(el=>el.hidden=el.dataset.rodPage!==name);
   root.querySelector('.drawer-scroll').scrollTop=0;
 }
 all('[data-rod-pane]').forEach(b=>b.onclick=()=>pane(b.dataset.rodPane));
 btn('collapse',()=>root.classList.add('is-collapsed'));
 function syncTab(tab){
   for(const k of ['lab','thermal'])document.getElementById(k+'-layout').hidden=false;
   if(!['optics','thermal'].includes(tab))active=false;
   pressed('rays',active&&tab==='optics');pressed('heat',active&&tab==='thermal');
   if(!active||!unlocked){
     if(!root.hidden){cancel();closeBuild(false);slice=false;toolbars();view?.section()}
     root.hidden=true;document.documentElement.removeAttribute('data-rod-live');return false;
   }
   const first=root.hidden;
   mode=tab;stopHeat();
   if(tab==='thermal')closeBuild(false);
   document.getElementById('panel-'+tab).append(root);
   document.getElementById((tab==='optics'?'lab':'thermal')+'-layout').hidden=true;
   document.documentElement.dataset.rodLive=tab;
   root.hidden=false;
   if(first){
     pane('Source');
     if(innerWidth<740)root.classList.add('is-collapsed');
   }
   toolsForPage();
   if(!view){
     try{view=init()}catch(e){display('status','WebGL 2 failed. Numerical results are still available.');console.warn(e)}
   }
   if(first||!result&&!busy)schedule(0);
   if(result)draw(true);
   return true;
 }
 function camera(preset){
   if(!active)return false;
   const key={isometric:'iso',front:'front',led:'detail',top:'top',camera:'end'}[preset];
   if(key){view?.preset(key);return true}
   active=false;switchTab('studio');return false;
 }
 function toolsForPage(){
   const heat=mode==='thermal';
   $('only').hidden=!heat;$('lines-wrap').hidden=heat||assembly;
   $('time').hidden=!heat;$('one').disabled=assembly;
   display('mode',assembly?'Assembly · Ø8':heat?'Heat flow · 365 nm':'Live ray tracing · 365 nm');
   toolbars();
 }
 all('[data-rod-camera]').forEach(b=>b.onclick=()=>view?.preset(({Iso:'iso',End:'end',Face:'front',Detail:'detail'})[b.dataset.rodCamera]));
 for(const k of ['one','only','lines'])$(k).onchange=()=>draw(k!=='lines');
 function write(obj){
   for(const [k,v] of Object.entries(obj))if(ctrl.namedItem(k))ctrl.namedItem(k).value=v;
   if(obj.span!=null)ctrl.namedItem('length').value=obj.span;
   fields();
 }
 function fields(){
   const eff=ctrl.sink.value==='eff';
   $('rear').hidden=eff;$('eff').hidden=!eff;
   ctrl.land.closest('label').hidden=ctrl.mount.value!=='center';
   for(const el of all('input[type=range][name]')){
     const out=$('out-'+el.name);out.value=el.value+out.dataset.unit;
   }
 }
 function read(){
   const data={};
   for(const el of all('[name]'))data[el.name]=typeof defaults[el.name]==='string'?el.value:Number(el.value);
   if(data.sink==='eff')data.span=data.length;
   if(data.mount==='lands')data.land=12;
   delete data.length;
   return prepare(data);
 }
 write(defaults);
 $('params').oninput=e=>{
    if(e.target.name==='sink')write(profiles[e.target.value]);
    fields();schedule(180);
 };
 $('params').onsubmit=e=>e.preventDefault();
 for(const t of [25,35])btn(t,()=>{write({Ta:t});schedule(0)});
 btn('reset',()=>{write(defaults);schedule(0)});
 function schedule(delay){
   cancel();busy=true;
   display('status',folder?'Waiting for local RTX…':'Tracing UV and solving heat…');
   root.classList.add('rod-busy');$('export').disabled=true;
   const ticket=seq;
   timer=setTimeout(async()=>{
     try{
       const params=read();
       if(folder){
         const target=folder;
         const job=chain.catch(()=>{}).then(()=>ticket===seq?cuda(target,params,ticket):null);
         chain=job;
         const r=await job;
         if(ticket===seq&&r)accept(r);
       }else{
         worker=new Worker(new URL('./rod_worker.js',import.meta.url),{type:'module'});
         worker.onmessage=({data})=>{
           if(ticket!==seq)return;
           worker.terminate();worker=null;
           try{if(data.error)throw Error(data.error);accept(data.result)}catch(e){failure(e)}
         };
         worker.onerror=e=>{if(ticket===seq)failure(Error(e.message||'Could not load the calculation worker.'))};
         worker.postMessage(params);
       }
     }catch(e){if(seq===ticket)failure(e)}
   },delay);
 }
 function failure(e){
   busy=false;display('status',e.message+(result?' · Values shown are from the last valid run.':''));
 }
 function accept(r){
   const fit=!result||['sink','span','depth','height','L','deg','inset','base'].some(k=>r.d[k]!==result.d[k]);
   result=r;busy=false;frame=result.hist.length-1;
   $('frame').max=frame;root.classList.remove('rod-busy');$('export').disabled=false;
   display('status',r.info.device+' · '+(2**r.d.rays).toLocaleString('en-US')+' rays · '+r.info.nodes+' cells / half bar'+(view?'':' · WebGL unavailable'));
   draw(fit);metrics();
   if(assembly&&goal!==progress)motion(goal);
 }
 async function cuda(dir,params,ticket){
   const token=crypto.randomUUID(),file=await dir.getFileHandle('input.json',{create:true});
   const stream=await file.createWritable();
   await stream.write(JSON.stringify({token,params}));await stream.close();
   for(let j=0;j<450&&ticket===seq;j++){
     await sleep(200);
     let data;
     try{data=await (await dir.getFileHandle('output.json')).getFile()}catch{continue}
     if(!(await data.slice(0,120).text()).includes(token))continue;
     const packet=JSON.parse(await data.text());if(packet.token!==token)continue;
     const r=packet.result;if(r.error)throw Error(r.error);
     r.values=new Float32Array(Uint8Array.from(atob(r.temp),c=>c.charCodeAt(0)).buffer);
     delete r.temp;
     r.op.eta40=r.op.along.slice(5,45).reduce((a,b)=>a+b,0);
     return r;
   }
   throw Error('RTX timeout. Check Start-Offline or disconnect to use the browser.');
 }
 btn('connect',async()=>{
   if(folder){folder=null;display('connect','Connect local RTX');schedule(0);return}
   try{
     if(!window.showDirectoryPicker)throw Error('Use Chrome or Edge on HTTPS for the local RTX folder.');
     const dir=await window.showDirectoryPicker({mode:'readwrite'});
     const marker=await (await dir.getFileHandle('KinoCam-R2.txt')).getFile();
     if(!unlocked||!active)return;
     if(!((await marker.text()).startsWith('KinoCam GPU link')))throw Error('Choose the GPU-link folder from the local solver.');
     folder=dir;display('connect','Disconnect RTX');schedule(0);
   }catch(e){if(e.name!=='AbortError')display('status',e.name==='NotFoundError'?'Select GPU-link after starting Start-Offline.cmd.':e.message)}
 });
 btn('export',()=>{
   if(!result||busy)return;
   const data=JSON.stringify({...result,values:Array.from(result.values)});
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:'application/json'}));
   a.download='KinoCam-Nichia-run.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
 });
 function draw(fit=false){
   if(!result||!active)return;
   const heat=mode==='thermal';
   let isolate=+$('only').value;
   if(isolate===1&&result.d.sink==='eff')isolate=6;
   if(view){
     view.draw(result,heat?'heat':'light',{single:$('one').checked||assembly,assembly,
       rays:$('lines').checked&&!assembly,camera:false,isolate},fit);
     if(assembly){
       if(fit)view.explode(8,true);
       view.explode(progress);
     }
     clip();
   }
   update();
 }
 function metrics(){
   const {op:o,d,hist,info}=result,st=hist.at(-1);
   const [camera,metal,rod]=envelope(d),alert=[];
   if(camera<.3||metal<3.5||rod<7.5)alert.push('Check camera / flour clearance');
   if(d.sink==='eff')alert.push('Photo estimate · hardware and shadows unverified');
   else if(d.base<10)alert.push('Check tap depth before machining');
   if(st[5]>=130)alert.push('Junction ≥130 °C · outside rating');
   else if(st[5]>85)alert.push('Junction >85 °C design target');
   if(st[3]>90)alert.push('Glass >90 °C · verify limits');
   display('warning',alert.join('  /  '));
   $('powers').innerHTML=kv('Steady · per bar',d.n+' LEDs')+kv('Electrical',num(st[7],2)+' W')+
     kv('Emitted UV',num(st[8],2)+' W')+kv('Retained heat',num(st[9],2)+' W')+kv('Hot junction',num(st[5])+' °C')+kv('ZWB2 peak',num(st[3])+' °C');
   $('contact').innerHTML=kv('Pasted area',num(info.contact,0)+' mm²')+kv('Board coverage',num(info.contact*100/1728)+'%')+
     kv('Interface drop',num(info.interfaceDrop,2)+' K')+kv('Sink peak',num(st[1])+' °C')+
     kv('Inner junction',num(result.led.at(-1)[Math.ceil(d.n/2)])+' °C')+kv('Outer junction',num(st[6])+' °C');
   $('budget').innerHTML=kv('Camera margin',num(camera,2)+' mm')+kv('Lowest metal',num(metal,2)+' mm')+kv('Rod clearance',num(rod,2)+' mm')+
     kv('Rod axis above mean flour',num((d.L-4-d.g)*Math.cos(d.deg*Math.PI/180))+' mm')+
     (o.admitted==null?'':kv('Admitted',pct(o.admitted))+kv('After glass aperture',pct(o.glass))+kv('Reaches rod',pct(o.atRod)))+
     kv('Absorbed in glass',pct(o.absorb))+kv('Exiting beam',pct(o.exit))+kv('50 × 4 mm line',pct(o.eta))+
     kv('40 × 4 mm line',pct(o.eta40))+kv('FWHM across',num(o.width,2)+' mm')+kv('50 mm min / max',pct(o.u50));
   const short=Number(belt())<=45,key=short?2:1;
   const sorted=[...refs,['Ø8 live · ZWB2',o.eta,o.eta40]].sort((a,b)=>b[key]-a[key]);
   $('compare').innerHTML=kv('UV on line',(short?40:50)+' × 4 mm')+sorted.map(r=>`<div class="rod-rank ${r[0].startsWith('Ø8')?'rod-highlight':''}">${kv(r[0],pct(r[key]))}<i style="width:${100*r[key]/sorted[0][key]}%"></i></div>`).join('');
 }
 function update(){
   if(!result)return;
   const {hist,op,d}=result,heat=mode==='thermal',t=hist[heat?frame:hist.length-1];
   const power=2*t[8]*op.eta;
   const facts=heat?[['Junction',t[5]],['Board',t[2]],['ZWB2',t[3]],['Sink',t[1]]].map(([k,v])=>[k,num(v)+' °C']):
     [['50 × 4 mm',num(power,2)+' W'],['Mean',num(power/2,2)+' W/cm²'],['UV on line',pct(op.eta)],['FWHM',num(op.width,2)+' mm']];
   $('kpi').innerHTML=facts.map(([k,v])=>`<div>${k}<strong>${v}</strong></div>`).join('');
   $('frame').value=frame;display('clock',t[0]<0?'Steady':t[0]<60?num(t[0])+' s':num(t[0]/60)+' min');
   if(heat)view?.paint(frame);
   const ctx=$('chart').getContext('2d'),w=640,h=152;
   ctx.clearRect(0,0,w,h);
   if(!heat){
     display('plot-label','Irradiance · 64 × 24 mm  /  white box 50 × 4');
     const max=Math.max(1e-12,...op.im.flat());
     for(let i=0;i<128;i++)for(let j=0;j<96;j++){
       const rgb=palette(op.im[i][j]/max);
       ctx.fillStyle='rgb('+rgb.join(',')+')';ctx.fillRect(i*5,Math.round((95-j)*h/96),5,2);
     }
     ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.setLineDash([7,5]);ctx.strokeRect(70,40*h/96,500,16*h/96);ctx.setLineDash([]);
   }else{
     $('plot-label').innerHTML='<span style="color:#fb705d">Junction</span> · <span style="color:#b49aff">Glass</span> · <span style="color:#69cbc2">Sink</span> / 0–120 min';
     const peak=Math.max(...hist.at(-1).slice(1,6),d.Ta+5);
     const py=v=>h-5-(h-10)*(v-d.Ta)/(peak-d.Ta);
     ctx.lineWidth=1;ctx.strokeStyle='#494955';
     for(let x=0;x<w;x+=w/4){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke()}
     for(let [i,col] of [[1,'#69cbc2'],[3,'#b49aff'],[5,'#fb705d']]){
       ctx.strokeStyle=col;ctx.lineWidth=3;ctx.beginPath();
       for(let row of hist.slice(0,-1))ctx.lineTo(row[0]*w/7200,py(row[i]));
       ctx.stroke();
     }
     const x=t[0]<0?w-1:t[0]*w/7200;
     ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();
   }
 }
 function stopHeat(){clearInterval(playID);playID=0;display('play','Play heat')}
 btn('play',()=>{
   if(!result||busy)return;
   if(playID)return stopHeat();
   if(frame>=result.hist.length-2)frame=0;
   display('play','Pause');
   update();
   playID=setInterval(()=>{frame++;update();if(frame>=result.hist.length-1)stopHeat()},160);
 });
 $('frame').oninput=()=>{stopHeat();frame=+$('frame').value;update()};
 btn('steady',()=>{if(result){stopHeat();frame=result.hist.length-1;update()}});
 function toolbars(){
   pressed('section',slice);pressed('assembly',assembly);
   $('tools').hidden=!slice&&!assembly;$('slicer').hidden=!slice;$('motion').hidden=!assembly;
 }
 function clip(reset=false){
   const axis=$('axis').value,depth=$('depth'),d=result?.d||defaults;
   const lim=axis==='x'?Math.max(110,d.span/2+3):d.L+d.base+d.height+90;
   depth.min=-lim;depth.max=lim;
   if(reset)depth.value=axis==='y'?d.L*Math.cos(d.deg*Math.PI/180):axis==='z'?d.L*Math.sin(d.deg*Math.PI/180):0;
   display('mm',num(+depth.value)+' mm');
   view?.section(slice?axis:'off',+depth.value,$('flip').checked?-1:1,$('guide').checked);
 }
 btn('section',()=>request(()=>{
   if(!active)open('optics');
   slice=!slice;toolbars();clip(true);
 }));
 btn('stop-cut',()=>{slice=false;toolbars();clip()});
 for(let id of ['axis','depth','guide','flip'])$(id).oninput=()=>clip(id==='axis');
 const steps=['Assembled','Clamp screws','Rear heatsink','Thermal interface','LED board','Compliant strips','ZWB2 filter','End retainers','Fused silica rod'];
 function stepTo(p){
   progress=Math.max(0,Math.min(8,p));$('progress').value=progress;view?.explode(progress);
   const j=goal<progress?Math.ceil(progress):Math.min(8,Math.floor(progress)+1);
   let label=progress===0?'Assembled':progress===8?'Exploded':(goal<progress?'Fit ':'Remove ')+steps[j];
   if(result?.d.sink==='eff')label+=' · extrusion concept only';
   display('step',num(progress,1)+' / 8   ·   '+label);
 }
 function stopMotion(){
   cancelAnimationFrame(raf);raf=0;
   display('run-build',progress===8?'Assemble':progress===0?'Explode':'Resume');
 }
 function motion(to){
   stopMotion();goal=to;
   if(!result||busy||!assembly)return;
   const from=progress,start=performance.now(),duration=Math.max(250,Math.abs(to-from)*920);
   display('run-build','Pause');
   function tick(now){
     const u=Math.min(1,(now-start)/duration);
     stepTo(from+(to-from)*u);
     if(u<1)raf=requestAnimationFrame(tick);else stopMotion();
   }
   raf=requestAnimationFrame(tick);
 }
 function closeBuild(redraw=true){
   if(!assembly)return;
   stopMotion();assembly=false;progress=0;$('one').checked=priorSingle;toolsForPage();
   if(redraw)draw(true);
 }
 function startBuild(){
   request(()=>{
     if(!active||mode==='thermal')open('optics');
     if(assembly){motion(progress===8?0:8);return}
     priorSingle=$('one').checked;$('one').checked=true;
     assembly=true;progress=0;goal=8;
     if(slice){slice=false;clip()}
     toolsForPage();draw(true);
     if(window.matchMedia('(prefers-reduced-motion: reduce)').matches){stepTo(8);stopMotion()}else motion(8);
   });
 }
 btn('assembly',startBuild);btn('show-build',startBuild);btn('stop-build',()=>closeBuild());
 btn('run-build',()=>raf?stopMotion():motion(progress===8?0:progress===0?8:goal===progress?(goal===0?8:0):goal));
 btn('assemble',()=>motion(0));btn('next',()=>motion(Math.min(8,Math.floor(progress)+1)));
 btn('back',()=>motion(Math.max(0,Math.ceil(progress)-1)));
 $('progress').oninput=()=>{stopMotion();stepTo(+$('progress').value);stopMotion()};
 return {syncTab,camera,lock,request,isUnlocked:()=>unlocked};
}
