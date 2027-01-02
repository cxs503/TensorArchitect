/** WP-011: actual coupled preview -> host-scoped nominal quantity review, never physical takeoff. */
import {prepareSurfaceFootingNativePreview} from './surface-footing-native-preview.js';
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,hashJSON,csv,sha256,utf8,unique} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a));
export async function prepareSurfaceFootingBudgetReview(raw){
 const input=structuredClone(checkJSON(raw)),preview=await prepareSurfaceFootingNativePreview(input);
 const project=normalizeBuildingProject(input.surfaceRequest.project),materials=new Map(project.bim.materials.map(m=>[m.id,m]));
 const grouped=new Map();unique(preview.elements.map(e=>e.id),'review bar IDs');
 for(const e of preview.elements){
  const prop=n=>e.properties.find(p=>p.set==='TA_Reinforcement'&&p.name===n)?.value;
  const host=prop('HostId'),g=e.geometry,rho=materials.get(e.materialId)?.density;
  if(!host||prop('SourceProjectSHA256')!==preview.projectSHA256||prop('SourceRevision')!==preview.sourceRevision||prop('QuantityEligible')!==false||prop('EngineeringApproved')!==false||g.kind!=='segment'||g.section!=='circle'||g.wallThickness!==0||!(g.diameter>0)||!Number.isFinite(rho)||rho<=0)fail('Invalid candidate quantity source');
  const L=Math.hypot(...g.end.map((x,i)=>x-g.start[i])),mass=Math.PI*g.diameter**2/4*L*rho;
  if(!Number.isFinite(mass)||mass<=0||!near(L,prop('BarLength'))||!near(g.diameter,prop('NominalDiameter')))fail('Invalid candidate geometry quantity');
  const group=grouped.get(host)??[];group.push({id:e.id,levelId:e.levelId,mass});grouped.set(host,group);
 }
 const rows=[];
 for(const c of [...preview.coverage].sort((a,b)=>a.objectId.localeCompare(b.objectId))){
  const group=grouped.get(c.objectId)??[],ready=c.status==='native-review-candidates-prepared';grouped.delete(c.objectId);
  if(group.length!==c.barCount||group.some(e=>e.levelId!==c.levelId)||ready!==Boolean(group.length))fail('Host candidate coverage mismatch');
  const source=c.kind==='foundation'?preview.footing.coverage.find(r=>r.objectId===c.objectId):preview.surface.reviews.find(r=>r.objectId===c.objectId);
  const mass=ready?group.reduce((n,e)=>n+e.mass,0):null;
  if(ready&&(!near(mass,c.kind==='foundation'?source?.nominalMassKg:source?.quantity?.massKg)||group.some(e=>!source.elementIds.includes(e.id))))fail('Host nominal mass mismatch');
  rows.push({objectId:c.objectId,levelId:c.levelId,kind:c.kind,status:c.status,unit:'kg',barCount:c.barCount,nominalKg:mass,quantityClass:'review-only',physicalQuantity:null,unitRate:null,cost:null});
 }
 if(grouped.size)fail('Unmapped review bars');
 const report={format:'tensorarchitect-surface-footing-budget-review',schemaVersion:1,projectSHA256:preview.projectSHA256,sourceRevision:preview.sourceRevision,combinationSHA256:preview.combinationSHA256,elementsSHA256:preview.elementsSHA256,rows,quantityRelease:false,engineeringApproved:false,budgetAmount:null};
 const fields=['objectId','levelId','kind','status','unit','barCount','nominalKg','quantityClass','physicalQuantity','unitRate','cost'];
 const pins=['projectSHA256','sourceRevision','combinationSHA256','elementsSHA256'];
 const content=csv([[...pins,...fields],...rows.map(r=>[...pins.map(k=>report[k]),...fields.map(k=>r[k])])]);
 const file={name:'surface-footing-budget-review.csv',content,byteCount:utf8.encode(content).length,sha256:await sha256(content)};
 return {preview,report,file,reviewSHA256:await hashJSON({report,file})};
}

/** Compare two externally pinned reviews by re-solving both current inputs. Candidate quantities only. */
export async function receiveSurfaceFootingBudgetRevision(beforeRaw,afterRaw,beforeSaved,afterSaved,pins){
 const beforeInput=structuredClone(checkJSON(beforeRaw)),afterInput=structuredClone(checkJSON(afterRaw));
 const p=normalizeBuildingProject(beforeInput.surfaceRequest.project),q=normalizeBuildingProject(afterInput.surfaceRequest.project);
 if(p.id!==q.id||q.revision<=p.revision)fail('Expected newer revision of same project');
 const expected=[pins?.beforeReviewSHA256,pins?.afterReviewSHA256],saved=[beforeSaved,afterSaved];
 for(let i=0;i<2;i++){
  const s=saved[i];
  if(!/^[a-f0-9]{64}$/.test(expected[i]??'')||!s||await hashJSON({report:s.report,file:s.file})!==expected[i]||s.reviewSHA256!==expected[i])fail('Stale or changed surface budget review');
 }
 const before=await prepareSurfaceFootingBudgetReview(beforeInput),after=await prepareSurfaceFootingBudgetReview(afterInput);
 if(before.reviewSHA256!==expected[0]||after.reviewSHA256!==expected[1])fail('Stale or changed surface budget replay');
 async function byHost(review){
  const groups=new Map();unique(review.report.rows.map(r=>r.objectId),'budget revision host IDs');
  for(const e of review.preview.elements){
   const host=e.properties.find(p=>p.set==='TA_Reinforcement'&&p.name==='HostId')?.value;
   const group=groups.get(host)??[];group.push({id:e.id,geometry:e.geometry,materialId:e.materialId,levelId:e.levelId});groups.set(host,group);
  }
  const rows=new Map();for(const r of review.report.rows){
   const group=groups.get(r.objectId)??[];groups.delete(r.objectId);
   rows.set(r.objectId,{...r,geometrySHA256:group.length?await hashJSON(group.sort((a,b)=>a.id.localeCompare(b.id))):null});
  }
  if(groups.size)fail('Unmapped revision bars');return rows;
 }
 const a=await byHost(before),b=await byHost(after);
 const rows=[...new Set([...a.keys(),...b.keys()])].sort().map(objectId=>{
  const x=a.get(objectId),y=b.get(objectId),comparable=x&&y&&x.levelId===y.levelId&&x.kind===y.kind&&x.nominalKg!==null&&y.nominalKg!==null;
  return {objectId,beforeLevelId:x?.levelId??null,afterLevelId:y?.levelId??null,beforeKind:x?.kind??null,afterKind:y?.kind??null,beforeStatus:x?.status??'not-covered',afterStatus:y?.status??'not-covered',beforeNominalKg:x?.nominalKg??null,afterNominalKg:y?.nominalKg??null,deltaNominalKg:comparable?y.nominalKg-x.nominalKg:null,geometryUnchanged:comparable?x.geometrySHA256===y.geometrySHA256:null,unit:'kg',quantityClass:'review-only',physicalQuantity:null,unitRate:null,cost:null};
 });
 const report={format:'tensorarchitect-surface-footing-budget-revision',schemaVersion:1,projectId:p.id,beforeRevision:p.revision,afterRevision:q.revision,beforeProjectSHA256:before.report.projectSHA256,afterProjectSHA256:after.report.projectSHA256,beforeReviewSHA256:expected[0],afterReviewSHA256:expected[1],rows,quantityRelease:false,engineeringApproved:false,budgetAmount:null};
 const keys=['objectId','beforeLevelId','afterLevelId','beforeKind','afterKind','beforeStatus','afterStatus','beforeNominalKg','afterNominalKg','deltaNominalKg','geometryUnchanged','unit','quantityClass','physicalQuantity','unitRate','cost'];
 const fields=['projectId','beforeRevision','afterRevision','beforeProjectSHA256','afterProjectSHA256','beforeReviewSHA256','afterReviewSHA256'];
 const content=csv([[...fields,...keys],...rows.map(r=>[...fields.map(k=>report[k]),...keys.map(k=>r[k])])]);
 const file={name:'surface-footing-budget-revision.csv',content,byteCount:utf8.encode(content).length,sha256:await sha256(content)};
 return {report,file,revisionSHA256:await hashJSON({report,file})};
}
