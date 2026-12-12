/** Source-replayed sampled plate/wall action schedules, not design resistance. */
import {recoverCoupledFootingActions} from './coupled-footing-actions.js';
import {assembleWallPlateFrameSystem} from './plate-frame-coupling.js';
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=(v,n)=>{if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))fail(n+' SHA-256');return v;};
function basis(q){const m=structuredClone(q.model);delete m.frame.loadCases;for(const e of m.plate.elements)delete e.pressurePa;for(const n of m.wall.nodes){delete n.force;delete n.loadSource;}return {format:q.format,schemaVersion:q.schemaVersion,model:m,footings:q.footings,expectedSourceModelSHA256:q.expectedSourceModelSHA256,expectedSourceRevision:q.expectedSourceRevision};}
const keysP=['Mx','My','Mxy','Qx','Qy'],keysW=['Nu','Nv','Nuv'];
const named=(keys,v)=>Object.fromEntries(keys.map((k,i)=>[k,finite(v[i],k)]));
const centroid=pts=>pts[0].map((_,j)=>pts.reduce((s,p)=>s+p[j],0)/pts.length);
export async function buildCoupledPlateWallActionSchedules(input){
 checkJSON(input);const p=plain(structuredClone(input),['format','schemaVersion','expectedSourceModelSHA256','expectedSourceRevision','bindings','cases'],'plate wall schedules');
 if(p.format!=='tensorarchitect-coupled-plate-wall-action-schedules'||p.schemaVersion!==1)fail('format');
 const sourceModelSHA256=digest(p.expectedSourceModelSHA256,'model'),sourceRevision=finite(p.expectedSourceRevision,'revision',0,Number.MAX_SAFE_INTEGER);if(!Number.isSafeInteger(sourceRevision))fail('revision');
 const bindings=rows(p.bindings,'element bindings',1000).map(v=>{plain(v,['kind','elementId','objectId','source'],'binding');if(!['plate','wall'].includes(v.kind))fail('binding kind');return {kind:v.kind,elementId:id(v.elementId),objectId:id(v.objectId),source:text(v.source,'mapping source',4000)};});
 const key=(k,e)=>k+':'+e;unique(bindings.map(b=>key(b.kind,b.elementId)),'element binding');const bm=new Map(bindings.map(b=>[key(b.kind,b.elementId),b]));
 const cases=rows(p.cases,'independently solved cases',16);if(!cases.length)fail('cases required');unique(cases.map(c=>id(c.caseId)),'case id');
 let basisSHA256=null;const caseReceipts=[],plateRows=[],wallRows=[];
 for(const c of cases){plain(c,['caseId','recoveryInput','expectedRecoverySHA256'],'case');const caseId=id(c.caseId),expected=digest(c.expectedRecoverySHA256,'recovery'),r=await recoverCoupledFootingActions(c.recoveryInput),recoverySHA256=await hashJSON(r);
  if(r.status!=='partial-static-action-recovery'||r.sourceModelSHA256!==sourceModelSHA256||r.sourceRevision!==sourceRevision||r.loadCase.id!==caseId||recoverySHA256!==expected)fail('Stale or mismatched recovery');
  const q=c.recoveryInput.feedbackInput,b=await hashJSON(basis(q));if(basisSHA256!==null&&b!==basisSHA256)fail('Different non-load basis');basisSHA256=b;
  const actualKeys=[...r.plateElements.map(e=>key('plate',e.id)),...r.wallElements.map(e=>key('wall',e.id))];if(actualKeys.length!==bm.size||actualKeys.some(k=>!bm.has(k)))fail('Exact element binding coverage required');
  const a=assembleWallPlateFrameSystem(q.model),pn=new Map(a.b.nodes.map(n=>[n.id,[n.xM,n.yM,a.z]])),wn=new Map(a.wall.nodes.map(n=>[n.id,n.position]));
  const common={caseId,recoverySHA256};
  for(const e of r.plateElements){const binding=bm.get(key('plate',e.id)),pts=e.nodeIds.map(n=>pn.get(n));
   for(const g of e.gaussPoints){const N=[(1-g.r)*(1-g.s),(1+g.r)*(1-g.s),(1+g.r)*(1+g.s),(1-g.r)*(1+g.s)].map(v=>v/4),positionM=pts[0].map((_,j)=>pts.reduce((s,v,i)=>s+N[i]*v[j],0));plateRows.push({...common,...binding,nodeIds:e.nodeIds,positionM,r:g.r,s:g.s,areaWeightM2:g.areaWeightM2,pressurePa:e.pressurePa,...named(keysP,[...g.bendingMomentPerWidthNmPerM,...g.transverseShearPerWidthNPerM])});}
  }
  for(const e of r.wallElements){const binding=bm.get(key('wall',e.id)),t=q.model.wall.thicknessM;wallRows.push({...common,...binding,nodeIds:e.nodeIds,positionM:centroid(e.nodeIds.map(n=>wn.get(n))),areaM2:e.areaM2,thicknessM:t,axes:r.wallAxes,stressPa:e.stress,...named(keysW,e.stress.map(v=>v*t))});}
  caseReceipts.push({caseId,recoverySHA256,modelSHA256:r.modelSHA256,feedbackSHA256:r.feedbackSHA256,loadCase:r.loadCase,execution:r.execution});
 }
 const controls=(rs,ks)=>{const groups=new Map();for(const r of rs){const k=r.objectId;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}return [...groups].map(([objectId,rr])=>({objectId,components:ks.map(component=>{const min=rr.reduce((a,b)=>b[component]<a[component]?b:a),max=rr.reduce((a,b)=>b[component]>a[component]?b:a);return {component,min,max};})}));};
 const out={format:'tensorarchitect-coupled-plate-wall-action-schedules-result',schemaVersion:1,status:'sampled-actions-recovered',sourceModelSHA256,sourceRevision,basisSHA256,inputSHA256:await hashJSON(p),caseReceipts,plateRows,wallRows,plateControls:controls(plateRows,keysP),wallControls:controls(wallRows,keysW),units:{positionM:'m',areaWeightM2:'m²',pressurePa:'Pa',Mx:'N*m/m',My:'N*m/m',Mxy:'N*m/m',Qx:'N/m',Qy:'N/m',Nu:'N/m',Nv:'N/m',Nuv:'N/m',stressPa:'Pa'},allRequiredCasesVerified:false,physicalBIMMappingVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Only explicitly supplied independently solved static cases on identical non-load and soil basis; no nonlinear superposition or automatic load factors.','Plate values are Gauss point samples in original MITC4 local convention, wall values CST element stress times thickness in supplied wall axes. Component controls are individual signed sample extrema, never simultaneous design actions or full spatial envelopes.','Explicit element-to-object references are caller supplied, not independently verified current BIM geometry. No plate membrane, wall bending, complete building, reinforcement or code approval.']};checkJSON(out);return out;
}
