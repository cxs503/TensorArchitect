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

/** GB50007-2011 5.2.1/5.2.2, rectangular fully compressed affine GROSS
 * pressure only. Corrected bearing characteristic value is reviewed input,
 * not inferred from spring stiffness. Not a geotechnical approval. */
export function evaluateFootingBearingPressure(L,B,corners,grossReactionN,correctedBearingPa){
 const reject=m=>{throw new RangeError(m);};
 const positive=v=>Number.isFinite(v)&&v>0;
 if(![L,B,grossReactionN,correctedBearingPa].every(positive)||!Array.isArray(corners)||corners.length!==4||!corners.every(positive))reject('Positive gross full-contact bearing inputs required');
 const areaM2=L*B,meanPa=corners.reduce((a,b)=>a+b,0)/4,maxPa=Math.max(...corners),minPa=Math.min(...corners);
 if(Math.abs(corners[0]+corners[3]-corners[1]-corners[2])>1e-10*maxPa)reject('Affine gross pressure required');
 const recoveredReactionN=meanPa*areaM2;
 if(!positive(recoveredReactionN)||Math.abs(recoveredReactionN-grossReactionN)>1e-8*Math.max(1,recoveredReactionN,grossReactionN))reject('Gross bearing resultant mismatch');
 const maxLimitPa=1.2*correctedBearingPa,meanRatio=meanPa/correctedBearingPa,maxRatio=maxPa/maxLimitPa;
 if(![maxLimitPa,meanRatio,maxRatio].every(positive))reject('Nonfinite bearing limit or ratio');
 return {areaM2,grossReactionN,recoveredReactionN,meanPa,maxPa,minPa,correctedBearingPa,maxLimitPa,meanRatio,maxRatio,meanWithinLimit:meanRatio<=1,maxWithinLimit:maxRatio<=1,status:meanRatio<=1&&maxRatio<=1?'within-two-bearing-limits':'exceeds-bearing-limit',engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

const bearingKeys=['footingId','objectId','caseId','status','meanPa','maxPa','minPa','correctedBearingPa','maxLimitPa','meanRatio','maxRatio','bindingSHA256'];
const bearingCSV=rows=>csv([bearingKeys,...rows.map(r=>bearingKeys.map(k=>r[k]??''))]);

/** Separate characteristic-combination bearing reference; never substitute
 * a factored strength combination or the net RC pressure for gross pressure. */
export async function buildFootingBearingReference(combination,expected,assignments,ledgers,conditions){
 for(const v of [combination,expected,assignments,ledgers,conditions])checkJSON(v);
 [combination,expected,assignments,ledgers,conditions]=[combination,expected,assignments,ledgers,conditions].map(v=>structuredClone(v));
 if(!Array.isArray(conditions))throw new RangeError('Explicit bearing conditions array required');
 const feet=combination.results[0].request.model.footings??[],byId=new Map(feet.map(f=>[f.id,f])),byCase=new Map(combination.results.map(e=>[e.id,e]));
 unique(conditions.map(c=>JSON.stringify([c.footingId,c.caseId])),'Bearing condition identity');
 for(const c of conditions){
  plain(c,['footingId','objectId','caseId','caseModelSHA256','combinationSHA256','correctedBearingPa','loadBasis','grossGravityComplete','source'],'Bearing condition');
  text(c.source,'Reviewed geotechnical value and characteristic load source',4000);
  if(!byId.has(c.footingId)||byId.get(c.footingId).objectId!==c.objectId||!byCase.has(c.caseId)||c.caseModelSHA256!==byCase.get(c.caseId).result.modelSHA256||c.combinationSHA256!==expected.combinationSHA256)throw new RangeError('Stale or unknown bearing conditions');
  if(c.loadBasis!=='reviewed-characteristic-combination'||c.grossGravityComplete!==true||!Number.isFinite(c.correctedBearingPa)||c.correctedBearingPa<=0)throw new RangeError('Reviewed characteristic combination, complete gross gravity and corrected bearing value required');
 }
 const net=await buildFootingNetCutHandoff(combination,expected,assignments,ledgers),netSHA256=await hashJSON(net),rows=[];
 for(const item of net.coverage){
  const row={footingId:item.footingId,objectId:item.objectId,caseId:item.caseId,status:item.status};
  const q=net.records.find(v=>v.footingId===item.footingId&&v.caseId===item.caseId),c=conditions.find(v=>v.footingId===item.footingId&&v.caseId===item.caseId);
  if(q&&!c)row.status='missing-reviewed-bearing-conditions';
  if(q&&c){
   const f=byId.get(item.footingId),result=evaluateFootingBearingPressure(f.lengthM,f.widthM,q.grossCornersPa,q.grossReactionN,c.correctedBearingPa);
   const binding={sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,caseModelSHA256:c.caseModelSHA256,footingId:f.id,objectId:f.objectId,caseId:c.caseId,netSHA256,conditionSHA256:await hashJSON(c)};
   Object.assign(row,result,{condition:c,grossCornersPa:q.grossCornersPa,binding,bindingSHA256:await hashJSON(binding)});
  }
  rows.push(row);
 }
 const report={format:'tensorarchitect-footing-bearing-reference',schemaVersion:1,sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,netSHA256,conditionsSHA256:await hashJSON(conditions),rows,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['GB50007-2011 5.2.1/5.2.2 full-contact rectangular gross pressure reference only. Reviewed characteristic combination and complete gross gravity required; corrected bearing characteristic value is explicit, not a spring modulus. Depends on existing reviewed net-cut/column mapping. No correction calculation, weak underlying layer, partial contact, settlement, sliding, overturning, geotechnical or construction approval.']};
 const content=bearingCSV(rows),file={name:'footing-bearing-reference.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)};
 const payload={report,file};
 return {...payload,bearingSHA256:await hashJSON(payload)};
}

export async function verifyFootingBearingReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);
 [pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 const {report,file,bearingSHA256}=pkg;
 if(report.format!=='tensorarchitect-footing-bearing-reference'||report.combinationSHA256!==expected.combinationSHA256||bearingSHA256!==expected.bearingSHA256||await hashJSON({report,file})!==bearingSHA256)throw new RangeError('Stale or mismatched bearing reference');
 if(file.name!=='footing-bearing-reference.csv'||file.content!==bearingCSV(report.rows)||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))throw new RangeError('Bearing CSV mismatch');
 return {bearingSHA256,fileCount:1,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** GB50007-2011 5.3.5 reference only. Uniform gross quasi-permanent
 * pressure less reviewed pre-excavation overburden on the same stress basis.
 * Explicit mean influence coefficients, compression moduli, depth and
 * empirical multiplier; no inference from Winkler displacement. */
export function evaluateFootingLayerSettlement(L,B,corners,grossReactionN,initialOverburdenPa,layers,psi,depthM,limitM){
 const fail=m=>{throw new RangeError(m);};
 const pos=v=>Number.isFinite(v)&&v>0, nonneg=v=>Number.isFinite(v)&&v>=0;
 if(![L,B,grossReactionN,psi,depthM,limitM].every(pos)||!nonneg(initialOverburdenPa)||!Array.isArray(corners)||corners.length!==4||!corners.every(pos))fail('Explicit positive settlement inputs required');
 const meanPa=corners.reduce((a,b)=>a+b,0)/4, recoveredReactionN=meanPa*L*B;
 if(!pos(recoveredReactionN)||Math.abs(recoveredReactionN-grossReactionN)>1e-8*Math.max(1,grossReactionN))fail('Settlement gross resultant mismatch');
 if(corners.some(p=>Math.abs(p-meanPa)>1e-8*meanPa))fail('Uniform gross pressure required for settlement reference');
 const additionalPa=meanPa-initialOverburdenPa;
 if(!pos(additionalPa))fail('Positive additional pressure required; unloading unsupported');
 if(!Array.isArray(layers)||!layers.length)fail('Explicit compression layers required');
 let prevZ=0,prevAlpha=1,prevIntegral=0,sumM=0;
 const rows=layers.map((l,i)=>{
  if(!l||![l.bottomDepthM,l.compressionModulusPa].every(pos)||!nonneg(l.meanInfluence)||l.meanInfluence>1||typeof l.source!=='string'||!l.source.trim()||l.bottomDepthM<=prevZ||l.meanInfluence>prevAlpha+1e-12)fail('Invalid reviewed layer depth, modulus, influence or source');
  const integratedInfluenceM=l.bottomDepthM*l.meanInfluence,incrementM=integratedInfluenceM-prevIntegral;
  if(!pos(incrementM)||incrementM>(l.bottomDepthM-prevZ)*(1+1e-10))fail('Invalid integrated influence increment');
  const layerSettlementM=additionalPa/l.compressionModulusPa*incrementM;
  if(!pos(layerSettlementM))fail('Invalid layer settlement');
  const row={index:i,topDepthM:prevZ,bottomDepthM:l.bottomDepthM,compressionModulusPa:l.compressionModulusPa,meanInfluence:l.meanInfluence,integratedInfluenceM,incrementM,layerSettlementM,source:l.source};
  prevZ=l.bottomDepthM;prevAlpha=l.meanInfluence;prevIntegral=integratedInfluenceM;sumM+=layerSettlementM;
  return row;
 });
 if(Math.abs(prevZ-depthM)>1e-10*depthM)fail('Reviewed calculation depth does not match final layer');
 const settlementM=psi*sumM,ratio=settlementM/limitM;
 if(![sumM,settlementM,ratio].every(pos))fail('Nonfinite settlement result');
 return {meanPa,grossReactionN,recoveredReactionN,initialOverburdenPa,additionalPa,depthM,psi,rows,unadjustedSettlementM:sumM,settlementM,limitM,ratio,status:ratio<=1?'within-reviewed-settlement-limit':'exceeds-reviewed-settlement-limit',engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

const settlementKeys=['footingId','objectId','caseId','status','meanPa','initialOverburdenPa','additionalPa','depthM','psi','unadjustedSettlementM','settlementM','limitM','ratio','bindingSHA256'];
const settlementCSV=rows=>csv([settlementKeys,...rows.map(r=>settlementKeys.map(k=>r[k]??''))]);

export async function buildFootingSettlementReference(combination,expected,assignments,ledgers,conditions){
 for(const v of [combination,expected,assignments,ledgers,conditions])checkJSON(v);
 [combination,expected,assignments,ledgers,conditions]=[combination,expected,assignments,ledgers,conditions].map(v=>structuredClone(v));
 if(!Array.isArray(conditions))throw new RangeError('Explicit settlement conditions array required');
 const feet=combination.results[0].request.model.footings??[],byId=new Map(feet.map(f=>[f.id,f])),byCase=new Map(combination.results.map(e=>[e.id,e]));
 unique(conditions.map(c=>JSON.stringify([c.footingId,c.caseId])),'Settlement condition identity');
 for(const c of conditions){
  plain(c,['footingId','objectId','caseId','caseModelSHA256','combinationSHA256','loadBasis','grossGravityComplete','initialOverburdenPa','layers','psi','depthM','limitM','source'],'Settlement condition');
  text(c.source,'Reviewed quasi-permanent load, overburden, stress basis, calculation depth, multiplier and limit source',4000);
  if(!byId.has(c.footingId)||byId.get(c.footingId).objectId!==c.objectId||!byCase.has(c.caseId)||c.caseModelSHA256!==byCase.get(c.caseId).result.modelSHA256||c.combinationSHA256!==expected.combinationSHA256)throw new RangeError('Stale or unknown settlement conditions');
  if(c.loadBasis!=='reviewed-quasi-permanent-combination'||c.grossGravityComplete!==true)throw new RangeError('Reviewed quasi-permanent combination and complete gross gravity required');
 }
 const net=await buildFootingNetCutHandoff(combination,expected,assignments,ledgers),netSHA256=await hashJSON(net),rows=[];
 for(const item of net.coverage){
  const row={footingId:item.footingId,objectId:item.objectId,caseId:item.caseId,status:item.status};
  const q=net.records.find(v=>v.footingId===item.footingId&&v.caseId===item.caseId),c=conditions.find(v=>v.footingId===item.footingId&&v.caseId===item.caseId);
  if(q&&!c)row.status='missing-reviewed-settlement-conditions';
  if(q&&c){
   const f=byId.get(item.footingId);
   // Nonuniform pressure or unloading is an explicit unsupported object/case,
   // never silently converted into a uniform pressure estimate.
   const mean=q.grossCornersPa.reduce((s,p)=>s+p,0)/4;
   if(q.grossCornersPa.some(p=>Math.abs(p-mean)>1e-8*mean))row.status='unsupported-nonuniform-settlement-pressure';
   else if(Number.isFinite(c.initialOverburdenPa)&&c.initialOverburdenPa>=mean)row.status='unsupported-settlement-unloading';
   else {
    const result=evaluateFootingLayerSettlement(f.lengthM,f.widthM,q.grossCornersPa,q.grossReactionN,c.initialOverburdenPa,c.layers,c.psi,c.depthM,c.limitM);
    const binding={sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,caseModelSHA256:c.caseModelSHA256,footingId:f.id,objectId:f.objectId,caseId:c.caseId,netSHA256,conditionSHA256:await hashJSON(c)};
    Object.assign(row,result,{condition:c,grossCornersPa:q.grossCornersPa,binding,bindingSHA256:await hashJSON(binding)});
   }
  }
  rows.push(row);
 }
 const report={format:'tensorarchitect-footing-settlement-reference',schemaVersion:1,sourceRevision:expected.sourceRevision,sourceModelSHA256:expected.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,netSHA256,conditionsSHA256:await hashJSON(conditions),rows,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['GB50007-2011 5.3.5 supplied coefficient layered reference only. Explicit quasi-permanent uniform gross pressure and same-basis initial overburden; no automatic coefficient, compression depth, empirical correction or limit determination. No neighboring footing superposition, differential settlement, groundwater, consolidation time, geotechnical or construction approval.']};
 const content=settlementCSV(rows),file={name:'footing-settlement-reference.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)};
 const payload={report,file};
 return {...payload,settlementSHA256:await hashJSON(payload)};
}
export async function verifyFootingSettlementReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);
 [pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 const {report,file,settlementSHA256}=pkg;
 if(report.format!=='tensorarchitect-footing-settlement-reference'||report.combinationSHA256!==expected.combinationSHA256||settlementSHA256!==expected.settlementSHA256||await hashJSON({report,file})!==settlementSHA256)throw new RangeError('Stale or mismatched settlement reference');
 if(file.name!=='footing-settlement-reference.csv'||file.content!==settlementCSV(report.rows)||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))throw new RangeError('Settlement CSV mismatch');
 return {settlementSHA256,fileCount:1,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** GB50007-2011 5.3.2–4 / GB55003-2021 4.2.6: reviewed pair only.
 * Difference of two calculated centre settlements divided by horizontal
 * model centre distance. Not building-wide tilt, connectivity or interaction.
 * No automatic assignment of adjacency, soil category or allowable value. */
export function evaluateFootingDifferentialSettlement(sA,sB,distanceM,limitRatio){
 const valid=v=>Number.isFinite(v)&&v>=0;
 if(!valid(sA)||!valid(sB)||!Number.isFinite(distanceM)||distanceM<=0||!Number.isFinite(limitRatio)||limitRatio<=0)throw new RangeError('Invalid differential settlement, distance or reviewed limit');
 const signedDeltaM=sB-sA,deltaM=Math.abs(signedDeltaM),relativeSlope=deltaM/distanceM,limitDeltaM=limitRatio*distanceM,ratio=relativeSlope/limitRatio;
 if(![signedDeltaM,deltaM,relativeSlope,limitDeltaM,ratio].every(Number.isFinite)||limitDeltaM<=0)throw new RangeError('Nonfinite differential settlement result');
 // Eight machine epsilons only for floating-point equality; no design tolerance.
 const within=ratio<=1+8*Number.EPSILON;
 return {settlementAM:sA,settlementBM:sB,distanceM,signedDeltaM,deltaM,relativeSlope,limitRatio,limitDeltaM,ratio,status:within?'within-reviewed-differential-limit':'exceeds-reviewed-differential-limit',engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

const differentialKeys=['pairId','footingAId','objectAId','footingBId','objectBId','caseId','status','endpointAStatus','endpointBStatus','distanceM','settlementAM','settlementBM','signedDeltaM','deltaM','relativeSlope','limitRatio','limitDeltaM','ratio','bindingSHA256'];
const differentialCSV=rows=>csv([differentialKeys,...rows.map(r=>differentialKeys.map(k=>r[k]??''))]);

export async function buildFootingDifferentialSettlementReference(combination,settlement,expected,pairs){
 for(const v of [combination,settlement,expected,pairs])checkJSON(v);
 [combination,settlement,expected,pairs]=[combination,settlement,expected,pairs].map(v=>structuredClone(v));
 await verifyFootingSettlementReference(settlement,expected);
 if(await hashJSON(combination)!==expected.combinationSHA256||!Array.isArray(combination.results)||!combination.results.length)throw new RangeError('Stale or mismatched solved combination');
 if(!Array.isArray(pairs)||!pairs.length)throw new RangeError('Explicit reviewed adjacent footing pairs required');
 unique(pairs.map(p=>p.pairId),'Differential pair identity');
 unique(pairs.map(p=>JSON.stringify([p.footingAId,p.footingBId].sort())),'Differential unordered pair');
 unique(combination.results.map(c=>c.id),'Differential case identity');
 const key=(footingId,caseId)=>JSON.stringify([footingId,caseId]);
 unique(settlement.report.rows.map(r=>key(r.footingId,r.caseId)),'Settlement row identity');
 const byRow=new Map(settlement.report.rows.map(r=>[key(r.footingId,r.caseId),r]));
 const rows=[];
 for(const p of pairs){
  plain(p,['pairId','footingAId','objectAId','footingBId','objectBId','combinationSHA256','settlementSHA256','basis','source','limitRatio','limitSource'],'Differential condition');
  for(const k of ['pairId','footingAId','objectAId','footingBId','objectBId','source','limitSource'])text(p[k],'Reviewed differential '+k,4000);
  if(p.combinationSHA256!==expected.combinationSHA256||p.settlementSHA256!==expected.settlementSHA256)throw new RangeError('Stale differential condition');
  if(p.basis!=='reviewed-adjacent-column-bases'||p.footingAId===p.footingBId||p.objectAId===p.objectBId||!Number.isFinite(p.limitRatio)||p.limitRatio<=0)throw new RangeError('Explicit distinct reviewed adjacent column bases and positive limit required');
  for(const c of combination.results){
   const feet=c.request.model.footings??[];
   unique(feet.map(f=>f.id),'Differential footing identity');
   const a=feet.find(f=>f.id===p.footingAId),b=feet.find(f=>f.id===p.footingBId);
   if(!a||!b||a.objectId!==p.objectAId||b.objectId!==p.objectBId)throw new RangeError('Unknown or mismatched differential endpoint');
   const validCenter=f=>Array.isArray(f.centerM)&&f.centerM.length===3&&f.centerM.every(Number.isFinite);
   if(!validCenter(a)||!validCenter(b)||Math.abs(a.centerM[2]-b.centerM[2])>1e-8)throw new RangeError('Reviewed same-elevation centre coordinates required');
   const distanceM=Math.hypot(a.centerM[0]-b.centerM[0],a.centerM[1]-b.centerM[1]);
   if(!Number.isFinite(distanceM)||distanceM<=0)throw new RangeError('Distinct finite centre distance required');
   const x=byRow.get(key(a.id,c.id)),y=byRow.get(key(b.id,c.id));
   if(!x||!y||x.objectId!==a.objectId||y.objectId!==b.objectId)throw new RangeError('Missing or mismatched settlement coverage row');
   const row={pairId:p.pairId,footingAId:a.id,objectAId:a.objectId,footingBId:b.id,objectBId:b.objectId,caseId:c.id,distanceM,limitRatio:p.limitRatio,endpointAStatus:x.status,endpointBStatus:y.status,status:'missing-or-unsupported-endpoint-settlement'};
   const computed=q=>['within-reviewed-settlement-limit','exceeds-reviewed-settlement-limit'].includes(q.status);
   for(const q of [x,y].filter(computed)){
    if(!q.binding||q.binding.footingId!==q.footingId||q.binding.objectId!==q.objectId||q.binding.caseId!==c.id||q.binding.caseModelSHA256!==c.result.modelSHA256||q.binding.combinationSHA256!==expected.combinationSHA256||q.binding.sourceRevision!==settlement.report.sourceRevision||q.binding.sourceModelSHA256!==settlement.report.sourceModelSHA256||await hashJSON(q.binding)!==q.bindingSHA256)throw new RangeError('Mismatched endpoint settlement binding');
   }
   const binding={sourceRevision:settlement.report.sourceRevision,sourceModelSHA256:settlement.report.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,settlementSHA256:expected.settlementSHA256,caseModelSHA256:c.result.modelSHA256,pairSHA256:await hashJSON(p),endpointASHA256:await hashJSON(x),endpointBSHA256:await hashJSON(y),centerAM:a.centerM,centerBM:b.centerM};
   if(computed(x)&&computed(y))Object.assign(row,evaluateFootingDifferentialSettlement(x.settlementM,y.settlementM,distanceM,p.limitRatio));
   Object.assign(row,{binding,bindingSHA256:await hashJSON(binding)});
   rows.push(row);
  }
 }
 const report={format:'tensorarchitect-footing-differential-reference',schemaVersion:1,sourceRevision:settlement.report.sourceRevision,sourceModelSHA256:settlement.report.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,settlementSHA256:expected.settlementSHA256,pairsSHA256:await hashJSON(pairs),pairs,rows,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['Only explicitly reviewed adjacent column-base centre pairs at the same elevation. No inferred adjacency or connectivity; no automatic limit or soil classification; no full pair coverage assertion, foundation interaction, global tilt, redistribution or professional approval. Endpoint absolute-limit status remains separate.']};
 const content=differentialCSV(rows),file={name:'footing-differential-reference.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)};
 const payload={report,file};
 return {...payload,differentialSHA256:await hashJSON(payload)};
}

export async function verifyFootingDifferentialSettlementReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);
 [pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 const {report,file,differentialSHA256}=pkg;
 if(report.format!=='tensorarchitect-footing-differential-reference'||report.combinationSHA256!==expected.combinationSHA256||report.settlementSHA256!==expected.settlementSHA256||differentialSHA256!==expected.differentialSHA256||await hashJSON({report,file})!==differentialSHA256)throw new RangeError('Stale or mismatched differential reference');
 if(file.name!=='footing-differential-reference.csv'||file.content!==differentialCSV(report.rows)||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))throw new RangeError('Differential CSV mismatch');
 return {differentialSHA256,fileCount:1,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Equal-weight least-squares plane through explicitly reviewed foundation
 * centre settlements (positive down). This is a reference witness, not
 * a code-defined building tilt or a soil-structure interaction solution. */
export function evaluateFootingSettlementPlane(points,limitSlope,limitResidualM){
 const fail=m=>{throw new RangeError(m);};
 const finite=Number.isFinite,positive=v=>finite(v)&&v>0;
 if(!Array.isArray(points)||points.length<3||!positive(limitSlope)||!positive(limitResidualM))fail('At least three reviewed centres and positive limits required');
 if(points.some(p=>!p||!finite(p.xM)||!finite(p.yM)||!finite(p.settlementM)||p.settlementM<0))fail('Invalid settlement plane point');
 if(new Set(points.map(p=>JSON.stringify([p.xM,p.yM]))).size!==points.length)fail('Duplicate settlement plane centre');
 const n=points.length,mean=k=>points.reduce((s,p)=>s+p[k]/n,0),cx=mean('xM'),cy=mean('yM'),cs=mean('settlementM');
 const scale=Math.max(...points.map(p=>Math.hypot(p.xM-cx,p.yM-cy)));
 if(!positive(scale)||![cx,cy,cs].every(finite))fail('Degenerate settlement plane extent');
 let xx=0,yy=0,xy=0,xs=0,ys=0;
 for(const p of points){const x=(p.xM-cx)/scale,y=(p.yM-cy)/scale,s=p.settlementM-cs;xx+=x*x;yy+=y*y;xy+=x*y;xs+=x*s;ys+=y*s;}
 const det=xx*yy-xy*xy;
 if(!finite(det)||det<=1e-12*(xx+yy)**2)fail('Degenerate or ill-conditioned settlement plane geometry');
 const slopeX=(yy*xs-xy*ys)/det/scale,slopeY=(xx*ys-xy*xs)/det/scale,slope=Math.hypot(slopeX,slopeY);
 const residualsM=points.map(p=>p.settlementM-cs-slopeX*(p.xM-cx)-slopeY*(p.yM-cy));
 const maxResidualM=Math.max(...residualsM.map(Math.abs)),rmsResidualM=Math.hypot(...residualsM)/Math.sqrt(n),slopeRatio=slope/limitSlope,residualRatio=maxResidualM/limitResidualM;
 if(![slopeX,slopeY,slope,maxResidualM,rmsResidualM,slopeRatio,residualRatio,...residualsM].every(finite))fail('Nonfinite settlement plane result');
 const slopeWithin=slopeRatio<=1+8*Number.EPSILON,residualWithin=residualRatio<=1+8*Number.EPSILON;
 return {centroidM:[cx,cy],meanSettlementM:cs,slopeX,slopeY,slope,residualsM,maxResidualM,rmsResidualM,limitSlope,limitResidualM,slopeRatio,residualRatio,slopeWithin,residualWithin,status:!residualWithin?'nonplanar-settlement-reference':slopeWithin?'within-reviewed-plane-reference-limits':'exceeds-reviewed-plane-slope-limit',engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

const planeKeys=['caseId','status','footingCount','computedCount','meanSettlementM','slopeX','slopeY','slope','maxResidualM','rmsResidualM','limitSlope','limitResidualM','slopeRatio','residualRatio','bindingSHA256'];
const planeCSV=rows=>csv([planeKeys,...rows.map(r=>planeKeys.map(k=>r[k]??''))]);

export async function buildFootingSettlementPlaneReference(combination,settlement,expected,condition){
 for(const v of [combination,settlement,expected,condition])checkJSON(v);
 [combination,settlement,expected,condition]=[combination,settlement,expected,condition].map(v=>structuredClone(v));
 await verifyFootingSettlementReference(settlement,expected);
 if(await hashJSON(combination)!==expected.combinationSHA256||!Array.isArray(combination.results)||!combination.results.length)throw new RangeError('Stale or mismatched plane combination');
 plain(condition,['footings','combinationSHA256','settlementSHA256','basis','source','limitSlope','limitResidualM','limitSource'],'Reviewed whole-model settlement plane');
 for(const k of ['source','limitSource'])text(condition[k],'Reviewed plane '+k,4000);
 if(condition.basis!=='reviewed-all-model-footing-centres'||condition.combinationSHA256!==expected.combinationSHA256||condition.settlementSHA256!==expected.settlementSHA256||![condition.limitSlope,condition.limitResidualM].every(v=>Number.isFinite(v)&&v>0))throw new RangeError('Stale or invalid reviewed plane condition');
 if(!Array.isArray(condition.footings)||condition.footings.length<3)throw new RangeError('Explicit all-model footing coverage required');
 for(const f of condition.footings){plain(f,['footingId','objectId'],'Reviewed plane footing');text(f.footingId,'footingId',4000);text(f.objectId,'objectId',4000);}
 unique(condition.footings.map(f=>f.footingId),'Plane footing identity');unique(condition.footings.map(f=>f.objectId),'Plane object identity');unique(combination.results.map(c=>c.id),'Plane case identity');
 const key=(f,c)=>JSON.stringify([f,c]);
 unique(settlement.report.rows.map(r=>key(r.footingId,r.caseId)),'Plane settlement row identity');
 const byRow=new Map(settlement.report.rows.map(r=>[key(r.footingId,r.caseId),r])),rows=[];
 for(const c of combination.results){
  const feet=c.request.model.footings??[];
  unique(feet.map(f=>f.id),'Plane model footing identity');
  if(feet.length!==condition.footings.length)throw new RangeError('Incomplete reviewed whole-model footing coverage');
  const points=[],endpoints=[];
  let z;
  for(const f of condition.footings){
   const m=feet.find(v=>v.id===f.footingId);
   if(!m||m.objectId!==f.objectId||!Array.isArray(m.centerM)||m.centerM.length!==3||!m.centerM.every(Number.isFinite))throw new RangeError('Unknown or mismatched plane footing');
   if(z===undefined)z=m.centerM[2];else if(Math.abs(m.centerM[2]-z)>1e-8)throw new RangeError('Same-elevation plane centres required');
   const q=byRow.get(key(m.id,c.id));
   if(!q||q.objectId!==m.objectId)throw new RangeError('Missing or mismatched plane settlement row');
   endpoints.push({footingId:m.id,objectId:m.objectId,centerM:m.centerM,status:q.status,settlementRowSHA256:await hashJSON(q)});
   if(['within-reviewed-settlement-limit','exceeds-reviewed-settlement-limit'].includes(q.status)){
    if(!q.binding||q.binding.footingId!==m.id||q.binding.objectId!==m.objectId||q.binding.caseId!==c.id||q.binding.caseModelSHA256!==c.result.modelSHA256||q.binding.combinationSHA256!==expected.combinationSHA256||q.binding.sourceRevision!==settlement.report.sourceRevision||q.binding.sourceModelSHA256!==settlement.report.sourceModelSHA256||await hashJSON(q.binding)!==q.bindingSHA256)throw new RangeError('Mismatched plane settlement binding');
    points.push({xM:m.centerM[0],yM:m.centerM[1],settlementM:q.settlementM});
   }
  }
  const binding={sourceRevision:settlement.report.sourceRevision,sourceModelSHA256:settlement.report.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,settlementSHA256:expected.settlementSHA256,caseModelSHA256:c.result.modelSHA256,conditionSHA256:await hashJSON(condition),endpoints};
  const row={caseId:c.id,footingCount:feet.length,computedCount:points.length,limitSlope:condition.limitSlope,limitResidualM:condition.limitResidualM,status:'incomplete-settlement-plane-input',binding,bindingSHA256:await hashJSON(binding)};
  if(points.length===feet.length)Object.assign(row,evaluateFootingSettlementPlane(points,condition.limitSlope,condition.limitResidualM));
  rows.push(row);
 }
 const report={format:'tensorarchitect-footing-settlement-plane-reference',schemaVersion:1,sourceRevision:settlement.report.sourceRevision,sourceModelSHA256:settlement.report.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,settlementSHA256:expected.settlementSHA256,condition,rows,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['Equal-weight fit to all explicitly reviewed model footing centres at one elevation; not a normative tilt calculation. No inference of connectivity, building extent, allowable limits, geotechnical interaction, or displacement feedback. Nonplanarity and individual endpoint limit status remain separate; no approval.']};
 const content=planeCSV(rows),file={name:'footing-settlement-plane-reference.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},payload={report,file};
 return {...payload,planeSHA256:await hashJSON(payload)};
}
export async function verifyFootingSettlementPlaneReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);
 [pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 const {report,file,planeSHA256}=pkg;
 if(report.format!=='tensorarchitect-footing-settlement-plane-reference'||report.combinationSHA256!==expected.combinationSHA256||report.settlementSHA256!==expected.settlementSHA256||planeSHA256!==expected.planeSHA256||await hashJSON({report,file})!==planeSHA256)throw new RangeError('Stale or mismatched plane reference');
 if(file.name!=='footing-settlement-plane-reference.csv'||file.content!==planeCSV(report.rows)||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))throw new RangeError('Plane CSV mismatch');
 return {planeSHA256,fileCount:1,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}


/** WP-010/011: explicitly reviewed replacement of the centred Winkler base
 * by fixed support motion. Compare identical loads at zero and prescribed
 * vertical motion, never add the total settlement to a spring displacement.
 * This is a kinematic sensitivity calculation, not coupled soil prediction. */
export async function buildFootingSettlementMotionReference(combination,settlement,expected,condition){
 for(const v of [combination,settlement,expected,condition])checkJSON(v);
 [combination,settlement,expected,condition]=[combination,settlement,expected,condition].map(v=>structuredClone(v));
 const fail=m=>{throw new RangeError(m);};
 await verifyFootingSettlementReference(settlement,expected);
 if(await hashJSON(combination)!==expected.combinationSHA256||!Array.isArray(combination.results)||!combination.results.length||
    combination.sourceRevision!==settlement.report.sourceRevision||combination.sourceModelSHA256!==settlement.report.sourceModelSHA256)fail('Stale or mismatched motion combination');
 plain(condition,['basis','source','combinationSHA256','settlementSHA256','supports'],'Reviewed fixed-base replacement');
 text(condition.source,'Reviewed fixed-base replacement source',4000);
 if(condition.basis!=='reviewed-fixed-base-vertical-motion-replacement'||condition.combinationSHA256!==expected.combinationSHA256||condition.settlementSHA256!==expected.settlementSHA256)fail('Stale or invalid fixed-base replacement');
 if(!Array.isArray(condition.supports)||!condition.supports.length)fail('Explicit full footing support mapping required');
 for(const q of condition.supports){plain(q,['footingId','objectId','nodeId','source'],'Reviewed footing node');for(const k of ['footingId','objectId','nodeId','source'])text(q[k],'Reviewed support '+k,4000);}
 for(const k of ['footingId','objectId','nodeId'])unique(condition.supports.map(q=>q[k]),'Motion mapping '+k);
 unique(combination.results.map(q=>q.id),'Motion case identity');
 const key=(a,b)=>JSON.stringify([a,b]);
 unique(settlement.report.rows.map(q=>key(q.footingId,q.caseId)),'Motion settlement row identity');
 const byRow=new Map(settlement.report.rows.map(q=>[key(q.footingId,q.caseId),q]));
 const {solveMultiSurfaceFramePrescribedMotion}=await import('../structural/multi-surface-frame.js');
 const cases=[],rows=[];
 const conditionSHA256=await hashJSON(condition);
 for(const c of combination.results){
  const r=c.request,m=r.model,feet=m.footings;
  if(await hashJSON(m)!==r.expectedModelSHA256||r.expectedModelSHA256!==c.result.modelSHA256||r.expectedSourceRevision!==settlement.report.sourceRevision||r.expectedSourceModelSHA256!==settlement.report.sourceModelSHA256||c.result.caseId!==c.id)fail('Mismatched motion case model');
  if(!Array.isArray(feet)||feet.length!==condition.supports.length)fail('Incomplete reviewed motion support coverage');
  unique(feet.map(f=>f.id),'Motion footing identity');
  const nodes=new Map(m.frame.nodes.map(n=>[n.id,n])),mapped=new Set(condition.supports.map(q=>q.nodeId)),endpoints=[];
  for(const q of condition.supports){
   const f=feet.find(v=>v.id===q.footingId),n=nodes.get(q.nodeId);
   if(!f||f.objectId!==q.objectId||f.nodeId!==q.nodeId||!n||!n.restraints.every(Boolean)||!Array.isArray(f.centerM)||f.centerM.length!==3||Math.hypot(...f.centerM.map((v,i)=>v-n.position[i]))>1e-8)fail('Unknown, mismatched or eccentric motion support');
   const s=byRow.get(key(f.id,c.id));
   if(!s||s.objectId!==f.objectId)fail('Missing or mismatched motion settlement row');
   const endpoint={footingId:f.id,objectId:f.objectId,nodeId:n.id,status:s.status,settlementRowSHA256:await hashJSON(s)};
   if(['within-reviewed-settlement-limit','exceeds-reviewed-settlement-limit'].includes(s.status)){
    const b=s.binding;
    if(!b||b.footingId!==f.id||b.objectId!==f.objectId||b.caseId!==c.id||b.caseModelSHA256!==c.result.modelSHA256||b.combinationSHA256!==expected.combinationSHA256||b.sourceRevision!==settlement.report.sourceRevision||b.sourceModelSHA256!==settlement.report.sourceModelSHA256||await hashJSON(b)!==s.bindingSHA256||!Number.isFinite(s.settlementM)||s.settlementM<0)fail('Mismatched motion settlement binding');
    endpoint.settlementM=s.settlementM;
   }
   endpoints.push(endpoint);
  }
  if(m.frame.nodes.some(n=>n.prescribed?.some(v=>v!==0)||(n.restraints[2]&&!mapped.has(n.id))))fail('Unreviewed vertical restraint or prescribed motion');
  for(const [parts,axis] of [[m.plates,0],[m.walls,1]])for(const p of parts)for(const n of p.model.nodes)if(n.fixed[axis]&&!p.connections.some(l=>l.surfaceNodeId===n.id&&mapped.has(l.frameNodeId)))fail('Unreviewed surface vertical restraint');
  const binding={sourceRevision:settlement.report.sourceRevision,sourceModelSHA256:settlement.report.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,settlementSHA256:expected.settlementSHA256,caseModelSHA256:c.result.modelSHA256,conditionSHA256,endpoints,memberInventory:m.frame.members.map(v=>({memberId:v.id,objectId:v.objectId,sectionId:v.sectionId,materialId:v.materialId}))};
  const record={caseId:c.id,status:'incomplete-settlement-motion-input',binding,bindingSHA256:await hashJSON(binding)};
  if(endpoints.every(q=>q.settlementM!==undefined)){
   const zero=structuredClone(r);zero.model.footings=[];
   zero.expectedModelSHA256=await hashJSON(zero.model);
   const motion=structuredClone(zero);for(const q of endpoints)motion.model.frame.nodes.find(n=>n.id===q.nodeId).prescribed=[0,0,-q.settlementM,0,0,0];
   motion.expectedModelSHA256=await hashJSON(motion.model);
   const baseline=await solveMultiSurfaceFramePrescribedMotion(zero),shifted=await solveMultiSurfaceFramePrescribedMotion(motion);
   const byMember=new Map(baseline.frameMembers.map(x=>[x.id,x]));
   const members=shifted.frameMembers.map(x=>{const a=byMember.get(x.id);if(!a||a.objectId!==x.objectId)fail('Motion member identity mismatch');return {memberId:x.id,objectId:x.objectId,baseline:a.localEndForces,shifted:x.localEndForces,delta:x.localEndForces.map((v,j)=>v-a.localEndForces[j])};});
   const reactions=endpoints.map(q=>{const a=baseline.frameNodes.find(n=>n.id===q.nodeId),b=shifted.frameNodes.find(n=>n.id===q.nodeId);return {nodeId:q.nodeId,footingId:q.footingId,objectId:q.objectId,baseline:a.reaction,shifted:b.reaction,delta:b.reaction.map((v,j)=>v-a.reaction[j]),negativeVerticalReaction:b.reaction[2]<0};});
   Object.assign(record,{status:'fixed-base-motion-sensitivity-only',zeroRequest:zero,motionRequest:motion,baseline,shifted,members,reactions});
   for(const v of members)for(let i=0;i<12;i++)rows.push({caseId:c.id,memberId:v.memberId,objectId:v.objectId,component:i,unit:[0,1,2,6,7,8].includes(i)?'N':'Nm',baseline:v.baseline[i],shifted:v.shifted[i],delta:v.delta[i],bindingSHA256:record.bindingSHA256});
  }
  cases.push(record);
 }
 const report={format:'tensorarchitect-footing-settlement-motion-reference',schemaVersion:1,sourceRevision:settlement.report.sourceRevision,sourceModelSHA256:settlement.report.sourceModelSHA256,combinationSHA256:expected.combinationSHA256,settlementSHA256:expected.settlementSHA256,condition,conditionSHA256,cases,rows,engineeringApproved:false,readyForConstruction:false,quantityRelease:false,limitations:['Explicit replacement of all centred Winkler supports by fixed vertical motion with identical applied loads. Baseline is fixed-base zero motion, not the original soil result. No spring settlement addition, no contact or geotechnical convergence, no automatic support mapping, no RC design or construction approval. Negative vertical reaction is a warning; never proof of soil tension capacity.']};
 const content=settlementMotionCSV(rows),file={name:'footing-settlement-motion-reference.csv',content,bytes:utf8.encode(content).length,sha256:await sha256(content)},payload={report,file};
 return {...payload,motionSHA256:await hashJSON(payload)};
}
const settlementMotionKeys=['caseId','memberId','objectId','component','unit','baseline','shifted','delta','bindingSHA256'];
const settlementMotionCSV=rows=>csv([settlementMotionKeys,...rows.map(r=>settlementMotionKeys.map(k=>r[k]))]);
export async function verifyFootingSettlementMotionReference(pkg,expected){
 checkJSON(pkg);checkJSON(expected);[pkg,expected]=[pkg,expected].map(v=>structuredClone(v));
 const {report,file,motionSHA256}=pkg;
 if(report.format!=='tensorarchitect-footing-settlement-motion-reference'||report.combinationSHA256!==expected.combinationSHA256||report.settlementSHA256!==expected.settlementSHA256||motionSHA256!==expected.motionSHA256||await hashJSON({report,file})!==motionSHA256)throw new RangeError('Stale or mismatched settlement motion reference');
 if(file.name!=='footing-settlement-motion-reference.csv'||file.content!==settlementMotionCSV(report.rows)||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))throw new RangeError('Settlement motion CSV mismatch');
 return {motionSHA256,fileCount:1,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
