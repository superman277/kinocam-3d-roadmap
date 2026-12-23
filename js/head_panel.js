// Keep the existing presentation PIN independent from the optical study.
export function createHeadPanel({setAdvancedMode,changed,result}){
 const $=s=>document.getElementById('access-'+s),btn=(id,fn)=>$(id).onclick=fn,display=(id,t)=>$(id).textContent=t;
 let pending=null,unlocked=false;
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
 const frame=document.createElement('iframe');
 frame.id='head-panel';frame.title='Light heads';frame.hidden=true;
 document.getElementById('panel-studio').parentElement.appendChild(frame);
 let tab='sleep',ready=false,rig=null;
 const post=()=>{
   if(!ready)return;
   frame.contentWindow.postMessage({kind:'headMode',tab,advanced:unlocked},location.origin);
   if(rig)frame.contentWindow.postMessage({kind:'rigState',rig},location.origin);
   if(studio)frame.contentWindow.postMessage({kind:'studio',settings:studio},location.origin);
   frame.contentWindow.postMessage({kind:'dock',px:dock},location.origin);
 };
 /** The settings of the Studio menu for the light heads too. */
 let studio=null;
 function syncStudio(settings,quick=false){studio=settings;if(ready)frame.contentWindow.postMessage({kind:'studio',settings,quick},location.origin);}
 window.addEventListener('message',e=>{
   if(e.origin!==location.origin||e.source!==frame.contentWindow)return;
   if(e.data?.kind==='barReady'){ready=true;post()}
   if(e.data?.kind==='barDesign')changed(e.data.d);
   if(e.data?.kind==='headResult')result?.(e.data.r);
 });
 /** Loads the light heads, also before their tab is opened. */
 function wake(){if(!frame.hasAttribute('src'))frame.src='bar/index.html?v=box1'}
 /** now: the new view has to be drawn before this returns. */
 function syncTab(t,now=false){
   tab=['thermal','optics'].includes(t)?t:'sleep';
   frame.hidden=tab==='sleep';document.body.classList.toggle('view-head',!frame.hidden);
   if(now&&ready){try{frame.getBoundingClientRect();frame.contentWindow.KinoCamShow(tab,unlocked);return !frame.hidden}catch(e){console.warn('KinoCam: light heads',e)}}
   if(!frame.hidden)wake();
   post();return !frame.hidden
 }
 function syncRig(next){
   rig={...next};
   if(ready)frame.contentWindow.postMessage({kind:'rigState',rig},location.origin);
 }
 function lock(){unlocked=false;pending=null;if($('pin').open)$('pin').close();$('code').value='';post()}
 /** Width in px that the Studio menu covers at the right. */
 let dock=0;function syncDock(px){dock=px;if(ready)frame.contentWindow.postMessage({kind:'dock',px},location.origin);}
 return {frame,wake,syncDock,syncTab,syncRig,syncStudio,post,lock,request,isUnlocked:()=>unlocked,get ready(){return ready}};
}
