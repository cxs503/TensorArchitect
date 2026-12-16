/** Idealized transverse steel demand for a supplied closed-cell shear-flow truss.
 * Not a code capacity check or proof of closed force transfer. Section x,y in mm,
 * positive torque about +z, signed shear in x,y; loads are simultaneous per case.
 */
import {layoutRcLinkStations} from './rc-link-stations.js';
const fail=m=>{throw new RangeError(m);};
const obj=(p,keys,n)=>{if(!p||Object.getPrototypeOf(p)!==Object.prototype||Object.keys(p).some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(p,k)))fail(n);return p;};
const num=(v,l,h,n)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<l||v>h)fail(n);return v;};
const int=(v,l,h,n)=>{num(v,l,h,n);if(!Number.isSafeInteger(v))fail(n);return v;};
const src=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail(n);return v;};
const unique=(a,n)=>{if(new Set(a).size!==a.length)fail(n);};
const rows=(a,n,max)=>{if(!Array.isArray(a)||!a.length||a.length>max)fail(n);return a;};
/** Validate only the supplied ideal model; shared by batch receiving and the solver. */
export function validateRcClosedHoopSteelModel(model){
 const m=obj(model,['effectiveCellAreaMm2','leverArmXmm','leverArmYmm','diameterUm','steelYieldMPa','effectiveSteelStressMPa','cotTheta','geometrySource','steelSource','applicabilitySource'],'model');
 const A=num(m.effectiveCellAreaMm2,1,1e10,'effective cell area'),zx=num(m.leverArmXmm,1,1e5,'x shear lever arm'),zy=num(m.leverArmYmm,1,1e5,'y shear lever arm'),d=int(m.diameterUm,1000,100000,'diameter'),fy=num(m.steelYieldMPa,1,2000,'yield'),fs=num(m.effectiveSteelStressMPa,1e-6,fy,'effective stress'),cot=num(m.cotTheta,.1,10,'cot theta');
 for(const k of ['geometrySource','steelSource','applicabilitySource'])src(m[k],k);
 return {m,A,zx,zy,d,fy,fs,cot};
}
export function screenRcClosedHoopShearTorsion(input){
 const p=obj(input,['format','schemaVersion','hostId','sourceActionSHA256','model','stations','cases','candidates'],'input');
 if(p.format!=='tensorarchitect-rc-closed-hoop-shear-torsion'||p.schemaVersion!==1)fail('format');
 const hostId=src(p.hostId,'host ID');if(typeof p.sourceActionSHA256!=='string'||! /^[a-f0-9]{64}$/.test(p.sourceActionSHA256))fail('source action SHA-256');
 const {m,A,zx,zy,d,fs,cot}=validateRcClosedHoopSteelModel(p.model);
 const s=obj(p.stations,['lengthUm','endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm','source'],'stations');
 for(const k of ['lengthUm','endCoverUm','minimumClearGapUm','firstCenterUm','lastCenterUm'])int(s[k],k==='lengthUm'?1:0,100000000,k);src(s.source,'station source');
 const cases=rows(p.cases,'cases',64).map(c=>{obj(c,['id','VxN','VyN','torqueNmm','source'],'case');src(c.id,'case id');src(c.source,'case source');const vx=num(c.VxN,-1e12,1e12,'Vx'),vy=num(c.VyN,-1e12,1e12,'Vy'),t=num(c.torqueNmm,-1e15,1e15,'T');
  // Direct shear resultant divided equally between the two parallel legs.
  // Positive closed-cell circulation: bottom +x, right +y, top -x, left -y.
  const q=t/(2*A),x=vx/(2*zx*cot),y=vy/(2*zy*cot),tau=q/cot;
  const signedLegDemandNPerMm={bottomX:x+tau,topX:x-tau,rightY:y+tau,leftY:y-tau};
  const governing=Math.max(...Object.values(signedLegDemandNPerMm).map(Math.abs));
  return {...c,torsionShearFlowNPerMm:q,signedLegDemandNPerMm,governingDemandNPerMm:governing};});
 unique(cases.map(c=>c.id),'duplicate case ID');
 const barAreaMm2=Math.PI*(d/2000)**2,legForceN=barAreaMm2*fs,maxDemand=Math.max(...cases.map(c=>c.governingDemandNPerMm));
 const pitchLimitMm=maxDemand===0?null:legForceN/maxDemand;
 const candidates=rows(p.candidates,'candidates',16).map(c=>{obj(c,['id','maximumPitchUm','source'],'candidate');src(c.id,'candidate ID');int(c.maximumPitchUm,1,100000000,'pitch');src(c.source,'pitch source');return {...c};});
 unique(candidates.map(c=>c.id),'duplicate candidate ID');
 const guard=1e-12;
 const trials=candidates.map(c=>{const layout=layoutRcLinkStations({hostId,basis:m.geometrySource,spacingSource:s.source,lengthUm:s.lengthUm,diameterUm:d,endCoverUm:s.endCoverUm,minimumClearGapUm:s.minimumClearGapUm,firstCenterUm:s.firstCenterUm,lastCenterUm:s.lastCenterUm,zones:[{id:'full-span',startUm:s.firstCenterUm,endUm:s.lastCenterUm,maxPitchUm:c.maximumPitchUm,source:c.source}]});
  if(!layout.pass)return {...c,status:'spacing-not-demonstrated',layout,effectivePitchUm:null,caseChecks:[],maxUtilization:null};
  const effectivePitchUm=Math.max(layout.zones[0].maxPitchUm,2*s.firstCenterUm,2*(s.lengthUm-s.lastCenterUm));
  const caseChecks=cases.map(k=>({caseId:k.id,legUtilizations:Object.fromEntries(Object.entries(k.signedLegDemandNPerMm).map(([id,v])=>[id,Math.abs(v)*(effectivePitchUm/1000)/legForceN]))}));
  const maxUtilization=Math.max(...caseChecks.flatMap(k=>Object.values(k.legUtilizations)));
  return {...c,status:maxUtilization<=1-guard?'within-ideal-steel-model':'steel-demand-not-demonstrated',layout,effectivePitchUm,caseChecks,maxUtilization};});
 // Fixed diameter and identical ring geometry: fewest rings minimizes nominal transverse mass.
 const admissible=trials.filter(t=>t.status==='within-ideal-steel-model').sort((a,b)=>a.layout.count-b.layout.count||b.effectivePitchUm-a.effectivePitchUm||a.id.localeCompare(b.id));
 return {format:'tensorarchitect-rc-closed-hoop-shear-torsion-result',schemaVersion:1,hostId,sourceActionSHA256:p.sourceActionSHA256,model:{...m},stations:{...s},cases,barAreaMm2,legForceN,pitchLimitMm,utilizationGuard:guard,trials,status:admissible.length?'ideal-steel-candidate-selected':'no-demonstrated-candidate',selectedCandidateId:admissible[0]?.id??null,geometricClosureVerified:false,forceTransferVerified:false,concreteStrutVerified:false,longitudinalTorsionVerified:false,anchorageVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false,limitations:['Conditional idealized equal-leg shear distribution and single-cell uniform torsional flow, with a common supplied truss angle and effective stress. Effective area and lever arms are explicit caller inputs, not derived or verified from hoop/host geometry.','Source action digest retained but not replayed; each case must supply simultaneous constant span actions in consistent section axes. Not a full-span action recovery or load combination engine.','End distance counted twice as an effective pitch for this supplied screening model. No concrete compression, longitudinal torsion, axial/bending interaction, joints, anchorage, clearance, seismic or code design. No geometric or force-transfer closure is demonstrated.']};
}
