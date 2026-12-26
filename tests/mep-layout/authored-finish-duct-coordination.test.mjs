import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {spawnSync} from 'node:child_process';
import {deliverReviewedFloors} from '../../dist/core/source-adapters/reviewed-floor-delivery.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {deliverReviewedFloorFinishes} from '../../dist/core/interiors/reviewed-floor-finish-handoff.js';
import {coordinateAuthoredFinishDucts} from '../../dist/core/mep-layout/authored-finish-duct-coordination.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';import {createBimDrawingSet} from '../../dist/core/bim-drawings.js';
const root=process.env.AUTHORED_FINISH_INPUT??fs.mkdtempSync(path.join(os.tmpdir(),'authored-duct-')),output=process.env.AUTHORED_DUCT_OUT;
if(!process.env.AUTHORED_FINISH_INPUT){const r=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',root],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
const read=n=>fs.readFileSync(path.join(root,n),'utf8'),admission=read('admission.json'),admissionSHA256=await sha256(admission),inputs=JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(root,s)),reportText:read(r)}));
const native=await deliverReviewedFloors(read('project.json'),admission,admissionSHA256,inputs),base=native.model,baseSHA=await hashJSON(base),source='public synthetic source conditions',rate=value=>({value,source,region:'synthetic',date:'2026-12-13'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
const pairs=[];for(let i=0;i<2;i++){const prefix=`F${i}-`,rooms=[];for(let j=0;j<2;j++){const o={expectedProjectSHA256:baseSHA,expectedRevision:base.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(base,o);rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(i?2.6:2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}pairs.push({openingId:prefix+'SHARED-D',rooms});}
const priorOptions={expectedProjectSHA256:baseSHA,expectedRevision:base.revision,pairs};const prior=await deliverReviewedFloorFinishes(read('project.json'),admission,admissionSHA256,inputs,priorOptions);
const c={p:prior.model,options:priorOptions,result:prior.result},src='public synthetic explicit duct geometry';
const J=x=>JSON.stringify(x,null,2)+'\n';
async function build(mode){let p=structuredClone(c.p);p.revision+=mode==='conflict'?2:1;p.bim.systems.push({id:'AIR-TEST',name:'Synthetic air route',discipline:'mechanical',description:src});
 for(const [i,l] of p.levels.entries()){const r=c.result.results[i].measurements[0].measurementReceipt,{u,v}=r.frame,o=r.roomLocalOriginWorldM,b=p.buildings[0],z=mode==='conflict'&&i===1?2.52:3.05;
 const point=(x,y)=>[o[0]-b.x+x*u[0]+y*v[0],o[1]-b.y+x*u[1]+y*v[1],z];p.bim.elements.push({id:'DUCT-'+i,name:'Synthetic duct '+i,category:'duct',levelId:l.id,typeId:null,materialId:null,systemId:'AIR-TEST',phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'segment',start:point(.5,2),end:point(3.5,2),section:'rectangle',width:.4,height:.2,wallThickness:.005}});}
 p=normalizeBuildingProject(p);const digest=await hashJSON(p),o=structuredClone(c.options);o.expectedProjectSHA256=digest;o.expectedRevision=p.revision;for(const a of o.pairs)for(const b of a.rooms){b.expectedProjectSHA256=digest;b.expectedRevision=p.revision;}
 const routes=p.bim.elements.filter(e=>mode!=='missing'||e.id!=='DUCT-1').map(e=>({segmentId:e.id,geometrySource:src,wrappingM:.02,wrappingSource:src,requiredClearanceM:.03,clearanceSource:src}));return {project:p,finishOptions:o,routes};}
test('actual authored room finish and rectangular duct same-revision receiving',async()=>{assert.equal(c.p.bim.authoring.rooms.length,4);assert.equal(c.p.bim.authoring.walls.length,14);assert.equal(c.p.bim.authoring.openings.length,2);assert.ok(Math.abs(c.result.selectedScopeTotal-7415.2)<1e-7);const cases=[];for(const mode of ['clear','conflict','missing']){const input=await build(mode),r=await coordinateAuthoredFinishDucts(input);assert.ok(Math.abs(r.knownSubtotal-7415.2)<1e-7);assert.equal(r.levels[0].scopeClear,true);assert.equal(r.levels[1].scopeClear,mode==='clear');assert.equal(r.levels[0].coordinatedSelectedFinishTotal, r.levels[0].finishOnlyTotal);if(mode==='clear')assert.equal(r.coordinatedSelectedFinishTotal,r.knownSubtotal);else assert.equal(r.coordinatedSelectedFinishTotal,null);if(mode==='conflict')assert.equal(r.levels[1].rooms[0].checks[0].status,'bare-envelope-conflict');if(mode==='missing')assert.deepEqual(r.levels[1].uncoveredServiceIds,['DUCT-1']);
 const csv=['levelId,spaceId,segmentId,zone,status,wrappedGapM,modelSHA256',...r.levels.flatMap(l=>l.rooms.flatMap(room=>room.checks.map(c=>[l.levelId,room.spaceId,c.segmentId,c.kind,c.status,c.wrapped.maxSignedProjectionGapM,r.projectSHA256].join(','))))].join('\n')+'\n';const ifc=exportBIMIFC(input.project);assert.deepEqual(importBIMIFC(ifc).project,input.project);const files=[{name:'model.ifc',content:ifc},{name:'model.json',content:J(input.project)},{name:'input.json',content:J(input)},{name:'coordination.json',content:J(r)},{name:'coordination.csv',content:csv},...createBimDrawingSet(input.project).files];const manifest=await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})));if(output){const dir=path.join(output,mode);fs.mkdirSync(dir,{recursive:true});for(const f of files)fs.writeFileSync(path.join(dir,f.name),f.content);fs.writeFileSync(path.join(dir,'manifest.json'),J({projectSHA256:r.projectSHA256,inputsSHA256:r.inputsSHA256,files:manifest}));}cases.push({mode,levels:r.levels.map(l=>({clear:l.scopeClear,total:l.coordinatedSelectedFinishTotal,issues:l.rooms.flatMap(r=>r.issues)})),total:r.coordinatedSelectedFinishTotal});
 if(mode==='clear'){const edited=structuredClone(input);edited.project.bim.elements[1].geometry.start[2]-=.53;edited.project.bim.elements[1].geometry.end[2]-=.53;edited.project.revision++;await assert.rejects(coordinateAuthoredFinishDucts(edited),/stale project/);const bad=structuredClone(input);bad.routes.push(bad.routes[0]);await assert.rejects(coordinateAuthoredFinishDucts(bad));}}
 console.log(JSON.stringify(cases));});

test('declared electrical cable trays: clear, contact, overlap and missing evidence in existing finish receiver',async()=>{
 const initial=await build('clear'),original=JSON.stringify(initial),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
 async function revision(i,delta){
  const input=structuredClone(initial),p=input.project,duct=p.bim.elements.find(e=>e.id==='DUCT-'+i),tray=structuredClone(duct),top=i?2.6:2.5;
  tray.id='TRAY-'+i;tray.name='Synthetic tray';tray.category='cabletray';tray.systemId='TRAY-SYS';
  tray.geometry.start[2]=tray.geometry.end[2]=top+delta;
  p.bim.systems.push({id:'TRAY-SYS',name:'Synthetic cable distribution',discipline:'electrical',description:src});
  p.bim.elements.push(tray);p.revision++;input.project=normalizeBuildingProject(p);
  const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=p.revision;
  for(const pair of input.finishOptions.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=p.revision;}
  input.routes.push({segmentId:tray.id,geometrySource:src,wrappingM:.02,wrappingSource:src,requiredClearanceM:.03,clearanceSource:src});return input;
 }
 for(let i=0;i<2;i++){
  const good=await revision(i,.25),snapshot=JSON.stringify(good),clear=await coordinateAuthoredFinishDucts(good);
  const touchInput=await revision(i,.10),touch=await coordinateAuthoredFinishDucts(touchInput);
  const badInput=await revision(i,-.05),bad=await coordinateAuthoredFinishDucts(badInput);
  const pick=r=>r.levels.find(l=>l.levelId===good.project.bim.elements.find(e=>e.id==='TRAY-'+i).levelId);
  const check=r=>pick(r).rooms.flatMap(x=>x.checks).find(c=>c.segmentId==='TRAY-'+i&&c.kind==='finished'&&c.localStartM[0]>.1&&c.localStartM[0]<1);
  assert.equal(clear.levels.length,2);assert.equal(pick(clear).scopeClear,true);assert.equal(check(clear).status,'clear-for-declared-envelope');
  near(check(clear).bare.maxSignedProjectionGapM,.15);
  assert.equal(check(touch).status,'bare-boundary-review');near(check(touch).bare.maxSignedProjectionGapM,0);
  assert.equal(check(bad).status,'bare-envelope-conflict');assert.equal(bad.coordinatedSelectedFinishTotal,null);
  near(bad.knownSubtotal,clear.knownSubtotal);near(touch.knownSubtotal,clear.knownSubtotal);
  assert.deepEqual(bad.levels[1-i].rooms.map(x=>x.checks),clear.levels[1-i].rooms.map(x=>x.checks));
  const missing=structuredClone(good);missing.routes=missing.routes.filter(x=>x.segmentId!=='TRAY-'+i);
  const omitted=await coordinateAuthoredFinishDucts(missing);assert.ok(pick(omitted).uncoveredServiceIds.includes('TRAY-'+i));assert.equal(omitted.coordinatedSelectedFinishTotal,null);
  const stale=structuredClone(good);stale.project.revision++;await assert.rejects(coordinateAuthoredFinishDucts(stale),/stale project/);
  assert.equal(JSON.stringify(good),snapshot);
  console.log(JSON.stringify({level:i,clear:check(clear).status,touch:check(touch).status,overlap:check(bad).status,knownSubtotal:clear.knownSubtotal}));
 }
 assert.equal(JSON.stringify(initial),original);
});

import {horizontalCylinderZoneRelation} from '../../dist/core/mep-layout/horizontal-pipe-zone.js';
test('finite horizontal circular envelope: analytical cross-section, corner and end-cap checks',()=>{
 const cases=[["above",[0,1,2.75],[4,1,2.75],0.2,[1,0,0],[3,2,2.5],"separated",0.15],["touch",[0,1,2.6],[4,1,2.6],0.2,[1,0,0],[3,2,2.5],"boundary-review",0],["overlap",[0,1,2.45],[4,1,2.45],0.2,[1,0,0],[3,2,2.5],"overlap",-0.1],["finite end separated",[0,1,1],[0.95,1,1],0.2,[1,0,0],[3,2,2.5],"separated",0.05],["end face contact",[0,1,1],[1,1,1],0.2,[1,0,0],[3,2,2.5],"boundary-review",0],["corner clear",[0,-0.08,2.58],[4,-0.08,2.58],0.2,[1,0,0],[3,2,2.5],"separated",0.013137084989847614],["diagonal",[0,0,1],[4,4,1],0.2,[1,1,0],[2,2,2],"overlap",-0.1],["diagonal corner tangent",[0,0,1],[1,1,1],0.2,[1,1,0],[2,2,2],"boundary-review",0],["rotated axial clipping",[0,0,1],[1,1,1],0.2,[0.98,0.8,0],[1.2,1.2,2],"overlap",null]];
 for(const [name,a,b,d,lo,hi,w,g] of cases)for(const [s,e] of [[a,b],[b,a]]){
  const q=horizontalCylinderZoneRelation(s,e,d,lo,hi);assert.equal(q.relation,w,name);
  if(g!==null)assert.ok(Math.abs(q.signedSectionGapM-g)<1e-7,name);
 }
 assert.throws(()=>horizontalCylinderZoneRelation([0,0,0],[1,0,1],.2,[0,0,0],[1,1,1]),/horizontal/);
});
test('authored room circular pipe: clear, boundary, conflict, missing, stale and cost isolation',async()=>{
 const initial=await build('clear'),original=JSON.stringify(initial);
 async function revise(i,delta){
  const input=structuredClone(initial),p=input.project,duct=p.bim.elements.find(e=>e.id==='DUCT-'+i),pipe=structuredClone(duct),top=i?2.6:2.5;
  pipe.id='PIPE-'+i;pipe.name='Synthetic pipe';pipe.category='pipe';pipe.systemId='PIPE-SYS';
  const z=top+delta,start=[...duct.geometry.start],end=[...duct.geometry.end];start[2]=end[2]=z;
  pipe.geometry={kind:'segment',start,end,section:'circle',diameter:.2,wallThickness:.005};
  p.bim.systems.push({id:'PIPE-SYS',name:'Synthetic water route',discipline:'plumbing',description:src});
  p.bim.elements.push(pipe);p.revision++;input.project=normalizeBuildingProject(p);
  const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=p.revision;
  for(const pair of input.finishOptions.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=p.revision;}
  input.routes.push({segmentId:pipe.id,geometrySource:src,wrappingM:.02,wrappingSource:src,requiredClearanceM:.03,clearanceSource:src});return input;
 }
 for(let i=0;i<2;i++){
  const good=await revise(i,.25),snapshot=JSON.stringify(good),clear=await coordinateAuthoredFinishDucts(good);
  const touch=await coordinateAuthoredFinishDucts(await revise(i,.10)),bad=await coordinateAuthoredFinishDucts(await revise(i,-.05));
  const pick=r=>r.levels.find(l=>l.levelId===good.project.bim.elements.find(e=>e.id==='PIPE-'+i).levelId);
  const check=r=>pick(r).rooms.flatMap(x=>x.checks).find(c=>c.segmentId==='PIPE-'+i&&c.kind==='finished'&&c.localStartM[0]>.1&&c.localStartM[0]<1);
  assert.equal(pick(clear).scopeClear,true);assert.equal(check(clear).status,'clear-for-declared-envelope');
  assert.ok(Math.abs(check(clear).bare.radialGapM-.15)<1e-7);
  assert.equal(check(touch).status,'bare-boundary-review');assert.equal(check(bad).status,'bare-envelope-conflict');assert.equal(bad.coordinatedSelectedFinishTotal,null);
  assert.equal(bad.knownSubtotal,clear.knownSubtotal);assert.equal(touch.knownSubtotal,clear.knownSubtotal);
  assert.deepEqual(bad.levels[1-i].rooms.map(x=>x.checks),clear.levels[1-i].rooms.map(x=>x.checks));
  const missing=structuredClone(good);missing.routes=missing.routes.filter(x=>x.segmentId!=='PIPE-'+i);
  const omitted=await coordinateAuthoredFinishDucts(missing);assert.ok(pick(omitted).uncoveredServiceIds.includes('PIPE-'+i));assert.equal(omitted.coordinatedSelectedFinishTotal,null);
  const stale=structuredClone(good);stale.project.revision++;await assert.rejects(coordinateAuthoredFinishDucts(stale),/stale project/);
  assert.equal(JSON.stringify(good),snapshot);
 }
 assert.equal(JSON.stringify(initial),original);
});

test('declared service witnesses retain model-world endpoints and room frame for object location',async()=>{
 const initial=await build('clear'),original=JSON.stringify(initial),baseline=await coordinateAuthoredFinishDucts(initial);
 const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
 const vec=(a,b)=>{assert.equal(a.length,b.length);a.forEach((x,i)=>near(x,b[i]));};
 const inspect=(result,input)=>{
  assert.equal(result.projectSHA256,input.finishOptions.expectedProjectSHA256);
  assert.equal(result.projectRevision,input.project.revision);
  let count=0;
  for(const level of result.levels){
   const l=input.project.levels.find(q=>q.id===level.levelId),b=input.project.buildings.find(q=>q.id===l.buildingId);
   for(const room of level.rooms)for(const check of room.checks){
    const g=input.project.bim.elements.find(q=>q.id===check.segmentId).geometry;
    const {u,v,originWorldM:o}=check.roomFrame;
    vec(u,room.frame.u);vec(v,room.frame.v);vec(o,room.originWorldM);
    near(Math.hypot(...u),1);near(Math.hypot(...v),1);near(u[0]*v[0]+u[1]*v[1],0);
    const expected=p=>[b.x+p[0],b.y+p[1],l.elevation+p[2]];
    const restore=p=>[o[0]+u[0]*p[0]+v[0]*p[1],o[1]+u[1]*p[0]+v[1]*p[1],o[2]+p[2]];
    vec(check.worldStartM,expected(g.start));vec(check.worldEndM,expected(g.end));
    vec(restore(check.localStartM),check.worldStartM);vec(restore(check.localEndM),check.worldEndM);
    assert.equal(check.status,'clear-for-declared-envelope');count++;
   }
  }
  assert.ok(count>0);return count;
 };
 const count=inspect(baseline,initial);
 for(const [dx,dy] of [[7.25,-11.5],[-3.5,8.125]]){
  const input=structuredClone(initial);input.project.buildings[0].x+=dx;input.project.buildings[0].y+=dy;input.project.revision++;
  input.project=normalizeBuildingProject(input.project);
  const digest=await hashJSON(input.project);input.finishOptions.expectedProjectSHA256=digest;input.finishOptions.expectedRevision=input.project.revision;
  for(const pair of input.finishOptions.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=input.project.revision;}
  const before=JSON.stringify(input),res=await coordinateAuthoredFinishDucts(input);
  assert.equal(inspect(res,input),count);near(res.knownSubtotal,baseline.knownSubtotal);
  near(res.coordinatedSelectedFinishTotal,baseline.coordinatedSelectedFinishTotal);
  for(const level of res.levels)for(const room of level.rooms){
   const previous=baseline.levels.find(l=>l.levelId===level.levelId).rooms.find(r=>r.spaceId===room.spaceId);
   for(const check of room.checks){
    const old=previous.checks.find(q=>q.segmentId===check.segmentId&&q.kind===check.kind);
    vec(check.worldStartM,old.worldStartM.map((x,i)=>x+[dx,dy,0][i]));
    vec(check.worldEndM,old.worldEndM.map((x,i)=>x+[dx,dy,0][i]));
    vec(check.localStartM,old.localStartM);vec(check.localEndM,old.localEndM);
    assert.equal(check.status,old.status);
   }
  }
  const stale=structuredClone(input);stale.finishOptions.expectedRevision--;await assert.rejects(coordinateAuthoredFinishDucts(stale),/stale project/);
  assert.equal(JSON.stringify(input),before);assert.equal(res.engineeringApproved,false);
  console.log(JSON.stringify({dx,dy,locatedChecks:count,knownSubtotal:res.knownSubtotal}));
 }
 assert.equal(JSON.stringify(initial),original);
});
