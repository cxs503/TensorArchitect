import test from 'node:test';
import {createRcPlanarLinkSweep} from '../../dist/core/structural-detailing/rc-planar-link-sweep.js';
function testCases(solve) {
 const near=(a,b,t=1e-9)=>{if(Math.abs(a-b)>t*Math.max(1,Math.abs(b)))throw Error(`${a} != ${b}`);};
 const ok=(x,m)=>{if(!x)throw Error(m||'assertion');};
 const make=(segments,extra={})=>({geometrySource:'public synthetic explicit geometry',diameterMm:10,stationMm:0,surfaceChordToleranceMm:.05,radialSides:32,segments,...extra});
 const line=(start,end)=>({kind:'line',start,end});
 const arc=(center,radiusMm,startAngleRad,sweepRad)=>({kind:'arc',center,radiusMm,startAngleRad,sweepRad});
 const volume=r=>{
  const origin=r.verticesMm[0],v=r.verticesMm.map(p=>p.map((q,i)=>q-origin[i]));
  let sum=0;const edges=new Map();
  for(const f of r.triangles){const [a,b,c]=f.map(i=>v[i]);sum+=(a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]))/6;
   for(let i=0;i<3;i++){const a=f[i],b=f[(i+1)%3],k=`${Math.min(a,b)}:${Math.max(a,b)}`,e=edges.get(k)||[0,0];e[0]++;e[1]+=Math.sign(b-a);edges.set(k,e);}
  }
  ok([...edges.values()].every(e=>e[0]===2&&e[1]===0),'oriented closed edges');ok(sum>0,'positive oriented volume');return sum;
 };
 const cases=[];
 cases.push(['straight analytic polygon volume and station translation',()=>{
  const p=make([line([0,0],[100,0])]),r=solve(p),s=solve({...p,stationMm:1234});
  near(volume(r),.5*32*25*Math.sin(2*Math.PI/32)*100);near(volume(s),volume(r));near(r.nominalVolumeMm3,2500*Math.PI);ok(r.ringCount===2);ok(r.verticesMm.length===66);ok(r.triangles.length===128);ok(!r.nonlocalIntersectionChecked&&!r.readyForConstruction);
 }]);
 cases.push(['positive and negative arcs converge independently',()=>{
  let maxFine=0,minCoarse=1;
  for(let i=0;i<40;i++){
   const R=10+i*2.5,sign=i%2?-1:1,sweep=sign*(.4+i*.06),p=make([arc([20,-40],R,.3,sweep)]);
   const coarse=solve({...p,radialSides:8,surfaceChordToleranceMm:1}),fine=solve({...p,radialSides:96,surfaceChordToleranceMm:.005});
   const exact=Math.PI*25*R*Math.abs(sweep),ec=Math.abs(volume(coarse)-exact)/exact,ef=Math.abs(volume(fine)-exact)/exact;
   ok(ef<ec&&ef<.002,'refinement');near(fine.nominalVolumeMm3,exact);ok(fine.maxAxialSurfaceSagittaMm<=.005+1e-12);
   maxFine=Math.max(maxFine,ef);minCoarse=Math.min(minCoarse,ec);
  }
  return {cases:40,maxFineRelativeError:maxFine,minCoarseRelativeError:minCoarse};
 }]);
 cases.push(['explicit nine-segment U-link compatible shape',()=>{
  const a=145,b=195,r=25,y=b-r,q=Math.SQRT1_2,L=60,tipX=-a+r+r*q+L*q,tipY=y+r*q-L*q;
  const p=make([line([tipX,tipY],[-a+r+r*q,y+r*q]),arc([-a+r,y],r,Math.PI/4,3*Math.PI/4),line([-a,y],[-a,-b+r]),arc([-a+r,-b+r],r,Math.PI,Math.PI/2),line([-a+r,-b],[a-r,-b]),arc([a-r,-b+r],r,3*Math.PI/2,Math.PI/2),line([a,-b+r],[a,y]),arc([a-r,y],r,0,3*Math.PI/4),line([a-r-r*q,y+r*q],[-tipX,tipY])],{radialSides:64,surfaceChordToleranceMm:.02,stationMm:200});
  const v=solve(p),actual=volume(v),analytic=2*L+2*(2*b-2*r)+2*(a-r)+r*2.5*Math.PI;
  near(v.nominalLengthMm,analytic);ok(Math.abs(actual-v.nominalVolumeMm3)/v.nominalVolumeMm3<.003);ok(v.maxAxialSurfaceSagittaMm<=.02);
  return {nominalLengthMm:v.nominalLengthMm,nominalVolumeMm3:v.nominalVolumeMm3,meshVolumeMm3:actual,vertices:v.verticesMm.length,triangles:v.triangles.length,rings:v.ringCount,maxAxialSurfaceSagittaMm:v.maxAxialSurfaceSagittaMm,radialSagittaMm:v.radialSagittaMm};
 }]);
 cases.push(['invalid and unsupported geometry rejected',()=>{
  const p=()=>make([line([0,0],[10,0])]);const invalid=[
   x=>x.geometrySource='',x=>x.diameterMm=0,x=>x.stationMm=NaN,x=>x.radialSides=8.5,x=>x.surfaceChordToleranceMm=0,x=>x.segments=[],x=>x.segments[0].end=[0,0],x=>x.segments.push(line([11,0],[12,0])),x=>x.segments.push(line([10,0],[10,5])),x=>x.segments=[arc([0,0],5,0,1)],x=>x.segments=[arc([0,0],20,0,4)],x=>x.segments=[arc([0,0],20,0,0)],x=>x.segments=[{...arc([0,0],20,0,1),start:[0,0]}],x=>x.segments[0].kind='spline',x=>{x.segments=[arc([0,0],10000,0,Math.PI)];x.surfaceChordToleranceMm=.0001;x.radialSides=128;},x=>x.segments=Array.from({length:65},()=>line([0,0],[10,0]))];
  for(const change of invalid){const x=p();change(x);let failed=false;try{solve(x);}catch(e){failed=e instanceof RangeError;}ok(failed,'negative case');}return {negativeCases:invalid.length};
 }]);
 return cases;
}
for(const [name,run] of testCases(createRcPlanarLinkSweep))test(name,run);

test('open sweep rejects coincident end caps, preserves separated open arcs',()=>{
 let rejected=0,accepted=0,maxLengthError=0;
 for(const radiusMm of [6,50,1000])for(const sign of [-1,1])for(const center of [[0,0],[900000,-900000]])for(const angle of [0,.73]){
  const arc=(startAngleRad,sweepRad)=>({kind:'arc',center,radiusMm,startAngleRad,sweepRad});
  const p={geometrySource:'public synthetic open boundary',diameterMm:10,stationMm:100,surfaceChordToleranceMm:.05,radialSides:32,segments:[arc(angle,sign*Math.PI),arc(angle+sign*Math.PI,sign*Math.PI)]};
  let failed=false;try{createRcPlanarLinkSweep(p);}catch(e){failed=e instanceof RangeError&&/open centerline/.test(e.message);}if(!failed)throw Error('coincident end caps accepted');rejected++;
  // Independent exact length and positive endpoint separation of 270-degree arc.
  p.segments[1]=arc(angle+sign*Math.PI,sign*Math.PI/2);
  const r=createRcPlanarLinkSweep(p),expected=radiusMm*1.5*Math.PI;
  const error=Math.abs(r.nominalLengthMm-expected)/expected;if(error>1e-12)throw Error('open arc length');maxLengthError=Math.max(maxLengthError,error);
  const a=r.verticesMm.at(-2),b=r.verticesMm.at(-1),distance=Math.hypot(...a.map((x,i)=>x-b[i]));if(Math.abs(distance-radiusMm*Math.SQRT2)>1e-7)throw Error('open endpoint separation');accepted++;
 }
 console.log(JSON.stringify({rejected,accepted,maxLengthError}));
});
