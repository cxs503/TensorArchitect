/** WP-010/011: reviewed gross-to-net rectangular footing cut resultants.
 * SI. Explicit cut positions are not normative critical sections.
 * No shear/punching capacity, eccentric stress or foundation approval. */
import {checkJSON,hashJSON,plain,text,unique,csv,sha256,utf8} from '../production-data.js';
import {buildFootingPressureHandoff} from './footing-pressure-handoff.js';
export function integrateFootingNetCuts(L,B,k,c,faces,shear,punch,uniformDownN){
 const fail=m=>{throw new RangeError(m);};
 const finite=Number.isFinite,vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(finite);
 if(![L,B,k].every(v=>finite(v)&&v>0)||!vec(c,3)||!vec(faces,4)||!vec(shear,4)||!vec(punch,4)||!finite(uniformDownN)||uniformDownN<0)fail('Invalid net pressure inputs');
 const inside=b=>b[0]>-L/2&&b[0]<b[1]&&b[1]<L/2&&b[2]>-B/2&&b[2]<b[3]&&b[3]<B/2;
 const encloses=b=>b[0]<=faces[0]&&b[1]>=faces[1]&&b[2]<=faces[2]&&b[3]>=faces[3];
 if(!inside(faces)||!inside(shear)||!inside(punch)||!encloses(shear)||!encloses(punch)||!(punch[0]<faces[0]&&punch[1]>faces[1]&&punch[2]<faces[2]&&punch[3]>faces[3]))fail('Explicit internal cuts must enclose reviewed column faces');
 const gross0=-k*c[0],ax=k*c[2],ay=-k*c[1],downPa=uniformDownN/(L*B),net0=gross0-downPa;
 const grossCorners=[-1,1].flatMap(x=>[-1,1].map(y=>gross0+ax*x*L/2+ay*y*B/2));
 if(!grossCorners.every(v=>finite(v)&&v>0))fail('Strict gross full contact required');
 function rectangle(x0,x1,y0,y1){
  const dx=x1-x0,dy=y1-y0,x=(x0+x1)/2,y=(y0+y1)/2,areaM2=dx*dy;
  const forceN=areaM2*(net0+ax*x+ay*y);
  return {areaM2,forceN,firstXNm:forceN*x+ax*dy*dx**3/12,firstYNm:forceN*y+ay*dx*dy**3/12};
 }
 const total=rectangle(-L/2,L/2,-B/2,B/2);
 const side=(i,edge)=>i===0?rectangle(-L/2,edge,-B/2,B/2):i===1?rectangle(edge,L/2,-B/2,B/2):i===2?rectangle(-L/2,L/2,-B/2,edge):rectangle(-L/2,L/2,edge,B/2);
 const actions=['X-','X+','Y-','Y+'].map((face,i)=>{
  const f=side(i,faces[i]),s=side(i,shear[i]),axis=i<2?'firstXNm':'firstYNm',sign=i%2?1:-1;
  return {face,faceOffsetM:faces[i],shearOffsetM:shear[i],netFaceForceN:f.forceN,netFaceMomentNm:sign*(f[axis]-faces[i]*f.forceN),netShearCutForceN:s.forceN};
 });
 const interior=rectangle(...punch),outside={};
 for(const key of ['areaM2','forceN','firstXNm','firstYNm'])outside[key]=total[key]-interior[key];
 const numbers=[gross0,downPa,...grossCorners,...Object.values(total),...Object.values(outside),...actions.flatMap(a=>[a.netFaceForceN,a.netFaceMomentNm,a.netShearCutForceN])];
 if(!numbers.every(finite))fail('Non-finite net pressure results');
 return {grossCornersPa:grossCorners,uniformDownPa:downPa,netCornersPa:grossCorners.map(v=>v-downPa),totalNet:total,actions,punchingOutside:outside,punchingBoundsM:punch.slice()};
}

/** Only a reviewed uniform gravity ledger represented by the actual centred
 * footing node load in each solved combination is deducted. No automatic
 * self-weight, critical section, load factor or connection is inferred. */
export async function buildFootingNetCutHandoff(combination,expected,assignments,ledgers){
 for(const v of [combination,expected,assignments,ledgers])checkJSON(v);
 [combination,expected,assignments,ledgers]=[combination,expected,assignments,ledgers].map(v=>structuredClone(v));
 const pressure=await buildFootingPressureHandoff(combination,expected,assignments);
 const fail=m=>{throw new RangeError(m);};
 const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
 if(!Array.isArray(ledgers))fail('Explicit net load ledger required');
 const feet=combination.results[0].request.model.footings??[],byId=new Map(feet.map(f=>[f.id,f])),byCase=new Map(combination.results.map(e=>[e.id,e]));
 const key=(f,c)=>JSON.stringify([f,c]);
 unique(ledgers.map(l=>key(l.footingId,l.caseId)),'Footing case ledgers');
 for(const l of ledgers){
  plain(l,['footingId','objectId','caseId','caseModelSHA256','combinationSHA256','thicknessM','unitWeightNPerM3','selfWeightFactor','otherUniformDownPa','shearOffsetsM','punchingBoundsM','source'],'Reviewed gravity ledger');
  text(l.source,'Reviewed gravity and cut source',4000);
  if(!byId.has(l.footingId)||l.objectId!==byId.get(l.footingId).objectId||!byCase.has(l.caseId)||l.caseModelSHA256!==byCase.get(l.caseId).result.modelSHA256||l.combinationSHA256!==expected.combinationSHA256)fail('Stale or unknown net ledger');
  if(![l.thicknessM,l.unitWeightNPerM3].every(v=>Number.isFinite(v)&&v>0)||![l.selfWeightFactor,l.otherUniformDownPa].every(v=>Number.isFinite(v)&&v>=0))fail('Explicit finite gravity conditions required');
 }
 const records=[],coverage=[];
 for(const f of feet)for(const entry of combination.results){
  const a=assignments.find(v=>v.footingId===f.id),l=ledgers.find(v=>v.footingId===f.id&&v.caseId===entry.id);
  const row={footingId:f.id,objectId:f.objectId,caseId:entry.id,status:'missing-reviewed-column-faces'};
  coverage.push(row);
  if(!a)continue;
  row.status='missing-reviewed-gravity-and-cut-ledger';if(!l)continue;
  const m=entry.request.model,center=m.frame.nodes.find(v=>v.id===f.nodeId)?.position;
  if(!center||!center.every((v,i)=>near(v,f.centerM[i])))fail('Centred footing node required for uniform load deduction');
  const area=f.lengthM*f.widthM,selfWeightN=area*l.thicknessM*l.unitWeightNPerM3*l.selfWeightFactor,otherUniformDownN=area*l.otherUniformDownPa,uniformDownN=selfWeightN+otherUniformDownN;
  const loads=m.frame.loadCases[0].nodalLoads.filter(v=>v.nodeId===f.nodeId);
  if(loads.length>1)fail('Ambiguous footing nodal load');
  const load=loads[0]??{forces:[0,0,0],moments:[0,0,0]};
  if(!near(load.forces[0],0)||!near(load.forces[1],0)||!near(load.forces[2],-uniformDownN)||!load.moments.every(x=>near(x,0)))fail('Reviewed uniform gravity not represented exactly at footing node');
  const q=entry.result.footings.find(v=>v.id===f.id);
  const net=integrateFootingNetCuts(f.lengthM,f.widthM,f.subgradeModulusNPerM3,q.centerDisplacement,a.faceOffsetsM,l.shearOffsetsM,l.punchingBoundsM,uniformDownN);
  if(!near(net.totalNet.forceN+uniformDownN,q.centerReaction[0]))fail('Gross/net vertical resultant mismatch');
  records.push({footingId:f.id,objectId:f.objectId,caseId:entry.id,caseModelSHA256:l.caseModelSHA256,supportMemberId:a.supportMemberId,ledger:l,selfWeightN,otherUniformDownN,uniformDownN,grossReactionN:q.centerReaction[0],...net});
  row.status='net-cut-resultants-only';
 }
 const keys=['footingId','objectId','caseId','face','faceOffsetM','shearOffsetM','netFaceForceN','netFaceMomentNm','netShearCutForceN'];
 const content=csv([keys,...records.flatMap(v=>v.actions.map(a=>keys.map(k=>Object.hasOwn(a,k)?a[k]:v[k])))]);
 return {format:'tensorarchitect-footing-net-cut-handoff',schemaVersion:1,sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,pressureSHA256:await hashJSON(pressure),ledgerSHA256:await hashJSON(ledgers),coverage,records,file:{name:'footing-net-cuts.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['Rectangular full-contact static resultants only. Uniform downward load represented by exact centred node force; no inferred self-weight, load factor, or cut position. Signed face, shear cut and outside-perimeter vertical resultant and first moments about footing centre; not an eccentric punching stress or code capacity check. No anchorage, bearing, settlement, overturning, construction or quantity approval.']};
}
