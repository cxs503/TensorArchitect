/** Explicit load combinations for the existing multi-surface static candidate. SI. */
import {assembleMultiSurfaceFrameSystem,solveMultiSurfaceFrame,solveMultiSurfaceFrameUnilateral} from './multi-surface-frame.js';
import {reviewGlobalWrench} from './global-wrench-review.js';
import {checkJSON,plain,rows,finite,id,text,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
function vector(v,n,label){if(!Array.isArray(v)||v.length!==n)fail(label+' length');return v.map(x=>finite(x,label));}
function split(request){
 const m=structuredClone(request.model),f=m.frame;
 if(!Array.isArray(f.loadCases)||f.loadCases.length!==1)fail('Exactly one primitive load case required');
 const c=f.loadCases[0],nodes=new Set(f.nodes.map(n=>n.id)),nodal=new Map();
 id(c.id,'primitive frame case');text(c.source,'primitive frame load source',4000);
 for(const l of rows(c.nodalLoads??[],'nodal loads',f.nodes.length)){
  plain(l,['nodeId','forces','moments'],'nodal load');if(!nodes.has(l.nodeId)||nodal.has(l.nodeId))fail('Unknown or duplicate nodal load');
  nodal.set(l.nodeId,[...vector(l.forces,3,'force'),...vector(l.moments,3,'moment')]);
 }
 c.id='load-pattern';c.name='load-pattern';c.source='explicit combination provenance';c.nodalLoads=[];
 const pressure=m.plates.map(p=>p.model.elements.map(e=>{const v=finite(e.pressurePa,'plate pressure');e.pressurePa=0;return v;}));
 const wall=m.walls.map(w=>w.model.nodes.map(n=>{const v=vector(n.force,2,'wall force');n.force=[0,0];return v;}));
 return {m,nodal,pressure,wall};
}
/** Every case is a full source-bound request; only the represented explicit loads may differ. */
const freshLinearResults=new WeakMap();
export async function solveMultiSurfaceLoadCombinations(raw){
 const result=await solveCombinations(raw,false);
 freshLinearResults.set(result,await hashJSON(result));
 return result;
}
/** Same-process receipt only: never trust a deserialized or edited result as freshly solved.
 * Return a private snapshot to prevent caller mutation during downstream async checks. */
export async function snapshotFreshMultiSurfaceCombination(result){
 const digest=freshLinearResults.get(result);
 if(!digest)fail('Expected same-process fresh linear combination result');
 const snapshot=structuredClone(result);
 if(await hashJSON(snapshot)!==digest)fail('Fresh linear combination result was modified');
 return snapshot;
}
/** Explicit nonlinear static candidate; never a linear/modal or signed design receipt. */
export async function solveMultiSurfaceUnilateralLoadCombinations(raw){return solveCombinations(raw,true);}
async function solveCombinations(raw,unilateral){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','cases','combinations',...(unilateral?['unilateralContactSource']:[])],'multi surface combinations');
 const format=unilateral?'tensorarchitect-multi-surface-unilateral-load-combinations':'tensorarchitect-multi-surface-load-combinations';
 if(p.format!==format||p.schemaVersion!==1)fail('Unsupported multi surface combination request');
 const contactSource=unilateral?text(p.unilateralContactSource,'explicit unilateral contact review source',4000):null;
 const cases=rows(p.cases,'cases',20),combinations=rows(p.combinations,'combinations',20);
 if(!cases.length||!combinations.length)fail('Explicit cases and combinations required');
 unique(cases.map(c=>id(c.id)),'case IDs');unique(combinations.map(c=>id(c.id)),'combination IDs');
 const parts=[],caseById=new Map();let structuralSHA256,sourceRevision,sourceModelSHA256;
 for(const c of cases){
  plain(c,['id','source','request'],'primitive case');text(c.source,'case source',4000);
  const r=plain(c.request,['format','schemaVersion','model','expectedModelSHA256','expectedSourceModelSHA256','expectedSourceRevision'],'primitive request');
  if(r.format!=='tensorarchitect-multi-surface-frame'||r.schemaVersion!==1||await hashJSON(r.model)!==r.expectedModelSHA256)fail('Stale primitive model binding');
  if(unilateral){
   // Validate each primitive topology/load/source without demanding an equilibrium
   // for a primitive considered only as a signed load pattern.
   if(r.model.frame.loadCases[0]?.id!==c.id)fail('Primitive case identity mismatch');
   const a=await assembleMultiSurfaceFrameSystem(r);
   if(!a.feet.length)fail('Explicit footings required for unilateral combinations');
  }
  const s=split(r),digest=await hashJSON(s.m);
  if(!parts.length){structuralSHA256=digest;sourceRevision=r.expectedSourceRevision;sourceModelSHA256=r.expectedSourceModelSHA256;}
  if(digest!==structuralSHA256||r.expectedSourceRevision!==sourceRevision||r.expectedSourceModelSHA256!==sourceModelSHA256)fail('Cases do not share one structural/source revision');
  const part={...s,id:c.id,source:c.source,modelSHA256:r.expectedModelSHA256};parts.push(part);caseById.set(c.id,part);
 }
 const results=[];
 for(const c of combinations){
  plain(c,['id','source','factors'],'combination');text(c.source,'combination coefficient source',4000);
  const factors=rows(c.factors,'factors',cases.length);unique(factors.map(f=>id(f.caseId)),'factor case IDs');
  if(factors.length!==cases.length)fail('Explicit factor required for each case, including zero');
  const coefficients=new Map();for(const f of factors){plain(f,['caseId','factor'],'factor');if(!caseById.has(f.caseId))fail('Unknown factor case');coefficients.set(f.caseId,finite(f.factor,'factor',-100,100));}
  if([...coefficients.values()].every(x=>x===0))fail('All-zero combination');
  const sum=fn=>finite(parts.reduce((a,s)=>a+coefficients.get(s.id)*fn(s),0),'combined load');
  const m=structuredClone(parts[0].m),load=m.frame.loadCases[0];load.id=c.id;load.name=c.id;load.source=c.source;
  load.nodalLoads=m.frame.nodes.map(n=>{const v=Array.from({length:6},(_,i)=>sum(s=>s.nodal.get(n.id)?.[i]??0));return {nodeId:n.id,forces:v.slice(0,3),moments:v.slice(3)};}).filter(l=>[...l.forces,...l.moments].some(x=>x!==0));
  m.plates.forEach((p,i)=>p.model.elements.forEach((e,j)=>{e.pressurePa=sum(s=>s.pressure[i][j]);}));
  m.walls.forEach((w,i)=>w.model.nodes.forEach((n,j)=>{n.force=[0,1].map(k=>sum(s=>s.wall[i][j][k]));}));
  const request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model:m,expectedModelSHA256:await hashJSON(m),expectedSourceRevision:sourceRevision,expectedSourceModelSHA256:sourceModelSHA256};
  const result=await (unilateral?solveMultiSurfaceFrameUnilateral(request):solveMultiSurfaceFrame(request));
  const audit=unilateral?reviewGlobalWrench(m,result):null;
  results.push({id:c.id,source:c.source,factors,request,result,...(unilateral?{independentWrenchAudit:audit}:{})});
 }
 const frameMemberControls=results[0].result.frameMembers.map((member,i)=>({id:member.id,objectId:member.objectId,localEndForces:member.localEndForces.map((_,j)=>{const v=results.map(r=>({caseId:r.id,value:r.result.frameMembers[i].localEndForces[j]}));return {min:v.reduce((a,b)=>b.value<a.value?b:a),max:v.reduce((a,b)=>b.value>a.value?b:a)};})}));
 return {format:format+'-result',schemaVersion:1,status:unilateral?'candidate-static-unilateral-combinations':'candidate-static-explicit-combinations',...(unilateral?{unilateralContactSource:contactSource}:{}),sourceRevision,sourceModelSHA256,structuralSHA256,inputSHA256:await hashJSON(p),cases:parts.map(({id,source,modelSHA256})=>({id,source,modelSHA256})),results,frameMemberControls,engineeringApproved:false,readyForConstruction:false,limitations:[unilateral?'Explicit signed load coefficients only; each combined load is independently re-solved with compression-only Winkler contact. No result superposition, seismic use or design approval.':'Explicit signed coefficients only; no normative combinations inferred. Every combination is solved, with the existing full-contact linear soil gate.','Only explicit nodal, plate pressure and wall membrane loads; no gravity, member loads, seismic, stability, material design or construction approval.']};
}
