import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {measureRoomHorizontalFinishes as measure} from '../../dist/core/interiors/room-horizontal-finishes.js';
const source='public synthetic fixture';
const quote=value=>({value,source,region:'synthetic',date:'2026-12-10'});
const close=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<=tol,a+' != '+b);
const fixture=()=>({format:'tensorarchitect-building',schemaVersion:1,units:'m',id:'P',revision:4,buildings:[{id:'B',x:100,y:200,width:20,depth:15}],levels:[{id:'L',buildingId:'B',elevation:7,height:3.5,slabThickness:.2}],spaces:[{id:'R',levelId:'L',x:2,y:3,width:6,depth:4},{id:'S',levelId:'L',x:10,y:3,width:4,depth:3}],bim:{assignments:[]}});
const hole=(id,x,y,width,depth)=>({id,x,y,width,depth,source});
const finish=(offsetM,exclusions,value)=>({offsetM,exclusions,elevationSource:source,measurementSource:source,finishSource:source,rate:quote(value)});
const selection=(spaceId='R')=>({spaceId,floor:finish(.05,[hole('F',1,1,2,1)],80),ceiling:finish(2.8,[hole('C',2,2,1,1)],100),requiredClearHeightM:2.7,clearHeightSource:source});
const opts=async(p,selections=[selection()])=>({expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),currency:'CNY',selections});
const inside=(x,y,r)=>x>r[0]&&x<r[2]&&y>r[1]&&y<r[3];
function signedArea(v){return v.reduce((s,a,i)=>{const b=v[(i+1)%v.length];return s+(a[0]-v[0][0])*(b[1]-v[0][1])-(a[1]-v[0][1])*(b[0]-v[0][0]);},0)/2;}
function checkPatches(face,ox,oy,z,sign){for(const p of face.patches){close(signedArea(p.vertices),sign*p.areaM2);const [x,y,X,Y]=p.localBounds;for(const v of p.vertices){close(v[2],z);assert.ok(Math.min(Math.abs(v[0]-ox-x),Math.abs(v[0]-ox-X))<1e-8);assert.ok(Math.min(Math.abs(v[1]-oy-y),Math.abs(v[1]-oy-Y))<1e-8);}}
  for(let i=0;i<face.patches.length;i++)for(let j=0;j<i;j++){const a=face.patches[i].localBounds,b=face.patches[j].localBounds;assert.ok(Math.min(a[2],b[2])-Math.max(a[0],b[0])<=0||Math.min(a[3],b[3])-Math.max(a[1],b[1])<=0,'patch interiors overlap');}}
test('bound floor and ceiling patch geometry, separate deductions and actual net height',async()=>{const p=fixture(),before=JSON.stringify(p),o=await opts(p),r=await measure(p,o),room=r.rooms[0];close(room.floor.grossAreaM2,24);close(room.floor.netAreaM2,22);close(room.ceiling.netAreaM2,23);close(room.clearHeightM,2.75);close(room.marginM,.05);assert.equal(room.heightStatus,'above-target');close(r.selectedScopeTotal,4060,1e-7);assert.equal(r.wholeProjectBudget,null);assert.deepEqual(r.unselectedBaseSpaces,['S']);assert.equal(r.projectSHA256,o.expectedProjectSHA256);assert.equal(r.engineeringApproved,false);assert.equal(JSON.stringify(p),before);checkPatches(room.floor,102,203,7.05,1);checkPatches(room.ceiling,102,203,9.8,-1);
  // Independent grid cell coverage, deliberately aligned with exclusion edges.
  for(const [face,h] of [[room.floor,[1,1,3,2]],[room.ceiling,[2,2,3,3]]]){let cells=0;for(let x=.0625;x<6;x+=.125)for(let y=.0625;y<4;y+=.125){const count=face.patches.filter(q=>inside(x,y,q.localBounds)).length;assert.equal(count,inside(x,y,h)?0:1);cells+=count;}close(cells*.125*.125,face.netAreaM2);}});
test('independent closed-form areas and cost for 40 disjoint pairs of exclusions',async()=>{for(let i=1;i<=40;i++){const p=fixture(),s=selection(),w=.5+i*.02,d=.4+i*.01;s.floor.exclusions=[hole('A',.5,.5,w,d),hole('B',.75,2.2,.8,1)];s.ceiling.exclusions=[hole('C',1.2,1,.7,d)];const r=await measure(p,await opts(p,[s])),room=r.rooms[0],a=24-w*d-.8,b=24-.7*d;close(room.floor.netAreaM2,a);close(room.ceiling.netAreaM2,b);close(r.selectedScopeTotal,a*80+b*100,1e-7);checkPatches(room.floor,102,203,7.05,1);checkPatches(room.ceiling,102,203,9.8,-1);}});
test('real JSON edit save reopen keeps same revision but invalidates old digest and reprices',async()=>{const p=fixture(),o=await opts(p),dir=mkdtempSync(join(tmpdir(),'ta-horizontal-'));try{const f=join(dir,'project.json');writeFileSync(f,JSON.stringify(p));const a=await measure(JSON.parse(readFileSync(f,'utf8')),o);p.spaces[0].width=7;writeFileSync(f,JSON.stringify(p));const q=JSON.parse(readFileSync(f,'utf8'));await assert.rejects(measure(q,o),/stale/);const b=await measure(q,await opts(q));close(b.selectedScopeTotal-a.selectedScopeTotal,720,1e-7);assert.notEqual(a.projectSHA256,b.projectSHA256);close(b.rooms[0].floor.netAreaM2,26);close(b.rooms[0].ceiling.netAreaM2,27);}finally{rmSync(dir,{recursive:true,force:true});}});
test('zero rates are known and missing rates keep selected total unresolved',async()=>{const p=fixture(),s=selection();s.floor.rate=null;s.ceiling.rate=quote(0);const r=await measure(p,await opts(p,[s]));assert.equal(r.selectedScopeTotal,null);assert.equal(r.knownSubtotal,0);assert.equal(r.unpriced.length,1);assert.equal(r.unpriced[0].surface,'floor');assert.equal(r.lines[1].amount,0);assert.equal(r.lines[0].amount,null);});
test('two selected spaces remain separately located, no duplicate or overlapping base space',async()=>{const p=fixture(),s=selection('S');s.floor.exclusions=[];s.ceiling.exclusions=[];const a=await measure(p,await opts(p,[selection(),s]));close(a.selectedScopeTotal,4060+12*180,1e-7);assert.deepEqual(a.unselectedBaseSpaces,[]);assert.equal(a.rooms[1].floor.outerVertices[0][0],110);await assert.rejects(measure(p,await opts(p,[selection(),selection()])),/duplicate selected/);p.spaces[1].x=7;await assert.rejects(measure(p,await opts(p)),/overlap/);p.spaces[1].x=8;assert.equal((await measure(p,await opts(p))).rooms.length,1);});
test('invalid exclusions, coordinates, missing sources, phase, units and elevation reject',async()=>{const p=fixture();for(const holes of [[hole('outside',5,1,2,1)],[hole('edge',0,1,1,1)],[hole('A',1,1,1,1),hole('B',2,1,1,1)],[hole('A',1,1,2,1),hole('B',2,1.2,1,1)],[hole('A',1,1,1,1),hole('A',3,1,1,1)]]){const s=selection();s.floor.exclusions=holes;await assert.rejects(measure(p,await opts(p,[s])));}
  for(const mutate of [s=>s.ceiling.offsetM=3.6,s=>s.ceiling.offsetM=.01,s=>s.floor.finishSource='',s=>s.floor.rate.date='2026-02-30',s=>delete s.floor.rate,s=>s.spaceId='unknown',s=>s.clearHeightSource='']){const s=selection();mutate(s);await assert.rejects(measure(p,await opts(p,[s])));}
  p.bim.assignments=[{objectId:'R',phase:'demolished'}];await assert.rejects(measure(p,await opts(p)),/demolished/);p.bim.assignments=[];p.units='mm';await assert.rejects(measure(p,await opts(p)),/metric/);});
test('boundary and below-target are never labelled above-target; async mutation cannot alter hashed geometry',async()=>{const p=fixture(),s=selection();s.requiredClearHeightM=2.75;let r=await measure(p,await opts(p,[s]));assert.equal(r.rooms[0].heightStatus,'boundary-review');s.requiredClearHeightM=2.76;r=await measure(p,await opts(p,[s]));assert.equal(r.rooms[0].heightStatus,'below-target');const o=await opts(p),pending=measure(p,o);p.spaces[0].width=7;o.selections[0].floor.rate.value=0;close((await pending).selectedScopeTotal,4060,1e-7);});

test('adjacent decimal rooms and a room flush with the building edge preserve their stated areas', async () => {
  const p = fixture(), s = selection();
  s.floor.exclusions = []; s.ceiling.exclusions = [];
  p.spaces[0] = {...p.spaces[0], x: 1.1, y: 0.1, width: 2.2, depth: 3.2};
  p.spaces[1] = {...p.spaces[1], x: 3.3, y: 0.1, width: 2, depth: 3.2};
  let result = await measure(p, await opts(p, [s]));
  close(result.rooms[0].floor.netAreaM2, 7.04);
  p.spaces[1].x = 3.2999999999999994;
  await assert.rejects(measure(p, await opts(p, [s])), /overlap/);
  p.spaces = [p.spaces[0]]; p.buildings[0].width = 3.3;
  result = await measure(p, await opts(p, [s]));
  close(result.selectedScopeTotal, 7.04 * 180);
  p.buildings[0].width = 3.2999999999999994;
  await assert.rejects(measure(p, await opts(p, [s])), /outside/);
});

test('current model room quantities, independent floor/ceiling boundaries and height enter normal project delivery', async () => {
  const {createBuildingProject, normalizeBuildingProject, buildingProjectKey} = await import('../../dist/core/building-project.js');
  const {createDesignProduction, createProductionTask, runDesignProduction, createProductionDelivery} = await import('../../dist/core/design-production.js');
  const {emptyHorizontalFinishInput} = await import('../../dist/core/interiors/horizontal-finish-production.js');
  const {readBCFArchive} = await import('../../dist/core/bim-exchange.js');
  const input = createBuildingProject({floorCount:1});
  input.spaces = [{...input.spaces[0], id:'R', x:2, y:3, width:6, depth:4}];
  const p = normalizeBuildingProject(input), w = createDesignProduction({project:p});
  const task = createProductionTask('interiors.finishes',{taskId:'finish-room',project:p});
  task.spaceIds = ['R']; task.input = emptyHorizontalFinishInput(p, await hashJSON(p), 'R');
  w.tasks.push(task);
  assert.equal((await runDesignProduction(w)).tasks[0].status,'blocked');
  task.input.horizontalFinish.currency = 'CNY'; task.input.horizontalFinish.selections = [selection()];
  const packet = await createProductionDelivery(w), execution = packet.report.tasks[0];
  assert.equal(execution.status,'calculated'); assert.equal(execution.association,'current-reference');
  const result = execution.result;
  close(result.results.selectedScopeTotal,4060);
  assert.deepEqual(result.tables[0].rows.map(r=>[r.areaM2,r.amount]),[[22,1760],[23,2300]]);
  assert.deepEqual(result.diagrams.slice(0,2).map(d=>d.lines.length),[8,8]);
  close(result.diagrams[2].dimensions[0].b[1]-result.diagrams[2].dimensions[0].a[1],2.75);
  const files = await readBCFArchive(packet.bytes);
  assert.ok(files.has('tasks/finish-room/calculation-book.html'));
  assert.ok(files.has('tasks/finish-room/tables/horizontal-finish-quantities.csv'));
  for(const sheet of packet.sheets.filter(s=>s.taskId==='finish-room')){
    assert.ok(files.has(sheet.dxf)); assert.ok(files.has(sheet.svg));
  }
  assert.equal(result.engineeringApproved,false);
  const forged=structuredClone(w); forged.tasks[0].bindings=[]; forged.tasks[0].input.project=p;
  assert.equal((await runDesignProduction(forged)).tasks[0].status,'blocked');
  const mismatch=structuredClone(w); mismatch.tasks[0].input.horizontalFinish.selections[0].spaceId='S';
  assert.equal((await runDesignProduction(mismatch)).tasks[0].status,'blocked');
  w.project.spaces[0].width=7;task.projectKey=buildingProjectKey(w.project);
  assert.match((await runDesignProduction(w)).tasks[0].error.message,/stale/);
  task.input.horizontalFinish.expectedProjectSHA256=await hashJSON(w.project);
  const next=(await runDesignProduction(w)).tasks[0];
  assert.notEqual(next.resultSHA256,execution.resultSHA256);close(next.result.results.selectedScopeTotal,4780);
  const face=task.input.horizontalFinish.selections[0];face.floor.rate=null;face.requiredClearHeightM=2.9;
  const pending=(await runDesignProduction(w)).tasks[0];
  assert.equal(pending.status,'requires-correction');assert.equal(pending.result.results.selectedScopeTotal,null);
  assert.equal(pending.result.results.knownSubtotal,2700);
});

test('horizontal finish room boundaries agree with signed integer millimetres on both axes', async () => {
  const s = selection(); s.floor.exclusions=[]; s.ceiling.exclusions=[];
  for (const [axis, extent] of [['x','width'],['y','depth']]) {
    for (let i=1; i<=12; i++) {
      const startMM=1100+i*7, lengthMM=2200+i*11, edgeMM=startMM+lengthMM;
      for (const deltaMM of [-1,0,1]) {
        const p=fixture(); p.spaces[0][axis]=startMM/1000; p.spaces[0][extent]=lengthMM/1000;
        p.spaces[1]={...p.spaces[0],id:'S',[axis]:(edgeMM+deltaMM)/1000};
        const adjoining=measure(p,await opts(p,[s]));
        if(deltaMM<0) await assert.rejects(adjoining,/overlap/);
        else assert.equal((await adjoining).rooms.length,1);
        p.spaces.pop(); p.buildings[0][extent]=(edgeMM+deltaMM)/1000;
        const bounded=measure(p,await opts(p,[s]));
        if(deltaMM<0) await assert.rejects(bounded,/outside/);
        else assert.equal((await bounded).rooms.length,1);
      }
    }
  }
});

test('authored rectangular room quantity follows its exact profile and refuses unsupported neighbouring envelopes',async()=>{
  const {listHorizontalFinishRooms}=await import('../../dist/core/interiors/room-horizontal-finishes.js');
  const p=fixture();
  p.spaces=[];p.bim={authoring:{rooms:[{id:'S',levelId:p.levels[0].id,profile:[[1,1],[4,1],[4,3],[1,3]]}]}};
  const entry=selection('S');entry.floor.exclusions=[];entry.ceiling.exclusions=[];
  const execute=async()=>measure(p,await opts(p,[entry]));
  assert.equal((await execute()).rooms[0].floor.netAreaM2,6);
  const [room]=p.bim.authoring.rooms;
  room.holes=[[[1.1,1.1],[1.2,1.1],[1.2,1.2]]];
  assert.deepEqual(listHorizontalFinishRooms(p),[]);
  await assert.rejects(execute(),/without holes/);
  room.holes=[];const box=room.profile;room.profile=[box[0],box[2],box[1],box[3]];
  await assert.rejects(execute(),/rectangular/);
  room.profile=box;p.bim.authoring.rooms.push({id:'T',levelId:room.levelId,profile:[[2,1],[3,1],[2,2]]});
  await assert.rejects(execute(),/boundary review/);
});

test('horizontal finish conditions bind explicitly typed parameters, fail closed and reprice after revision', async () => {
  const {createBuildingProject, normalizeBuildingProject, buildingProjectKey} = await import('../../dist/core/building-project.js');
  const {createDesignProduction,createProductionTask,runDesignProduction} = await import('../../dist/core/design-production.js');
  const {emptyHorizontalFinishInput} = await import('../../dist/core/interiors/horizontal-finish-production.js');
  const {productionInputUnit} = await import('../../dist/core/production-tools.js');
  const raw=createBuildingProject({floorCount:1});raw.spaces=[{...raw.spaces[0],id:'R',x:2,y:3,width:6,depth:4}];
  const p=normalizeBuildingProject(raw),w=createDesignProduction({project:p}),t=createProductionTask('interiors.finishes',{taskId:'bound-finish',project:p});
  t.spaceIds=['R'];t.input=emptyHorizontalFinishInput(p,await hashJSON(p),'R');t.input.horizontalFinish.currency='CNY';
  const s=selection(),prefix=['horizontalFinish','selections','0'];
  const add=(tail,value,kind,unit)=>{const id=tail.join('-');w.parameters.push({id,label:id,discipline:'interiors',kind,unit,value,status:'confirmed',source,confirmedBy:'synthetic fixture'});t.bindings.push({targetPath:[...prefix,...tail],source:{kind:'parameter',id},targetUnit:unit});};
  for(const side of ['floor','ceiling']){add([side,'offsetM'],s[side].offsetM,'number','m');for(const k of ['elevationSource','measurementSource','finishSource'])add([side,k],source,'string','text');add([side,'exclusions'],s[side].exclusions,'json','json');t.input.horizontalFinish.selections[0][side].rate=s[side].rate;}
  add(['requiredClearHeightM'],s.requiredClearHeightM,'number','m');add(['clearHeightSource'],source,'string','text');w.tasks.push(t);
  const missing=structuredClone(w);missing.parameters[0].status='missing';missing.parameters[0].value=null;
  assert.match((await runDesignProduction(missing)).tasks[0].error.message,/缺少参数/);
  const good=(await runDesignProduction(w)).tasks[0];assert.equal(good.status,'calculated');close(good.result.results.selectedScopeTotal,4060);assert.equal(good.usedParameters.length,12);assert.equal(good.result.engineeringApproved,false);
  const wrong=structuredClone(w);wrong.parameters[0].unit='mm';wrong.tasks[0].bindings[1].targetUnit='mm';assert.match((await runDesignProduction(wrong)).tasks[0].error.message,/实际单位/);
  assert.equal(productionInputUnit(t.toolId,[...prefix,'floor','rate']),null);assert.equal(productionInputUnit(t.toolId,['horizontalFinish','selections','1','floor','offsetM']),null);assert.equal(productionInputUnit(t.toolId,[...prefix,'spaceId']),null);
  w.project.spaces[0].width=7;assert.equal((await runDesignProduction(w)).tasks[0].status,'stale');t.projectKey=buildingProjectKey(w.project);t.input.horizontalFinish.expectedProjectSHA256=await hashJSON(w.project);const next=(await runDesignProduction(w)).tasks[0];assert.equal(next.status,'calculated');close(next.result.results.selectedScopeTotal,4780);assert.notEqual(next.resultSHA256,good.resultSHA256);
});

// Exercise the actual editable BIM polygon path, not a bounding-box proxy.
import {measureAuthoredPolygonHorizontalFinishes as measurePolygon} from '../../dist/core/interiors/room-horizontal-finishes.js';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
function polygonFixture(kind){
  const p=createBimProject({id:'SYN-POLYGON-'+kind,name:kind,floorCount:kind==='office'?2:3,width:32,depth:24});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.elements=[];p.bim.assignments=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);
  const a=p.bim.authoring,l=p.levels[0],meta={typeId:null,materialId:null,phase:'new',locked:false};
  const room=(id,levelId,profile,holes=[],boundary=[])=>({...meta,id,name:id,levelId,kind,profile,holes,boundary});
  a.rooms.push(room('INDEPENDENT',p.levels.at(-1).id,[[2,2],[5,2],[5,5],[2,5]]));
  if(kind==='office'){
    a.rooms.push(room('R',l.id,[[2,2],[10,2],[10,6],[7,6],[7,8],[2,8]],[[[3,3],[4,3],[4,4],[3,4]]]));
    a.rooms.push(room('TOUCH',l.id,[[7,6],[10,6],[10,8],[7,8]]));
  }else{
    a.nodes=[[2,2],[12,2],[2,9.5]].map(([x,y],i)=>({id:'PN'+i,name:'PN'+i,buildingId:p.buildings[0].id,x,y,gridXId:null,gridYId:null,locked:false}));
    a.walls=a.nodes.map((n,i)=>({...meta,id:'PW'+i,name:'PW'+i,levelId:l.id,startNodeId:n.id,endNodeId:a.nodes[(i+1)%3].id,thickness:.2,heightMode:'fixed',height:3,kind:'external'}));
    a.rooms.push(room('R',l.id,[],[[[3.5,3.5],[4.5,3.5],[3.5,4.5]]],a.walls.map(w=>({wallId:w.id,reverse:false}))));
  }
  return normalizeBuildingProject(p);
}
function polygonSelections(kind){
  const selected=selection('R'),independent=selection('INDEPENDENT');
  selected.floor.exclusions=kind==='office'?[hole('F',3,1,1.5,1)]:[hole('F',.3,.3,.5,.5)];
  selected.ceiling.exclusions=kind==='office'?[hole('C',1,3,1,1)]:[hole('C',2.7,.3,.8,.5)];
  independent.floor.exclusions=[];independent.ceiling.exclusions=[];
  return [selected,independent];
}
function assertPolygonFace(face,gross,modelHole,explicit,sign,z){
  close(face.grossAreaM2,gross);close(face.modelHoleDeductionM2,modelHole);close(face.selectedExclusionDeductionM2,explicit);close(face.deductionM2,modelHole+explicit);close(face.netAreaM2,gross-modelHole-explicit);
  close(face.patches.reduce((sum,t)=>sum+t.areaM2,0),face.netAreaM2);
  for(const patch of face.patches){assert.equal(patch.vertices.length,3);close(signedArea(patch.vertices),sign*patch.areaM2);for(const v of patch.vertices)close(v[2],z);}
  close(face.modelHoles.reduce((sum,h)=>sum+Math.abs(signedArea(h.vertices)),0),modelHole);
}
for(const kind of ['office','storage'])test(`polygon horizontal finishes: ${kind} real model geometry and revision`,async()=>{
  const p=polygonFixture(kind),selections=polygonSelections(kind),o=await opts(p,selections),before=JSON.stringify(p),a=await measurePolygon(p,o),r=a.rooms[0],office=kind==='office';
  // Independent analytic L area or inward-offset right triangle area.
  const gross=office?8*6-3*2:9.6*7.2/2,h=office?1:.5,f=office?1.5:.25,c=office?1:.4;
  assertPolygonFace(r.floor,gross,h,f,1,.05);assertPolygonFace(r.ceiling,gross,h,c,-1,2.8);
  close(r.clearHeightM,2.75);assert.equal(r.heightStatus,'above-target');close(a.selectedScopeTotal,(gross-h-f)*80+(gross-h-c)*100+9*180,1e-7);
  assert.equal(r.measurementReceipt.geometrySource,office?'explicit-profile':'wall-derived');assert.deepEqual(r.measurementReceipt.boundaryWallIds,office?[]:['PW0','PW1','PW2']);
  assert.equal(a.projectSHA256,o.expectedProjectSHA256);assert.equal(a.engineeringApproved,false);assert.equal(a.wholeProjectBudget,null);assert.equal(JSON.stringify(p),before);
  const pending=measurePolygon(p,o),mutated=structuredClone(p);mutated.bim.authoring.rooms.find(v=>v.id==='INDEPENDENT').name='unrelated newer edit';await assert.rejects(measurePolygon(mutated,o),/stale/);assert.deepEqual(await pending,a);
  await assert.rejects(measure(p,o),/rectangular/);
  const edits=office?[{op:'update',collection:'rooms',id:'R',changes:{profile:[[2,2],[10,2],[10,6],[7,6],[7,9],[2,9]]}}]:[{op:'update',collection:'nodes',id:'PN1',changes:{x:14}}];
  const edited=applyAuthoringCommands(p,edits,{expectedRevision:p.revision});assert.equal(JSON.stringify(p),before);assert.equal(edited.revision,p.revision+1);
  const dir=mkdtempSync(join(tmpdir(),'ta-polygon-'));try{
    const file=join(dir,'project.json');writeFileSync(file,JSON.stringify(edited));const reopened=normalizeBuildingProject(JSON.parse(readFileSync(file,'utf8')));
    await assert.rejects(measurePolygon(reopened,o),/stale/);const nextOptions=await opts(reopened,selections),b=await measurePolygon(reopened,nextOptions);
    const hyp=Math.hypot(12,7.5),radius=(12+7.5-hyp)/2,newGross=office?gross+5:12*7.5/2*((radius-.1)/radius)**2;
    assertPolygonFace(b.rooms[0].floor,newGross,h,f,1,.05);assertPolygonFace(b.rooms[0].ceiling,newGross,h,c,-1,2.8);
    close(b.selectedScopeTotal-a.selectedScopeTotal,(newGross-gross)*180,1e-7);
    assert.deepEqual(b.lines.filter(x=>x.spaceId==='INDEPENDENT'),a.lines.filter(x=>x.spaceId==='INDEPENDENT'));
    const missing=structuredClone(nextOptions);missing.selections[0].floor.rate=null;const partial=await measurePolygon(reopened,missing);assert.equal(partial.selectedScopeTotal,null);close(partial.knownSubtotal,b.selectedScopeTotal-(newGross-h-f)*80,1e-7);assert.equal(partial.unpriced[0].spaceId,'R');
    for(const invalid of [s=>s.ceiling.offsetM=3.6,s=>s.floor.finishSource='',s=>s.floor.exclusions=[hole('outside',0,0,.5,.5)],s=>s.floor.exclusions=[hole('overlap',office?1:1.4,office?1:1.4,.6,.6)]]){
      const bad=structuredClone(nextOptions);invalid(bad.selections[0]);await assert.rejects(measurePolygon(reopened,bad));
    }
    const duplicate=structuredClone(nextOptions);duplicate.selections.push(duplicate.selections[0]);await assert.rejects(measurePolygon(reopened,duplicate),/duplicate/);
    if(office){
      const intruder=structuredClone(reopened);intruder.bim.authoring.rooms.find(v=>v.id==='TOUCH').profile=[[6.8,6],[10,6],[10,8],[6.8,8]];await assert.rejects(measurePolygon(intruder,await opts(intruder,selections)),/positive-area room overlap/);
      const invalid=structuredClone(nextOptions);invalid.selections[0].floor.exclusions=[hole('concave-void',5.5,4.5,.5,.5)];await assert.rejects(measurePolygon(reopened,invalid));
    }else{
      const demolished=structuredClone(reopened);demolished.bim.authoring.walls.find(w=>w.id==='PW0').phase='demolished';await assert.rejects(measurePolygon(demolished,await opts(demolished,selections)),/inactive room boundary host/);
    }
    console.log(JSON.stringify({kind,gross,netFloor:r.floor.netAreaM2,netCeiling:r.ceiling.netAreaM2,baseline:a.selectedScopeTotal,newGross,revised:b.selectedScopeTotal,change:b.selectedScopeTotal-a.selectedScopeTotal,missing:partial.knownSubtotal,patches:r.floor.patches.length,independentUnchanged:true}));
  }finally{rmSync(dir,{recursive:true,force:true});}
});

// Exercise the same production and material path from the registered suite.
import './polygon-horizontal-production.test.mjs';
