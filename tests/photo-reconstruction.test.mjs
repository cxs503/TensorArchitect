import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhotoStairProject,normalizePhotoStairProject,buildPhotoStairModel,photoStairReview,photoStairDrawing,exportPhotoStairSVG,exportPhotoStairDXF,exportPhotoStairOBJ,exportPhotoStairDAE,PHOTO_STAIR_PARAMETER_DEFS,PHOTO_STAIR_VIEWS} from '../dist/core/photo-reconstruction.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
const sub=(a,b)=>a.map((v,i)=>v-b[i]),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
function verifyClosedMesh(o){
  const edges=new Map();let volume6=0;
  for(const f of o.faces){assert.equal(new Set(f).size,3);const points=f.map(i=>o.vertices[i]);assert.ok(points.every(v=>v.length===3&&v.every(Number.isFinite)));assert.ok(Math.hypot(...cross(sub(points[1],points[0]),sub(points[2],points[0])))>1e-6,o.id+' nonzero face area');volume6+=dot(points[0],cross(points[1],points[2]));for(let i=0;i<3;i++){const a=f[i],b=f[(i+1)%3],key=[a,b].sort((a,b)=>a-b).join(':'),list=edges.get(key)||[];list.push([a,b]);edges.set(key,list);}}
  assert.ok(volume6>0,o.id+' positive oriented volume');for(const [key,list] of edges){assert.equal(list.length,2,o.id+' '+key+' closed edge');assert.deepEqual(list[0],[list[1][1],list[1][0]],o.id+' opposing orientation');}
  assert.equal(o.solid.type,'extrusion');assert.equal(o.vertices.length,2*o.solid.profile.length);for(let i=0;i<o.solid.profile.length;i++)for(let j=0;j<3;j++){near(o.vertices[i][j],o.solid.profile[i][j]);near(o.vertices[i+o.solid.profile.length][j],o.solid.profile[i][j]+o.solid.vector[j]);}
}

test('photo stair starts as evidence-bound hypotheses and does not promote local ruler photographs to site measurements',()=>{
  const p=createPhotoStairProject();assert.equal(p.units,'mm');assert.equal(p.evidence.length,8);assert.equal(p.parameters.railTopWidth.value,40);assert.equal(p.parameters.railTopWidth.status,'assumed');assert.deepEqual(p.evidence.filter(e=>!e.locationVerified).map(e=>e.id),['P07','P08']);assert.equal(p.review.counts.assumed,Object.keys(PHOTO_STAIR_PARAMETER_DEFS).length);assert.equal(p.review.constructionReady,false);assert.equal(p.review.engineeringApproved,false);
  p.parameters.railTopWidth={value:39,status:'photo-estimated',source:'尺照约38至40毫米，未核实部位',evidenceIds:['P07']};assert.equal(normalizePhotoStairProject(p).parameters.railTopWidth.status,'photo-estimated');p.parameters.railTopWidth.status='measured';assert.throws(()=>normalizePhotoStairProject(p),/现场测量/);
});

test('confirmed field measurements retain provenance; an imported approved flag never authorizes construction',()=>{
  const p=createPhotoStairProject();p.evidence.push({id:'M01',kind:'measurement',fileName:'site-survey.csv',description:'Recorded by the architectural surveyor',locationVerified:true});for(const v of Object.values(p.parameters)){v.status='measured';v.source='现场测量记录';v.evidenceIds=['M01'];}p.review={status:'approved',engineeringApproved:true,constructionReady:true};const normalized=normalizePhotoStairProject(p);assert.equal(normalized.review.counts.measured,Object.keys(PHOTO_STAIR_PARAMETER_DEFS).length);assert.equal(normalized.review.constructionReady,false);assert.equal(normalized.review.engineeringApproved,false);assert.equal(normalized.review.status,'survey-review-draft');const model=buildPhotoStairModel(normalized);assert.ok(model.objects.filter(o=>o.kind.endsWith('-reference')).every(o=>o.assumed));
});

test('geometry edits invalidate the previous review across repeated normalization and export',()=>{
  const p=createPhotoStairProject(),old=p.review.geometryFingerprint;p.parameters.totalRise.value=4400;const n=normalizePhotoStairProject(p);assert.notEqual(n.review.geometryFingerprint,old);assert.equal(n.review.previousReviewStale,true);assert.equal(normalizePhotoStairProject(n).review.previousReviewStale,true);assert.equal(buildPhotoStairModel(n).review.previousReviewStale,true);assert.equal(photoStairReview(n).constructionReady,false);const onlySource=createPhotoStairProject();onlySource.parameters.totalRise.source='需要重新复核的现场来源';assert.equal(normalizePhotoStairProject(onlySource).review.previousReviewStale,true);
});

test('default geometric model has closed oriented solids, exact units, complete treads and connected platform levels',()=>{
  const p=createPhotoStairProject(),before=structuredClone(p),m=buildPhotoStairModel(p);assert.deepEqual(p,before);assert.equal(m.units,'mm');assert.equal(m.metrics.riserHeight,150);assert.equal(m.metrics.midElevation,2100);assert.equal(m.metrics.totalRise,4200);assert.equal(m.metrics.run1,3900);assert.equal(m.metrics.overallWidth,3200);assert.equal(m.objects.filter(o=>o.kind==='stone-tread').length,26);assert.equal(m.metrics.riserCount1+m.metrics.riserCount2,28);near(m.metrics.riserHeight*28,m.metrics.totalRise);
  for(const o of m.objects)verifyClosedMesh(o);
  const landing=m.objects.find(o=>o.id==='landing-middle-stone');near(Math.max(...landing.vertices.map(v=>v[2])),m.metrics.midElevation);const upper=m.objects.find(o=>o.id==='landing-upper-stone');near(Math.max(...upper.vertices.map(v=>v[2])),m.metrics.totalRise);
  for(const [flight,landingId,zBase] of [[1,'landing-middle',0],[2,'landing-upper',m.metrics.midElevation]]){const n=p.parameters['riserCount'+flight].value,last=m.objects.find(o=>o.id===`flight-${flight}-tread-${n-1}`),l=m.objects.find(o=>o.id===landingId),lastTop=Math.max(...last.vertices.map(a=>a[2])),landingTop=Math.max(...l.vertices.map(a=>a[2]))+p.parameters.stoneThickness.value;near(landingTop-lastTop,m.metrics.riserHeight);assert.ok(Math.min(...l.vertices.map(a=>a[2]))<lastTop-p.parameters.stoneThickness.value,'structural solids meet at final riser');near(lastTop,zBase+(n-1)*m.metrics.riserHeight);}
  assert.ok(m.objects.find(o=>o.id==='flight-1').faceColors.includes('#d1cec4'),'stone risers are surface partitions, not duplicate overlapping slabs');
});

test('unequal flights and extreme valid parameters remain finite and closed, including the return direction',()=>{
  for(const overrides of [{riserCount1:12,riserCount2:16},{riserCount1:2,riserCount2:3,totalRise:1000,landingThickness:300,wallHeight:1500},{flightWidth:500,landingDepth:500,centralWallThickness:60,barSpacing:300,railTopWidth:150}]){const p=createPhotoStairProject();for(const [k,v] of Object.entries(overrides))p.parameters[k].value=v;const m=buildPhotoStairModel(p);assert.ok(m.bounds.min.every(Number.isFinite));assert.ok(m.bounds.max.every(Number.isFinite));assert.ok(m.objects.length<2500);for(const o of m.objects)verifyClosedMesh(o);near(m.metrics.midElevation+m.metrics.riserCount2*m.metrics.riserHeight,m.metrics.totalRise);}
});

test('inner platform handrails and the central wall wrap have real geometric connections',()=>{
  const m=buildPhotoStairModel(createPhotoStairProject()),center=(id,end)=>{const s=m.objects.find(o=>o.id===id).solid,c=[0,1,2].map(j=>s.profile.reduce((v,a)=>v+a[j],0)/s.profile.length);return c.map((v,j)=>v+(end?s.vector[j]:0));};
  for(const [a,b] of [['handrail-middle-side-1','handrail-middle-front'],['handrail-middle-front','handrail-middle-side-2'],['handrail-wall-1','handrail-wall-corner-1'],['handrail-wall-corner-1','handrail-wall-wrap'],['handrail-wall-wrap','handrail-wall-corner-2']]){const A=center(a,true),B=center(b,false);for(let i=0;i<3;i++)near(A[i],B[i]);}
  const vertical=m.objects.find(o=>o.id==='handrail-wall-rise');near(Math.max(...vertical.vertices.map(v=>v[2])),m.metrics.midElevation+m.metrics.riserHeight+900);
});

test('plan railing paths project the actual model for equal and unequal flights without inventing a lower-floor extension',()=>{
  for(const counts of [[14,14],[10,18],[18,10]]){const p=createPhotoStairProject();p.parameters.riserCount1.value=counts[0];p.parameters.riserCount2.value=counts[1];const m=buildPhotoStairModel(p),plan=photoStairDrawing(p,'plan'),rails=plan.lines.filter(l=>l.layer==='RAILING'),expected=m.objects.filter(o=>o.kind==='guard-top').map(o=>{const s=o.solid,a=[0,1].map(j=>s.profile.reduce((sum,v)=>sum+v[j],0)/s.profile.length);return {a,b:a.map((x,j)=>x+s.vector[j])};});assert.equal(rails.length,expected.length);for(let i=0;i<expected.length;i++)for(const end of ['a','b'])for(let j=0;j<2;j++)near(rails[i][end][j],expected[i][end][j]);const left=rails.filter(l=>Math.abs(l.a[0])<1e-7&&Math.abs(l.b[0])<1e-7);near(Math.min(...left.flatMap(l=>[l.a[1],l.b[1]])),0);const right=rails.filter(l=>Math.abs(l.a[0]-m.metrics.overallWidth)<1e-7&&Math.abs(l.b[0]-m.metrics.overallWidth)<1e-7);near(Math.min(...right.flatMap(l=>[l.a[1],l.b[1]])),m.metrics.upperStartY-p.parameters.landingDepth.value);}
});

test('shared rail posts are exact closed unions with no coincident bars or duplicated brackets',()=>{
  const m=buildPhotoStairModel(createPhotoStairProject()),bars=m.objects.filter(o=>o.kind==='guard-bar'),centres=bars.map(o=>[0,1].map(i=>(Math.min(...o.vertices.map(v=>v[i]))+Math.max(...o.vertices.map(v=>v[i])))/2).join(':'));
  assert.equal(new Set(centres).size,bars.length);assert.deepEqual(m.metrics.sharedPosts,{mergedPosts:5,absorbedBars:5,absorbedBrackets:2});assert.equal(m.objects.length,258);assert.equal(m.objects.some(o=>o.kind==='guard-transition'),false);
  const corners=bars.filter(o=>o.solid.profile.length===12);assert.equal(corners.length,2);for(const o of corners){verifyClosedMesh(o);const volume=o.faces.reduce((s,f)=>s+dot(o.vertices[f[0]],cross(o.vertices[f[1]],o.vertices[f[2]])),0)/6;near(volume,(2*40*10-10*10)*(1100-30));assert.equal(o.mergedFrom.length,2);}
  const tall=bars.find(o=>o.mergedFrom?.includes('guard-flight-2-bar-0'));near(Math.min(...tall.vertices.map(v=>v[2])),2130);near(Math.max(...tall.vertices.map(v=>v[2])),3350);verifyClosedMesh(tall);
  const brackets=m.objects.filter(o=>o.kind==='bracket-reference').map(o=>o.vertices.map(v=>v.join(',')).sort().join('|'));assert.equal(new Set(brackets).size,brackets.length);
  const bad=createPhotoStairProject();bad.parameters.barDepth.value=150;bad.parameters.barSpacing.value=30;assert.throws(()=>buildPhotoStairModel(bad),/转角共用杆与邻杆相交/);
});

test('inconsistent or malformed dimensions fail before negative or degenerate geometry can be produced',()=>{
  const changes=[p=>delete p.parameters.totalRise,p=>p.parameters.totalRise.value=NaN,p=>p.parameters.riserCount1.value=3.5,p=>p.parameters.totalRise.value=0,p=>p.parameters.barSpacing.value=p.parameters.barThickness.value,p=>p.parameters.stoneThickness.value=80,p=>p.parameters.handrailHeight.value=p.parameters.guardHeight.value,p=>p.parameters.wallHeight.value=1000,p=>p.parameters.landingThickness.value=80,p=>{p.parameters.riserCount1.value=2;p.parameters.riserCount2.value=48;p.parameters.totalRise.value=3000;p.parameters.landingThickness.value=220;},p=>p.parameters.totalRise.evidenceIds=['missing'],p=>p.evidence.push({...p.evidence[0]}),p=>p.parameters.totalRise.status='approved',p=>p.units='m'];
  for(const [index,change] of changes.entries()){const p=createPhotoStairProject();change(p);assert.throws(()=>buildPhotoStairModel(p),'invalid case '+index);}
});

test('all survey drawings and CAD exports derive from the current parameter version and preserve review labels',()=>{
  const p=createPhotoStairProject();for(const view of PHOTO_STAIR_VIEWS){const d=photoStairDrawing(p,view),s=exportPhotoStairSVG(p,view);assert.equal(d.units,'mm');assert.equal(d.modelFingerprint,p.review.geometryFingerprint);assert.match(s,/NOT FOR CONSTRUCTION/);assert.match(s,/不得直接施工/);assert.match(s,/推定/);assert.ok(d.lines.length>0);assert.ok(!s.includes('NaN'));}
  const before=exportPhotoStairDXF(p);p.parameters.flightWidth.value=1700;const m=buildPhotoStairModel(p);assert.equal(m.metrics.overallWidth,3600);const after=exportPhotoStairDXF(p);assert.notEqual(after,before);assert.ok(after.includes('3600'));assert.match(after,/\$INSUNITS\n70\n4/);assert.match(after,/NOT FOR CONSTRUCTION/);assert.match(exportPhotoStairOBJ(p),/# Units: mm/);assert.match(exportPhotoStairDAE(p),/meter="0.001"/);assert.match(exportPhotoStairDAE(p),/<up_axis>Z_UP<\/up_axis>/);
});

test('exported names are escaped, source data cannot inject XML, and unsupported view identifiers fail',()=>{
  const p=createPhotoStairProject();p.name='<script>alert(1)</script> & "test"';for(const view of PHOTO_STAIR_VIEWS){const s=exportPhotoStairSVG(p,view);assert.ok(!s.includes('<script>'));assert.match(s,/&lt;script&gt;/);}assert.throws(()=>exportPhotoStairSVG(p,'../../etc/passwd'),/未知楼梯视图/);p.evidence[0].fileName='../photo.jpg';assert.throws(()=>normalizePhotoStairProject(p),/不能含路径/);
});
