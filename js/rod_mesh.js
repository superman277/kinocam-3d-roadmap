// Symmetric finite-volume conduction network. Length in mm, heat capacity in J/K, conductance in W/K.
import section from './effi_section.js';
const range=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const grid=(a,b,n)=>range(n+1,i=>a+(b-a)*i/n);
const overlap=(a,b)=>Math.max(0,Math.min(a[1],b[1])-Math.max(a[0],b[0]));
const halves=a=>a.slice(1).map((b,i)=>[a[i],b]);
const mid=([a,b])=>(a+b)/2, size=([a,b])=>b-a;
function pairs(a,b){
  const r=[];
  a.forEach((p,i)=>b.forEach((q,j)=>{let w=overlap(p,q);if(w>1e-7)r.push([i,j,w])}));
  return r;
}
export function mesh(d){
  const boxes=[],cap=[],loss=[],links=[],by=range(7,()=>[]),spread=[],interfaces=[];
  let contact=0,lands=[],effi=null;
  function node(k,x,y,z,l,b,h,vol=l*b*h){
    const j=boxes.length;boxes.push([k,x,y,z,l,b,h]);by[k].push(j);
    loss.push(0);cap.push([0,2.43,2.45,2.39,2,1.62,2.43][k]*.001*vol);return j;
  }
  function link(i,j,g){if(g>0)links.push([i,j,g])}
  function block(tag,x,u,w,k){
    const [X,U,W]=[x,u,w].map(halves),l=U.length*W.length,b=W.length;
    const start=boxes.length,id=(i,j,r=0)=>start+i*l+j*b+r;
    X.forEach((a,i)=>U.forEach((v,j)=>W.forEach((z,r)=>{
      const n=node(tag,mid(a),mid(v),mid(z),size(a),size(v),size(z)),g=.001*k;
      if(i)link(n,n-l,g*size(v)*size(z)/(mid(a)-mid(X[i-1])));
      if(j)link(n,n-b,g*size(a)*size(z)/(mid(v)-mid(U[j-1])));
      if(r)link(n,n-1,g*size(a)*size(v)/(mid(z)-mid(W[r-1])));
    })));
    return {id,X,U,W};
  }
  function join(a,b,h){
    const ys=pairs(a.U,b.U);
    for(let [i,j,x] of pairs(a.X,b.X))for(let [k,l,y] of ys)link(a.id(i,k,a.W.length-1),b.id(j,l),h*x*y*1e-6);
  }
  function mount(i,j,area,h,metal=true){
    if(metal)contact+=area*2;
    const g=area*1e-6*h;link(i,j,g);interfaces.push([i,j,g]);
  }
  const pcb=block(2,grid(0,36,18),grid(-12,12,12),[-2.93,-1.33],138);
  for(let x of d.xs.filter(x=>x>=-1e-7)){
    const cells=[];pcb.X.forEach((p,i)=>pcb.U.forEach((u,j)=>{
      const weight=overlap(p,[x-2,x+2])*overlap(u,[-2,2]);
      if(weight)cells.push([pcb.id(i,j),weight]);
    }));
    const sum=cells.reduce((a,p)=>a+p[1],0);
    spread.push({cells:cells.map(([n,v])=>[n,v/sum]),factor:Math.abs(x)<1e-7?.5:1});
  }
  const eff=d.sink==='eff',half=d.span/2,film=1/(.0008/138+(eff?d.gap:.05)*.001/2.5);
  if(eff){
    const [outline,y,w,area,adj,ext]=section;
    const z=w.map(v=>v-2.93-d.gap);
    effi=outline.map(([a,b])=>[a,b-2.93-d.gap]);
    const edges=grid(0,Math.min(36,half),Math.ceil(Math.min(36,half)/5));
    while(edges.at(-1)<half-.001){let x=edges.at(-1);edges.push(Math.min(half,x+Math.max(8,(x-30)*.68)))}
    const xs=halves(edges),ids=[];
    xs.forEach((p,i)=>{
      const row=area.map((v,j)=>{
        const n=node(6,mid(p),y[j],z[j],size(p),3.4,3.4,v*size(p));
        loss[n]=ext[j]*d.gp*size(p)*.001;
        if(i)link(n,ids[i-1][j],.185*v/(mid(p)-mid(xs[i-1])));
        return n;
      });
      for(let [a,b,width] of adj)link(row[a],row[b],.185*width*size(p)/Math.max(1,Math.hypot(y[a]-y[b],z[a]-z[b])));
      ids.push(row);
    });
    if(d.mount==='full')lands=[[-12,12]];
    if(d.mount==='center')lands=[[-d.land/2,d.land/2]];
    if(d.mount==='lands')lands=[[-3.5,3.5],[-11.5,-8],[6.7,8.2]];
    const nearest=(u,v)=>{
      const ds=y.map((a,i)=>(a-u)**2+(z[i]-v)**2);
      return ds.indexOf(Math.min(...ds));
    };
    const js=pcb.U.map(p=>nearest(mid(p),-2.93-d.gap));
    for(let [i,j,len] of pairs(pcb.X,xs))pcb.U.forEach((u,k)=>{
      const dy=lands.reduce((t,p)=>t+overlap(p,u),0);
      if(dy)mount(pcb.id(i,k),ids[j][js[k]],len*dy,film);
      if(dy<2)mount(pcb.id(i,k),ids[j][js[k]],len*(2-dy),9,false);
    });
    for(const slot of [-5,5]){
      const x=Math.min(19,half-4),j=xs.reduce((p,v,i)=>Math.abs(mid(v)-x)<Math.abs(mid(xs[p])-x)?i:p,0);
      mount(pcb.id(Math.ceil(x/2)-1,(slot+11)/2),ids[j][nearest(slot,-7)],1,1e4,false);
    }
  }else{
    const {depth,inset,base,height:h,fins,thick:ft}=d;
    const U=grid(-inset,depth-inset,Math.ceil(depth/6)),top=-2.98-base;
    const slab=block(1,grid(0,half,Math.ceil(half/6)),U,grid(top,-2.98,2),185);
    const yu=pairs(pcb.U,slab.U);
    for(let [i,j,dx] of pairs(pcb.X,slab.X))for(let [k,l,dy] of yu)
      mount(pcb.id(i,k),slab.id(j,l,1),dx*dy,1/(1/film+base*.00025/185));
    for(let x of grid(-half+ft/2,half-ft/2,fins-1)){
      if(x<-.00001)continue;
      const fin=block(1,[Math.max(0,x-ft/2),x+ft/2],U,grid(top-h,top,3),185);
      join(fin,slab,185000/(base*.25+h/6));
      fin.U.forEach((u,j)=>{for(let k=0;k<3;k++)loss[fin.id(0,j,k)]=size(u)*(2*h/3+(k?0:ft))*(x<.00001?.5:1)});
    }
    slab.X.forEach((x,i)=>slab.U.forEach((u,j)=>loss[slab.id(i,j)]=size(x)*size(u)*(1-fins*ft/d.span)));
    const scale=.5/d.R/loss.reduce((a,b)=>a+b,0);
    by[1].forEach(i=>loss[i]*=scale);
  }
  const glass=block(4,grid(0,25,25),grid(-6,6,12),grid(d.face-d.t,d.face,2*d.t),1);
  const rails=[],X=grid(0,30,10);
  for(const s of [-1,1]){
    const rail=block(3,X,s>0?[6.2,9,12]:[-12,-9,-6.2],[-1.33,2.65,5.2],167);
    rails.push(rail);
    join(pcb,rail,1/(.0008/138+.002/167+.0001));
    for(let [i,j,len] of pairs(glass.X,rail.X))glass.U.forEach((p,k)=>{
      let u=s*mid(p),strip=overlap([u-.5,u+.5],[4.4,6]);
      link(glass.id(i,k,2*d.t-1),rail.id(j,s>0?0:1,1),strip*len*1e-6/(.00025+.0005+.004/167));
    });
    const y=pairs(glass.U,pcb.U);
    for(let [i,j,len] of pairs(glass.X,pcb.X))for(let [k,l] of y){
      let u=s*mid(glass.U[k]),strip=overlap([u-.5,u+.5],[2.75,5.75]);
      link(glass.id(i,k),pcb.id(j,l),strip*len*1e-6/(.00025+1/600));
    }
  }
  for(let i=0;i<10;i++){
    const n=node(5,3*i+1.5,0,d.g+4,3,8,8,3*Math.PI*16);
    if(i)link(n,n-1,.00138*Math.PI*16/3);
  }
  for(let rail of rails)link(by[5].at(-1),rail.id(9,0,1),.008);
  return {cap,loss,links,by,boxes,spread,contact,effi,lands,interfaces};
}
