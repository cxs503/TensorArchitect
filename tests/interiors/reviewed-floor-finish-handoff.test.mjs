import {coordinateAuthoredFinishDucts} from '../../dist/core/mep-layout/authored-finish-duct-coordination.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {deliverReviewedFloors} from '../../dist/core/source-adapters/reviewed-floor-delivery.js';
import {deliverReviewedFloorFinishes,deliverReviewedFloorFinishMaterials,receiveReviewedFloorFinishSchedule,receiveReviewedFloorFinishDrawingLinks,receiveReviewedFloorFinishDrawingFiles,receiveReviewedFloorFinishHorizontalFiles} from '../../dist/core/interiors/reviewed-floor-finish-handoff.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {buildFinishWallElevations} from '../../dist/core/interiors/finish-wall-elevations.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {measureAuthoredMultilevelFinish} from '../../dist/core/interiors/authored-multilevel-finish.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
const source='public synthetic source conditions',rate=value=>({value,source,region:'synthetic',date:'2026-12-13'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-7,`${x} != ${y}`),J=x=>JSON.stringify(x,null,2)+'\n';
// Independent source fixture dimensions and native DXF entity readback; the
// sidecar is checked against geometry and is not the dimensional reference.
function checkFinishPlanDimensions(delivery,root,depth){
 const plans=delivery.horizontalDrawings.plans;
 assert.equal(plans.length,2);
 for(const plan of plans){
  assert.equal(plan.dimensions.length,8);
  for(const room of plan.rooms){
   const dims=plan.dimensions.filter(d=>d.spaceId===room.spaceId);
   assert.equal(dims.length,4);
   assert.deepEqual(dims.map(d=>Math.round(d.lengthMm)).sort((a,b)=>a-b),[4000,4000,depth*1000,depth*1000].sort((a,b)=>a-b));
   for(const d of dims){assert.equal(d.scheduleRowIndex,room.scheduleRowIndex);near(Math.hypot(d.endpointsWorldM[1][0]-d.endpointsWorldM[0][0],d.endpointsWorldM[1][1]-d.endpointsWorldM[0][1])*1000,d.lengthMm);}
  }
  const target=path.join(root,delivery.model.revision+'-dimension-'+plan.name);fs.writeFileSync(target,delivery.files.find(f=>f.name===plan.name).content);
  const check=spawnSync('python',['-c',`import ezdxf,json,sys,math
p=json.loads(sys.argv[2]); doc=ezdxf.readfile(sys.argv[1]); assert doc.units==4 and not doc.audit().errors
for document in [doc]:
 entities=list(document.modelspace()); assert len(entities)==p['entityCount']
 for d in p['dimensions']:
  e=entities[d['firstEntityOrdinal']-1:d['firstEntityOrdinal']+3]
  assert [x.dxftype() for x in e]==['LINE','LINE','LINE','TEXT'] and all(x.dxf.layer=='TA_TABLE' for x in e)
  for w,point in zip(e[:2],d['endpointsWorldM']): assert math.dist(list(w.dxf.start)[:2],[point[0]*1000,point[1]*1000])<1e-5
  assert math.dist(e[0].dxf.end,e[2].dxf.start)<1e-5 and math.dist(e[1].dxf.end,e[2].dxf.end)<1e-5
  assert abs(math.dist(e[2].dxf.start,e[2].dxf.end)-d['lengthMm'])<1e-5
  assert abs(float(e[3].dxf.text)-d['lengthMm'])<.001
# Editable native line/text, not a claim of associative DIMENSION or target-client acceptance.
entities=list(doc.modelspace()); line=entities[p['dimensions'][0]['firstEntityOrdinal']+1]; old=line.dxf.end; line.dxf.end=(old.x+1,old.y,old.z); doc.saveas(sys.argv[1]+'.edited.dxf'); reopened=ezdxf.readfile(sys.argv[1]+'.edited.dxf'); assert not reopened.audit().errors; assert abs(list(reopened.modelspace())[p['dimensions'][0]['firstEntityOrdinal']+1].dxf.end.x-old.x-1)<1e-5`,target,JSON.stringify(plan)],{encoding:'utf8'});
  assert.equal(check.status,0,check.stdout+'\n'+check.stderr);
 }
}

test('actual two-level source DXF to same native room, shared door, finish and budget candidate',async()=>{
 const root=process.env.FLOOR_FINISH_INPUT??fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-floor-finish-'));
 if(!process.env.FLOOR_FINISH_INPUT){const r=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',root],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
 const read=n=>fs.readFileSync(path.join(root,n),'utf8'),p=read('project.json'),a=read('admission.json'),ah=await sha256(a),inputs=JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(root,s)),reportText:read(r)}));
 const native=await deliverReviewedFloors(p,a,ah,inputs),model=native.model,sha=await hashJSON(model),pairs=[];
 for(let i=0;i<2;i++){const prefix=`F${i}-`,rooms=[];for(let j=0;j<2;j++){const o={expectedProjectSHA256:sha,expectedRevision:model.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(model,o);rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(i?2.6:2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});}pairs.push({openingId:prefix+'SHARED-D',rooms});}
 const options={expectedProjectSHA256:sha,expectedRevision:model.revision,pairs},run=(o=options,bytes=inputs)=>deliverReviewedFloorFinishes(p,a,ah,bytes,o),out=await run();
 assert.equal(out.receipt.admittedObjects,20);assert.equal(out.model.bim.authoring.rooms.length,4);assert.equal(out.model.bim.authoring.walls.length,14);assert.equal(out.model.bim.authoring.openings.length,2);assert.equal(out.links.length,56);assert.equal(out.links.filter(x=>x.openingId).length,12);
 // Independent actual DXF check for both shared door sides on both floors.
 const sharedFaces=out.wallElevations.faces.filter(f=>f.dimensions.length);assert.equal(sharedFaces.length,4);
 for(const f of sharedFaces){assert.equal(f.dimensions.length,2);const target=path.join(root,'dimension-'+f.name);fs.writeFileSync(target,out.files.find(q=>q.name===f.name).content);
  for(const q of f.dimensions){const expected=q.axis==='width'?1.2:2.1;near(q.lengthM,expected);assert.ok(out.schedule.rows[q.scheduleRowIndex].sourceObjectIds.includes(q.openingId));}
  const check=spawnSync('python',['-c',`import ezdxf,json,sys,math
D=ezdxf.readfile(sys.argv[1]); assert D.units==4 and not D.audit().errors
E=list(D.modelspace())
for q in json.loads(sys.argv[2]):
 a,b,c,t=E[q['firstEntityOrdinal']-1:q['firstEntityOrdinal']+3]
 assert all(x.dxftype()=='LINE' for x in (a,b,c)) and t.dxf.text==q['label']
 assert math.isclose((c.dxf.end-c.dxf.start).magnitude,1200 if q['axis']=='width' else 2100,abs_tol=1e-6)
 t.dxf.text+=' CHECK'
D.saveas(sys.argv[1]+'.reopened.dxf')
R=ezdxf.readfile(sys.argv[1]+'.reopened.dxf'); assert not R.audit().errors and sum(t.dxf.text.endswith(' CHECK') for t in R.modelspace().query('TEXT'))==2`,target,JSON.stringify(f.dimensions)],{encoding:'utf8'});assert.equal(check.status,0,check.stderr);
 }
 const tampered=structuredClone(out.result),opening=tampered.results.flatMap(p=>p.measurements).flatMap(m=>m.rooms).flatMap(r=>r.wall.details).flatMap(d=>d.openings).find(o=>o.areaM2>0);opening.localBoundsM.s[1]+=.05;assert.throws(()=>buildFinishWallElevations(tampered,out.schedule),/Opening bounds mismatch/);
 const edited=applyAuthoringCommands(out.model,[{op:'update',collection:'walls',id:'F0-SHARED',changes:{height:3.2}}],{expectedRevision:out.model.revision});assert.equal(edited.revision,out.model.revision+1);assert.deepEqual(importBIMIFC(exportBIMIFC(edited)).project,edited);await assert.rejects(measureAuthoredMultilevelFinish(edited,options),/stale project/);
 for(const [i,v] of out.result.results.entries()){const top=i?2.6:2.5,sk=2*(16-1.2)*.1,wall=32*top-2*2.1*1.2-sk,reveal=.2*(4.2+1.2);near(v.knownSubtotal,32*40+32*50+wall*10+sk*20+reveal*30);near(v.coordinatedSelectedScopeTotal,v.knownSubtotal);}
 near(out.result.selectedScopeTotal,7415.2);assert.equal(out.result.wholeProjectBudget,null);assert.equal(out.receipt.persisted,false);assert.equal(out.receipt.coverageDenominator,null);
 for(const f of out.receipt.files)assert.equal(await sha256(out.files.find(x=>x.name===f.name).content),f.sha256);
 assert.deepEqual(importBIMIFC(out.files.find(f=>f.name==='model.ifc').content).project,out.model);
 const missing=structuredClone(options);missing.pairs[1].rooms[0].ceiling.rate=null;const m=await run(missing);near(m.result.knownSubtotal,6615.2);assert.equal(m.result.selectedScopeTotal,null);near(m.result.results[0].coordinatedSelectedScopeTotal,out.result.results[0].coordinatedSelectedScopeTotal);
 const low=structuredClone(options);low.pairs[1].rooms[0].ceiling.offsetM=2.4;const l=await run(low);assert.equal(l.result.selectedScopeTotal,null);assert.equal(l.result.results[1].heightComplete,false);near(l.result.results[0].coordinatedSelectedScopeTotal,out.result.results[0].coordinatedSelectedScopeTotal);
 for(const mutation of [o=>o.expectedRevision++,o=>o.expectedProjectSHA256='0'.repeat(64),o=>o.pairs[0].rooms[0].spaceId='F1-R0',o=>o.pairs[0].rooms[0].selections[0].wallId='F0-R1-W0',o=>o.pairs[0].rooms[0].selections[0].wallId='NOT-ADMITTED']){const bad=structuredClone(options);mutation(bad);await assert.rejects(run(bad));}
 const stale=inputs.map(i=>({...i}));stale[0].sourceBytes=Buffer.concat([inputs[0].sourceBytes,Buffer.from(' ')]);await assert.rejects(run(options,stale),/SHA256 mismatch/);
 const dir=process.env.FLOOR_FINISH_OUT;if(dir){fs.mkdirSync(dir,{recursive:true});const cases=[];for(const [name,o,r] of [['normal',options,out],['missing',missing,m],['low',low,l]]){const dst=path.join(dir,name);fs.mkdirSync(dst,{recursive:true});for(const f of r.files)fs.writeFileSync(path.join(dst,f.name),f.content);cases.push({name,p:r.model,options:o,result:r.result});}fs.writeFileSync(path.join(dir,'cases.json'),J(cases));fs.writeFileSync(path.join(dir,'edited-model.ifc'),exportBIMIFC(edited));fs.writeFileSync(path.join(dir,'edited-model.json'),J(edited));}
 console.log(JSON.stringify({objects:out.receipt.admittedObjects,linkedRows:out.links.length,normal:out.result.selectedScopeTotal,missing:m.result.knownSubtotal,low:l.result.knownSubtotal,negativeCases:6}));
});

// Two independent synthetic size configurations; regenerate source DXFs in a separate
// directory with identical source paths, not an edit of the original byte files.
for(const [depths,level,newDepth] of [[[4,4],0,5],[[5,4.5],1,5.5]]){
 test(`reviewed finish revision on floor ${level}, depth ${depths[level]} to ${newDepth}`,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-finish-revision-'));
  try{
   const generate=(dir,d)=>{
    const r=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',dir,...d.map(String)],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
    const read=n=>fs.readFileSync(path.join(dir,n),'utf8');
    return {project:read('project.json'),admission:read('admission.json'),inputs:JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(dir,s)),reportText:read(r)}))};
   };
   const original=generate(path.join(root,'original'),depths),changedDepths=[...depths];changedDepths[level]=newDepth;
   const changed=generate(path.join(root,'changed'),changedDepths),originalHash=await Promise.all(original.inputs.map(i=>sha256(i.sourceBytes)));
   const first=await deliverReviewedFloors(original.project,original.admission,await sha256(original.admission),original.inputs),prefix=`F${level}-`,top=level?2.6:2.5;
   const optionsFor=async model=>{
    const digest=await hashJSON(model),rooms=[];
    for(let j=0;j<2;j++){
     const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(model,o);
     rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(top,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});
    }
    return {expectedProjectSHA256:digest,expectedRevision:model.revision,pairs:[{openingId:prefix+'SHARED-D',rooms}]};
   };
   const oldOptions=await optionsFor(first.model),old=await deliverReviewedFloorFinishes(original.project,original.admission,await sha256(original.admission),original.inputs,oldOptions);
   const p=first.files.find(f=>f.name==='model.json').content,map=first.files.find(f=>f.name==='source-map.json').content,mapSHA=await sha256(map),decision=JSON.parse(changed.admission);
   Object.assign(decision,{projectSHA256:await sha256(p),projectRevision:first.model.revision,revisionOfSourceMapSHA256:mapSHA});
   decision.floors=decision.floors.filter(f=>f.room.id.startsWith(prefix));const a=J(decision),ah=await sha256(a),inputs=changed.inputs.slice(level*2,level*2+2);
   const revised=await deliverReviewedFloors(p,a,ah,inputs,map),options=await optionsFor(revised.model),run=(o=options,m=map)=>deliverReviewedFloorFinishes(p,a,ah,inputs,o,m),out=await run();
   assert.equal(out.receipt.revisionOfSourceMapSHA256,mapSHA);assert.equal(out.receipt.admittedObjects,10);assert.equal(out.model.revision,first.model.revision+1);
   assert.deepEqual(out.model,revised.model);assert.deepEqual(importBIMIFC(out.files.find(f=>f.name==='model.ifc').content).project,out.model);
   for(const collection of ['rooms','walls','openings','nodes'])assert.deepEqual(out.model.bim.authoring[collection].filter(v=>!v.id.startsWith(prefix)),first.model.bim.authoring[collection].filter(v=>!v.id.startsWith(prefix)));
   const total=d=>{const perimeter=4*(4+d),sk=(perimeter-2*1.2)*.1,wall=perimeter*top-2*2.1*1.2-sk;return 8*d*(40+50)+wall*10+sk*20+.2*(4.2+1.2)*30;};
   near(old.result.selectedScopeTotal,total(depths[level]));near(out.result.selectedScopeTotal,total(newDepth));near(out.result.selectedScopeTotal-old.result.selectedScopeTotal,total(newDepth)-total(depths[level]));
   checkFinishPlanDimensions(old,root,depths[level]);checkFinishPlanDimensions(out,root,newDepth);
   assert.equal(out.result.wholeProjectBudget,null);assert.equal(out.receipt.engineeringApproved,false);assert.equal(out.receipt.persisted,false);
   assert.deepEqual(out.result.selectedRooms,[prefix+'R0',prefix+'R1']);assert.ok(out.links.every(l=>l.spaceId.startsWith(prefix)));
   for(const f of out.receipt.files)assert.equal(await sha256(out.files.find(x=>x.name===f.name).content),f.sha256);
   const missing=structuredClone(options);missing.pairs[0].rooms[0].ceiling.rate=null;const partial=await run(missing);assert.equal(partial.result.selectedScopeTotal,null);near(partial.result.knownSubtotal,total(newDepth)-4*newDepth*50);
   assert.deepEqual(partial.horizontalDrawings.plans.map(p=>p.dimensions),out.horizontalDrawings.plans.map(p=>p.dimensions));
   await assert.rejects(run(oldOptions),/Stale replayed model/);await assert.rejects(run(options,null),/previous receipt/);await assert.rejects(run(options,map+' '),/SHA256 mismatch/);
   assert.deepEqual(await Promise.all(original.inputs.map(i=>sha256(i.sourceBytes))),originalHash);
   console.log(JSON.stringify({level,oldDepth:depths[level],newDepth,before:old.result.selectedScopeTotal,after:out.result.selectedScopeTotal,missing:partial.result.knownSubtotal,linkedRows:out.links.length}));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
}

// Reviewed exterior window width revision in independently sized source floors.
for(const [level,depths,widths,next] of [[0,[4,5],[.8,1.4],1.4],[1,[5,6],[.8,1.4],.8]]){
 test(`reviewed exterior window revision on floor ${level}`,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-window-finish-'));
  try{
   const generate=(dir,ws)=>{const r=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',dir,...depths.map(String),...ws.map(String)],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);const read=n=>fs.readFileSync(path.join(dir,n),'utf8');return {project:read('project.json'),admission:read('admission.json'),inputs:JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(dir,s)),reportText:read(r)}))};};
   const prefix=`F${level}-`,windowId=prefix+'WINDOW',host=prefix+'R0-W0',top=level?2.6:2.5;
   const before=generate(path.join(root,'before'),widths),changed=[...widths];changed[level]=next;
   const after=generate(path.join(root,'after'),changed),originalHashes=await Promise.all(before.inputs.map(i=>sha256(i.sourceBytes)));
   const first=await deliverReviewedFloors(before.project,before.admission,await sha256(before.admission),before.inputs);
   const optionsFor=async model=>{const digest=await hashJSON(model),rooms=[];for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(top,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:s.wallId===host?[{openingId:windowId,depthM:{start:.1,end:.1,head:.1,sill:.1},source}]:[]})))});
   }return {expectedProjectSHA256:digest,expectedRevision:model.revision,pairs:[{openingId:prefix+'SHARED-D',rooms}]};};
   const oldOptions=await optionsFor(first.model),old=await deliverReviewedFloorFinishes(before.project,before.admission,await sha256(before.admission),before.inputs,oldOptions);
   const p=first.files.find(f=>f.name==='model.json').content,map=first.files.find(f=>f.name==='source-map.json').content,decision=JSON.parse(after.admission);
   Object.assign(decision,{projectSHA256:await sha256(p),projectRevision:first.model.revision,revisionOfSourceMapSHA256:await sha256(map)});decision.floors=decision.floors.filter(f=>f.room.id.startsWith(prefix));
   const a=J(decision),ah=await sha256(a),inputs=after.inputs.slice(level*2,level*2+2),revised=await deliverReviewedFloors(p,a,ah,inputs,map),options=await optionsFor(revised.model),run=(o=options)=>deliverReviewedFloorFinishes(p,a,ah,inputs,o,map),out=await run();
   const detail=x=>x.result.results[0].measurements[0].rooms[0].wall.details.find(d=>d.wallId===host);
   for(const [x,w] of [[old,widths[level]],[out,next]]){const d=detail(x);near(d.openingDeductionM2,w*1.1);near(d.quantities.find(q=>q.role==='reveal').areaM2,.2*(1.1+w));assert.equal(d.openings[0].openingId,windowId);assert.equal(x.links.filter(l=>l.wallId===host&&l.openingId===windowId&&l.sourceObjectIds.includes(windowId)).length,3);}
   near(out.result.selectedScopeTotal-old.result.selectedScopeTotal,-5*(next-widths[level]));assert.deepEqual(out.result.lines.filter(l=>l.wallId!==host),old.result.lines.filter(l=>l.wallId!==host));
   assert.deepEqual(importBIMIFC(out.files.find(f=>f.name==='model.ifc').content).project,out.model);assert.deepEqual(await Promise.all(before.inputs.map(i=>sha256(i.sourceBytes))),originalHashes);
   const scheduleFiles=x=>x.files.filter(f=>['finish-schedule.json','finish-schedule.csv'].includes(f.name));
   const receive=files=>receiveReviewedFloorFinishSchedule(p,a,ah,inputs,options,files,map);
   for(const [label,x] of [['before',old],['after',out]]){
    const files=scheduleFiles(x);assert.equal(files.length,2);
    const dir=path.join(root,label+'-schedule');fs.mkdirSync(dir);
    for(const f of files)fs.writeFileSync(path.join(dir,f.name),f.content);
    const saved=files.map(f=>({name:f.name,content:fs.readFileSync(path.join(dir,f.name),'utf8')}));
    const schedule=JSON.parse(saved.find(f=>f.name.endsWith('.json')).content);
    const parse=spawnSync('python',['-c',"import csv,json,sys; print(json.dumps(list(csv.DictReader(open(sys.argv[1],encoding='utf-8-sig',newline='')))))",path.join(dir,'finish-schedule.csv')],{encoding:'utf8'});assert.equal(parse.status,0,parse.stderr);
    const rows=JSON.parse(parse.stdout);assert.equal(rows.length,x.result.lines.length);assert.equal(schedule.rows.length,rows.length);
    assert.equal(schedule.sourceBindingsSHA256,await hashJSON(JSON.parse(x.files.find(f=>f.name==='source-map.json').content).mapping));
    for(const [i,row] of rows.entries()){
     const l=x.result.lines[i],link=x.links[i];assert.equal(row.projectSHA256,x.result.projectSHA256);assert.equal(row.optionsSHA256,x.result.optionsSHA256);
     assert.equal(row.spaceId,l.spaceId);assert.equal(row.wallId,l.wallId??'');assert.equal(row.unit,'m2');near(Number(row.areaM2),l.areaM2);near(Number(row.amount),l.amount);
     assert.deepEqual(JSON.parse(row.sourceObjectIds),link.sourceObjectIds);assert.equal(row.finishSource,['floor','ceiling'].includes(l.role)?source:'');
    }
    near(rows.reduce((n,r)=>n+Number(r.amount),0),x.result.knownSubtotal);
    for(const f of saved)assert.equal(await sha256(f.content),x.receipt.files.find(v=>v.name===f.name).sha256);
    if(label==='after')assert.deepEqual((await receive(saved)).schedule,schedule);
   }
   assert.deepEqual(out.schedule.rows.filter(l=>l.wallId!==host),old.schedule.rows.filter(l=>l.wallId!==host));
   const currentFiles=scheduleFiles(out);await assert.rejects(receive(scheduleFiles(old)),/Schedule replay mismatch/);
   for(const name of ['finish-schedule.json','finish-schedule.csv']){
    const tampered=structuredClone(currentFiles),file=tampered.find(f=>f.name===name);file.content+=' ';await assert.rejects(receive(tampered),/Schedule replay mismatch/);
   }
   const missing=structuredClone(options);missing.pairs[0].rooms[0].selections.find(s=>s.wallId===host).rates.reveal=null;
   const partial=await run(missing);assert.equal(partial.result.selectedScopeTotal,null);assert.equal(partial.schedule.selectedScopeTotal,null);
   const gap=partial.schedule.rows.find(r=>r.wallId===host&&r.role==='reveal');assert.equal(gap.amount,null);assert.equal(gap.priceStatus,'unpriced');
   assert.ok(partial.files.find(f=>f.name==='finish-schedule.csv').content.includes('"unpriced"'));
   console.log(JSON.stringify({scheduleRows:out.schedule.rows.length,filesReopened:4,replayRefusals:3,missingAmount:gap.amount,subtotal:out.schedule.knownSubtotal}));
   const absent=structuredClone(options);absent.pairs[0].rooms[0].selections.find(s=>s.wallId===host).revealDetails=[];await assert.rejects(run(absent));
   const wrong=structuredClone(options);wrong.pairs[0].rooms[0].selections.find(s=>s.wallId===host).revealDetails[0].openingId=prefix+'SHARED-D';await assert.rejects(run(wrong),/Reveal lacks matching/);await assert.rejects(run(oldOptions),/Stale replayed model/);
   console.log(JSON.stringify({level,window:windowId,before:widths[level],after:next,oldTotal:old.result.selectedScopeTotal,newTotal:out.result.selectedScopeTotal,oldDeduction:detail(old).openingDeductionM2,newDeduction:detail(out).openingDeductionM2}));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
}

// Native source with two room pairs in one reviewed frame, disjoint or opposite faces of the same physical wall.
for(const [level,depth,top,cross] of [[0,4,2.7,false],[1,5,2.8,false],[0,4,2.7,true],[1,5,2.8,true]]){
 test(`same-level native CAD finish pairs on floor ${level}${cross?' with solid cross-pair hosts':''}`,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-native-pairs-'));
  try{
   const generated=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',root,String(depth),String(depth),`--${cross?'cross-pair':'same-level'}=${level}`],{encoding:'utf8'});assert.equal(generated.status,0,generated.stderr);
   const read=n=>fs.readFileSync(path.join(root,n),'utf8'),p=read('project.json'),a=read('admission.json'),ah=await sha256(a),inputs=JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(root,s)),reportText:read(r)}));
   const originalHashes=await Promise.all(inputs.map(i=>sha256(i.sourceBytes)));assert.equal(new Set(originalHashes).size,2);assert.equal(originalHashes.filter(h=>h===originalHashes[level===0?0:2]).length,4);
   const native=await deliverReviewedFloors(p,a,ah,inputs),model=native.model,sha=await hashJSON(model),pairs=[];
   for(const prefix of [`F${level}-`,`F${level}-B-`]){const rooms=[];for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:sha,expectedRevision:model.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});
   }pairs.push({openingId:prefix+'SHARED-D',rooms});}
   const options={expectedProjectSHA256:sha,expectedRevision:model.revision,pairs},run=(o=options,bytes=inputs)=>deliverReviewedFloorFinishes(p,a,ah,bytes,o);
   await assert.rejects(measureAuthoredMultilevelFinish(model,options),/one selected room pair per level/);
   const first=await run();assert.equal(first.receipt.admittedObjects,cross?28:30);assert.equal(first.model.bim.authoring.rooms.length,6);assert.equal(first.model.bim.authoring.walls.length,cross?19:21);assert.equal(first.model.bim.authoring.openings.length,3);assert.equal(first.result.selectedLevels.length,1);assert.equal(first.result.results.length,2);assert.equal(first.links.length,56);
   const perimeter=4*(4+depth),sk=(perimeter-2*1.2)*.1,expected=t=>8*depth*(40+50)+(perimeter*t-2*2.1*1.2-sk)*10+sk*20+.2*(4.2+1.2)*30;
   near(first.result.selectedScopeTotal,2*expected(2.5));assert.equal(first.result.wholeProjectBudget,null);
   if(cross)for(const i of [0,1]){
    const id=`F${level}-CROSS-${i}`,mapping=native.manifest.mapping.find(m=>m.objectId===id);
    assert.equal(mapping.reviewBindings.length,2);assert.deepEqual(new Set(mapping.reviewBindings.map(b=>b.roomId)),new Set([`F${level}-R${i}`,`F${level}-B-R${i}`]));
    const rows=first.result.lines.filter(l=>l.wallId===id&&l.role==='wall');assert.equal(rows.length,2);assert.deepEqual(new Set(rows.map(l=>l.side)),new Set(['left','right']));near(rows.reduce((v,l)=>v+l.areaM2,0),8*(2.5-.1));
    const links=first.links.filter(l=>l.wallId===id);assert.equal(links.length,6);assert.ok(links.every(l=>l.openingId===null&&l.sourceObjectIds.includes(id)));
   }
   const changed=structuredClone(options);changed.pairs[1].rooms.forEach(o=>o.ceiling.offsetM=top);const next=await run(changed);near(next.result.selectedScopeTotal,expected(2.5)+expected(top));assert.deepEqual(next.result.results[0],first.result.results[0]);assert.deepEqual(next.model,first.model);
   for(const pair of pairs){assert.equal(next.links.filter(l=>l.openingId===pair.openingId).length,6);assert.ok(next.links.filter(l=>l.openingId===pair.openingId).every(l=>pair.rooms.some(r=>r.spaceId===l.spaceId)));}
   for(const f of next.receipt.files)assert.equal(await sha256(next.files.find(x=>x.name===f.name).content),f.sha256);
   assert.deepEqual(importBIMIFC(next.files.find(f=>f.name==='model.ifc').content).project,next.model);
   const missing=structuredClone(changed);missing.pairs[1].rooms[0].ceiling.rate=null;const partial=await run(missing);assert.equal(partial.result.selectedScopeTotal,null);near(partial.result.knownSubtotal,next.result.selectedScopeTotal-4*depth*50);assert.deepEqual(partial.result.results[0],first.result.results[0]);
   const stale=structuredClone(changed);stale.expectedRevision++;await assert.rejects(run(stale),/Stale replayed model/);
   const foreign=structuredClone(changed);foreign.pairs[1].rooms[0].selections[0].wallId=foreign.pairs[0].openingId.replace(/-D$/,'');await assert.rejects(run(foreign),/Wall not explicitly reviewed/);
   const tampered=inputs.map(i=>({...i}));tampered[2].sourceBytes=Buffer.concat([inputs[2].sourceBytes,Buffer.from(' ')]);await assert.rejects(run(changed,tampered),/SHA256 mismatch/);
   assert.deepEqual(await Promise.all(inputs.map(i=>sha256(i.sourceBytes))),originalHashes);
   console.log(JSON.stringify({level,depth,top,cross,before:first.result.selectedScopeTotal,after:next.result.selectedScopeTotal,knownMissing:partial.result.knownSubtotal,rows:next.links.length}));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
}

// Two independently reviewed exterior windows on one host.
for(const [level,depths,widths,next] of [[0,[4,5],[.8,1.4],1.4],[1,[5,6],[.8,1.4],.8]]){
 test(`two reviewed exterior windows on one host, revision on floor ${level}`,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-window-finish-'));
  try{
   const generate=(dir,ws)=>{const r=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',dir,...depths.map(String),...ws.map(String),'--two-windows'],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);const read=n=>fs.readFileSync(path.join(dir,n),'utf8');return {project:read('project.json'),admission:read('admission.json'),inputs:JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(dir,s)),reportText:read(r)}))};};
   const prefix=`F${level}-`,windowId=prefix+'WINDOW',host=prefix+'R0-W0',top=level?2.6:2.5;
   const before=generate(path.join(root,'before'),widths),changed=[...widths];changed[level]=next;
   const after=generate(path.join(root,'after'),changed),originalHashes=await Promise.all(before.inputs.map(i=>sha256(i.sourceBytes)));
   const first=await deliverReviewedFloors(before.project,before.admission,await sha256(before.admission),before.inputs);
   const optionsFor=async model=>{const digest=await hashJSON(model),rooms=[];for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:prefix+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(top,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===prefix+'SHARED'?[{openingId:prefix+'SHARED-D',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:s.wallId===host?[windowId,prefix+'WINDOW-B'].map(openingId=>({openingId,depthM:{start:.1,end:.1,head:.1,sill:.1},source})):[]})))});
   }return {expectedProjectSHA256:digest,expectedRevision:model.revision,pairs:[{openingId:prefix+'SHARED-D',rooms}]};};
   const oldOptions=await optionsFor(first.model),old=await deliverReviewedFloorFinishes(before.project,before.admission,await sha256(before.admission),before.inputs,oldOptions);
   const p=first.files.find(f=>f.name==='model.json').content,map=first.files.find(f=>f.name==='source-map.json').content,decision=JSON.parse(after.admission);
   Object.assign(decision,{projectSHA256:await sha256(p),projectRevision:first.model.revision,revisionOfSourceMapSHA256:await sha256(map)});decision.floors=decision.floors.filter(f=>f.room.id.startsWith(prefix));
   const a=J(decision),ah=await sha256(a),inputs=after.inputs.slice(level*2,level*2+2),revised=await deliverReviewedFloors(p,a,ah,inputs,map),options=await optionsFor(revised.model),run=(o=options)=>deliverReviewedFloorFinishes(p,a,ah,inputs,o,map),out=await run();
   const detail=x=>x.result.results[0].measurements[0].rooms[0].wall.details.find(d=>d.wallId===host);
   for(const [x,w] of [[old,widths[level]],[out,next]]){
    const d=detail(x),second=prefix+'WINDOW-B',ids=[windowId,second].sort();
    near(d.openingDeductionM2,(w+.8)*1.1);near(d.quantities.find(q=>q.role==='reveal').areaM2,.2*(2*1.1+w+.8));
    assert.deepEqual(d.openings.map(o=>o.openingId).sort(),ids);
    for(const [id,width] of [[windowId,w],[second,.8]]){
     near(d.openings.find(o=>o.openingId===id).areaM2,width*1.1);
     near(d.patches.filter(q=>q.role==='reveal'&&q.openingId===id).reduce((a,q)=>a+q.areaM2,0),.2*(1.1+width));
    }
    const links=x.links.filter(l=>l.wallId===host);assert.equal(links.length,3);
    for(const link of links){assert.equal(link.openingId,null);assert.deepEqual([...link.openingIds].sort(),ids);assert.ok(ids.every(id=>link.sourceObjectIds.includes(id)));}
    for(const file of x.receipt.files)assert.equal(await sha256(x.files.find(v=>v.name===file.name).content),file.sha256);
    const schedule=JSON.parse(x.files.find(f=>f.name==='finish-schedule.json').content);
    const scheduleRows=schedule.rows.filter(r=>r.wallId===host);assert.equal(scheduleRows.length,3);
    for(const row of scheduleRows){assert.deepEqual([...row.openingIds].sort(),ids);assert.ok(ids.every(id=>row.sourceObjectIds.includes(id)));}
    near(schedule.rows.reduce((sum,r)=>sum+(r.amount??0),0),x.result.knownSubtotal);
    near(scheduleRows.find(r=>r.role==='reveal').areaM2,.2*(2*1.1+w+.8));
    assert.equal(schedule.wholeProjectBudget,null);assert.equal(schedule.engineeringApproved,false);
   }
   // Measured horizontal finish geometry must become actual editable native DXF.
   for(const x of [old,out]){
    const index=JSON.parse(x.files.find(f=>f.name==='finish-horizontal-drawings.json').content);
    assert.equal(index.projectRevision,x.model.revision);assert.equal(index.plans.length,2);
    for(const plan of index.plans){
     assert.equal(plan.rooms.length,2);assert.equal(plan.role==='floor'||plan.role==='ceiling',true);
     for(const room of plan.rooms){near(room.netAreaM2,4*depths[level]);near(room.netAreaM2,x.schedule.rows[room.scheduleRowIndex].areaM2);}
     const file=x.files.find(f=>f.name===plan.name),target=path.join(root,x.model.revision+'-'+file.name);
     fs.writeFileSync(target,file.content);
     const read=spawnSync('python',['-c','import ezdxf,sys; d=ezdxf.readfile(sys.argv[1]); assert d.units==4 and not d.audit().errors; assert len(d.modelspace().query("LINE"))==int(sys.argv[2]); d.saveas(sys.argv[1]+".reopened.dxf"); assert not ezdxf.readfile(sys.argv[1]+".reopened.dxf").audit().errors',target,String(plan.groups.reduce((n,g)=>n+g.verticesM.length,0)+3*plan.dimensions.length)],{encoding:'utf8'});assert.equal(read.status,0,read.stdout+'\\n'+read.stderr);
    }
   }
   assert.deepEqual(out.horizontalDrawings.plans.map(p=>p.groups),old.horizontalDrawings.plans.map(p=>p.groups));
   assert.deepEqual(out.horizontalDrawings.plans.map(p=>p.dimensions),old.horizontalDrawings.plans.map(p=>p.dimensions));
   const horizontalNames=x=>['finish-horizontal-drawings.json','finish-schedule.json','finish-schedule.csv',...JSON.parse(x.files.find(f=>f.name==='finish-horizontal-drawings.json').content).plans.map(q=>q.name)].sort();
   const horizontalFiles=x=>x.files.filter(f=>horizontalNames(x).includes(f.name));
   const readHorizontal=files=>receiveReviewedFloorFinishHorizontalFiles(p,a,ah,inputs,options,files,map);
   const validHorizontal=horizontalFiles(out),horizontalReceipt=await readHorizontal([...validHorizontal].reverse());
   assert.deepEqual(horizontalReceipt.verifiedFiles,horizontalNames(out));assert.equal(horizontalReceipt.projectSHA256,out.schedule.projectSHA256);
   assert.equal(horizontalReceipt.projectRevision,out.model.revision);assert.equal(horizontalReceipt.engineeringApproved,false);
   await assert.rejects(readHorizontal(horizontalFiles(old)),/Horizontal drawing file replay mismatch/);
   const editedHorizontal=structuredClone(validHorizontal);editedHorizontal.find(f=>f.name.endsWith('.dxf')).content+=' ';await assert.rejects(readHorizontal(editedHorizontal),/Horizontal drawing file replay mismatch/);

   // Measured interior wall elevations use the actual replayed room faces.
   for(const x of [old,out]){
    const index=JSON.parse(x.files.find(f=>f.name==='finish-wall-elevations.json').content);
    assert.equal(index.projectRevision,x.model.revision);
    for(const face of index.faces){
     near(face.patches.reduce((n,q)=>n+q.areaM2,0),face.netFaceM2);
     for(const row of face.rows){near(row.areaM2,x.schedule.rows[row.index].areaM2);assert.equal(row.drawn,row.role!=='reveal');}
     const target=path.join(root,x.model.revision+'-'+face.name);fs.writeFileSync(target,x.files.find(f=>f.name===face.name).content);
     const read=spawnSync('python',['-c','import ezdxf,sys; d=ezdxf.readfile(sys.argv[1]); assert d.units==4 and not d.audit().errors; assert len(d.modelspace().query("LINE"))==int(sys.argv[2]); d.saveas(sys.argv[1]+".reopened.dxf"); assert not ezdxf.readfile(sys.argv[1]+".reopened.dxf").audit().errors',target,String(face.patches.reduce((n,q)=>n+q.localVerticesM.length,0)+3*face.dimensions.length)],{encoding:'utf8'});assert.equal(read.status,0,read.stdout+'\\n'+read.stderr);
    }
   }
   const faceOf=x=>x.wallElevations.faces.find(f=>f.wallId===host);
   near(faceOf(out).netFaceM2-faceOf(old).netFaceM2,-(next-widths[level])*1.1);
   for(const [x,width] of [[old,widths[level]],[out,next]]){
    const face=faceOf(x),dims=face.dimensions;assert.equal(dims.length,4);
    for(const [id,w] of [[windowId,width],[prefix+'WINDOW-B',.8]]){
     const selected=dims.filter(d=>d.openingId===id);assert.equal(selected.length,2);
     for(const [axis,expected] of [['width',w],['height',1.1]]){
      const d=selected.find(q=>q.axis===axis);near(d.lengthM,expected);near(Math.hypot(...d.localEndpointsM[0].map((v,i)=>v-d.localEndpointsM[1][i])),expected);
      assert.ok(x.schedule.rows[d.scheduleRowIndex].sourceObjectIds.includes(id));
      const target=path.join(root,x.model.revision+'-'+face.name);
      const read=spawnSync('python',['-c','import ezdxf,sys,math; e=list(ezdxf.readfile(sys.argv[1]).modelspace()); i=int(sys.argv[2])-1; a,b,c,t=e[i:i+4]; assert all(q.dxftype()=="LINE" and q.dxf.layer=="TA_SYSTEM" for q in (a,b,c)); assert t.dxftype()=="TEXT" and t.dxf.text==sys.argv[4]; assert math.isclose((c.dxf.end-c.dxf.start).magnitude,float(sys.argv[3])*1000,abs_tol=1e-6)',target,String(d.firstEntityOrdinal),String(expected),d.label],{encoding:'utf8'});assert.equal(read.status,0,read.stderr);
     }
    }
   }
   const unchangedDims=x=>faceOf(x).dimensions.filter(q=>q.openingId===prefix+'WINDOW-B').map(({firstEntityOrdinal,...q})=>q);assert.deepEqual(unchangedDims(out),unchangedDims(old));

   assert.deepEqual(out.wallElevations.faces.filter(f=>f.wallId!==host).map(f=>f.patches),old.wallElevations.faces.filter(f=>f.wallId!==host).map(f=>f.patches));
   // Actual allocated reveal strips, independent area and opening membership.
   for(const [x,w] of [[old,widths[level]],[out,next]]){
    const index=x.revealDevelopments,selected=index.patches.filter(q=>q.wallId===host);
    assert.equal(index.projectRevision,x.model.revision);assert.equal(selected.length,8);
    for(const [id,width] of [[windowId,w],[prefix+'WINDOW-B',.8]]){
     const strips=selected.filter(q=>q.openingId===id);assert.equal(strips.length,4);
     near(strips.reduce((n,q)=>n+q.areaM2,0),.2*(1.1+width));
     for(const q of strips){
      assert.ok(x.schedule.rows[q.scheduleRowIndex].sourceObjectIds.includes(id));
      for(const [i,v] of q.localVerticesM.entries())q.worldVerticesM[i].forEach((value,j)=>near(value,q.originWorldM[j]+v[0]*q.axisAWorld[j]+v[1]*q.axisBWorld[j]));
      const target=path.join(root,x.model.revision+'-'+q.name);fs.writeFileSync(target,x.files.find(f=>f.name===q.name).content);
      const read=spawnSync('python',['-c','import ezdxf,sys; d=ezdxf.readfile(sys.argv[1]); assert d.units==4 and not d.audit().errors; assert len(d.modelspace().query("LINE"))==int(sys.argv[2]); d.saveas(sys.argv[1]+".reopened.dxf"); assert not ezdxf.readfile(sys.argv[1]+".reopened.dxf").audit().errors',target,String(q.localVerticesM.length)],{encoding:'utf8'});assert.equal(read.status,0,read.stdout+'\n'+read.stderr);
     }
    }
   }
   // Opt-in explicit material assembly: bind to the reviewed source and actual substrate drawings.
   const materialInput=x=>{
    const row=x.schedule.rows.find(r=>r.wallId===host&&r.role==='wall');
    return {schema:'reviewed-finish-material-input/v1',...Object.fromEntries(['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256'].map(k=>[k,x.schedule[k]])),
     entries:[{scheduleRowIndex:row.index,status:'confirmed',source:'synthetic reviewed specification',layers:[{materialId:'MAT-A',description:'synthetic base layer',source,thicknessMm:12},{materialId:'MAT-B',description:'synthetic coating',source,thicknessMm:null}]}]};
   };
   const oldSpec=materialInput(old),spec=materialInput(out),runMaterial=s=>deliverReviewedFloorFinishMaterials(p,a,ah,inputs,options,s,map);
   const oldMat=await deliverReviewedFloorFinishMaterials(before.project,before.admission,await sha256(before.admission),before.inputs,oldOptions,oldSpec),newMat=await runMaterial(spec);
   for(const [m,x,s] of [[oldMat,old,oldSpec],[newMat,out,spec]]){
    const index=m.materialSchedule,row=index.rows.find(r=>r.scheduleRowIndex===s.entries[0].scheduleRowIndex);
    assert.equal(index.rows.length,x.schedule.rows.length);assert.equal(row.specificationStatus,'confirmed');
    near(row.substrateAreaM2,x.schedule.rows[row.scheduleRowIndex].areaM2);
    assert.deepEqual(row.layers,s.entries[0].layers);
    assert.deepEqual(row.drawingFiles,x.wallElevations.faces.filter(f=>f.rows.some(q=>q.index===row.scheduleRowIndex&&q.drawn)).map(f=>f.name));
    assert.equal(index.missingSpecificationRows.length,index.rows.length-1);assert.deepEqual(index.missingThicknessRows,[row.scheduleRowIndex]);
    assert.equal(m.receipt.materialSpecificationSHA256,await hashJSON(s));assert.equal(m.receipt.engineeringApproved,false);
    for(const f of m.receipt.files)assert.equal(await sha256(m.files.find(q=>q.name===f.name).content),f.sha256);
    assert.equal(m.files.length,x.files.length+3);assert.deepEqual(m.result,x.result);
    assert.equal(m.revealMaterialSections.sections.length,0);assert.ok(m.revealMaterialSections.blocked.every(q=>q.reason==='material-not-confirmed'));
   }
   assert.deepEqual(newMat.materialSchedule.rows.find(r=>r.specificationStatus==='confirmed').layers,oldMat.materialSchedule.rows.find(r=>r.specificationStatus==='confirmed').layers);
   await assert.rejects(runMaterial(oldSpec),/Material specification revision mismatch/);
   const duplicate=structuredClone(spec);duplicate.entries.push(duplicate.entries[0]);await assert.rejects(runMaterial(duplicate),/Unknown or duplicate material row/);
   const unknown=structuredClone(spec);unknown.entries[0].layers[0].thicknessMm=-1;await assert.rejects(runMaterial(unknown),/Invalid material layer/);
   const revealSpec=structuredClone(spec),revealRow=out.schedule.rows.find(r=>r.wallId===host&&r.role==='reveal'&&r.areaM2>0);
   revealSpec.entries.push({scheduleRowIndex:revealRow.index,status:'confirmed',source:'synthetic reviewed section',layers:[{materialId:'MAT-1',description:'synthetic layer one',source,thicknessMm:12},{materialId:'MAT-2',description:'synthetic layer two',source,thicknessMm:3.5}]});
   const sectionDelivery=await runMaterial(revealSpec),sections=sectionDelivery.revealMaterialSections.sections;
   assert.equal(sections.length,out.revealDevelopments.patches.filter(q=>q.scheduleRowIndex===revealRow.index).length);assert.ok(sections.length>0);
   for(const q of sections){
    near(q.depthMm,100);near(q.totalThicknessMm,15.5);assert.deepEqual(q.layers.map(l=>[l.fromMm,l.toMm]),[[0,12],[12,15.5]]);
    const file=sectionDelivery.files.find(f=>f.name===q.name),target=path.join(root,q.name);fs.writeFileSync(target,file.content);
    // Preserve the eight substrate lines and independently check all added dimension entities.
    const read=spawnSync('python',['-c',`import ezdxf,sys,json,math
D=ezdxf.readfile(sys.argv[1]); assert D.units==4 and not D.audit().errors
E=list(D.modelspace()); dims=json.loads(sys.argv[2]); expected=json.loads(sys.argv[3]); depth=expected[0]; total=expected[-1]; n=len(expected)-2
lines=list(D.modelspace().query('LINE')); geometry=[l for l in lines if l.dxf.layer=='TA_GEOMETRY']; system=[l for l in lines if l.dxf.layer=='TA_SYSTEM']; assert len(geometry)==4*n and len(system)==3*len(expected) and len(lines)==len(geometry)+len(system)
pts=[p for l in geometry for p in (l.dxf.start,l.dxf.end)]; assert abs(min(p.x for p in pts))<1e-6 and abs(min(p.y for p in pts))<1e-6 and abs(max(p.x for p in pts)-depth)<1e-6 and abs(max(p.y for p in pts)-total)<1e-6
assert len(dims)==len(expected) and len(D.modelspace().query('TEXT[layer=="TA_SYSTEM"]'))==len(expected)
for i,(d,v) in enumerate(zip(dims,expected)):
 a,b,c,t=E[4*n+4*i:4*n+4*i+4]; assert d['firstEntityOrdinal']==4*n+4*i+1 and d['entityCount']==4
 assert [x.dxftype() for x in (a,b,c,t)]==['LINE','LINE','LINE','TEXT'] and all(x.dxf.layer=='TA_SYSTEM' for x in (a,b,c,t))
 assert abs(d['lengthMm']-v)<1e-6 and abs((c.dxf.end-c.dxf.start).magnitude-v)<1e-6
 assert math.dist(a.dxf.end,c.dxf.start)<1e-6 and math.dist(b.dxf.end,c.dxf.end)<1e-6
 assert abs((b.dxf.start-a.dxf.start).magnitude-v)<1e-6 and t.dxf.text==d['label'] and abs(float(t.dxf.text.split()[1])-v)<1e-6
 t.dxf.text+=' CHECK'
D.saveas(sys.argv[1]+'.reopened.dxf'); R=ezdxf.readfile(sys.argv[1]+'.reopened.dxf'); assert not R.audit().errors and R.units==4 and len(R.modelspace())==len(E)
assert sum(t.dxf.text.endswith(' CHECK') for t in R.modelspace().query('TEXT'))==len(expected)`,target,JSON.stringify(q.dimensions),JSON.stringify([100,12,3.5,15.5])],{encoding:'utf8'});assert.equal(read.status,0,read.stdout+'\n'+read.stderr);
   }
   const incomplete=structuredClone(revealSpec);incomplete.entries[1].layers[1].thicknessMm=null;
   const incompleteResult=(await runMaterial(incomplete)).revealMaterialSections;assert.equal(incompleteResult.sections.length,0);assert.ok(incompleteResult.blocked.some(q=>q.scheduleRowIndex===revealRow.index&&q.reason==='missing-layer-thickness'));
   const untouched=x=>x.revealDevelopments.patches.filter(q=>q.openingId===prefix+'WINDOW-B').map(q=>({area:q.areaM2,world:q.worldVerticesM,local:q.localVerticesM}));
   assert.deepEqual(untouched(old),untouched(out));
   // Independent lookup in the actual BIM drawing index emitted by native CAD replay.
   for(const x of [old,out]){
    const file=x.files.find(f=>f.name==='BIM-drawings-index.json'),idx=JSON.parse(file.content),links=JSON.parse(x.files.find(f=>f.name==='finish-drawing-links.json').content);
    assert.equal(links.drawingsIndexSHA256,await sha256(file.content));assert.equal(links.projectRevision,x.model.revision);assert.equal(links.rows.length,x.schedule.rows.length);
    for(const [i,r] of links.rows.entries()){
     assert.deepEqual(r.objects.map(o=>o.objectId),x.schedule.rows[i].sourceObjectIds);
     for(const o of r.objects){const expected=idx.sheets.filter(s=>s.objectIds.includes(o.objectId)&&(!['plan','room-plan'].includes(s.view.kind)||s.view.levelId===r.levelId));assert.deepEqual(o.views.map(v=>v.sheetId),expected.map(s=>s.id));assert.equal(o.missingDirectView,expected.length===0);}
    }
   }
   const issued=x=>x.files.filter(f=>['finish-schedule.json','finish-schedule.csv','finish-drawing-links.json'].includes(f.name));
   const receive=files=>receiveReviewedFloorFinishDrawingLinks(p,a,ah,inputs,options,files,map);
   assert.deepEqual((await receive(issued(out))).drawingLinks,out.drawingLinks);
   await assert.rejects(receive(issued(old)),/Drawing link replay mismatch/);
   const bad=structuredClone(issued(out));bad.find(f=>f.name==='finish-drawing-links.json').content+=' ';await assert.rejects(receive(bad),/Drawing link replay mismatch/);
   // Independently derive the exact required native sheet filenames from the
   // actual index and selected source objects, not the receiver's name helper.
   const actualIndex=JSON.parse(out.files.find(f=>f.name==='BIM-drawings-index.json').content);
   const required=new Set(['BIM-drawings-index.json','finish-schedule.json','finish-schedule.csv','finish-drawing-links.json']);
   for(const row of out.schedule.rows)for(const id of row.sourceObjectIds)for(const sheet of actualIndex.sheets){
    if(sheet.objectIds.includes(id)&&(!['plan','room-plan'].includes(sheet.view.kind)||sheet.view.levelId===row.levelId)){required.add(sheet.svg);required.add(sheet.dxf);}
   }
   const drawingFiles=out.files.filter(f=>required.has(f.name)),readDrawings=files=>receiveReviewedFloorFinishDrawingFiles(p,a,ah,inputs,options,files,map);
   assert.equal(drawingFiles.length,required.size);assert.ok(drawingFiles.some(f=>f.name.endsWith('.dxf')));
   assert.deepEqual((await readDrawings(drawingFiles)).verifiedFiles,[...required].sort());
   const altered=structuredClone(drawingFiles);altered.find(f=>f.name.endsWith('.dxf')).content+=' ';await assert.rejects(readDrawings(altered),/Drawing file replay mismatch/);

   near(out.result.selectedScopeTotal-old.result.selectedScopeTotal,-5*(next-widths[level]));assert.deepEqual(out.result.lines.filter(l=>l.wallId!==host),old.result.lines.filter(l=>l.wallId!==host));
   assert.deepEqual(importBIMIFC(out.files.find(f=>f.name==='model.ifc').content).project,out.model);assert.deepEqual(await Promise.all(before.inputs.map(i=>sha256(i.sourceBytes))),originalHashes);
   const missing=structuredClone(options);missing.pairs[0].rooms[0].selections.find(s=>s.wallId===host).rates.reveal=null;assert.equal((await run(missing)).result.selectedScopeTotal,null);
   const absent=structuredClone(options);absent.pairs[0].rooms[0].selections.find(s=>s.wallId===host).revealDetails.pop();await assert.rejects(run(absent));
   const wrong=structuredClone(options);wrong.pairs[0].rooms[0].selections.find(s=>s.wallId===host).revealDetails[0].openingId=prefix+'SHARED-D';await assert.rejects(run(wrong),/Reveal lacks matching/);await assert.rejects(run(oldOptions),/Stale replayed model/);
   console.log(JSON.stringify({level,window:windowId,before:widths[level],after:next,oldTotal:old.result.selectedScopeTotal,newTotal:out.result.selectedScopeTotal,oldDeduction:detail(old).openingDeductionM2,newDeduction:detail(out).openingDeductionM2}));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
}

// Native cross-pair door and window, with isolated source width revision.
for(const [level,depth,width,nextWidth] of [[0,4,.8,1.4],[1,5,1.4,.8]]){
 test(`native mixed cross-pair openings and revision on floor ${level}`,async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'reviewed-cross-openings-'));
  try{
   const generate=(dir,w)=>{const r=spawnSync('python',['scripts/project-acceptance/make_reviewed_floor_finish_fixture.py',dir,String(depth),String(depth),`--cross-pair=${level}`,`--cross-opening-width=${w}`],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);const read=n=>fs.readFileSync(path.join(dir,n),'utf8');return {project:read('project.json'),admission:read('admission.json'),inputs:JSON.parse(read('inputs.json')).map(([s,r])=>({sourceBytes:fs.readFileSync(path.join(dir,s)),reportText:read(r)}))};};
   const before=generate(path.join(root,'before'),width),after=generate(path.join(root,'after'),nextWidth),originalHashes=await Promise.all(before.inputs.map(i=>sha256(i.sourceBytes)));
   const prefix=`F${level}-`,host=prefix+'CROSS-0',ids=[host+'-DOOR',host+'-WINDOW'];
   const optionsFor=async model=>{const sha=await hashJSON(model),pairs=[];for(const p of [prefix,prefix+'B-']){const rooms=[];for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:sha,expectedRevision:model.revision,spaceId:p+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:model.bim.authoring.openings.filter(x=>x.wallId===s.wallId).map(x=>({openingId:x.id,depthM:{start:.1,end:.1,head:.1,sill:x.kind==='window'?.1:0},source}))})))});
   }pairs.push({openingId:p+'SHARED-D',rooms});}return {expectedProjectSHA256:sha,expectedRevision:model.revision,pairs};};
   const first=await deliverReviewedFloors(before.project,before.admission,await sha256(before.admission),before.inputs),oldOptions=await optionsFor(first.model);
   const old=await deliverReviewedFloorFinishes(before.project,before.admission,await sha256(before.admission),before.inputs,oldOptions);
   const p=first.files.find(f=>f.name==='model.json').content,map=first.files.find(f=>f.name==='source-map.json').content,decision=JSON.parse(after.admission);
   Object.assign(decision,{projectSHA256:await sha256(p),projectRevision:first.model.revision,revisionOfSourceMapSHA256:await sha256(map)});
   const idx=decision.floors.map((f,i)=>f.levelId===first.model.levels[level].id?i:-1).filter(i=>i>=0);decision.floors=idx.map(i=>decision.floors[i]);
   const a=J(decision),ah=await sha256(a),inputs=idx.map(i=>after.inputs[i]),revised=await deliverReviewedFloors(p,a,ah,inputs,map),options=await optionsFor(revised.model),run=(o=options)=>deliverReviewedFloorFinishes(p,a,ah,inputs,o,map),out=await run();
   for(const [x,w,m] of [[old,width,first.manifest],[out,nextWidth,revised.manifest]]){
    for(const id of ids){const b=m.mapping.find(v=>v.objectId===id);assert.equal(b.hostId,host);assert.deepEqual(new Set(b.reviewBindings.map(v=>v.roomId)),new Set([prefix+'R0',prefix+'B-R0']));}
    const coverage=x.result.crossPairOpeningCoverage;assert.deepEqual(coverage.map(v=>v.openingId).sort(),ids);assert.ok(coverage.every(v=>v.coverageComplete&&v.stats.every(s=>s.unassignedM2<1e-7&&s.overlapM2<1e-7)));
    const lines=x.result.lines.filter(l=>l.wallId===host),sum=role=>lines.filter(l=>l.role===role).reduce((n,l)=>n+l.areaM2,0);
    near(sum('reveal'),.2*(4.2+1.2)+.4*(1.1+w));near(sum('wall'),2*(4*2.5-1.2*2.1-w*1.1-(4-1.2)*.1));
    const links=x.links.filter(l=>l.wallId===host);assert.equal(links.length,6);assert.ok(links.every(l=>l.openingId===null&&ids.every(id=>l.openingIds.includes(id)&&l.sourceObjectIds.includes(id))));
    for(const f of x.receipt.files)assert.equal(await sha256(x.files.find(v=>v.name===f.name).content),f.sha256);
    assert.deepEqual(importBIMIFC(x.files.find(f=>f.name==='model.ifc').content).project,x.model);
   }
   near(out.result.selectedScopeTotal-old.result.selectedScopeTotal,-10*(nextWidth-width));assert.deepEqual(out.result.lines.filter(l=>l.wallId!==host),old.result.lines.filter(l=>l.wallId!==host));
   // Exercise the existing coordination receiver on the same native source revision.
   const ductId=prefix+'SYNTHETIC-DUCT',systemId='SYNTHETIC-AIR',target=prefix+'B-R0';
   const buildDuct=async (delivery,opts,height)=>{
    let project=structuredClone(delivery.model);project.revision++;
    const pair=delivery.result.results[1],m=pair.measurements.find(x=>x.rooms[0].horizontal.spaceId===target),receipt=m.measurementReceipt,{u,v}=receipt.frame,o=receipt.roomLocalOriginWorldM,l=project.levels.find(x=>x.id===pair.levelId),b=project.buildings.find(x=>x.id===l.buildingId);
    const point=(x,y)=>[o[0]-b.x+x*u[0]+y*v[0],o[1]-b.y+x*u[1]+y*v[1],height];
    project.bim.systems.push({id:systemId,name:'Synthetic air route',discipline:'mechanical',description:source});
    project.bim.elements.push({id:ductId,name:'Synthetic duct',category:'duct',levelId:l.id,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:source,classification:null,properties:[],geometry:{kind:'segment',start:point(.5,2),end:point(3.5,2),section:'rectangle',width:.4,height:.2,wallThickness:.005}});
    project=normalizeBuildingProject(project);const sha=await hashJSON(project),finishOptions=structuredClone(opts);
    finishOptions.expectedProjectSHA256=sha;finishOptions.expectedRevision=project.revision;
    for(const p of finishOptions.pairs)for(const room of p.rooms){room.expectedProjectSHA256=sha;room.expectedRevision=project.revision;}
    return {project,finishOptions,routes:[{segmentId:ductId,geometrySource:source,wrappingM:.02,wrappingSource:source,requiredClearanceM:.03,clearanceSource:source}]};
   };
   const clearInput=await buildDuct(out,options,3.05),snapshot=JSON.stringify(clearInput),clear=await coordinateAuthoredFinishDucts(clearInput);
   assert.equal(clear.levels.length,1);assert.equal(clear.levels[0].rooms.length,4);
   assert.deepEqual(new Set(clear.levels[0].rooms.map(x=>x.spaceId)),new Set(options.pairs.flatMap(p=>p.rooms.map(x=>x.spaceId))));
   near(clear.knownSubtotal,out.result.selectedScopeTotal);near(clear.levels[0].finishOnlyTotal,clear.knownSubtotal);near(clear.coordinatedSelectedFinishTotal,clear.knownSubtotal);assert.equal(clear.levels[0].scopeClear,true);
   const conflictInput=await buildDuct(out,options,2.4),conflict=await coordinateAuthoredFinishDucts(conflictInput);
   assert.equal(conflict.levels[0].scopeClear,false);assert.equal(conflict.coordinatedSelectedFinishTotal,null);near(conflict.levels[0].finishOnlyTotal,clear.knownSubtotal);
   assert.deepEqual(conflict.levels[0].rooms.filter(x=>x.checks.some(c=>c.status==='bare-envelope-conflict')).map(x=>x.spaceId),[target]);
   assert.ok(conflict.levels[0].rooms.filter(x=>x.spaceId!==target).every(x=>x.scopeClear));
   const noRoute=structuredClone(clearInput);noRoute.routes=[];const blocked=await coordinateAuthoredFinishDucts(noRoute);assert.deepEqual(blocked.levels[0].uncoveredServiceIds,[ductId]);assert.equal(blocked.coordinatedSelectedFinishTotal,null);
   const noRate=structuredClone(clearInput);noRate.finishOptions.pairs[1].rooms[0].ceiling.rate=null;const partialDuct=await coordinateAuthoredFinishDucts(noRate);
   assert.equal(partialDuct.levels[0].scopeClear,true);assert.equal(partialDuct.levels[0].finishOnlyTotal,null);assert.equal(partialDuct.coordinatedSelectedFinishTotal,null);near(partialDuct.knownSubtotal,clear.knownSubtotal-4*depth*50);
   const priorDuct=await coordinateAuthoredFinishDucts(await buildDuct(old,oldOptions,3.05));near(clear.knownSubtotal-priorDuct.knownSubtotal,-10*(nextWidth-width));
   const staleDuct=structuredClone(clearInput);staleDuct.project.revision++;await assert.rejects(coordinateAuthoredFinishDucts(staleDuct),/stale project/);
   // Exercise the actual terminal receiver on both independently generated native
   // four-room levels; the terminal is in the second pair, not the first.
   const {coordinateAuthoredCeilingTerminals:coordinateTerminals,recalculateAuthoredCeilingTerminalRevision:recheckTerminals}=await import('../../dist/core/mep-layout/authored-ceiling-terminal.js');
   const terminalInput=structuredClone(clearInput),terminalId=prefix+'SYNTHETIC-TERMINAL',openingId=prefix+'CEILING-VOID',o=terminalInput.finishOptions.pairs[1].rooms[0],pModel=terminalInput.project;
   const receipt=out.result.results[1].measurements.find(x=>x.rooms[0].horizontal.spaceId===target).measurementReceipt,{u,v}=receipt.frame,origin=receipt.roomLocalOriginWorldM,l=pModel.levels.find(x=>x.id===out.result.results[1].levelId),b=pModel.buildings.find(x=>x.id===l.buildingId);
   o.ceiling.exclusions.push({id:openingId,x:.9,y:.6,width:.6,depth:.6,source});
   pModel.bim.elements.push({id:terminalId,name:'Synthetic ceiling terminal',category:'equipment',levelId:l.id,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:source,classification:null,properties:[],geometry:{kind:'box',x:origin[0]-b.x+u[0]+.7*v[0],y:origin[1]-b.y+u[1]+.7*v[1],z:o.ceiling.offsetM-.03,width:.4,depth:.4,height:.3,rotation:Math.atan2(u[1],u[0])*180/Math.PI}});
   terminalInput.terminals=[{spaceId:target,openingId,equipmentId:terminalId,geometrySource:source,requiredEdgeGapM:.05,gapSource:source}];
   const bindTerminal=async t=>{t.project.revision++;t.project=normalizeBuildingProject(t.project);const digest=await hashJSON(t.project);t.finishOptions.expectedProjectSHA256=digest;t.finishOptions.expectedRevision=t.project.revision;for(const pair of t.finishOptions.pairs)for(const room of pair.rooms){room.expectedProjectSHA256=digest;room.expectedRevision=t.project.revision;}};
   await bindTerminal(terminalInput);const originalTerminal=JSON.stringify(terminalInput),accepted=await coordinateTerminals(terminalInput),manifest=accepted.manifest,selected=manifest.levels[0],tr=selected.rooms.find(x=>x.spaceId===target);
   assert.equal(manifest.levels.length,1);assert.equal(selected.rooms.length,4);assert.equal(selected.scopeClear,true);assert.equal(tr.terminal.status,'fits-declared-opening');near(tr.terminal.minimumEdgeGapM,.1);near(tr.ceilingDeductionM2,.36);near(tr.ceilingNetM2,4*depth-.36);
   near(manifest.knownSubtotal,clear.knownSubtotal-18);near(selected.knownSubtotal,manifest.knownSubtotal);near(selected.coordinatedSelectedFinishTotal,manifest.knownSubtotal);near(manifest.coordinatedSelectedFinishTotal,manifest.knownSubtotal);
   assert.equal(manifest.plans.length,1);assert.equal(manifest.plans[0].groups.filter(x=>x.kind==='room').length,4);assert.ok(manifest.plans[0].groups.some(x=>x.equipmentId===terminalId&&x.spaceId===target));assert.ok(accepted.files.some(x=>x.name==='ceiling-quantities.csv'&&x.content.includes(terminalId)));
   const moved=structuredClone(terminalInput),g=moved.project.bim.elements.find(e=>e.id===terminalId).geometry;g.x+=.25*u[0];g.y+=.25*u[1];await bindTerminal(moved);
   const revision=await recheckTerminals({previous:terminalInput,current:moved,expectedPreviousInputsSHA256:await hashJSON(terminalInput)}),rv=revision.revision;assert.equal(rv.currentCoordinatedSelectedFinishTotal,null);near(rv.knownSubtotalDelta,0);assert.deepEqual(rv.rooms.filter(x=>x.changed).map(x=>x.spaceId),[target]);assert.equal(rv.rooms.find(x=>x.spaceId===target).after.terminalStatus,'opening-envelope-conflict');
   const missingPrice=structuredClone(terminalInput);missingPrice.finishOptions.pairs[1].rooms[0].ceiling.rate=null;const partial=(await coordinateTerminals(missingPrice)).manifest;assert.equal(partial.levels[0].scopeClear,true);assert.equal(partial.levels[0].coordinatedSelectedFinishTotal,null);assert.equal(partial.coordinatedSelectedFinishTotal,null);near(partial.knownSubtotal,manifest.knownSubtotal-(4*depth-.36)*50);near(partial.levels[0].knownSubtotal,partial.knownSubtotal);
   const missingRoute=structuredClone(terminalInput);missingRoute.routes=[];const blockedTerminal=(await coordinateTerminals(missingRoute)).manifest;assert.equal(blockedTerminal.coordinatedSelectedFinishTotal,null);assert.ok(blockedTerminal.levels[0].rooms.every(x=>x.issues.includes('uncovered-nonterminal-services')));
   const staleTerminal=structuredClone(terminalInput);staleTerminal.project.revision++;await assert.rejects(coordinateTerminals(staleTerminal),/stale project/);
   assert.equal(JSON.stringify(terminalInput),originalTerminal);assert.equal(manifest.engineeringApproved,false);assert.equal(manifest.readyForConstruction,false);
   const terminalDXF=accepted.files.find(f=>f.name.endsWith('.dxf')),terminalPath=path.join(root,'multi-pair-terminal.dxf');fs.writeFileSync(terminalPath,terminalDXF.content);
   const terminalRead=spawnSync('python',['-c','import ezdxf,sys; d=ezdxf.readfile(sys.argv[1]); assert not d.audit().errors; assert len(d.modelspace().query("LINE"))>0; d.saveas(sys.argv[1]+".reopened.dxf"); assert not ezdxf.readfile(sys.argv[1]+".reopened.dxf").audit().errors',terminalPath],{encoding:'utf8'});assert.equal(terminalRead.status,0,terminalRead.stdout+'\n'+terminalRead.stderr);
   console.log(JSON.stringify({level,terminalRooms:selected.rooms.length,terminalKnown:manifest.knownSubtotal,terminalNet:tr.ceilingNetM2,terminalConflict:rv.currentCoordinatedSelectedFinishTotal,terminalAffected:target,terminalMissingPrice:partial.knownSubtotal}));

   assert.deepEqual(importBIMIFC(exportBIMIFC(clearInput.project)).project,clearInput.project);assert.equal(JSON.stringify(clearInput),snapshot);
   console.log(JSON.stringify({level,coordinationRooms:clear.levels[0].rooms.length,clear:clear.coordinatedSelectedFinishTotal,conflict:conflict.coordinatedSelectedFinishTotal,affected:target,missingRoute:blocked.levels[0].uncoveredServiceIds,missingRate:partialDuct.knownSubtotal}));

   const missing=structuredClone(options);missing.pairs[0].rooms[0].selections.find(s=>s.wallId===host).rates.reveal=null;assert.equal((await run(missing)).result.selectedScopeTotal,null);
   const absent=structuredClone(options);absent.pairs[0].rooms[0].selections.find(s=>s.wallId===host).revealDetails.pop();await assert.rejects(run(absent));await assert.rejects(run(oldOptions),/Stale replayed model/);
   const one=JSON.parse(before.admission);const room=one.floors.find(f=>f.room.id===prefix+'B-R0');room.openings=room.openings.filter(o=>o.id!==ids[1]);const oneText=J(one),oneHash=await sha256(oneText),oneModel=await deliverReviewedFloors(before.project,oneText,oneHash,before.inputs);await assert.rejects(deliverReviewedFloorFinishes(before.project,oneText,oneHash,before.inputs,await optionsFor(oneModel.model)),/Additional opening requires/);
   assert.deepEqual(await Promise.all(before.inputs.map(i=>sha256(i.sourceBytes))),originalHashes);
   console.log(JSON.stringify({level,depth,width,nextWidth,before:old.result.selectedScopeTotal,after:out.result.selectedScopeTotal,delta:out.result.selectedScopeTotal-old.result.selectedScopeTotal,rows:out.links.length,coverage:out.result.crossPairOpeningCoverage.length}));
  }finally{fs.rmSync(root,{recursive:true,force:true});}
 });
}
