/** Professional handoff for the existing production ZIP receiver.
 * Does not modify either source archive, register a shared schema, or approve work.
 * Use the current production delivery objects and independently pinned ZIP digests.
 */
import {canonicalJSON,hashJSON,sha256,utf8,json,csv,validateFileNames} from '../production-data.js';
import {createDesignArchive} from '../bim-exchange.js';
import {compareWindowFinishRevision} from './window-finish-revision.js';
import {createWindowFinishSheets} from './window-finish-sheets.js';
import {buildRoomOpeningDelivery} from '../hvac/room-opening-delivery.js';
const need=(v,why)=>{if(!v)throw new RangeError('Window finish archive: '+why);};
const prefix='room-coordination/';
const outputPrefix=prefix+'window-finish/';
const validHash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const same=(a,b)=>canonicalJSON(a)===canonicalJSON(b);
const bytes=v=>typeof v==='string'?utf8.encode(v):v;
const equalBytes=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
// The index enumerates selected diagnostic rooms, not the building inventory.
function coordinationScope(index,request){
  need(index.stage==='review-only'&&index.wholeBuildingVerified===false&&index.engineeringApproved===false&&index.readyForConstruction===false,'coordination scope is not review-only');
  need(Array.isArray(index.rooms)&&index.rooms.length>0&&Array.isArray(request.mechanical?.rooms)&&request.mechanical.expectedProjectSHA256===index.projectSHA256,'missing declared room scope');
  const selected=index.rooms.map(r=>{
    need(typeof r?.spaceId==='string'&&r.spaceId.trim()&&typeof r.levelId==='string'&&r.levelId.trim(),'invalid selected room identity');
    return {spaceId:r.spaceId,levelId:r.levelId};
  });
  const ids=selected.map(r=>r.spaceId);
  need(new Set(ids).size===ids.length&&same(ids,request.mechanical.rooms.map(r=>r?.spaceId)),'request and index room scope mismatch');
  return {kind:'selected-room-coordination',selectedRooms:selected,wholeBuildingVerified:false};
}
async function verifiedArchive(delivery,expectedZIP,expectedCoordination,coordination){
  need(validHash(expectedZIP)&&delivery?.zipSHA256===expectedZIP&&delivery.bytes instanceof Uint8Array,'missing or foreign ZIP pin');
  need(await sha256(delivery.bytes)===expectedZIP,'ZIP digest mismatch');
  const files=delivery.files,m=delivery.manifest;
  need(Array.isArray(files)&&m?.format==='tensorarchitect-production-delivery'&&m.schemaVersion===1&&m.engineeringApproved===false&&m.readyForConstruction===false&&Array.isArray(m.files),'invalid production manifest');
  validateFileNames(files);validateFileNames(m.files);
  const actual=new Map(files.map(f=>[f.name,f]));
  need(actual.size===m.files.length+1&&actual.has('manifest.json')&&!m.files.some(f=>f.name==='manifest.json')&&!files.some(f=>f.name.startsWith(outputPrefix)),'manifest inventory mismatch or supplement already present');
  const manifestFile=actual.get('manifest.json');
  need(typeof manifestFile.content==='string'&&same(JSON.parse(manifestFile.content),m),'manifest bytes mismatch');
  for(const f of m.files){
    const a=actual.get(f.name),body=a&&bytes(a.content);
    need(body instanceof Uint8Array&&a.mime===f.mime&&body.length===f.bytes&&await sha256(body)===f.sha256,'file digest or inventory mismatch '+f.name);
  }
  // The shared writer uses deterministic STORE; compare exact archive bytes,
  // not merely a detached manifest or a ZIP filename found as a substring.
  need(equalBytes(createDesignArchive(files),delivery.bytes),'ZIP differs from verified file inventory');
  const read=name=>{const f=actual.get(prefix+name);need(f&&typeof f.content==='string','missing coordination file '+name);return JSON.parse(f.content);};
  const index=read('index.json'),request=read('request.json');
  need(validHash(expectedCoordination)&&await hashJSON(index)===expectedCoordination&&same(index,coordination)&&same(delivery.roomCoordination,index),'stale coordination index');
  need(validHash(index.workspaceSHA256)&&index.workspaceSHA256===m.workspaceSHA256&&request.expectedWorkspaceSHA256===index.workspaceSHA256&&await hashJSON(request)===index.requestSHA256,'stale coordination request or workspace');
  // A fresh ZIP digest proves the inventory, not that the archived editable
  // workspace is the model whose coordination index was independently pinned.
  const workspaceFile=actual.get('design-production.json');
  need(workspaceFile?.mime==='application/json'&&typeof workspaceFile.content==='string','missing archived workspace');
  const workspace=JSON.parse(workspaceFile.content);
  need(await hashJSON(workspace)===index.workspaceSHA256,'archived workspace digest mismatch');
  const project=workspace?.project;
  need(project&&project.id===index.projectId&&project.revision===index.projectRevision&&
    await hashJSON(project)===index.projectSHA256,'archived project differs from coordination');
  const scope=coordinationScope(index,request);
  for(const name of ['structure.json','mechanical.json','equipment.csv',...index.rooms.flatMap((_,i)=>['room-'+(i+1)+'/plan.svg','room-'+(i+1)+'/system.svg'])])need(actual.has(prefix+name),'missing coordination file '+name);
  return {zipSHA256:expectedZIP,manifestSHA256:await sha256(manifestFile.content),coordinationSHA256:expectedCoordination,coordinationFileSHA256:await sha256(actual.get(prefix+'index.json').content),workspaceSHA256:index.workspaceSHA256,projectSHA256:index.projectSHA256,projectRevision:index.projectRevision,scope,derivedFiles:{state:'not-replayed',files:[]}};
}
// The independently pinned index already names the discipline receipts. A
// freshly repacked ZIP must not substitute old calculation payloads for them.
async function verifyDisciplineReceipts(delivery,index,project){
  const read=name=>{const f=delivery.files.find(x=>x.name===prefix+name);need(f?.mime==='application/json'&&typeof f.content==='string','invalid discipline file '+name);return JSON.parse(f.content);};
  const request=read('request.json'),structure=read('structure.json'),mechanical=read('mechanical.json');
  const {reviewSHA256,...review}=structure;
  need(validHash(index.structuralReviewSHA256)&&reviewSHA256===index.structuralReviewSHA256&&
    await hashJSON(review)===reviewSHA256,'structural receipt digest mismatch');
  need(structure.format==='tensorarchitect-building-structural-review'&&structure.schemaVersion===1&&
    structure.project?.id===index.projectId&&structure.project.revision===index.projectRevision&&
    structure.project.sha256===index.projectSHA256&&structure.stage===index.structuralStage&&same(structure.coverage,index.coverage)&&
    structure.packetSHA256===await hashJSON(request.structuralPacket??{})&&structure.wholeBuildingVerified===false&&
    structure.engineeringApproved===false&&structure.readyForConstruction===false,'structural receipt association mismatch');
  const association=mechanical.association,expectedInput=await hashJSON({...request.mechanical,project});
  need(mechanical.schema==='tensorarchitect.room-opening-delivery/1'&&mechanical.engineeringApproved===false&&mechanical.readyForConstruction===false&&
    association?.projectId===index.projectId&&association.revision===index.projectRevision&&association.projectSHA256===index.projectSHA256&&
    validHash(index.mechanicalInputSHA256)&&association.inputSHA256===index.mechanicalInputSHA256&&association.inputSHA256===expectedInput&&
    same(mechanical.condition,request.mechanical.condition??null)&&same(mechanical.parameters,request.mechanical.rooms),'mechanical receipt association mismatch');
  need(Array.isArray(mechanical.rooms)&&mechanical.rooms.length===index.rooms.length,'mechanical receipt room scope mismatch');
  for(const [i,row] of mechanical.rooms.entries()){
    const {dependencySHA256,...room}=row,selected=index.rooms[i];
    need(validHash(selected.mechanicalDependencySHA256)&&dependencySHA256===selected.mechanicalDependencySHA256&&
      await hashJSON({condition:mechanical.condition,parameters:mechanical.parameters[i],room})===dependencySHA256,'mechanical room receipt digest mismatch');
    need(row.spaceId===selected.spaceId&&row.levelId===selected.levelId&&row.areaM2===selected.areaM2&&
      row.geometryStatus===selected.geometryStatus&&same(row.wallBinding,selected.wallBinding)&&
      row.sensibleW===selected.sensibleW&&row.requiredFlowM3S===selected.requiredFlowM3S&&
      Array.isArray(row.issues)&&row.issues.length===selected.mechanicalIssueCount,'mechanical room receipt association mismatch');
  }
  return {structuralReviewSHA256:reviewSHA256,mechanicalInputSHA256:expectedInput,
    mechanicalRoomDependencies:index.rooms.map(r=>({spaceId:r.spaceId,levelId:r.levelId,sha256:r.mechanicalDependencySHA256}))};
}
// The request and editable project have already been checked against the
// independently retained coordination pin. Reuse the producer, rather than
// trusting a refreshed ZIP/manifest or the stamps printed on stale sheets.
function checkedDerivedRoomFiles(delivery,index,replayed){
  need(replayed?.association?.projectId===index.projectId&&replayed.association.revision===index.projectRevision&&
    replayed.association.projectSHA256===index.projectSHA256&&
    replayed.association.inputSHA256===index.mechanicalInputSHA256,'derived replay association mismatch');
  need(Array.isArray(replayed.sheets)&&replayed.sheets.length===index.rooms.length,'derived replay room scope mismatch');
  const expected=[
    {name:prefix+'mechanical.json',mime:'application/json',content:replayed.calculationJSON},
    {name:prefix+'equipment.csv',mime:'text/csv',content:replayed.equipmentCSV}
  ];
  for(const [i,sheet] of replayed.sheets.entries()){
    const room=index.rooms[i],folder=prefix+'room-'+(i+1)+'/';
    need(sheet.spaceId===room.spaceId&&sheet.levelId===room.levelId,'derived replay sheet association mismatch');
    expected.push({name:folder+'plan.svg',mime:'image/svg+xml',content:sheet.planSVG},
      {name:folder+'system.svg',mime:'image/svg+xml',content:sheet.systemSVG});
  }
  const base=new Set(['request.json','index.json','structure.json'].map(n=>prefix+n));
  const actual=delivery.files.filter(f=>f.name.startsWith(prefix)&&!base.has(f.name));
  need(actual.length===expected.length&&new Set(actual.map(f=>f.name)).size===expected.length,'derived room file inventory mismatch');
  const map=new Map(actual.map(f=>[f.name,f]));
  for(const f of expected){
    const a=map.get(f.name);
    need(typeof f.content==='string'&&f.content.length>0&&a?.mime===f.mime&&
      a.content===f.content,'derived room file differs from producer replay '+f.name);
  }
  return expected;
}
async function replayDerivedRoomFiles(delivery,index,project){
  const request=JSON.parse(delivery.files.find(f=>f.name===prefix+'request.json').content);
  const replayed=await buildRoomOpeningDelivery({...request.mechanical,project});
  const files=checkedDerivedRoomFiles(delivery,index,replayed);
  return {state:'producer-replayed-exact-bytes',projectSHA256:index.projectSHA256,
    inputSHA256:index.mechanicalInputSHA256,
    files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,
      bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})))};
}

/** Recompute the existing finish result from the same two independently verified
 * archives. Return file descriptors for integration-owned archive registration.
 * All quantities, prices, gaps and status are preserved from the production result.
 */
async function buildFinishDelivery(input,{before,after,expectedBeforeZIP,expectedAfterZIP},replayDerived){
  need(expectedBeforeZIP!==expectedAfterZIP,'distinct revision archives required');
  const b=await verifiedArchive(before,expectedBeforeZIP,input.expectedBeforeCoordinationSHA256,input.beforeCoordination);
  const a=await verifiedArchive(after,expectedAfterZIP,input.expectedAfterCoordinationSHA256,input.afterCoordination);
  need(same(b.scope,a.scope),'changed coordination room scope');
  // Use the actual verified editable projects; compareWindowFinishRevision also
  // checks these supplied projects against the same independent index pins.
  need(await hashJSON(input.beforeProject)===b.projectSHA256&&await hashJSON(input.afterProject)===a.projectSHA256,'foreign finish input project');
  b.disciplineReceipts=await verifyDisciplineReceipts(before,input.beforeCoordination,input.beforeProject);
  a.disciplineReceipts=await verifyDisciplineReceipts(after,input.afterCoordination,input.afterProject);
  if(replayDerived){
    b.derivedFiles=await replayDerivedRoomFiles(before,input.beforeCoordination,input.beforeProject);
    a.derivedFiles=await replayDerivedRoomFiles(after,input.afterCoordination,input.afterProject);
  }
  const revision=await compareWindowFinishRevision(input);
  need(revision.before.projectSHA256===b.projectSHA256&&revision.after.projectSHA256===a.projectSHA256&&revision.candidateOnly===true&&revision.engineeringApproved===false&&revision.readyForConstruction===false,'foreign finish result');
  const scope={kind:'single-window-host-wall-finish',projectId:revision.projectId,levelId:revision.levelId,roomId:revision.roomId,wallId:revision.wallId,openingId:revision.openingId,wholeBuildingVerified:false};
  need(b.scope.selectedRooms.some(r=>r.spaceId===scope.roomId&&r.levelId===scope.levelId),'finish outside selected room scope');
  // A detached table must carry the same narrow scope and quantity gate as JSON.
  const gate=row=>({state:row.metering.state,confirmationBlocked:row.metering.confirmationBlocked,reviewSHA256:row.metering.reviewSHA256??null,reasons:row.metering.reasons});
  const quantityGate={before:gate(revision.before),after:gate(revision.after)};
  if(quantityGate.before.confirmationBlocked||quantityGate.after.confirmationBlocked)
    need(revision.quantities.every(q=>q.amountDelta===null)&&revision.budget.totalDelta===null,'unresolved quantity cannot yield confirmed delta');
  const files=[
    {name:outputPrefix+'revision.json',mime:'application/json',content:json(revision)},
    {name:outputPrefix+'quantities.csv',mime:'text/csv',content:csv([['role','unit','before','after','delta','candidate_amount_delta','confirmed_subset_amount_delta','scope','project_id','level_id','room_id','wall_id','opening_id','before_source_sha256','after_source_sha256','before_metering_state','after_metering_state','before_confirmation_blocked','after_confirmation_blocked','before_metering_sha256','after_metering_sha256','candidate_only','whole_building_verified','engineering_approved'],...revision.quantities.map(q=>[q.role,q.unit,q.beforeM2,q.afterM2,q.deltaM2,q.candidateAmountDelta,q.amountDelta,scope.kind,scope.projectId,scope.levelId,scope.roomId,scope.wallId,scope.openingId,revision.before.sourceSHA256,revision.after.sourceSHA256,quantityGate.before.state,quantityGate.after.state,quantityGate.before.confirmationBlocked,quantityGate.after.confirmationBlocked,quantityGate.before.reviewSHA256,quantityGate.after.reviewSHA256,true,false,false])])}
  ];
  if(replayDerived){
    for(const side of ['before','after']){
      const inputSHA256=await hashJSON({kind:'window-finish-sheets/1',side,revision});
      const drawing=createWindowFinishSheets(revision,input[side+'Project'],side,inputSHA256);
      files.push(...drawing.files,{name:outputPrefix+side+'-sheets.json',mime:'application/json',content:json(drawing.index)});
    }
  }
  const binding={format:'tensorarchitect-window-finish-delivery/1',projectId:revision.projectId,levelId:revision.levelId,roomId:revision.roomId,openingId:revision.openingId,wallId:revision.wallId,frameId:revision.frameId,nativeReviewSHA256:revision.nativeReviewSHA256,scope,quantityGate,before:{...b,sourceSHA256:revision.before.sourceSHA256},after:{...a,sourceSHA256:revision.after.sourceSHA256},files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),candidateOnly:true,quantityEligible:false,engineeringApproved:false,readyForConstruction:false};
  files.push({name:outputPrefix+'binding.json',mime:'application/json',content:json(binding)});
  validateFileNames(files);
  return {binding,revision,files};
}

/** Legacy candidate calculation handoff. Derived drawings/table are not replayed;
 * never treat this entry's archive inventory as a verified coordinated delivery. */
export async function buildWindowFinishDelivery(input,archives){
  return buildFinishDelivery(input,archives,false);
}
/** Strict receiving path: actual pinned producer replay on both revisions.
 * Still review-only; no professional approval or complete engineering claim. */
export async function buildReplayedWindowFinishDelivery(input,archives){
  return buildFinishDelivery(input,archives,true);
}
