// Reduce the B01 thermal network along the row. Each material at a given
// (u,w) shares a temperature along x. Sum loads, capacities, contact and
// boundary conductances, then solve the section with the original band solver.
import {factorBand,solveBand} from '../../js/band_solver.js';
import {ambientConductance,heatVector,summarize} from './thermal_core.js';

export function quickHeat(model,loads,Ta) {
  const {nNodes,nx,nodeOf,mat,rowPtr,colIdx,gval}=model;
  const cell=new Int32Array(nNodes);
  let count=0;
  for(let base=0;base<mat.length;base+=nx){
    const byMaterial=[];
    for(let i=base;i<base+nx;i++) if(mat[i])
      cell[nodeOf[i]]=byMaterial[mat[i]]??=count++;
  }
  if(model.plateStart!==nNodes) throw Error('Cross section requires an extruded head');
  const sum=values=>{
    const v=new Float64Array(count);
    for(let n=0;n<nNodes;n++) v[cell[n]]+=values[n];
    return v;
  };
  const capacity=sum(model.cap);
  let b=0;
  for(let n=0;n<nNodes;n++) for(let p=rowPtr[n];p<rowPtr[n+1];p++)
    b=Math.max(b,cell[colIdx[p]]-cell[n]);
  const w=b+1,A=new Float64Array(count*w);
  for(let n=0;n<nNodes;n++) for(let p=rowPtr[n];p<rowPtr[n+1];p++){
    const i=cell[n],j=cell[colIdx[p]];
    if(j<=i)continue;
    A[i*w]+=gval[p]; A[j*w]+=gval[p]; A[i*w+j-i]-=gval[p];
  }
  const theta=new Float64Array(count).fill(20),T=new Float32Array(nNodes);
  function expand(){
    for(let n=0;n<nNodes;n++) T[n]=Ta+theta[cell[n]];
  }
  let air,heat,q;
  function factor(dt=Infinity) {
    const L=A.slice();
    for(let i=0;i<count;i++) L[i*w]+=air[i]+capacity[i]/dt;
    return factorBand(L,b,count);
  }
  let tj=Ta+30, result;
  expand();
  for(let iter=0;iter<6;iter++){
    heat=heatVector(model,loads,tj);
    q=sum(heat.q);
    air=sum(ambientConductance(model,T,Ta));
    solveBand(factor(),q,b,count,theta);
    expand();
    result=summarize(model,T,heat,loads);
    tj=result.tj;
  }
  if(!Number.isFinite(tj)) throw Error('Invalid section temperature');
  const steady={...result,T:T.slice(),heat:{pOpt:heat.pOpt,pEl:heat.pEl,pHeatLed:heat.pHeatLed}};
  // Backward Euler with steady-state cooling and loads, reuse each factor.
  const snaps=[],rhs=new Float64Array(count);
  let t=0;
  function save() {
    expand();
    const {tj,stats,tSolder}=summarize(model,T,heat,loads);
    snaps.push({t,T:T.slice(),hist:{t,tj:t>0?tj:Ta,tSolder:t>0?tSolder:Ta,filterMax:stats.filter?.max??null,
      boardMax:stats.board.max,heatsinkMean:stats.heatsink.mean,pOpt:heat.pOpt}});
  }
  theta.fill(0); save();
  for(const [dt,end,stride] of [[2,30,1],[10,600,3],[30,3600,4]]){
    const L=factor(dt);
    for(let j=1;t<end;j++){
      for(let i=0;i<count;i++)rhs[i]=q[i]+theta[i]*capacity[i]/dt;
      solveBand(L,rhs,b,count,theta);
      t+=dt;
      if(j%stride===0)save();
    }
  }
  return {steady,snaps};
}
