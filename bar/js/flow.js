// One blower downstream per bar. Air at 25 C. The two remote 18 mm lines
// end outside the process. This duct model cannot establish zero dust entrainment.
// Solve -laplacian(v) = 1 on a rectangular no-slip duct by the sine eigenbasis
// of the five-point difference operator. Scale to a unit pressure gradient.
const channelCache = new Map();
export function channel(N=20){
 if (channelCache.has(N)) return channelCache.get(N);
 const w=.0025,h=.020,M=8*N,dx=w/N, field=new Float64Array((N+1)*(M+1));
 for(let k=1;k<N;k+=2){
   const b=2/N/Math.tan(Math.PI*k/(2*N)),lambda=4*Math.sin(Math.PI*k/(2*N))**2,
    t=Math.acosh(1+lambda*.5);
   for(let j=1;j<M;j++){
     const a=b*dx*dx/lambda*(1-Math.cosh((j-M*.5)*t)/Math.cosh(.5*M*t));
     for(let i=1;i<N;i++)field[j*(N+1)+i]+=a*Math.sin(Math.PI*i*k/N);
   }
 }
 const mean=field.reduce((a,b)=>a+b,0)/(N*M);
 const res = {w,h,N,M,mean,field:field.map(v=>v/mean)};
 channelCache.set(N, res);
 return res;
}
export function duct({speed=1,length=1,K=4,channels=7,N=20}={}){
 const mesh=channel(N),{mean,w,h}=mesh, mu=1.85e-5,rho=1.184,cp=1006,dh=2*h*w/(h+w),D=.018,A=Math.PI*D*D/4;
 const loss=q=>{
   let v=q/A,re=Math.max(.01,rho*D*v/mu),fraction=Math.max(0,Math.min(1,(re-2300)/1700));
   // Interpolate across the uncertain transition in the smooth, round hoses.
   // An abrupt regime change can jump over the fan curve at reduced speed.
   const blend=fraction*fraction*(3-2*fraction),f=(1-blend)*64/re+blend*.3164*re**-.25;
   return {hose:rho*v*v*.5*(f*length/D+K),fins:mu*.08*q/(mean*channels*w*h)}
 };
 // Delta BFB0512H nominal endpoints only. Straight-line interpolation is an assumption.
 const maxQ=.110/60*speed,fan=q=>18*9.80665*speed**2*(1-q/maxQ);
 let lo=0,hi=maxQ;
 for(let i=0;i<56;i++){
   let q=(hi+lo)/2,{hose,fins}=loss(q);
   if(hose+fins>fan(q))hi=q;else lo=q
 }
 const q=hi,v=q/(channels*w*h),Re=rho*v*dh/mu,z=dh/.08*Re*.707,r=w/h;
 const nu0=7.541*(1-2.61*r+4.97*r*r-5.119*r**3+2.702*r**4-.548*r**5);
 const nu=nu0+.0668*z/(1+.04*z**(2/3)),hc=nu*.0262/dh;
 const area=channels*(w+2*h)*.08,C=cp*rho*q;
 const effective=-C*Math.expm1(-hc*area/C)/area;
 return {...loss(q),pressure:fan(q),q,Re,v,mesh,hc,effective,C,area}
}
