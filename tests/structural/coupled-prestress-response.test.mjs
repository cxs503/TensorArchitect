import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleCoupledFrameInitialStress,solveCoupledFrameStability} from '../../dist/core/structural/coupled-frame-stability.js';
import {solveCoupledPrestressResponse} from '../../dist/core/structural/coupled-prestress-response.js';
import {solveWallPlateFrameCoupling} from '../../dist/core/structural/plate-frame-coupling.js';
const src='Public synthetic stability reference',E=30e9;
function fixture(scale=1,axis='+X',mixed=false){
 const xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[],H=3,other=axis==='+X'?1:3;
 xy.forEach(([x,y],i)=>{nodes.push({id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true)},{id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false)});members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});});
 const model={format:'tensorarchitect-wall-plate-frame-coupling',schemaVersion:1,elevationM:H,elevationSource:src,frame:{id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'L',source:src,nodalLoads:xy.map((_,i)=>({nodeId:'T'+i,forces:[0,0,-scale*1e5*(mixed&&i===2?-2:1)],moments:[0,0,0]}))}]},plate:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:0,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:src})),wall:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[0,0,0],lengthM:2,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[i<2,i<2],force:[0,0],supportSource:src,loadSource:src}))},wallConnections:[[0,'B0'],[1,'B'+other],[2,'T0'],[3,'T'+other]].map(([i,frameNodeId])=>({wallNodeId:'W'+(i%2)+':'+Math.floor(i/2),frameNodeId,source:src}))};
 return {format:'tensorarchitect-coupled-frame-stability',schemaVersion:1,referenceSource:src,maxLoadFactor:1e5,model};
}
const input=(scale,axis='+X')=>({format:'tensorarchitect-coupled-prestress-response',schemaVersion:1,model:fixture(scale,axis).model,incrementSource:src,nodalLoads:[{nodeId:'T2',forcesN:[1000,2000,0],momentsNm:[100,200,0],source:src}]});
const relative=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])))/Math.max(1e-30,...b.map(Math.abs));
// Independent partial-pivot Gaussian elimination, not production Cholesky.
function gauss(A,b){const n=b.length,m=A.map((r,i)=>[...r,b[i]]);for(let k=0;k<n;k++){let p=k;for(let i=k+1;i<n;i++)if(Math.abs(m[i][k])>Math.abs(m[p][k]))p=i;[m[k],m[p]]=[m[p],m[k]];assert.notEqual(m[k][k],0);for(let i=k+1;i<n;i++){const z=m[i][k]/m[k][k];for(let j=k;j<=n;j++)m[i][j]-=z*m[k][j];}}const x=Array(n).fill(0);for(let i=n-1;i>=0;i--){let s=m[i][n];for(let j=i+1;j<n;j++)s-=m[i][j]*x[j];x[i]=s/m[i][i];}return x;}
const flat=r=>r.frameNodes.flatMap(n=>[...n.incrementalDisplacementM,...n.incrementalRotationRad]);
test('frozen tangent solves independently, signed compliance ordering and shared coordinates',()=>{
 for(const axis of ['+X','+Y']){const vals=[];for(const scale of [-20,0,20]){const p=input(scale,axis),before=JSON.stringify(p),r=solveCoupledPrestressResponse(p),a=assembleCoupledFrameInitialStress(p.model),{free}=a;assert.equal(JSON.stringify(p),before);
 const F=Array(a.nd).fill(0),i=a.f.model.nodes.findIndex(n=>n.id==='T2');F.splice(6*i,6,...p.nodalLoads[0].forcesN,...p.nodalLoads[0].momentsNm);const T=free.map(i=>free.map(j=>a.K[i][j]-a.G[i][j])),rhs=free.map(i=>F[i]),ref=gauss(T,rhs),u=flat(r),err=relative(free.map(i=>u[i]),ref);assert.ok(err<=1e-8,`independent solve ${err}`);assert.ok(r.execution.maxFreeBackwardError<=1e-8);assert.ok(r.execution.tangentEnergyResidual<=1e-8);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
 for(const c of r.connections){const n=r.frameNodes.find(n=>n.id===c.frameNodeId),b=r.plateNodes.find(n=>n.id===c.plateNodeId);assert.deepEqual(b.incrementalLocalDofs,[-n.incrementalDisplacementM[2],n.incrementalRotationRad[1],-n.incrementalRotationRad[0]]);}
 vals.push(r.execution.incrementalWorkJ);console.log('prestress-case',JSON.stringify({axis,scale,err,work:r.execution.incrementalWorkJ,backward:r.execution.maxFreeBackwardError,energy:r.execution.tangentEnergyResidual,...(process.env.PRESTRESS_REFERENCE==='1'?{T,rhs,solution:free.map(i=>u[i])}:{})}));}
 assert.ok(vals[0]<vals[1]&&vals[1]<vals[2],`compliance order ${vals}`);}
});
test('zero preload equals original coupled elastic static solver',()=>{const p=input(0);p.model.frame.loadCases[0].nodalLoads=[];const a=solveCoupledPrestressResponse(p),m=structuredClone(p.model);m.frame.loadCases[0].nodalLoads=p.nodalLoads.map(l=>({nodeId:l.nodeId,forces:l.forcesN,moments:l.momentsNm}));const b=solveWallPlateFrameCoupling(m),err=relative(flat(a),b.frameNodes.flatMap(n=>[...n.displacement,...n.rotation]));assert.ok(err<=1e-8);console.log('elastic-reference',err);});
test('unstable tangent and invalid increments fail closed',()=>{const c=fixture(1),critical=solveCoupledFrameStability(c).criticalLoadFactorEstimate;assert.throws(()=>solveCoupledPrestressResponse(input(1.1*critical)),/not positive definite/);for(const change of [p=>p.format='bad',p=>p.incrementSource='',p=>p.nodalLoads[0].source='',p=>p.nodalLoads[0].nodeId='missing',p=>p.nodalLoads.push(p.nodalLoads[0]),p=>p.nodalLoads[0].forcesN=[1,2],p=>p.nodalLoads[0].momentsNm=[0,0,NaN],p=>p.nodalLoads=[],p=>p.nodalLoads[0].nodeId='B0',p=>{p.nodalLoads[0].forcesN=[0,0,0];p.nodalLoads[0].momentsNm=[0,0,0];}]){const p=input(1);change(p);assert.throws(()=>solveCoupledPrestressResponse(p));}});
test('interior wall and plate coordinates participate in the tangent solve',()=>{
 const p=input(20),m=p.model;Object.assign(m.wall,{subdivisionsU:2,subdivisionsV:2,nodes:Array.from({length:9},(_,i)=>({id:'W'+i%3+':'+Math.floor(i/3),fixed:[i<3,i<3],force:[0,0],supportSource:src,loadSource:src}))});
 m.wallConnections=[['W0:0','B0'],['W2:0','B1'],['W0:2','T0'],['W2:2','T1']].map(([wallNodeId,frameNodeId])=>({wallNodeId,frameNodeId,source:src}));
 m.plate.nodes=Array.from({length:9},(_,i)=>({id:'P'+i,xM:[0,.8,2][i%3],yM:[0,.8,2][Math.floor(i/3)],fixed:[false,false,false],supportSource:src}));m.plate.elements=[[0,1,4,3],[1,2,5,4],[3,4,7,6],[4,5,8,7]].map((ids,i)=>({id:'Q'+i,nodeIds:ids.map(j=>'P'+j),pressurePa:0,source:src}));m.connections=[0,2,8,6].map((j,i)=>({plateNodeId:'P'+j,frameNodeId:'T'+i,source:src}));
 const r=solveCoupledPrestressResponse(p),a=assembleCoupledFrameInitialStress(m),u=Array(a.nd).fill(0),v=flat(r);u.splice(0,v.length,...v);for(let i=0;i<a.map.length;i++)u[a.map[i]]=a.sign[i]*r.plateNodes[Math.floor(i/3)].incrementalLocalDofs[i%3];for(let i=0;i<a.wm.length;i++)u[a.wm[i]]=r.wallNodes[Math.floor(i/2)].incrementalLocalDisplacementM[i%2];
 const F=Array(a.nd).fill(0),i=a.f.model.nodes.findIndex(n=>n.id==='T2');F.splice(6*i,6,...p.nodalLoads[0].forcesN,...p.nodalLoads[0].momentsNm);const {free}=a,T=free.map(i=>free.map(j=>a.K[i][j]-a.G[i][j])),rhs=free.map(i=>F[i]),solution=free.map(i=>u[i]),err=relative(solution,gauss(T,rhs));assert.ok(a.nd>a.f.ndof&&free.length>24);assert.ok(err<=1e-8);console.log('prestress-case',JSON.stringify({axis:'+X refined',scale:20,err,work:r.execution.incrementalWorkJ,backward:r.execution.maxFreeBackwardError,energy:r.execution.tangentEnergyResidual,...(process.env.PRESTRESS_REFERENCE==='1'?{T,rhs,solution}:{})}));
});

test('complete independent support reactions and frozen-stress moment balance',()=>{
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const norm=a=>Math.max(...a.map(Math.abs));
 const add=(a,b)=>a.forEach((_,i)=>a[i]+=b[i]);
 for(const axis of ['+X','+Y'])for(const scale of [-20,0,20])for(const support of [null,[true,false,false],[false,true,false],[false,false,true],[true,true,true]]){
  const p=input(scale,axis),m=p.model,other=axis==='+X'?1:3;
  p.nodalLoads[0].forcesN=[1000,2000,-3000];
  if(support){
   Object.assign(m.wall,{subdivisionsU:2,subdivisionsV:2,nodes:Array.from({length:9},(_,i)=>({id:'W'+i%3+':'+Math.floor(i/3),fixed:[i<3,i<3],force:[0,0],supportSource:src,loadSource:src}))});
   m.wallConnections=[['W0:0','B0'],['W2:0','B'+other],['W0:2','T0'],['W2:2','T'+other]].map(([wallNodeId,frameNodeId])=>({wallNodeId,frameNodeId,source:src}));
   m.plate.nodes=Array.from({length:9},(_,i)=>({id:'P'+i,xM:[0,.8,2][i%3],yM:[0,.8,2][Math.floor(i/3)],fixed:i===4?support:[false,false,false],supportSource:src}));
   m.plate.elements=[[0,1,4,3],[1,2,5,4],[4,5,8,7],[3,4,7,6]].map((ids,i)=>({id:'Q'+i,nodeIds:ids.map(j=>'P'+j),pressurePa:0,source:src}));
   m.connections=[0,2,8,6].map((j,i)=>({plateNodeId:'P'+j,frameNodeId:'T'+i,source:src}));
  }
  const before=JSON.stringify(p),r=solveCoupledPrestressResponse(p),F=[0,0,0],M=[0,0,0],C=[0,0,0],nodes=new Map(r.frameNodes.map(n=>[n.id,n]));
  let fs=0,ms=0;
  function accumulate(position,reaction){
   assert.equal(reaction.length,6);assert.ok(reaction.every(Number.isFinite));
   const force=reaction.slice(0,3),moment=cross(position,force).map((v,i)=>v+reaction[i+3]);add(F,force);add(M,moment);fs+=norm(force);ms+=norm(moment);
  }
  for(const load of p.nodalLoads)accumulate(nodes.get(load.nodeId).position,[...load.forcesN,...load.momentsNm]);
  for(const n of r.frameNodes)accumulate(n.position,n.incrementalTangentReaction);
  for(const n of r.plateNodes){
   const q=n.incrementalLocalTangentReaction,source=m.plate.nodes.find(v=>v.id===n.id),shared=m.connections.some(v=>v.plateNodeId===n.id);
   assert.ok(Array.isArray(q)&&q.length===3&&q.every(Number.isFinite));
   q.forEach((v,i)=>{if(shared||!source.fixed[i])assert.ok(v===0);});
   const expected=[0,0,-q[0],-q[2],q[1],0];assert.ok(n.incrementalGlobalTangentReaction.every((v,i)=>v===expected[i]));
   assert.deepEqual(n.position,[source.xM,source.yM,m.elevationM]);accumulate(n.position,n.incrementalGlobalTangentReaction);
  }
  for(const n of r.wallNodes){
   const q=n.incrementalLocalTangentReaction,source=m.wall.nodes.find(v=>v.id===n.id),shared=m.wallConnections.some(v=>v.wallNodeId===n.id);
   assert.ok(Array.isArray(q)&&q.length===2&&q.every(Number.isFinite));
   q.forEach((v,i)=>{if(shared||!source.fixed[i])assert.ok(v===0);});
   const expected=[0,0,q[1],0,0,0];expected[axis==='+X'?0:1]=q[0];assert.ok(n.incrementalGlobalTangentReaction.every((v,i)=>v===expected[i]));
   accumulate(n.position,n.incrementalGlobalTangentReaction);
  }
  if(support){
   const q=r.plateNodes.find(n=>n.id==='P4').incrementalLocalTangentReaction;
   support.forEach((v,i)=>{if(v)assert.ok(Math.abs(q[i])>1e-6);});
   assert.ok(norm(r.wallNodes.find(n=>n.id==='W1:0').incrementalLocalTangentReaction)>1e-6);
  }
  // Independent geometric moment from member ends, not from the assembled G matrix.
  for(const a of r.referenceAxialForces){
   const e=m.frame.members.find(e=>e.id===a.id),x=nodes.get(e.from),y=nodes.get(e.to);
   const t=y.position.map((v,i)=>(v-x.position[i])/a.lengthM),du=y.incrementalDisplacementM.map((v,i)=>v-x.incrementalDisplacementM[i]);
   add(C,cross(t,du).map(v=>a.compressionN*v));
  }
  add(M,C);const forceError=norm(F)/Math.max(1,fs),momentError=norm(M)/Math.max(1,ms,norm(C));
  assert.ok(forceError<=1e-8,'complete force balance '+forceError);assert.ok(momentError<=1e-8,'frozen-stress moment balance '+momentError);
  assert.equal(JSON.stringify(p),before);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);
  console.log('support-reaction-case',JSON.stringify({axis,scale,support,forceError,momentError}));
 }
});
