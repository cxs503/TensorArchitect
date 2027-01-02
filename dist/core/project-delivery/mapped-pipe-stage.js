/** Replay specialist hydronic quantities inside the frozen project stage delivery. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,rows,id,text,finite,hashJSON,sha256,json,csv} from '../production-data.js';
import {verifyZonedSharedHydronics} from '../energy/zoned-shared-hydronics.js';
import {calculateConstructionBudget} from '../construction-cost.js';
const need=(ok,message)=>{if(!ok)throw new RangeError('Mapped pipe stage: '+message);};
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
const requestKeys=['raw','thermalReceipt','coolingBasis','coolingReceipt','hydronicBasis','hydronicReceipt','currency','rates'];
export const MAPPED_PIPE_TOOL='plumbing.mapped-hydronic-pipe-budget.bim';
const limitations=['Explicitly mapped straight pipe bodies only; excludes installation, fittings, unmeasured networks and professional approval.'];
const HYDRONIC_TITLE='同版冷冻水管段水力复算与量价复核', DRAINAGE_TITLE='同版排水管段水力复算与量价复核', MAPPED_PIPE_TITLE='同版冷冻水或排水管段水力复算与量价复核';
/** Only replace known built-in titles during explicit task adoption; custom titles remain intact. */
export function mappedPipeAdoptionTitle(title,kind){
 return title==null||[HYDRONIC_TITLE,DRAINAGE_TITLE,MAPPED_PIPE_TITLE].includes(title)?(kind==='room-drainage'?DRAINAGE_TITLE:HYDRONIC_TITLE):title;
}
export function listMappedPipeProductionTools(){return [{id:MAPPED_PIPE_TOOL,name:MAPPED_PIPE_TITLE,discipline:'plumbing',description:'复用专业水力回执重算和 BIM 管段量价，支持当前生产任务校审。',inputExample:{project:null,request:null},inputUnits:{length:'m'},limitations,sources:[]}];}
export function mappedPipeObjectIds(input){
 if(input.request?.kind==='room-drainage')return Array.isArray(input.request.raw?.topology?.pipes)?input.request.raw.topology.pipes.map(v=>v?.objectId):[];
 return Array.isArray(input.request?.hydronicReceipt?.pipeQuantity?.objects)?input.request.hydronicReceipt.pipeQuantity.objects.map(v=>v?.objectId):[];
}
export function mappedPipeSpaceIds(input){
 if(input.request?.kind!=='room-drainage')return [];
 const p=input.project;if(!p)return [];
 return [...(p.spaces??[]),...(p.bim?.authoring?.rooms??[])].filter(r=>(p.bim?.assignments?.find(a=>a.objectId===r.id)?.phase??r.phase)!=='demolished').map(r=>r.id);
}
const sameRefs=(a,b)=>a.length===b.length&&new Set(a).size===a.length&&new Set(b).size===b.length&&a.every(x=>b.includes(x));
async function replayMappedPipe(project,request){
 checkJSON(request);plain(request,requestKeys,'mapped pipe task request');
 const projectSHA256=await hashJSON(project);
 need(await hashJSON(normalizeBuildingProject(request.raw.pressureInput.batchInput.project))===projectSHA256,'foreign or stale model');
 const result=await verifyZonedSharedHydronics(request.raw,request.thermalReceipt,request.coolingBasis,request.coolingReceipt,request.hydronicBasis,request.hydronicReceipt);
 const q=result.pipeQuantity;
 need(result.association.projectSHA256===projectSHA256&&result.association.sourceRevision===project.revision&&q.scope==='explicitly-mapped-straight-pipe-bodies-only','wrong quantity association');
 const mapped=new Map(q.objects.map(v=>[v.objectId,v])),rates=new Map();
 need(mapped.size===q.objects.length,'duplicate mapped object');
 for(const rate of rows(request.rates,'pipe rates',600)){
  plain(rate,['objectId','objectSHA256','unitRate','priceSource','priceDate'],'pipe rate');const key=id(rate.objectId);
  need(mapped.has(key)&&!rates.has(key)&&mapped.get(key).objectSHA256===rate.objectSHA256,'foreign, duplicate or stale rate');
  finite(rate.unitRate,'pipe rate per metre',0,1e12);text(rate.priceSource,'rate source');need(typeof rate.priceDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(rate.priceDate),'explicit rate date required');rates.set(key,rate);
 }
 const currency=text(request.currency,'currency',3);
 const budget=calculateConstructionBudget(project,{currency,scope:'Selected replayed straight mapped pipe bodies, length only',scopeDeclaredComplete:false,measurementMode:'raw',items:q.objects.map((v,i)=>({id:'mapped-pipe-'+i,name:v.objectId,objectIds:[v.objectId],discipline:'plumbing',quantitySource:'length',unit:'m',unitRate:rates.get(v.objectId)?.unitRate??null,currency,kind:'material',factor:1,priceSource:rates.get(v.objectId)?.priceSource??'',priceDate:rates.get(v.objectId)?.priceDate??null,measurementBasis:'Replayed mapped pipe body length; excludes installation and fittings',scopeCode:'mapped-pipe-body'}))});
 const lines=budget.rows.map((r,i)=>{const v=q.objects[i];need(r.baseQuantity===null||Math.abs(r.baseQuantity-v.lengthM)<=1e-9*Math.max(1,v.lengthM),'BIM quantity mismatch '+v.objectId);return {...v,quantityM:r.baseQuantity,unitRate:r.unitRate,amount:r.cost,status:r.status,priceSource:r.priceSource,priceDate:r.priceDate};});
 const binding={projectSHA256,sourceRevision:project.revision,hydronicReceiptSHA256:await hashJSON(result),scope:q.scope,mappedCount:lines.length,unpricedCount:lines.filter(v=>v.amount===null).length,currency,knownCost:lines.length?budget.knownCost:null,totalCost:null,wholeNetworkQuantityComplete:false,engineeringApproved:false,readyForConstruction:false};
 return {binding,budget,lines,pipeQuantityCSV:result.pipeQuantityCSV};
}
function productionResult(replay){
 const {binding,lines}=replay;
 const needsReview=!lines.length||binding.unpricedCount||binding.kind==='room-drainage'&&(!binding.allRoomAllocationsKnown||binding.blockedMappedPipeIds.length||lines.some(v=>v.hydraulicStatuses.some(h=>!['solved','dry'].includes(h.status))));
 const columns=[{key:'objectId',label:'Object ID'},{key:'systemId',label:'System'},{key:'lengthM',label:'Replayed length',unit:'m'},{key:'quantityM',label:'BIM quantity',unit:'m'},{key:'unitRate',label:'Explicit rate'},{key:'amount',label:'Amount',unit:binding.currency},{key:'status',label:'Status'},{key:'priceSource',label:'Price source'},{key:'priceDate',label:'Price date'}];
 return {toolId:MAPPED_PIPE_TOOL,discipline:'plumbing',version:'1.0.0',status:needsReview?'requires-correction':'calculated',results:{binding,lines},tables:[{id:'mapped-pipe-budget',title:'Selected replayed pipe bodies / explicit prices',columns,rows:lines}],diagrams:[],issues:needsReview?[{severity:'review',message:binding.kind==='room-drainage'?'Drainage demand, hydraulics, mapped quantities or prices require review; no complete budget.':'Missing mapped bodies or explicit prices; no complete budget.'}]:[],limitations,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
export async function runMappedPipeProductionTool(toolId,input){
 need(toolId===MAPPED_PIPE_TOOL,'unknown tool');checkJSON(input);plain(input,['project','request'],'mapped pipe production input');
 // Bind the submitted model and rates before any asynchronous digest/replay.
 input=structuredClone(input);
 const project=normalizeBuildingProject(input.project),replay=await (input.request?.kind==='room-drainage'?replayRoomDrainage(project,input.request):replayMappedPipe(project,input.request));
 return productionResult(replay);
}
/** Replay once for both production task and frozen stage; retain explicit missing conditions. */
async function replayRoomDrainage(project,request){
 plain(request,['kind','raw','drainageReceipt','quantityReceipt','currency','rates'],'room drainage task request');
 const {verifyRoomDrainageQuantityHandoff}=await import('../plumbing/room-drainage-quantity-handoff.js');
 const {buildDrainageContinuityReviewFiles}=await import('../plumbing/drainage-flow-continuity.js');
 const projectSHA256=await hashJSON(project);
 need(await hashJSON(normalizeBuildingProject(request.raw.project))===projectSHA256,'foreign or stale drainage model');
 const q=await verifyRoomDrainageQuantityHandoff(request.raw,request.drainageReceipt,request.quantityReceipt);
 need(q.association.projectSHA256===projectSHA256,'wrong drainage quantity association');
 const objects=new Map(project.bim.elements.map(o=>[o.id,o])),mapped=new Map(),rates=new Map();
 for(const v of q.rows.filter(v=>v.mapped))mapped.set(v.objectId,{...v,objectSHA256:await hashJSON(objects.get(v.objectId))});
 for(const rate of rows(request.rates,'pipe rates',600)){
  plain(rate,['objectId','objectSHA256','unitRate','priceSource','priceDate'],'pipe rate');const key=id(rate.objectId);
  need(mapped.has(key)&&!rates.has(key)&&mapped.get(key).objectSHA256===rate.objectSHA256,'foreign, duplicate or stale rate');
  finite(rate.unitRate,'pipe rate per metre',0,1e12);text(rate.priceSource,'rate source');need(typeof rate.priceDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(rate.priceDate),'explicit rate date required');rates.set(key,rate);
 }
 const currency=text(request.currency,'currency',3),valid=[...mapped.values()].filter(v=>v.quantityStatus==='candidate');
 const budget=calculateConstructionBudget(project,{currency,scope:'Selected replayed drainage pipe bodies, length only',scopeDeclaredComplete:false,measurementMode:'raw',items:valid.map((v,i)=>({id:'drainage-pipe-'+i,name:v.objectId,objectIds:[v.objectId],discipline:'plumbing',quantitySource:'length',unit:'m',unitRate:rates.get(v.objectId)?.unitRate??null,currency,kind:'material',factor:1,priceSource:rates.get(v.objectId)?.priceSource??'',priceDate:rates.get(v.objectId)?.priceDate??null,measurementBasis:'Replayed drainage pipe body length; excludes fittings and installation',scopeCode:'mapped-pipe-body'}))});
 const priced=new Map(budget.rows.map(r=>[r.objectIds[0],r]));
 const lines=[...mapped.values()].map(v=>{const r=priced.get(v.objectId);need(!r||Math.abs(r.baseQuantity-v.lengthM)<=1e-9*Math.max(1,v.lengthM),'BIM quantity mismatch '+v.objectId);return {...v,quantityM:r?.baseQuantity??null,unitRate:rates.get(v.objectId)?.unitRate??null,amount:r?.cost??null,status:r?.status??'blocked-quantity',priceSource:rates.get(v.objectId)?.priceSource??'',priceDate:rates.get(v.objectId)?.priceDate??null};});
 const profiles=await buildDrainageContinuityReviewFiles(request.drainageReceipt.continuityInput,request.drainageReceipt.continuity);
 const binding={kind:'room-drainage',projectSHA256,sourceRevision:project.revision,drainageReceiptSHA256:q.association.drainageReceiptSHA256,quantityReceiptSHA256:await hashJSON(q),scope:'explicitly-mapped-straight-drainage-pipe-bodies-only',mappedCount:lines.length,unpricedCount:lines.filter(v=>v.amount===null).length,blockedMappedPipeIds:q.blockedMappedPipeIds,allRoomAllocationsKnown:request.drainageReceipt.allRoomAllocationsKnown,currency,knownCost:valid.length?budget.knownCost:null,totalCost:null,wholeNetworkQuantityComplete:false,engineeringApproved:false,readyForConstruction:false};
 return {binding,budget,lines,profiles,pipeQuantityCSV:q.quantityCSV};
}
async function bindProductionTask(workspace,report,taskId,taskRequest,replay){
 const t=workspace.tasks.find(t=>t.id===id(taskId)),r=report.tasks.find(t=>t.id===taskId),projectSHA256=replay.binding.projectSHA256;
 const input={project:workspace.project,request:taskRequest},refs=mappedPipeObjectIds(input),spaces=mappedPipeSpaceIds(input);
 need(t?.toolId===MAPPED_PIPE_TOOL&&r?.toolId===MAPPED_PIPE_TOOL&&t.enabled&&r.association==='current-reference'&&['calculated','requires-correction'].includes(r.status)&&r.result&&r.input,'missing current mapped pipe production task');
 need(refs.length>0&&sameRefs(refs,t.objectIds)&&sameRefs(spaces,t.spaceIds),'wrong mapped pipe task objects or spaces');
 need(await hashJSON(r.input.request)===await hashJSON(taskRequest)&&await hashJSON(r.input.project)===projectSHA256&&await hashJSON(r.result)===await hashJSON(productionResult(replay)),'mapped pipe task replay mismatch');
 need(r.status===r.result.status&&await hashJSON({inputSHA256:r.inputSHA256,result:r.result})===r.resultSHA256,'mapped pipe task result mismatch');
 return {taskId,inputSHA256:r.inputSHA256,resultSHA256:r.resultSHA256,objectIds:refs,...(taskRequest.kind==='room-drainage'?{spaceIds:spaces}:{}),professionalSignoff:false};
}
async function addRoomDrainageStage(workspace,report,request,add){
 const {expectedWorkspaceSHA256,productionTaskId,nativeMepBudget,...taskRequest}=request;
 const replay=await replayRoomDrainage(workspace.project,taskRequest),{binding,budget,lines,profiles,pipeQuantityCSV}=replay;
 const {projectSHA256,currency}=binding;
 const {kind,sourceRevision,...rest}=binding;
 const index={format:'tensorarchitect-mapped-pipe-stage/1',kind,projectSHA256,sourceRevision,workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),...rest};
 if(productionTaskId!==undefined)index.productionTask=await bindProductionTask(workspace,report,productionTaskId,taskRequest,replay);
 let native,coverage;
 if(nativeMepBudget!==undefined){
  plain(nativeMepBudget,['raw','receipt','coverageVersion','roomBudgetTaskId'],'native MEP budget attachment');
  need(nativeMepBudget.coverageVersion===undefined||nativeMepBudget.coverageVersion===1,'unsupported native MEP coverage version');
  const {reconcileNativeMepMappedPipeBudget}=await import('../plumbing/room-mep-quantity-budget.js');
  native=await reconcileNativeMepMappedPipeBudget(nativeMepBudget.raw,nativeMepBudget.receipt,taskRequest);
  need(native.association.projectSHA256===projectSHA256&&native.association.sourceRevision===sourceRevision&&native.budget.currency===currency&&native.budget.totalCost===null,'native MEP attachment source or scope mismatch');
  index.nativeMepBudget={schema:'tensorarchitect.native-mep-stage/1',projectSHA256,sourceRevision,currency,rowCount:native.budget.rows.length,unpricedCount:native.budget.rows.filter(r=>r.cost===null).length,mappedReconciledCount:native.reconciled.length,blockedMappedCount:native.blocked.length,knownSubtotal:native.budget.rows.length?native.budget.knownCost:null,totalCost:null,receiptSHA256:await hashJSON(native),includesMappedPipeBodies:true,engineeringApproved:false};
  if(nativeMepBudget.roomBudgetTaskId!==undefined){
   const taskId=id(nativeMepBudget.roomBudgetTaskId),t=workspace.tasks.find(v=>v.id===taskId),r=report.tasks.find(v=>v.id===taskId);
   const tool='plumbing.room-mep-coverage.bim';
   need(t?.enabled&&t.toolId===tool&&r?.toolId===tool&&r.association==='current-reference'&&['calculated','requires-correction'].includes(r.status)&&r.result&&r.input,'missing current room MEP budget task');
   need(r.status===r.result.status&&await hashJSON({inputSHA256:r.inputSHA256,result:r.result})===r.resultSHA256,'room MEP task result mismatch');
   need(await hashJSON(normalizeBuildingProject(r.input.project))===projectSHA256,'room MEP model mismatch');
   const f=r.result.results.serviceFiles?.filter(v=>v.name==='native-mep-budget-review.json')??[];
   need(f.length===1&&f[0].sha256===await sha256(f[0].content),'missing or altered room MEP budget receipt');
   const room=JSON.parse(f[0].content);
   need(await hashJSON(room)===native.nativeReceiptSHA256,'room MEP and mapped budget source conflict');
   index.nativeMepBudget.roomBudgetTask={taskId,inputSHA256:r.inputSHA256,resultSHA256:r.resultSHA256,reviewFileSHA256:f[0].sha256,nativeReceiptSHA256:native.nativeReceiptSHA256,reviewOnly:true,additionalCost:null};
  }
  // The reconciler above verified the exact native receipt before accepting it.
  // Keep excluded inventory visible without treating candidate quantities as priced rows.
  // Opt-in version preserves byte-exact replay of existing frozen deliveries.
  if(nativeMepBudget.coverageVersion===1){
   const priced=new Map(native.budget.rows.map(r=>[r.id,r])),blocked=new Map(native.blocked.map(r=>[r.objectId,r]));
   const inventory=nativeMepBudget.receipt.quantityRows.map(r=>{
    const row=priced.get(r.objectId),reason=blocked.get(r.objectId)?.reason??null;
    return {...r,status:!row?'omitted':row.cost===null?'unpriced':'priced',cost:row?.cost??null,unitRate:row?.unitRate??null,blockedMappedReason:reason};
   });
   coverage={schema:'tensorarchitect.native-mep-coverage/1',projectSHA256,sourceRevision,currency,rows:inventory,engineeringApproved:false,wholeBuildingQuantityVerified:false};
   index.nativeMepBudget.coverage={inventoryCount:inventory.length,omittedCount:inventory.filter(r=>r.status==='omitted').length,unpricedCount:inventory.filter(r=>r.status==='unpriced').length,pricedCount:inventory.filter(r=>r.status==='priced').length,blockedMappedCount:native.blocked.length,sha256:await hashJSON(coverage)};
  }
 }
 const prefix='mapped-pipe-stage/';add(prefix+'request.json',json(request));add(prefix+'index.json',json(index));add(prefix+'pipe-quantities.csv',pipeQuantityCSV,'text/csv');add(prefix+'budget.json',json({...budget,lines}));
 const keys=['objectId','objectSHA256','systemId','lengthM','quantityM','unitRate','amount','status','priceSource','priceDate'];add(prefix+'budget.csv',csv([[...keys,'currency','projectSHA256'],...lines.map(v=>[...keys.map(k=>safe(v[k])),currency,projectSHA256])]),'text/csv');
 add(prefix+'room-demand.csv',request.drainageReceipt.roomCSV,'text/csv');add(prefix+'node-demand.csv',request.drainageReceipt.nodeCSV,'text/csv');
 for(const f of profiles.files)add(prefix+'profiles/'+f.name,f.content,f.mime);
 if(native){
  add(prefix+'native-mep-budget.json',json(native));
  const fields=['id','discipline','kind','scopeCode','unit','calculatedQuantity','unitRate','cost','status','priceSource','priceDate','measurementBasis','sourceProjectKey'];
  add(prefix+'native-mep-budget.csv',csv([[...fields,'objectIds','currency','projectSHA256'],...native.budget.rows.map(r=>[...fields.map(k=>safe(r[k])),safe(r.objectIds.join(';')),currency,projectSHA256])]),'text/csv');
  if(coverage){
   add(prefix+'native-mep-coverage.json',json(coverage));
   const keys=['objectId','category','buildingId','levelId','systemId','phase','discipline','ownershipSource','conditionIds','quantitySource','unit','quantity','unitRate','cost','status','issues','blockedMappedReason'];
   add(prefix+'native-mep-coverage.csv',csv([['projectSHA256','sourceRevision','currency',...keys],...coverage.rows.map(r=>[projectSHA256,sourceRevision,currency,...keys.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k]))])]),'text/csv');
  }
 }
 return index;
}
export async function addMappedPipeStage(workspace,report,request,add){
 checkJSON(request);
 // Stage bytes, calculation, and provenance must use the same call-time inputs.
 request=structuredClone(request);workspace=structuredClone(workspace);report=structuredClone(report);
 need(workspace.project&&report.workspaceSHA256===request.expectedWorkspaceSHA256&&await hashJSON(workspace)===request.expectedWorkspaceSHA256,'stale workspace');
 if(request.kind==='room-drainage')return addRoomDrainageStage(workspace,report,request,add);
 plain(request,['expectedWorkspaceSHA256','productionTaskId',...requestKeys],'mapped pipe request');
 const {expectedWorkspaceSHA256,productionTaskId,...taskRequest}=request,project=workspace.project;
 const replay=await replayMappedPipe(project,taskRequest),{binding,budget,lines,pipeQuantityCSV}=replay;
 const projectSHA256=binding.projectSHA256,currency=binding.currency;
 const index={format:'tensorarchitect-mapped-pipe-stage/1',projectSHA256,sourceRevision:project.revision,workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),...binding};
 if(productionTaskId!==undefined){
  const taskId=id(productionTaskId),t=workspace.tasks.find(t=>t.id===taskId),r=report.tasks.find(t=>t.id===taskId);
  const refs=lines.map(v=>v.objectId);
  need(t?.toolId===MAPPED_PIPE_TOOL&&r?.toolId===MAPPED_PIPE_TOOL&&t.enabled&&r.association==='current-reference'&&['calculated','requires-correction'].includes(r.status)&&r.result&&r.input,'missing current mapped pipe production task');
  need(t.objectIds.length===refs.length&&refs.length>0&&refs.every(x=>t.objectIds.includes(x))&&!t.spaceIds.length,'wrong mapped pipe task objects');
  need(await hashJSON(r.input.request)===await hashJSON(taskRequest)&&await hashJSON(r.input.project)===projectSHA256&&await hashJSON(r.result)===await hashJSON(productionResult(replay)),'mapped pipe task replay mismatch');
  need(r.status===r.result.status&&await hashJSON({inputSHA256:r.inputSHA256,result:r.result})===r.resultSHA256,'mapped pipe task result mismatch');
  index.productionTask={taskId,inputSHA256:r.inputSHA256,resultSHA256:r.resultSHA256,objectIds:refs,professionalSignoff:false};
 }

 const prefix='mapped-pipe-stage/';add(prefix+'request.json',json(request));add(prefix+'index.json',json(index));add(prefix+'pipe-quantities.csv',pipeQuantityCSV,'text/csv');add(prefix+'budget.json',json({...budget,lines}));
 const keys=['objectId','objectSHA256','systemId','lengthM','quantityM','unitRate','amount','status','priceSource','priceDate'];add(prefix+'budget.csv',csv([[...keys,'currency','projectSHA256'],...lines.map(v=>[...keys.map(k=>safe(v[k])),currency,projectSHA256])]),'text/csv');
 return index;
}
