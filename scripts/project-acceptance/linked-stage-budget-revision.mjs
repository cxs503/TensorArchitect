/** Pair existing frozen stage and selected geometry budget packages. No shared storage writes. */
import {normalizeDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {validateProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
import {readStageDeliveryMembers,readStageDeliveryJSON} from '../../dist/core/project-intake-archive.js';
import {sha256,hashJSON} from '../../dist/core/production-data.js';
import {buildLinkedGeometryBudget} from './linked-geometry-budget.mjs';
import {linkStageFinishCosts,compareStageFinishCosts} from './linked-stage-finish-cost.mjs';
import {receiveStageObjectLinks} from './stage-object-receipt.mjs';
const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
const read=(m,n)=>readStageDeliveryJSON(m.get(n),n);
export async function createLinkedStageBudgetRevision(before,after,{context,createdAt,scheduleTaskId}={}){
  const versions=[];
  for(const v of [before,after]){
    const workspace=normalizeDesignProduction(v.workspace);
    const baseline=await validateProductionBaseline(workspace,v.baseline);
    need(baseline.model?.included&&workspace.project?.bim,'Frozen editable BIM required');
    versions.push({workspace,baseline});
  }
  const [a,b]=versions;
  need(a.baseline.project.id===b.baseline.project.id&&b.baseline.project.revision>a.baseline.project.revision&&b.baseline.production.revision>a.baseline.production.revision,'Newer saved project and production revision required');
  const budget=await buildLinkedGeometryBudget(a.workspace.project,b.workspace.project,{beforeSHA256:a.baseline.model.sha256,afterSHA256:b.baseline.model.sha256,context,createdAt});
  const pairs=[];
  for(const [i,v] of versions.entries()){
    const stage=await createProductionDelivery(v.workspace,{projectBaseline:v.baseline,createdAt});
    const receipt=await receiveStageDelivery(stage.bytes,{expectedSHA256:stage.zipSHA256});
    const pack=i===0?budget.initial:budget.revised;
    const sm=await readStageDeliveryMembers(stage.bytes),cm=await readStageDeliveryMembers(pack.bytes);
    const model=read(cm,'project.tensorarchitect-building.json');
    need(receipt.project.id===v.baseline.project.id&&receipt.model.sha256===v.baseline.model.sha256&&await sha256(JSON.stringify(model))===v.baseline.model.sha256,'Stage and budget model mismatch');
    const manifest=read(cm,'manifest.json');
    need(manifest.files.length===cm.size-1&&new Set(manifest.files.map(f=>f.name)).size===manifest.files.length,'Construction manifest coverage mismatch');
    for(const f of manifest.files){const bytes=cm.get(f.name);need(f.name!=='manifest.json'&&bytes?.length===f.sizeBytes&&await sha256(bytes)===f.sha256,'Construction file mismatch '+f.name);}
    const modelIFC='bim-and-coordination/model-and-coordination/model.ifc';
    need(sm.has(modelIFC)&&cm.has('model.ifc')&&await sha256(sm.get(modelIFC))===await sha256(cm.get('model.ifc')),'Stage and budget IFC mismatch');
    const task=stage.report.tasks.find(t=>t.id===scheduleTaskId),request=v.workspace.tasks.find(t=>t.id===scheduleTaskId);
    need(task?.toolId==='architecture.schedules'&&task.status==='calculated'&&task.association==='current-reference'&&request.objectIds.length,'Current object-linked architecture schedule required');
    const openings=task.result.results.openings,budgetFile=read(cm,'budget.json'),rows=budgetFile.rows;
    need(budgetFile.projectId===v.baseline.project.id&&budgetFile.projectRevision===v.baseline.project.revision&&budgetFile.currency===budget.comparison.currency,'Archived budget model or currency mismatch');
    need(rows.length===budget.comparison.rows.length&&new Set(rows.map(r=>r.id)).size===rows.length,'Archived budget row coverage mismatch');
    const geometryCostRows=rows.map(row=>{
      const compared=budget.comparison.rows.find(r=>r.id===row.id);
      need(compared&&['discipline','objectIds','quantitySource','unit','scopeCode'].every(k=>JSON.stringify(row[k])===JSON.stringify(compared[k]))&&row.calculatedQuantity===(i===0?compared.beforeQuantity:compared.afterQuantity)&&row.cost===(i===0?compared.beforeCost:compared.afterCost)&&row.status===(i===0?compared.beforeStatus:compared.afterStatus),'Archived geometry cost comparison mismatch '+row.id);
      return {id:row.id,discipline:row.discipline,objectIds:row.objectIds,quantitySource:row.quantitySource,quantityMethod:row.quantityMethod,quantity:row.calculatedQuantity,unit:row.unit,scopeCode:row.scopeCode,measurementBasis:row.measurementBasis,unitRate:row.unitRate,currency:row.currency,priceSource:row.priceSource,priceDate:row.priceDate,cost:row.cost,status:row.status,reasonCodes:row.reasons.map(r=>r.code)};
    });
    const geometryCosts={budgetFileSHA256:await sha256(cm.get('budget.json')),rows:geometryCostRows,scope:'Selected native geometry budget only; no automatic aggregation with finish costs.',wholeProjectBudget:null};
    const windowLinks=[];
    for(const row of rows.filter(r=>r.quantitySource==='area'&&r.objectIds.every(id=>openings.some(o=>o.id===id&&o.kind==='window')))){
      const area=row.objectIds.reduce((s,id)=>s+openings.find(o=>o.id===id).openingAreaM2,0);
      need(Number.isFinite(row.baseQuantity)&&Math.abs(area-row.baseQuantity)<1e-8&&row.objectIds.every(id=>request.objectIds.includes(id)),'Window schedule and budget area mismatch '+row.id);
      windowLinks.push({rowId:row.id,objectIds:row.objectIds,areaM2:area});
    }
    need(windowLinks.length,'Selected window area budget link required');
    // Read the actual frozen archive using its independently supplied model and
    // workspace pins. An object reference is traceability, not proof of drawing
    // completeness, geometry correctness, discipline approval or bill coverage.
    const familyReceipt=await receiveStageObjectLinks(stage.bytes,{
      projectId:v.baseline.project.id,modelSHA256:v.baseline.model.sha256,
      workspaceSHA256:v.baseline.production.workspaceSHA256,archiveSHA256:stage.zipSHA256});
    const familyLinks={stageSHA256:familyReceipt.archiveSHA256,modelSHA256:familyReceipt.modelSHA256,
      workspaceSHA256:familyReceipt.workspaceSHA256,summary:familyReceipt.summary,
      families:familyReceipt.families.map(f=>({id:f.id,discipline:f.discipline,status:f.status,
        taskIds:f.tasks.map(t=>t.id)})),
      rows:geometryCostRows.map(row=>({rowId:row.id,objects:row.objectIds.map(id=>{
        const taskReferences=familyReceipt.families.flatMap(f=>f.tasks.filter(t=>t.objects.some(o=>o.id===id))
          .map(t=>({familyId:f.id,taskId:t.id,resultSHA256:t.resultSHA256,drawingIds:t.drawings.map(d=>d.id),tableIds:t.tables.map(t=>t.id)})));
        const referenceSheetIds=familyReceipt.referenceSheets.filter(s=>s.objects.some(o=>o.id===id&&o.modelObject)).map(s=>s.id);
        return {id,taskReferences,referenceSheetIds,linkStatus:taskReferences.length?'explicit-task-reference':referenceSheetIds.length?'reference-sheet-only':'not-linked'};
      })})),engineeringApproved:false,readyForConstruction:false};
    const finishCosts=await linkStageFinishCosts(v.workspace,stage.report);
    pairs.push({stage,construction:pack,receipt,link:{finishCosts,geometryCosts,familyLinks,modelSHA256:v.baseline.model.sha256,workspaceSHA256:stage.report.workspaceSHA256,stageSHA256:stage.zipSHA256,constructionSHA256:pack.zipSHA256,ifcSHA256:await sha256(cm.get('model.ifc')),scheduleTaskId,scheduleResultSHA256:task.resultSHA256,windowLinks,reviewRecords:stage.report.reviews.map(r=>({id:r.id,taskId:r.taskId,status:r.status,resultSHA256:r.resultSHA256})),constructionMembers:cm.size}});
  }
  const link={projectId:a.baseline.project.id,before:pairs[0].link,after:pairs[1].link,comparison:budget.comparison,finishComparison:compareStageFinishCosts(pairs[0].link.finishCosts,pairs[1].link.finishCosts),wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
  return {before:pairs[0],after:pairs[1],link,linkSHA256:await hashJSON(link)};
}
