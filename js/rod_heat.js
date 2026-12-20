import {mesh} from './rod_mesh.js';
const vector=n=>new Float64Array(n);
const sum=a=>a.reduce((s,v)=>s+v,0);
// IC(0) preconditioned conjugate gradients. A = conductance + capacity / dt.
// Matrix stored as diagonal and strict lower triangle, always symmetric.
function buildSolver(m){
  const n=m.boxes.length,rows=Array.from({length:n},()=>new Map()),diag=Float64Array.from(m.loss);
  for(let [i,j,g] of m.links){
    if(j>i)[i,j]=[j,i];
    rows[i].set(j,(rows[i].get(j)||0)-g);
    diag[i]+=g;diag[j]+=g;
  }
  const ptr=new Int32Array(n+1),cols=[],vals=[];
  rows.forEach((row,i)=>{
    for(let [j,v] of [...row].sort((a,b)=>a[0]-b[0])){cols.push(j);vals.push(v)}
    ptr[i+1]=cols.length;
  });
  const col=Int32Array.from(cols),G=Float64Array.from(vals),L=vector(G.length),D=vector(n),inv=vector(n);
  const r=vector(n),p=vector(n),z=vector(n),y=vector(n);
  let previous=-1;
  function factor(rate){
    for(let i=0;i<n;i++){
      let d=D[i]=diag[i]+rate*m.cap[i];
      for(let k=ptr[i];k<ptr[i+1];k++){
        let j=col[k],v=G[k],a=ptr[i],b=ptr[j];
        while(a<k&&b<ptr[j+1]){
          if(col[a]===col[b])v-=L[a++]*L[b++];
          else if(col[a]<col[b])a++;
          else b++;
        }
        L[k]=v*inv[j];d-=L[k]*L[k];
      }
      inv[i]=1/Math.sqrt(d);
    }
    previous=rate;
  }
  function product(x){
    for(let i=0;i<n;i++){
      let t=D[i]*x[i];
      for(let k=ptr[i];k<ptr[i+1];k++){t+=G[k]*x[col[k]];y[col[k]]+=G[k]*x[i]}
      y[i]=t;
    }
  }
  function precondition(){
    for(let i=0;i<n;i++){
      let t=r[i];
      for(let k=ptr[i];k<ptr[i+1];k++)t-=L[k]*z[col[k]];
      z[i]=t*inv[i];
    }
    let v=0;
    for(let i=n-1;i>=0;i--){
      z[i]*=inv[i];v+=r[i]*z[i];
      for(let k=ptr[i];k<ptr[i+1];k++)z[col[k]]-=L[k]*z[i];
    }
    return v;
  }
  return function solve(x,b,rate){
    if(rate!==previous)factor(rate);
    product(x);
    let e=0;
    for(let i=0;i<n;i++){r[i]=b[i]-y[i];e+=r[i]**2}
    if(e<1e-15)return;
    let dot=precondition();p.set(z);
    for(let iter=0;iter<1000;iter++){
      product(p);
      let q=0;
      for(let i=0;i<n;i++)q+=p[i]*y[i];
      const alpha=dot/q;
      e=0;
      for(let i=0;i<n;i++){x[i]+=alpha*p[i];r[i]-=alpha*y[i];e+=r[i]*r[i]}
      if(e<1e-15)return;
      const next=precondition(),beta=next/dot;dot=next;
      for(let i=0;i<n;i++)p[i]=z[i]+beta*p[i];
    }
    throw Error('Heat solver did not converge. Check the mounting and loss assumptions.');
  };
}
export function thermal(d,op,progress){
  const m=mesh(d),{boxes,by,spread,contact,effi,lands}=m,n=boxes.length;
  const solve=buildSolver(m),x=vector(n),b=vector(n),uv=vector(n),hist=[],led=[],frames=[];
  const other=1-op.exit-op.absorb,rod=Math.min(other,.0004);
  by[4].forEach((i,j)=>uv[i]=op.heat[j]);
  for(let [k,f] of [[5,rod],[2,.2*(other-rod)],[3,.8*(other-rod)]])by[k].forEach(i=>uv[i]=.5*f/by[k].length);
  if(Math.abs(2*sum(uv)+op.exit-1)>1e-7)throw Error('UV power balance failed.');
  const ts=vector(spread.length).fill(d.Ta),tj=vector(ts.length),q=vector(ts.length);
  let input=0,rad=0;
  function load(){
    input=rad=0;
    spread.forEach(({cells,factor},j)=>{
      let base=d.Ta;
      for(let [i,v] of cells)base+=x[i]*v;
      let p,f;
      for(let k=0;k<4;k++){
        const dt=Math.max(0,Math.min(60,ts[j]-25));
        p=d.I*(3.35+.5*d.I-.002*dt);
        f=1.45*d.I**.96*(1-.0025*dt);
        ts[j]=base+d.rb*(p-f);
      }
      tj[j]=ts[j]+d.rjs*p;q[j]=(p-f)*factor;
      input+=2*factor*p;rad+=2*factor*f;
    });
  }
  function step(rate){
    for(let i=0;i<n;i++)b[i]=rad*uv[i]+rate*x[i]*m.cap[i];
    spread.forEach(({cells},j)=>{for(let [i,v] of cells)b[i]+=q[j]*v});
    solve(x,b,rate);load();
  }
  function snapshot(t){
    const max=k=>d.Ta+by[k].reduce((a,i)=>Math.max(a,x[i]),0);
    hist.push([t,max(effi?6:1),max(2),max(4),Math.max(...ts),Math.max(...tj),tj.at(-1),input,rad,input-rad*op.exit,max(3)]);
    led.push([...ts,...tj,input,rad]);
    frames.push(Float32Array.from(x,v=>v+d.Ta));
  }
  load();snapshot(0);
  let time=0,done=0;
  // Short implicit steps resolve glass heating. Samples remain dense near switch-on.
  for(const [end,dt] of [[1,.2],[5,1],[15,2],[60,5],[180,15],[600,30],[1800,60],[3600,120],[7200,300]]){
    const steps=Math.round((end-time)/dt);
    for(let j=0;j<steps;j++){step(1/dt);snapshot(time+(j+1)*dt);progress?.(++done/92)}
    time=end;
  }
  for(let j=0;j<10;j++)step(0);
  snapshot(-1);
  const energyError=Math.abs(2*m.loss.reduce((a,v,i)=>a+x[i]*v,0)-hist.at(-1)[9]);
  if(!(energyError<.0002))throw Error('Retained heat and ambient losses disagree.');
  const values=new Float32Array(frames.length*n);
  frames.forEach((f,i)=>values.set(f,n*i));
  const drop=m.interfaces.reduce((s,[i,j,g])=>s+g*(x[i]-x[j])**2,0)/Math.max(1e-10,m.interfaces.reduce((s,[i,j,g])=>s+g*(x[i]-x[j]),0));
  return {d,op,hist,led,boxes,values,effi,lands,info:{nodes:n,contact,energyError,interfaceDrop:drop,device:'Browser CPU'}};
}
