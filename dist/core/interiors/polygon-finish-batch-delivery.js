import {checkJSON,csv,hashJSON,json,sha256,validateFileNames} from '../production-data.js';
import {createProductionSheets,productionSheetFiles} from '../production-drawings.js';
import {runCoordinatedPolygonFinishProduction} from './polygon-shared-finish.js';
import {buildFinishWallElevations,buildFinishRevealDevelopments} from './finish-wall-elevations.js';
import {buildFinishHorizontalDrawings} from './finish-horizontal-drawings.js';
import {createDesignArchive} from "../bim-exchange.js";
import {readStageDeliveryMembers,readStageDeliveryJSON,STAGE_ARCHIVE_MAX_BYTES} from "../project-intake-archive.js";

// Adapt existing authored-BIM measurements to the shared horizontal DXF exporter.
// This is not a reviewed-CAD admission: the source binding is the actual current
// room measurement receipt and explicit deductions, with the saved batch input hash.
async function currentHorizontalPlans(batch,association){
  const rows=[],results=[],bindings=[];
  for(const {spaceId,result} of batch.rooms){
    const r=result.results,room=r.rooms[0];
    if(r.rooms.length!==1||room.spaceId!==spaceId||r.projectSHA256!==association.projectSHA256||r.projectRevision!==association.projectRevision)throw new RangeError('horizontal plan source mismatch');
    const horizontal={...room},deductions={};
    for(const role of ['floor','ceiling']){
      const face=room[role],line=r.lines.find(l=>l.spaceId===spaceId&&l.surface===role);
      if(!line)throw new RangeError('missing horizontal quantity');
      // Namespace IDs so arbitrary user exclusion IDs cannot collide with model holes.
      const holes=(face.modelHoles??[]).map((h,i)=>({...h,id:JSON.stringify(['model-hole',i])}));
      const exclusions=face.exclusions.map(h=>({...h,id:JSON.stringify(['explicit-exclusion',h.id])}));
      horizontal[role]={...face,exclusions:[...holes,...exclusions]};
      deductions[role]=[...holes.map((h,i)=>({id:h.id,kind:'model-hole',ringIndex:i})),...exclusions.map((h,i)=>({id:h.id,kind:'explicit-exclusion',sourceId:face.exclusions[i].id,source:face.exclusions[i].source}))];
      rows.push({...line,index:rows.length,role,buildingId:room.buildingId,finishSource:face.finishSource,priceStatus:line.rate===null?'unpriced':'quoted'});
    }
    bindings.push({spaceId,buildingId:room.buildingId,levelId:room.levelId,receipt:room.measurementReceipt,deductions});
    results.push({levelId:room.levelId,measurements:[{rooms:[{horizontal}]}]});
  }
  const identity={projectId:batch.projectId,projectRevision:batch.projectRevision,projectSHA256:batch.projectSHA256,optionsSHA256:association.inputSHA256};
  const sourceBindingsSHA256=await hashJSON(bindings);
  const {index,files}=buildFinishHorizontalDrawings({...identity,results},{...identity,sourceBindingsSHA256,selectedRooms:batch.rooms.map(r=>r.spaceId),rows});
  const plans=index.plans.map(p=>({...p,name:'modelspace/'+p.name,buildingId:bindings.find(b=>b.levelId===p.levelId).buildingId}));
  const current={...index,schema:'current-finish-horizontal-drawings/v1',association,sourceBindings:bindings,quantityRows:rows,plans,scope:'Selected current authored-BIM substrates; world XY 1:1 mm. Not reviewed CAD admission, material installation, client acceptance or construction approval.'};
  return {index:current,files:[...files.filter(f=>f.name.endsWith('.dxf')).map(f=>({name:'modelspace/'+f.name,mime:'application/dxf',content:f.content})),{name:'modelspace/finish-horizontal-drawings.json',mime:'application/json',content:json(current)}]};
}

// Reuse the specialist wall elevation exporter with current authored-room results.
async function currentWallElevations(batch,association){
  const rows=[],results=[],bindings=[];
  for(const {spaceId,result} of batch.rooms){
    const r=result.results,w=r.wallFinish,room=r.rooms[0];
    if(!w||w.spaceId!==spaceId||w.levelId!==room.levelId||w.projectSHA256!==association.projectSHA256||w.projectRevision!==association.projectRevision)throw new RangeError('wall elevation source mismatch');
    for(const d of w.edges){
      if(d.spaceId!==spaceId||d.levelId!==w.levelId||d.projectSHA256!==association.projectSHA256||d.projectRevision!==association.projectRevision)throw new RangeError('wall edge source mismatch');
      for(const q of d.quantities){
        rows.push({...q,index:rows.length,spaceId,levelId:w.levelId,buildingId:room.buildingId,side:d.side,edge:d.edgeIndex,measurementSource:d.measurementSource,sourceObjectIds:[spaceId,d.wallId,...d.openings.map(o=>o.openingId)],priceStatus:q.rate===null?(q.areaM2===0?'zero-quantity-unquoted':'unpriced'):'quoted'});
      }
      bindings.push({spaceId,buildingId:room.buildingId,levelId:w.levelId,wallId:d.wallId,side:d.side,edge:d.edgeIndex,measurementSource:d.measurementSource,hostFromM:d.hostFromM,hostToM:d.hostToM,openingIds:d.openings.map(o=>o.openingId)});
    }
    results.push({levelId:w.levelId,measurements:[{rooms:[{wall:{...w,details:w.edges.map(d=>({...d,edge:d.edgeIndex}))}}]}]});
  }
  const identity={projectId:batch.projectId,projectRevision:batch.projectRevision,projectSHA256:batch.projectSHA256,optionsSHA256:association.inputSHA256};
  const sourceBindingsSHA256=await hashJSON(bindings);
  const measured={...identity,results},schedule={...identity,sourceBindingsSHA256,selectedRooms:batch.rooms.map(r=>r.spaceId),rows};
  const {index,files}=buildFinishWallElevations(measured,schedule);
  const reveal=buildFinishRevealDevelopments(measured,schedule);
  const faces=index.faces.map(f=>({...f,name:'modelspace/'+f.name,buildingId:bindings.find(b=>b.levelId===f.levelId&&b.spaceId===f.spaceId).buildingId}));
  const current={...index,schema:'current-finish-wall-elevations/v1',association,sourceBindings:bindings,quantityRows:rows,faces};
  const patches=reveal.index.patches.map(p=>({...p,name:'modelspace/'+p.name,buildingId:bindings.find(b=>b.levelId===p.levelId&&b.spaceId===p.spaceId).buildingId}));
  const currentReveal={...reveal.index,schema:'current-finish-reveal-developments/v1',association,sourceBindings:bindings,quantityRows:rows.filter(r=>r.role==='reveal'),patches};
  return {index:current,revealIndex:currentReveal,files:[...files.filter(f=>f.name.endsWith('.dxf')).map(f=>({name:'modelspace/'+f.name,mime:'application/dxf',content:f.content})),{name:'modelspace/finish-wall-elevations.json',mime:'application/json',content:json(current)},...reveal.files.filter(f=>f.name.endsWith('.dxf')).map(f=>({name:'modelspace/'+f.name,mime:'application/dxf',content:f.content})),{name:'modelspace/finish-reveal-developments.json',mime:'application/json',content:json(currentReveal)}]};
}

/** Recalculate a selected-room batch before issuing version-bound draft files. */
export async function deliverCoordinatedPolygonFinishes(input){
  checkJSON(input);input=structuredClone(input);
  const inputSHA256=await hashJSON(input),batch=await runCoordinatedPolygonFinishProduction(input);
  const association={projectId:batch.projectId,projectRevision:batch.projectRevision,projectSHA256:batch.projectSHA256,inputSHA256,currency:batch.currency};
  const files=[],sheets=[];
  const add=(name,mime,content)=>files.push({name,mime,content});
  const levelByRoom=new Map(batch.levels.flatMap(l=>l.selectedRoomIds.map(id=>[id,l])));
  for(const {spaceId,result} of batch.rooms){
    const level=levelByRoom.get(spaceId);
    if(!level)throw new RangeError('missing selected room level');
    const taskId='finish-'+await hashJSON([level.buildingId,level.levelId,spaceId]);
    const drawings=createProductionSheets(result,{projectName:input.project.name,discipline:'interiors',taskId,revision:batch.projectRevision,inputSHA256});
    for(const s of drawings)sheets.push({sheetId:s.id,title:s.title,spaceId,levelId:level.levelId,buildingId:level.buildingId,sourceReferences:s.sourceReferences,scaleLabel:s.scaleLabel,dxf:'drawings/'+s.id+'.dxf',svg:'drawings/'+s.id+'.svg'});
    files.push(...productionSheetFiles(drawings));
    for(const t of result.tables){
      const key=t.columns.map(c=>c.key);
      add('tables/'+taskId+'-'+t.id+'.csv','text/csv',csv([key,...t.rows.map(r=>key.map(k=>r[k]??null))]));
    }
  }
  const columns=['buildingId','levelId','selectedRoomIds','unselectedRoomIds','knownSubtotal','selectedTotal','currency'];
  add('level-budget.csv','text/csv',csv([columns,...batch.levels.map(l=>[l.buildingId,l.levelId,JSON.stringify(l.selectedRoomIds),JSON.stringify(l.unselectedRoomIds),l.knownSubtotal,l.selectedTotal,batch.currency])]));
  add('room-budget.csv','text/csv',csv([['buildingId','levelId','spaceId','knownSubtotal','total','currency'],...batch.budgets.map(b=>[levelByRoom.get(b.spaceId).buildingId,levelByRoom.get(b.spaceId).levelId,b.spaceId,b.knownSubtotal,b.total,batch.currency])]));
  add('production-result.json','application/json',json(batch));
  const horizontal=await currentHorizontalPlans(batch,association);
  const wall=await currentWallElevations(batch,association);
  files.push(...horizontal.files,...wall.files);
  validateFileNames(files);
  const manifest={association,scope:batch.scope,levels:batch.levels,knownSubtotal:batch.knownSubtotal,selectedTotal:batch.total,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,sheets,modelspace:{index:'modelspace/finish-horizontal-drawings.json',plans:horizontal.index.plans.map(p=>({name:p.name,buildingId:p.buildingId,levelId:p.levelId,role:p.role,roomIds:p.rooms.map(r=>r.spaceId)}))},wallElevations:{index:'modelspace/finish-wall-elevations.json',faces:wall.index.faces.map(f=>({name:f.name,buildingId:f.buildingId,levelId:f.levelId,spaceId:f.spaceId,wallId:f.wallId,side:f.side,edge:f.edge}))},revealDevelopments:{index:'modelspace/finish-reveal-developments.json',patches:wall.revealIndex.patches.map(p=>({name:p.name,buildingId:p.buildingId,levelId:p.levelId,spaceId:p.spaceId,wallId:p.wallId,side:p.side,edge:p.edge,openingId:p.openingId,openingEdge:p.openingEdge,scheduleRowIndex:p.scheduleRowIndex}))},files:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sha256:await sha256(f.content)})))};
  add('manifest.json','application/json',json(manifest));
  return {manifest,files:validateFileNames(files)};
}


/** Issue an actual portable draft ZIP; retain the digest independently of the archive. */
export async function archiveCoordinatedPolygonFinishes(input){
  const {manifest,files}=await deliverCoordinatedPolygonFinishes(input);
  const bytes=createDesignArchive(files);
  return {bytes,archiveSHA256:await sha256(bytes),association:manifest.association,manifest};
}

/** Read-only receipt for a trusted issued digest and expected current input association. */
export async function receiveCoordinatedPolygonFinishArchive(bytes,{expectedArchiveSHA256,expectedAssociation}){
  if(!(bytes instanceof Uint8Array)||bytes.length>STAGE_ARCHIVE_MAX_BYTES||bytes.length<22)throw new RangeError('invalid finish archive size');
  bytes=bytes.slice();checkJSON(expectedAssociation);expectedAssociation=structuredClone(expectedAssociation);
  const archiveSHA256=await sha256(bytes);
  if(!/^[a-f0-9]{64}$/.test(expectedArchiveSHA256)||archiveSHA256!==expectedArchiveSHA256)throw new RangeError('finish archive digest mismatch');
  const members=await readStageDeliveryMembers(bytes);
  const manifest=readStageDeliveryJSON(members.get('manifest.json'),'manifest.json');
  if(await hashJSON(manifest.association)!==await hashJSON(expectedAssociation))throw new RangeError('finish archive association mismatch');
  if(manifest.engineeringApproved!==false||manifest.readyForConstruction!==false||manifest.wholeProjectBudget!==null)throw new RangeError('finish archive must remain selected draft');
  if(!Array.isArray(manifest.files)||manifest.files.length+1!==members.size)throw new RangeError('finish archive member count mismatch');
  validateFileNames([...manifest.files,{name:'manifest.json'}]);
  for(const f of manifest.files){
    if(!members.has(f.name)||!(/^[a-f0-9]{64}$/.test(f.sha256))||await sha256(members.get(f.name))!==f.sha256)throw new RangeError('finish archive member digest mismatch: '+f.name);
  }
  return {archiveSHA256,manifest,verifiedFileCount:members.size,engineeringApproved:false,readyForConstruction:false};
}
