/** WP-011: bounded net-load footing resistance screening (SI).
 * Not a code-complete design. Full-width face strip actions and conservative
 * punching demand bound are NOT the exact GB50007 critical section design.
 * Explicit design strengths/section widths and source review are required. */
import {checkJSON,plain,text,unique,hashJSON,csv,sha256,utf8,escapeHTML,validateFileNames} from '../production-data.js';
import {buildFootingNetCutHandoff} from './footing-net-cut.js';
import {prepareFootingStripTrial} from './footing-pressure-handoff.js';
import {buildFootingTrialReference,verifyFootingTrialReference} from './footing-trial-reference.js';

const fail=m=>{throw new RangeError(m);};
const pos=x=>Number.isFinite(x)&&x>0;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const faces=['X-','X+','Y-','Y+'];

/** GB50007-2011 Fig. 8.2.8a: 45-degree extension, centred fully internal rectangular cone.
 * The four side polygons partition the outside area. Conservative maximum net
 * pressure remains the normative-reference choice; affine integral is a
 * separate numerical witness, never a substitute for the existing screen. */
export function evaluateInternalPunchingSideAreas(L,B,cone,corners){
 const reject=m=>{throw new RangeError(m);};
 if(![L,B].every(v=>Number.isFinite(v)&&v>0)||!Array.isArray(cone)||cone.length!==4||!cone.every(Number.isFinite)||!Array.isArray(corners)||corners.length!==4||!corners.every(v=>Number.isFinite(v)&&v>0))reject('Invalid internal punching side inputs');
 const [x0,x1,y0,y1]=cone;
 const tol=1e-10*Math.max(L,B);
 if(!(x0>-L/2&&x0<0&&x1>0&&x1<L/2&&y0>-B/2&&y0<0&&y1>0&&y1<B/2)||Math.abs(x0+x1)>tol||Math.abs(y0+y1)>tol)reject('Centred fully internal punching cone required');
 const q0=corners.reduce((s,v)=>s+v,0)/4,ax=(corners[2]+corners[3]-corners[0]-corners[1])/(2*L),ay=(corners[1]+corners[3]-corners[0]-corners[2])/(2*B),qmax=Math.max(...corners);
 if(Math.abs(corners[0]+corners[3]-corners[1]-corners[2])>1e-10*qmax)reject('Affine net pressure corners required');
 const rows=['X-','X+','Y-','Y+'].map((face,i)=>{
  const half=i<2?L/2:B/2,wide=i<2?B:L,edge=i<2?(x1-x0)/2:(y1-y0)/2,transverse=i<2?y1-y0:x1-x0;
  const run=half-edge,s=Math.min(run,(wide-transverse)/2),sign=i%2?1:-1;
  // The 45-degree extensions from the cone corners expand the tributary width by 2t until the footing edge clips it.
  const areaM2=transverse*s+s*s+wide*(run-s);
  const firstOutwardM3=edge*areaM2+transverse*s*s/2+2*s*s*s/3+wide*(run-s)*(run+s)/2;
  const firstXM3=i<2?sign*firstOutwardM3:0,firstYM3=i<2?0:sign*firstOutwardM3;
  const integratedNetForceN=q0*areaM2+ax*firstXM3+ay*firstYM3,maximumPressureDemandN=qmax*areaM2;
  if(![areaM2,integratedNetForceN,maximumPressureDemandN].every(v=>Number.isFinite(v)&&v>0)||integratedNetForceN>maximumPressureDemandN*(1+1e-10))reject('Invalid punching side resultant');
  return {face,areaM2,firstXM3,firstYM3,integratedNetForceN,maximumPressureDemandN};
 });
 const totalArea=L*B-(x1-x0)*(y1-y0),totalForce=q0*totalArea;
 if(Math.abs(rows.reduce((s,r)=>s+r.areaM2,0)-totalArea)>1e-9*L*B||Math.abs(rows.reduce((s,r)=>s+r.integratedNetForceN,0)-totalForce)>1e-9*qmax*L*B)reject('Punching side partition mismatch');
 return rows;
}

/** Reference ratios, with deliberately conservative full face-strip area
 * for each punching side instead of inferring the normative polygon A_l.
 * Only a centred prismatic footing, positive net pressure, aspect <2
 * and complete internal punching cone are supported. No approval. */
export function evaluateFootingStrengthScreen(f,net,bars,c){
 const {lengthM:L,widthM:B,centerM:center}=f,h=net.ledger.thicknessM;
 if(c.loadBasis!=='reviewed-basic-combination')fail('Reviewed basic combination required');
 if(![L,B,h,c.ftDesignPa,c.fyDesignPa,c.shearWidthXM,c.shearWidthYM].every(pos)||
    c.shearWidthXM>B||c.shearWidthYM>L)fail('Explicit positive material strengths and effective shear widths required');
 if(!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||
    !Array.isArray(net.actions)||net.actions.length!==4||
    net.actions.some((a,i)=>a.face!==faces[i]))fail('Invalid footing cut identity');
 if(net.footingId!==f.id||net.objectId!==f.objectId)fail('Footing cut identity mismatch');
 const offsets=net.actions.map(a=>a.faceOffsetM);
 const [x0,x1,y0,y1]=offsets;
 if(!offsets.every(Number.isFinite)||!(x0<0&&x1>0&&y0<0&&y1>0)||
    !near(x0,-x1)||!near(y0,-y1)||Math.max(L,B)/Math.min(L,B)>=2)fail('Unsupported noncentral or elongated footing');
 if(!Array.isArray(net.netCornersPa)||net.netCornersPa.length!==4||!net.netCornersPa.every(pos))fail('Positive net pressure required');
 const qmax=Math.max(...net.netCornersPa),by={};
 unique(bars.map(v=>v.id),'Footing bar identities');
 for(const axis of ['X','Y']){
  const list=bars.filter(v=>v.axis===axis);
  if(list.length<2||list.some(v=>v.footingId!==f.id||v.objectId!==f.objectId||
     !pos(v.diameterMm)||!Array.isArray(v.startM)||!Array.isArray(v.endM)||
     v.startM.length!==3||v.endM.length!==3||!v.startM.every(Number.isFinite)||
     !v.endM.every(Number.isFinite)||!near(v.startM[2],v.endM[2])))fail('Invalid same-host straight bottom bars');
  const i=axis==='X'?0:1,j=1-i,half=[L/2,B/2];
  if(list.some(v=>!(v.endM[i]>v.startM[i])||!near(v.startM[j],v.endM[j])||
     [v.startM,v.endM].some(p=>Math.abs(p[0]-center[0])+v.diameterMm/2000>half[0]+1e-8||Math.abs(p[1]-center[1])+v.diameterMm/2000>half[1]+1e-8)))fail('Bar axis or host bounds mismatch');
  const sorted=list.slice().sort((a,b)=>a.startM[j]-b.startM[j]);
  if(sorted.some((v,k)=>k>0&&v.startM[j]-sorted[k-1].startM[j]<=(v.diameterMm+sorted[k-1].diameterMm)/2000))fail('Overlapping bar stations');
  const d=center[2]-list[0].startM[2];
  if(!pos(d)||d>=h||list.some(v=>!near(center[2]-v.startM[2],d)||d+v.diameterMm/2000>h||d-v.diameterMm/2000<0))fail('Invalid effective depth from bar geometry');
  by[axis]={depthM:d,steelAreaM2:list.reduce((a,v)=>a+Math.PI*(v.diameterMm/2000)**2,0),count:list.length};
 }
 if(bars.length!==by.X.count+by.Y.count)fail('Unsupported bar axis');
 const dPunch=Math.min(by.X.depthM,by.Y.depthM);
 const cone=[x0-dPunch,x1+dPunch,y0-dPunch,y1+dPunch];
 if(!(cone[0]>-L/2&&cone[1]<L/2&&cone[2]>-B/2&&cone[3]<B/2))fail('Punching cone is not wholly inside footing');
 if(!Array.isArray(net.punchingBoundsM)||net.punchingBoundsM.length!==4||
    !net.punchingBoundsM.every((v,i)=>near(v,cone[i])))fail('Reviewed punching bounds disagree with actual steel effective depth');
 const betaHp=1-.1*Math.min(1,Math.max(0,(h-.8)/1.2));
 const sideAreas=evaluateInternalPunchingSideAreas(L,B,cone,net.netCornersPa);
 const records=net.actions.map((a,i)=>{
  const axis=a.face[0],sec=by[axis],d=sec.depthM,wide=axis==='X'?B:L;
  const l=axis==='X'?L:B,span=i%2?l/2-offsets[i]:l/2+offsets[i];
  const at=axis==='X'?y1-y0:x1-x0,am=at+dPunch;
  const betaHs=(.8/Math.min(2,Math.max(.8,d)))**.25;
  const shearWidth=axis==='X'?c.shearWidthXM:c.shearWidthYM;
  const flexureDemandNm=a.netFaceMomentNm,shearDemandN=a.netFaceForceN;
  // Full rectangular strip at column face is an upper bound, not exact A_l.
  const punchingAreaUpperM2=wide*span,punchingDemandUpperN=qmax*punchingAreaUpperM2;
  const punchingSide=sideAreas[i];
  if(punchingSide.maximumPressureDemandN>punchingDemandUpperN*(1+1e-10))fail('Punching side demand exceeds existing strip bound');
  const flexureResistanceNm=.9*c.fyDesignPa*d*sec.steelAreaM2;
  const shearResistanceN=.7*betaHs*c.ftDesignPa*shearWidth*d;
  const punchingResistanceN=.7*betaHp*c.ftDesignPa*am*dPunch;
  if(![flexureDemandNm,shearDemandN,punchingDemandUpperN,flexureResistanceNm,shearResistanceN,punchingResistanceN,punchingAreaUpperM2].every(pos))fail('Nonpositive or nonfinite strength screen terms');
  const ratios={flexure:flexureDemandNm/flexureResistanceNm,shear:shearDemandN/shearResistanceN,punchingUpper:punchingDemandUpperN/punchingResistanceN};
  if(!Object.values(ratios).every(Number.isFinite))fail('Nonfinite strength screen ratio');
  return {face:a.face,depthM:d,steelAreaM2:sec.steelAreaM2,steelCount:sec.count,shearWidthM:shearWidth,
    punchingDepthM:dPunch,punchingMeanSideM:am,betaHp,betaHs,punchingAreaUpperM2,qmaxPa:qmax,
    flexureDemandNm,flexureResistanceNm,shearDemandN,shearResistanceN,punchingDemandUpperN,punchingResistanceN,ratios,
    punchingSideAreaM2:punchingSide.areaM2,punchingSideIntegratedN:punchingSide.integratedNetForceN,
    punchingSideMaxPressureN:punchingSide.maximumPressureDemandN,punchingSideReferenceRatio:punchingSide.maximumPressureDemandN/punchingResistanceN,
    status:Object.values(ratios).every(v=>v<=1)?'within-reference-limits':'exceeds-reference-limit'};
 });
 return {records,coneBoundsM:cone,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Recompute the exact net handoff and steel geometry; missing case inputs
 * stay missing. Geometry/case/condition digests support same-version handoff. */
export async function buildFootingStrengthScreen(combination,expected,assignments,ledgers,trials,conditions){
 for(const v of [combination,expected,assignments,ledgers,trials,conditions])checkJSON(v);
 [combination,expected,assignments,ledgers,trials,conditions]=[combination,expected,assignments,ledgers,trials,conditions].map(v=>structuredClone(v));
 const net=await buildFootingNetCutHandoff(combination,expected,assignments,ledgers);
 if(!Array.isArray(trials)||!Array.isArray(conditions))fail('Explicit trial and strength condition arrays required');
 const feet=combination.results[0].request.model.footings??[],byId=new Map(feet.map(f=>[f.id,f]));
 const cases=new Map(combination.results.map(e=>[e.id,e]));
 unique(trials.map(t=>t.footingId),'Footing strength trials');
 unique(conditions.map(c=>JSON.stringify([c.footingId,c.caseId])),'Footing strength conditions');
 for(const t of trials){
  plain(t,['footingId','objectId','combinationSHA256','source','topElevationM','thicknessMm','coverMm','interlayerGapMm','densityKgM3','axes','concrete','steel'],'Strength trial');
  if(!byId.has(t.footingId)||byId.get(t.footingId).objectId!==t.objectId||t.combinationSHA256!==expected.combinationSHA256)fail('Stale or unknown strength trial');
 }
 for(const c of conditions){
  plain(c,['footingId','objectId','caseId','caseModelSHA256','combinationSHA256','ftDesignPa','fyDesignPa','shearWidthXM','shearWidthYM','loadBasis','source'],'Strength conditions');
  text(c.source,'Explicit strength and section review source',4000);
  if(!byId.has(c.footingId)||byId.get(c.footingId).objectId!==c.objectId||!cases.has(c.caseId)||
     c.caseModelSHA256!==cases.get(c.caseId).result.modelSHA256||c.combinationSHA256!==expected.combinationSHA256)fail('Stale or unknown strength conditions');
  if(c.loadBasis!=='reviewed-basic-combination'||![c.ftDesignPa,c.fyDesignPa,c.shearWidthXM,c.shearWidthYM].every(pos))fail('Explicit positive strength conditions and reviewed basic combination required');
 }
 const netSHA256=await hashJSON(net),conditionsSHA256=await hashJSON(conditions),trialsSHA256=await hashJSON(trials);
 const geometry=new Map(),coverage=[],records=[];
 for(const row of net.coverage){
  const c=conditions.find(v=>v.footingId===row.footingId&&v.caseId===row.caseId),t=trials.find(v=>v.footingId===row.footingId);
  const q=net.records.find(v=>v.footingId===row.footingId&&v.caseId===row.caseId);
  const state={...row,status:q?(t?(c?'pending':'missing-reviewed-strength-conditions'):'missing-explicit-strip-trial'):row.status};
  coverage.push(state);if(!q||!t||!c)continue;
  if(!near(t.thicknessMm/1000,q.ledger.thicknessM))fail('Strength trial and gravity ledger thickness mismatch');
  const f=byId.get(row.footingId);
  if(!geometry.has(f.id))geometry.set(f.id,prepareFootingStripTrial(f,t).geometry);
  const bars=geometry.get(f.id);
  let result;
  try{result=evaluateFootingStrengthScreen(f,q,bars,c);}catch(e){
   if(e instanceof RangeError&&['Unsupported noncentral or elongated footing','Positive net pressure required','Punching cone is not wholly inside footing'].includes(e.message)){
    state.status='unsupported-strength-screen-geometry-or-pressure';state.reason=e.message;continue;
   }throw e;
  }
  const binding={sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,
    footingId:f.id,objectId:f.objectId,caseId:row.caseId,caseModelSHA256:c.caseModelSHA256,netSHA256,conditionsSHA256,trialsSHA256,
    geometrySHA256:await hashJSON(bars),cutSHA256:await hashJSON(q),conditionSHA256:await hashJSON(c)};
  const bindingSHA256=await hashJSON(binding);
  state.status=result.records.every(v=>v.status==='within-reference-limits')?'within-reference-limits':'exceeds-reference-limit';
  records.push({binding,bindingSHA256,condition:c,...result});
 }
 const keys=['footingId','objectId','caseId','face','flexureDemandNm','flexureResistanceNm','shearDemandN','shearResistanceN','punchingDemandUpperN','punchingSideAreaM2','punchingSideIntegratedN','punchingSideMaxPressureN','punchingSideReferenceRatio','punchingResistanceN','status','bindingSHA256'];
 const content=csv([keys,...records.flatMap(v=>v.records.map(a=>keys.map(k=>a[k]??v.binding[k]??v[k])))]);
 return {format:'tensorarchitect-footing-strength-screen',schemaVersion:1,sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,
    combinationSHA256:expected.combinationSHA256,netSHA256,conditionsSHA256,trialsSHA256,coverage,records,
    file:{name:'footing-strength-screen.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},
    engineeringApproved:false,readyForConstruction:false,quantityRelease:false,
    limitations:['Reference resistance equations based on GB50007-2011 8.2.8, 8.2.9 and 8.2.12; full face-strip resultants and conservative punching area bound are not the normative critical sections or exact code load calculation. Additional fully internal centred cone side areas follow the 45-degree construction in Fig. 8.2.8a; maximum-pressure side demand and affine integration are separate witnesses, and the original conservative gate remains unchanged. No automatic applicability decision, minimum steel, local bearing, geotechnical capacity, settlement, anchorage, overturning, eccentric punching stress, drawing/IFC or construction approval. Explicit review conditions required.']};
}

/** Keep reference drawing coverage distinct from resistance screening. */
export function summarizeFootingScreenCoverage(referenceRows,screenRows,caseIds){
 unique(referenceRows.map(r=>r.footingId),'Reference footing identity');
 unique(caseIds,'Expected strength case identity');
 if(!caseIds.length)fail('Empty expected case coverage');
 unique(screenRows.map(r=>JSON.stringify([r.footingId,r.caseId])),'Strength coverage identity');
 const hosts=new Map(referenceRows.map(r=>[r.footingId,r]));
 if(screenRows.some(r=>!hosts.has(r.footingId)||hosts.get(r.footingId).objectId!==r.objectId||!caseIds.includes(r.caseId)))fail('Foreign strength coverage');
 return referenceRows.map(r=>{
  const cases=caseIds.map(caseId=>{
   const row=screenRows.find(q=>q.footingId===r.footingId&&q.caseId===caseId);
   if(!row)fail('Incomplete strength coverage ledger');
   return {caseId,status:row.status,...(row.reason?{reason:row.reason}:{})};
  });
  const exceeds=cases.some(c=>c.status==='exceeds-reference-limit');
  const screened=cases.filter(c=>['within-reference-limits','exceeds-reference-limit'].includes(c.status)).length;
  return {footingId:r.footingId,objectId:r.objectId,referenceStatus:r.status,
    referenceBindingSHA256:r.bindingSHA256??null,fileNames:r.fileNames.slice(),barCount:r.barCount,nominalMassKg:r.nominalMassKg,
    cases,screenedCases:screened,requiredCases:caseIds.length,
    strengthStatus:exceeds?'exceeds-reference-limit':screened===caseIds.length?'within-reference-limits':'incomplete-strength-screen',
    engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
 });
}

/** One candidate delivery with original pressure-only drawings and separate net
 * resistance records. Never relabel the original drawings as code-approved. */
export async function buildFootingScreenedReference(combination,expected,assignments,ledgers,trials,conditions){
 for(const v of [combination,expected,assignments,ledgers,trials,conditions])checkJSON(v);
 [combination,expected,assignments,ledgers,trials,conditions]=[combination,expected,assignments,ledgers,trials,conditions].map(v=>structuredClone(v));
 const reference=await buildFootingTrialReference(combination,expected,assignments,trials);
 await verifyFootingTrialReference(reference,{manifestSHA256:reference.manifestSHA256,combinationSHA256:expected.combinationSHA256});
 const strength=await buildFootingStrengthScreen(combination,expected,assignments,ledgers,trials,conditions);
 for(const key of ['sourceRevision','sourceModelSHA256','combinationSHA256']){
  if(reference.report[key]!==expected[key]||strength[key]!==expected[key])fail('Mismatched reference and strength revision');
 }
 const coverage=summarizeFootingScreenCoverage(reference.report.coverage,strength.coverage,combination.results.map(v=>v.id));
 const caseKey=v=>JSON.stringify([v.footingId,v.caseId]);
 unique(strength.records.map(r=>caseKey(r.binding)),'Strength record identity');
 const caseRows=new Map(strength.coverage.map(r=>[caseKey(r),r]));
 for(const s of strength.records){
  const b=s.binding,row=caseRows.get(caseKey(b)),host=coverage.find(v=>v.footingId===b.footingId);
  if(!row||!host||b.objectId!==host.objectId||b.combinationSHA256!==expected.combinationSHA256||
   b.sourceModelSHA256!==expected.sourceModelSHA256||b.sourceRevision!==expected.sourceRevision||
   await hashJSON(b)!==s.bindingSHA256||!['within-reference-limits','exceeds-reference-limit'].includes(row.status))fail('Unbound strength record');
  if(host.referenceBindingSHA256){
   const geometry=reference.files.find(f=>host.fileNames.includes(f.name)&&f.name.endsWith('/geometry.json'));
   if(!geometry||await hashJSON(JSON.parse(geometry.content))!==b.geometrySHA256)fail('Drawing and strength geometry mismatch');
  }
 }
 for(const row of strength.coverage){
  const computed=['within-reference-limits','exceeds-reference-limit'].includes(row.status);
  if(computed!==strength.records.some(r=>caseKey(r.binding)===caseKey(row)))fail('Missing or unexpected strength record');
 }
 const strengthSHA256=await hashJSON(strength);
 const report={format:'tensorarchitect-footing-screened-reference',schemaVersion:1,sourceRevision:expected.sourceRevision,
  sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,
  stripSHA256:reference.report.stripSHA256,referenceManifestSHA256:reference.manifestSHA256,strengthSHA256,coverage,
  nominalMassKg:reference.report.nominalMassKg,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,
  limitations:['Candidate only. Original drawings show upward-pressure component equilibrium; separate net resistance records are bounded reference screens, not a complete code design. Missing/unsupported cases, geometry, geotechnical checks, minimum reinforcement, anchorage and local bearing remain unresolved. Nominal mass is not released quantity.']};
 const files=reference.files.slice();
 let total=files.reduce((n,f)=>n+f.bytes,0);
 const add=async(name,content)=>{
  const bytes=utf8.encode(content).length;total+=bytes;
  if(total>64*1024*1024)fail('Footing screened reference byte budget exceeded');
  files.push({name,content,bytes,sha256:await sha256(content)});
 };
 const tr=v=>'<tr>'+v.map(x=>'<td>'+escapeHTML(x)+'</td>').join('')+'</tr>';
 const hostRows=coverage.flatMap(h=>h.cases.map(c=>tr([h.footingId,h.objectId,h.referenceStatus,c.caseId,c.status,c.reason??'',h.referenceBindingSHA256??'']))).join('');
 const faceRows=strength.records.flatMap(s=>s.records.map(a=>tr([s.binding.footingId,s.binding.caseId,a.face,
  a.flexureDemandNm,a.flexureResistanceNm,a.shearDemandN,a.shearResistanceN,a.punchingDemandUpperN,a.punchingSideAreaM2,a.punchingSideIntegratedN,a.punchingSideMaxPressureN,a.punchingSideReferenceRatio,a.punchingResistanceN,a.status,s.bindingSHA256]))).join('');
 const html='<!doctype html><html lang="en"><meta charset="utf-8"><title>Footing strength reference</title><h1>Footing candidate strength reference</h1><p>REFERENCE ONLY - NOT FOR CONSTRUCTION. Separate net resistance screen; original drawings are pressure-component references.</p><p>Revision '+escapeHTML(expected.sourceRevision)+'; combination '+expected.combinationSHA256+'; original drawing manifest '+reference.manifestSHA256+'; strength '+strengthSHA256+'</p><h2>All required cases and missing conditions</h2><table border="1"><thead>'+tr(['Footing','Object','Drawing status','Case','Strength status','Reason','Drawing binding'])+'</thead><tbody>'+hostRows+'</tbody></table><h2>Reference demands / resistances</h2><table border="1"><thead>'+tr(['Footing','Case','Face','M Nm','M resistance Nm','V N','V resistance N','Punching upper N','Side area m2','Side integrated N (witness)','Side max pressure N','Side reference ratio','Punching resistance N','Status','Strength binding'])+'</thead><tbody>'+faceRows+'</tbody></table><p>'+escapeHTML(report.limitations.join(' '))+'</p></html>\n';
 await add('footing-strength/calculation.json',JSON.stringify({report,strength},null,2)+'\n');
 await add('footing-strength/calculation.html',html);
 await add('footing-strength/screen.csv',strength.file.content);
 validateFileNames(files);
 const manifest={combinationSHA256:expected.combinationSHA256,stripSHA256:report.stripSHA256,referenceManifestSHA256:reference.manifestSHA256,
  strengthSHA256,reportSHA256:await hashJSON(report),files:files.map(({name,bytes,sha256})=>({name,bytes,sha256})),
  engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
 const pkg={report,manifest,manifestSHA256:await hashJSON(manifest),files};
 checkJSON(pkg);return pkg;
}

export async function verifyFootingScreenedReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);
 [pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 if(pkg.report.format!=='tensorarchitect-footing-screened-reference')fail('Not a screened footing reference');
 return verifyFootingTrialReference(pkg,expected);
}

/** GB55003-2021 6.2.4 bounded minimum-detailing check, not full code acceptance.
 * Gross rectangular directional steel ratios; actual bottom bar cover.
 * Grade is an explicit reviewed characteristic grade, not inferred from
 * the constitutive law's design stress. No anchorage or durability approval. */
export function evaluateFootingMinimumDetailing(f,trial,bars,condition){
 const {lengthM:L,widthM:B,centerM:center}=f,h=trial.thicknessMm;
 const positive=x=>Number.isFinite(x)&&x>0;
 const reject=m=>{throw new RangeError(m);};
 if(![L,B,h].every(positive)||!Array.isArray(center)||center.length!==3||!center.every(Number.isFinite)||trial.topElevationM!==center[2])reject('Invalid footing geometry for minimum detailing');
 if(!Number.isInteger(condition.concreteGradeMPa)||condition.concreteGradeMPa<10||condition.concreteGradeMPa>100||typeof condition.hasConcreteBlinding!=='boolean'||typeof condition.source!=='string'||!condition.source.trim())reject('Explicit reviewed concrete grade and blinding required');
 if(!Array.isArray(bars)||!bars.length||new Set(bars.map(b=>b.id)).size!==bars.length||bars.some(b=>b.footingId!==f.id||b.objectId!==f.objectId||!['X','Y'].includes(b.axis)))reject('Invalid minimum detailing bar identity');
 const coverRequiredMm=condition.hasConcreteBlinding?40:70,minimumRatio=.0015,axes=[];
 const bottom=center[2]-h/1000;
 for(const [axis,width,j,long] of [['X',B,0,L],['Y',L,1,B]]){
  const list=bars.filter(b=>b.axis===axis);
  if(list.length!==trial.axes[axis].count||list.length<2)reject('Incomplete minimum detailing bars');
  let areaMm2=0,coverMm=Infinity;const stations=[];
  for(const b of list){
   const {startM:s,endM:e,diameterMm:d}=b;
   if(!positive(d)||d!==trial.axes[axis].diameterMm||![s,e].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||!(e[j]>s[j])||Math.abs(s[1-j]-e[1-j])>1e-10||Math.abs(s[2]-e[2])>1e-10)reject('Unsupported minimum detailing bar geometry');
   const t=(s[1-j]-center[1-j])*1000,r=d/2;
   if(Math.abs(t)+r>width*500+1e-7||Math.min(s[j],e[j])<center[j]-long/2-1e-10||Math.max(s[j],e[j])>center[j]+long/2+1e-10||s[2]+r/1000>center[2]+1e-10)reject('Bar outside minimum detailing host');
   const c=(s[2]-bottom)*1000-r;if(c< -1e-7)reject('Bar below minimum detailing host');
   stations.push(t);areaMm2+=Math.PI*r*r;coverMm=Math.min(coverMm,c);
  }
  stations.sort((a,b)=>a-b);if(stations.some((x,i)=>i&&x-stations[i-1]<trial.axes[axis].diameterMm-1e-7))reject('Overlapping minimum detailing bars');
  const grossAreaMm2=width*1000*h,ratio=areaMm2/grossAreaMm2;
  axes.push({axis,areaMm2,grossAreaMm2,ratio,minimumRatio,bottomCoverMm:coverMm,coverRequiredMm,ratioMeetsMinimum:ratio>=minimumRatio,coverMeetsMinimum:coverMm+1e-7>=coverRequiredMm});
 }
 const gradeMeetsMinimum=condition.concreteGradeMPa>=25;
 return {gradeMeetsMinimum,concreteGradeMPa:condition.concreteGradeMPa,hasConcreteBlinding:condition.hasConcreteBlinding,axes,status:gradeMeetsMinimum&&axes.every(a=>a.ratioMeetsMinimum&&a.coverMeetsMinimum)?'within-three-minima':'below-detailing-minimum',engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Rebuild the same candidate and attach a separate minimum-detailing
 * ledger. Retain pressure-only drawing labels and all non-approval flags. */
export async function buildFootingDetailedReference(combination,expected,assignments,ledgers,trials,conditions,detailing){
 for(const v of [combination,expected,assignments,ledgers,trials,conditions,detailing])checkJSON(v);
 [combination,expected,assignments,ledgers,trials,conditions,detailing]=[combination,expected,assignments,ledgers,trials,conditions,detailing].map(v=>structuredClone(v));
 if(!Array.isArray(detailing))fail('Explicit minimum detailing conditions array required');
 unique(detailing.map(c=>c.footingId),'Minimum detailing host identity');
 const feet=combination.results[0].request.model.footings??[];
 for(const c of detailing){
  plain(c,['footingId','objectId','combinationSHA256','concreteGradeMPa','hasConcreteBlinding','source'],'Minimum detailing condition');
  if(c.combinationSHA256!==expected.combinationSHA256||!feet.some(f=>f.id===c.footingId&&f.objectId===c.objectId))fail('Stale or unknown minimum detailing conditions');
  text(c.source,'Minimum detailing source',4000);
 }
 const pkg=await buildFootingScreenedReference(combination,expected,assignments,ledgers,trials,conditions);
 await verifyFootingScreenedReference(pkg,{manifestSHA256:pkg.manifestSHA256,combinationSHA256:expected.combinationSHA256});
 const rows=[];
 for(const host of pkg.report.coverage){
  const c=detailing.find(v=>v.footingId===host.footingId),t=trials.find(v=>v.footingId===host.footingId),f=feet.find(v=>v.id===host.footingId);
  const file=pkg.files.find(v=>host.fileNames.includes(v.name)&&v.name.endsWith('/geometry.json'));
  const row={footingId:host.footingId,objectId:host.objectId,strengthStatus:host.strengthStatus,status:!c?'missing-reviewed-minimum-detailing':!t||!file?'missing-reference-geometry':'pending'};
  if(c&&t&&file){
   const bars=JSON.parse(file.content);
   const prepared=prepareFootingStripTrial(f,t).geometry;
   if(await hashJSON(bars)!==await hashJSON(prepared))fail('Minimum detailing geometry mismatch');
   const result=evaluateFootingMinimumDetailing(f,t,bars,c);
   const binding={sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,footingId:f.id,objectId:f.objectId,referenceManifestSHA256:pkg.manifestSHA256,conditionSHA256:await hashJSON(c),trialSHA256:await hashJSON(t),geometrySHA256:await hashJSON(bars)};
   Object.assign(row,{condition:c,binding,bindingSHA256:await hashJSON(binding),...result});
  }
  rows.push(row);
 }
 const ledger={standard:'GB 55003-2021 6.2.4',source:'https://www.mohurd.gov.cn/gongkai/zc/wjk/art/2024/art_17339_761185.html',rows,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['Three bounded minimum requirements only; grade is explicit, gross directional area and bottom cover derived from straight candidate geometry. No full detailing, anchorage, durability, exact critical sections or professional acceptance.']};
 const detailingSHA256=await hashJSON(ledger),files=pkg.files.slice();
 const add=async(name,content)=>files.push({name,content,bytes:utf8.encode(content).length,sha256:await sha256(content)});
 await add('footing-detailing/minimum.json',JSON.stringify(ledger,null,2)+'\n');
 await add('footing-detailing/minimum.csv',csv([['footingId','objectId','status','axis','ratio','minimumRatio','coverMm','coverRequiredMm','gradeMPa','bindingSHA256'],...rows.flatMap(r=>(r.axes??[{}]).map(a=>[r.footingId,r.objectId,r.status,a.axis??'',a.ratio??'',a.minimumRatio??'',a.bottomCoverMm??'',a.coverRequiredMm??'',r.concreteGradeMPa??'',r.bindingSHA256??'']))]));
 const tr=v=>'<tr>'+v.map(x=>'<td>'+escapeHTML(x)+'</td>').join('')+'</tr>';
 await add('footing-detailing/minimum.html','<!doctype html><html lang="en"><meta charset="utf-8"><title>Minimum detailing reference</title><h1>REFERENCE ONLY - NOT FOR CONSTRUCTION</h1><p>GB 55003-2021 6.2.4 bounded three-minimum screen. '+escapeHTML(ledger.limitations[0])+'</p><table border="1">'+tr(['Footing','Status','Axis','Ratio','Bottom cover mm','Required cover mm','Grade MPa'])+rows.flatMap(r=>(r.axes??[{}]).map(a=>tr([r.footingId,r.status,a.axis,a.ratio,a.bottomCoverMm,a.coverRequiredMm,r.concreteGradeMPa]))).join('')+'</table></html>\n');
 validateFileNames(files);
 if(files.reduce((n,f)=>n+f.bytes,0)>64*1024*1024)fail('Footing detailing reference byte budget exceeded');
 const report={...pkg.report,format:'tensorarchitect-footing-detailed-reference',screenedManifestSHA256:pkg.manifestSHA256,detailingSHA256,detailing:rows,limitations:[...pkg.report.limitations,...ledger.limitations]};
 const manifest={...pkg.manifest,screenedManifestSHA256:pkg.manifestSHA256,detailingSHA256,reportSHA256:await hashJSON(report),files:files.map(({name,bytes,sha256})=>({name,bytes,sha256}))};
 const out={report,manifest,manifestSHA256:await hashJSON(manifest),files};checkJSON(out);return out;
}
export async function verifyFootingDetailedReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);
 if(pkg.report.format!=='tensorarchitect-footing-detailed-reference')fail('Not a detailed footing reference');
 return verifyFootingTrialReference(pkg,expected);
}
