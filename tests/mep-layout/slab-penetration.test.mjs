import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fullCylinderSlabSweep,checkSlabPenetrations} from '../../dist/core/mep-layout/slab-penetration.js';
import {hashJSON} from '../../dist/core/production-data.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`),vec=(a,b)=>{assert.equal(a.length,b.length);a.forEach((x,i)=>close(x,b[i]));};
const ring=(x,y,X,Y)=>[[x,y],[X,y],[X,Y],[x,Y]],src='public synthetic drawing and installation conditions';
function fixture(){return {format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:7,buildings:[{id:'B',x:12,y:30}],levels:[{id:'L1',buildingId:'B',elevation:7},{id:'L2',buildingId:'B',elevation:10}],bim:{systems:[{id:'SYS',discipline:'plumbing'}],elements:[{id:'P1',category:'pipe',phase:'new',levelId:'L1',systemId:'SYS',geometry:{kind:'segment',section:'circle',start:[4,5,1],end:[6,5,5],diameter:.2,wallThickness:.01}},{id:'S1',category:'slab',phase:'existing',levelId:'L2',geometry:{kind:'extrusion',profile:ring(0,0,10,10),holes:[ring(4.6,4.7,5.5,5.3)],z:0,height:.3}}]}};}
async function input(project=fixture()){return {project,expectedProjectSHA256:await hashJSON(project),crossings:[{pipeId:'P1',slabId:'S1',geometrySource:src,insulationM:.025,insulationSource:src,radialAllowanceM:.025,allowanceSource:src}]};}
const check=async p=>(await checkSlabPenetrations(await input(p))).checks[0];

test('vertical pipe, full slab, exact flat-ended cylinder support',()=>{
 const q=fullCylinderSlabSweep([2,3,-1],[2,3,2],0,.5,.2);vec(q.axisAtBottomM,[2,3,0]);vec(q.axisAtTopM,[2,3,.5]);vec(q.sweptXY.min,[1.8,2.8]);vec(q.sweptXY.max,[2.2,3.2]);close(q.endInsetM,0);assert.deepEqual(q,fullCylinderSlabSweep([2,3,2],[2,3,-1],0,.5,.2));
});
test('inclined pipe has larger aperture than diameter and centre shifts across slab',()=>{
 const q=fullCylinderSlabSweep([0,0,-2],[4,2,2],0,.3,.15);vec(q.axisAtBottomM,[2,1,0]);vec(q.axisAtTopM,[2.3,1.15,.3]);vec(q.halfWidthsM,[.15*Math.sqrt(2),.15*Math.sqrt(1.25)]);vec(q.sweptXY.min,[2-.15*Math.sqrt(2),1-.15*Math.sqrt(1.25)]);vec(q.sweptXY.max,[2.3+.15*Math.sqrt(2),1.15+.15*Math.sqrt(1.25)]);
});
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);};
// Independent parametrization: construct the physical perpendicular circular
// cross section, intersect each axial generator with horizontal planes.
// Extrema derived in the independent radial basis and sampled for enclosure.
test('100 deterministic independent 3D radial-basis references and sampled surfaces',()=>{
 let seed=32661;const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
 for(let i=0;i<100;i++){
  const a=[rnd()*20-10,rnd()*20-10,-3],b=[rnd()*20-10,rnd()*20-10,4],r=.02+.18*rnd(),z0=-.2,z1=.2+.3*rnd(),d=b.map((x,j)=>x-a[j]),u=unit(d),v=unit(cross(u,[1,0,0])),w=cross(u,v),s=fullCylinderSlabSweep(a,b,z0,z1,r);
  const centre=z=>a.slice(0,2).map((x,k)=>x+(z-a[2])/u[2]*u[k]);
  const coeff=axis=>[v,w].map(t=>r*(t[axis]-u[axis]*t[2]/u[2]));
  for(let k=0;k<2;k++){const ext=Math.hypot(...coeff(k));close(s.halfWidthsM[k],ext);close(s.sweptXY.min[k],Math.min(centre(z0)[k],centre(z1)[k])-ext);close(s.sweptXY.max[k],Math.max(centre(z0)[k],centre(z1)[k])+ext);}
  for(const z of [z0,(z0+z1)/2,z1])for(let j=0;j<128;j++){const th=2*Math.PI*j/128,rad=v.map((x,k)=>r*(x*Math.cos(th)+w[k]*Math.sin(th))),t=(z-a[2]-rad[2])/u[2],pt=a.map((x,k)=>x+rad[k]+t*u[k]);close(pt[2],z);close(dot(rad,u),0);for(let k=0;k<2;k++)assert.ok(pt[k]>=s.sweptXY.min[k]-1e-8&&pt[k]<=s.sweptXY.max[k]+1e-8);}
 }
});
test('world BIM host/pipe on distinct storeys, geometry candidate and actual aperture fit',async()=>{
 const o=await input(),before=JSON.stringify(o),r=await checkSlabPenetrations(o),q=r.checks[0];vec(q.bare.axisAtBottomM,[17,35,10]);vec(q.bare.axisAtTopM,[17.15,35,10.3]);const hw=.15*Math.sqrt(1.25);vec(q.candidateOpening.minM,[17-hw,34.85]);vec(q.candidateOpening.maxM,[17.15+hw,35.15]);close(q.candidateOpening.widthM,.15+2*hw);close(q.candidateOpening.depthM,.3);close(q.bestInstallationMarginM,.3-.15);assert.equal(q.status,'clear-for-declared-crossing');assert.equal(r.scopeClear,true);assert.equal(r.readyForConstruction,false);assert.equal(q.candidateOpening.structuralApproval,false);assert.equal(r.inputsSHA256,await hashJSON(o));assert.equal(JSON.stringify(o),before);q.candidateOpening.bottomCornersM.forEach(v=>close(v[2],10));q.candidateOpening.topCornersM.forEach(v=>close(v[2],10.3));
});
test('no opening, bare conflict, bare contact, insulation conflict, installation conflict and tolerance review',async()=>{
 const cases=[ [null,'no-modeled-opening'],[.09,'bare-pipe-not-contained'],[.1,'bare-boundary-review'],[.11,'insulation-not-contained'],[.125,'insulation-boundary-review'],[.14,'installation-allowance-insufficient'],[.15,'installation-boundary-review'],[.16,'clear-for-declared-crossing'] ];
 for(const [half,status] of cases){const p=fixture();p.bim.elements[1].geometry.holes=half===null?[]:[ring(4.6,5-half,5.5,5+half)];assert.equal((await check(p)).status,status);}
});
test('actual save/edit/reopen rejects stale hash even if revision unchanged, picks current hole',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'ta-slab-'));try{const path=join(dir,'project.json'),o=await input();writeFileSync(path,JSON.stringify(o.project));const first=await checkSlabPenetrations(o),p=JSON.parse(readFileSync(path,'utf8'));p.bim.elements[1].geometry.holes=[ring(1,1,2,2),ring(4.95,4.96,5.1,5.04)];writeFileSync(path,JSON.stringify(p));const reopened=JSON.parse(readFileSync(path,'utf8'));await assert.rejects(checkSlabPenetrations({...o,project:reopened}),/SHA256/);const next=await checkSlabPenetrations(await input(reopened));assert.notEqual(first.projectSHA256,next.projectSHA256);assert.equal(next.checks[0].status,'bare-pipe-not-contained');assert.equal(next.checks[0].bestInstallationHoleIndex,1);assert.equal(next.scopeClear,false);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('reject partial, near-horizontal or boundary crossings, unsupported or invalid inputs',async()=>{
 for(const [a,b,r] of [[[0,0,-.05],[2,0,1],.1],[[0,0,0],[2,0,0],.1],[[0,0,-1],[1000,0,-.9],.1]])assert.throws(()=>fullCylinderSlabSweep(a,b,0,.2,r));
 for(const mutate of [p=>{p.bim.elements[0].geometry.start=[.05,5,1];p.bim.elements[0].geometry.end=[.05,5,5];},p=>p.bim.elements[0].geometry.end=[6,5,3.1],p=>p.bim.elements[1].geometry.profile=[[0,0],[10,0],[9,9],[0,10]],p=>p.bim.elements[1].geometry.holes=[ring(0,1,2,2)],p=>p.bim.elements[1].geometry.holes=[ring(1,1,2,2),ring(2,1,3,2)],p=>p.bim.elements[0].phase='demolished',p=>p.bim.elements[0].geometry.section='rectangle',p=>p.bim.elements[1].geometry.kind='box',p=>p.bim.elements[0].geometry.wallThickness=.2,p=>p.bim.elements[0].systemId='unknown',p=>p.units='mm']){const p=fixture();mutate(p);await assert.rejects(check(p));}
 for(const mutate of [o=>delete o.crossings[0].allowanceSource,o=>delete o.crossings[0].insulationM,o=>o.crossings[0].radialAllowanceM=-.1,o=>o.crossings.push({...o.crossings[0]}),o=>o.crossings=[],o=>o.crossings[0].pipeId='unknown']){const o=await input();mutate(o);await assert.rejects(checkSlabPenetrations(o));}
});

// Equipment suspension geometry, same registered slab-specialist chain.
import "./equipment-suspension-geometry.test.mjs";

import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {prepareSlabOpeningCandidate} from '../../dist/core/mep-layout/slab-opening-candidate.js';
for(const [name,floors,w,d,diameter,thickness] of [['residential',2,4,3,.12,.2],['office',4,7,5,.18,.3]])test('opening revision retains unselected same-building service evidence '+name,async()=>{
 const raw=createBuildingProject({name:'Synthetic '+name,floorCount:floors});raw.id=name+'-service-audit';raw.schemaVersion=2;raw.bim=emptyBimData();raw.brief.use=name;
 const lower=raw.levels[0],upper=raw.levels[1],dz=upper.elevation-lower.elevation;
 const common={levelId:lower.id,typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 for(const [id,discipline] of [['water','plumbing'],['air','mechanical'],['power','electrical']])raw.bim.systems.push({id,name:id,discipline,description:src});
 const make=(id,category,systemId,geometry,levelId=lower.id,phase='new')=>({...common,id,name:id,category,systemId,geometry,levelId,phase});
 const pipe=(x,y,z0,z1)=>({kind:'segment',section:'circle',start:[x,y,z0],end:[x,y,z1],diameter,wallThickness:.004});
 const rectSegment=(x,y,z0,z1)=>({kind:'segment',section:'rectangle',start:[x,y,z0],end:[x,y,z1],width:.2,height:.15,wallThickness:.005});
 const cx=1.5,cy=1.5,oldHalf=diameter/2+.005,newHalf=diameter/2+.08;
 raw.bim.elements.push(make('HOST','slab',null,{kind:'extrusion',profile:ring(0,0,w,d),holes:[ring(cx-oldHalf,cy-oldHalf,cx+oldHalf,cy+oldHalf)],z:1,height:thickness},upper.id),make('SELECTED','pipe','water',pipe(cx,cy,0,dz+2)),make('UNSELECTED','pipe','water',pipe(2.5,1.5,0,dz+2)),make('DUCT','duct','air',rectSegment(2,2,0,dz+2)),make('TRAY','cabletray','power',rectSegment(2,2,2,2.5),upper.id),make('DEMOLISHED','pipe','water',pipe(cx,cy,0,dz+2),lower.id,'demolished'));
 const project=normalizeBuildingProject(raw),snapshot=JSON.stringify(project),pin=await hashJSON(project),b=project.buildings.find(b=>b.id===upper.buildingId);
 const req={project,expectedProjectSHA256:pin,crossings:[{pipeId:'SELECTED',slabId:'HOST',geometrySource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src}],edit:{slabId:'HOST',pipeId:'SELECTED',holeIndex:0,minWorldM:[b.x+cx-newHalf,b.y+cy-newHalf],maxWorldM:[b.x+cx+newHalf,b.y+cy+newHalf],source:src}};
 const result=await prepareSlabOpeningCandidate(req),audit=result.modeledServiceReview;
 assert.equal(audit.projectSHA256,result.candidateSHA256);assert.equal(audit.hostSHA256,await hashJSON(result.candidate.bim.elements.find(e=>e.id==='HOST')));assert.equal(audit.projectRevision,project.revision+1);
 const byId=new Map(audit.objects.map(o=>[o.objectId,o]));assert.equal(byId.size,4);assert.equal(byId.has('DEMOLISHED'),false);
 assert.equal(byId.get('SELECTED').status,'selected-crossing-reviewed');assert.equal(byId.get('SELECTED').crossingStatus,'clear-for-declared-crossing');
 for(const id of ['UNSELECTED','DUCT']){const a=byId.get(id);assert.equal(a.status,'bare-bounds-possible-host-overlap');assert.equal(a.levelId,lower.id);assert.equal(a.wrappingBasis,null);assert.equal(a.requiresReview,true);}
 const tray=byId.get('TRAY');assert.equal(tray.status,'bare-bounds-separated');assert.equal(tray.requiresReview,true);assert.equal(audit.unselectedCount,3);assert.equal(audit.completeCrossingInventoryVerified,false);assert.equal(audit.engineeringApproved,false);
 close(result.quantity.deltaNetVolume,-(4*newHalf**2-4*oldHalf**2)*thickness);
 const dir=mkdtempSync(join(tmpdir(),'ta-opening-inventory-'));try{const path=join(dir,'candidate.json');writeFileSync(path,JSON.stringify(result));const reopened=JSON.parse(readFileSync(path,'utf8'));assert.deepEqual(reopened.modeledServiceReview,audit);for(const f of result.afterDrawing.files){const p=join(dir,f.name);writeFileSync(p,f.content);assert.equal(readFileSync(p,'utf8'),f.content);}}finally{rmSync(dir,{recursive:true,force:true});}
 assert.equal(JSON.stringify(project),snapshot);await assert.rejects(prepareSlabOpeningCandidate({...req,project:result.candidate}),/pin/);
 const revised=structuredClone(project);revised.revision++;revised.bim.elements.find(e=>e.id==='UNSELECTED').geometry.start[2]=0;revised.bim.elements.find(e=>e.id==='UNSELECTED').geometry.end[2]=.5;
 const next=normalizeBuildingProject(revised),nextResult=await prepareSlabOpeningCandidate({...req,project:next,expectedProjectSHA256:await hashJSON(next)}),nextById=new Map(nextResult.modeledServiceReview.objects.map(o=>[o.objectId,o]));assert.equal(nextById.get('UNSELECTED').status,'bare-bounds-separated');assert.deepEqual(nextById.get('TRAY'),tray);assert.notEqual(nextById.get('UNSELECTED').objectSHA256,byId.get('UNSELECTED').objectSHA256);
 console.log(JSON.stringify({name,floors,selected:1,unselected:audit.unselectedCount,deltaNetVolume:result.quantity.deltaNetVolume,afterFiles:result.afterDrawing.files.length,changedStatus:nextById.get('UNSELECTED').status,unrelatedUnchanged:true}));
});

import {sha256} from '../../dist/core/production-data.js';
import {receiveSlabServiceReviewDelivery} from '../../dist/core/mep-layout/slab-opening-candidate.js';
for(const [name,floors,w,d,diameter,thickness] of [['residential',2,4,3,.12,.2],['office',4,7,5,.18,.3]])test('slab review schedule retains all modeled services and rejects mixed revisions '+name,async()=>{
 const raw=createBuildingProject({name:'Synthetic '+name,floorCount:floors});raw.id=name+'-review-schedule';raw.schemaVersion=2;raw.bim=emptyBimData();raw.brief.use=name;
 const lower=raw.levels[0],upper=raw.levels[1],dz=upper.elevation-lower.elevation;
 const common={levelId:lower.id,typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 for(const [id,discipline] of [['water','plumbing'],['air','mechanical'],['power','electrical']])raw.bim.systems.push({id,name:id,discipline,description:src});
 const make=(id,category,systemId,geometry,levelId=lower.id)=>({...common,id,name:id,category,systemId,geometry,levelId});
 const pipe=(x,y,z0,z1)=>({kind:'segment',section:'circle',start:[x,y,z0],end:[x,y,z1],diameter,wallThickness:.004});
 const rect=(x,y,z0,z1)=>({kind:'segment',section:'rectangle',start:[x,y,z0],end:[x,y,z1],width:.2,height:.15,wallThickness:.005});
 const cx=1.5,cy=1.5,oldHalf=diameter/2+.005,newHalf=diameter/2+.08;
 raw.bim.elements.push(make('HOST','slab',null,{kind:'extrusion',profile:ring(0,0,w,d),holes:[ring(cx-oldHalf,cy-oldHalf,cx+oldHalf,cy+oldHalf)],z:1,height:thickness},upper.id),make('SELECTED','pipe','water',pipe(cx,cy,0,dz+2)),make('UNSELECTED','pipe','water',pipe(2.5,1.5,0,dz+2)),make('DUCT','duct','air',rect(2,2,0,dz+2)),make('TRAY','cabletray','power',rect(2,2,2,2.5),upper.id));
 const project=normalizeBuildingProject(raw),snapshot=JSON.stringify(project),pin=await hashJSON(project),b=project.buildings.find(b=>b.id===upper.buildingId);
 const req={project,expectedProjectSHA256:pin,crossings:[{pipeId:'SELECTED',slabId:'HOST',geometrySource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src}],edit:{slabId:'HOST',pipeId:'SELECTED',holeIndex:0,minWorldM:[b.x+cx-newHalf,b.y+cy-newHalf],maxWorldM:[b.x+cx+newHalf,b.y+cy+newHalf],source:src}};
 const result=await prepareSlabOpeningCandidate(req),delivery=result.modeledServiceReviewDelivery;
 assert.ok(delivery,'portable review schedule missing');
 const {manifest,files}=delivery;assert.equal(files.length,2);assert.equal(manifest.versions.length,2);assert.equal(manifest.engineeringApproved,false);
 const dir=mkdtempSync(join(tmpdir(),'ta-slab-review-'));
 try{
  const saved=structuredClone(delivery),tables=[];
  for(const [i,model] of [project,result.candidate].entries()){
   const f=files[i],v=manifest.versions[i],path=join(dir,f.name);writeFileSync(path,f.content);saved.files[i].content=readFileSync(path,'utf8');
   assert.equal(v.projectSHA256,await hashJSON(model));assert.equal(v.hostSHA256,await hashJSON(model.bim.elements.find(e=>e.id==='HOST')));assert.equal(v.sha256,await sha256(f.content));assert.equal(v.objectCount,4);assert.equal(v.unselectedCount,3);
   const lines=saved.files[i].content.replace(/^\ufeff/,'').trimEnd().split('\r\n').map(line=>line.slice(1,-1).split('\",\"'));
   assert.equal(lines.length,5);assert.equal(lines[0].length,13);const rows=new Map(lines.slice(1).map(row=>[row[5],row]));tables.push(rows);
   for(const id of ['SELECTED','UNSELECTED','DUCT','TRAY']){const row=rows.get(id);assert.equal(row[2],v.projectSHA256);assert.equal(row[4],v.hostSHA256);assert.equal(row[6],await hashJSON(model.bim.elements.find(e=>e.id===id)));assert.equal(row[12],'true');}
  }
  assert.notEqual(tables[0].get('SELECTED')[11],tables[1].get('SELECTED')[11]);assert.equal(tables[1].get('SELECTED')[11],'clear-for-declared-crossing');
  for(const id of ['UNSELECTED','DUCT','TRAY'])assert.deepEqual(tables[0].get(id).slice(5),tables[1].get(id).slice(5));
  const receipt=await receiveSlabServiceReviewDelivery(req,saved);assert.equal(receipt.technicalReplayVerified,true);assert.equal(receipt.readyForConstruction,false);
  for(const alter of [x=>{x.files[1].content=x.files[0].content;},x=>{x.files[1].content=x.files[1].content.replace('bare-bounds-possible-host-overlap','clear');},x=>{x.files[1].content=x.files[1].content.split('\r\n').filter(l=>!l.includes('"DUCT"')).join('\r\n');}]){
   const bad=structuredClone(saved);alter(bad);bad.files[1].sha256=await sha256(bad.files[1].content);bad.manifest.versions[1].sha256=bad.files[1].sha256;bad.manifestSHA256=await hashJSON(bad.manifest);await assert.rejects(receiveSlabServiceReviewDelivery(req,bad),/differs/);
  }
  await assert.rejects(receiveSlabServiceReviewDelivery({...req,project:result.candidate},saved),/pin/);
  assert.equal(JSON.stringify(project),snapshot);console.log(JSON.stringify({name,rows:8,files:2,forgedReceiptsRejected:3,staleSourceRejected:1,unchangedServices:3}));
 }finally{rmSync(dir,{recursive:true,force:true});}
});

for(const [name,floors,w,d,diameter,thickness] of [['residential',2,4,3,.12,.2],['office',4,7,5,.18,.3]])test('slab review transitions retain unresolved host dependencies '+name,async()=>{
 const raw=createBuildingProject({name:'Synthetic '+name,floorCount:floors});raw.id=name+'-review-transitions';raw.schemaVersion=2;raw.bim=emptyBimData();raw.brief.use=name;
 const lower=raw.levels[0],upper=raw.levels[1],dz=upper.elevation-lower.elevation;
 const common={levelId:lower.id,typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 for(const [id,discipline] of [['water','plumbing'],['air','mechanical'],['power','electrical']])raw.bim.systems.push({id,name:id,discipline,description:src});
 const make=(id,category,systemId,geometry,levelId=lower.id)=>({...common,id,name:id,category,systemId,geometry,levelId});
 const pipe=(x,y,z0,z1)=>({kind:'segment',section:'circle',start:[x,y,z0],end:[x,y,z1],diameter,wallThickness:.004});
 const rect=(x,y,z0,z1)=>({kind:'segment',section:'rectangle',start:[x,y,z0],end:[x,y,z1],width:.2,height:.15,wallThickness:.005});
 const cx=1.5,cy=1.5,oldHalf=diameter/2+.005,newHalf=diameter/2+.08;
 raw.bim.elements.push(make('HOST','slab',null,{kind:'extrusion',profile:ring(0,0,w,d),holes:[ring(cx-oldHalf,cy-oldHalf,cx+oldHalf,cy+oldHalf)],z:1,height:thickness},upper.id),make('SELECTED','pipe','water',pipe(cx,cy,0,dz+2)),make('UNSELECTED','pipe','water',pipe(2.5,1.5,0,dz+2)),make('DUCT','duct','air',rect(2,2,0,dz+2)),make('TRAY','cabletray','power',rect(2,2,2,2.5),upper.id));
 const project=normalizeBuildingProject(raw),snapshot=JSON.stringify(project),pin=await hashJSON(project),b=project.buildings.find(b=>b.id===upper.buildingId);
 const req={project,expectedProjectSHA256:pin,crossings:[{pipeId:'SELECTED',slabId:'HOST',geometrySource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src}],edit:{slabId:'HOST',pipeId:'SELECTED',holeIndex:0,minWorldM:[b.x+cx-newHalf,b.y+cy-newHalf],maxWorldM:[b.x+cx+newHalf,b.y+cy+newHalf],source:src}};
 const result=await prepareSlabOpeningCandidate(req),delivery=result.modeledServiceReviewDelivery,transitions=delivery.manifest.objectTransitions;
 assert.ok(Array.isArray(transitions),'machine-readable transitions missing');assert.equal(transitions.length,4);
 const byId=new Map(transitions.map(x=>[x.objectId,x]));
 for(const id of ['SELECTED','UNSELECTED','DUCT','TRAY']){
  const row=byId.get(id),original=project.bim.elements.find(e=>e.id===id),updated=result.candidate.bim.elements.find(e=>e.id===id);
  assert.equal(row.before.objectSHA256,await hashJSON(original));assert.equal(row.after.objectSHA256,await hashJSON(updated));assert.equal(row.objectChanged,false);
  assert.equal(row.hostChanged,true);assert.equal(row.requiresReview,true);assert.equal(row.priorReviewReusable,false);assert.equal(row.hostId,'HOST');assert.equal(row.projectId,project.id);assert.equal(row.levelId,original.levelId);
  assert.equal(row.before.hostSHA256,await hashJSON(project.bim.elements.find(e=>e.id==='HOST')));assert.equal(row.after.hostSHA256,await hashJSON(result.candidate.bim.elements.find(e=>e.id==='HOST')));
  assert.equal(row.before.projectSHA256,pin);assert.equal(row.after.projectSHA256,result.candidateSHA256);
 }
 assert.equal(byId.get('SELECTED').outcomeChanged,true);assert.equal(byId.get('SELECTED').after.crossingStatus,'clear-for-declared-crossing');
 for(const id of ['UNSELECTED','DUCT','TRAY'])assert.equal(byId.get(id).outcomeChanged,false);
 const dir=mkdtempSync(join(tmpdir(),'ta-review-transition-'));try{
  const p=join(dir,'delivery.json');writeFileSync(p,JSON.stringify(delivery));const saved=JSON.parse(readFileSync(p,'utf8'));
  const receipt=await receiveSlabServiceReviewDelivery(req,saved);assert.deepEqual(receipt.objectTransitions,transitions);assert.equal(receipt.engineeringApproved,false);
  for(const alter of [x=>{x.manifest.objectTransitions[1].priorReviewReusable=true;},x=>{x.manifest.objectTransitions.pop();},x=>{x.manifest.objectTransitions[0].after.hostSHA256=x.manifest.objectTransitions[0].before.hostSHA256;}]){
   const bad=structuredClone(saved);alter(bad);bad.manifestSHA256=await hashJSON(bad.manifest);await assert.rejects(receiveSlabServiceReviewDelivery(req,bad),/differs/);
  }
  assert.equal(JSON.stringify(project),snapshot);console.log(JSON.stringify({name,transitions:4,outcomeChanged:1,serviceObjectsUnchanged:4,reviewRequired:4,forgedTransitionsRejected:3}));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
