export function opticalStack(key,gap,led){
  const front=[{type:'plate',name:'filter',w0:.60,t:2,h:6,n:1.54,alpha:-Math.log(.83)},{type:'stop',w0:3.8,h:4.85,x:24.1}];
  if(led==='nir')front[0]={type:'stop',w0:.40,h:3.5,x:24.1};
  const fs={n:led==='nir'?1.4507:1.4746,alpha:-Math.log(.999)/10};
  if(key==='rod8')front.push({...fs,type:'rod',wc:gap+4,R:4,name:'rod'});
  if(key==='pcx')front.push({...fs,type:'pcx',w0:gap,ct:3.4,R:3.65,H:7,flatFirst:true,name:'lens'});
  if(key==='ellipse'){
    const c=17.35,a=Math.hypot(16.65,gap);
    front.push({type:'ellipse',w0:3.8,end:12,c,a,b:gap,R:.86});
  }
  return front
}
