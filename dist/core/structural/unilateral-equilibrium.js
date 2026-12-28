/** Shared dense compression-only Winkler equilibrium; caller supplies validated assembled SI model. */
import {evaluateUnilateralFooting} from './footing-unilateral-tangent.js';
import {solvePositiveDefinite} from '../bim-engineering-math.js';
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),tol=1e-8,fail=m=>{throw new RangeError(m);};
export function solveUnilateralEquilibrium(K,F,free,feet,u){
 let iterations=0;
  // Exact active-region integration gives a continuous force and a consistent tangent.
  // Start at the bilateral solution; an unsupported singular contact state is rejected.
  function state(x){
   const T=K.map(row=>Float64Array.from(row)),ku=K.map(row=>dot(row,x));let energy=.5*dot(x,ku),roundoffScale=.5*K.reduce((sum,row,i)=>sum+Math.abs(x[i])*row.reduce((s,v,j)=>s+Math.abs(v*x[j]),0),0);
   for(const v of feet){const c=v.H.map(r=>dot(r,v.dofs.map(i=>x[i]))),s=evaluateUnilateralFooting(v.L,v.B,v.k,c);energy+=s.energyJ;roundoffScale+=s.energyJ;
    for(let i=0;i<3;i++){for(let j=0;j<3;j++)T[v.dofs[i]][v.dofs[j]]+=v.H.reduce((z,r,h)=>z+r[i]*s.tangent[h].reduce((w,d,l)=>w+d*v.H[l][j],0),0);}
   }
   const g=T.map((row,i)=>dot(row,x)-F[i]),work=dot(F,x),potential=energy-work,backward=Math.max(...free.map(i=>Math.abs(g[i])/Math.max(1e-30,T[i].reduce((z,v,j)=>z+Math.abs(v*x[j]),Math.abs(F[i])))));
   if(![potential,backward,...g].every(Number.isFinite))fail('Nonfinite unilateral equilibrium');return {T,g,potential,backward,roundoffScale:roundoffScale+Math.abs(work)};
  }
  let current=state(u);
  while(true){
   // Also factor the final tangent, even for zero residual, to reject unrestrained mechanisms.
   let step;try{step=solvePositiveDefinite(free.map(i=>free.map(j=>current.T[i][j])),free.map(i=>-current.g[i]));}catch(e){fail('Unilateral contact tangent singular or ill-conditioned: '+e.message);}
   if(current.backward<=tol)break;
   if(iterations++>=60)fail('Unilateral equilibrium did not converge');
   const descent=dot(step,free.map(i=>current.g[i]));if(!(descent<0))fail('Unilateral Newton step is not a descent direction');
   let accepted=false;
   for(let h=0;h<=24;h++){
    const alpha=2**-h,x=Float64Array.from(u);free.forEach((i,j)=>x[i]+=alpha*step[j]);const next=state(x);
    // Near the minimum potential differences can be below floating point resolution.
    const allowance=32*Number.EPSILON*Math.max(1,current.roundoffScale,next.roundoffScale);
    if(next.potential<=current.potential+1e-4*alpha*descent+allowance&&(next.backward<current.backward||next.potential<current.potential-allowance)){
     u.set(x);current=next;accepted=true;break;
    }
   }
   if(!accepted)fail('Unilateral contact line search failed');
  }
  return {residual:current.g,backward:current.backward,iterations,tangent:current.T};
}
