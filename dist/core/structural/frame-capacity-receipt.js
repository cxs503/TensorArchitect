/** Read-only professional capacity receipt; does not expand any production gate. */
import {normalizeFrame3D} from '../structural-frame3d.js';
import {checkJSON,hashJSON,PRODUCTION_MAX_BYTES} from '../production-data.js';
import {previewStructuralWorkflow,applyStructuralWorkflow} from '../project-structural-workflow.js';

/** Inspect explicit, sourced topology against the CURRENT shared contract.
 * Preview endpoints are not joined here. Rejection yields no task or model.
 * A passing receipt is input acceptance only, never numerical/engineering approval.
 */
export async function inspectFrameWorkflowCapacity(workspace,conditions,options={}){
  checkJSON(conditions);
  const preview=await previewStructuralWorkflow(workspace,options);
  const values=Object.fromEntries(Object.entries(conditions).map(([k,v])=>[k,v?.value??null]));
  const nodes=Array.isArray(values.nodes)?values.nodes.length:null;
  const members=Array.isArray(values.memberAssignments)?values.memberAssignments.length:null;
  const cases=Array.isArray(values.loadCases)?values.loadCases.length:null;
  const combinations=Array.isArray(values.combinations)?values.combinations.length:null;
  const receipt={format:'tensorarchitect-frame-workflow-capacity-receipt',schemaVersion:1,
    sourceRevision:preview.project.revision,sourceModelSHA256:preview.project.sha256,previewSHA256:preview.previewSHA256,
    conditionSHA256:await hashJSON(conditions),preview:{objects:preview.candidates.length,endpoints:preview.geometryDraft.nodes.length,
      coincidentGroups:preview.geometryDraft.coincidentEndpointGroups.length,automaticallyMerged:false,unsupportedObjects:preview.unsupported.length},
    explicit:{nodes,members,cases,combinations,totalDofs:nodes===null?null:6*nodes},
    budget:{conditionsJSONBytes:new TextEncoder().encode(JSON.stringify(conditions)).length,productionInputMaxBytes:PRODUCTION_MAX_BYTES},
    accepted:false,model:null,workspace:null,failure:null,engineeringApproved:false,readyForConstruction:false};
  // Apply itself recomputes the preview, checks exact object coverage and provenance.
  // Independently inspect the existing normalization boundary on the SAME explicit model;
  // this is diagnostic only, never an alternative execution path.
  if(Object.values(values).some(v=>v===null)||['nodes','memberAssignments','materials','sections','loadCases','combinations','toleranceM'].some(k=>values[k]==null)){
    receipt.failure={stage:'explicit-conditions',message:'Missing explicit conditions; no topology inferred'};return receipt;
  }
  try{normalizeFrame3D({id:'capacity-probe',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:'Capacity diagnostic only'},nodes:values.nodes,materials:values.materials,sections:values.sections,members:values.memberAssignments,loadCases:values.loadCases,combinations:values.combinations});}
  catch(error){receipt.kernelInputRejection={code:error.code??null,path:error.path??null,message:error.message};}
  try{receipt.workspace=await applyStructuralWorkflow(workspace,preview,{conditions});}
  catch(error){receipt.failure={stage:'apply-structural-workflow',message:error.message};return receipt;}
  if(receipt.kernelInputRejection){receipt.workspace=null;receipt.failure={stage:'frame3d-normalization',...receipt.kernelInputRejection};return receipt;}
  receipt.accepted=true;return receipt;
}
