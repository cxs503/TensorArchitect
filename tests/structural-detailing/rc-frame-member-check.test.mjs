import test from 'node:test';
import assert from 'node:assert/strict';
import {runFrame3DLoadCombinations} from '../../dist/core/structural-frame3d.js';
import {checkRcUniaxialInteraction} from '../../dist/core/structural-detailing/rc-uniaxial-interaction.js';
import {checkRcFrameMember} from '../../dist/core/structural-detailing/rc-frame-member-check.js';
import {hashJSON} from '../../dist/core/production-data.js';
const source='Public synthetic independent frame and section, no code design values',modelHash='a'.repeat(64);
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
function fixture(top='+z',supported=false){
 const my=top.endsWith('z'),section={widthMm:300,depthMm:500,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},layers:[{id:'A',centerMm:50,thicknessMm:20,areaMm2:1000,source},{id:'B',centerMm:450,thicknessMm:20,areaMm2:1000,source}]};
 const frameModel={id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source},sourceRevision:7,sourceModelHash:modelHash,nodes:[{id:'A',position:[0,0,0],restraints:supported?[true,true,true,true,false,false]:Array(6).fill(true)},{id:'B',position:[4,0,0],restraints:supported?[false,true,true,false,false,false]:Array(6).fill(false)}],materials:[{id:'M',E:30e9,G:12.5e9,source}],sections:[{id:'S',A:.15,Iy:my?.003125:.001125,Iz:my?.001125:.003125,J:.002,source}],members:[{id:'M1',from:'A',to:'B',materialId:'M',sectionId:'S',localY:[0,1,0],objectId:'BIM1'}],loadCases:[{id:'P',source,nodalLoads:[{nodeId:'B',forces:supported?[-300000,0,0]:[-300000,my?0:20000,my?20000:0],moments:[0,0,0]}],memberLoads:supported?[{memberId:'M1',forcePerLength:[0,my?0:20000,my?20000:0]}]:[]}],combinations:[{id:'C1',source,limitState:'other',factors:[{caseId:'P',factor:1}]},{id:'C2',source,limitState:'other',factors:[{caseId:'P',factor:-1}]}]};
 return {format:'tensorarchitect-rc-frame-member-check',schemaVersion:1,frameModel,samplesPerMember:3,expectedSourceModelSHA256:modelHash,expectedSourceRevision:7,expectedCalculationSHA256:'',memberId:'M1',objectId:'BIM1',sectionId:'S',selection:'combinations',compressionTop:top,basis:source,section};
}
async function bind(p){p.expectedCalculationSHA256=await hashJSON(runFrame3DLoadCombinations(p.frameModel,{samplesPerMember:p.samplesPerMember,residualTolerance:1e-8}));return p;}
test('replay verifies exact source, signed simultaneous forces for four top directions and combinations',async()=>{
 let max=0;for(const top of ['+z','-z','+y','-y']){const p=await bind(fixture(top)),before=JSON.stringify(p),r=await checkRcFrameMember(p);assert.equal(JSON.stringify(p),before);assert.equal(r.sourceCalculationSHA256,p.expectedCalculationSHA256);assert.equal(r.sourceRevision,7);assert.deepEqual(r.selectedCaseIds,['C1','C2']);assert.deepEqual(r.unselectedCaseIds,['P']);
  for(const a of r.actions){const f=a.selection.id==='C1'?1:-1,expectedN=300*f,expectedM=(top.startsWith('+')?1:-1)*20*(4-a.xM)*f;near(a.axialKN,expectedN);near(a.momentKNm,expectedM);max=Math.max(max,Math.abs(a.axialKN-expectedN)/300,Math.abs(a.momentKNm-expectedM)/80);assert.ok(a.frameActionsSI.T===0);}
  assert.equal(r.status,'partial-uniaxial-check');assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.regulatoryComplianceChecked,false);
 }console.log('signed-force-analytic-max',max);
});
test('uniform transverse load exact interior extreme not sampled and matches direct existing RC check',async()=>{
 let max=0;for(const top of ['+z','-z','+y','-y']){const p=await bind(fixture(top,true)),r=await checkRcFrameMember(p);assert.equal(p.samplesPerMember,3);const mids=r.actions.filter(x=>x.station==='interior');assert.equal(mids.length,2);
  for(const a of mids){const f=a.selection.id==='C1'?1:-1,expected=(top.startsWith('+')?-1:1)*40*f;near(a.xM,2);near(a.axialKN,300*f);near(a.momentKNm,expected);max=Math.max(max,Math.abs(a.momentKNm-expected)/40);}
  const direct=await checkRcUniaxialInteraction({format:'tensorarchitect-rc-uniaxial-interaction',schemaVersion:1,memberId:p.memberId,objectId:p.objectId,sourceResultSHA256:p.expectedCalculationSHA256,basis:p.basis,section:p.section,cases:r.sectionalCheck.cases.map(c=>({id:c.id,station:c.station,axialKN:c.axialKN,momentKNm:c.momentKNm,source:c.source}))});assert.deepEqual(r.sectionalCheck,direct);assert.ok(r.controllingAction);
 }console.log('uniform-interior-analytic-max',max);
});
test('overloaded case retains governing simultaneous N/M, source ID and station',async()=>{
 const p=fixture('+z');p.frameModel.loadCases[0].nodalLoads[0].forces[2]=100000;p.selection='load-cases';const r=await checkRcFrameMember(await bind(p));assert.equal(r.status,'requires-correction');assert.equal(r.controllingAction.selection.id,'P');assert.equal(r.controllingAction.xM,0);near(r.controllingAction.axialKN,300);near(r.controllingAction.momentKNm,400);assert.equal(r.engineeringApproved,false);assert.deepEqual(r.unselectedCaseIds,['C1','C2']);
});
test('stale identity or digest, invalid provenance, unsupported variable axial and biaxial actions fail closed',async()=>{
 const changes=[p=>p.expectedSourceModelSHA256='b'.repeat(64),p=>p.expectedSourceRevision=8,p=>p.expectedCalculationSHA256='c'.repeat(64),p=>p.frameModel.loadCases[0].nodalLoads[0].forces[2]++,p=>p.memberId='M2',p=>p.objectId='BIM2',p=>p.sectionId='S2',p=>p.basis='',p=>p.compressionTop='auto',p=>p.section.concrete.source='',p=>p.samplesPerMember=2.5];
 for(const change of changes){const p=await bind(fixture());change(p);await assert.rejects(()=>checkRcFrameMember(p));}
 for(const change of [p=>p.frameModel.loadCases[0].memberLoads=[{memberId:'M1',forcePerLength:[1,0,0]}],p=>p.frameModel.loadCases[0].nodalLoads[0].forces[1]=100,p=>p.frameModel.combinations=[],p=>p.frameModel.sourceRevision=null,p=>p.frameModel.loadCases[0].nodalLoads[0].forces[2]=1e8]){const p=fixture();change(p);await bind(p);await assert.rejects(()=>checkRcFrameMember(p));}
});
test('asymmetric reinforcement reflection preserves physical signed section resistance',async()=>{
 const p=fixture('+z');p.section.layers[0].areaMm2=600;await bind(p);const a=await checkRcFrameMember(p);const q=structuredClone(p);q.compressionTop='-z';q.section.layers.forEach(l=>l.centerMm=500-l.centerMm);const b=await checkRcFrameMember(q);let max=0;
 assert.equal(a.actions.length,b.actions.length);
 for(let i=0;i<a.actions.length;i++){const v=a.sectionalCheck.cases[i],w=b.sectionalCheck.cases[i];near(v.axialKN,w.axialKN);near(v.momentKNm,-w.momentKNm);near(v.bounds.minMomentKNm,-w.bounds.maxMomentKNm);near(v.bounds.maxMomentKNm,-w.bounds.minMomentKNm);assert.equal(v.passed,w.passed);max=Math.max(max,Math.abs(v.bounds.minMomentKNm+w.bounds.maxMomentKNm)/Math.max(1,Math.abs(v.bounds.minMomentKNm)),Math.abs(v.bounds.maxMomentKNm+w.bounds.minMomentKNm)/Math.max(1,Math.abs(v.bounds.maxMomentKNm)));}console.log('asymmetric-reflection-max',max);
});
test('shear and torsion remain in the paired actions and cannot become a full approval',async()=>{
 const p=fixture('+z');p.frameModel.loadCases[0].nodalLoads[0].moments=[1250,0,0];const r=await checkRcFrameMember(await bind(p));const a=r.actions.find(v=>v.selection.id==='C1'&&v.station==='end-i');near(Math.abs(a.frameActionsSI.Vz),20000);near(a.frameActionsSI.T,1250);assert.equal(r.status,'partial-uniaxial-check');assert.equal(r.readyForConstruction,false);assert.equal(r.regulatoryComplianceChecked,false);
});
import './elastic-bolt-group.test.mjs';
