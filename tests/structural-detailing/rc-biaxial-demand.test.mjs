import test from 'node:test';
import assert from 'node:assert/strict';
import {solveRcBiaxialDemand as solve} from '../../dist/core/structural-detailing/rc-biaxial-demand.js';
import {evaluateRcBiaxialStrain as evaluate} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
const source='Public synthetic material and simultaneous demand';
const fixture=()=>({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'M1',objectId:'BIM1',sourceResultSHA256:'a'.repeat(64),section:{widthMm:300,depthMm:500,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},patches:[-100,100].flatMap(x=>[-200,200].map(y=>({id:`B${x}:${y}`,xMm:x,yMm:y,widthMm:25,depthMm:20,source})))},demand:{axialKN:0,momentXKNm:0,momentYKNm:0,source}});
const forward=(p,center,gradientXPerMm,gradientYPerMm)=>evaluate({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:p.section,strain:{center,gradientXPerMm,gradientYPerMm,source}});
function demand(p,r){for(const k of ['axialKN','momentXKNm','momentYKNm'])p.demand[k]=r[k];return p;}
function witness(r){assert.equal(r.status,'admissible-equilibrium-witness');assert.ok(r.maxScaledResidual<=1e-8);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.regulatoryComplianceChecked,false);return r.witness.strain;}
const close=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
test('independent elastic full tension N and two moments, strain recovery',async()=>{
 const p=fixture(),E=200000,A=2000,e=-.001,gx=1e-6,gy=2e-6;
 Object.assign(p.demand,{axialKN:E*A*e/1000,momentXKNm:E*A*(200**2+20**2/12)*gy/1e6,momentYKNm:E*A*(100**2+25**2/12)*gx/1e6});
 const r=await solve(p),s=witness(r);close(s.center,e);close(s.gradientXPerMm,gx,1e-11);close(s.gradientYPerMm,gy,1e-11);console.log('elastic residual',r.maxScaledResidual);
});
test('nonlinear combined compression, tension and bending demand round-trip',async()=>{
 let max=0;for(const [e,gx,gy] of [[.0002,6e-6,8e-6],[-.001,12e-6,-8e-6],[.001,5e-6,6e-6],[-.003,10e-6,13e-6],[.002,1e-6,1e-6],[0,0,0]]){
  const p=fixture();demand(p,forward(p,e,gx,gy));const before=JSON.stringify(p),r=await solve(p);witness(r);assert.equal(JSON.stringify(p),before);assert.equal(r.sourceResultSHA256,p.sourceResultSHA256);max=Math.max(max,r.maxScaledResidual);
 }console.log('nonlinear residual max',max);
});
test('asymmetric patches and axis reflection/exchange preserve simultaneous forces',async()=>{
 const p=fixture();p.section.patches.pop();demand(p,forward(p,.0002,6e-6,8e-6));const a=await solve(p);witness(a);
 const q=structuredClone(p);q.section.patches.forEach(v=>v.xMm=-v.xMm);q.demand.momentYKNm*=-1;const b=await solve(q);witness(b);close(a.witness.strain.center,b.witness.strain.center);close(a.witness.strain.gradientXPerMm,-b.witness.strain.gradientXPerMm,1e-10);
 [q.section.widthMm,q.section.depthMm]=[q.section.depthMm,q.section.widthMm];for(const v of q.section.patches){[v.xMm,v.yMm]=[v.yMm,v.xMm];[v.widthMm,v.depthMm]=[v.depthMm,v.widthMm];}[q.demand.momentXKNm,q.demand.momentYKNm]=[q.demand.momentYKNm,q.demand.momentXKNm];const c=await solve(q);witness(c);close(b.witness.strain.center,c.witness.strain.center);close(b.witness.strain.gradientXPerMm,c.witness.strain.gradientYPerMm,1e-10);
});
test('impossible axial demand and moment demand never promoted to verified or failure proof',async()=>{
 for(const d of [{axialKN:100000},{axialKN:-100000},{momentXKNm:100000},{momentYKNm:-100000}]){const p=fixture();Object.assign(p.demand,d);const r=await solve(p);assert.equal(r.status,'equilibrium-not-demonstrated');assert.equal(r.witness,null);assert.equal(r.converged,false);assert.ok(r.maxScaledResidual>r.tolerance);assert.equal(r.readyForConstruction,false);assert.ok(r.evaluations<13000);}
});
test('demand modification changes input hash and invalid identity/material/geometry rejected',async()=>{
 const p=fixture(),a=await solve(p);p.demand.axialKN=-10;const b=await solve(p);witness(a);witness(b);assert.notEqual(a.inputSHA256,b.inputSHA256);
 for(const mutate of [v=>v.sourceResultSHA256='bad',v=>v.memberId='',v=>v.demand.source='',v=>v.demand.momentXKNm=Infinity,v=>v.section.patches=[],v=>v.section.patches[0].xMm=150,v=>v.section.concrete.source='',v=>v.demand.unknown=1]){const q=fixture();mutate(q);await assert.rejects(()=>solve(q));}
});
test('independent nonlinear all-compression polynomial integrals with asymmetric reinforcement',async()=>{
 const p=fixture(),s=p.section,e=.001,gx=1e-6,gy=2e-6,fc=s.concrete.strengthMPa,ep=s.concrete.peakStrain,E=s.steel.modulusMPa;
 s.patches.pop();
 // For these strains the entire section is in concrete's parabolic band and steel remains elastic.
 function rectangle(x,y,w,h,steel){const A=w*h,X=w*w/12,Y=h*h/12,c=e+gx*x+gy*y;
  const F=A*(steel?E*c:fc*(2*c/ep-(c*c+gx*gx*X+gy*gy*Y)/(ep*ep))),slope=steel?E:2*fc/ep*(1-c/ep);
  return [F,F*y+A*slope*gy*Y,F*x+A*slope*gx*X];}
 const v=rectangle(0,0,s.widthMm,s.depthMm,false);
 for(const q of s.patches){const a=rectangle(q.xMm,q.yMm,q.widthMm,q.depthMm,true),b=rectangle(q.xMm,q.yMm,q.widthMm,q.depthMm,false);for(let i=0;i<3;i++)v[i]+=a[i]-b[i];}
 Object.assign(p.demand,{axialKN:v[0]/1000,momentXKNm:v[1]/1e6,momentYKNm:v[2]/1e6});
 const r=await solve(p),z=witness(r);close(z.center,e);close(z.gradientXPerMm,gx,1e-11);close(z.gradientYPerMm,gy,1e-11);console.log('independent nonlinear polynomial residual',r.maxScaledResidual);
});

import './rc-link-bar-clearance.test.mjs';
