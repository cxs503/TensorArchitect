/** WP-012: prescribed-flow pressure loss of independent closed heating pairs. */
import {buildRoomTerminalPipeRoute} from './room-terminal-pipe-route.js';
import {mepPressureDrop} from '../bim-mep.js';
import {checkJSON,plain,id,text,finite,rows,hashJSON,csv} from '../production-data.js';
const roles=['heating-supply','heating-return'];
const near=(a,b)=>Math.abs(a-b)<=1e-10*Math.max(1,Math.abs(a),Math.abs(b));
const source=(x)=>text(x,'hydraulic source');
const n=(x,min,max)=>finite(x,'hydraulic quantity',min,max);
export async function buildRoomTerminalWaterDuty(raw){
 checkJSON(raw);plain(raw,['routeInput','pairs'],'water duty input');
 const x=structuredClone(raw),route=await buildRoomTerminalPipeRoute(x.routeInput),by=new Map();
 const spaces=[...new Set(route.rows.filter(r=>roles.includes(r.role)).map(r=>r.spaceId))];
 for(const p of rows(x.pairs,'heating pairs',300)){
  plain(p,['spaceId','routePairSHA256','confirmed','source','fluid','segments','equipmentLossPa','availableDifferentialPa','massFlowKgS'],'heating pair');
  if(!spaces.includes(id(p.spaceId))||by.has(p.spaceId))throw new RangeError('unknown or duplicate heating pair');by.set(p.spaceId,p);
 }
 const output=[];
 for(const spaceId of spaces){
  const pair=roles.map(role=>route.rows.find(r=>r.spaceId===spaceId&&r.role===role)),p=by.get(spaceId),witness=await hashJSON(pair);
  const base={spaceId,routePairSHA256:witness,status:'blocked',issues:[],requiredMassFlowKgS:pair[0]?.requiredWaterKgS??null,pipeLossPa:null,totalLossPa:null,availableDifferentialPa:null,hydraulicPowerW:null,segments:[]};
  const block=issue=>output.push({...base,issues:[issue]});
  if(pair.some(r=>r?.status!=='candidate-centerline-port-fit')){block('incomplete-current-pipe-pair');continue;}
  if(pair[0].terminalId!==pair[1].terminalId||pair[0].remoteId!==pair[1].remoteId){block('inconsistent-pair-endpoints');continue;}
  if(!p||p.confirmed!==true){block('unconfirmed-hydraulic-basis');continue;}
  if(p.routePairSHA256!==witness){block('stale-hydraulic-basis');continue;}
  try{
   source(p.source);plain(p.fluid,['densityKgM3','dynamicViscosityPaS','source'],'fluid');source(p.fluid.source);
   const rho=n(p.fluid.densityKgM3,500,1500),mu=n(p.fluid.dynamicViscosityPaS,1e-5,.1),m=n(base.requiredMassFlowKgS,0,100);
   if(!near(pair[1].requiredWaterKgS,m)||!near(n(p.massFlowKgS,0,100),m))throw new RangeError('inconsistent-specified-flow');
   const q=m/rho,segments=pair.flatMap(r=>r.segments.map(s=>({...s,role:r.role}))),inputs=new Map();
   for(const v of rows(p.segments,'segment hydraulic basis',200)){
    plain(v,['objectId','contextSHA256','roughnessM','minorLossCoefficient','source'],'segment hydraulic basis');
    if(inputs.has(id(v.objectId)))throw new RangeError('duplicate segment basis');inputs.set(v.objectId,v);
   }
   if(inputs.size!==segments.length)throw new RangeError('incomplete segment basis');
   const calculated=segments.map(s=>{
    const v=inputs.get(s.objectId);if(!v||v.contextSHA256!==s.contextSHA256)throw new RangeError('stale segment basis');source(v.source);
    const d=n(s.innerDiameterM,.0001,2),length=n(s.lengthM,1e-6,1e5),roughness=n(v.roughnessM,0,.1*d),minorLoss=n(v.minorLossCoefficient,0,1e6);
    const f=mepPressureDrop({id:s.objectId,shape:'circle',model:'darcy',diameter:d,length,roughness,minorLoss},q,{density:rho,dynamicViscosity:mu});
    return {objectId:s.objectId,role:s.role,contextSHA256:s.contextSHA256,lengthM:length,innerDiameterM:d,roughnessM:roughness,minorLossCoefficient:minorLoss,source:v.source,flowM3S:q,velocityMS:f.velocity,reynolds:f.reynolds,regime:f.regime,lossPa:n(f.loss,0,1e10)};
   });
   const equipment=n(p.equipmentLossPa,0,1e9),available=n(p.availableDifferentialPa,0,1e9);
   if(m===0&&equipment!==0)throw new RangeError('nonzero equipment loss at zero flow');
   const pipeLossPa=calculated.reduce((sum,s)=>sum+s.lossPa,0),totalLossPa=n(pipeLossPa+equipment,0,1e10);
   const issues=[];if(calculated.some(s=>s.regime==='transition-review'))issues.push('transition-flow-review');
   if(available<totalLossPa)issues.push('insufficient-differential-pressure');else if(near(available,totalLossPa)&&m>0)issues.push('differential-pressure-boundary-review');
   output.push({...base,source:p.source,flowM3S:q,fluid:p.fluid,pipeLossPa,equipmentLossPa:equipment,totalLossPa,availableDifferentialPa:available,hydraulicPowerW:totalLossPa*q,segments:calculated,issues,status:issues.includes('insufficient-differential-pressure')?'insufficient-pressure':issues.length?'requires-review':'candidate-prescribed-flow'});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;block(e.message);}
 }
 const association={...route.association,waterDutyInputSHA256:await hashJSON(x)};
 const coverage={expectedPairs:spaces.length,calculatedPairs:output.filter(r=>r.totalLossPa!==null).length,candidatePairs:output.filter(r=>r.status==='candidate-prescribed-flow').length,unselectedSpaceIds:route.coverage.unselectedSpaceIds};
 const report={schema:'tensorarchitect.room-terminal-water-duty/1',association,rows:output,coverage,engineeringApproved:false,readyForConstruction:false,limitations:['Prescribed demand only, independent closed heating pairs at constant density; available differential and equipment loss must be sourced at this flow. Static elevation is not added to closed-loop friction. No absolute pressure, NPSH, shared plant, balancing, valve or pump operating point, installed or code verification.']};
 const cols=['spaceId','status','requiredMassFlowKgS','flowM3S','pipeLossPa','equipmentLossPa','totalLossPa','availableDifferentialPa','hydraulicPowerW'];
 return {...report,calculationJSON:JSON.stringify(report,null,2)+'\n',waterCSV:csv([['projectSHA256','waterDutyInputSHA256',...cols],...output.map(r=>[association.projectSHA256,association.waterDutyInputSHA256,...cols.map(k=>r[k]??null)])])};
}
export async function verifyRoomTerminalWaterDuty(raw,receipt){const current=await buildRoomTerminalWaterDuty(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered water duty');return current;}
