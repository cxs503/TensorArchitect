import test from 'node:test';
import assert from 'node:assert/strict';
import {runFrame3DLoadCombinations} from '../../dist/core/structural-frame3d.js';
import {replayRcFrameBiaxial as replay} from '../../dist/core/structural-detailing/rc-frame-biaxial-replay.js';
import {hashJSON} from '../../dist/core/production-data.js';
const source='Public synthetic explicit force and centroid mapping',modelHash='a'.repeat(64);
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
function fixture(supported=false){
 const section={widthMm:300,depthMm:500,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},patches:[-100,100].flatMap(x=>[-200,200].map(y=>({id:`B${x}:${y}`,xMm:x,yMm:y,widthMm:25,depthMm:20,source})))};
 const frameModel={id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source},sourceRevision:7,sourceModelHash:modelHash,nodes:[{id:'A',position:[0,0,0],restraints:supported?[true,true,true,true,false,false]:Array(6).fill(true)},{id:'B',position:[4,0,0],restraints:supported?[false,true,true,false,false,false]:Array(6).fill(false)}],materials:[{id:'M',E:30e9,G:12.5e9,source}],sections:[{id:'S',A:.15,Iy:.003125,Iz:.001125,J:.002,source}],members:[{id:'M1',from:'A',to:'B',materialId:'M',sectionId:'S',localY:[0,1,0],objectId:'BIM1'}],loadCases:[{id:'P',source,nodalLoads:[{nodeId:'B',forces:supported?[-100000,0,0]:[-100000,3000,5000],moments:supported?[0,0,0]:[1250,0,0]}],memberLoads:[{memberId:'M1',forcePerLength:supported?[-10000,3000,5000]:[-10000,0,0]}]}],combinations:[{id:'C1',source,limitState:'other',factors:[{caseId:'P',factor:1}]},{id:'C2',source,limitState:'other',factors:[{caseId:'P',factor:-1}]}]};
 return {format:'tensorarchitect-rc-frame-biaxial-replay',schemaVersion:1,frameModel,samplesPerMember:3,expectedSourceModelSHA256:modelHash,expectedSourceRevision:7,expectedCalculationSHA256:'',memberId:'M1',objectId:'BIM1',sectionId:'S',selection:'combinations',sectionAxes:{x:'+y',y:'+z'},basis:source,section};
}
async function bind(p){p.expectedCalculationSHA256=await hashJSON(runFrame3DLoadCombinations(p.frameModel,{samplesPerMember:p.samplesPerMember,residualTolerance:1e-8}));return p;}
function verifyWitness(r){assert.equal(r.status,'discrete-equilibrium-witnesses');assert.ok(r.maxScaledResidual<=1e-8);assert.equal(r.fullLengthVerified,false);assert.equal(r.readyForConstruction,false);assert.equal(r.regulatoryComplianceChecked,false);assert.equal(r.engineeringApproved,false);assert.deepEqual(r.unprovenActionIds,[]);for(const a of r.actions){assert.equal(a.sectionalCheck.sourceResultSHA256,r.sourceCalculationSHA256);assert.ok(a.sectionalCheck.witness);}}
test('cantilever simultaneous signed actions, variable axial force and preserved shear/torsion',async()=>{
 const p=await bind(fixture()),before=JSON.stringify(p),r=await replay(p);verifyWitness(r);assert.equal(JSON.stringify(p),before);assert.equal(r.sourceCalculationSHA256,p.expectedCalculationSHA256);assert.deepEqual(r.selectedCaseIds,['C1','C2']);assert.deepEqual(r.unselectedCaseIds,['P']);let err=0;
 for(const a of r.actions){const f=a.selection.id==='C1'?1:-1,l=4-a.xM,expected=[(100+10*l)*f,5*l*f,3*l*f],actual=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];for(let i=0;i<3;i++){near(actual[i],expected[i]);err=Math.max(err,Math.abs(actual[i]-expected[i])/Math.max(1,Math.abs(expected[i])));}near(Math.abs(a.frameActionsSI.Vy),3000);near(Math.abs(a.frameActionsSI.Vz),5000);near(a.frameActionsSI.T,1250*f);}
 console.log('cantilever analytical max relative',err,'witness residual',r.maxScaledResidual,'stations',r.actions.length);
});
test('uniform loads include exact simultaneous interior extrema missed by native sample grid',async()=>{
 const p=await bind(fixture(true)),r=await replay(p);verifyWitness(r);let err=0;for(const a of r.actions){const f=a.selection.id==='C1'?1:-1,x=a.xM,expected=[(100+10*(4-x))*f,-5*x*(4-x)/2*f,-3*x*(4-x)/2*f],actual=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];for(let i=0;i<3;i++){near(actual[i],expected[i]);err=Math.max(err,Math.abs(actual[i]-expected[i])/Math.max(1,Math.abs(expected[i])));}}
 for(const id of ['C1','C2']){const a=r.actions.find(a=>a.selection.id===id&&Math.abs(a.xM-2)<1e-10);assert.ok(a);near(Math.abs(a.demand.momentXKNm),10);near(Math.abs(a.demand.momentYKNm),6);}
 console.log('uniform load analytical max relative',err,'witness residual',r.maxScaledResidual,'stations',r.actions.length);
});
test('all eight explicit axis mappings retain simultaneous moments; asymmetric section reflection/exchange',async()=>{
 const p=await bind(fixture());p.section.patches.pop();const ref=await replay(p);verifyWitness(ref);
 for(const a of ['+y','-y','+z','-z'])for(const b of ['+y','-y','+z','-z'])if(a[1]!==b[1]){const q=structuredClone(p);q.sectionAxes={x:a,y:b};const swapped=a[1]==='z';if(swapped){[q.section.widthMm,q.section.depthMm]=[q.section.depthMm,q.section.widthMm];for(const v of q.section.patches){[v.xMm,v.yMm]=[v.yMm,v.xMm];[v.widthMm,v.depthMm]=[v.depthMm,v.widthMm];}}for(const v of q.section.patches){if(a[0]==='-')v.xMm*=-1;if(b[0]==='-')v.yMm*=-1;}
  const out=await replay(q);verifyWitness(out);assert.equal(out.actions.length,ref.actions.length);for(let i=0;i<out.actions.length;i++){const d=ref.actions[i].demand,e=out.actions[i].demand;near(e.axialKN,d.axialKN);near(e.momentXKNm,(b[0]==='-'?-1:1)*(swapped?d.momentYKNm:d.momentXKNm));near(e.momentYKNm,(a[0]==='-'?-1:1)*(swapped?d.momentXKNm:d.momentYKNm));}
 }
});
test('unproven stations are retained and other stations still evaluated, not a full-length pass',async()=>{
 const p=fixture();p.frameModel.loadCases[0].nodalLoads[0].forces=[-100000,100000,100000];p.selection='load-cases';const r=await replay(await bind(p));assert.equal(r.status,'station-equilibrium-not-demonstrated');assert.ok(r.unprovenActionIds.length);assert.ok(r.actions.some(a=>a.sectionalCheck.converged));for(const a of r.actions.filter(a=>r.unprovenActionIds.includes(a.id)))assert.equal(a.sectionalCheck.witness,null);assert.equal(r.fullLengthVerified,false);assert.equal(r.engineeringApproved,false);
});
test('stale calculation, model, member, orientation, section and failed frame inputs fail closed',async()=>{
 const changes=[p=>p.expectedSourceModelSHA256='b'.repeat(64),p=>p.expectedSourceRevision=8,p=>p.expectedCalculationSHA256='c'.repeat(64),p=>p.frameModel.loadCases[0].nodalLoads[0].forces[2]++,p=>p.memberId='M2',p=>p.objectId='BIM2',p=>p.sectionId='S2',p=>p.basis='',p=>p.sectionAxes={x:'+y',y:'-y'},p=>p.sectionAxes.x='auto',p=>p.section.patches=[],p=>p.samplesPerMember=2.5];
 for(const change of changes){const p=await bind(fixture());change(p);await assert.rejects(()=>replay(p));}
 for(const change of [p=>p.frameModel.combinations=[],p=>p.frameModel.loadCases[0].nodalLoads[0].forces[2]=1e8]){const p=fixture();change(p);await bind(p);await assert.rejects(()=>replay(p));}
});

import "./rc-frame-shear-torsion.test.mjs";

import "./rc-straight-bond.test.mjs";

import "./rc-footing-biaxial-replay.test.mjs";
