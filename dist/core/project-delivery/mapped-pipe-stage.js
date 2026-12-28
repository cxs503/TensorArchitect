/** Replay specialist hydronic quantities inside the frozen project stage delivery. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,rows,id,text,finite,hashJSON,json,csv} from '../production-data.js';
import {verifyZonedSharedHydronics} from '../energy/zoned-shared-hydronics.js';
import {calculateConstructionBudget} from '../construction-cost.js';
const need=(ok,message)=>{if(!ok)throw new RangeError('Mapped pipe stage: '+message);};
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function addMappedPipeStage(workspace,report,request,add){
 checkJSON(request);plain(request,['expectedWorkspaceSHA256','raw','thermalReceipt','coolingBasis','coolingReceipt','hydronicBasis','hydronicReceipt','currency','rates'],'mapped pipe request');
 need(workspace.project&&report.workspaceSHA256===request.expectedWorkspaceSHA256&&await hashJSON(workspace)===request.expectedWorkspaceSHA256,'stale workspace');
 const project=workspace.project,projectSHA256=await hashJSON(project);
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
 const index={format:'tensorarchitect-mapped-pipe-stage/1',projectSHA256,sourceRevision:project.revision,workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),hydronicReceiptSHA256:await hashJSON(result),scope:q.scope,mappedCount:lines.length,unpricedCount:lines.filter(v=>v.amount===null).length,currency,knownCost:lines.length?budget.knownCost:null,totalCost:null,wholeNetworkQuantityComplete:false,engineeringApproved:false,readyForConstruction:false};
 const prefix='mapped-pipe-stage/';add(prefix+'request.json',json(request));add(prefix+'index.json',json(index));add(prefix+'pipe-quantities.csv',result.pipeQuantityCSV,'text/csv');add(prefix+'budget.json',json({...budget,lines}));
 const keys=['objectId','objectSHA256','systemId','lengthM','quantityM','unitRate','amount','status','priceSource','priceDate'];add(prefix+'budget.csv',csv([[...keys,'currency','projectSHA256'],...lines.map(v=>[...keys.map(k=>safe(v[k])),currency,projectSHA256])]),'text/csv');
 return index;
}
