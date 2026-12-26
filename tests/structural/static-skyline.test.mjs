/** WP-010. Direct solver tests independent of building geometry and loading. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {SKYLINE_LIMITS,StaticSparseMatrix,factorStaticSkyline} from '../../dist/core/structural/static-skyline.js';
import {coupledStaticNodeLimit,normalizeCoupledStaticFrame} from '../../dist/core/structural-frame3d.js';
import {solvePositiveDefinite} from '../../dist/core/bim-engineering-math.js';

const sequence=n=>Array.from({length:n},(_,i)=>i);
const near=(a,b,tol=1e-10)=>assert.ok(Math.abs(a-b)<=tol*Math.max(1,Math.abs(b)),a+' != '+b);
function spring(A,i,j,k){
  A.add(i,i,k);A.add(i,j,-k);A.add(j,i,-k);A.add(j,j,k);
}

test('skyline: shuffled axial spring chain reorders to one subdiagonal and solves independent load vectors',()=>{
  const n=401,K=new StaticSparseMatrix(n),map=i=>(i*167)%n;
  // 400 serial segments, 4 N/m each. Node 0 is fixed.
  for(let i=1;i<n;i++)spring(K,map(i-1),map(i),4);
  const free=sequence(n).slice(1);
  const {solve,stats}=factorStaticSkyline(K,free);
  assert.equal(stats.maxHalfBandwidth,1);
  assert.equal(stats.profileEntries,2*free.length-1);
  assert.equal(stats.workBound,free.length-1);
  assert.ok(['cm','rcm'].includes(stats.ordering));
  for(const [at,P] of [[400,8],[301,-12],[1,8]]){
    const rhs=new Float64Array(n-1);
    rhs[map(at)-1]=P;
    const x=solve(rhs),response=K.multiply([0,...x]);
    for(let i=1;i<n;i++){
      near(x[map(i)-1],Math.min(i,at)*P/4);
      near(response[i],rhs[i-1]);
    }
    near(response[0],-P);
  }
});

test('skyline: nonuniform units, arbitrary restraints, linked and isolated blocks preserve the dense solution',()=>{
  const n=71,K=new StaticSparseMatrix(n);
  for(let i=0;i<n;i++){
    // Positive diagonal plus sums of positive semidefinite rank-one terms.
    const d=i=>10**(i%9-4);
    K.add(i,i,d(i)**2);
    for(const j of [i-1,i-6,i-13])if(j>=0&&i<62){
      K.add(i,i,2*d(i)**2);K.add(j,j,2*d(j)**2);
      K.add(i,j,-2*d(i)*d(j));K.add(j,i,-2*d(i)*d(j));
    }
  }
  const free=sequence(n).filter(i=>i%11!==7).reverse();
  const dense=free.map(i=>free.map(j=>K.rows[i].get(j)??0));
  const rhs=free.map((i,j)=>(j%7-3)*10**(i%9-4));
  const expected=solvePositiveDefinite(dense,rhs),baseline=K.nonzeroEntries;
  const copy=new StaticSparseMatrix(n+1,K);
  copy.add(0,0,-copy.rows[0].get(0));
  assert.equal(copy.nonzeroEntries,baseline-1);
  assert.equal(K.nonzeroEntries,baseline);
  const {solve,stats}=factorStaticSkyline(K,free);
  assert.ok(stats.profileEntries<free.length*(free.length+1)/2);
  solve(rhs).forEach((v,i)=>near(v,expected[i]));
  assert.throws(()=>solve(rhs.slice(1)),/size/);
  assert.throws(()=>solve(rhs.map(()=>Infinity)),/Non-finite/);
});

test('skyline: explicit bounded route rejects unregistered methods, oversized frames, malformed data and mechanisms',()=>{
  assert.equal(coupledStaticNodeLimit(),108);
  assert.equal(coupledStaticNodeLimit('skyline-v1'),256);
  for(const key of [null,false,'skyline','dense',{},1])assert.throws(()=>coupledStaticNodeLimit(key),/Unsupported/);
  assert.throws(()=>normalizeCoupledStaticFrame({units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},
    basis:{source:'Synthetic'},nodes:sequence(257)},'skyline-v1'),/nodes/);
  assert.throws(()=>new StaticSparseMatrix(1537),/DOF limit/);
  const K=new StaticSparseMatrix(2);
  assert.throws(()=>K.add(2,0,1),/Invalid/);
  assert.throws(()=>K.add(0,1,NaN),/Invalid/);
  assert.throws(()=>factorStaticSkyline(K,[0]),/no positive/);
  spring(K,0,1,1);
  assert.throws(()=>factorStaticSkyline(K,[0,0]),/index/);
  assert.throws(()=>factorStaticSkyline(K,[0,1]),/Singular/);
  K.add(0,0,5e-13);
  assert.throws(()=>factorStaticSkyline(K,[0,1]),/ill-conditioned/);
  K.add(0,1,.25);
  assert.throws(()=>factorStaticSkyline(K,[1,0]),/Asymmetric/);
});

test('skyline: over-budget profiles and assembly fail instead of falling back to a dense matrix',()=>{
  const n=SKYLINE_LIMITS.dofs,K=new StaticSparseMatrix(n);
  // Deterministic long-range graph with a strictly positive elastic energy.
  let seed=413;
  for(let i=0;i<n;i++){
    K.add(i,i,1);
    for(let j=0;j<15;j++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      spring(K,i,Math.floor(seed*n/2**32),1);
    }
  }
  assert.ok(K.nonzeroEntries<SKYLINE_LIMITS.nonzeroEntries);
  assert.throws(()=>factorStaticSkyline(K,sequence(n)),/profile or factorization work budget/);
  assert.throws(()=>{for(let i=0;i<n;i++)for(let j=0;j<n;j++)K.add(i,j,2);},/nonzero budget/);
  assert.equal(K.nonzeroEntries,SKYLINE_LIMITS.nonzeroEntries);
});
