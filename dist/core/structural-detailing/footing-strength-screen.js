/** WP-011: bounded net-load footing resistance screening (SI).
 * Not a code-complete design. Full-width face strip actions and conservative
 * punching demand bound are NOT the exact GB50007 critical section design.
 * Explicit design strengths/section widths and source review are required. */
import {checkJSON,plain,text,unique,hashJSON,csv,sha256,utf8} from '../production-data.js';
import {buildFootingNetCutHandoff} from './footing-net-cut.js';
import {prepareFootingStripTrial} from './footing-pressure-handoff.js';

const fail=m=>{throw new RangeError(m);};
const pos=x=>Number.isFinite(x)&&x>0;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const faces=['X-','X+','Y-','Y+'];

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
 const records=net.actions.map((a,i)=>{
  const axis=a.face[0],sec=by[axis],d=sec.depthM,wide=axis==='X'?B:L;
  const l=axis==='X'?L:B,span=i%2?l/2-offsets[i]:l/2+offsets[i];
  const at=axis==='X'?y1-y0:x1-x0,am=at+dPunch;
  const betaHs=(.8/Math.min(2,Math.max(.8,d)))**.25;
  const shearWidth=axis==='X'?c.shearWidthXM:c.shearWidthYM;
  const flexureDemandNm=a.netFaceMomentNm,shearDemandN=a.netFaceForceN;
  // Full rectangular strip at column face is an upper bound, not exact A_l.
  const punchingAreaUpperM2=wide*span,punchingDemandUpperN=qmax*punchingAreaUpperM2;
  const flexureResistanceNm=.9*c.fyDesignPa*d*sec.steelAreaM2;
  const shearResistanceN=.7*betaHs*c.ftDesignPa*shearWidth*d;
  const punchingResistanceN=.7*betaHp*c.ftDesignPa*am*dPunch;
  if(![flexureDemandNm,shearDemandN,punchingDemandUpperN,flexureResistanceNm,shearResistanceN,punchingResistanceN,punchingAreaUpperM2].every(pos))fail('Nonpositive or nonfinite strength screen terms');
  const ratios={flexure:flexureDemandNm/flexureResistanceNm,shear:shearDemandN/shearResistanceN,punchingUpper:punchingDemandUpperN/punchingResistanceN};
  if(!Object.values(ratios).every(Number.isFinite))fail('Nonfinite strength screen ratio');
  return {face:a.face,depthM:d,steelAreaM2:sec.steelAreaM2,steelCount:sec.count,shearWidthM:shearWidth,
    punchingDepthM:dPunch,punchingMeanSideM:am,betaHp,betaHs,punchingAreaUpperM2,qmaxPa:qmax,
    flexureDemandNm,flexureResistanceNm,shearDemandN,shearResistanceN,punchingDemandUpperN,punchingResistanceN,ratios,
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
 const keys=['footingId','objectId','caseId','face','flexureDemandNm','flexureResistanceNm','shearDemandN','shearResistanceN','punchingDemandUpperN','punchingResistanceN','status','bindingSHA256'];
 const content=csv([keys,...records.flatMap(v=>v.records.map(a=>keys.map(k=>a[k]??v.binding[k]??v[k])))]);
 return {format:'tensorarchitect-footing-strength-screen',schemaVersion:1,sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,
    combinationSHA256:expected.combinationSHA256,netSHA256,conditionsSHA256,trialsSHA256,coverage,records,
    file:{name:'footing-strength-screen.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},
    engineeringApproved:false,readyForConstruction:false,quantityRelease:false,
    limitations:['Reference resistance equations based on GB50007-2011 8.2.8, 8.2.9 and 8.2.12; full face-strip resultants and conservative punching area bound are not the normative critical sections or exact code load calculation. No automatic applicability decision, minimum steel, local bearing, geotechnical capacity, settlement, anchorage, overturning, eccentric punching stress, drawing/IFC or construction approval. Explicit review conditions required.']};
}
