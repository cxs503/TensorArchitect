/** WP-011: bind existing footing strength/reference delivery to current native BIM.
 * No inferred support, soil conditions or construction approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,rows,unique,id,hashJSON,csv,sha256,utf8} from '../production-data.js';
import {solveMultiSurfaceLoadCombinations,snapshotFreshMultiSurfaceCombination} from '../structural/multi-surface-load-combinations.js';
import {buildFootingScreenedReference} from './footing-strength-screen.js';
const fail=m=>{throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8;
export async function buildBimFootingScreenedReference(raw){
 return buildReference(raw);
}
export async function buildBimFootingScreenedReferenceFromFreshCombination(raw,fresh){
 if(fresh===undefined)fail('Expected same-process fresh linear combination result');
 return buildReference(raw,fresh);
}
async function buildReference(raw,fresh){
 const p=plain(structuredClone(checkJSON(raw)),['project','expectedProjectSHA256','combinationRequest','expectedCombinationSHA256','assignments','ledgers','trials','conditions'],'BIM footing reference');
 const project=normalizeBuildingProject(p.project),projectSHA256=await hashJSON(project);
 if(project.schemaVersion!==2||projectSHA256!==p.expectedProjectSHA256)fail('Stale current BIM');
 if(!p.combinationRequest.cases?.length||p.combinationRequest.cases.some(c=>c.request.expectedSourceRevision!==project.revision||c.request.expectedSourceModelSHA256!==projectSHA256))fail('Combination source is not current BIM');
 const combination=await (fresh===undefined?solveMultiSurfaceLoadCombinations(p.combinationRequest):snapshotFreshMultiSurfaceCombination(fresh)),combinationSHA256=await hashJSON(combination);
 if(combination.inputSHA256!==await hashJSON(p.combinationRequest))fail('Stale combination input');
 if(combinationSHA256!==p.expectedCombinationSHA256||combination.sourceRevision!==project.revision||combination.sourceModelSHA256!==projectSHA256)fail('Stale combination result');
 const expected={sourceRevision:project.revision,sourceModelSHA256:projectSHA256,combinationSHA256};
 const feet=combination.results[0].request.model.footings,byId=new Map(feet.map(f=>[f.id,f])),cases=new Map(combination.results.map(c=>[c.id,c]));
 unique(feet.map(f=>id(f.objectId)),'Footing BIM identities');
 // Never discard a stale or foreign supplied row while isolating unsupported hosts.
 for(const [key,perCase] of [['assignments',false],['trials',false],['ledgers',true],['conditions',true]]){
  const rr=rows(p[key],key,1600);unique(rr.map(r=>JSON.stringify(perCase?[r.footingId,r.caseId]:[r.footingId])),key);
  for(const r of rr)if(!byId.has(r.footingId)||byId.get(r.footingId).objectId!==r.objectId||r.combinationSHA256!==combinationSHA256||(perCase&&(!cases.has(r.caseId)||r.caseModelSHA256!==cases.get(r.caseId).result.modelSHA256)))fail('Stale or foreign footing '+key);
 }
 const objects=listBimObjects(project).filter(o=>o.category==='foundation'&&o.phase!=='demolished'),coverage=[],eligible=new Set();
 for(const f of feet){
  const o=objects.find(v=>v.id===f.objectId),base={footingId:f.id,objectId:f.objectId,levelId:o?.levelId??null,objectSHA256:null};
  let reason=null;
  if(!o||o.source!=='bim'||o.locked||o.geometry?.kind!=='box'||!near(o.geometry.rotation/90,Math.round(o.geometry.rotation/90)))reason='Explicit unlocked axis-aligned native footing required';
  const level=project.levels.find(v=>v.id===o?.levelId),building=project.buildings.find(v=>v.id===level?.buildingId);
  if(!reason&&(!level||!building||level.locked||building.locked))reason='Missing or locked footing level/building';
  if(!reason){
   const {min,max}=o.bounds,h=max[2]-min[2],L=max[0]-min[0],B=max[1]-min[1],center=[(max[0]+min[0])/2,(max[1]+min[1])/2,max[2]];
   if(!center.every((v,i)=>near(v,f.centerM[i]))||!near(L,f.lengthM)||!near(B,f.widthM)||!near(o.quantities.netVolume,L*B*h))reason='Native footing plan or top reference differs from analysis';
   else if(p.trials.some(t=>t.footingId===f.id&&(!near(t.thicknessMm/1000,h)||!near(t.topElevationM,max[2])))||p.ledgers.some(l=>l.footingId===f.id&&!near(l.thicknessM,h)))reason='Native footing thickness differs from supplied trial or gravity ledger';
   else {base.objectSHA256=await hashJSON({id:o.id,geometry:o.geometry,level,building});eligible.add(f.id);}
  }
  coverage.push({...base,status:reason?'geometry-blocked':'geometry-bound',reason});
 }
 for(const o of objects.filter(o=>!feet.some(f=>f.objectId===o.id)))coverage.push({footingId:null,objectId:o.id,levelId:o.levelId,objectSHA256:null,status:'missing-analysis-object',reason:'No explicit footing analysis mapping'});
 const selected=k=>p[k].filter(r=>eligible.has(r.footingId));
 const reference=await buildFootingScreenedReference(combination,expected,selected('assignments'),selected('ledgers'),selected('trials'),selected('conditions'));
 for(const row of coverage){const r=reference.report.coverage.find(v=>v.footingId===row.footingId);row.cases=combination.results.map(c=>({caseId:c.id,caseModelSHA256:c.result.modelSHA256,status:row.status==='geometry-bound'?(r?.cases.find(x=>x.caseId===c.id)?.status??'missing-screen-row'):row.status}));row.referenceStatus=row.status==='geometry-bound'?r?.referenceStatus??'missing-reference':row.status;row.barCount=row.status==='geometry-bound'?r?.barCount??null:null;}
 const content=csv([['sourceRevision','projectSHA256','combinationSHA256','objectId','levelId','footingId','objectSHA256','geometryStatus','reason','caseId','caseModelSHA256','strengthStatus','referenceStatus','barCount'],...coverage.flatMap(r=>r.cases.map(c=>[project.revision,projectSHA256,combinationSHA256,r.objectId,r.levelId,r.footingId,r.objectSHA256,r.status,r.reason,c.caseId,c.caseModelSHA256,c.status,r.referenceStatus,r.barCount]))]);
 return {format:'tensorarchitect-bim-footing-screened-reference',schemaVersion:1,projectSHA256,sourceRevision:project.revision,combinationSHA256,coverage,reference,coverageFile:{name:'native-footing-coverage.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},engineeringApproved:false,readyForConstruction:false,quantityRelease:false,wholeBuildingVerified:false,limitations:['Explicit native footing geometry only; no inferred support or geotechnical verification. Other analysis components are not BIM-verified here. Reference files and bounded strength screens are candidates only; no steel BIM adoption or formal acceptance.']};
}
