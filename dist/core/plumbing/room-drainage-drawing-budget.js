/** WP-013: same-source mapped drainage quantity, budget and editable review drawing handoff. */
import {checkJSON,plain,hashJSON,sha256,csv,validateFileNames} from '../production-data.js';
import {runMappedPipeProductionTool,MAPPED_PIPE_TOOL} from '../project-delivery/mapped-pipe-stage.js';
import {buildDrainageReviewPackage} from './drainage-review-package.js';
const safe=v=>typeof v==='string'&&(/^\s*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
export async function buildRoomDrainageDrawingBudgetHandoff(raw){
 checkJSON(raw);plain(raw,['request','spaceInput','clearanceRequirements','cuts'],'drainage drawing budget');
 const x=structuredClone(raw),q=x.request;
 if(q?.kind!=='room-drainage')throw new RangeError('room drainage request required');
 const mapped=await runMappedPipeProductionTool(MAPPED_PIPE_TOOL,{project:q.raw.project,request:q});
 const review=await buildDrainageReviewPackage({drainageInput:q.drainageReceipt.continuityInput,spaceInput:x.spaceInput,clearanceRequirements:x.clearanceRequirements,cuts:x.cuts});
 const {binding,lines}=mapped.results;
 if(binding.projectSHA256!==review.association.projectSHA256||review.association.drainageInputSHA256!==q.drainageReceipt.association.continuityInputSHA256)throw new RangeError('drawing and budget association mismatch');
 const byId=new Map();
 for(const row of review.rows){if(!byId.has(row.pipeId))byId.set(row.pipeId,[]);byId.get(row.pipeId).push(row);}
 const seen=new Set(),physicalRows=lines.map(line=>{
  const related=byId.get(line.objectId)??[],conditionIds=related.map(r=>r.conditionId);
  if(seen.has(line.objectId)||!related.length||new Set(conditionIds).size!==conditionIds.length||conditionIds.length!==review.conditions.length)throw new RangeError('invalid mapped drawing coverage');
  seen.add(line.objectId);
  return {objectId:line.objectId,objectSHA256:line.objectSHA256,scopeCode:'mapped-pipe-body',unit:'m',quantityM:line.quantityM,unitRate:line.unitRate,amount:line.amount,currency:binding.currency,priceSource:line.priceSource,priceDate:line.priceDate,status:line.status,quantityStatus:line.quantityStatus,quantityIssues:line.issues,conditionIds,profileFiles:[...new Set(related.flatMap(r=>r.profileFile?[r.profileFile]:[]))],sectionFiles:[...new Set(related.flatMap(r=>r.sectionFiles))],hydraulicStatuses:related.map(r=>({conditionId:r.conditionId,status:r.hydraulicStatus})),hydraulicConditions:related.map(r=>({conditionId:r.conditionId,status:r.hydraulicStatus,demandM3s:r.demandM3s,capacityM3s:r.capacityM3s,sectionCoverage:r.sectionCoverage,profileStatus:r.profileStatus})),clearanceStatuses:[...new Set(related.flatMap(r=>r.clearanceStatuses))]};
 });
 const association={projectSHA256:binding.projectSHA256,sourceRevision:binding.sourceRevision,inputSHA256:await hashJSON(x),mappedResultSHA256:await hashJSON(mapped),reviewInputSHA256:review.association.inputSHA256};
 const keys=['objectId','objectSHA256','scopeCode','unit','quantityM','unitRate','amount','currency','priceSource','priceDate','status','quantityStatus','quantityIssues','conditionIds','profileFiles','sectionFiles','clearanceStatuses'];
 const files=[...review.files,{name:'mapped-pipe-body-budget.csv',mime:'text/csv',content:csv([['projectSHA256','sourceRevision',...keys],...physicalRows.map(r=>[association.projectSHA256,association.sourceRevision,...keys.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k]))])])}];
 const blockedMappedPipeIds=physicalRows.filter(r=>r.quantityM===null).map(r=>r.objectId);
 const missingRatePipeIds=physicalRows.filter(r=>r.quantityM!==null&&r.unitRate===null).map(r=>r.objectId);
 const reviewOnlyPipeIds=[...byId.keys()].filter(id=>!seen.has(id));
 const coverage={blockedMappedPipeIds,missingRatePipeIds,reviewOnlyPipeIds,mappedPipeCount:physicalRows.length,reviewPipeCount:byId.size,conditionRows:review.rows.length,unpricedCount:physicalRows.filter(r=>r.amount===null).length,knownCost:binding.knownCost,totalCost:null};
 const register={schema:'tensorarchitect.mapped-pipe-body-register/1',association,coverage,physicalRows,engineeringApproved:false,readyForConstruction:false};
 files.push({name:'mapped-pipe-body-register.json',mime:'application/json',content:JSON.stringify(register,null,2)+'\n'});
 validateFileNames(files);
 const fileIndex=await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,sha256:await sha256(f.content)})));
 const manifest={schema:'tensorarchitect.room-drainage-drawing-budget/1',association,coverage,fileIndex,engineeringApproved:false,readyForConstruction:false};
 return checkJSON({...manifest,physicalRows,files:[...files,{name:'drawing-budget-manifest.json',mime:'application/json',content:JSON.stringify(manifest,null,2)+'\n'}],limitations:['Mapped pipe bodies only; use existing mapped budget scope once, never add this review copy to another budget. Review CAD files and conservative clearance are not construction drawings or client acceptance.']});
}
export async function verifyRoomDrainageDrawingBudgetHandoff(raw,receipt){
 checkJSON(raw);checkJSON(receipt);const snapshot=structuredClone(raw),digest=await hashJSON(receipt),current=await buildRoomDrainageDrawingBudgetHandoff(snapshot);
 if(digest!==await hashJSON(current))throw new RangeError('stale or altered drainage drawing budget');
 return current;
}
