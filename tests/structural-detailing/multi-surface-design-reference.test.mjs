import test from 'node:test';
import assert from 'node:assert/strict';
import {hashJSON} from '../../dist/core/production-data.js';
import {solveMultiSurfaceCombinationStability} from '../../dist/core/structural/coupled-frame-stability.js';
import {buildMultiSurfaceDesignReference} from '../../dist/core/structural-detailing/multi-surface-design-reference.js';
const src='Independent synthetic reference',xy=[[0,0],[3,0],[3,3],[0,3]],E=30e9;
async function fixture(scale=1,rev=1,surfaceLoad=0){
 const sha=await hashJSON({source:src,scale,rev,...(surfaceLoad?{surfaceLoad}:{})}),nodes=[],members=[],plates=[],walls=[],footings=[],nodalLoads=[];
 for(let j=0;j<=4;j++)for(let i=0;i<4;i++)nodes.push({id:'N'+j+'_'+i,position:[...xy[i],3*j],restraints:Array(6).fill(j===0)});
 for(let j=1;j<=4;j++){
  for(let i=0;i<4;i++){
   const id='C'+j+'_'+i;
   members.push({id,objectId:'OBJ'+id,from:'N'+(j-1)+'_'+i,to:'N'+j+'_'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});
   nodalLoads.push({nodeId:'N'+j+'_'+i,forces:[j===4&&i===0?2*surfaceLoad:0,0,-scale*40000],moments:[0,0,0]});
  }
  plates.push({id:'P'+j,objectId:'SLAB'+j,elevationM:3*j,elevationSource:src,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.12,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:surfaceLoad,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({surfaceNodeId:'P'+i,frameNodeId:'N'+j+'_'+i,source:src}))});
  walls.push({id:'W'+j,objectId:'WALL'+j,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis:'+X',originM:[0,0,3*(j-1)],lengthM:3,heightM:3,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.12,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[j===1&&i<2,j===1&&i<2],force:[0,0],supportSource:src,loadSource:src}))},connections:[[0,0],[0,1],[1,0],[1,1]].map(([h,i])=>({surfaceNodeId:'W'+i+':'+h,frameNodeId:'N'+(j-1+h)+'_'+i,source:src}))});
 }
 for(let i=0;i<4;i++){
  footings.push({id:'F'+i,objectId:'BASE'+i,nodeId:'N0_'+i,centerM:[...xy[i],0],lengthM:1.5,widthM:1.5,subgradeModulusNPerM3:1e9,source:src});
  nodalLoads.push({nodeId:'N0_'+i,forces:[0,0,-22500],moments:[0,0,0]});
 }
 const frame={id:'F',sourceModelHash:sha,sourceRevision:rev,units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.4*.4,Iy:.4**4/12,Iz:.4**4/12,J:.0036,source:src}],loadCases:[{id:'L',source:src,nodalLoads}]};
 const model={frame,plates,walls,footings},request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:rev,expectedSourceModelSHA256:sha,expectedModelSHA256:await hashJSON(model)};
 const stabilityRequest={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:{format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request}],combinations:[{id:'characteristic',source:src,factors:[{caseId:'G',factor:1}]},{id:'strength',source:src,factors:[{caseId:'G',factor:2}]}]}};
 const s=await solveMultiSurfaceCombinationStability(stabilityRequest),c=s.combinationResult,combinationSHA256=await hashJSON(c);
 const assignments=footings.map((f,i)=>({footingId:f.id,objectId:f.objectId,supportMemberId:'C1_'+i,faceOffsetsM:[-.2,.2,-.2,.2],source:src,combinationSHA256}));
 const ledgers=c.results.flatMap(e=>footings.map(f=>({footingId:f.id,objectId:f.objectId,caseId:e.id,caseModelSHA256:e.result.modelSHA256,combinationSHA256,thicknessM:.4,unitWeightNPerM3:25000,selfWeightFactor:e.id==='characteristic'?1:2,otherUniformDownPa:0,shearOffsetsM:[-.35,.35,-.35,.35],punchingBoundsM:[-.45,.45,-.45,.45],source:src})));
 const conditions=footings.slice(0,3).map((f,i)=>({footingId:f.id,objectId:f.objectId,caseId:'characteristic',caseModelSHA256:c.results[0].result.modelSHA256,combinationSHA256,correctedBearingPa:i===0?1:1e6,loadBasis:'reviewed-characteristic-combination',grossGravityComplete:true,source:src}));
 const section={widthMm:400,depthMm:400,patches:[-140,140].flatMap((x,i)=>[-140,140].map((y,j)=>({id:'B'+i+j,xMm:x,yMm:y,widthMm:16,depthMm:16,source:src}))),concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source:src},source:src};
 const mappings=members.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section}));
 return {format:'tensorarchitect-multi-surface-design-reference',schemaVersion:1,stabilityRequest,expectedStabilitySHA256:await hashJSON(s),bearing:{caseIds:['characteristic'],assignments,ledgers,conditions},members:mappings};
}
test('fresh four-storey stability, bearing and RC witnesses share a source and simultaneous cases',async()=>{
 const p=await fixture(),r=await buildMultiSurfaceDesignReference(p);
 assert.equal(r.caseReviews.length,2);assert.equal(r.stability.stabilityReviews[0].stability.execution.freeDofs,108);
 assert.equal(r.rc.members.length,16);assert.equal(r.rc.members.flatMap(m=>m.actions).length,64);assert.equal(r.rc.unproven.length,0);
 const base=r.caseReviews[0],strength=r.caseReviews[1];
 assert.equal(base.bearingRows[0].status,'exceeds-bearing-limit');assert.equal(base.bearingRows[3].status,'missing-reviewed-bearing-conditions');
 assert.ok(strength.bearingRows.every(v=>v.status==='not-selected-for-bearing'));
 assert.equal(base.requiresCorrection,true);assert.equal(base.incompleteInputs,true);assert.equal(strength.incompleteInputs,true);assert.equal(r.engineeringApproved,false);assert.equal(r.quantityRelease,false);
 for(const c of r.stability.combinationResult.results){
  // Independent global vertical balance and per-footing affine corner mean.
  const applied=-c.request.model.frame.loadCases[0].nodalLoads.reduce((a,v)=>a+v.forces[2],0);
  const sum=c.result.footings.reduce((a,f)=>a+f.centerReaction[0],0);
  // Fixed wall membrane rows can carry part of the reaction; use full assembled frame reaction for the independent global balance.
  const vertical=c.result.frameNodes.reduce((a,n)=>a+n.reaction[2],0);
  assert.ok(Math.abs(vertical-applied)<1e-6*applied);
  assert.ok(sum>0&&sum<=applied*(1+1e-8));
  for(const f of c.result.footings)assert.ok(Math.abs(f.pressurePa.reduce((a,b)=>a+b,0)*2.25/4-f.centerReaction[0])<1e-7*f.centerReaction[0]);
  for(const m of r.rc.members){const f=c.result.frameMembers.find(v=>v.id===m.memberId);for(const a of m.actions.filter(v=>v.caseId===c.id)){assert.equal(a.caseModelSHA256,c.result.modelSHA256);assert.ok(Math.abs(a.demand.axialKN-(a.station==='end-i'?f.localEndForces[0]:-f.localEndForces[6])/1000)<1e-10);}}
 }
 console.log('DESIGN_REFERENCE',JSON.stringify({cases:r.caseReviews.map(c=>({id:c.caseId,factor:c.criticalLoadFactorEstimate,bearing:c.bearingRows.map(x=>x.status),members:c.memberRows.map(x=>x.status)})),bearing:r.bearing.report.rows.filter(x=>x.meanPa).map(x=>({id:x.footingId,meanPa:x.meanPa,maxPa:x.maxPa})),unproven:r.rc.unproven.length}));
});
test('revision invalidates old result; missing mappings remain explicit and do not suppress other review',async()=>{
 const p=await fixture(),q=await fixture(1.2,2);await assert.rejects(()=>buildMultiSurfaceDesignReference({...q,expectedStabilitySHA256:p.expectedStabilitySHA256}),/Stale/);
 const old=await buildMultiSurfaceDesignReference(p),next=await buildMultiSurfaceDesignReference(q);assert.notEqual(old.sourceModelSHA256,next.sourceModelSHA256);assert.equal(next.sourceRevision,2);assert.equal(next.rc.unproven.length,0);
 assert.ok(next.bearing.report.rows[0].meanPa>old.bearing.report.rows[0].meanPa);assert.notEqual(next.stabilitySHA256,old.stabilitySHA256);assert.equal(next.rc.members[0].sectionSHA256,old.rc.members[0].sectionSHA256);
 const r=await buildMultiSurfaceDesignReference({...q,bearing:null,members:q.members.slice(0,1)});assert.ok(r.caseReviews.every(c=>c.incompleteInputs&&c.bearingRows.every(v=>v.status==='missing-explicit-bearing-scope')&&c.memberRows.filter(v=>v.status==='missing-explicit-section-mapping').length===15));assert.equal(r.rc.members[0].actions.length,4);
 const other=await buildMultiSurfaceDesignReference({...q,members:[]});assert.ok(other.bearing.report.rows.some(v=>v.status==='within-two-bearing-limits'));assert.ok(other.caseReviews.every(c=>c.memberRows.every(v=>v.status==='missing-explicit-section-mapping')));
 console.log('REVISION_REFERENCE',JSON.stringify({oldMeanPa:old.bearing.report.rows[0].meanPa,newMeanPa:next.bearing.report.rows[0].meanPa,oldFactor:old.caseReviews[0].criticalLoadFactorEstimate,newFactor:next.caseReviews[0].criticalLoadFactorEstimate,oldRevision:old.sourceRevision,newRevision:next.sourceRevision,unproven:next.rc.unproven.length}));
 const b=structuredClone(p);b.bearing.conditions[0].caseId='strength';await assert.rejects(()=>buildMultiSurfaceDesignReference(b),/outside/);
 const c=structuredClone(p);c.members[0].objectId='wrong';await assert.rejects(()=>buildMultiSurfaceDesignReference(c),/identity/);
});
test('four-storey simultaneous surface actions retain every element, signed units and missing design',async()=>{
 const p=await fixture(1,3,1000),r=await buildMultiSurfaceDesignReference(p);
 let maxError=0,maxMoment=0,maxMembrane=0,maxShear=0,count=0;
 const near=(a,b)=>{const err=Math.abs(a-b)/Math.max(1,Math.abs(a),Math.abs(b));maxError=Math.max(maxError,err);assert.ok(err<1e-9,`${a} != ${b}`);};
 for(const c of r.caseReviews){
  assert.equal(c.surfaceRows.length,8);assert.equal(c.incompleteInputs,true);
  const solved=r.stability.combinationResult.results.find(v=>v.id===c.caseId).result;
  for(const row of c.surfaceRows){
   const actual=solved.surfaces.find(v=>v.id===row.surfaceId);assert.equal(row.objectId,actual.objectId);assert.equal(row.caseModelSHA256,solved.modelSHA256);assert.equal(row.actionStatus,'sampled-actions-recovered');assert.equal(row.status,'missing-explicit-surface-design');
   assert.equal(row.elementCount,row.type==='wall'?2:1);assert.equal(row.elements.length,row.elementCount);
   for(const x of row.elements){
    count++;const ns=x.nodeIds.map(id=>actual.nodes.find(n=>n.id===id));
    if(row.type==='wall'){
     // Independent constant-strain triangle from edge differences (nu=0).
     const [a,b,d]=ns,dx=b.position[0]-a.position[0],dz=b.position[2]-a.position[2],ex=d.position[0]-a.position[0],ez=d.position[2]-a.position[2],det=dx*ez-dz*ex;
     const grad=i=>{const u=b.localDisplacement[i]-a.localDisplacement[i],v=d.localDisplacement[i]-a.localDisplacement[i];return [(u*ez-v*dz)/det,(dx*v-ex*u)/det];};
     const gu=grad(0),gv=grad(1),N=[E*gu[0]*.12,E*gv[1]*.12,E/2*(gu[1]+gv[0])*.12];
     Object.values(x.membraneNPerM).forEach((v,i)=>near(v,N[i]));maxMembrane=Math.max(maxMembrane,...N.map(Math.abs));
     assert.deepEqual(row.axes,{u:'+X',v:'+Z'});
    }else{
     // Independent rectangular Q4 center: opposite edge means and mean slopes.
     const q=ns.map(n=>n.localDisplacement),gx=i=>(q[1][i]+q[2][i]-q[0][i]-q[3][i])/6,gy=i=>(q[2][i]+q[3][i]-q[0][i]-q[1][i])/6,avg=i=>q.reduce((s,v)=>s+v[i],0)/4;
     const D=E*.12**3/(12*(1-.2**2)),S=5/6*E*.12/(2*1.2),M=[D*(gx(1)+.2*gy(2)),D*(.2*gx(1)+gy(2)),D*.4*(gy(1)+gx(2))],Q=[S*(gx(0)-avg(1)),S*(gy(0)-avg(2))];
     Object.values(x.bendingNmPerM).forEach((v,i)=>near(v,M[i]));Object.values(x.shearNPerM).forEach((v,i)=>near(v,Q[i]));maxMoment=Math.max(maxMoment,...M.map(Math.abs));maxShear=Math.max(maxShear,...Q.map(Math.abs));
     assert.deepEqual(row.axes,{x:'+X',y:'+Y'});
    }
   }
  }
 }
 assert.equal(count,24);assert.ok(maxMoment>1&&maxMembrane>1&&maxShear>1);
 const [a,b]=r.caseReviews;
 for(let i=0;i<a.surfaceRows.length;i++)for(let j=0;j<a.surfaceRows[i].elements.length;j++){
  const x=a.surfaceRows[i].elements[j],y=b.surfaceRows[i].elements[j];
  for(const key of ['membraneNPerM','bendingNmPerM','shearNPerM'])if(x[key])Object.keys(x[key]).forEach(k=>near(y[key][k],2*x[key][k]));
 }
 assert.equal(r.quantityRelease,false);assert.equal(r.engineeringApproved,false);
 console.log('SURFACE_REFERENCE',JSON.stringify({count,maxError,maxMoment,maxMembrane,maxShear,cases:r.caseReviews.map(c=>({id:c.caseId,objects:c.surfaceRows.length,elements:c.surfaceRows.reduce((s,v)=>s+v.elementCount,0),missingDesign:c.surfaceRows.filter(v=>v.status==='missing-explicit-surface-design').length}))}));
});
test('four-storey Q4 design handoff retains simultaneous Gauss and corner samples, not certified extrema',async()=>{
 const p=await fixture(1,4,1000),r=await buildMultiSurfaceDesignReference({...p,bearing:null,members:[]});
 let count=0,maxError=0,maxCenterDifference=0;
 const near=(a,b)=>{const err=Math.abs(a-b)/Math.max(1,Math.abs(a),Math.abs(b));maxError=Math.max(maxError,err);assert.ok(err<1e-9,`${a} != ${b}`);};
 for(const c of r.caseReviews){
  const solved=r.stability.combinationResult.results.find(v=>v.id===c.caseId).result;
  for(const row of c.surfaceRows.filter(x=>x.type==='plate')){
   const actual=solved.surfaces.find(v=>v.id===row.surfaceId);
   assert.equal(row.sample,'Q4-center-gauss-corners');assert.equal(row.status,'missing-explicit-surface-design');
   for(const x of row.elements){
    const q=x.nodeIds.map(id=>actual.nodes.find(n=>n.id===id).localDisplacement),D=E*.12**3/(12*(1-.2**2)),S=5/6*E*.12/(2*1.2);
    assert.equal(x.samples.length,9);assert.equal(x.fullSpatialEnvelopeVerified,false);assert.equal(new Set(x.samples.map(z=>`${z.r}:${z.s}`)).size,9);
    near(x.samples.filter(z=>z.kind==='gauss').reduce((a,z)=>a+z.areaWeightM2,0),9);
    assert.equal(x.samples.filter(z=>z.kind==='corner').length,4);
    for(const z of x.samples){
     count++;const mix=(a,b,t)=>((1-t)*a+(1+t)*b)/2;
     const gx=i=>mix(q[1][i]-q[0][i],q[2][i]-q[3][i],z.s)/3,gy=i=>mix(q[3][i]-q[0][i],q[2][i]-q[1][i],z.r)/3;
     const M=[D*(gx(1)+.2*gy(2)),D*(.2*gx(1)+gy(2)),D*.4*(gy(1)+gx(2))];
     const edge=(a,b,i)=>(q[b][0]-q[a][0])/3-(q[a][i]+q[b][i])/2;
     const Q=[S*mix(edge(0,1,1),edge(3,2,1),z.s),S*mix(edge(0,3,2),edge(1,2,2),z.r)];
     Object.values(z.bendingNmPerM).forEach((v,i)=>near(v,M[i]));Object.values(z.shearNPerM).forEach((v,i)=>near(v,Q[i]));
     near(z.positionM[0],1.5*(1+z.r));near(z.positionM[1],1.5*(1+z.s));near(z.positionM[2],actual.nodes[0].position[2]);
     maxCenterDifference=Math.max(maxCenterDifference,Math.abs(z.bendingNmPerM.Mx-x.bendingNmPerM.Mx));
    }
    const center=x.samples[0];Object.keys(x.bendingNmPerM).forEach(k=>near(center.bendingNmPerM[k],x.bendingNmPerM[k]));Object.keys(x.shearNPerM).forEach(k=>near(center.shearNPerM[k],x.shearNPerM[k]));
    for(const [k,v] of Object.entries(x.sampledComponentRanges)){const value=p=>p.bendingNmPerM[k]??p.shearNPerM[k];near(value(v.min),Math.min(...x.samples.map(value)));near(value(v.max),Math.max(...x.samples.map(value)));assert.ok(x.samples.includes(v.min)&&x.samples.includes(v.max));}
   }
  }
 }
 assert.equal(count,72);assert.ok(maxCenterDifference>1e-6);assert.equal(r.quantityRelease,false);
 console.log('PLATE_SAMPLE_REFERENCE',JSON.stringify({count,maxError,maxCenterDifference}));
});
test('four-storey fresh slab samples drive isolated nominal bar candidates and revision invalidation',async()=>{
 const p=await fixture(1,5,1000),design={leverArmMm:40,effectiveSteelStressMPa:300,minimumAreaMm2PerM:200,coverMm:15,clearGapMm:5,maximumPitchMm:250,densityKgM3:7850,geometrySource:src,steelSource:src,ruleSource:src};
 const candidates=[{id:'D8',diameterMm:8,maximumPitchMm:200,source:src},{id:'D10',diameterMm:10,maximumPitchMm:200,source:src}];
 const maps=[{surfaceId:'P1',objectId:'SLAB1',design,candidates},{surfaceId:'P2',objectId:'SLAB2',design:{...design,minimumAreaMm2PerM:1e5},candidates},{surfaceId:'P3',objectId:'SLAB3',design:{...design,geometrySource:''},candidates}];
 const r=await buildMultiSurfaceDesignReference({...p,bearing:null,members:[],slabDesigns:maps});
 const [ok,blocked,missing]=r.slabCandidates,q=ok.candidate;
 assert.equal(ok.status,'sampled-steel-candidate-selected');assert.equal(q.selectedCandidateId,'D8');assert.equal(q.format,'tensorarchitect-rc-multi-surface-slab-sampled-candidate');
 assert.equal(q.demandRows.length,18);assert.equal(q.sourceModelSHA256,r.sourceModelSHA256);assert.equal(q.sourceRevision,r.sourceRevision);
 for(const row of q.demandRows){const e=r.caseReviews.find(v=>v.caseId===row.caseId),sample=e.surfaceRows.find(v=>v.surfaceId==='P1').elements.find(v=>v.elementId===row.elementId).samples.find(v=>v.r===row.r&&v.s===row.s);assert.equal(row.caseModelSHA256,e.caseModelSHA256);assert.equal(row.Mx,sample.bendingNmPerM.Mx);assert.equal(row.My,sample.bendingNmPerM.My);assert.equal(row.Mxy,sample.bendingNmPerM.Mxy);
  for(const k of ['topX','topY','bottomX','bottomY'])assert.ok(Math.abs(row.requiredAreaMm2PerM[k]-Math.max(200,Math.max(0,(k.startsWith('top')?1:-1)*(k.endsWith('X')?row.Mx:row.My)+Math.abs(row.Mxy))*1000/(40*300)))<1e-9);
 }
 const a=Math.PI*8**2/4,L=3000-2*(15+4),n=Math.ceil(L/200)+1,mass=4*n*L*a*7850/1e9;
 const pitch=L/(n-1),provided=a*1000/Math.max(pitch,2*(15+4));
 for(const v of Object.values(q.trials.find(v=>v.id==='D8').providedAreaMm2PerM))assert.ok(Math.abs(v-provided)<1e-9);
 assert.equal(q.quantity.count,4*n);assert.equal(q.quantity.lengthMm,4*n*L);assert.ok(Math.abs(q.quantity.massKg-mass)<1e-9);assert.equal(new Set(q.bars.map(v=>v.id)).size,q.bars.length);
 for(const b of q.bars){assert.equal(b.objectId,'SLAB1');assert.ok(Math.abs(Math.hypot(...b.endMm.map((x,i)=>x-b.startMm[i]))-L)<1e-9);assert.ok(Math.abs(b.massKg-L*a*7850/1e9)<1e-9);assert.ok(b.startMm[2]>2940&&b.startMm[2]<3060);}
 assert.equal(blocked.status,'no-demonstrated-candidate');assert.equal(blocked.candidate.bars,null);assert.equal(blocked.candidate.quantity,null);assert.equal(missing.status,'requires-correction');assert.equal(missing.candidate,null);
 assert.ok(r.caseReviews.every(e=>e.incompleteInputs&&e.requiresCorrection&&e.surfaceRows.find(v=>v.surfaceId==='P4').slabCandidateStatus==='missing-explicit-slab-mapping'));
 assert.equal(r.quantityRelease,false);for(const k of ['engineeringApproved','readyForConstruction','physicalBIMMappingVerified','fullSpatialEnvelopeVerified','transverseShearVerified','punchingVerified','anchorageVerified'])assert.equal(q[k],false);
 const next=await fixture(1.2,6,2000),newer=await buildMultiSurfaceDesignReference({...next,bearing:null,members:[],slabDesigns:[maps[0]]});
 assert.notEqual(newer.slabCandidates[0].scheduleSHA256,ok.scheduleSHA256);assert.notEqual(newer.slabCandidates[0].candidate.inputSHA256,q.inputSHA256);assert.equal(newer.slabCandidates[0].candidate.sourceRevision,6);
 assert.deepEqual(newer.slabCandidates[0].candidate.quantity,q.quantity); // unchanged minimum-governed layout, not reused old calculation
 const oldMx=Math.max(...q.demandRows.map(v=>Math.abs(v.Mx))),newMx=Math.max(...newer.slabCandidates[0].candidate.demandRows.map(v=>Math.abs(v.Mx)));assert.ok(oldMx>0&&Math.abs(newMx-2*oldMx)<1e-9);
 const {screenRcMultiSurfaceSlabSamples}=await import('../../dist/core/structural-detailing/rc-slab-bending-bar-schedule.js');
 const plate=r.stability.combinationResult.results[0].request.model.plates[0],actions={sourceModelSHA256:r.sourceModelSHA256,sourceRevision:r.sourceRevision,caseReceipts:r.caseReviews.map(v=>({caseId:v.caseId,caseModelSHA256:v.caseModelSHA256})),plateRows:q.demandRows.map(({requiredAreaMm2PerM,...v})=>v)};
 const bad=structuredClone(actions);bad.plateRows.pop();
 const badSHA=await hashJSON(bad);await assert.rejects(()=>screenRcMultiSurfaceSlabSamples(maps[0],bad,badSHA,plate.model,plate.elevationM),/coverage/);
 await assert.rejects(()=>screenRcMultiSurfaceSlabSamples(maps[0],bad,ok.scheduleSHA256,plate.model,plate.elevationM),/Stale/);
 await assert.rejects(()=>buildMultiSurfaceDesignReference({...next,bearing:null,members:[],slabDesigns:[maps[0]],expectedStabilitySHA256:p.expectedStabilitySHA256}),/Stale/);
 await assert.rejects(()=>buildMultiSurfaceDesignReference({...p,bearing:null,members:[],slabDesigns:[{...maps[0],objectId:'SLAB2'}]}),/identity/);
 console.log('MULTI_SURFACE_SLAB_CANDIDATE',JSON.stringify({cases:r.caseReviews.length,freeDofs:r.stability.stabilityReviews[0].stability.execution.freeDofs,samples:q.demandRows.length,selected:q.selectedCandidateId,quantity:q.quantity,independentMassKg:mass,blocked:blocked.status,missing:missing.status,oldRevision:r.sourceRevision,newRevision:newer.sourceRevision,oldSchedule:ok.scheduleSHA256,newSchedule:newer.slabCandidates[0].scheduleSHA256,oldMaxMx:Math.max(...q.demandRows.map(v=>Math.abs(v.Mx))),newMaxMx:Math.max(...newer.slabCandidates[0].candidate.demandRows.map(v=>Math.abs(v.Mx)))}));
});
import {screenRcMultiSurfaceWallSamples} from '../../dist/core/structural-detailing/rc-wall-membrane-bar-schedule.js';
async function wallFixture(storeys,L,B,H,axis,rev,force){
 const src='Independent synthetic wall benchmark',xy=[[0,0],[L,0],[L,B],[0,B]],E=30e9,sha=await hashJSON({storeys,L,B,H,axis,rev,force}),nodes=[],members=[],plates=[],walls=[],footings=[],nodalLoads=[];
 const edge=axis==='+X'?1:3;
 for(let j=0;j<=storeys;j++)for(let i=0;i<4;i++)nodes.push({id:'N'+j+'_'+i,position:[...xy[i],H*j],restraints:Array(6).fill(j===0)});
 for(let j=1;j<=storeys;j++){
  for(let i=0;i<4;i++){const id='C'+j+'_'+i;members.push({id,objectId:'OBJ'+id,from:'N'+(j-1)+'_'+i,to:'N'+j+'_'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});const f=j===storeys&&i===0?force:0;nodalLoads.push({nodeId:'N'+j+'_'+i,forces:[axis==='+X'?f:0,axis==='+Y'?f:0,-40000],moments:[0,0,0]});}
  plates.push({id:'P'+j,objectId:'SLAB'+j,elevationM:H*j,elevationSource:src,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:1000,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({surfaceNodeId:'P'+i,frameNodeId:'N'+j+'_'+i,source:src}))});
  walls.push({id:'W'+j,objectId:'WALL'+j,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[0,0,H*(j-1)],lengthM:axis==='+X'?L:B,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.2,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[j===1&&i<2,j===1&&i<2],force:[0,0],supportSource:src,loadSource:src}))},connections:[[0,0],[0,1],[1,0],[1,1]].map(([h,i])=>({surfaceNodeId:'W'+i+':'+h,frameNodeId:'N'+(j-1+h)+'_'+(i?edge:0),source:src}))});
 }
 for(let i=0;i<4;i++){footings.push({id:'F'+i,objectId:'BASE'+i,nodeId:'N0_'+i,centerM:[...xy[i],0],lengthM:1.5,widthM:1.5,subgradeModulusNPerM3:1e9,source:src});nodalLoads.push({nodeId:'N0_'+i,forces:[0,0,-22500],moments:[0,0,0]});}
 const frame={id:'F',sourceModelHash:sha,sourceRevision:rev,units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.4*.4,Iy:.4**4/12,Iz:.4**4/12,J:.0036,source:src}],loadCases:[{id:'L',source:src,nodalLoads}]};
 const model={frame,plates,walls,footings},request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:rev,expectedSourceModelSHA256:sha,expectedModelSHA256:await hashJSON(model)};
 const stabilityRequest={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:{format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request}],combinations:[{id:'characteristic',source:src,factors:[{caseId:'G',factor:1}]},{id:'strength',source:src,factors:[{caseId:'G',factor:2}]}]}};
 const s=await solveMultiSurfaceCombinationStability(stabilityRequest);
 return {format:'tensorarchitect-multi-surface-design-reference',schemaVersion:1,stabilityRequest,expectedStabilitySHA256:await hashJSON(s),bearing:null,members:[]};
}
test('different whole buildings drive signed CST wall tie candidates with isolated failures and fresh revision',async()=>{
 const src='Independent synthetic wall benchmark',design={effectiveStressMPa:300,yieldMPa:400,minimumUAreaMm2PerM:200,minimumVAreaMm2PerM:200,coverMm:20,minimumGapMm:10,maximumPitchMm:250,densityKgM3:7850,steelSource:src,detailSource:src,modelSource:src,midplaneSource:src,densitySource:src},candidates=[{id:'D8',diameterMm:8,maximumPitchMm:200,source:src},{id:'D10',diameterMm:10,maximumPitchMm:200,source:src}],map={surfaceId:'W1',objectId:'WALL1',design,candidates};
 for(const [storeys,L,B,H,axis,rev] of [[2,4,3,3.2,'+X',11],[4,3,5,3.5,'+Y',21]]){
  const p=await wallFixture(storeys,L,B,H,axis,rev,3000),maps=[map,{...map,surfaceId:'W2',objectId:'WALL2',design:{...design,minimumUAreaMm2PerM:1e6}}];
  if(storeys>2)maps.push({...map,surfaceId:'W3',objectId:'WALL3',design:{...design,midplaneSource:''}});
  const r=await buildMultiSurfaceDesignReference({...p,wallDesigns:maps}),q=r.wallCandidates[0].candidate;
  assert.equal(r.wallCandidates[0].status,'nominal-tie-layout-selected');assert.equal(q.selectedCandidateId,'D8');assert.equal(q.demandRows.length,4);assert.equal(q.sourceRevision,rev);assert.equal(q.sourceModelSHA256,r.sourceModelSHA256);
  assert.equal(r.wallCandidates[1].status,'no-demonstrated-candidate');assert.equal(r.wallCandidates[1].candidate.bars,null);if(storeys>2){assert.equal(r.wallCandidates[2].status,'requires-correction');assert.equal(r.caseReviews[0].surfaceRows.find(v=>v.surfaceId==='W4').wallCandidateStatus,'missing-explicit-wall-mapping');}
  for(const a of q.demandRows){const e=r.caseReviews.find(v=>v.caseId===a.caseId),el=e.surfaceRows.find(v=>v.surfaceId==='W1').elements.find(v=>v.elementId===a.elementId);assert.equal(a.caseModelSHA256,e.caseModelSHA256);assert.deepEqual([a.Nu,a.Nv,a.Nuv],Object.values(el.membraneNPerM));assert.equal(a.uTieNPerM,Math.max(0,a.Nu+Math.abs(a.Nuv)));assert.equal(a.vTieNPerM,Math.max(0,a.Nv+Math.abs(a.Nuv)));assert.equal(a.diagonalCompressionNPerM,2*Math.abs(a.Nuv));}
  const W=(axis==='+X'?L:B)*1000,h=H*1000,d=8,edge=20+d/2+1e-7,nU=Math.ceil((h-2*edge)/200)+1,nV=Math.ceil((W-2*edge)/200)+1,a=Math.PI*d*d/4,mass=2*a*7850*(nU*(W-40)+nV*(h-40))/1e9;
  assert.equal(q.quantities.count,2*(nU+nV));assert.ok(Math.abs(q.quantities.nominalMassKg-mass)<1e-9);assert.ok(q.bars.every(b=>b.objectId==='WALL1'&&Math.abs(Math.hypot(...b.endMm.map((x,i)=>x-b.startMm[i]))-b.lengthMm)<1e-8));assert.equal(new Set(q.bars.map(b=>b.id)).size,q.bars.length);
  for(const k of ['engineeringApproved','readyForConstruction','physicalBIMMappingVerified','allRequiredCasesVerified','concreteCompressionVerified','anchorageVerified'])assert.equal(q[k],false);assert.equal(r.quantityRelease,false);assert.ok(r.caseReviews.every(e=>e.incompleteInputs&&e.requiresCorrection));
  const wall=r.stability.combinationResult.results[0].request.model.walls[0].model,actions={sourceModelSHA256:r.sourceModelSHA256,sourceRevision:r.sourceRevision,basisSHA256:r.combinationSHA256,caseReceipts:r.caseReviews.map(v=>({caseId:v.caseId,caseModelSHA256:v.caseModelSHA256})),wallRows:q.demandRows.map(({caseId,caseModelSHA256,objectId,elementId,nodeIds,positionM,Nu,Nv,Nuv})=>({caseId,caseModelSHA256,objectId,elementId,nodeIds,positionM,Nu,Nv,Nuv}))};
  assert.equal(await hashJSON(actions),r.wallCandidates[0].scheduleSHA256);const bad=structuredClone(actions);bad.wallRows.pop();await assert.rejects(()=>screenRcMultiSurfaceWallSamples(map,bad,r.wallCandidates[0].scheduleSHA256,wall),/Stale/);const badHash=await hashJSON(bad);await assert.rejects(()=>screenRcMultiSurfaceWallSamples(map,bad,badHash,wall),/coverage/);
  const next=await wallFixture(storeys,L,B,H,axis,rev+1,6000);await assert.rejects(()=>buildMultiSurfaceDesignReference({...next,expectedStabilitySHA256:p.expectedStabilitySHA256,wallDesigns:[map]}),/Stale/);const q2=(await buildMultiSurfaceDesignReference({...next,wallDesigns:[map]})).wallCandidates[0].candidate;assert.notEqual(q.scheduleSHA256,q2.scheduleSHA256);assert.equal(q2.sourceRevision,rev+1);await assert.rejects(()=>buildMultiSurfaceDesignReference({...p,wallDesigns:[{...map,objectId:'WALL2'}]}),/identity/);
  console.log('WALL_WHOLE_BUILDING',JSON.stringify({storeys,axis,freeDofs:r.stability.stabilityReviews[0].stability.execution.freeDofs,quantity:q.quantities,independentMassKg:mass,oldMaxShear:Math.max(...q.demandRows.map(v=>Math.abs(v.Nuv))),newMaxShear:Math.max(...q2.demandRows.map(v=>Math.abs(v.Nuv))),oldRevision:rev,newRevision:rev+1}));
 }
});

import './multi-surface-native-bars.test.mjs';
