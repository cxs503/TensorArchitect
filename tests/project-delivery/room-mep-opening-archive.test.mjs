import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery,normalizeDesignProduction} from '../../dist/core/design-production.js';
import {buildingProjectKey} from '../../dist/core/building-project.js';
import {sha256,utf8,json} from '../../dist/core/production-data.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {calculateConstructionBudget} from '../../dist/core/construction-cost.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {readStageDeliveryMembers} from '../../dist/core/project-intake-archive.js';
const S='Independent synthetic design conditions, no project approval';
const confirmed=o=>({confirmed:true,source:S,...o});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const supply={temperatureC:14,relativeHumidity:.65,pressurePa:101325,sources:{temperatureC:S,relativeHumidity:S,pressurePa:S}};
// Independently specified floor plans: residential rectangles, office concave and rectangular zones.
const fixtures=[{kind:'residential',floors:1,width:16,depth:14,wallHeight:2.7,occupants:2,winWidth:1.2,winHeight:1.0,delta:.4,profiles:[[[1,1],[6,1],[6,5],[1,5]],[[8,1],[14,1],[14,6],[8,6]]]},
 {kind:'office',floors:2,width:28,depth:20,wallHeight:3.1,occupants:8,winWidth:2,winHeight:1.4,delta:.5,profiles:[[[1,1],[10,1],[10,4],[6,4],[6,9],[1,9]],[[13,2],[24,2],[24,8],[13,8]]]}];
async function fixture(f,finish=false){
 const p=createBuildingProject({name:'Synthetic '+f.kind,floorCount:f.floors});
 p.buildings[0].width=f.width;p.buildings[0].depth=f.depth;p.id='synthetic-'+f.kind;p.brief.use=f.kind;p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.schemaVersion=2;p.bim=emptyBimData();p.bim.authoring=emptyAuthoringData();
 const a=p.bim.authoring,b=p.buildings[0],rooms=[];
 p.bim.systems.push({id:'HVAC',name:'Mechanical',discipline:'mechanical',description:S});
 for(const [li,l] of p.levels.entries())for(const [i,profile] of f.profiles.entries()){
  const k='R'+li+'-'+i,nodes=profile.map(([x,y],j)=>({id:k+'N'+j,buildingId:b.id,x,y}));
  let walls;
  if(finish){walls=nodes.map((n,j)=>{const end=nodes[(j+1)%nodes.length],dx=end.x-n.x,dy=end.y-n.y,len=Math.hypot(dx,dy);const start={...n,id:k+'S'+j,x:n.x+.1*dy/len,y:n.y-.1*dx/len},stop={...end,id:k+'E'+j,x:end.x+.1*dy/len,y:end.y-.1*dx/len};a.nodes.push(start,stop);return {id:k+'W'+j,levelId:l.id,startNodeId:start.id,endNodeId:stop.id,kind:'external',heightMode:'fixed',height:f.wallHeight,thickness:.2};});}
  else {a.nodes.push(...nodes);walls=nodes.map((n,j)=>({id:k+'W'+j,levelId:l.id,startNodeId:n.id,endNodeId:nodes[(j+1)%nodes.length].id,kind:'external',heightMode:'fixed',height:f.wallHeight,thickness:.2}));}a.walls.push(...walls);
  const win={id:k+'O',wallId:walls[0].id,kind:'window',offset:.5,width:f.winWidth,height:f.winHeight,sill:.8};a.openings.push(win);
  a.rooms.push({id:k,kind:f.kind,levelId:l.id,...(finish?{profile,holes:[]}:{boundary:walls.map(w=>({wallId:w.id,reverse:false}))})});
  const [x,y]=profile[0];p.bim.elements.push({id:k+'T',name:k+'T',category:'equipment',levelId:l.id,systemId:'HVAC',geometry:{kind:'box',x:x+1,y:y+1,z:2,width:.5,depth:.5,height:.3}});
  rooms.push({spaceId:k,...(finish?{exteriorWallIds:walls.map(w=>w.id)}:{}),geometry:confirmed({}),envelope:confirmed({components:[...walls.map(w=>({objectId:w.id,uWM2K:.5,...(finish?{reverse:false}:{})})),{objectId:win.id,uWM2K:2,azimuthDeg:180,shgc:.4,irradianceWM2:300}]}),design:confirmed({temperatureC:26,relativeHumidity:.55,minimumSupplyM3S:.04,outdoorM3SPerPerson:.01,outdoorM3SPerM2:.001}),use:confirmed({purpose:f.kind,occupants:f.occupants,sensibleWPerPerson:80,moistureKgSPerPerson:.00002,otherSensibleW:100,otherMoistureKgS:0}),terminal:confirmed({objectId:k+'T',maximumFlowM3S:1,coordination:confirmed({mountingLoadN:120,serviceClearanceM:.2,penetration:{wallId:walls[0].id,offsetM:.5+f.winWidth+.1,bottomM:1,widthM:.15,heightM:.15}})})});
 }
 // A separate native room exercises supplementary explicit UA input without replacing authored rooms.
 const l=p.levels[0];if(!finish)p.spaces.push({id:'extra',name:'Independent service room',kind:'service',levelId:l.id,programId:null,x:1,y:f.depth-3,width:2,depth:2,locked:false});
 const project=normalizeBuildingProject(p);
 return {project,expectedProjectSHA256:await hashJSON(project),openingConditions:[{condition:confirmed({conditionId:'design',period:'summer',outdoorC:34,supply}),rooms}],hvacConditions:finish?null:[{conditionId:'design',conditionSource:S,supply,rooms:[{spaceId:'extra',terminalId:'extra-terminal',temperatureC:26,relativeHumidity:.55,stateSource:S,boundaries:[{id:'extra-ua',conductanceWK:20,temperatureC:34,source:S}],internalSensibleW:100,moistureKgS:.00002,loadSource:S,minimumSupplyM3S:.04,minimumSupplySource:S,mappingSource:S}]}]};
}

const time={createdAt:'2026-12-31T00:00:00Z'};
const taskId='room-mep-window';
function workspace(x){
 const w=createDesignProduction({project:x.project}),t=createProductionTask('plumbing.room-mep-coverage.bim',{taskId,project:w.project});
 t.input={...x,project:null};w.tasks=[t];return w;
}
async function deliver(w){
 const normalized=normalizeDesignProduction(w),model=normalized.project;
 const baseline={format:'tensorarchitect-project-production-baseline',schemaVersion:1,scope:'project-stage-delivery',project:{id:'SYNTHETIC-PLATFORM',name:'Synthetic native opening archive',revision:model.revision,sha256:await hashJSON({synthetic:true,revision:model.revision})},model:{documentId:'SYNTHETIC-DOCUMENT',revision:model.revision,sha256:await sha256(JSON.stringify(model)),modelId:model.id,modelRevision:model.revision,projectKey:buildingProjectKey(model),included:true},production:{revision:model.revision,sha256:await hashJSON({synthetic:true,normalized}),workspaceSHA256:await hashJSON(normalized)},engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 const archive=await createProductionDelivery(w,{...time,projectBaseline:baseline});
 const members=await readStageDeliveryMembers(archive.bytes),receipt=await receiveStageDelivery(archive.bytes,{expectedSHA256:archive.zipSHA256});
 assert.equal(receipt.engineeringApproved,false);
 return {archive,members};
}
for(const f of fixtures)test(f.kind+' native opening shared production archive and change',async()=>{
 const x=await fixture(f),w=workspace(x),a=await runDesignProduction(w,time),t=a.tasks[0];assert.equal(t.status,'requires-correction',t.error?.message);
 const c=t.result.results.conditions[0],r=c.roomRows.find(v=>v.spaceId==='R0-0');
 assert.equal(c.coverage.expectedRooms,f.floors*f.profiles.length+1);
 w.reviews=[{id:'mep-review',taskId,role:'checker',reviewer:'Synthetic record',date:time.createdAt,decision:'accepted',resultSHA256:t.resultSHA256,note:'Not formal approval'}];
 const next=structuredClone(x);next.project.bim.authoring.openings[0].width+=f.delta;next.project.revision++;next.project=normalizeBuildingProject(next.project);next.expectedProjectSHA256=await hashJSON(next.project);
 const nw=workspace(next);nw.reviews=structuredClone(w.reviews);
 const b=await runDesignProduction(nw,time),u=b.tasks[0];assert.equal(u.status,'requires-correction',u.error?.message);assert.equal(b.reviews[0].status,'stale-record');
 const d=u.result.results.conditions[0],q=d.roomRows.find(v=>v.spaceId==='R0-0');near(q.sensibleW-r.sensibleW,f.delta*f.winHeight*((2-.5)*8+.4*300));assert.deepEqual(d.roomRows.filter(v=>v.spaceId!==r.spaceId),c.roomRows.filter(v=>v.spaceId!==r.spaceId));
 const stale=workspace({...next,expectedProjectSHA256:x.expectedProjectSHA256});assert.equal((await runDesignProduction(stale,time)).tasks[0].status,'blocked');
 const missing=structuredClone(next);delete missing.openingConditions[0].rooms[0].envelope.components.at(-1).uWM2K;const m=(await runDesignProduction(workspace(missing),time)).tasks[0].result.results.conditions[0];assert.equal(m.roomRows.find(v=>v.spaceId===r.spaceId).sensibleW,null);assert.deepEqual(m.roomRows.filter(v=>v.spaceId!==r.spaceId),d.roomRows.filter(v=>v.spaceId!==r.spaceId));
 const before=await deliver(w),after=await deliver(nw),prefix='tasks/'+taskId+'/room-mep-service/';
 for(const [packet,result] of [[before,t],[after,u]])for(const f of result.result.results.serviceFiles)assert.deepEqual(packet.members.get(prefix+f.name),utf8.encode(f.content));
 const path=prefix+'opening-1-room-1-plan.svg';assert.notDeepEqual(before.members.get(path),after.members.get(path));
 await assert.rejects(()=>receiveStageDelivery(before.archive.bytes,{expectedSHA256:after.archive.zipSHA256}));
 const members=new Map(after.members),decode=new TextDecoder(),manifest=JSON.parse(decode.decode(members.get('manifest.json'))),index=JSON.parse(decode.decode(members.get('delivery-index.json')));
 const replace=async(name,value)=>{const bytes=utf8.encode(value);members.set(name,bytes);for(const rows of [manifest.files,index.files]){const row=rows.find(f=>f.name===name);if(row){row.bytes=bytes.length;row.sha256=await sha256(bytes);}}};
 await replace(path,decode.decode(before.members.get(path)));await replace('delivery-index.json',json(index));members.set('manifest.json',utf8.encode(json(manifest)));
 await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...members].map(([name,content])=>({name,content})))),/房间机电专业文件复算不符/);
 console.log(JSON.stringify({kind:f.kind,rooms:c.coverage.expectedRooms,beforeW:r.sensibleW,afterW:q.sensibleW,unaffected:c.coverage.expectedRooms-1,beforeFiles:before.archive.files.length,afterFiles:after.archive.files.length}));
});

// One native window change drives two real production disciplines on the same model.
for(const f of fixtures)test(f.kind+' same stage MEP and finish change',async()=>{
 const x=await fixture(f,true),rate=value=>({value,source:S,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:S,measurementSource:S,finishSource:S,rate:rate(value),exclusions:[]});
 function combined(v){const w=workspace(v),p=v.project,common={expectedRevision:p.revision,expectedProjectSHA256:v.expectedProjectSHA256,currency:'CNY'};
 for(const room of p.bim.authoring.rooms){const edges=p.bim.authoring.walls.filter(a=>a.id.startsWith(room.id+'W')).map((a,i)=>({edgeIndex:i,wallId:a.id,side:'left',skirtingHeightM:.1,measurementSource:S,rates:{wall:rate(50),skirting:rate(20),reveal:rate(30)},revealDetails:p.bim.authoring.openings.filter(o=>o.wallId===a.id).map(o=>({openingId:o.id,depthM:{start:.1,end:.1,head:.1,sill:.1},source:S}))}));
 const t=createProductionTask('interiors.finishes',{taskId:'finish-'+room.id,project:p});t.spaceIds=[room.id];t.input={project:null,horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:room.id,floor:face(0,40),ceiling:face(f.wallHeight-.1,50),requiredClearHeightM:2.4,clearHeightSource:S}]},wallFinish:{...common,spaceId:room.id,bottomM:0,topM:f.wallHeight-.1,edges}};w.tasks.push(t);}
 return w;}
 const w=combined(x),a=await runDesignProduction(w,time),by=(r,id)=>r.tasks.find(t=>t.id===id),finishId='finish-R0-0';
 for(const t of a.tasks.filter(t=>t.id.startsWith('finish-')))assert.equal(t.status,'calculated',JSON.stringify(t.error));
 assert.equal(by(a,taskId).status,'requires-correction');
 w.reviews=[{id:'finish-review',taskId:finishId,role:'checker',reviewer:'Synthetic witness',date:time.createdAt,decision:'accepted',resultSHA256:by(a,finishId).resultSHA256,note:S}];
 const next=structuredClone(x);next.project.bim.authoring.openings[0].width+=f.delta;next.project.revision++;next.project=normalizeBuildingProject(next.project);next.expectedProjectSHA256=await hashJSON(next.project);const nw=combined(next);nw.reviews=structuredClone(w.reviews);
 const b=await runDesignProduction(nw,time),r=by(a,taskId).result.results.conditions[0].roomRows,q=by(b,taskId).result.results.conditions[0].roomRows,old=r.find(v=>v.spaceId==='R0-0'),fresh=q.find(v=>v.spaceId==='R0-0');
 near(fresh.sensibleW-old.sensibleW,f.delta*f.winHeight*((2-.5)*8+.4*300));assert.deepEqual(q.filter(v=>v.spaceId!==old.spaceId),r.filter(v=>v.spaceId!==old.spaceId));
 const A=by(a,finishId).result.results,B=by(b,finishId).result.results;near(B.wallFinish.openingDeductionM2-A.wallFinish.openingDeductionM2,f.delta*f.winHeight);near(B.combinedFinishBudget.total-A.combinedFinishBudget.total,-50*f.delta*f.winHeight+30*.2*f.delta);assert.equal(B.combinedFinishBudget.wholeProjectBudget,null);
 for(const t of a.tasks.filter(t=>t.id.startsWith('finish-')&&t.id!==finishId)){const u=by(b,t.id);assert.deepEqual(u.result.results.wallFinish.quantities,t.result.results.wallFinish.quantities);near(u.result.results.combinedFinishBudget.total,t.result.results.combinedFinishBudget.total);}
 assert.equal(b.reviews[0].status,'stale-record');
 const item=(id,objectId,unitRate)=>({id,name:id,objectIds:[objectId],discipline:'architecture',quantitySource:'area',unit:'m2',unitRate,currency:'CNY',kind:'material',factor:1,priceSource:S,priceDate:'2026-12-31',measurementBasis:S,scopeCode:id});
 const budget={currency:'CNY',scope:'Selected windows only, excludes finish price',scopeDeclaredComplete:false,items:[item('changed','R0-0O',100),item('unchanged','R0-1O',100)]};const p=calculateConstructionBudget(x.project,budget),n=calculateConstructionBudget(next.project,budget);near(n.knownCost-p.knownCost,100*f.delta*f.winHeight);near(n.rows[1].cost,p.rows[1].cost);assert.equal(n.totalCost,null);
 const before=await deliver(w),after=await deliver(nw);const table='tasks/'+finishId+'/tables/polygon-wall-quantities.csv';assert.ok(before.members.has(table)&&after.members.has(table));assert.notDeepEqual(before.members.get(table),after.members.get(table));await assert.rejects(()=>receiveStageDelivery(before.archive.bytes,{expectedSHA256:after.archive.zipSHA256}));
 const missing=structuredClone(nw);missing.tasks.find(t=>t.id===finishId).input.wallFinish.edges[0].rates.wall=null;const m=await runDesignProduction(missing,time);assert.equal(by(m,finishId).result.results.combinedFinishBudget.total,null);near(by(m,taskId).result.results.conditions[0].roomRows.find(v=>v.spaceId==='R0-0').sensibleW,fresh.sensibleW);
 console.log(JSON.stringify({kind:f.kind,rooms:r.length,loadDelta:fresh.sensibleW-old.sensibleW,finishDelta:B.combinedFinishBudget.total-A.combinedFinishBudget.total,windowCostDelta:n.knownCost-p.knownCost,beforeFiles:before.archive.files.length,afterFiles:after.archive.files.length}));
});

function jointSlabMesh(g){
 const ranges=g.holes.map(h=>[Math.min(...h.map(p=>p[0])),Math.max(...h.map(p=>p[0])),Math.min(...h.map(p=>p[1])),Math.max(...h.map(p=>p[1]))]);
 const uniqueCoords=a=>[...new Set(a.map(x=>Math.round(x*1e12)/1e12))].sort((a,b)=>a-b);
 const xs=uniqueCoords([Math.min(...g.profile.map(p=>p[0])),Math.max(...g.profile.map(p=>p[0])),...ranges.flatMap(r=>r.slice(0,2))]),ys=uniqueCoords([Math.min(...g.profile.map(p=>p[1])),Math.max(...g.profile.map(p=>p[1])),...ranges.flatMap(r=>r.slice(2))]);
 const subdivide=a=>a.flatMap((x,i)=>i===a.length-1?[x]:Array.from({length:Math.ceil((a[i+1]-x)/1)},(_,j)=>x+(a[i+1]-x)*j/Math.ceil((a[i+1]-x)/1)));
 const X=subdivide(xs),Y=subdivide(ys),nodes=[],elements=[],id=(i,j)=>'n-'+i+'-'+j;
 for(let j=0;j<Y.length;j++)for(let i=0;i<X.length;i++)nodes.push({id:id(i,j),xM:X[i]-g.profile[0][0],yM:Y[j]-g.profile[0][1],fixed:[false,false,false],supportSource:S});
 for(let j=0;j<Y.length-1;j++)for(let i=0;i<X.length-1;i++){
 const x=(X[i]+X[i+1])/2,y=(Y[j]+Y[j+1])/2;if(ranges.some(([a,b,c,d])=>x>a&&x<b&&y>c&&y<d))continue;
 elements.push({id:'e-'+i+'-'+j,nodeIds:[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)],pressurePa:1000,source:S});}
 const used=new Set(elements.flatMap(e=>e.nodeIds));return {format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:g.height,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:2e7,nodes:nodes.filter(n=>used.has(n.id)),elements,sources:{geometry:S,material:S,foundation:S,shearCorrection:S}};
}

// Current native BIM stage and selected construction cost archive must bind to the same model and IFC.
for(const f of fixtures)test(f.kind+' native window schedule and paired budget with MEP and finish',async()=>{
 const {createLinkedArchitectureSchedule}=await import('../../scripts/project-acceptance/linked-architecture-schedule.mjs');
 const {createLinkedStageBudgetRevision}=await import('../../scripts/project-acceptance/linked-stage-budget-revision.mjs');
 const {captureProductionBaseline}=await import('../../dist/core/project-delivery/production-baseline.js');
 const x=await fixture(f,true);
 const pipes=x.project.bim.authoring.rooms.map((room,i)=>({id:'drain-'+room.id,levelId:room.levelId,run:3+i*.25,drop:.06+i*.005}));
 x.project.bim.systems.push({id:'DRAIN',name:'Synthetic drainage',discipline:'plumbing',description:S});
 for(const [i,v] of pipes.entries())x.project.bim.elements.push({id:v.id,name:v.id,category:'pipe',levelId:v.levelId,systemId:'DRAIN',geometry:{kind:'segment',start:[1,1+i,2.3],end:[1+v.run,1+i,2.3-v.drop],section:'circle',diameter:.22,wallThickness:.01}});
 const slabIds=['slab-change','slab-control'],rect=(x,y,w,h)=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],hole=.4,thickness=.2;
 for(const [i,id] of slabIds.entries()){const x0=2+i*6;x.project.bim.elements.push({id,name:id,category:'slab',levelId:x.project.levels[Math.min(i,f.floors-1)].id,geometry:{kind:'extrusion',profile:rect(x0,10,4,2),holes:[rect(x0+1,10.8,hole,hole)],z:0,height:thickness}});}
 x.project=normalizeBuildingProject(x.project);x.expectedProjectSHA256=await hashJSON(x.project);
 const next=structuredClone(x);next.project.bim.authoring.openings[0].width+=f.delta;next.project.bim.elements.find(e=>e.id===pipes[0].id).geometry.end[0]+=f.delta;next.project.bim.elements.find(e=>e.id===slabIds[0]).geometry.holes[0]=rect(3,10.8,hole+f.delta,hole);next.project.revision++;next.project=normalizeBuildingProject(next.project);next.expectedProjectSHA256=await hashJSON(next.project);
 const rate=value=>({value,source:S,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:S,measurementSource:S,finishSource:S,rate:rate(value),exclusions:[]});
 async function save(v,reviews=[],mutate=()=>{}){
   const w=workspace(v),p=v.project,common={expectedRevision:p.revision,expectedProjectSHA256:v.expectedProjectSHA256,currency:'CNY'};
   w.tasks.push(await createLinkedArchitectureSchedule(p,{expectedModelSHA256:await sha256(JSON.stringify(p)),taskId:'schedule',basis:{status:'provisional',source:S}}));
   for(const v of pipes){const t=createProductionTask('plumbing.gravity-drainage.bim',{taskId:v.id,project:p});t.objectIds=[v.id];Object.assign(t.input,{objectId:v.id,systemId:'DRAIN',expectedProjectSHA256:common.expectedProjectSHA256,direction:'start-to-end',geometrySource:S,serviceSource:S,demandM3s:.005,demandSource:S,manningN:.013,roughnessSource:S,maxFillRatio:.5,fillLimitSource:S});w.tasks.push(t);}
   for(const id of slabIds){const t=createProductionTask('structure.plate.bim-mesh',{taskId:id,project:p});t.objectIds=[id];t.input={project:p,objectId:id,expectedProjectSHA256:common.expectedProjectSHA256,geometrySource:S,model:jointSlabMesh(p.bim.elements.find(e=>e.id===id).geometry)};w.tasks.push(t);}
   for(const room of p.bim.authoring.rooms){const edges=p.bim.authoring.walls.filter(a=>a.id.startsWith(room.id+'W')).map((a,i)=>({edgeIndex:i,wallId:a.id,side:'left',skirtingHeightM:.1,measurementSource:S,rates:{wall:rate(50),skirting:rate(20),reveal:rate(30)},revealDetails:p.bim.authoring.openings.filter(o=>o.wallId===a.id).map(o=>({openingId:o.id,depthM:{start:.1,end:.1,head:.1,sill:.1},source:S}))}));
     const t=createProductionTask('interiors.finishes',{taskId:'finish-'+room.id,project:p});t.spaceIds=[room.id];t.input={project:null,horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:room.id,floor:face(0,40),ceiling:face(f.wallHeight-.1,50),requiredClearHeightM:2.4,clearHeightSource:S}]},wallFinish:{...common,spaceId:room.id,bottomM:0,topM:f.wallHeight-.1,edges}};w.tasks.push(t);}
   w.reviews=reviews;mutate(w);const workspaceRecord=normalizeDesignProduction(w),model=workspaceRecord.project,revision=model.revision,now=time.createdAt;
   const platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:p.id,name:p.name,stage:'design',revision,createdAt:now,updatedAt:now,aliases:[{kind:'building',id:'model',scope:'local'}]},modelText=JSON.stringify(model),buildingRecord={id:'model',project:model,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
   const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:p.id,kind:'production',revision,createdAt:now,updatedAt:now,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace:workspaceRecord,editTexts:{},synthetic:true}},serialized=JSON.stringify(record),productionRecord={...record,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
   return {workspace:workspaceRecord,baseline:await captureProductionBaseline({workspace:workspaceRecord,platformProject,buildingRecord,productionRecord})};
 }
 const a=await save(x),ar=await runDesignProduction(a.workspace,time),review={id:'schedule-review',taskId:'schedule',role:'checker',reviewer:'Synthetic witness',date:time.createdAt,decision:'accepted',resultSHA256:ar.tasks.find(t=>t.id==='schedule').resultSHA256,note:S};
 const pipeReview={...review,id:'drain-review',taskId:pipes[0].id,resultSHA256:ar.tasks.find(t=>t.id===pipes[0].id).resultSHA256};
 assert.equal(ar.tasks.find(t=>t.id===slabIds[0]).status,'calculated',JSON.stringify(ar.tasks.find(t=>t.id===slabIds[0]).error));
 const slabReview={...review,id:'slab-review',taskId:slabIds[0],resultSHA256:ar.tasks.find(t=>t.id===slabIds[0]).resultSHA256};
 const b=await save(next,[review,pipeReview,slabReview]);
 const item=(id,objectId,quantitySource,unit,unitRate)=>({id,name:id,objectIds:[objectId],discipline:'architecture',quantitySource,unit,unitRate,currency:'CNY',kind:'material',factor:1,priceSource:unitRate===null?'':S,priceDate:unitRate===null?null:'2026-12-31',measurementBasis:S,scopeCode:id});
 const context={budget:{currency:'CNY',scope:'Selected windows, gravity pipes and slabs; excludes finish prices',scopeDeclaredComplete:false,measurementMode:'raw',items:[item('changed','R0-0O','area','m2',100),item('unchanged','R0-1O','area','m2',100),item('unpriced-wall','R0-1W0','netVolume','m3',null),...pipes.map(v=>({...item(v.id,v.id,'length','m',80),discipline:'plumbing'})),...slabIds.map(id=>({...item(id,id,'netVolume','m3',600),discipline:'structure'}))]}};
 const opts={context,createdAt:time.createdAt,scheduleTaskId:'schedule'},out=await createLinkedStageBudgetRevision(a,b,opts),before=out.before.stage.report,after=out.after.stage.report,by=(r,id)=>r.tasks.find(t=>t.id===id);
 const changed=out.link.comparison.rows.find(r=>r.id==='changed'),unchanged=out.link.comparison.rows.find(r=>r.id==='unchanged');near(changed.delta,100*f.delta*f.winHeight);near(unchanged.delta,0);const pipeDelta=80*(Math.hypot(pipes[0].run+f.delta,pipes[0].drop)-Math.hypot(pipes[0].run,pipes[0].drop));
 near(out.link.comparison.rows.find(r=>r.id===pipes[0].id).delta,pipeDelta);const slabCostDelta=-600*hole*f.delta*thickness;near(out.link.comparison.rows.find(r=>r.id===slabIds[0]).delta,slabCostDelta);near(out.link.comparison.rows.find(r=>r.id===slabIds[1]).delta,0);near(out.link.comparison.knownSubtotalDelta,changed.delta+pipeDelta+slabCostDelta);assert.equal(out.link.comparison.comparableSelectedDelta,null);assert.equal(out.link.comparison.wholeProjectBudget,null);
 const {compareStageFinishCosts}=await import('../../dist/core/project-delivery/finish-cost-stage.js');
 const aMembers=await readStageDeliveryMembers(out.before.stage.bytes),bMembers=await readStageDeliveryMembers(out.after.stage.bytes);
 const costPath='finish-cost-stage/summary.json',readCost=(m)=>JSON.parse(new TextDecoder().decode(m.get(costPath)));
 const costA=readCost(aMembers),costB=readCost(bMembers);
 assert.deepEqual(costA,out.link.before.finishCosts);assert.deepEqual(costB,out.link.after.finishCosts);
 assert.equal(out.after.receipt.finishCostStage.reconstructed,true);assert.equal(out.after.receipt.finishCostStage.fileCount,2);
 near(compareStageFinishCosts(costA,costB).selectedDelta,-50*f.delta*f.winHeight+30*.2*f.delta);
 assert.equal(costB.wholeProjectBudget,null);assert.ok(bMembers.has('finish-cost-stage/rooms.csv'));
 if(f.kind==='residential'){
  const manifest=JSON.parse(new TextDecoder().decode(bMembers.get('manifest.json'))),index=JSON.parse(new TextDecoder().decode(bMembers.get('delivery-index.json')));
  bMembers.set(costPath,aMembers.get(costPath));
  const rehash=async(rows,name)=>{const row=rows.find(x=>x.name===name);row.sha256=await sha256(bMembers.get(name));row.bytes=bMembers.get(name).length;};
  await rehash(index.files,costPath);bMembers.set('delivery-index.json',utf8.encode(JSON.stringify(index)));await rehash(manifest.files,costPath);await rehash(manifest.files,'delivery-index.json');bMembers.set('manifest.json',utf8.encode(JSON.stringify(manifest)));
  await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...bMembers].map(([name,content])=>({name,content})))),/Finish cost stage replay mismatch/);
 }
 for(const [i,v] of pipes.entries()){
  const oldTask=by(before,v.id),newTask=by(after,v.id);assert.equal(oldTask.status,'calculated',JSON.stringify(oldTask.error));assert.equal(newTask.status,'calculated',JSON.stringify(newTask.error));
  const a=oldTask.result.results,b=newTask.result.results,run=v.run+(i===0?f.delta:0),capacity=L=>Math.PI*.2**2/8*(.2/4)**(2/3)*Math.sqrt(v.drop/L)/.013;
  near(a.analysis.capacity.flowM3s,capacity(v.run));near(b.analysis.capacity.flowM3s,capacity(run));near(b.association.runM,run);near(b.association.dropM,v.drop);
  if(i>0){assert.deepEqual(a.analysis.capacity,b.analysis.capacity);assert.deepEqual(a.analysis.operating,b.analysis.operating);assert.equal(a.association.projectSHA256,x.expectedProjectSHA256);assert.equal(b.association.projectSHA256,next.expectedProjectSHA256);near(out.link.comparison.rows.find(r=>r.id===v.id).delta,0);}
  assert.ok(bMembers.has('tasks/'+v.id+'/tables/gravity-drainage-summary.csv'));
 }
 for(const [i,id] of slabIds.entries()){const A=by(before,id),B=by(after,id);assert.equal(A.status,'calculated',JSON.stringify(A.error));assert.equal(B.status,'calculated',JSON.stringify(B.error));const a=A.result.results,b=B.result.results,area=8-hole*(hole+(i===0?f.delta:0));near(a.association.areaM2,8-hole**2);near(b.association.areaM2,area);near(b.analysis.execution.appliedForceN,1000*area);assert.ok(b.analysis.nodes.every(n=>Math.abs(n.deflectionM-1000/2e7)<1e-12));if(i===1){assert.deepEqual(a.analysis,b.analysis);}}
 assert.equal(out.link.after.reviewRecords.find(r=>r.id==='slab-review').status,'stale-record');
 assert.equal(out.link.after.reviewRecords.find(r=>r.id==='drain-review').status,'stale-record');
 const old=by(before,taskId).result.results.conditions[0].roomRows,fresh=by(after,taskId).result.results.conditions[0].roomRows;near(fresh.find(r=>r.spaceId==='R0-0').sensibleW-old.find(r=>r.spaceId==='R0-0').sensibleW,f.delta*f.winHeight*((2-.5)*8+.4*300));assert.deepEqual(fresh.filter(r=>r.spaceId!=='R0-0'),old.filter(r=>r.spaceId!=='R0-0'));
 near(by(after,'finish-R0-0').result.results.combinedFinishBudget.total-by(before,'finish-R0-0').result.results.combinedFinishBudget.total,-50*f.delta*f.winHeight+30*.2*f.delta);
 for(const t of before.tasks.filter(t=>t.id.startsWith('finish-')&&t.id!=='finish-R0-0'))near(by(after,t.id).result.results.combinedFinishBudget.total,t.result.results.combinedFinishBudget.total);
 assert.equal(out.link.after.reviewRecords[0].status,'stale-record');assert.equal(out.after.receipt.engineeringApproved,false);assert.notEqual(out.link.before.ifcSHA256,out.link.after.ifcSHA256);assert.equal(await hashJSON(x.project),x.expectedProjectSHA256);assert.equal(out.linkSHA256,await hashJSON(out.link));
 await assert.rejects(()=>createLinkedStageBudgetRevision(a,{...b,baseline:a.baseline},opts));
 await assert.rejects(()=>receiveStageDelivery(out.before.stage.bytes,{expectedSHA256:out.after.stage.zipSHA256}));
 let missingStage=null;
 if(f.kind==='residential'){
  const m=await save(next,[],w=>{w.tasks.find(t=>t.id==='finish-R0-0').input.wallFinish.edges[0].rates.wall=null;w.tasks.find(t=>t.id===pipes[0].id).input.manningN=null;w.tasks.find(t=>t.id===slabIds[0]).input.model=jointSlabMesh(x.project.bim.elements.find(e=>e.id===slabIds[0]).geometry);});
  missingStage=await createProductionDelivery(m.workspace,{...time,projectBaseline:m.baseline});
  const receipt=await receiveStageDelivery(missingStage.bytes,{expectedSHA256:missingStage.zipSHA256});
  assert.equal(receipt.finishCostStage.selectedTotal,null);assert.ok(receipt.finishCostStage.selectedTotalBlockers.includes('unpriced-lines'));assert.equal(receipt.finishCostStage.wholeProjectBudget,null);
  assert.equal(by(missingStage.report,taskId).resultSHA256,by(after,taskId).resultSHA256);
  assert.equal(by(missingStage.report,slabIds[0]).status,'blocked');assert.equal(by(missingStage.report,slabIds[1]).resultSHA256,by(after,slabIds[1]).resultSHA256);
  assert.equal(by(missingStage.report,pipes[0].id).status,'blocked');for(const v of pipes.slice(1))assert.equal(by(missingStage.report,v.id).resultSHA256,by(after,v.id).resultSHA256);
 }
 if(process.env.TA_FINISH_COST_STAGE_EVIDENCE_DIR){
  const {mkdir,writeFile}=await import('node:fs/promises'),{join}=await import('node:path'),dir=process.env.TA_FINISH_COST_STAGE_EVIDENCE_DIR;
  await mkdir(dir,{recursive:true});
  for(const [label,stage] of [['before',out.before.stage],['after',out.after.stage],...(missingStage?[['missing-price',missingStage]]:[])])await writeFile(join(dir,f.kind+'-'+label+'.zip'),stage.bytes);
 }
 console.log(JSON.stringify({kind:f.kind,stageMembers:[out.before.stage.files.length,out.after.stage.files.length],constructionMembers:[out.link.before.constructionMembers,out.link.after.constructionMembers],windowCostDelta:changed.delta,slabCostDelta,slabAreaBefore:by(before,slabIds[0]).result.results.association.areaM2,slabAreaAfter:by(after,slabIds[0]).result.results.association.areaM2,pipeCostDelta:pipeDelta,pipeCount:pipes.length,pipeBeforeCapacity:by(before,pipes[0].id).result.results.analysis.capacity.flowM3s,pipeAfterCapacity:by(after,pipes[0].id).result.results.analysis.capacity.flowM3s,finishCostDelta:compareStageFinishCosts(costA,costB).selectedDelta,unpriced:out.link.comparison.rows.find(r=>r.id==='unpriced-wall').afterStatus,review:out.link.after.reviewRecords[0].status,finishRooms:costB.rows.length,missingPriceStage:missingStage!==null}));
});

// Native MEP quantity review in the existing task and frozen archive, never an additional budget charge.
for(const f of fixtures)test(f.kind+' native MEP budget task frozen reissue',async()=>{
 const {listRoomMepProductionTools}=await import('../../dist/core/project-tasks/room-mep-production.js');
 assert.equal(listRoomMepProductionTools()[0].inputExample.nativeBudgetConditions,null);
 const x=await fixture(f),run=f.kind==='residential'?3:6,drop=.1,rate=20,pipeId='budget-pipe',unpricedId=x.project.bim.elements[0].id;
 x.project.bim.systems.push({id:'BUDGET-DRAIN',name:'Synthetic drainage quantity scope',discipline:'plumbing',description:S});
 x.project.bim.elements.push({id:pipeId,name:pipeId,category:'pipe',levelId:x.project.levels[0].id,systemId:'BUDGET-DRAIN',geometry:{kind:'segment',start:[1,1,2.3],end:[1+run,1,2.3-drop],section:'circle',diameter:.22,wallThickness:.01}});
 x.project=normalizeBuildingProject(x.project);x.expectedProjectSHA256=await hashJSON(x.project);
 x.nativeBudgetConditions=[{conditionId:'design',items:x.project.bim.elements.map(e=>({objectId:e.id,discipline:e.id===pipeId?'plumbing':'hvac',ownershipSource:S,measurementBasis:e.id===pipeId?'synthetic centreline length':'synthetic equipment count',unitRate:e.id===unpricedId?null:e.id===pipeId?rate:100,priceSource:e.id===unpricedId?'':S,priceDate:e.id===unpricedId?null:'2027-01-01'}))}];
 const original=await hashJSON(x),w=workspace(x),a=await runDesignProduction(w,time),t=a.tasks[0];assert.equal(t.status,'requires-correction',t.error?.message);
 w.reviews=[{id:'budget-review',taskId,role:'checker',reviewer:'Synthetic record',date:time.createdAt,decision:'accepted',resultSHA256:t.resultSHA256,note:'Not formal approval'}];
 const next=structuredClone(x);next.project.bim.elements.find(e=>e.id===pipeId).geometry.end[0]+=f.delta;next.project.revision++;next.project=normalizeBuildingProject(next.project);next.expectedProjectSHA256=await hashJSON(next.project);
 const nw=workspace(next);nw.reviews=structuredClone(w.reviews);const b=await runDesignProduction(nw,time),u=b.tasks[0];assert.equal(u.status,'requires-correction',u.error?.message);assert.equal(b.reviews[0].status,'stale-record');
 const before=await deliver(w),after=await deliver(nw),prefix='tasks/'+taskId+'/room-mep-service/',path=prefix+'native-mep-budget-review.json',csvPath=prefix+'native-mep-budget-quantities.csv',decode=new TextDecoder(),read=(p,n)=>JSON.parse(decode.decode(p.members.get(n)));
 const old=read(before,path),fresh=read(after,path),expectedDelta=rate*(Math.hypot(run+f.delta,drop)-Math.hypot(run,drop));
 for(const [packet,result,model,budget] of [[before,t,x,old],[after,u,next,fresh]]){
  assert.equal(budget.association.projectSHA256,model.expectedProjectSHA256);assert.equal(budget.budget.totalCost,null);assert.equal(budget.engineeringApproved,false);assert.equal(budget.quantityRows.find(r=>r.objectId===unpricedId).cost,null);
  const files=result.result.results.serviceFiles;for(const name of [path,csvPath]){const f=files.find(v=>prefix+v.name===name);assert.deepEqual(packet.members.get(name),utf8.encode(f.content));assert.equal(f.sha256,await sha256(packet.members.get(name)));}
  const index=read(packet,prefix+'room-mep-service-index.json'),entries=index.files.filter(v=>v.scope==='native-mep-budget-review');assert.equal(entries.length,2);assert.ok(entries.every(v=>v.projectSHA256===model.expectedProjectSHA256&&v.sourceInputSHA256===budget.association.inputSHA256));
 }
 near(old.budget.knownCost,rate*Math.hypot(run,drop)+100*(x.project.bim.elements.length-2));near(fresh.budget.knownCost-old.budget.knownCost,expectedDelta);
 assert.deepEqual(old.quantityRows.filter(r=>r.objectId!==pipeId),fresh.quantityRows.filter(r=>r.objectId!==pipeId));const [oldCondition]=t.result.results.conditions,[newCondition]=u.result.results.conditions;assert.notEqual(oldCondition.hvacConditionSource,newCondition.hvacConditionSource);assert.deepEqual(oldCondition.roomRows,newCondition.roomRows);assert.deepEqual(oldCondition.coverage,newCondition.coverage);assert.deepEqual(oldCondition.levels,newCondition.levels);
 await assert.rejects(()=>receiveStageDelivery(before.archive.bytes,{expectedSHA256:after.archive.zipSHA256}));
 const members=new Map(after.members),manifest=read(after,'manifest.json'),index=read(after,'delivery-index.json');
 const replace=async(name,bytes)=>{members.set(name,bytes);for(const rows of [manifest.files,index.files]){const row=rows.find(f=>f.name===name);if(row){row.bytes=bytes.length;row.sha256=await sha256(bytes);}}};
 await replace(path,before.members.get(path));await replace('delivery-index.json',utf8.encode(json(index)));members.set('manifest.json',utf8.encode(json(manifest)));
 await assert.rejects(()=>receiveStageDelivery(createDesignArchive([...members].map(([name,content])=>({name,content})))),/房间机电专业文件复算不符/);
 assert.equal(await hashJSON(x),original);
 console.log(JSON.stringify({kind:f.kind,inventory:fresh.quantityRows.length,unaffected:fresh.quantityRows.length-1,oldCost:old.budget.knownCost,newCost:fresh.budget.knownCost,expectedDelta,files:[before.archive.files.length,after.archive.files.length],unpriced:unpricedId,total:null}));
});
