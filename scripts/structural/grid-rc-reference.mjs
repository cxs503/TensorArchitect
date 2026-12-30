import assert from 'node:assert/strict';
import {hashJSON} from '../../dist/core/production-data.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {runPreparedBimBuildingCombinations} from '../../dist/core/structural/bim-building-load-combinations.js';
import {buildBimCombinationRcReference} from '../../dist/core/structural-detailing/rc-bim-combination-reference.js';
import {buildBimRcHoopReference} from '../../dist/core/structural-detailing/rc-bim-hoop-reference.js';
import {buildBimRcCageReference} from '../../dist/core/structural-detailing/rc-bim-cage-reference.js';
const source='Public synthetic RC trial only; not a code design';
export async function runGridRcReference(input){
 const evidence=[],allMembers=process.argv.includes('--all-members');
 const grids=[[2,2.5,3.5],[3,3,3]],selectors=process.argv.filter(v=>v.startsWith('--storeys'));
 assert.ok(selectors.length<=1&&(!selectors.length||/^--storeys=[23]$/.test(selectors[0])),'Expected at most one --storeys=2 or --storeys=3');
 const selected=selectors.length?grids.filter(g=>g[0]===Number(selectors[0].split('=')[1])):grids;
 for(const [nz,dx,dy] of selected){
  const original=await input(nz,dx,dy),snapshot=structuredClone(original),records=[];let old;
  for(const opened of [false,true]){
   const g=structuredClone(original);
   if(opened){g.project.revision++;g.project.bim.elements.find(v=>v.id==='SLAB'+nz).geometry.holes=[[[dx,dy],[dx,2*dy],[2*dx,2*dy],[2*dx,dy]]];g.plates.at(-1).parameters.cellLoads=g.plates.at(-1).parameters.cellLoads.filter(v=>v.id!=='E1:1');g.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(g.project));}
   const q=structuredClone(g);q.frame.loadCases[0].id='Q';for(const n of q.frame.loadCases[0].nodalLoads)n.forces[2]=-3000;for(const p of q.plates)for(const e of p.parameters.cellLoads)e.pressurePa=500;
   const combinations=[[1,1],[1.2,1.5]].map(([a,b],i)=>({id:`C${i}`,source,factors:[{caseId:'G',factor:a},{caseId:'Q',factor:b}]}));
   const pack=await runPreparedBimBuildingCombinations({expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source,input:g},{id:'Q',source,input:q}],combinations});
   assert.equal(pack.report.status,'candidate-combinations-solved',JSON.stringify(pack.report.gaps));
   const section={widthMm:400,depthMm:400,source,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source},patches:[-140,140].flatMap(x=>[-140,140].map(y=>({id:`P${x}_${y}`,xMm:x,yMm:y,widthMm:20,depthMm:20,source})))};
   const members=g.frame.memberAssignments.filter(m=>g.project.bim.elements.some(o=>o.id===m.objectId&&(o.category==='column'||allMembers&&o.category==='beam'))).map(m=>({memberId:m.id,objectId:m.objectId,materialId:m.materialId,sectionId:m.sectionId,sectionAxes:{x:'+y',y:'+z'},basis:source,section}));
   const request={project:g.project,combinationReport:pack.report,expectedReportSHA256:pack.reportSHA256,members};
   const rc=await buildBimCombinationRcReference(request);assert.equal(rc.report.status,allMembers?'discrete-reference':'partial-reference');assert.equal(rc.report.quantityRelease,false);assert.equal(rc.report.coverage.filter(v=>v.status==='missing-explicit-section-mapping').length,g.frame.memberAssignments.length-members.length);
   let actions=0,maxResidual=0;
   for(const m of rc.report.replay.members)for(const a of m.actions){
    const c=pack.report.combinations.results.find(v=>v.id===a.caseId),e=c.result.frameMembers.find(v=>v.id===m.memberId).localEndForces,i=a.station==='end-i';
    const expected=i?[e[0]/1000,e[4]/1000,-e[5]/1000]:[-e[6]/1000,-e[10]/1000,e[11]/1000];
    const actual=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];for(let j=0;j<3;j++)assert.ok(Math.abs(actual[j]-expected[j])<1e-10,JSON.stringify({actual,expected}));
    assert.ok(a.sectionalCheck.converged,JSON.stringify(a.sectionalCheck));maxResidual=Math.max(maxResidual,a.sectionalCheck.maxScaledResidual);actions++;
   }
   assert.equal(actions,members.length*4);assert.ok(maxResidual<=1e-8);
   const lengthUm=new Map(members.map(m=>{const g0=g.project.bim.elements.find(o=>o.id===m.objectId).geometry;assert.equal(g0.kind,'segment');const length=Math.hypot(...g0.end.map((v,i)=>v-g0.start[i]))*1e6;assert.ok(Math.abs(length-Math.round(length))<1e-6&&length>100000);return [m.memberId,Math.round(length)];}));
   const hoopMembers=members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:null,geometry:{diameterMm:10,coverMm:30,innerRadiusMm:20,densityKgM3:7850,surfaceChordToleranceMm:.5,radialSides:8,geometrySource:source,densitySource:source},steel:{yieldMPa:400,effectiveStressMPa:300,source},truss:{leverArmXmm:300,leverArmYmm:300,cotTheta:1,source},stations:{endCoverUm:30000,minimumClearGapUm:20000,firstCenterUm:50000,lastCenterUm:lengthUm.get(m.memberId)-50000,source},candidates:[{id:'P100',maximumPitchUm:100000,source}]}));
   for(const h of hoopMembers)h.sectionSHA256=await hashJSON(section);
   const hoopRequest={referenceRequest:request,reference:rc,expectedReferenceSHA256:rc.reportSHA256,hoopMembers};const hoop=await buildBimRcHoopReference(hoopRequest);assert.equal(hoop.report.quantityRelease,false);assert.equal(hoop.report.coverage.filter(v=>v.status==='missing-explicit-section-mapping').length,g.frame.memberAssignments.length-members.length);
   const rings=hoop.report.hoops.members.reduce((s,m)=>s+m.rings.length,0);assert.ok(hoop.report.hoops.members.every(m=>m.status==='conditional-nominal-candidate'),JSON.stringify(hoop.report.hoops.members.map(m=>({status:m.status,reason:m.reason}))));
   let expectedRings=0;for(const m of hoop.report.hoops.members){const length=lengthUm.get(m.memberId),n=Math.ceil((length-100000)/100000)+1,positions=m.rings.map(v=>v.stationUm);assert.equal(positions.length,n);assert.equal(positions[0],50000);assert.equal(positions.at(-1),length-50000);assert.ok(positions.slice(1).every((v,i)=>v-positions[i]>=30000&&v-positions[i]<=100000));expectedRings+=n;}assert.equal(rings,expectedRings);
   const assignments=hoopMembers.map(h=>({memberId:h.memberId,objectId:h.objectId,sectionSHA256:h.sectionSHA256,bars:section.patches.map(p=>({id:p.id,xMm:p.xMm,yMm:p.yMm,diameterMm:Math.sqrt(1600/Math.PI)})),geometry:{sideCoverMm:30,startCoverMm:40,endCoverMm:40,minimumGapMm:20,densityKgM3:7850,sides:8,geometrySource:source,densitySource:source,clearanceSource:source},minimumLinkGapMm:2}));
   const cage=await buildBimRcCageReference({hoopRequest,hoopReference:hoop,expectedHoopSHA256:hoop.reportSHA256,assignments});
   const accepted=cage.report.coverage.filter(v=>v.status==='nominal-cage-reference');assert.equal(accepted.length,members.length,JSON.stringify(cage.report.coverage.filter(v=>assignments.some(a=>a.memberId===v.memberId))));assert.equal(cage.report.quantityRelease,false);
   const mass=accepted.reduce((sum,v)=>sum+v.nominalCageMassKg,0),r=25,L=2*(330+330-4*r)+2*Math.PI*r,expectedMass=members.reduce((sum,m)=>sum+4*400*(lengthUm.get(m.memberId)/1000-80)*7850/1e9,0)+rings*Math.PI*25*L*7850/1e9;assert.ok(Math.abs(mass-expectedMass)<1e-8);
   if(old){await assert.rejects(()=>buildBimCombinationRcReference({...request,combinationReport:old.report,expectedReportSHA256:old.reportSHA256}),/Stale/);assert.notEqual(old.reportSHA256,pack.reportSHA256);}
   old=pack;records.push({opened,projectSHA256:g.expectedProjectSHA256,combinationReportSHA256:pack.reportSHA256,rcSHA256:rc.reportSHA256,hoopSHA256:hoop.reportSHA256,actions,maxResidual,rings,cages:accepted.length,cageFiles:Object.keys(cage.files).length,cageMassKg:mass,cageManifestSHA256:cage.manifestSHA256,selectedMembers:members.length,beamMembers:members.filter(m=>g.project.bim.elements.find(o=>o.id===m.objectId).category==='beam').length,expectedRings,missingSectionMappings:g.frame.memberAssignments.length-members.length,quantityRelease:false});
   console.error(JSON.stringify({event:'rc-revision-checked',nz,dx,dy,record:records.at(-1)}));
  }
  assert.deepEqual(original,snapshot);evidence.push({nz,dx,dy,records});console.error(JSON.stringify({event:'rc-grid-complete',nz,dx,dy,records}));
 }
 console.log(JSON.stringify(evidence,null,2));
}
