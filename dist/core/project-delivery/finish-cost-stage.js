/** Link existing measured room costs to a frozen production report. No new pricing rules. */
import {hashJSON,json,csv} from '../production-data.js';
import {listBimObjects} from '../bim-model.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8+1e-10*Math.max(Math.abs(a),Math.abs(b));
const total=rows=>rows.reduce((s,r)=>s+(r.amount??0),0);
export async function linkStageFinishCosts(workspace,report){
  const p=workspace.project,projectSHA256=await hashJSON(p);
  need(report.workspaceSHA256===await hashJSON(workspace),'Finish cost workspace mismatch');
  const active=new Map(listBimObjects(p).filter(o=>o.category==='space'&&o.phase!=='demolished').map(o=>[o.id,o]));
  const authored=new Map((p.bim?.authoring?.rooms??[]).filter(r=>active.has(r.id)).map(r=>[r.id,r]));
  const rows=[],unavailable=[],requests=workspace.tasks.filter(t=>t.enabled&&t.toolId==='interiors.finishes');
  for(const request of requests){
    const t=report.tasks.find(t=>t.id===request.id),r=t?.result?.results,b=r?.combinedFinishBudget,w=r?.wallFinish;
    const id=request.spaceIds.length===1?request.spaceIds[0]:null;
    if(t?.status!=='calculated'||t.association!=='current-reference'||!authored.has(id)||!b||!w||r.geometryMode!=='authored-polygon'){
      unavailable.push({taskId:request.id,spaceIds:request.spaceIds,status:t?.status??'missing',reason:'No eligible complete authored outer-edge finish result'});continue;
    }
    const room=authored.get(id);
    need(await hashJSON({inputSHA256:t.inputSHA256,result:t.result})===t.resultSHA256,'Finish task result digest mismatch: '+t.id);
    need([r,w].every(x=>x.projectId===p.id&&x.projectRevision===p.revision&&x.projectSHA256===projectSHA256)&&r.rooms.length===1&&r.rooms[0].spaceId===id&&w.spaceId===id&&r.rooms[0].levelId===room.levelId&&w.levelId===room.levelId,'Finish source binding mismatch: '+t.id);
    need(b.currency===r.currency&&w.budget.currency===r.currency&&Array.isArray(r.lines)&&Array.isArray(w.quantities),'Finish currency or rows mismatch: '+t.id);
    const lines=[...r.lines,...w.quantities];
    need(lines.length&&lines.every(x=>x.spaceId===id&&x.levelId===room.levelId&&x.unit==='m2'&&Number.isFinite(x.areaM2)&&x.areaM2>=0&&(x.amount===null||(Number.isFinite(x.amount)&&x.amount>=0))),'Invalid finish quantity row: '+t.id);
    const knownSubtotal=total(lines),unpricedLines=lines.filter(x=>x.amount===null).length;
    need(close(knownSubtotal,b.knownSubtotal)&&close(total(r.lines),r.knownSubtotal)&&close(total(w.quantities),w.budget.knownSubtotal)&&(unpricedLines?b.total===null:close(knownSubtotal,b.total)),'Finish amount reconciliation mismatch: '+t.id);
    rows.push({taskId:t.id,resultSHA256:t.resultSHA256,spaceId:id,levelId:room.levelId,currency:b.currency,wallIds:[...new Set(w.edges.map(e=>e.wallId))].sort(),quantityRows:lines.length,unpricedLines,knownSubtotal,selectedTotal:b.total});
  }
  const conflicts=[];
  for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){
    const a=rows[i],b=rows[j],sharedWallIds=a.wallIds.filter(id=>b.wallIds.includes(id));
    if(a.spaceId===b.spaceId||sharedWallIds.length)conflicts.push({taskIds:[a.taskId,b.taskId],spaceIds:[a.spaceId,b.spaceId],sharedWallIds,reason:a.spaceId===b.spaceId?'duplicate-room':'shared-host-needs-coordination'});
  }
  const currencies=[...new Set(rows.map(r=>r.currency))],selectedRoomIds=[...new Set(rows.map(r=>r.spaceId))].sort();
  const unrepresentedRoomIds=[...active.keys()].filter(id=>!selectedRoomIds.includes(id)).sort();
  const aggregationBlockers=[];
  if(!rows.length)aggregationBlockers.push('no-eligible-room-costs');
  if(conflicts.some(c=>c.reason==='duplicate-room'))aggregationBlockers.push('duplicate-room');
  if(conflicts.some(c=>c.reason==='shared-host-needs-coordination'))aggregationBlockers.push('shared-host-needs-coordination');
  if(unavailable.length)aggregationBlockers.push('unavailable-requested-costs');
  if(currencies.length>1)aggregationBlockers.push('mixed-currency');
  const aggregateEligible=aggregationBlockers.length===0;
  const knownSubtotal=aggregateEligible?rows.reduce((s,r)=>s+r.knownSubtotal,0):null;
  const selectedTotalBlockers=[...aggregationBlockers];
  if(rows.some(r=>r.unpricedLines>0))selectedTotalBlockers.push('unpriced-lines');
  const coverageStatus=!selectedRoomIds.length?'no-active-room-costs':unrepresentedRoomIds.length?'partial-active-room-selection':'complete-active-room-selection';
  return {projectId:p.id,projectRevision:p.revision,projectSHA256,workspaceSHA256:report.workspaceSHA256,rows,unavailable,conflicts,selectedRoomIds,unrepresentedRoomIds,coverageStatus,aggregationBlockers,selectedTotalBlockers,currency:currencies.length===1?currencies[0]:null,knownSubtotal,selectedTotal:selectedTotalBlockers.length===0?knownSubtotal:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Selected independent authored room surface prices only; excludes material-price alternatives, unselected rooms, other trades, shared-host coordination and regulatory measurement. Never add to construction archive subtotal without independent scope reconciliation.'};
}
export function compareStageFinishCosts(a,b){
  need(a.projectId===b.projectId&&b.projectRevision>a.projectRevision,'Newer same-project finish costs required');
  const sameScope=a.currency!==null&&a.currency===b.currency&&JSON.stringify(a.selectedRoomIds)===JSON.stringify(b.selectedRoomIds)&&a.rows.length===b.rows.length&&a.rows.every(r=>b.rows.some(q=>q.taskId===r.taskId&&q.spaceId===r.spaceId&&q.levelId===r.levelId&&q.currency===r.currency&&JSON.stringify(q.wallIds)===JSON.stringify(r.wallIds)));
  return {sameScope,knownSubtotalDelta:sameScope&&a.knownSubtotal!==null&&b.knownSubtotal!==null?b.knownSubtotal-a.knownSubtotal:null,selectedDelta:sameScope&&a.selectedTotal!==null&&b.selectedTotal!==null?b.selectedTotal-a.selectedTotal:null,wholeProjectBudget:null};
}

// One frozen stage, one report, no new pricing calculation or cross-scope sum.
export async function addStageFinishCost(workspace,report,add){
  const costs=await linkStageFinishCosts(workspace,report);
  add('finish-cost-stage/summary.json',json(costs));
  add('finish-cost-stage/rooms.csv',csv([['Task','Room','Level','Currency','Quantity rows','Unpriced rows','Known subtotal','Selected total','Result SHA256'],...costs.rows.map(r=>[r.taskId,r.spaceId,r.levelId,r.currency,r.quantityRows,r.unpricedLines,r.knownSubtotal,r.selectedTotal,r.resultSHA256])]),'text/csv');
  return {schemaVersion:1,workspaceSHA256:costs.workspaceSHA256,projectSHA256:costs.projectSHA256,summarySHA256:await hashJSON(costs),roomCount:costs.selectedRoomIds.length,unrepresentedRoomCount:costs.unrepresentedRoomIds.length,unavailableCount:costs.unavailable.length,conflictCount:costs.conflicts.length,coverageStatus:costs.coverageStatus,aggregationBlockers:costs.aggregationBlockers,selectedTotalBlockers:costs.selectedTotalBlockers,currency:costs.currency,knownSubtotal:costs.knownSubtotal,selectedTotal:costs.selectedTotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
}
