import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256,utf8} from '../../dist/core/production-data.js';
import {currentFinishBatch,operateCurrentFinishArchive} from '../../dist/core/project-delivery/current-finish-archive.js';
import {createDesignProduction,createProductionTask} from '../../dist/core/design-production.js';
import {createProductionController,rebindCurrentProductionModel} from '../../dist/design-production-ui.js';
import {createDesignArchive} from '../../dist/core/bim-exchange.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
async function archiveResult(archive){
  const members=await readStageDeliveryMembers(archive.bytes);
  return readStageDeliveryJSON(members.get('production-result.json'),'production-result.json');
}
async function checkModelspace(archive,w,h,building,excluded=false){
  const members=await readStageDeliveryMembers(archive.bytes),index=readStageDeliveryJSON(members.get(archive.manifest.modelspace.index),'horizontal modelspace index');
  assert.equal(index.schema,'current-finish-horizontal-drawings/v1');assert.deepEqual(index.association,archive.association);
  assert.equal(await hashJSON(index.sourceBindings),index.sourceBindingsSHA256);
  assert.equal(index.worldUnits,'m');assert.equal(index.drawingUnits,'mm');assert.equal(index.engineeringApproved,false);
  assert.equal(index.plans.length,2);assert.equal(index.quantityRows.length,4);
  for(const plan of index.plans){
    const text=new TextDecoder().decode(members.get(plan.name)),pairs=text.trimEnd().split('\n'),entities=[];let e=null;
    assert.ok(text.includes('$INSUNITS\n70\n4'));
    for(let i=0;i<pairs.length;i+=2){const [k,v]=[pairs[i],pairs[i+1]];if(k==='0'){e=['LINE','TEXT'].includes(v)?{type:v}:null;if(e)entities.push(e);}else if(e)e[k]=v;}
    assert.equal(entities.length,plan.entityCount);
    for(const g of plan.groups){
      const row=index.quantityRows[g.scheduleRowIndex];assert.equal(row.spaceId,g.spaceId);assert.equal(row.role,plan.role);assert.equal(row.levelId,plan.levelId);assert.equal(row.buildingId,plan.buildingId);
      for(let j=0;j<g.verticesM.length;j++){
        const e=entities[g.firstEntityOrdinal+j-1],a=g.verticesM[j],b=g.verticesM[(j+1)%g.verticesM.length];assert.equal(e.type,'LINE');assert.equal(e['8'],g.layer);
        for(const [k,v] of [['10',a[0]],['20',a[1]],['11',b[0]],['21',b[1]]])close(Number(e[k]),v*1000);
      }
      if(g.kind==='room'){
        const x=building.x+(g.spaceId==='R0'?2:2+w+.2),y=building.y+2;
        const expected=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];g.verticesM.forEach((p,i)=>{close(p[0],expected[i][0]);close(p[1],expected[i][1]);});
      }
    }
    for(const r of plan.rooms){
      const deducted=excluded&&r.spaceId==='R0'&&plan.role==='floor'?1:0;
      close(r.grossAreaM2,w*h);close(r.deductionM2,deducted);close(r.netAreaM2,w*h-deducted);
      if(deducted){assert.equal(r.priceStatus,'unpriced');assert.equal(r.amount,null);const g=plan.groups.find(g=>g.spaceId==='R0'&&g.kind==='exclusion');assert.ok(g);assert.deepEqual(JSON.parse(g.exclusionId),['explicit-exclusion','hole-like-id']);}
    }
  }
  return index;
}
async function checkWallElevations(archive,w,h,width,missing=false){
  const members=await readStageDeliveryMembers(archive.bytes),index=readStageDeliveryJSON(members.get(archive.manifest.wallElevations.index),'wall modelspace index');
  assert.equal(index.schema,'current-finish-wall-elevations/v1');assert.deepEqual(index.association,archive.association);
  assert.equal(await hashJSON(index.sourceBindings),index.sourceBindingsSHA256);assert.equal(index.faces.length,8);assert.equal(index.quantityRows.length,24);
  assert.equal(index.engineeringApproved,false);assert.equal(index.drawingUnits,'mm');
  for(const f of index.faces){
    const len=f.edge%2===0?w:h,shared=f.wallId==='S';close(f.lengthM,len);close(f.grossFaceM2,len*2.75);close(f.openingDeductionM2,shared?width:0);close(f.netFaceM2,len*2.75-(shared?width:0));
    const text=new TextDecoder().decode(members.get(f.name)),pairs=text.trimEnd().split('\n'),entities=[];let e=null;
    assert.ok(text.includes('$INSUNITS\n70\n4'));
    for(let i=0;i<pairs.length;i+=2){const [k,v]=[pairs[i],pairs[i+1]];if(k==='0'){e=['LINE','TEXT'].includes(v)?{type:v}:null;if(e)entities.push(e);}else if(e)e[k]=v;}
    assert.equal(entities.length,f.entityCount);
    for(const q of f.rows){const row=index.quantityRows[q.index];assert.equal(row.spaceId,f.spaceId);assert.equal(row.wallId,f.wallId);assert.equal(row.edge,f.edge);assert.equal(row.side,f.side);assert.equal(row.buildingId,f.buildingId);assert.equal(q.drawn,q.role!=='reveal');
      const area={wall:len*2.65-(shared?width:0),skirting:len*.1,reveal:shared?.1*(2+2*width):0}[q.role];close(q.areaM2,area);
      if(missing&&f.spaceId==='R0'&&f.wallId==='W00'&&q.role==='wall'){assert.equal(q.amount,null);assert.equal(q.priceStatus,'unpriced');}else close(q.amount,area*({wall:50,skirting:100,reveal:200}[q.role]));
    }
    for(const p of f.patches){const xy=p.localVerticesM;let signed=0;
      for(let j=0;j<xy.length;j++){const a=xy[j],b=xy[(j+1)%xy.length],line=entities[p.firstEntityOrdinal+j-1];signed+=a[0]*b[1]-a[1]*b[0];assert.equal(line.type,'LINE');assert.equal(line['8'],p.layer);for(const [k,v] of [['10',a[0]],['20',a[1]],['11',b[0]],['21',b[1]]])close(Number(line[k]),v*1000);const world=p.worldVerticesM[j];close(world[0],f.originWorldM[0]+a[0]*f.axisWorldXY[0]);close(world[1],f.originWorldM[1]+a[0]*f.axisWorldXY[1]);close(world[2],f.originWorldM[2]+a[1]);}
      close(Math.abs(signed)/2,p.areaM2);
    }
  }
  return index;
}
async function checkReveal(archive,width){
  const members=await readStageDeliveryMembers(archive.bytes),index=readStageDeliveryJSON(members.get(archive.manifest.revealDevelopments.index),'reveal index');
  assert.equal(index.schema,'current-finish-reveal-developments/v1');assert.deepEqual(index.association,archive.association);
  assert.equal(await hashJSON(index.sourceBindings),index.sourceBindingsSHA256);assert.equal(index.patches.length,8);assert.equal(index.quantityRows.length,8);
  const groups=new Map();
  for(const p of index.patches){
    const row=index.quantityRows.find(r=>r.index===p.scheduleRowIndex);assert.ok(row);for(const k of ['levelId','spaceId','wallId','side','edge','buildingId'])assert.equal(p[k],row[k]);assert.ok(row.sourceObjectIds.includes(p.openingId));
    assert.equal(p.openingId,'F');assert.equal(p.wallId,'S');close(p.areaM2,['start','end'].includes(p.openingEdge)?.1:.1*width);
    const text=new TextDecoder().decode(members.get(p.name)),pairs=text.trimEnd().split('\n'),entities=[];let e=null;assert.ok(text.includes('$INSUNITS\n70\n4'));
    for(let i=0;i<pairs.length;i+=2){const [k,v]=[pairs[i],pairs[i+1]];if(k==='0'){e=v==='LINE'?{}:null;if(e)entities.push(e);}else if(e)e[k]=v;}
    assert.equal(entities.length,p.localVerticesM.length);
    for(let j=0;j<entities.length;j++){const a=p.localVerticesM[j],b=p.localVerticesM[(j+1)%entities.length];for(const [k,v] of [['10',a[0]],['20',a[1]],['11',b[0]],['21',b[1]]])close(Number(entities[j][k]),v*1000);for(let k=0;k<3;k++)close(p.worldVerticesM[j][k],p.originWorldM[k]+a[0]*p.axisAWorld[k]+a[1]*p.axisBWorld[k]);}
    groups.set(row.index,(groups.get(row.index)??0)+p.areaM2);
  }
  for(const r of index.quantityRows)close(groups.get(r.index)??0,r.areaM2);
  return index;
}
function quantityRows(result,w,h,width,missing=false){
  const rows=new Map();
  for(const {spaceId,result:room} of result.rooms){
    const r=room.results;
    for(const q of r.lines){
      const key=JSON.stringify([spaceId,'horizontal',q.surface]);
      assert.ok(!rows.has(key));close(q.areaM2,w*h);close(q.amount,w*h*(q.surface==='floor'?80:100));rows.set(key,[q.areaM2,q.amount]);
    }
    for(const q of r.wallFinish.quantities){
      const key=JSON.stringify([spaceId,q.wallId,q.role]),length=q.edgeIndex%2===0?w:h,shared=q.wallId==='S';
      const area={wall:length*2.65-(shared?width:0),skirting:length*.1,reveal:shared?.1*(2+2*width):0}[q.role];
      assert.ok(!rows.has(key));close(q.areaM2,area);
      if(missing&&spaceId==='R0'&&q.wallId==='W00'&&q.role==='wall'){assert.equal(q.rate,null);assert.equal(q.amount,null);}
      else close(q.amount,area*({wall:50,skirting:100,reveal:200}[q.role]));
      rows.set(key,[q.areaM2,q.amount]);
    }
  }
  assert.equal(rows.size,28);return rows;
}
function checkRevisionRows(before,after,missing,w,h,width){
  const a=quantityRows(before,w,h,width),b=quantityRows(after,w,h,width+.2),c=quantityRows(missing,w,h,width+.2,true);
  assert.deepEqual([...a.keys()],[...b.keys()]);assert.deepEqual([...b.keys()],[...c.keys()]);
  let changed=0,unchanged=0,missingCount=0;
  for(const [key,[area,amount]] of a){
    const [space,object,role]=JSON.parse(key),[nextArea,nextAmount]=b.get(key),[missingArea,missingAmount]=c.get(key);
    if(object==='S'&&(role==='wall'||role==='reveal')){close(nextArea-area,role==='wall'?-.2:.04);close(nextAmount-amount,role==='wall'?-10:8);changed++;}
    else{close(nextArea,area);close(nextAmount,amount);unchanged++;}
    close(missingArea,nextArea);
    if(space==='R0'&&object==='W00'&&role==='wall'){assert.equal(missingAmount,null);missingCount++;}else close(missingAmount,nextAmount);
  }
  assert.equal(changed,4);assert.equal(unchanged,24);assert.equal(missingCount,1);
}
const source='synthetic independent shared finish',q=value=>({value,source,region:'synthetic',date:'2026-12-28'});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`),add=(collection,value)=>({op:'add',collection,value});
const face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:q(value)});
for(const c of [{name:'office',levels:3,w:5,h:6,win:.9},{name:'warehouse',levels:4,w:8,h:9,win:1.7},{name:'residential',levels:2,w:4,h:5,win:1.2}])test('current saved finish archive '+c.name,async()=>{
  let p=createBimProject({id:'P-'+c.name,name:c.name,width:40,depth:40,floorCount:c.levels});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();p.brief.use=c.name;
  const B=p.buildings[0].id,L=p.levels.at(-1).id,cmd=[],x=2,y=2,w=c.w,h=c.h,s=x+w+.2;
  const rings=[[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],[[s,y],[s+w,y],[s+w,y+h],[s,y+h]]];
  const selections=[];
  function wall(id,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy),u=[dx/l,dy/l],n=[-u[1],u[0]],pt=(v,t)=>({x:v[0]+t*u[0]-.1*n[0],y:v[1]+t*u[1]-.1*n[1]});cmd.push(add('nodes',{id:id+'a',buildingId:B,...pt(a,id==='S'?-.3:0)}),add('nodes',{id:id+'b',buildingId:B,...pt(b,id==='S'?.3:0)}),add('walls',{id,levelId:L,startNodeId:id+'a',endNodeId:id+'b',heightMode:'fixed',height:3,thickness:.2,kind:'external'}));}
  for(let r=0;r<2;r++){
    const ring=rings[r],edges=[];
    for(let i=0;i<4;i++){
      const shared=(r===0&&i===1)||(r===1&&i===3),id=shared?'S':'W'+r+i;
      if(!(r===1&&shared))wall(id,ring[i],ring[(i+1)%4]);
      edges.push({edgeIndex:i,wallId:id,side:r===1&&shared?'right':'left',skirtingHeightM:.1,revealDetails:shared?[{openingId:'F',depthM:{start:.1,end:.1,head:.1,sill:.1},source}]:[],measurementSource:source,rates:{wall:q(50),skirting:q(100),reveal:q(200)}});
    }
    selections.push(edges);cmd.push(add('rooms',{id:'R'+r,levelId:L,kind:c.name==='residential'?'residential':c.name==='office'?'office':'storage',name:c.name,profile:ring,holes:[]}));
  }
  cmd.push(add('openings',{id:'F',wallId:'S',kind:'window',anchor:'start',offset:1.3,width:c.win,height:1,sill:1}));
  p=applyAuthoringCommands(normalizeBuildingProject(p),cmd);
  async function request(project){const common={expectedRevision:project.revision,expectedProjectSHA256:await hashJSON(project),currency:'CNY'};return {project,...common,rooms:selections.map((edges,i)=>({horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:'R'+i,floor:face(.05,80),ceiling:face(2.8,100),requiredClearHeightM:2.5,clearHeightSource:source}]},wallFinish:{...common,spaceId:'R'+i,bottomM:.05,topM:2.8,edges}}))};}
  const expected=width=>2*(w*h*180+50*(2*(w+h)*2.65-width)+100*2*(w+h)*.1+200*.1*(2+2*width));
  async function fixture(project,missing=false,exclusion=false){
    const req=await request(project);if(missing)req.rooms[0].wallFinish.edges[0].rates.wall=null;
    if(exclusion){const floor=req.rooms[0].horizontalFinish.selections[0].floor;floor.exclusions=[{id:'hole-like-id',x:1,y:1,width:1,depth:1,source}];floor.rate=null;}
    const workspace=createDesignProduction({project});workspace.tasks=req.rooms.map((r,i)=>({...createProductionTask('interiors.finishes',{taskId:'finish-'+i,project}),spaceIds:[r.wallFinish.spaceId],input:{project:null,...r},basis:{status:'provisional',source}}));
    const controller=createProductionController();controller.load(workspace);
    const now='2026-12-28T00:00:00.000Z',platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'platform-'+c.name,name:c.name,stage:'design',revision:1,createdAt:now,updatedAt:now,aliases:[{kind:'building',id:'doc-'+c.name,scope:'local'}]};
    const raw=JSON.stringify(project),buildingRecord={id:'doc-'+c.name,revision:1,project,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
    const snapshot={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision:1,createdAt:now,updatedAt:now,source:{page:'design-production'},migrationKey:null,payload:controller.session()};
    const b=JSON.stringify(snapshot),productionRecord={...snapshot,sha256:await sha256(b),bytes:utf8.encode(b).length};
    const records={platformProject,selectedBuildingId:buildingRecord.id,buildingRecord,productionRecord,intake:null};
    const readCurrent=async()=>structuredClone(records),taskIds=['finish-0','finish-1'];
    return {controller,records,readCurrent,taskIds,run:opts=>operateCurrentFinishArchive(controller,{taskIds,readCurrent,...opts})};
  }
  const f=await fixture(p),original=await hashJSON(f.controller.session()),a=await f.run();close(a.manifest.selectedTotal,expected(c.win));
  const oldPlans=await checkModelspace(a,w,h,p.buildings[0]);
  const oldWalls=await checkWallElevations(a,w,h,c.win);
  const extra=await (await fixture(p,false,true)).run();await checkModelspace(extra,w,h,p.buildings[0],true);assert.equal(extra.manifest.selectedTotal,null);
  const {bytes,...issue}=a,receipt=await f.run({receive:{bytes,sha256:a.archiveSHA256,issue}});assert.equal(receipt.verifiedFileCount,a.manifest.files.length+1);assert.equal(receipt.engineeringApproved,false);assert.equal(receipt.replayedCurrentInput,true);
  assert.equal(await hashJSON(f.controller.session()),original);
  // A separately pinned digest establishes byte identity, not calculation correctness.
  // Repack internally consistent but altered results to test the current-input replay gate.
  const repack=async mutate=>{
    const members=await readStageDeliveryMembers(bytes),manifest=readStageDeliveryJSON(members.get('manifest.json'),'manifest.json');
    members.delete('manifest.json');await mutate(members,manifest);
    manifest.files=manifest.files.filter(row=>members.has(row.name));
    for(const row of manifest.files)row.sha256=await sha256(members.get(row.name));
    const altered=createDesignArchive([...members].map(([name,content])=>({name,content})).concat({name:'manifest.json',content:JSON.stringify(manifest,null,2)+'\n'}));
    const digest=await sha256(altered);
    return {bytes:altered,sha256:digest,issue:{...issue,archiveSHA256:digest}};
  };
  for(const mutate of [
    async (_m,manifest)=>{manifest.selectedTotal+=1;},
    async (m,manifest)=>{const path=manifest.sheets[0].dxf,lines=new TextDecoder().decode(m.get(path)).split('\n');const i=lines.findIndex((v,j)=>j%2===0&&v==='10');assert.ok(i>=0&&Number.isFinite(Number(lines[i+1])));lines[i+1]=String(Number(lines[i+1])+10);m.set(path,utf8.encode(lines.join('\n')));},
    async (m)=>{const value=readStageDeliveryJSON(m.get('production-result.json'),'production-result.json');value.knownSubtotal+=1;m.set('production-result.json',utf8.encode(JSON.stringify(value)));},
    async (m,manifest)=>{m.delete(manifest.sheets[0].dxf);manifest.sheets.shift();},
    async (m,manifest)=>{const path=manifest.modelspace.plans[0].name,lines=new TextDecoder().decode(m.get(path)).split('\n');const i=lines.findIndex((v,j)=>j%2===0&&v==='10');assert.ok(i>=0);lines[i+1]=String(Number(lines[i+1])+10);m.set(path,utf8.encode(lines.join('\n')));},
    async (m,manifest)=>{const path=manifest.revealDevelopments.patches[0].name,lines=new TextDecoder().decode(m.get(path)).split('\n');const i=lines.findIndex((v,j)=>j%2===0&&v==='10');assert.ok(i>=0);lines[i+1]=String(Number(lines[i+1])+10);m.set(path,utf8.encode(lines.join('\n')));},
    async (m,manifest)=>{const path=manifest.wallElevations.faces[0].name,lines=new TextDecoder().decode(m.get(path)).split('\n');const i=lines.findIndex((v,j)=>j%2===0&&v==='10');assert.ok(i>=0);lines[i+1]=String(Number(lines[i+1])+10);m.set(path,utf8.encode(lines.join('\n')));}
  ]){
    const altered=await repack(mutate);assert.notEqual(altered.sha256,a.archiveSHA256);
    await assert.rejects(f.run({receive:altered}),/重算成果不一致/);
    await assert.rejects(f.run({receive:{...altered,sha256:a.archiveSHA256,issue}}),/digest mismatch/);
  }
  assert.equal(await hashJSON(f.controller.session()),original);

  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.win+.2}}],{expectedRevision:p.revision});
  const g=await fixture(changed),b=await g.run();close(b.manifest.selectedTotal-a.manifest.selectedTotal,-4);
  const newPlans=await checkModelspace(b,w,h,p.buildings[0]);assert.deepEqual(newPlans.plans.map(p=>p.groups),oldPlans.plans.map(p=>p.groups));
  await assert.rejects(g.run({receive:{bytes,sha256:a.archiveSHA256,issue}}),/发布记录/);
  const newWalls=await checkWallElevations(b,w,h,c.win+.2);
  const oldReveal=await checkReveal(a,c.win),newReveal=await checkReveal(b,c.win+.2);
  for(const p of oldReveal.patches){const n=newReveal.patches.find(q=>q.spaceId===p.spaceId&&q.openingEdge===p.openingEdge);assert.ok(n);close(n.areaM2-p.areaM2,['start','end'].includes(p.openingEdge)?0:.02);}
  for(const f of oldWalls.faces){const next=newWalls.faces.find(n=>n.spaceId===f.spaceId&&n.wallId===f.wallId&&n.edge===f.edge);assert.ok(next);if(f.wallId!=='S')assert.deepEqual(next.patches,f.patches);else close(next.openingDeductionM2-f.openingDeductionM2,.2);}
  const missing=await (await fixture(changed,true)).run();await checkWallElevations(missing,w,h,c.win+.2,true);await checkReveal(missing,c.win+.2);assert.equal(missing.manifest.selectedTotal,null);assert.ok(missing.manifest.knownSubtotal<b.manifest.selectedTotal);
  checkRevisionRows(await archiveResult(a),await archiveResult(b),await archiveResult(missing),w,h,c.win);
  await assert.rejects(f.run({taskIds:['finish-0','finish-0']}),/唯一/);
  await assert.rejects(f.run({receive:{bytes,sha256:a.archiveSHA256,issue:{...issue,baseline:{...issue.baseline,project:{...issue.baseline.project,id:'foreign'}}}}}),/发布记录/);
  const stale=f.controller.state().workspace;stale.tasks[0].input.horizontalFinish.expectedRevision++;await assert.rejects(currentFinishBatch(stale,f.taskIds),/模型已变化/);
  let reads=0;await assert.rejects(f.run({readCurrent:async()=>{const r=await f.readCurrent();if(++reads===2)r.platformProject.revision++;return r;}}),/已变化/);
  await assert.rejects(f.run({receive:{bytes,sha256:'0'.repeat(64),issue}}),/发布记录/);
  // Keep the original workbench and task identities through the actual window edit.
  const live=f.controller,runOptions={createdAt:'2026-12-28T00:00:00.000Z'};
  const task=(report,id)=>report.tasks.find(t=>t.id===id);
  live.edit(ws=>ws.tasks.push(createProductionTask('plumbing.pump-input-power',{taskId:'independent-pump',example:true})));
  const oldReport=(await live.run(runOptions)).report;
  for(const id of [...f.taskIds,'independent-pump'])assert.equal(task(oldReport,id).status,'calculated',JSON.stringify(task(oldReport,id).error));
  const review=(id,report,tag,decision='accepted')=>({id:tag+'-'+id,taskId:id,role:'checker',reviewer:'synthetic regression witness',date:runOptions.createdAt,decision,resultSHA256:task(report,id).resultSHA256,note:'test record only; no actual signoff'});
  live.edit(ws=>ws.reviews.push(...[...f.taskIds,'independent-pump'].map(id=>review(id,oldReport,'before'))));
  const oldReviewReport=(await live.run(runOptions)).report;assert.ok(oldReviewReport.reviews.every(r=>r.status==='current-record'&&!r.professionalSignoff));
  const oldSession=structuredClone(live.session()),oldModelSHA=await hashJSON(p),freshRecord={...g.records.buildingRecord,revision:2};
  const rebindArgs={readSelection:()=>({projectId:g.records.platformProject.id,buildingDocumentId:freshRecord.id}),loadProjectModel:async()=>freshRecord};
  const impact=(await rebindCurrentProductionModel(live,{...rebindArgs,previewOnly:true}));
  assert.ok(impact.impact.changes.some(v=>v.id==='F'&&v.kind==='modified'));
  await rebindCurrentProductionModel(live,{...rebindArgs,taskIds:f.taskIds,reviewedPreview:impact});
  const pending=(await live.run(runOptions)).report;
  // Rebinding never silently re-authorizes old room conditions.
  for(const id of f.taskIds)assert.equal(task(pending,id).status,'blocked');
  assert.ok(pending.reviews.filter(r=>f.taskIds.includes(r.taskId)).every(r=>r.status==='stale-record'));
  assert.equal(pending.reviews.find(r=>r.taskId==='independent-pump').status,'current-record');
  // Explicitly supply reviewed successor inputs from the same controlled model.
  live.edit(ws=>{for(const id of f.taskIds){const t=ws.tasks.find(t=>t.id===id),next=g.controller.state().workspace.tasks.find(t=>t.id===id);t.input=structuredClone(next.input);t.basis=structuredClone(next.basis);}});
  const revised=(await live.run(runOptions)).report;
  for(const id of f.taskIds){assert.equal(task(revised,id).status,'calculated',JSON.stringify(task(revised,id).error));assert.notEqual(task(revised,id).resultSHA256,task(oldReport,id).resultSHA256);}
  assert.equal(task(revised,'independent-pump').resultSHA256,task(oldReport,'independent-pump').resultSHA256);
  assert.equal(await hashJSON(p),oldModelSHA);assert.deepEqual(live.state().workspace.reviews,oldSession.workspace.reviews);
  live.edit(ws=>ws.reviews.push(...f.taskIds.map(id=>review(id,revised,'resubmitted','changes-requested'))));
  const submitted=(await live.run(runOptions)).report;
  assert.equal(submitted.reviews.filter(r=>r.status==='stale-record').length,2);
  assert.equal(submitted.reviews.filter(r=>r.status==='current-record'&&r.decision==='changes-requested').length,2);
  assert.ok(submitted.reviews.every(r=>!r.professionalSignoff&&!r.identityVerified));assert.equal(submitted.summary.professionalSignoff,false);
  // Reopen the successor session and receive the reissued archive on that exact saved baseline.
  const reopened=createProductionController();reopened.restore(JSON.parse(JSON.stringify(live.session())));
  const reopenedReport=(await reopened.run(runOptions)).report;assert.deepEqual(reopenedReport.reviews,submitted.reviews);
  const saved=structuredClone(g.records);saved.buildingRecord=freshRecord;saved.platformProject.revision=2;
  const {sha256:discardSHA,bytes:discardBytes,...savedProduction}=saved.productionRecord;
  savedProduction.revision=2;savedProduction.payload=reopened.session();const serialized=JSON.stringify(savedProduction);
  saved.productionRecord={...savedProduction,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
  const replay=opts=>operateCurrentFinishArchive(reopened,{taskIds:f.taskIds,readCurrent:async()=>structuredClone(saved),...opts});
  const reissued=await replay();close(reissued.manifest.selectedTotal,b.manifest.selectedTotal);
  assert.equal(reissued.baseline.model.revision,2);assert.equal(reissued.baseline.production.revision,2);
  assert.equal(reissued.baseline.production.workspaceSHA256,await hashJSON(reopened.session().workspace));
  await assert.rejects(replay({receive:{bytes,sha256:a.archiveSHA256,issue}}),/发布记录/);
  await checkReveal(reissued,c.win+.2);
  const {bytes:successorBytes,...successorIssue}=reissued;
  const successorReceipt=await replay({receive:{bytes:successorBytes,sha256:reissued.archiveSHA256,issue:successorIssue}});
  assert.equal(successorReceipt.verifiedFileCount,reissued.manifest.files.length+1);assert.equal(successorReceipt.engineeringApproved,false);assert.equal(successorReceipt.replayedCurrentInput,true);

  console.log(JSON.stringify({case:c.name,before:a.manifest.selectedTotal,after:b.manifest.selectedTotal,missing:missing.manifest.knownSubtotal,verifiedFiles:receipt.verifiedFileCount,modelspacePlans:oldPlans.plans.length,modelspaceLineCount:oldPlans.plans.reduce((n,p)=>n+p.groups.reduce((k,g)=>k+g.verticesM.length,0),0),wallElevations:oldWalls.faces.length,wallRows:oldWalls.quantityRows.length,staleReviewRecords:2,newReviewRequests:2,unrelatedReviewCurrent:true}));
});
