import {LEDS} from './lens_config.js';
import {GLASS} from './optics_core.js';
import {firstNm,stepNm,bands} from './flour_spectrum.js';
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

const referenceMs=25.723, ceiling=255;
const peakOf=col=>bands.reduce((best,pair,i)=>pair[col]>bands[best][col]?i:best,0);
const meanPeak=peakOf(0),upperPeak=peakOf(1);
const nm=i=>firstNm+stepNm*i;

// Scale the anonymous mean and brightest zone separately. Once a zone clips,
// the aggregate spectrum cannot reconstruct the true clipped nine-zone mean.
export function cameraCounts(E,exposureMs,distance=20){
  const excitation=E/referenceE(distance);
  const clipMs=excitation>0?referenceMs*ceiling/(excitation*bands[upperPeak][1]):Infinity;
  const scale=excitation*exposureMs/referenceMs;
  const samples=bands.map(([mean,high],i)=>{
    const clipped=exposureMs>=clipMs && (i===upperPeak||high*scale>=ceiling);
    return {mean:clipped?null:mean*scale, high:clipped?ceiling:high*scale,clipped};
  });
  return {samples,clipMs,clipped:exposureMs>=clipMs,peak:samples[upperPeak].high};
}

export function fluorescence(fitCanvas, {onVisibilityChange = null} = {}) {
  const $=id=>document.getElementById(id);
  const win=$('fl-window'), btn=$('btn-fl'), map=$('lab-map-window');
  const chart=$('fl-chart'),distance=$('fl-distance');
  const slider=$('fl-exposure'),time=$('fl-time'),marker=$('fl-limit');
  const end=bands.length-1, min=Number(time.min),max=Number(time.max);
  const position=ms=>Math.log10(ms/min)*1000;
  let E=null, index=null, left=0, width=0, exposure=referenceMs, plain=true, chosen=false;      // plain: shares of the camera's range for clients, 8-bit counts in Advanced
  const share=v=>(v/2.55).toFixed(0)+' %';
  function setExposure(ms,typing=false){
    exposure=Math.min(max,Math.max(min,ms));
    if(!typing)time.value=String(exposure);
    slider.value=String(Math.round(position(exposure)));
    slider.style.setProperty('--fill',slider.value/40+'%');
    slider.setAttribute('aria-valuetext',exposure+' milliseconds');
    draw();
  }
  /** Where the window starts: with the exposure of the measurement, for clients with the longest one that the camera can take. */
  function start(){
    chosen=false;
    const {clipMs}=cameraCounts(E??0,referenceMs,20);
    setExposure(plain&&clipMs<referenceMs?Number((clipMs*.9).toPrecision(2)):referenceMs);
  }
  slider.oninput=()=>{chosen=true;setExposure(Number((min*10**(Number(slider.value)/1000)).toFixed(3)))};
  time.oninput=()=>{chosen=true;if(time.value && time.validity.valid)setExposure(time.valueAsNumber,true)};
  time.onchange=()=>setExposure(Number.isFinite(time.valueAsNumber)?time.valueAsNumber:exposure);
  time.onkeydown=e=>{if(e.key==='Enter')time.blur()};
  $('fl-reset').onclick=start;
  const floating=makeFloatingWindow(win,{id:'b01-fl',defaultAnchor:'top-right',
    minWidth:322,minHeight:268,onResize:draw});
  function dock(){
    if(win.hidden||win.classList.contains('is-floated'))return;
    const stage=win.parentElement;
    if(!stage.clientWidth)return;
    const space=map.offsetTop-58;
    win.style.width=Math.min(stage.clientWidth-16,Math.max(354,map.offsetWidth))+'px';
    win.style.left=Math.max(8,map.offsetLeft+map.offsetWidth-win.offsetWidth)+'px';
    // At short viewport heights the active window overlaps the map.
    win.style.top=Math.max(8,map.offsetTop-win.offsetHeight-8)+'px';
    win.style.setProperty('--plot-h',Math.max(82,Math.min(185,space-(document.body.classList.contains('client')?177:210)))+'px');
  }
  new ResizeObserver(()=>{dock();draw()}).observe(map);
  new MutationObserver(dock).observe(map,{attributes:true,attributeFilter:['style','class']});
  new ResizeObserver(()=>{dock();onVisibilityChange?.(!win.hidden)}).observe(win.parentElement);      // another window size: back to its place above the map
  new ResizeObserver(()=>{dock();draw()}).observe(win);
  function open(on){
    win.hidden=!on;
    if(on)win.classList.remove('is-min');
    btn.setAttribute('aria-expanded',String(on));
    onVisibilityChange?.(on && !win.classList.contains('is-min'));
    if(on){dock();floating.sync();floating.raise();draw()}
  }
  btn.onclick=()=>open(win.hidden);
  $('btn-fl-min')?.addEventListener('click',()=>{
    win.classList.toggle('is-min');
    onVisibilityChange?.(!win.hidden && !win.classList.contains('is-min'));
    if(!win.classList.contains('is-min')){dock();draw()}
  });
  $('fl-close').onclick=()=>{open(false);btn.focus()};
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!win.hidden)open(false)});
  distance.oninput=()=>{if(distance.value&&distance.validity.valid)draw()};
  distance.onchange=()=>{if(!distance.value||!distance.validity.valid)distance.value=20;draw()};
  chart.onpointermove=e=>{
    index=Math.round(end*Math.max(0,Math.min(1,(e.offsetX-left)/width)));
    draw();
  };
  chart.onpointerleave=()=>{index=null;draw()};
  chart.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();index=Math.max(0,Math.min(end,(index??meanPeak)+(e.key==='ArrowRight'?1:-1)));draw();
  };
  function draw(){
    if(win.hidden||!chart.clientWidth)return;
    chart.style.height='';
    const {ctx,W,H}=fitCanvas(chart,chart.clientHeight);
    chart.style.height='';
    const d=distance.value&&distance.validity.valid?distance.valueAsNumber:20;
    const {samples,clipped,peak,clipMs}=cameraCounts(E??0,exposure,d);
    win.classList.toggle('is-clipped',clipped);
    const precision=clipMs<1?3:clipMs<100?2:1;
    const clipLabel=Number.isFinite(clipMs)?'≈ '+clipMs.toFixed(precision)+' ms':'—';
    $('fl-peak').title='Estimated peak across all wavelengths and zone averages, 8-bit camera';
    $('fl-peak').textContent=E==null?'…':clipped?plain?'Too bright for the camera':'Clipping · 255 counts':'Peak '+(plain?share(peak):peak.toFixed(1)+' counts');
    $('fl-clip').textContent=E==null?'Updating…':(plain?'Too bright from ':'First zone clips ')+clipLabel;
    $('fl-clip').title='Estimated exposure at the 8-bit limit. Individual pixels may clip sooner.';
    marker.hidden=clipMs>max||clipMs<min;
    if(!marker.hidden)marker.style.left='calc(7px + (100% - 14px) * '+(position(clipMs)/4000)+')';
    const current=index??(clipped?upperPeak:meanPeak), sample=samples[current];
    $('fl-readout').textContent=E==null?'':plain?nm(current)+' nm · '+(sample.clipped?'too bright for the camera':share(sample.mean)+' of what the camera can take, brightest zone '+share(sample.high)):nm(current)+' nm · '+(sample.clipped?
      'Zone clipped at 255 counts':sample.mean.toFixed(1)+' mean · '+sample.high.toFixed(1)+' max')+
      ' · '+bands[current][0].toFixed(1)+' ref.';
    if($('fl-note'))$('fl-note').textContent='';
    $('fl-base').title='Filtered, 25.723 ms, nine-zone mean at 0 dB';
    $('fl-high').title='Highest of nine zone averages at each wavelength. Individual pixels may saturate earlier.';
    $('fl-mean').title='Predicted mean counts. Omitted where the brightest zone clips.';
    if(E==null)return;
    left=30; width=W-left-14;
    const x=i=>left+width*i/end, y=v=>H-20-(H-30)*v/ceiling;
    ctx.font='10px "Segoe UI",sans-serif';
    ctx.textAlign='right';
    for(const v of (H<110?[0,128,255]:[0,64,128,192,255])){
      ctx.fillStyle=v===255?'#ffc172':'#b8bfcc';
      ctx.fillText(plain?Math.round(v/2.55)+'%':v,left-5,y(v)+3);
      ctx.strokeStyle=v===255?'#815642':'#30323a';
      ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(W-13,y(v));ctx.stroke();
    }
    ctx.fillStyle='#b8bfcc';ctx.textAlign='center';
    for(let n=400;n<680;n+=W>335?40:70)ctx.fillText(String(n),x((n-firstNm)/stepNm),H-6);
    ctx.textAlign='right';ctx.fillText('680 nm',W-2,H-6);
    // Mark every saturated wavelength, including disjoint bands.
    for(let i=0;i<=end;i++){
      if(!samples[i].clipped)continue;
      const start=i;
      while(i<end&&samples[i+1].clipped)i++;
      const l=x(Math.max(0,start-.5)),w=x(Math.min(end,i+.5))-l;
      ctx.fillStyle='#ff805522';ctx.fillRect(l,y(255),w,y(0)-y(255));
      ctx.fillStyle='#ff9069';ctx.fillRect(l,y(255)-2,w,4);
    }
    function curve(value,color,dash=[]){
      ctx.beginPath();
      let moving=false;
      samples.forEach((s,i)=>{
        const v=value(s,i);
        if(v===null){moving=false;return}
        if(moving)ctx.lineTo(x(i),y(v));else ctx.moveTo(x(i),y(v));
        moving=true;
      });
      ctx.strokeStyle=color;ctx.lineWidth=dash.length?1.3:1.75;
      ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
    }
    curve(s=>s.high,'#ffc172');
    curve(s=>s.mean,'#8de6ed');
    curve((_,i)=>bands[i][0],'#cea5fd',[4,3]);
    ctx.fillStyle='#e2ffff';ctx.beginPath();
    ctx.arc(x(current),y(sample.mean??sample.high),3,0,2*Math.PI);ctx.fill();
    chart.setAttribute('aria-label','Predicted camera counts from 400 to 680 nm. '+
      $('fl-peak').textContent+'. '+$('fl-readout').textContent);
  }
  setExposure(referenceMs);
  return {
    sync(uv,irradiance,advanced){
      $('fl-action').hidden=!uv;
      if(!advanced)distance.value=20;
      const other=plain!==!advanced;plain=!advanced;
      E=irradiance;
      if(other||(plain&&!chosen&&E!=null))start();
      if(!uv)open(false);
      else {dock();draw()}
    },
    close:()=>open(false)
  };
}
