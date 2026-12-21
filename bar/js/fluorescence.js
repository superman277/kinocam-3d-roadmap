import {LEDS} from './lens_config.js';
import {GLASS} from './optics_core.js';
import {firstNm,stepNm,spectrum} from './flour_spectrum.js';
import {makeFloatingWindow} from './floating_windows.js';

// Assume the single bare emitter points at the sample centre. The ruler
// photographs suggest ~20 mm slant distance and ~50° incidence from normal.
// This is the 1 mm lab filter. Line irradiance already includes the head optics.
export function referenceE(distance) {
  const {n,tau1}=GLASS.zwb2;
  const transmission=tau1*(1-((n-1)/(n+1))**2)**2;
  return LEDS.nichia.pOpt(1.2,25)*transmission*Math.cos(50*Math.PI/180)/
    (Math.PI*(distance/10)**2);
}

export function fluorescence(fitCanvas) {
  const $=id=>document.getElementById(id);
  const win=$('fl-window'), btn=$('btn-fl'), map=$('lab-map-window');
  const chart=$('fl-chart'),distance=$('fl-distance');
  const peak=spectrum.indexOf(Math.max(...spectrum)),end=spectrum.length-1;
  let E=null, index=peak, left=0, width=0;
  const floating=makeFloatingWindow(win,{id:'b01-fl',defaultAnchor:'top-right',
    minWidth:275,minHeight:205,onResize:draw});
  function dock(){
    if(win.hidden||win.classList.contains('is-floated'))return;
    const stage=win.parentElement;
    if(!stage.clientWidth)return;
    const space=map.offsetTop-58;
    win.style.width=Math.min(stage.clientWidth-16,Math.max(318,map.offsetWidth))+'px';
    win.style.left=Math.max(8,map.offsetLeft+map.offsetWidth-win.offsetWidth)+'px';
    // At short viewport heights the active window overlaps the map.
    win.style.top=Math.max(8,map.offsetTop-win.offsetHeight-8)+'px';
    win.style.setProperty('--plot-h',Math.max(88,Math.min(155,space-(document.body.classList.contains('client')?125:162)))+'px');
  }
  new ResizeObserver(()=>{dock();draw()}).observe(map);
  new MutationObserver(dock).observe(map,{attributes:true,attributeFilter:['style','class']});
  new ResizeObserver(dock).observe(win);
  function open(on){
    win.hidden=!on;
    btn.setAttribute('aria-expanded',String(on));
    if(on){dock();floating.sync();floating.raise();draw()}
  }
  btn.onclick=()=>open(win.hidden);
  $('fl-close').onclick=()=>{open(false);btn.focus()};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!win.hidden)open(false)});
  distance.oninput=()=>{if(distance.value&&distance.validity.valid)draw()};
  distance.onchange=()=>{if(!distance.value||!distance.validity.valid)distance.value=20;draw()};
  chart.onpointermove=e=>{
    index=Math.round(end*Math.max(0,Math.min(1,(e.offsetX-left)/width)));
    draw();
  };
  chart.onpointerleave=()=>{index=peak;draw()};
  chart.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();index=Math.max(0,Math.min(end,index+(e.key==='ArrowRight'?1:-1)));draw();
  };
  function draw(){
    if(win.hidden||!chart.clientWidth)return;
    const {ctx,W,H}=fitCanvas(chart,chart.clientHeight);
    const d=distance.valueAsNumber||20;
    const ratio=E/referenceE(d);
    const nm=i=>firstNm+stepNm*i;
    const fmt=v=>v.toFixed(2);
    $('fl-ratio').textContent=E==null?'…':fmt(ratio)+'×';
    $('fl-line').textContent=E==null?'Updating…':'Line · '+fmt(E)+' W/cm²';
    $('fl-readout').textContent=E==null?'':nm(index)+' nm   ·   '+fmt(spectrum[index]*ratio)+' predicted   /   '+fmt(spectrum[index])+' ref.';
    $('fl-note').textContent='Linear estimate · ZWB2 1 mm · '+(d===20?'≈':'')+d+' mm'+
      (d===20&&E!=null?' · '+fmt(E/referenceE(15))+'–'+fmt(E/referenceE(25))+'× at 15–25 mm':'');
    if(E==null)return;
    const yMax=Math.max(1,ratio)*1.12;
    left=30; width=W-left-14;
    const x=i=>left+width*i/end, y=v=>H-22-(H-30)*v/yMax;
    ctx.font='10px "Segoe UI",sans-serif';ctx.fillStyle='#b8bfcc';
    ctx.textAlign='right';
    for(let i=0;i<3;i++){
      const v=i*yMax/2.24;
      ctx.fillText(v.toFixed(1),left-5,y(v)+3);
      ctx.strokeStyle='#30323a';ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(W-13,y(v));ctx.stroke();
    }
    ctx.textAlign='center';
    for(let n=400;n<680;n+=W>295?40:70)ctx.fillText(String(n),x((n-firstNm)/stepNm),H-6);
    ctx.textAlign='right';ctx.fillText('680 nm',W-2,H-6);
    function curve(scale,color,dash=[]){
      ctx.beginPath();
      spectrum.forEach((v,i)=>ctx.lineTo(x(i),y(v*scale)));
      ctx.strokeStyle=color;ctx.lineWidth=dash.length?1.4:2;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
    }
    curve(ratio,'#8de6ed');
    ctx.lineTo(x(end),y(0));ctx.lineTo(left,y(0));ctx.closePath();
    const g=ctx.createLinearGradient(0,0,0,H);
    g.addColorStop(0,'#52d3ff50');g.addColorStop(1,'#52d3ff03');
    ctx.fillStyle=g;ctx.fill();
    curve(1,'#cea5fd',[4,3]);
    ctx.fillStyle='#e2ffff';ctx.beginPath();ctx.arc(x(index),y(spectrum[index]*ratio),3,0,2*Math.PI);ctx.fill();
    chart.setAttribute('aria-label','Relative fluorescence, wavelength in nm. Peak at '+nm(peak)+' nm, '+fmt(ratio)+' times reference.');
  }
  return {
    sync(uv,irradiance,advanced){
      $('fl-action').hidden=!uv;
      if(!advanced)distance.value=20;
      E=irradiance;
      if(!uv)open(false);
      else {dock();draw()}
    },
    close:()=>open(false)
  };
}
