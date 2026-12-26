/** Opt-in static analysis only. SI, linear elastic, symmetric positive definite.
 * Store original assembled rows separately from the permuted, scaled Cholesky
 * profile. Residuals, energies and reactions must use the unmodified rows.
 */
export const SKYLINE_METHOD='skyline-v1';
export const SKYLINE_LIMITS=Object.freeze({
  frameNodes:256, dofs:1536, nonzeroEntries:180000, profileEntries:500000, workBound:100000000
});
const fail=message=>{throw new RangeError(message);};
export function useStaticSkyline(method){
  if(method===undefined)return false;
  if(method!==SKYLINE_METHOD)fail('Unsupported coupled static solver');
  return true;
}

/** Duplicate element contributions accumulate exactly, without dropping small
 * terms. Both triangles remain available for independent equilibrium checks. */
export class StaticSparseMatrix {
  constructor(size,base){
    if(!Number.isInteger(size)||size<1||size>SKYLINE_LIMITS.dofs||
       (base!==undefined&&(!(base instanceof StaticSparseMatrix)||base.rows.length>size)))
      fail('Invalid sparse static DOF limit or base');
    this.rows=Array.from({length:size},(_,i)=>new Map(base?.rows[i]));
    this.nonzeroEntries=base?.nonzeroEntries??0;
  }
  add(i,j,value){
    if(!Number.isInteger(i)||!Number.isInteger(j)||i<0||j<0||i>=this.rows.length||j>=this.rows.length||!Number.isFinite(value))
      fail('Invalid sparse stiffness entry');
    if(value===0)return;
    const row=this.rows[i],old=row.get(j)??0,next=old+value;
    if(!Number.isFinite(next))fail('Non-finite sparse stiffness');
    if(next===0){row.delete(j);this.nonzeroEntries--;return;}
    if(!old){
      if(this.nonzeroEntries>=SKYLINE_LIMITS.nonzeroEntries)fail('Sparse static nonzero budget exceeded');
      this.nonzeroEntries++;
    }
    row.set(j,next);
  }
  multiply(u){
    return this.rows.map(row=>{
      let sum=0;
      for(const [j,k] of row)sum+=k*u[j];
      return sum;
    });
  }
  absoluteAction(i,u,initial){
    let sum=initial;
    for(const [j,k] of this.rows[i])sum+=Math.abs(k*u[j]);
    return sum;
  }
}

// Choose among natural, Cuthill-McKee and reverse Cuthill-McKee orderings.
// These indices refer to the free vector. Unique index ties avoid depending
// on adjacency insertion order or the host locale.
function selectProfile(graph){
  const n=graph.length,natural=Array.from({length:n},(_,i)=>i);
  const degreeOrder=(a,b)=>graph[a].length-graph[b].length||a-b;
  const order=[],marked=new Uint8Array(n);
  for(const first of natural.slice().sort(degreeOrder)){
    if(marked[first])continue;
    let head=order.length;
    order.push(first);marked[first]=1;
    while(head<order.length){
      const v=order[head++];
      for(const j of graph[v].sort(degreeOrder))if(!marked[j]){
        marked[j]=1;order.push(j);
      }
    }
  }
  let best;
  for(const [ordering,indices] of [['natural',natural],['cm',order],['rcm',order.slice().reverse()]]){
    const position=new Int32Array(n),start=new Int32Array(n),offset=new Int32Array(n);
    indices.forEach((old,i)=>{position[old]=i;});
    let profileEntries=0,maxHalfBandwidth=0,workBound=0;
    for(let i=0;i<n;i++){
      let first=i;
      for(const k of graph[indices[i]])first=Math.min(first,position[k]);
      const span=i-first;
      start[i]=first;
      offset[i]=profileEntries-first;
      profileEntries+=span+1;
      // At most j-first inner products for each column j from first to i.
      workBound+=span*(span+1)/2;
      maxHalfBandwidth=Math.max(maxHalfBandwidth,span);
    }
    if(profileEntries>SKYLINE_LIMITS.profileEntries||workBound>SKYLINE_LIMITS.workBound)continue;
    if(!best||workBound<best.workBound)best={ordering,indices,start,offset,profileEntries,maxHalfBandwidth,workBound};
  }
  if(!best)fail('Skyline profile or factorization work budget exceeded');
  return best;
}

/** Retain the same 1e-12 scaled pivot floor as the dense static path.
 * No shift, damping, zero-stiffness substitution or unstable fallback. */
export function factorStaticSkyline(matrix,free){
  const rows=matrix.rows,n=free.length,local=new Int32Array(rows.length).fill(-1);
  for(let i=0;i<n;i++){
    const j=free[i];
    if(!Number.isInteger(j)||j<0||j>=rows.length||local[j]!==-1)fail('Invalid sparse free DOF index');
    local[j]=i;
  }
  const scales=free.map(i=>{
    const diag=rows[i].get(i);
    if(!Number.isFinite(diag)||diag<=0)fail('Sparse static model has a free DOF with no positive stiffness');
    return Math.sqrt(diag);
  });
  const graph=free.map(()=>[]);
  for(let a=0;a<n;a++){
    const i=free[a];
    for(const [j,k] of rows[i]){
      const b=local[j];
      if(b<0||a===b)continue;
      const other=rows[j].get(i)??0;
      if(Math.abs(k-other)/scales[a]/scales[b]>1e-12)fail('Asymmetric sparse static stiffness');
      // Use the union of the two sparsity patterns to include roundoff terms.
      if(i>j||other===0){graph[a].push(b);graph[b].push(a);}
    }
  }
  const {ordering,indices,start,offset,profileEntries,maxHalfBandwidth,workBound}=selectProfile(graph);
  const order=indices.map(k=>free[k]),scale=indices.map(k=>scales[k]);
  const L=new Float64Array(profileEntries);
  for(let i=0;i<n;i++){
    const a=order[i],oi=offset[i];
    for(let j=start[i];j<=i;j++){
      const b=order[j],oj=offset[j];
      // Respect the original lower triangle even when the permutation swaps
      // an entry with its transpose. No fill is possible left of start[i].
      let value=(rows[Math.max(a,b)].get(Math.min(a,b))??0)/scale[i]/scale[j];
      for(let k=Math.max(start[i],start[j]);k<j;k++)value-=L[oi+k]*L[oj+k];
      if(!Number.isFinite(value))fail('Non-finite static factor');
      if(i===j){
        if(value<=1e-12)fail('Singular or ill-conditioned static stiffness');
        L[oi+i]=Math.sqrt(value);
      }else L[oi+j]=value/L[oj+j];
    }
  }
  function solve(rhs){
    if(rhs.length!==n)fail('Invalid skyline right hand side size');
    const x=new Float64Array(n),result=new Float64Array(n);
    for(let i=0;i<n;i++){
      let v=rhs[indices[i]];
      if(!Number.isFinite(v))fail('Non-finite skyline load');
      v/=scale[i];
      for(let k=start[i];k<i;k++)v-=L[offset[i]+k]*x[k];
      x[i]=v/L[offset[i]+i];
    }
    // Scatter each solved row contribution to the preceding unknowns.
    for(let i=n-1;i>=0;i--){
      const v=x[i]/L[offset[i]+i];
      result[indices[i]]=v/scale[i];
      if(!Number.isFinite(result[indices[i]]))fail('Non-finite skyline solution');
      for(let k=start[i];k<i;k++)x[k]-=L[offset[i]+k]*v;
    }
    return result;
  }
  return {solve,stats:{method:SKYLINE_METHOD,ordering,freeDofs:n,nonzeroEntries:matrix.nonzeroEntries,
    profileEntries,maxHalfBandwidth,workBound}};
}
