/** WP-010: replay explicit source-bound BIM cases and solve each combination.
 * All primitive cases must be admissible static candidates. No default loads,
 * factors, physical support inference or engineering approval. SI. */
import {checkJSON,plain,rows,id,text,finite,unique,hashJSON,csv} from '../production-data.js';
import {runPreparedBimBuilding,runPreparedBimBuildingUnilateral,prepareBimBuildingUnilateralPattern} from './bim-building-model-input.js';
import {solveMultiSurfaceLoadCombinations,solveMultiSurfaceUnilateralLoadCombinations,snapshotFreshMultiSurfaceCombination} from './multi-surface-load-combinations.js';
import {reviewGlobalWrench} from './global-wrench-review.js';
import {combinationMemberActionRows} from './combination-member-action-rows.js';
const fail=m=>{throw new RangeError(m);};
const freshPreparedCombinations=new WeakMap();
/** Return only a current genuine linear combination; never promote a serialized receipt. */
export async function freshBimBuildingCombination(receipt){
 const binding=freshPreparedCombinations.get(receipt);
 if(!binding||receipt.reportSHA256!==binding.sha||await hashJSON(receipt.report)!==binding.sha)fail('Expected unmodified fresh BIM combination receipt');
 await snapshotFreshMultiSurfaceCombination(binding.combined);
 return binding.combined;
}
export async function runPreparedBimBuildingCombinations(raw){return runPreparedCombinations(raw,false);}
/** Separate explicit nonlinear candidate. Never accepted as the legacy linear design receipt. */
export async function runPreparedBimBuildingUnilateralCombinations(raw){return runPreparedCombinations(raw,true);}
async function runPreparedCombinations(raw,unilateral){
 const p=plain(structuredClone(checkJSON(raw)),['expectedProjectSHA256','cases','combinations',...(unilateral?['unilateralContactSource','primitiveMode']:[])],'BIM combination preparation');
 const patternOnly=unilateral&&p.primitiveMode==='load-pattern';
 if(p.primitiveMode!==undefined&&!patternOnly)fail('Unsupported primitive mode');
 const contactSource=unilateral?text(p.unilateralContactSource,'explicit unilateral contact review source',4000):null;
 const sha=p.expectedProjectSHA256;if(!/^[a-f0-9]{64}$/.test(sha))fail('Explicit BIM digest required');
 const cases=rows(p.cases,'primitive cases',20),combinations=rows(p.combinations,'combinations',20);
 if(!cases.length||!combinations.length)fail('Explicit cases and combinations required');
 unique(cases.map(c=>id(c.id)),'case IDs');unique(combinations.map(c=>id(c.id)),'combination IDs');
 const ids=new Set(cases.map(c=>c.id));
 for(const c of cases){
  plain(c,['id','source','input'],'primitive BIM case');text(c.source,'primitive case source',4000);
  if(c.input?.expectedProjectSHA256!==sha)fail('Mixed BIM case source revision');
  if(Object.hasOwn(c.input,'unilateralContactSource'))fail('Contact source must be specified only at the combination entry');
  const f=c.input.frame;
  if(f?.loadCases?.length!==1||f.loadCases[0].id!==c.id||f.combinations?.length)fail('Exact single primitive frame case identity required');
 }
 for(const c of combinations){
  plain(c,['id','source','factors'],'combination');text(c.source,'coefficient source',4000);
  const factors=rows(c.factors,'explicit factors',20);unique(factors.map(v=>id(v.caseId)),'factor case IDs');
  if(factors.length!==ids.size||factors.some(v=>!ids.has(v.caseId)))fail('Exact factor coverage including zero required');
  for(const v of factors){plain(v,['caseId','factor'],'factor');finite(v.factor,'factor',-100,100);}
  if(factors.every(v=>v.factor===0))fail('All-zero combination');
 }
 const receipts=[],gaps=[],requests=[];
 let sourceRevision=null,coverageSHA256=null;
 for(const c of cases){
  const r=await (unilateral?(patternOnly?prepareBimBuildingUnilateralPattern:runPreparedBimBuildingUnilateral)({...c.input,unilateralContactSource:contactSource}):runPreparedBimBuilding(c.input));
  if(r.projectSHA256!==sha||sourceRevision!==null&&r.sourceRevision!==sourceRevision)fail('Mixed BIM case source revision');
  sourceRevision=r.sourceRevision;
  const coverage={mapped:r.prepared.map(v=>({category:v.category,objectId:v.objectId,analysisId:v.analysisId})),unmapped:r.unmapped,partialScopeSource:r.partialScopeSource};
  receipts.push({id:c.id,source:c.source,inputSHA256:r.inputSHA256,status:r.status,coverage,frameIssues:r.frameIssues});
  if(!r.result||(patternOnly&&r.status!=='validated-load-pattern-no-equilibrium')){gaps.push(...r.gaps.map(g=>({caseId:c.id,...g})));if(!r.gaps.length)gaps.push({caseId:c.id,category:'solve',objectId:null,message:'Primitive case blocked'});continue;}
  const d=await hashJSON(coverage);if(coverageSHA256!==null&&d!==coverageSHA256)fail('Mixed primitive case coverage');coverageSHA256=d;
  requests.push({id:c.id,source:c.source,request:r.staticRequest});
 }
 let combinationRequest=null,combined=null,audits=[];
 if(!gaps.length){
  combinationRequest={format:unilateral?'tensorarchitect-multi-surface-unilateral-load-combinations':'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:requests,combinations,...(unilateral?{unilateralContactSource:contactSource}:{})};
  try{
   const out=await (unilateral?solveMultiSurfaceUnilateralLoadCombinations(combinationRequest):solveMultiSurfaceLoadCombinations(combinationRequest));
   if(out.sourceModelSHA256!==sha||out.sourceRevision!==sourceRevision||out.inputSHA256!==await hashJSON(combinationRequest))fail('Combination receipt source mismatch');
   audits=out.results.map(c=>({combinationId:c.id,modelSHA256:c.result.modelSHA256,...reviewGlobalWrench(c.request.model,c.result)}));
   combined=out;
  }catch(e){gaps.push({caseId:null,category:'combination',objectId:null,message:String(e?.message??e)});}
 }
 const report=JSON.parse(JSON.stringify({format:unilateral?'tensorarchitect-prepared-bim-unilateral-combinations-report':'tensorarchitect-prepared-bim-combinations-report',schemaVersion:1,...(unilateral?{unilateralContactSource:contactSource}:{}),...(patternOnly?{primitiveMode:'load-pattern'}:{}),projectSHA256:sha,sourceRevision,inputSHA256:await hashJSON(p),status:combined?(unilateral?'candidate-unilateral-combinations-solved':'candidate-combinations-solved'):'blocked',primitiveCases:receipts,gaps,combinationRequest,combinationInputSHA256:combined?.inputSHA256??null,combinationResultSHA256:combined?await hashJSON(combined):null,combinations:combined,independentWrenchAudits:combined?audits:[],wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:[patternOnly?'Primitives are geometry/source/assembly validated load patterns only; every final combination must independently equilibrate. No standalone or modal result implied.':unilateral?'Every primitive must pass explicit BIM binding and nonlinear static equilibrium; an unbalanced uplift-only primitive remains blocked even if a combination could restore contact. Each combination is independently re-solved, not superposed. No linear or modal design receipt.':'Every primitive must pass the existing static full-contact/explicit support gate; an uplift-only primitive is not admitted even if a combination could restore contact.','Existing combination solver requires identical non-load inputs including surface load-source strings; use shared explicit source references when appropriate, never invent provenance.','Control extrema are not simultaneous action vectors; use the full per-combination results for design. No code factors inferred; no seismic, stability or formal approval.']}));
 checkJSON(report);
 const prefix=[sha,sourceRevision],files={'combination-report.json':JSON.stringify(report,null,2)+'\n','combination-gaps.csv':csv([['projectSHA256','sourceRevision','caseId','category','objectId','message'],...gaps.map(g=>[...prefix,g.caseId,g.category,g.objectId,g.message])])};
 if(combined){
  files['frame-combination-actions.csv']=csv(combinationMemberActionRows(combined,report.combinationResultSHA256));
  files['combination-balance.csv']=csv([['projectSHA256','sourceRevision','combinationId','modelSHA256','appliedFxN','appliedFyN','appliedFzN','appliedMxNm','appliedMyNm','appliedMzNm','reactionFxN','reactionFyN','reactionFzN','reactionMxNm','reactionMyNm','reactionMzNm','relativeForceError','relativeMomentError'],...audits.map(a=>[...prefix,a.combinationId,a.modelSHA256,...a.appliedForceN,...a.appliedMomentNm,...a.reactionForceN,...a.reactionMomentNm,a.relativeForceError,a.relativeMomentError])]);
  files['frame-control-actions.csv']=csv([['projectSHA256','sourceRevision','memberId','objectId','component','unit','minCombinationId','min','maxCombinationId','max'],...combined.frameMemberControls.flatMap(m=>m.localEndForces.map((v,i)=>[...prefix,m.id,m.objectId,['Fx','Fy','Fz','Mx','My','Mz'][i%6]+(i<6?'1':'2'),i%6<3?'N':'N m',v.min.caseId,v.min.value,v.max.caseId,v.max.value]))]);
 }
 const receipt={report,reportSHA256:await hashJSON(report),files};
 if(combined&&!unilateral)freshPreparedCombinations.set(receipt,{sha:receipt.reportSHA256,combined});
 return receipt;
}
