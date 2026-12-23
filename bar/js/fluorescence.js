import {firstNm,stepNm,counts} from './flour_spectrum.js';
import {makeFloatingWindow} from './floating_windows.js';

// Calibration of 23 December 2026. The UV on flour in the lab setup was ray traced from
// photographs and checked against the glow of the flour. One count at 450 nm (mean of 440
// to 460 nm) takes 4.83 mW/cm2 at 25 ms and 0 dB, within 15 %. This is the UV that reaches
// the flour, so the filter of the head is already in E.
export const mWPerCount=4.83,referenceMs=25;
const ceiling=255;
const nm=i=>firstNm+stepNm*i;
const near450=counts.filter((_,i)=>nm(i)>=440&&nm(i)<=460);
const at450=near450.reduce((a,b)=>a+b)/near450.length;
const peakBand=counts.indexOf(Math.max(...counts));

/** UV on the flour in W/cm2 that belongs to the reference spectrum. */
export const referenceE=(cal=mWPerCount)=>cal*at450/1000;

/** spread: brightest spot of the light line over its mean, from the light map of the head. */
export function cameraCounts(E,exposureMs,{cal=mWPerCount,spread=1}={}){
  const excitation=E/referenceE(cal);
  const clipMs=excitation>0?referenceMs*ceiling/(excitation*spread*counts[peakBand]):Infinity;
  const scale=excitation*exposureMs/referenceMs;
  const samples=counts.map((c,i)=>{
    const high=c*scale*spread,clipped=exposureMs>=clipMs && (i===peakBand||high>=ceiling);
    return {mean:clipped?null:c*scale, high:clipped?ceiling:high,clipped};
  });
  return {samples,clipMs,clipped:exposureMs>=clipMs,peak:samples[peakBand].high};
}

export function fluorescence(fitCanvas, {onVisibilityChange = null, onMapChange = null} = {}) {
  const $=id=>document.getElementById(id);
  const win=$('fl-window'), btn=$('btn-fl'), map=$('lab-map-window');
  const chart=$('fl-chart'),calInput=$('fl-cal');
  const slider=$('fl-exposure'),time=$('fl-time'),marker=$('fl-limit');
  const end=counts.length-1, min=Number(time.min),max=Number(time.max);
  const position=ms=>Math.log10(ms/min)*1000;
  let E=null, spread=1, index=null, left=0, width=0, exposure=referenceMs, plain=true, chosen=false;      // plain: shares of the camera's range for clients, 8-bit counts in Advanced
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
    const {clipMs}=cameraCounts(E??0,referenceMs,{spread});
    setExposure(plain&&clipMs<referenceMs?Number((clipMs*.9).toPrecision(2)):referenceMs);
  }
  slider.oninput=()=>{chosen=true;setExposure(Number((min*10**(Number(slider.value)/1000)).toFixed(3)))};
  time.oninput=()=>{chosen=true;if(time.value && time.validity.valid)setExposure(time.valueAsNumber,true)};
  time.onchange=()=>setExposure(Number.isFinite(time.valueAsNumber)?time.valueAsNumber:exposure);
  time.onkeydown=e=>{if(e.key==='Enter')time.blur()};
  $('fl-reset').onclick=start;
  const floating=makeFloatingWindow(win,{id:'b01-fl',defaultAnchor:'top-right',
    minWidth:322,minHeight:268,onResize:draw});
  /**
   * Its place: above the light map and below the buttons. On a low stage it goes up beside the buttons, which app.js moves to its left,
   * and the map makes its curves lower, leaves them out or folds up, so that both title bars stay in reach.
   */
  let curvesNow=0, mapNeeds=0, folded=false, keepMap=false;      // folded: by this window, not by the user. keepMap: the user opened it again
  function foldMap(on){folded=on;map.classList.toggle('is-min',on);onVisibilityChange?.(!win.hidden);onMapChange?.()}
  $('btn-map-win-min')?.addEventListener('click',()=>{keepMap||=folded;folded=false});
  function dock(){
    if(win.hidden||win.classList.contains('is-floated'))return;
    const stage=win.parentElement,gap=8,small=82;
    if(!stage.clientWidth)return;
    win.style.width=Math.min(stage.clientWidth-16,Math.max(354,map.offsetWidth))+'px';
    win.style.left=Math.max(gap,map.offsetLeft+map.offsetWidth-win.offsetWidth)+'px';
    const buttons=stage.querySelector('.stage-top-right'),under=Math.max(50,buttons.offsetTop+buttons.offsetHeight+gap),beside=stage.clientWidth-(stage._inset||0)-win.offsetWidth-28>=190;
    const body=win.querySelector('.map-win__body'),highest=beside?gap:under,rest=win.offsetHeight-body.clientHeight+body.scrollHeight-chart.offsetHeight;
    if(!['is-floated','is-resized'].some(c=>map.classList.contains(c))&&(folded||!map.classList.contains('is-min'))){
      if(!folded){const curves=map.querySelector('.rl-prof'),inside=map.querySelector('.map-win__body');mapNeeds=map.offsetHeight-inside.clientHeight+inside.scrollHeight-(curves.offsetHeight?curves.offsetHeight+6:0)}
      const spare=win.classList.contains('is-min')?999:Math.floor(stage.clientHeight-12-mapNeeds-gap-rest-small-highest);      // px that are left for the curves
      if(folded!==(spare<0&&!keepMap))foldMap(!folded);
      const left=Math.min(124,spare-6);
      if(!folded&&left!==curvesNow){curvesNow=left;map.classList.toggle('is-flat',left<56);map.style.setProperty('--curves',Math.max(56,left)+'px');onMapChange?.()}
    }
    const room=map.offsetTop-gap-rest;
    win.style.setProperty('--plot-h',Math.min(185,room-under>=small?room-under:Math.max(small,room-highest))+'px');
    win.style.top=Math.max(highest,map.offsetTop-win.offsetHeight-gap)+'px';
  }
  new ResizeObserver(()=>{dock();draw()}).observe(map);
  new MutationObserver(dock).observe(map,{attributes:true,attributeFilter:['style','class']});
  new ResizeObserver(()=>{dock();onVisibilityChange?.(!win.hidden)}).observe(win.parentElement);      // another window size: back to its place above the map
  new ResizeObserver(()=>{dock();draw()}).observe(win);
  function open(on){
    win.hidden=!on;keepMap=false;
    if(!on&&folded)foldMap(false);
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
  const calOk=()=>calInput.value&&calInput.validity.valid;
  calInput.oninput=()=>{if(calOk())draw()};
  calInput.onchange=()=>{if(!calOk())calInput.value=mWPerCount;draw()};
  chart.onpointermove=e=>{
    index=Math.round(end*Math.max(0,Math.min(1,(e.offsetX-left)/width)));
    draw();
  };
  chart.onpointerleave=()=>{index=null;draw()};
  chart.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();index=Math.max(0,Math.min(end,(index??peakBand)+(e.key==='ArrowRight'?1:-1)));draw();
  };
  function draw(){
    if(win.hidden||!chart.clientWidth)return;
    chart.style.height='';
    const {ctx,W,H}=fitCanvas(chart,chart.clientHeight);
    chart.style.height='';
    const cal=calOk()?calInput.valueAsNumber:mWPerCount;
    const {samples,clipped,peak,clipMs}=cameraCounts(E??0,exposure,{cal,spread});
    win.classList.toggle('is-clipped',clipped);
    const precision=clipMs<1?3:clipMs<100?2:1;
    const clipLabel=Number.isFinite(clipMs)?'≈ '+clipMs.toFixed(precision)+' ms':'—';
    $('fl-peak').title='Estimated peak across all wavelengths at the brightest spot, 8-bit camera';
    $('fl-peak').textContent=E==null?'…':clipped?plain?'Too bright for the camera':'Clipping · 255 counts':'Peak '+(plain?share(peak):peak.toFixed(1)+' counts');
    $('fl-clip').textContent=E==null?'Updating…':(plain?'Too bright from ':'Brightest spot clips ')+clipLabel;
    $('fl-clip').title='Estimated exposure at the 8-bit limit. Individual pixels may clip sooner.';
    marker.hidden=clipMs>max||clipMs<min;
    if(!marker.hidden)marker.style.left='calc(7px + (100% - 14px) * '+(position(clipMs)/4000)+')';
    const current=index??peakBand, sample=samples[current];
    $('fl-readout').textContent=E==null?'':plain?nm(current)+' nm · '+(sample.clipped?'too bright for the camera':share(sample.mean)+' of what the camera can take, brightest spot '+share(sample.high)):nm(current)+' nm · '+(sample.clipped?
      'Brightest spot clipped at 255 counts':sample.mean.toFixed(1)+' mean · '+sample.high.toFixed(1)+' max')+
      ' · '+counts[current].toFixed(1)+' ref.';
    if($('fl-note'))$('fl-note').textContent='';
    $('fl-base').title='Measured on 23 December 2026: filtered, 25 ms, 0 dB, mean of six zones';
    $('fl-high').title='At the brightest spot of the light map. Individual pixels may saturate earlier.';
    $('fl-mean').title='Predicted mean counts. Omitted where the brightest spot clips.';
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
    curve((_,i)=>counts[i],'#cea5fd',[4,3]);
    ctx.fillStyle='#e2ffff';ctx.beginPath();
    ctx.arc(x(current),y(sample.mean??sample.high),3,0,2*Math.PI);ctx.fill();
    chart.setAttribute('aria-label','Predicted camera counts from 400 to 680 nm. '+
      $('fl-peak').textContent+'. '+$('fl-readout').textContent);
  }
  setExposure(referenceMs);
  return {
    sync(uv,irradiance,advanced,brightest=1){
      $('fl-action').hidden=!uv;
      if(!advanced)calInput.value=mWPerCount;
      const other=plain!==!advanced;plain=!advanced;
      E=irradiance;spread=brightest;
      if(other||(plain&&!chosen&&E!=null))start();
      if(!uv)open(false);
      else {dock();draw()}
    },
    close:()=>open(false)
  };
}
