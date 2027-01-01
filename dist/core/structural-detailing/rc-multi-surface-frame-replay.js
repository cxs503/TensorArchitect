/** Fresh coupled combinations -> simultaneous discrete RC section demands. SI frame forces. */
import {solveMultiSurfaceLoadCombinations,solveMultiSurfaceUnilateralLoadCombinations,snapshotFreshMultiSurfaceCombination} from '../structural/multi-surface-load-combinations.js';
import {solveRcBiaxialDemand} from './rc-biaxial-demand.js';
import {evaluateRcBiaxialStrain} from './rc-biaxial-strain.js';
import {checkJSON,plain,rows,unique,id,text,choice,finite,hashJSON,csv} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const axes=['+y','-y','+z','-z'];
const digest=(v,label)=>{if(typeof v!=='string'||! /^[a-f0-9]{64}$/.test(v))fail('Invalid '+label+' SHA256');return v;};
const near=(a,b)=>Math.abs(a-b)<=1e-8*Math.max(Math.abs(a),Math.abs(b),1e-12);
const equilibrium=(a,b)=>Math.abs(a-b)<=1e-6+1e-8*Math.max(Math.abs(a),Math.abs(b));
const weight=(a,r)=>(a[0]==='+'?1:-1)*(a[1]==='y'?r.Mz:-r.My)/1000;
function stations(e,L){
 if(!Array.isArray(e)||e.length!==12)fail('Twelve local end forces required');
 e.forEach(v=>finite(v,'end force'));
 const i={N:-e[0],Vy:e[1],Vz:e[2],T:-e[3],My:-e[4],Mz:-e[5]};
 const j={N:e[6],Vy:-e[7],Vz:-e[8],T:e[9],My:e[10],Mz:e[11]};
 const expected={...i,My:i.My-i.Vz*L,Mz:i.Mz+i.Vy*L};
 if(!Object.keys(j).every(k=>equilibrium(j[k],expected[k])))fail('Unsupported or unbalanced nodal-only member end actions');
 return [{station:'end-i',xM:0,frameActionsSI:i},{station:'end-j',xM:L,frameActionsSI:j}];
}
export async function replayRcMultiSurfaceFrame(raw){return replayFrame(raw,false);}
export async function replayRcMultiSurfaceFrameUnilateral(raw){return replayFrame(raw,true);}
/** For an already executed current linear combination only; persisted inputs use the original replay entry. */
const freshFrameReplays=new WeakMap();
export async function replayRcMultiSurfaceFrameFromFreshCombination(raw,fresh){
 const result=await replayFrame(raw,false,await snapshotFreshMultiSurfaceCombination(fresh));
 freshFrameReplays.set(result,await hashJSON(result));
 return result;
}
/** Only a same-process replay derived from a genuine fresh linear solve is reusable. */
export async function snapshotFreshRcMultiSurfaceFrame(result){
 const digest=freshFrameReplays.get(result);
 if(!digest)fail('Expected same-process fresh RC frame replay');
 const snapshot=structuredClone(result);
 if(await hashJSON(snapshot)!==digest)fail('Fresh RC frame replay was modified');
 return snapshot;
}
async function replayFrame(raw,unilateral,fresh){
 checkJSON(raw);const p=plain(structuredClone(raw),['format','schemaVersion','combinationRequest','expectedCombinationInputSHA256','expectedCombinationResultSHA256','members','invalidSectionPolicy'],'multi-surface RC replay');
 const format=unilateral?'tensorarchitect-rc-multi-surface-frame-unilateral-replay':'tensorarchitect-rc-multi-surface-frame-replay';
 if(p.format!==format||p.schemaVersion!==1)fail('Unsupported replay format');
 const inputDigest=digest(p.expectedCombinationInputSHA256,'combination input'),resultDigest=digest(p.expectedCombinationResultSHA256,'combination result');
 if(await hashJSON(p.combinationRequest)!==inputDigest)fail('Stale combination input');
 const r=fresh??await (unilateral?solveMultiSurfaceUnilateralLoadCombinations:solveMultiSurfaceLoadCombinations)(p.combinationRequest);
 if(r.inputSHA256!==inputDigest||await hashJSON(r)!==resultDigest)fail('Stale combination result');
 const f=r.results[0].request.model.frame,members=rows(p.members,'selected members',256);
 if(!members.length)fail('Explicit section mappings required');unique(members.map(m=>id(m.memberId)),'member mapping IDs');
 if(2*members.length*r.results.length>512)fail('Discrete station budget exceeded');
 const isolate=Object.hasOwn(p,'invalidSectionPolicy');
 if(isolate&&p.invalidSectionPolicy!=='isolate-explicit-section')fail('Unsupported invalid section policy');
 const output=[],blockedMembers=[];
 for(const m of members){
  plain(m,['memberId','objectId','sectionId','materialId','sectionAxes','basis','section'],'section mapping');
  const member=f.members.find(v=>v.id===id(m.memberId));
  if(!member||member.objectId!==id(m.objectId)||member.sectionId!==id(m.sectionId)||member.materialId!==id(m.materialId))fail('Member/object/section/material identity mismatch');
  const sec=f.sections.find(v=>v.id===member.sectionId);
  if(!sec)fail('Analysis section missing');
  let basis,x,y;
  // Only the explicit member-local mapping preflight can be isolated. Identity,
  // fresh global replay and actual numerical demand errors still fail closed.
  try{
   basis=text(m.basis,'section mapping basis',4000);
   const map=plain(m.sectionAxes,['x','y'],'section axes');x=choice(map.x,axes,'x axis');y=choice(map.y,axes,'y axis');
   if(x[1]===y[1])fail('Orthogonal signed transverse axes required');
   plain(m.section,['widthMm','depthMm','patches','concrete','steel','source'],'section');
   const b=finite(m.section.widthMm,'section width',50,10000)/1000,h=finite(m.section.depthMm,'section depth',50,10000)/1000;
   const ix=b*h**3/12,iy=h*b**3/12;
   if(!near(sec.A,b*h)||!near(sec.Iy,x[1]==='y'?ix:iy)||!near(sec.Iz,x[1]==='z'?ix:iy))fail('Explicit gross rectangular geometry does not match analysis section');
   if(isolate)evaluateRcBiaxialStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section:m.section,strain:{center:0,gradientXPerMm:0,gradientYPerMm:0,source:'Explicit section input preflight'}});
  }catch(e){
   if(!isolate||!(e instanceof TypeError||e instanceof RangeError))throw e;
   blockedMembers.push({memberId:member.id,objectId:member.objectId,status:'blocked-invalid-section-mapping',reason:e.message});continue;
  }
  const a=f.nodes.find(v=>v.id===member.from),z=f.nodes.find(v=>v.id===member.to),L=Math.hypot(...a.position.map((v,i)=>z.position[i]-v));
  if(!(L>0))fail('Invalid member length');
  const sectionSHA256=await hashJSON(m.section),actions=[];
  for(const c of r.results){
   const v=c.result.frameMembers.find(v=>v.id===member.id);
   if(!v||v.objectId!==member.objectId||v.from!==member.from||v.to!==member.to||c.result.modelSHA256!==c.request.expectedModelSHA256)fail('Coupled result identity mismatch');
   for(const s of stations(v.localEndForces,L)){
    const a=s.frameActionsSI,demand={axialKN:-a.N/1000,momentXKNm:weight(y,a),momentYKNm:weight(x,a),source:('Coupled '+c.id+' '+s.station+'; '+c.source).slice(0,4000)};
    const sectionalCheck=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:member.id,objectId:member.objectId,sourceResultSHA256:resultDigest,section:m.section,demand});
    actions.push({...s,caseId:c.id,caseModelSHA256:c.result.modelSHA256,localAxes:v.localAxes,demand,sectionalCheck});
   }
  }
  output.push({memberId:member.id,objectId:member.objectId,sectionId:member.sectionId,materialId:member.materialId,sectionSHA256,sectionAxes:{x,y},basis,lengthM:L,actions});
 }
 const omittedMemberIds=f.members.filter(v=>!output.some(m=>m.memberId===v.id)).map(v=>v.id);
 const unproven=output.flatMap(m=>m.actions.filter(a=>!a.sectionalCheck.converged).map(a=>({memberId:m.memberId,caseId:a.caseId,station:a.station})));
 return {format:format+'-result',schemaVersion:1,...(unilateral?{unilateralContactSource:r.unilateralContactSource}:{}),status:blockedMembers.length?(output.length?'partial-section-mappings':'blocked-section-mappings'):unproven.length?'section-equilibrium-not-demonstrated':'discrete-equilibrium-witnesses',...(isolate?{blockedMembers}:{}),inputSHA256:await hashJSON(p),sourceRevision:r.sourceRevision,sourceModelSHA256:r.sourceModelSHA256,combinationInputSHA256:inputDigest,combinationResultSHA256:resultDigest,selectedCaseIds:r.results.map(c=>c.id),omittedMemberIds,members:output,unproven,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,fullLengthVerified:false,limitations:[...(unilateral?['Each signed combination freshly solved with compression-only footing contact; not a linear or modal design receipt.']:[]),'Fresh coupled static nodal-only combinations; no componentwise envelope synthesis. Both end stations, constant N/V/T and linearly varying M; continuous resistance not established.','Gross rectangular geometry checked against elastic analysis A/Iy/Iz; explicit section-axis, material and centroid mapping still requires engineering review. No stiffness/steel/self-weight feedback.','Existing biaxial solver proves discrete equilibrium witnesses only, not capacity. Shear/torsion recorded but not checked. No surface/foundation design, second-order, seismic, anchorage or engineering approval.']};
}
export function rcMultiSurfaceActionsCSV(r){
 return csv([['sourceRevision','sourceModelSHA256','combinationResultSHA256','memberId','objectId','sectionId','materialId','sectionSHA256','caseId','caseModelSHA256','station','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','RcN_kN','RcMx_kNm','RcMy_kNm','equilibriumWitness','maxScaledResidual'],...r.members.flatMap(m=>m.actions.map(a=>[r.sourceRevision,r.sourceModelSHA256,r.combinationResultSHA256,m.memberId,m.objectId,m.sectionId,m.materialId,m.sectionSHA256,a.caseId,a.caseModelSHA256,a.station,a.xM,...['N','Vy','Vz','T','My','Mz'].map(k=>a.frameActionsSI[k]),a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm,a.sectionalCheck.converged,a.sectionalCheck.maxScaledResidual]))]);
}

/** Same-revision settlement sensitivity -> discrete RC equilibrium witnesses.
 * This is deliberately NOT an input adapter for ultimate-limit-state design. */
export async function buildRcSettlementMotionReference(motion,expected,condition){
 for(const x of [motion,expected,condition])checkJSON(x);
 [motion,expected,condition]=[motion,expected,condition].map(x=>structuredClone(x));
 const {verifyFootingSettlementMotionReference}=await import('./footing-net-cut.js');
 const {solveMultiSurfaceFramePrescribedMotion}=await import('../structural/multi-surface-frame.js');
 await verifyFootingSettlementMotionReference(motion,expected);
 plain(condition,['basis','source','motionSHA256','members'],'Settlement RC reference');
 if(condition.basis!=='reviewed-quasi-permanent-settlement-sensitivity-only'||condition.motionSHA256!==expected.motionSHA256)fail('Settlement sensitivity only; stale or unsupported design combination');
 const source=text(condition.source,'Sensitivity source',4000),mapping=rows(condition.members,'Explicit RC mappings',256);
 if(!mapping.length)fail('Explicit section mappings required');
 unique(mapping.map(m=>id(m.memberId)),'Settlement member mapping IDs');
 const byId=new Map(mapping.map(m=>[m.memberId,m])),conditionSHA256=await hashJSON(condition);
 const cases=[],records=[],coverage=[];
 unique(motion.report.cases.map(c=>id(c.caseId)),'Settlement case IDs');
 if(4*mapping.length*motion.report.cases.length>512)fail('Settlement station budget exceeded');
 for(const c of motion.report.cases){
  if(await hashJSON(c.binding)!==c.bindingSHA256||c.binding.sourceRevision!==motion.report.sourceRevision||c.binding.sourceModelSHA256!==motion.report.sourceModelSHA256||c.binding.combinationSHA256!==expected.combinationSHA256||c.binding.settlementSHA256!==expected.settlementSHA256)fail('Stale settlement case binding');
  // Keep the entire source-bound member roster even when no motion solve is possible.
  const inventory=rows(c.binding.memberInventory,'Settlement source member inventory (rebuild older motion package)',10000);
  unique(inventory.map(v=>id(v.memberId)),'Settlement inventory member IDs');
  unique(inventory.map(v=>id(v.objectId)),'Settlement inventory object IDs');
  for(const v of inventory){plain(v,['memberId','objectId','sectionId','materialId'],'Settlement inventory member');id(v.sectionId);id(v.materialId);}
  const inventoryById=new Map(inventory.map(v=>[v.memberId,v]));
  for(const m of mapping){
   const v=inventoryById.get(m.memberId);
   if(!v||v.objectId!==m.objectId||v.sectionId!==m.sectionId||v.materialId!==m.materialId)fail('Settlement inventory member/object/section/material identity mismatch');
  }
  if(c.status==='incomplete-settlement-motion-input'){
   cases.push({caseId:c.caseId,status:c.status,bindingSHA256:c.bindingSHA256});
   for(const v of inventory)coverage.push({caseId:c.caseId,memberId:v.memberId,objectId:v.objectId,status:'missing-settlement-motion',actionCount:0,missingSectionMapping:!byId.has(v.memberId)});
   continue;
  }
  if(c.status!=='fixed-base-motion-sensitivity-only')fail('Unknown settlement motion status');
  const [baseline,shifted]=await Promise.all([solveMultiSurfaceFramePrescribedMotion(c.zeroRequest),solveMultiSurfaceFramePrescribedMotion(c.motionRequest)]);
  if(await hashJSON(baseline)!==await hashJSON(c.baseline)||await hashJSON(shifted)!==await hashJSON(c.shifted))fail('Stale or mismatched fresh settlement replay');
  const f=c.zeroRequest.model.frame,actual=new Map(f.members.map(m=>[m.id,m]));
  if(await hashJSON(inventory)!==await hashJSON(f.members.map(v=>({memberId:v.id,objectId:v.objectId,sectionId:v.sectionId,materialId:v.materialId}))))fail('Settlement source member inventory mismatch');
  if(mapping.some(m=>!actual.has(m.memberId)))fail('Unknown settlement member mapping');
  const baseMap=new Map(baseline.frameMembers.map(m=>[m.id,m])),shiftMap=new Map(shifted.frameMembers.map(m=>[m.id,m]));
  const baseSHA256=await hashJSON(baseline),shiftSHA256=await hashJSON(shifted);
  for(const member of f.members){
   const m=byId.get(member.id);
   const base={caseId:c.caseId,memberId:member.id,objectId:member.objectId};
   if(!m){coverage.push({...base,status:'missing-explicit-section-mapping',actionCount:0});continue;}
   plain(m,['memberId','objectId','sectionId','materialId','sectionAxes','basis','section'],'Settlement section mapping');
   if(member.objectId!==id(m.objectId)||member.sectionId!==id(m.sectionId)||member.materialId!==id(m.materialId))fail('Settlement member/object/section/material identity mismatch');
   const sec=f.sections.find(v=>v.id===member.sectionId),map=plain(m.sectionAxes,['x','y'],'section axes'),x=choice(map.x,axes,'x axis'),y=choice(map.y,axes,'y axis');
   if(x[1]===y[1])fail('Orthogonal signed transverse axes required');
   const b=finite(m.section.widthMm,'section width',50,10000)/1000,h=finite(m.section.depthMm,'section depth',50,10000)/1000,ix=b*h**3/12,iy=h*b**3/12;
   if(!sec||!near(sec.A,b*h)||!near(sec.Iy,x[1]==='y'?ix:iy)||!near(sec.Iz,x[1]==='z'?ix:iy))fail('Explicit gross rectangular geometry does not match analysis section');
   const basis=text(m.basis,'Section mapping basis',4000),a=f.nodes.find(v=>v.id===member.from),z=f.nodes.find(v=>v.id===member.to),L=Math.hypot(...a.position.map((v,i)=>z.position[i]-v));
   if(!(L>0))fail('Invalid settlement member length');
   const sectionSHA256=await hashJSON(m.section);
   const binding={...base,sourceRevision:motion.report.sourceRevision,sourceModelSHA256:motion.report.sourceModelSHA256,motionSHA256:expected.motionSHA256,conditionSHA256,caseBindingSHA256:c.bindingSHA256,sectionId:m.sectionId,materialId:m.materialId,sectionSHA256,sectionAxes:{x,y},basis,baseSHA256,shiftSHA256};
   const bindingSHA256=await hashJSON(binding),before=baseMap.get(member.id),after=shiftMap.get(member.id);
   if(!before||!after||[before,after].some(v=>v.objectId!==member.objectId||v.from!==member.from||v.to!==member.to)||await hashJSON(before.localAxes)!==await hashJSON(after.localAxes))fail('Settlement result member identity mismatch');
   const start=records.length;
   for(const [state,v,resultSHA256] of [['zero-motion',before,baseSHA256],['settled-motion',after,shiftSHA256]]){
    for(const s of stations(v.localEndForces,L)){
     const a=s.frameActionsSI,demand={axialKN:-a.N/1000,momentXKNm:weight(y,a),momentYKNm:weight(x,a),source:('Quasi-permanent sensitivity '+c.caseId+' '+state+' '+s.station+'; '+source).slice(0,4000)};
     const sectionalCheck=await solveRcBiaxialDemand({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:member.id,objectId:member.objectId,sourceResultSHA256:resultSHA256,section:m.section,demand});
     records.push({...base,...s,state,resultSHA256,sectionSHA256,bindingSHA256,demand,sectionalCheck});
    }
   }
   const actionCount=records.length-start,unproven=records.slice(start).filter(v=>!v.sectionalCheck.converged).length;
   coverage.push({...base,binding,bindingSHA256,actionCount,unproven,status:unproven?'section-equilibrium-not-demonstrated':'discrete-sensitivity-witnesses'});
  }
  cases.push({caseId:c.caseId,status:c.status,bindingSHA256:c.bindingSHA256,baseSHA256,shiftSHA256,negativeVerticalReactions:c.reactions.filter(v=>v.negativeVerticalReaction).length});
 }
 const report={format:'tensorarchitect-rc-settlement-motion-reference',schemaVersion:1,sourceRevision:motion.report.sourceRevision,sourceModelSHA256:motion.report.sourceModelSHA256,motionSHA256:expected.motionSHA256,condition,conditionSHA256,cases,coverage,records,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,fullLengthVerified:false,limitations:['Fixed-base quasi-permanent sensitivity only. No basic, seismic or ultimate combination approval; no automatic addition to design actions.','Discrete rectangular N/Mx/My equilibrium witnesses, not capacity or reinforcement design. Shear/torsion recorded only; no cracked stiffness, soil contact iteration, anchorage, wall/plate RC or full-length checks. Missing/unproven records cannot release drawings or quantities.']};
 const {sha256,utf8}=await import('../production-data.js');
 const content=rcSettlementMotionCSV(report),file={name:'rc-settlement-motion-reference.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)};
 const payload={report,file};return {...payload,rcMotionSHA256:await hashJSON(payload)};
}
const rcMotionCSVKeys=['caseId','memberId','objectId','state','station','xM','N_N','Vy_N','Vz_N','T_Nm','My_Nm','Mz_Nm','RcN_kN','RcMx_kNm','RcMy_kNm','equilibriumWitness','maxScaledResidual','sectionSHA256','bindingSHA256','resultSHA256'];
export function rcSettlementMotionCSV(report){
 return csv([rcMotionCSVKeys,...report.records.map(a=>[a.caseId,a.memberId,a.objectId,a.state,a.station,a.xM,...['N','Vy','Vz','T','My','Mz'].map(k=>a.frameActionsSI[k]),a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm,a.sectionalCheck.converged,a.sectionalCheck.maxScaledResidual,a.sectionSHA256,a.bindingSHA256,a.resultSHA256])]);
}
export async function verifyRcSettlementMotionReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);[pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 const {report,file,rcMotionSHA256}=pkg,{sha256,utf8}=await import('../production-data.js');
 if(report.format!=='tensorarchitect-rc-settlement-motion-reference'||report.sourceRevision!==expected.sourceRevision||report.sourceModelSHA256!==expected.sourceModelSHA256||report.motionSHA256!==expected.motionSHA256||rcMotionSHA256!==expected.rcMotionSHA256||await hashJSON({report,file})!==rcMotionSHA256)fail('Stale or mismatched RC settlement reference');
 if(file.name!=='rc-settlement-motion-reference.csv'||file.content!==rcSettlementMotionCSV(report)||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))fail('RC settlement CSV mismatch');
 return {rcMotionSHA256,fileCount:1,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Complete per-object review ledger; never a design or quantity release. */
function settlementCoverageRows(report){
 const fail=m=>{throw new RangeError('Settlement review: '+m);};
 const key=(a,b)=>JSON.stringify([a,b]);
 const cases=new Map(),coverage=new Map(),records=new Map(),rosters=new Map();
 for(const c of report.cases){
  if(cases.has(c.caseId))fail('duplicate case');
  if(!['incomplete-settlement-motion-input','fixed-base-motion-sensitivity-only'].includes(c.status))fail('unknown case status');
  cases.set(c.caseId,c);rosters.set(c.caseId,new Map());
 }
 if(!cases.size)fail('empty cases');
 for(const c of report.coverage){
  const k=key(c.caseId,c.memberId),roster=rosters.get(c.caseId);
  if(!roster||coverage.has(k))fail('unknown case or duplicate coverage');
  coverage.set(k,c);roster.set(c.memberId,c.objectId);records.set(k,[]);
 }
 const first=rosters.values().next().value;
 if(!first.size||[...rosters.values()].some(r=>r.size!==first.size||[...first].some(([id,obj])=>r.get(id)!==obj)))fail('incomplete or inconsistent case roster');
 for(const a of report.records){
  const k=key(a.caseId,a.memberId),c=coverage.get(k);
  if(!c||a.objectId!==c.objectId)fail('orphan or mismatched record');
  records.get(k).push(a);
 }
 const summary={objectCases:coverage.size,actionRecords:report.records.length,missingMotion:0,missingSection:0,unprovenObjectCases:0,witnessedObjectCases:0};
 const output=[];
 for(const [k,c] of coverage){
  const a=records.get(k),s=cases.get(c.caseId),missingMotion=s.status==='incomplete-settlement-motion-input';
  const missingSection=missingMotion?c.missingSectionMapping===true:c.status==='missing-explicit-section-mapping';
  if(missingMotion!== (c.status==='missing-settlement-motion')||a.length!==c.actionCount)fail('case status or action count mismatch');
  let unproven=null,maxResidual=null,sectionSHA256=null,bindingSHA256=null;
  if(missingMotion||missingSection){
   if(a.length||(!missingMotion&&c.status!=='missing-explicit-section-mapping'))fail('blocked row has actions');
  }else{
   if(a.length!==4||!c.binding||!c.bindingSHA256||!c.binding.sectionSHA256)fail('missing complete action set or binding');
   const seen=new Set();
   unproven=0;maxResidual=0;sectionSHA256=c.binding.sectionSHA256;bindingSHA256=c.bindingSHA256;
   for(const v of a){
    const station=key(v.state,v.station),check=v.sectionalCheck;
    if(!['zero-motion','settled-motion'].includes(v.state)||!['end-i','end-j'].includes(v.station)||seen.has(station))fail('duplicate or unknown action station');
    seen.add(station);
    if(v.bindingSHA256!==bindingSHA256||v.sectionSHA256!==sectionSHA256||v.resultSHA256!==(v.state==='zero-motion'?c.binding.baseSHA256:c.binding.shiftSHA256))fail('action binding mismatch');
    if(typeof check?.converged!=='boolean'||!Number.isFinite(check.maxScaledResidual)||check.maxScaledResidual<0||(check.converged&&check.maxScaledResidual>1e-8))fail('invalid equilibrium witness');
    if(!check.converged)unproven++;
    maxResidual=Math.max(maxResidual,check.maxScaledResidual);
   }
   if(c.unproven!==unproven||c.status!==(unproven?'section-equilibrium-not-demonstrated':'discrete-sensitivity-witnesses'))fail('witness status mismatch');
   if(unproven)summary.unprovenObjectCases++;else summary.witnessedObjectCases++;
  }
  if(missingMotion)summary.missingMotion++;
  if(missingSection)summary.missingSection++;
  output.push({caseId:c.caseId,memberId:c.memberId,objectId:c.objectId,status:c.status,missingMotion,missingSection,actionCount:a.length,unproven,maxResidual,sectionSHA256,bindingSHA256,caseBindingSHA256:s.bindingSHA256});
 }
 return {summary,rows:output};
}
export async function buildRcSettlementReviewReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);[pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 await verifyRcSettlementMotionReference(pkg,expected);
 const r=pkg.report,{summary,rows}=settlementCoverageRows(r),{sha256,utf8}=await import('../production-data.js');
 const keys=['caseId','memberId','objectId','status','missingMotion','missingSection','actionCount','unproven','maxResidual','sectionSHA256','bindingSHA256','caseBindingSHA256'];
 const header=['sourceRevision','sourceModelSHA256','rcMotionSHA256',...keys];
 const content=csv([header,...rows.map(v=>[r.sourceRevision,r.sourceModelSHA256,pkg.rcMotionSHA256,...keys.map(k=>v[k])])]);
 const report={format:'tensorarchitect-rc-settlement-review-reference',schemaVersion:1,sourceRevision:r.sourceRevision,sourceModelSHA256:r.sourceModelSHA256,motionSHA256:r.motionSHA256,rcMotionSHA256:pkg.rcMotionSHA256,summary,rows,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,limitations:['Review index for fixed-base quasi-permanent settlement sensitivity only. Missing counts overlap. Blank residuals on blocked rows are not zeros. See the paired actions CSV for discrete simultaneous demands. Not capacity, full-length design, quantities or formal calculation-book approval.']};
 const files=[pkg.file,{name:'rc-settlement-coverage.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)}];
 const payload={report,files};return {...payload,reviewSHA256:await hashJSON(payload)};
}
export async function verifyRcSettlementReviewReference(review,pkg,expected){
 checkJSON(review);checkJSON(expected);[review,expected]=[review,expected].map(v=>structuredClone(v));
 const fresh=await buildRcSettlementReviewReference(pkg,expected);
 if(review.reviewSHA256!==expected.reviewSHA256||await hashJSON(review)!==await hashJSON(fresh))fail('Stale or mismatched RC settlement review');
 return {reviewSHA256:fresh.reviewSHA256,fileCount:fresh.files.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
