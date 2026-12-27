import fs from 'node:fs';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
const [root,mode,dir]=process.argv.slice(2);
assert.ok(root&&dir&&['old','new','reject','edit'].includes(mode),'usage: replay <asset-root> old|new|reject|edit <output-dir>');
const load=n=>import(root+'/core/'+n+'.js');
// Refuse to replace earlier evidence, even if a later execution fails.
const outputNames=mode==='edit'?['office-before.zip','office-after.zip','storage-before.zip','storage-after.zip']:['office-'+mode+'.zip','storage-'+mode+'.zip'];
if(mode!=='reject')for(const name of outputNames)assert.ok(!fs.existsSync(dir+'/'+name),'existing evidence: '+name);

const {createBimProject}=await load('bim-model'),{emptyAuthoringData}=await load('bim-authoring'),{normalizeBuildingProject,buildingProjectKey}=await load('building-project'),{hashJSON,sha256}=await load('production-data'),{reviewAuthoredRoomFinishBoundary:review}=await load('interiors/authored-room-finish-bridge'),{createDesignProduction,createProductionTask,normalizeDesignProduction,createProductionDelivery}=await load('design-production'),{MIXED_MAINTENANCE_TOOL:tool,mixedMaintenanceRefs}=await load('project-tasks/mixed-maintenance-production'),{receiveStageDelivery}=await load('project-delivery/stage-receipt');
if(mode==='reject'){for(const n of ['office','storage']){const f=dir+'/'+n+'-old.zip',bytes=fs.readFileSync(f),digest=await sha256(bytes);await assert.rejects(receiveStageDelivery(bytes,{expectedSHA256:digest}),/native replay mismatch/);assert.equal(await sha256(fs.readFileSync(f)),digest);console.log(n,'old archive rejected',digest);}process.exit(0);}
for(const [name,floors,width,depth,roomDepth,diameter,slope] of [['office',1,28,18,4,.1,.08],['storage',3,40,28,5,.16,.16]]){
let p=createBimProject({id:'SYNTHETIC-'+name,name,floorCount:floors,width,depth});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.elements=[];
const a=p.bim.authoring,l=p.levels.at(-1),b=p.buildings[0],src='explicit synthetic conditions',meta={typeId:null,materialId:null,phase:'new',locked:false};const coords=[[.9,.9],[5.1,.9],[9.3,.9],[9.3,1.1+roomDepth],[5.1,1.1+roomDepth],[.9,1.1+roomDepth]];a.nodes=coords.map(([x,y],i)=>({id:'N'+i,name:'N'+i,buildingId:b.id,x,y,gridXId:null,gridYId:null,locked:false}));
for(const [i,j,id] of [[0,1,'S0'],[1,2,'S1'],[2,3,'E'],[3,4,'WN1'],[4,5,'WN0'],[5,0,'W'],[1,4,'SHARED']])a.walls.push({...meta,id,name:id,levelId:l.id,startNodeId:'N'+i,endNodeId:'N'+j,thickness:.2,heightMode:'fixed',height:3,kind:id==='SHARED'?'internal':'external'});
a.rooms=[{...meta,id:'R0',name:'R0',levelId:l.id,kind:name,profile:[[1,1],[5,1],[5,1+roomDepth],[1,1+roomDepth]],holes:[]},{...meta,id:'R1',name:'R1',levelId:l.id,kind:name,profile:[[5.2,1],[9.2,1],[9.2,1+roomDepth],[5.2,1+roomDepth]],holes:[]}];a.openings=[{...meta,id:'DOOR',name:'DOOR',wallId:'SHARED',kind:'door',anchor:'start',offset:1,width:1.2,height:2.1,sill:0}];
const common={...meta,levelId:l.id,description:src,classification:null,properties:[]};p.bim.systems.push({id:'PS',name:'PS',discipline:'plumbing',description:src});p.bim.elements.push({...common,id:'EQ',name:'EQ',category:'equipment',systemId:null,geometry:{kind:'box',x:2,y:2,z:.5,width:.3,depth:.3,height:.3,rotation:0}},{...common,id:'PIPE',name:'PIPE',category:'pipe',systemId:'PS',geometry:{kind:'segment',section:'circle',start:[2.5,2.5,2+diameter/2+.12],end:[3.5,3.5,2+diameter/2+.12+slope],diameter,wallThickness:.005}});
p=normalizeBuildingProject(p);
async function issue(p){
const digest=await hashJSON(p),rate=value=>({value,source:src,region:'synthetic',date:'2026-12-27'}),face=(offsetM,value)=>({offsetM,elevationSource:src,measurementSource:src,finishSource:src,rate:rate(value),exclusions:[]});const rooms=[];for(const r of p.bim.authoring.rooms){const o={expectedProjectSHA256:digest,expectedRevision:p.revision,spaceId:r.id,selectionSource:src},bound=await review(p,o);rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.45,clearHeightSource:src,skirtingHeightM:.1,selections:bound.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:src,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'DOOR',depthM:{start:.1,end:.1,head:.1,sill:0},source:src}]:[]})))});}
const ws=createDesignProduction({project:p}),t=createProductionTask(tool,{taskId:'maint',project:p}),pump=createProductionTask('plumbing.pump-input-power',{taskId:'independent',example:true});t.input={project:null,finishOptions:{expectedProjectSHA256:digest,expectedRevision:p.revision,pairs:[{openingId:'DOOR',rooms}]},routes:[],terminals:[],selection:{levelId:l.id,issueId:'unbound-level-equipment',objectId:'EQ'},zone:{id:'ZONE',minLocalM:[2,2,1],maxLocalM:[4,4,2],requiredClearanceM:.05,source:src},obstacles:[{objectId:'PIPE',geometrySource:src,wrappingM:.02,wrappingSource:src}]};Object.assign(t,mixedMaintenanceRefs(t.input));t.basis.source=src;ws.tasks=[t,pump];
const model=normalizeBuildingProject(ws.project),normalized=normalizeDesignProduction(ws),baseline={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:mode==='edit'?'SYNTHETIC-PLATFORM-'+name:'SYNTHETIC-PLATFORM',name,revision:mode==='edit'?p.revision:1,sha256:await hashJSON(mode==='edit'?{synthetic:true,name,revision:p.revision}:{synthetic:true})},model:{documentId:mode==='edit'?'SYNTHETIC-DOC-'+name:'SYNTHETIC-DOC',revision:mode==='edit'?p.revision:1,sha256:createHash('sha256').update(JSON.stringify(model)).digest('hex'),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision:mode==='edit'?p.revision:1,sha256:await hashJSON({synthetic:true,normalized}),workspaceSHA256:await hashJSON(normalized)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
const delivery=await createProductionDelivery(ws,{createdAt:'2026-12-27T00:00:00Z',projectBaseline:baseline}),row=delivery.report.tasks[0];assert.equal(row.status,mode==='old'?'requires-correction':'calculated',JSON.stringify(row.error));const rep=row.result.results.report;assert.equal(rep.selectedScopeClear,mode!=='old');const r=await receiveStageDelivery(delivery.bytes);assert.equal(r.tasks.find(t=>t.id==='maint').mixedMaintenanceReceipt.nativeReplayVerified,true);assert.equal(r.engineeringApproved,false);
return {delivery,row,rep,ws,baseline};}
const before=await issue(p);
const write=(suffix,d)=>{fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(dir+'/'+name+'-'+suffix+'.zip',d.bytes,{flag:'wx'});};
if(mode!=='edit'){
 write(mode,before.delivery);const {row,rep,delivery}=before;
 console.log(JSON.stringify({name,mode,archiveSHA256:await sha256(delivery.bytes),status:row.status,margin:rep.checks[0]?.evidence?.capsule?.marginM??rep.unreviewed[0]?.evidence?.capsule?.marginM??null,knownSubtotal:row.result.results.upstream.knownSubtotal,independent:delivery.report.tasks[1].resultSHA256}));continue;
}
const {applyAuthoringCommands}=await load('bim-authoring-commands');
const {importBIMIFC}=await load('bim-exchange');
const {runMixedMaintenanceTool,receiveMixedMaintenanceProductionEvidence}=await load('project-tasks/mixed-maintenance-production');
const file=(d,n)=>{const f=d.files.find(f=>f.name==='bim-and-coordination/model-and-coordination/'+n);assert.ok(f,n);return f.content;};
const reopen=d=>{const r=importBIMIFC(file(d,'model.ifc'));assert.equal(r.validation.status,'passed',JSON.stringify(r.diagnostics));return r.project;};
const restored=reopen(before.delivery);assert.equal(await hashJSON(restored),await hashJSON(p));
const original=await hashJSON(restored),door=restored.bim.authoring.openings.find(o=>o.id==='DOOR'),delta=.2;
const edit=applyAuthoringCommands(restored,[{op:'update',collection:'openings',id:door.id,changes:{width:door.width+delta}}],{expectedRevision:restored.revision});
assert.equal(await hashJSON(restored),original);assert.equal(edit.revision,restored.revision+1);
assert.throws(()=>applyAuthoringCommands(edit,[{op:'update',collection:'openings',id:door.id,changes:{width:door.width}}],{expectedRevision:restored.revision}),/过期/);
const after=await issue(edit),reopened=reopen(after.delivery);
assert.equal(await hashJSON(reopened),await hashJSON(edit));
assert.equal(reopened.bim.authoring.openings.find(o=>o.id===door.id).width,door.width+delta);
assert.deepEqual(reopened.bim.authoring.rooms,restored.bim.authoring.rooms);
assert.deepEqual(reopened.bim.elements,restored.bim.elements);
const oldRaw={...before.ws.tasks[0].input,project:restored},newRaw={...after.ws.tasks[0].input,project:reopened};
await assert.rejects(runMixedMaintenanceTool(tool,{...oldRaw,project:reopened}),/stale or missing current model/);
await assert.rejects(receiveMixedMaintenanceProductionEvidence(newRaw,before.row.result.results.reviewFiles),/native replay mismatch/);
await assert.rejects(createProductionDelivery(after.ws,{createdAt:'2026-12-27T00:00:00Z',projectBaseline:before.baseline}));
assert.equal((await receiveMixedMaintenanceProductionEvidence(newRaw,after.row.result.results.reviewFiles)).receipt.nativeReplayVerified,true);
assert.equal(before.delivery.report.tasks[1].resultSHA256,after.delivery.report.tasks[1].resultSHA256);
assert.deepEqual(before.rep.checks,after.rep.checks);
const oldCost=before.row.result.results.upstream.knownSubtotal,newCost=after.row.result.results.upstream.knownSubtotal;
const expectedDelta=2*delta*(-(door.height-.1)*10-.1*20+.1*30);
assert.ok(Math.abs(newCost-oldCost-expectedDelta)<1e-8,JSON.stringify({oldCost,newCost,expectedDelta}));
assert.notEqual(file(before.delivery,'model.ifc'),file(after.delivery,'model.ifc'));
const oldQ=JSON.parse(file(before.delivery,'quantities.json')),newQ=JSON.parse(file(after.delivery,'quantities.json'));
const oldDoor=oldQ.rows.find(r=>r.id===door.id),newDoor=newQ.rows.find(r=>r.id===door.id);
assert.ok(oldDoor&&newDoor);assert.ok(Math.abs(newDoor.area-oldDoor.area-door.height*delta)<1e-8,JSON.stringify({oldDoor,newDoor}));
const get=(d,n)=>{const f=d.files.find(f=>f.name===n);assert.ok(f,n);return f.content;};
const plan='bim-and-coordination/model-and-coordination/BIM-plan-'+l.id+'.dxf';
assert.notEqual(get(before.delivery,plan),get(after.delivery,plan));
for(const n of ['drawings/plumbing/independent-001.dxf','bim-and-coordination/disciplines/plumbing/'+l.id+'.dxf'])assert.equal(get(before.delivery,n),get(after.delivery,n));
const missing=structuredClone(newRaw);missing.finishOptions.pairs[0].rooms[0].floor.rate=null;
const partial=await runMixedMaintenanceTool(tool,missing);
assert.ok(Math.abs(newCost-partial.results.upstream.knownSubtotal-4*roomDepth*40)<1e-8);
assert.equal(partial.results.upstream.coordinatedSelectedFinishTotal,null);
assert.deepEqual(partial.results.report.checks,after.rep.checks);
const originalBytes=await sha256(before.delivery.bytes);write('before',before.delivery);write('after',after.delivery);
assert.equal(await sha256(fs.readFileSync(dir+'/'+name+'-before.zip')),originalBytes);
console.log(JSON.stringify({name,mode,oldRevision:p.revision,newRevision:edit.revision,oldWidthM:door.width,newWidthM:door.width+delta,oldCost,newCost,expectedDelta,doorAreaDeltaM2:newDoor.area-oldDoor.area,oldSHA256:originalBytes,newSHA256:await sha256(after.delivery.bytes),unchangedPipe:true,unchangedPump:true,staleInputRejected:true,staleReceiptRejected:true,staleBaselineRejected:true,nativeIFCRoundTrip:true,changedPlan:true,unchangedPlumbingDrawing:true,missingFloorRateKnownSubtotal:partial.results.upstream.knownSubtotal}));
}

