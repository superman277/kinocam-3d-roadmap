/**
 * Geometric push-broom preview on a flat test card. Integrate the projected slit
 * and the distance travelled during exposure as two successive box filters.
 * Using their sum as a single box would overestimate blur. A periodic second
 * integral keeps the work bounded even for exposures spanning many cards.
 */
function integrateCard(card) {
  const {width:w, height:h} = card.canvas;
  const pixels=card.pixels;
  const stride=h+1, sum=new Float64Array(w*stride), twice=new Float64Array(w*stride);
  for (let x=0; x<w; x++) for(let y=0, i=x*stride; y<h; y++,i++) {
    const k=4*(y*w+x);
    sum[i+1]=sum[i]+.213*pixels[k]+.715*pixels[k+1]+.072*pixels[k+2];
    twice[i+1]=twice[i]+.5*(sum[i]+sum[i+1]);
  }
  function integral(base,y) {
    const k=Math.floor(y/h), r=y-k*h, j=Math.floor(r), f=r-j, i=base+j;
    return k*twice[base+h]+(k*(k-1)*.5*h+k*r)*sum[base+h]+twice[i]+
      f*(sum[i]+.5*f*(sum[i+1]-sum[i]));
  }
  return (x,y,a,b) => {
    const base=x*stride;
    return (integral(base,y+a+b)-integral(base,y+a-b)-
            integral(base,y-a+b)+integral(base,y-a-b))/(4*a*b);
  };
}

export function createScanPreview(library, getMetrics) {
  const byId=id=>document.getElementById(id);
  const panel=byId('scan-preview'), toggle=byId('scan-toggle'), choice=byId('scan-target');
  const canvas=byId('scan-image'), ctx=canvas.getContext('2d',{alpha:false}), channel=byId('scan-channel');
  const {width:w,height:h}=canvas, img=ctx.createImageData(w,h);
  const calm=matchMedia('(prefers-reduced-motion: reduce)');
  let card, sample, frame=0, drawn=1, linePx=1;             // drawn: share of the picture that is already written
  /** The picture is written line by line, as the camera takes it. Only after opening or with a new target. */
  function write() {
    const at=Math.min(h,Math.ceil(drawn*h/linePx)*linePx);
    if(at<h){ctx.fillStyle='#181b20';ctx.fillRect(0,0,w,h);}
    ctx.putImageData(img,0,0,0,0,w,at);
    if(at<h){ctx.fillStyle='rgba(157,134,255,.35)';ctx.fillRect(0,at-9,w,9);ctx.fillStyle='#cfc4ff';ctx.fillRect(0,at-2,w,3);}
  }
  function scan() {
    if(calm.matches){drawn=1;return;}
    drawn=0;
    const start=performance.now();
    const step=now=>{
      if(panel.hidden){drawn=1;return;}
      drawn=Math.min(1,Math.max(0,(now-start)/900));
      if(sample)write();
      if(drawn<1)requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const fmt=v=>v<1 ? (1000*v).toLocaleString('en-US',{maximumSignificantDigits:4})+' µm' : v.toFixed(2)+' mm';
  function paint() {
    frame=0;
    if(panel.hidden)return;
    const m=getMetrics(), fov=m.fov_x_mm, height=fov*h/w;
    const source=library.getPreview ? library.getPreview(choice.value) : library.get(choice.value);
    if(!source)return;
    if(source!==card){card=source;sample=integrateCard(card);}
    channel.hidden=m.phase!==2;
    const single=m.phase===2 && channel.value==='single';
    const pitch=m.step_mm*(single?4:1), dx=fov/w, scale=card.pxPerMm;
    const halfTileX=card.sizeMM[0]/2, center=card.sizeMM[1]/2;
    const a=m.dy_slit_mm*scale/2, b=Math.max(.0001,m.dy_mm*scale/2);
    const half=m.belt_width_mm/2, gap=pitch-m.dy_eff_mm;
    const cw=card.canvas.width;
    // Exact horizontal pixel span [x0, x1] in card texels for each across-belt sensor pixel.
    const colX0=new Float32Array(w), colX1=new Float32Array(w);
    for(let i=0;i<w;i++){
      const xc=(i+.5)*dx-fov/2;
      if(Math.abs(xc)>half){ colX0[i]=-1; continue; }
      colX0[i]=Math.max(0,Math.min(cw,(xc-dx/2+halfTileX)*scale));
      colX1[i]=Math.max(colX0[i]+1e-4,Math.min(cw,(xc+dx/2+halfTileX)*scale));
    }
    let last=NaN;
    for(let j=0;j<h;j++) {
      const offset=(j+.5-h/2)*dx, line=Math.round(offset/pitch), y=line*pitch;
      const miss=gap>0 && Math.abs(offset-y)>m.dy_eff_mm/2;
      const key=miss?Infinity:line, row=j*w*4;
      if(key===last){img.data.copyWithin(row,row-4*w,row);continue;}
      last=key;
      const yc=(center+y)*scale;
      for(let x=0,i=row;x<w;x++,i+=4){
        const x0=colX0[x];
        if(x0<0 || miss) {
          img.data[i]=x0<0?22:142;img.data[i+1]=28;img.data[i+2]=36;
        } else {
          const x1=colX1[x];
          const c0=Math.max(0,Math.min(cw-1,Math.floor(x0)));
          const c1=Math.max(c0,Math.min(cw-1,Math.floor(x1-1e-6)));
          let v;
          if(c0===c1){
            v=sample(c0,yc,a,b);
          } else {
            let acc=0, ws=0;
            for(let c=c0;c<=c1;c++){
              const wt=Math.min(c+1,x1)-Math.max(c,x0);
              if(wt>0){ acc+=wt*sample(c,yc,a,b); ws+=wt; }
            }
            v=ws>0?acc/ws:sample(c0,yc,a,b);
          }
          img.data[i]=img.data[i+1]=img.data[i+2]=v;
        }
        img.data[i+3]=255;
      }
    }
    linePx=Math.max(1,pitch/dx);
    write();
    byId('scan-dx').textContent=fmt(m.dx_mm);
    byId('scan-dy').textContent=fmt(pitch);
    byId('scan-fovx').textContent=fmt(fov);
    byId('scan-fovy').textContent=fmt(height);
    const plain=document.documentElement.dataset.mode!=='advanced';
    byId('scan-caption').textContent=(1/m.period_s/(single?4:1)).toFixed(1)+(plain?' lines per second':' lines/s · '+fmt(m.dy_eff_mm)+' footprint')+
      (gap>0?plain?' · red: not seen by any line':' · red = unsampled':'');
  }
  function update(){if(!panel.hidden && !frame)frame=requestAnimationFrame(paint);}
  function show(on) {
    panel.hidden=!on;
    if(on)panel.classList.remove('is-min');
    toggle.setAttribute('aria-expanded',String(on));
    toggle.textContent=on?'Hide line scan preview':'Open line scan preview ↗';
    if(on){update();scan();}
    else {card=sample=null;toggle.focus({preventScroll:true});}
  }
  toggle.addEventListener('click',()=>show(panel.hidden));
  byId('scan-fold')?.addEventListener('click',()=>{
    panel.classList.toggle('is-min');
    if(!panel.classList.contains('is-min'))update();
  });
  byId('scan-close').addEventListener('click',()=>show(false));
  choice.addEventListener('change',()=>{update();scan();}); channel.addEventListener('change',update);
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();show(false);}});
  /** Follows the target on the belt. */
  function choose(id) {
    if(choice.value===id || !choice.querySelector(`[value="${id}"]`))return;
    choice.value=id;
    if(!panel.hidden){update();scan();}
  }
  return {update,choose};
}
