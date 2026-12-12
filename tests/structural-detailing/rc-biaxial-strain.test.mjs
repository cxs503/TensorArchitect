import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateRcBiaxialStrain as solve} from '../../dist/core/structural-detailing/rc-biaxial-strain.js';
const source='Public synthetic explicit material assumptions';
const fixture=()=>({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:{widthMm:300,depthMm:500,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.0035,source},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},patches:[-100,100].flatMap(x=>[-200,200].map(y=>({id:`B${x}:${y}`,xMm:x,yMm:y,widthMm:25,depthMm:20,source})))},strain:{center:0,gradientXPerMm:0,gradientYPerMm:0,source}});
const result=r=>[r.axialKN,r.momentXKNm,r.momentYKNm];
const compare=(a,b)=>Math.max(...a.map((x,i)=>Math.abs(x-b[i])/Math.max(1,Math.abs(b[i]))));
function independent(p,n=1000){
 const s=p.section,f=p.strain,dx=s.widthMm/n,dy=s.depthMm/n;let r=[0,0,0];
 for(let i=0;i<n;i++)for(let j=0;j<n;j++){
  const x=-s.widthMm/2+(i+.5)*dx,y=-s.depthMm/2+(j+.5)*dy,v=f.center+f.gradientXPerMm*x+f.gradientYPerMm*y,q=Math.max(0,Math.min(1,v/s.concrete.peakStrain));
  const bar=s.patches.some(a=>Math.abs(x-a.xMm)<a.widthMm/2&&Math.abs(y-a.yMm)<a.depthMm/2),stress=bar?Math.max(-s.steel.yieldMPa,Math.min(s.steel.yieldMPa,s.steel.modulusMPa*v)):s.concrete.strengthMPa*(2*q-q*q),F=stress*dx*dy;
  r[0]+=F;r[1]+=F*y;r[2]+=F*x;
 }return [r[0]/1000,r[1]/1e6,r[2]/1e6];
}
test('uniform strain and elastic biaxial tension closed forms',()=>{
 const p=fixture();let err=0;
 for(const [e,N] of [[-.025,-800],[.002,4500],[.0035,4500],[0,0]]){p.strain.center=e;err=Math.max(err,compare(result(solve(p)),[N,0,0]));}
 Object.assign(p.strain,{center:-.001,gradientXPerMm:1e-6,gradientYPerMm:2e-6});const E=200000,A=2000,Ix=A*(200**2+20**2/12),Iy=A*(100**2+25**2/12);
 err=Math.max(err,compare(result(solve(p)),[-E*A*.001/1000,E*Ix*2e-6/1e6,E*Iy*1e-6/1e6]));assert.ok(err<1e-10);console.log('closed forms',err);
});
test('biaxial nonlinear stress independently integrated over a midpoint grid',()=>{
 const p=fixture();let max=0;for(const [c,x,y] of [[.0002,6e-6,8e-6],[-.001,12e-6,-8e-6],[.001,5e-6,6e-6]]){
  Object.assign(p.strain,{center:c,gradientXPerMm:x,gradientYPerMm:y});const r=result(solve(p)),v=independent(p,1200),error=compare(r,v);max=Math.max(max,error);assert.ok(error<2e-4,JSON.stringify({r,v,error}));
 }console.log('midpoint grid max relative error',max);
});
test('uniaxial section cross-check and biaxial coordinate transformations',()=>{
 const p=fixture();Object.assign(p.strain,{center:-.00325,gradientYPerMm:27e-6});
 // Same 2x1000 mm² x-independent layers as prior retained uniaxial benchmark.
 const u=result(solve(p)),cuts=[-250,250,-210,-190,190,210,...[0,.002,-.002].map(e=>(e+.00325)/27e-6)].filter(y=>y>=-250&&y<=250).sort((a,b)=>a-b);let N=0,M=0;
 // Independent 1-D Simpson integration, exact for cubic sectional moment on each interval.
 for(let i=1;i<cuts.length;i++){const a=cuts[i-1],b=cuts[i],m=(a+b)/2,w=Math.abs(Math.abs(m)-200)<10?50:0;for(const [y,q] of [[a,1],[m,4],[b,1]]){const e=-.00325+27e-6*y,c=Math.max(0,Math.min(1,e/.002)),f=(b-a)*q/6*((300-w)*25*(2*c-c*c)+w*Math.max(-400,Math.min(400,200000*e)));N+=f;M+=f*y;}}
 const error=compare(u,[N/1000,M/1e6,0]);assert.ok(error<1e-8);console.log('independent uniaxial Simpson error',error);
 Object.assign(p.strain,{center:.0001,gradientXPerMm:7e-6,gradientYPerMm:8e-6});p.section.patches.pop();const a=result(solve(p));
 p.section.patches.forEach(q=>q.xMm=-q.xMm);p.strain.gradientXPerMm*=-1;const reflected=result(solve(p));assert.ok(compare(reflected,[a[0],a[1],-a[2]])<1e-10);
 const s=p.section;[s.widthMm,s.depthMm]=[s.depthMm,s.widthMm];for(const q of s.patches){[q.xMm,q.yMm]=[q.yMm,q.xMm];[q.widthMm,q.depthMm]=[q.depthMm,q.widthMm];}[p.strain.gradientXPerMm,p.strain.gradientYPerMm]=[p.strain.gradientYPerMm,p.strain.gradientXPerMm];assert.ok(compare(result(solve(p)),[reflected[0],reflected[2],reflected[1]])<1e-10);
});
test('reject overlapping, oversized, outside patches and invalid strain/provenance',()=>{
 for(const mutate of [p=>p.section.patches.push({...p.section.patches[0],id:'dup'}),p=>p.section.patches[0].widthMm=300,p=>p.section.patches=[],p=>p.section.patches[0].source='',p=>p.section.patches[0].id=p.section.patches[1].id,p=>p.strain.center=.004,p=>p.strain.center=-.03,p=>p.strain.source='',p=>p.section.concrete.source='',p=>p.section.steel.ultimateStrain=.0001,p=>p.strain.gradientXPerMm=NaN]){const p=fixture();mutate(p);assert.throws(()=>solve(p));}const r=solve(fixture());assert.equal(r.readyForConstruction,false);
});

import "./rc-biaxial-demand.test.mjs";

import "./rc-frame-biaxial-replay.test.mjs";

import './rc-planar-link-sweep.test.mjs';
