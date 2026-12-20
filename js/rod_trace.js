// R2 front carrier. Local coordinates x along row, u across, w towards flour (mm).
// Mirrors a pair of equally powered bars, unpolarized interfaces, first transmitted order.
export const profiles={
  cut:{span:200,depth:50,base:10,height:30,fins:21,thick:2,inset:17,R:1.42,L:33},
  wide:{span:200,depth:75,base:10,height:30,fins:21,thick:2,inset:25,R:1.10,L:42},
  compact:{span:100,depth:50,base:10,height:30,fins:11,thick:2,inset:17,R:2.90,L:33},
  eff:{span:300,L:70}
};
export const defaults={...profiles.cut,n:8,I:.35,Ta:35,t:2,g:3.2,face:2.65,deg:35,h:0,
  tau:.83,layout:'uniform',sink:'cut',mount:'center',gap:.08,land:7,gp:3.5,rjs:5.7,rb:2.5,
  position:'before',offset:0,rays:18};
const edges=[[-20.5,-14,14,20.5],[-22,-15.5,0,15.5,22],[-21,-16,-11,11,16,21],[-22,-17,-12,0,12,17,22],[-22,-17,-12,-7,7,12,17,22]];
export function prepare(input){
  const d={...defaults,...input};
  if(d.g-d.face<.09999)throw Error('Allow at least 0.1 mm between rod and filter.');
  if(d.sink!=='eff'&&(d.span<72||d.span>300||d.depth-d.inset<12||d.thick*d.fins>=.9*d.span))throw Error('Check plate length (72–300), inward offset and fin clearance.');
  d.xs=d.layout==='edge'?edges[d.n-4]:Array.from({length:d.n},(_,i)=>-22+i*44/(d.n-1));
  return d;
}
export function envelope(d){
  const a=d.deg*Math.PI/180,s=Math.sin(a),c=Math.cos(a),p=Math.max(2.5,d.h);
  const points=[[-12,5.2],[12,5.2],[-11.25,7.7],[11.25,7.7],[-9.5,d.g+9.4],[9.5,d.g+9.4]];
  if(d.sink==='eff')points.push([-25.5,22.45],[25.5,22.45]);
  else points.push([-d.inset,-2.98],[d.depth-d.inset,-2.98]);
  return [Math.min(...points.map(([u,w])=>(d.L-w)*(s-.06*c)+u*(c+.06*s)-1.5)),
    Math.min(...points.map(([u,w])=>(d.L-w)*c-u*s))-p,(d.L-d.g-4)*c-4-p];
}
function fresnel(i,t,r){
  return 1-.5*(((i-r*t)/(i+r*t))**2+((t-r*i)/(t+r*i))**2);
}
export function trace(d){
  const N=2**d.rays, A=d.deg*Math.PI/180, co=Math.cos(A),si=Math.sin(A);
  const nf=1.54,nr=1.4746,wc=d.g+4,z=d.face-d.t,nz=d.t*2;
  const heat=new Float64Array(25*12*nz), map=new Float64Array(128*96),profile=new Float64Array(50);
  const paths=[], across=new Float64Array(192);
  let seed=2477;
  function rand(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return ((seed>>>0)+.5)/4294967296}
  let admitted=0,glass=0,absorbed=0,exit=0,line=0,short=0,atRod=0;
  for(let j=0;j<N;j++){
    const x0=d.xs[Math.floor(rand()*d.n)]+rand()-.5,u0=rand()-.5;
    let b=Math.sqrt(rand()),phi=rand()*2*Math.PI,s=Math.sqrt(1-b*b),a=s*Math.cos(phi),c=s*Math.sin(phi);
    const x1=x0+z*a/b,u1=u0+z*c/b;
    if(Math.abs(x1)>25||Math.abs(u1)>2.75)continue;
    admitted++;
    let ct=Math.sqrt(1-(1-b*b)/(nf*nf)),T=fresnel(b,ct,nf),ax=a/nf,cu=c/nf;
    const length=Math.min(d.t/ct,(25-Math.sign(ax)*x1)/(Math.abs(ax)+1e-15),(6-Math.sign(cu)*u1)/(Math.abs(cu)+1e-15));
    let q=T;
    for(let k=0;k<nz;k++){
      let l0=k*.5/ct,l1=Math.min(length,(k+1)*.5/ct);
      if(l0>=length)break;
      const lost=q-T*d.tau**l1,mid=(l0+l1)/2;
      q-=lost;absorbed+=lost;
      // Fold both axes before distributing the heat across the half model.
      const ix=Math.min(24,Math.floor(Math.abs(x1+ax*mid))),iu=Math.min(5,Math.floor(Math.abs(u1+cu*mid)));
      heat[(ix*12+6+iu)*nz+k]+=lost*.25/N;heat[(ix*12+5-iu)*nz+k]+=lost*.25/N;
    }
    const x2=x1+length*ax,u2=u1+length*cu;
    if(length<d.t/ct-1e-7||Math.abs(x2)>24.5||Math.abs(u2)>4.4)continue;
    q*=T;glass+=q;
    let v=d.face-wc,B=u2*c+v*b,M=b*b+c*c,D=B*B-M*(u2*u2+v*v-16);
    if(D<=0)continue;
    const k=(-B-Math.sqrt(D))/M;
    if(k<0||Math.abs(u2+c*Math.min(k,(5.2-d.face)/b))>=4.4)continue;
    const x3=x2+a*k,u3=u2+c*k; v+=b*k;
    if(Math.abs(x3)>=24.5)continue;
    atRod+=q;
    let i=-(c*u3+b*v)/4;
    ct=Math.sqrt(1-(1-i*i)/(nr*nr));T=fresnel(i,ct,nr);
    let f=(i/nr-ct)/4;
    a/=nr;c=c/nr+f*u3;b=b/nr+f*v;
    const inRod=-2*(u3*c+v*b)/(b*b+c*c),x4=x3+inRod*a,u4=u3+inRod*c,v4=v+inRod*b;
    i=(c*u4+b*v4)/4;
    let out2=1-nr*nr*(1-i*i);
    if(out2<=0)continue;
    ct=Math.sqrt(out2);q*=T*.999**(inRod/10)*fresnel(i,ct,1/nr);
    f=(ct-i*nr)/4;a*=nr;c=c*nr+f*u4;b=b*nr+f*v4;
    const w4=v4+wc,den=b*co+c*si;
    if(b<=0||den<=0||Math.abs(x4)>=24.5||Math.abs(x4+Math.max(0,(12.6-w4)/b)*a)>=24.5)continue;
    const r=((d.L-w4)*co-u4*si-d.h)/den;
    if(r<=0)continue;
    const x=x4+a*r,u=u4+c*r,w=w4+b*r,y=(d.L-w)*si+u*co;
    exit+=q;
    if(Math.abs(x)<25){
      if(Math.abs(y)<2){line+=q;profile[Math.floor(x+25)]+=q;if(Math.abs(x)<20)short+=q}
      if(Math.abs(y)<12)across[Math.floor(y*8+96)]+=q;
    }
    if(Math.abs(x)<32&&Math.abs(y)<12)map[Math.floor(2*x+64)*96+Math.floor(y*4+48)]+=q;
    if(paths.length<320&&Math.abs(x)<66&&r<200)paths.push([[x0,u0,0],[x1,u1,z],[x2,u2,d.face],[x3,u3,wc+v],[x4,u4,w4],[x,u,w]]);
  }
  const im=Array.from({length:128},(_,i)=>Array.from({length:96},(_,j)=>
    (map[i*96+j]+map[i*96+95-j]+map[(127-i)*96+j]+map[(127-i)*96+95-j])/(4*N)));
  const along=Array.from(profile,(v,j)=>(v+profile[49-j])/(2*N));
  const av=Array.from(across,(v,j)=>(v+across[191-j])/(2*N)),peak=Math.max(...av);
  const width=peak?(96-av.findIndex(v=>v>=peak/2))/4:0;
  return {eta:line/N,eta40:short/N,exit:exit/N,absorb:absorbed/N,admitted:admitted/N,
    glass:glass/N,atRod:atRod/N,heat,paths,im,along,width,u50:Math.min(...along)/Math.max(1e-12,...along)};
}
