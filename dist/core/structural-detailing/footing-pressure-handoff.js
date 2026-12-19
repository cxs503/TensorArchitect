/** WP-010/011: source-bound pressure-component face demands.
 * Generalizes the affine integration in continuous-footing-strip.py (#331).
 * No column connection is inferred from plan projection. No footing design approval. */
import {checkJSON,hashJSON,sha256,utf8,csv,plain,text,unique} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const near=(a,b)=>finite(a)&&finite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const vector=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
/** SI; bounds are explicitly reviewed column-face offsets from footing centre.
 * Full-width one-way cantilever pressure component, not net design demand. */
export function integrateFootingFacePressure(L,B,k,c,bounds,reported){
 if(![L,B,k].every(x=>finite(x)&&x>0)||!vector(c,3)||!vector(bounds,4))fail('Invalid footing pressure inputs');
 const [xl,xh,yl,yh]=bounds;
 if(!(xl>-L/2&&xl<xh&&xh<L/2&&yl>-B/2&&yl<yh&&yh<B/2))fail('Explicit faces must lie inside footing');
 const p=(x,y)=>-k*(c[0]+c[1]*y-c[2]*x);
 const corners=[-1,1].flatMap(x=>[-1,1].map(y=>p(x*L/2,y*B/2)));
 if(!corners.every(x=>finite(x)&&x>0))fail('Strict full contact required');
 const reaction=[-k*c[0]*L*B,-k*c[1]*L*B**3/12,-k*c[2]*B*L**3/12];
 if(!vector(reported?.pressurePa,4)||!vector(reported?.centerReaction,3)||
 !corners.every((x,i)=>near(x,reported.pressurePa[i]))||!reaction.every((x,i)=>near(x,reported.centerReaction[i])))fail('Pressure/resultant mismatch');
 const faces=[];
 for(const [face,axis,sign,edge,extent,width] of [
 ['X-',0,-1,xl,L/2,B],['X+',0,1,xh,L/2,B],['Y-',1,-1,yl,B/2,L],['Y+',1,1,yh,B/2,L]]){
  const h=extent-sign*edge, a=axis===0?p(edge,0):p(0,edge), b=sign*k*(axis===0?c[2]:-c[1]);
  const forceN=width*(a*h+b*h*h/2),momentNm=width*(a*h*h/2+b*h**3/3);
  // Independent tensor-product two-point Gauss rule, exact for affine p and quadratic p*s.
  let gaussForceN=0,gaussMomentNm=0;
  for(const u of [-1/Math.sqrt(3),1/Math.sqrt(3)])for(const v of [-1/Math.sqrt(3),1/Math.sqrt(3)]){
   const s=(u+1)*h/2,t=v*width/2,q=edge+sign*s;
   const f=(axis===0?p(q,t):p(t,q))*h*width/4;
   gaussForceN+=f;gaussMomentNm+=f*s;
  }
  if(!near(forceN,gaussForceN)||!near(momentNm,gaussMomentNm)||forceN<=0||momentNm<=0)fail('Face pressure integration mismatch');
  faces.push({face,faceOffsetM:edge,cantileverM:h,widthM:width,forceN,momentNm,gaussForceN,gaussMomentNm});
 }
 return {corners,centerReaction:reaction,faces};
}
/** Caller supplies a trusted current combination digest and explicit reviewed assignments.
 * Missing assignments are reported per footing; malformed or stale assignments reject.
 * Output is a candidate handoff to section/punching design, not net load or code check. */
export async function buildFootingPressureHandoff(combination,expected,assignments){
 checkJSON(combination);checkJSON(assignments);checkJSON(expected);
 combination=structuredClone(combination);assignments=structuredClone(assignments);expected=structuredClone(expected);
 if(combination.format!=='tensorarchitect-multi-surface-load-combinations-result'||combination.schemaVersion!==1||
 combination.engineeringApproved!==false||combination.readyForConstruction!==false||
 !digest(expected.combinationSHA256)||!digest(expected.sourceModelSHA256)||
 combination.sourceRevision!==expected.sourceRevision||combination.sourceModelSHA256!==expected.sourceModelSHA256||
 await hashJSON(combination)!==expected.combinationSHA256)fail('Stale or mismatched combination binding');
 if(!Array.isArray(combination.results)||!combination.results.length||!Array.isArray(assignments))fail('Missing combination cases or assignments');
 unique(combination.results.map(v=>v.id),'Combination IDs');unique(assignments.map(v=>v.footingId),'Footing assignments');
 const base=combination.results[0].request.model.footings??[], byId=new Map(base.map(f=>[f.id,f]));
 unique(base.map(f=>f.id),'Footing IDs');
 for(const a of assignments){
  plain(a,['footingId','objectId','supportMemberId','faceOffsetsM','source','combinationSHA256'],'Footing assignment');
  text(a.source,'Explicit face source',4000);
  if(!byId.has(a.footingId)||a.objectId!==byId.get(a.footingId).objectId||a.combinationSHA256!==expected.combinationSHA256)fail('Stale or unknown footing assignment');
 }
 const records=[],coverage=[];
 for(const f of base){
  const a=assignments.find(v=>v.footingId===f.id);
  coverage.push({footingId:f.id,objectId:f.objectId,status:a?'pressure-component-only':'missing-reviewed-column-faces'});
 }
 for(const entry of combination.results){
  const req=entry.request,res=entry.result,m=req.model;
  if(res.engineeringApproved!==false||res.readyForConstruction!==false||res.caseId!==entry.id||
  res.sourceRevision!==expected.sourceRevision||res.sourceModelSHA256!==expected.sourceModelSHA256||
  req.expectedSourceRevision!==expected.sourceRevision||req.expectedSourceModelSHA256!==expected.sourceModelSHA256||
  res.modelSHA256!==req.expectedModelSHA256||await hashJSON(m)!==res.modelSHA256||
  !same(m.footings??[],base)||!Array.isArray(res.footings)||res.footings.length!==base.length)fail('Case model/footing binding mismatch');
  unique(res.footings.map(v=>v.id),'Case footing IDs');
  for(const f of base){
   const q=res.footings.find(v=>v.id===f.id);
   if(!q||q.objectId!==f.objectId||q.nodeId!==f.nodeId||!same(q.centerM,f.centerM))fail('Case footing identity');
   const a=assignments.find(v=>v.footingId===f.id);if(!a)continue;
   const member=m.frame.members.find(v=>v.id===a.supportMemberId);
   const node=m.frame.nodes.find(v=>v.id===f.nodeId);
   const other=member&&m.frame.nodes.find(v=>v.id===(member.from===f.nodeId?member.to:member.from));
   if(!member||!node||!other||![member.from,member.to].includes(f.nodeId)||
   !near(node.position[0],other.position[0])||!near(node.position[1],other.position[1])||
   !(other.position[2]>node.position[2])||!near(node.position[2],f.centerM[2]))fail('Explicit connected vertical support required');
   const linked=m.frame.members.filter(v=>[v.from,v.to].includes(f.nodeId)).filter(v=>{
    const o=m.frame.nodes.find(n=>n.id===(v.from===f.nodeId?v.to:v.from));
    return o&&near(o.position[0],node.position[0])&&near(o.position[1],node.position[1])&&o.position[2]>node.position[2];
   });
   if(linked.length!==1)fail('Ambiguous vertical support');
   const b=a.faceOffsetsM,dx=node.position[0]-f.centerM[0],dy=node.position[1]-f.centerM[1];
   if(!vector(b,4)||!(b[0]<dx&&dx<b[1]&&b[2]<dy&&dy<b[3]))fail('Explicit footprint must contain support node');
   const result=integrateFootingFacePressure(f.lengthM,f.widthM,f.subgradeModulusNPerM3,q.centerDisplacement,b,q);
   for(const face of result.faces)records.push({caseId:entry.id,caseModelSHA256:res.modelSHA256,footingId:f.id,objectId:f.objectId,supportMemberId:member.id,faceSource:a.source,...face});
  }
 }
 const keys=['caseId','caseModelSHA256','footingId','objectId','supportMemberId','faceSource','face','faceOffsetM','cantileverM','widthM','forceN','momentNm','gaussForceN','gaussMomentNm'];
 const content=csv([keys,...records.map(v=>keys.map(k=>v[k]))]);
 return {format:'tensorarchitect-footing-pressure-handoff',schemaVersion:1,sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,
 combinationSHA256:expected.combinationSHA256,assignmentSHA256:await hashJSON(assignments),coverage,records,
 file:{name:'footing-pressure-faces.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},
 engineeringApproved:false,readyForConstruction:false,quantityRelease:false,
 limitations:['Upward affine full-contact soil pressure component only; not net design load. No footing self-weight, punching, shear, flexural capacity, bearing or settlement approval, reinforcement or construction acceptance. Explicit face bounds are supplied review conditions, not extracted or inferred column geometry.']};
}
