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
  let card, sample, frame=0;
  const fmt=v=>v<1 ? (1000*v).toLocaleString('en-US',{maximumSignificantDigits:4})+' µm' : v.toFixed(2)+' mm';
  function paint() {
    frame=0;
    if(panel.hidden)return;
    const m=getMetrics(), fov=m.fov_x_mm, height=fov*h/w;
    const source=library.get(choice.value);
    if(source!==card){card=source;sample=integrateCard(card);}
    channel.hidden=m.phase!==2;
    const single=m.phase===2 && channel.value==='single';
    const pitch=m.step_mm*(single?4:1), dx=fov/w, scale=card.pxPerMm;
    const center=({star:28,bars:56,colors:50,image:48}[choice.value]??50);
    const a=m.dy_slit_mm*scale/2, b=Math.max(.0001,m.dy_mm*scale/2);
    const half=m.belt_width_mm/2, gap=pitch-m.dy_eff_mm;
    const columns=Int32Array.from({length:w},(_,i)=>{
      const x=(i+.5)*dx-fov/2;
      return Math.abs(x)>half ? -1 : Math.min(card.canvas.width-1,Math.floor((x+25)*scale));
    });
    let last=NaN;
    for(let j=0;j<h;j++) {
      const offset=(j+.5-h/2)*dx, line=Math.round(offset/pitch), y=line*pitch;
      const miss=gap>0 && Math.abs(offset-y)>m.dy_eff_mm/2;
      const key=miss?Infinity:line, row=j*w*4;
      if(key===last){img.data.copyWithin(row,row-4*w,row);continue;}
      last=key;
      for(let x=0,i=row;x<w;x++,i+=4){
        const column=columns[x];
        if(column<0 || miss) {
          img.data[i]=column<0?22:142;img.data[i+1]=28;img.data[i+2]=36;
        } else {
          const v=sample(column,(center+y)*scale,a,b);
          img.data[i]=img.data[i+1]=img.data[i+2]=v;
        }
        img.data[i+3]=255;
      }
    }
    ctx.putImageData(img,0,0);
    byId('scan-dx').textContent=fmt(m.dx_mm);
    byId('scan-dy').textContent=fmt(pitch);
    byId('scan-fovx').textContent=fmt(fov);
    byId('scan-fovy').textContent=fmt(height);
    byId('scan-caption').textContent='960 columns · '+(1/m.period_s/(single?4:1)).toFixed(2)+' lines/s · '+fmt(m.dy_eff_mm)+
      ' footprint. Y shows the displayed scan length. '+(gap>0?'Red marks unsampled areas. ':'')+
      'Geometry only, without spectral response or lens aberrations.';
  }
  function update(){if(!panel.hidden && !frame)frame=requestAnimationFrame(paint);}
  function show(on) {
    panel.hidden=!on;
    toggle.setAttribute('aria-expanded',String(on));
    toggle.textContent=on?'Hide scan preview':'Open scan preview ↗';
    if(on)update();
    else {card=sample=null;toggle.focus({preventScroll:true});}
  }
  toggle.addEventListener('click',()=>show(panel.hidden));
  byId('scan-close').addEventListener('click',()=>show(false));
  choice.addEventListener('change',update); channel.addEventListener('change',update);
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();show(false);}});
  return {update};
}
