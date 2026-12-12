import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRcSectionStrain,checkRcUniaxialInteraction} from '../../dist/core/structural-detailing/rc-uniaxial-interaction.js';
const source='Public synthetic explicit constitutive assumptions, not code values';
const section=()=>({widthMm:300,depthMm:500,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},layers:[{id:'A',centerMm:50,thicknessMm:20,areaMm2:1000,source},{id:'B',centerMm:450,thicknessMm:20,areaMm2:1000,source}]});
const fixture=()=>({format:'tensorarchitect-rc-uniaxial-interaction',schemaVersion:1,memberId:'M1',objectId:'B1',sourceResultSHA256:'a'.repeat(64),basis:source,section:section(),cases:[{id:'L1',station:'end-i',axialKN:0,momentKNm:100,source},{id:'L2',station:'end-j',axialKN:300,momentKNm:-120,source}]});
const close=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} vs ${b}`);
function independent(s,a,b){
 // Composite midpoint, 100000 equal strips: independent of polynomial splitting.
 const n=100000,dy=s.depthMm/n;let N=0,M=0;
 for(let j=0;j<n;j++){const y=(j+.5)*dy,e=a+(b-a)*y/s.depthMm,steelWidth=s.layers.reduce((v,l)=>v+(Math.abs(y-l.centerMm)<l.thicknessMm/2?l.areaMm2/l.thicknessMm:0),0),r=Math.max(0,Math.min(1,e/s.concrete.peakStrain)),fc=s.concrete.strengthMPa*(2*r-r*r),fs=Math.max(-s.steel.yieldMPa,Math.min(s.steel.yieldMPa,s.steel.modulusMPa*e)),f=dy*((s.widthMm-steelWidth)*fc+steelWidth*fs);N+=f;M+=f*(s.depthMm/2-y);}
 return [N/1000,M/1e6];
}
test('uniform tension/compression and linear elastic tension field match independent closed forms',()=>{
 const s=section(),A=2000,Ac=150000-A,E=200000,I=2*(1000*200**2+1000*20**2/12);
 for(const [a,b,N] of [[-.025,-.025,-400*A/1000],[.0035,.0035,(25*Ac+400*A)/1000]]){const r=evaluateRcSectionStrain({section:s,strainAtTop:a,strainAtBottom:b});close(r.axialKN,N,1e-12);close(r.momentKNm,0,1e-10);}
 const a=-.0002,b=-.0006,r=evaluateRcSectionStrain({section:s,strainAtTop:a,strainAtBottom:b});close(r.axialKN,E*A*(a+b)/2/1000,1e-12);close(r.momentKNm,-E*(b-a)/500*I/1e6,1e-12);
});
test('nonlinear stress integration matches independent strip quadrature',()=>{
 const s=section();let error=0;for(const [a,b] of [[.0035,-.01],[-.01,.0035],[.0015,-.0005],[.0025,.001],[.0035,-.002]]){const r=evaluateRcSectionStrain({section:s,strainAtTop:a,strainAtBottom:b}),v=independent(s,a,b);close(r.axialKN,v[0],1e-7);close(r.momentKNm,v[1],1e-7);error=Math.max(error,Math.abs(r.axialKN-v[0])/Math.max(1,Math.abs(v[0])),Math.abs(r.momentKNm-v[1])/Math.max(1,Math.abs(v[1])));}console.log('independent strip maximum relative error',error);
});
test('paired signed actions, equilibrium, symmetric and reflected asymmetric layers, no mixed envelope',async()=>{
 const p=fixture(),r=await checkRcUniaxialInteraction(p);assert.equal(r.status,'calculated');assert.equal(r.engineeringApproved,false);assert.equal(r.sourceResultSHA256,p.sourceResultSHA256);assert.equal(r.inputSHA256.length,64);
 let max=0;for(const c of r.cases){close(c.bounds.minMomentKNm,-c.bounds.maxMomentKNm);for(const q of [c.bounds.topCompressionPath,c.bounds.bottomCompressionPath]){close(q.axialKN,c.axialKN);max=Math.max(max,q.relativeAxialResidual);}}
 p.section.layers[0].areaMm2=600;const a=await checkRcUniaxialInteraction(p);p.section.layers.forEach(l=>l.centerMm=500-l.centerMm);p.cases.forEach(c=>c.momentKNm*=-1);const b=await checkRcUniaxialInteraction(p);for(let i=0;i<a.cases.length;i++){close(a.cases[i].bounds.maxMomentKNm,-b.cases[i].bounds.minMomentKNm);close(a.cases[i].bounds.minMomentKNm,-b.cases[i].bounds.maxMomentKNm);assert.equal(a.cases[i].passed,b.cases[i].passed);}
 console.log('symmetric capacity results',JSON.stringify(r.cases.map(c=>({id:c.id,N:c.axialKN,min:c.bounds.minMomentKNm,max:c.bounds.maxMomentKNm}))),'max equilibrium',max);
});
test('failed axial and signed moment demands retain case IDs and cannot pass',async()=>{
 const p=fixture();p.cases.push({id:'AX',station:'end-j',axialKN:5000,momentKNm:0,source},{id:'NEG',station:'end-i',axialKN:0,momentKNm:-1000,source});const r=await checkRcUniaxialInteraction(p);assert.equal(r.status,'requires-correction');assert.deepEqual(r.failedCaseIds,['AX','NEG']);assert.equal(r.controllingCaseId,'AX');assert.equal(r.cases[2].bounds,null);assert.equal(r.cases[3].momentKNm,-1000);
});
test('invalid provenance, geometry, material, duplicate/missing and unsigned-action fields rejected',async()=>{
 for(const change of [p=>p.sourceResultSHA256='bad',p=>p.basis='',p=>p.section.concrete.source='',p=>p.section.steel.ultimateStrain=.0001,p=>p.section.layers[0].centerMm=5,p=>p.section.layers[1].centerMm=55,p=>p.section.layers[0].areaMm2=6001,p=>p.cases=[],p=>p.cases[1].id='L1',p=>delete p.cases[0].momentKNm,p=>p.cases[0].source='',p=>p.cases[0].extra=1]){const p=fixture();change(p);await assert.rejects(()=>checkRcUniaxialInteraction(p));}
});
test('capacity boundaries and pure axial endpoints match independently solved strain paths',async()=>{
 const p=fixture();p.cases.push({id:'T',station:'end-i',axialKN:-800,momentKNm:0,source},{id:'C',station:'end-j',axialKN:4500,momentKNm:0,source});const r=await checkRcUniaxialInteraction(p);assert.equal(r.status,'calculated');
 // Independently select the governing material strain limit, then solve the
 // strip-integral force root in physical extreme-strain coordinates.
 const eu=p.section.concrete.ultimateStrain,es=p.section.steel.ultimateStrain,h=p.section.depthMm,far=Math.max(...p.section.layers.map(l=>l.centerMm+l.thicknessMm/2)),bottomAtTransition=eu+(-es-eu)*h/far;
 const transitionN=independent(p.section,eu,bottomAtTransition)[0];
 let error=0;for(let i=0;i<2;i++){const N=p.cases[i].axialKN;const steelControls=N<transitionN;
 const field=x=>steelControls?[x,x+(-es-x)*h/far]:[eu,x];let lo=steelControls?-es:bottomAtTransition,hi=eu;
 for(let k=0;k<45;k++){const mid=(lo+hi)/2;if(independent(p.section,...field(mid))[0]<N)lo=mid;else hi=mid;}
 const v=independent(p.section,...field((lo+hi)/2))[1];close(r.cases[i].bounds.maxMomentKNm,v,1e-7);error=Math.max(error,Math.abs(r.cases[i].bounds.maxMomentKNm-v)/Math.abs(v));}
 console.log('independent capacity-root maximum relative error',error);
 p.cases[2].momentKNm=1;const q=await checkRcUniaxialInteraction(p);assert.equal(q.controllingCaseId,'T');assert.equal(q.cases[2].passed,false);
});

import './rc-frame-member-check.test.mjs';

import './rc-longitudinal-bar-solids.test.mjs';
