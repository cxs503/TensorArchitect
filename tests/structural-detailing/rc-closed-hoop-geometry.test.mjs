import test from 'node:test';
import assert from 'node:assert/strict';
import {createRcClosedHoopGeometry as make} from '../../dist/core/structural-detailing/rc-closed-hoop-geometry.js';
const p=()=>({diameterMm:10,outerWidthMm:300,outerHeightMm:400,innerRadiusMm:20,densityKgM3:7850,surfaceChordToleranceMm:.01,radialSides:64,stationMm:123,geometrySource:'public synthetic ring',densitySource:'public synthetic steel density'});
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} != ${b}`);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function mesh(g){const edges=new Map();let volume=0;for(const t of g.triangles){const [a,b,c]=t.map(i=>g.verticesMm[i]);const v=cross(b,c);volume+=(a[0]*v[0]+a[1]*v[1]+a[2]*v[2])/6;for(let j=0;j<3;j++){const i=t[j],k=t[(j+1)%3],key=i<k?`${i}:${k}`:`${k}:${i}`,old=edges.get(key)||[0,0];old[0]++;old[1]+=i<k?1:-1;edges.set(key,old);}}assert.ok([...edges.values()].every(([n,d])=>n===2&&d===0));assert.equal(g.verticesMm.length-edges.size+g.triangles.length,0);return volume;}
test('analytic length, enclosed area, mass and explicit nonapproval',()=>{const g=make(p()),L=1160+50*Math.PI,A=290*390-(4-Math.PI)*625;near(g.centerlineLengthMm,L);near(g.enclosedCenterlineAreaMm2,A);near(g.nominalMassKg,Math.PI*25*L*7850/1e9);assert.equal(g.geometricallyClosed,true);for(const k of ['forceTransferVerified','anchorageVerified','regulatoryComplianceChecked','engineeringApproved','readyForConstruction'])assert.equal(g[k],false);console.log('length mm',L,'area mm2',A,'mass kg',g.nominalMassKg);});
test('periodic oriented watertight mesh without caps and convergent volume',()=>{const a=make({...p(),surfaceChordToleranceMm:1,radialSides:8}),b=make(p()),va=mesh(a),vb=mesh(b);assert.ok(va>0&&vb>0);const ea=Math.abs(va/a.nominalVolumeMm3-1),eb=Math.abs(vb/b.nominalVolumeMm3-1);assert.ok(eb<ea&&eb<.005);assert.equal(b.verticesMm.length,b.ringCount*b.radialSides);assert.equal(b.triangles.length,2*b.verticesMm.length);for(const [x,y,z] of b.verticesMm){assert.ok(Math.abs(x)<=150+1e-8&&Math.abs(y)<=200+1e-8&&Math.abs(z-123)<=5+1e-8);}assert.ok(b.maxAxialSurfaceSagittaMm<=.01);console.log('volume relative errors',ea,eb,'vertices',b.verticesMm.length,'triangles',b.triangles.length);});
test('independent perimeter and polygon area converge over 20 scaled rectangles',()=>{for(let j=1;j<=20;j++){const f=.5+j/10,q=p();for(const k of ['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','surfaceChordToleranceMm'])q[k]*=f;q.outerHeightMm+=j;const g=make(q);let l=0,a=0;const c=g.centerlineMm;for(let i=0;i<c.length;i++){const [x,y]=c[i],[u,v]=c[(i+1)%c.length];l+=Math.hypot(u-x,v-y);a+=(x*v-y*u)/2;}assert.ok(Math.abs(l/g.centerlineLengthMm-1)<.001);assert.ok(Math.abs(a/g.enclosedCenterlineAreaMm2-1)<.001);}const a=make(p()),q=p();for(const k of ['diameterMm','outerWidthMm','outerHeightMm','innerRadiusMm','surfaceChordToleranceMm'])q[k]*=2;const b=make(q);near(b.centerlineLengthMm,2*a.centerlineLengthMm);near(b.enclosedCenterlineAreaMm2,4*a.enclosedCenterlineAreaMm2);near(b.nominalMassKg,8*a.nominalMassKg);});
test('invalid dimensions, source, mesh budgets and fake joint claims rejected',()=>{const bad=[{diameterMm:0},{innerRadiusMm:4},{outerWidthMm:60},{outerHeightMm:60},{radialSides:8.5},{radialSides:129},{surfaceChordToleranceMm:0},{densityKgM3:0},{geometrySource:''},{densitySource:''},{stationMm:Infinity},{outerWidthMm:'300'},{forceTransferVerified:true},{outerWidthMm:30000,outerHeightMm:30000,innerRadiusMm:10000,surfaceChordToleranceMm:.0001,radialSides:128}];for(const patch of bad)assert.throws(()=>make({...p(),...patch}),RangeError);console.log('invalid inputs',bad.length);});

import {meshTrig} from '../../dist/core/structural-detailing/rc-mesh-trig.js';

test('portable ring sampling covers one turn, preserves chord budgets and keeps legacy calls unchanged',()=>{
  const angularSampling='binary64-v1',trig=meshTrig(angularSampling);
  assert.equal(meshTrig(),Math);
  assert.throws(()=>make({...p(),angularSampling:'other'}),/sampling/);
  assert.throws(()=>trig.cos(7),/angle/);
  for(let i=-4096;i<=4096;i++){
    const t=i*Math.PI/2048;
    assert.ok(Math.abs(trig.sin(t)-Math.sin(t))<1e-15);
    assert.ok(Math.abs(trig.cos(t)-Math.cos(t))<1e-15);
  }
  for(const surfaceChordToleranceMm of [1,.1,.01]){
    const g=make({...p(),angularSampling,surfaceChordToleranceMm});
    assert.ok(g.maxAxialSurfaceSagittaMm<=surfaceChordToleranceMm);
    near(g.centerlineLengthMm,1160+50*Math.PI);
    assert.ok(g.verticesMm.flat().every(Number.isFinite));
  }
});
