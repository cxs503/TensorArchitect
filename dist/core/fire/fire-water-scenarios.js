/** Explicit simultaneous fire-water scenarios; reuse the existing hydraulic engine.
 * SI inputs; one constant-head supply, no refill credit or normative defaults.
 */
import {runMepAdvancedTool} from '../mep-advanced-tools.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
const num=(v,min,max,p)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw new RangeError(p+' outside supported range');return v;};
const text=(v,p)=>{if(typeof v!=='string'||!v.trim()||v.length>2000)throw new TypeError(p+' source or text required');return v.trim();};
const id=(v,p)=>{const s=text(v,p);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(s)||['constructor','prototype','__proto__'].includes(s))throw new TypeError(p+' invalid id');return s;};
const object=(v,keys,p)=>{if(!v||typeof v!=='object'||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(p+' must be a plain object');for(const k of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||!keys.includes(k)||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError(p+' unsupported property '+String(k));}return v;};
const rows=(v,min,max,p)=>{if(!Array.isArray(v)||v.length<min||v.length>max)throw new RangeError(p+' invalid count');for(let i=0;i<v.length;i++)if(!Object.hasOwn(v,i))throw new TypeError(p+' sparse list');return v;};
function unique(v,p){const m=new Map();for(const x of v){if(m.has(x.id))throw new TypeError(p+' duplicate '+x.id);m.set(x.id,x);}return m;}
const sum=v=>v.reduce((a,b)=>a+b,0);
const check=(actual,limit,operator,source)=>({actual,limit,operator,source,status:(operator==='gte'?actual>=limit:actual<=limit)?'pass':'fail'});

/** Fixed-head steady-running pump electrical boundary only. The explicitly
 * supplied wire-to-water efficiency is independent of the hydraulic tool's
 * efficiency convention; no assumed motor, starter or standby behaviour. */
function pumpElectricalInput(raw,links){
  object(raw,['basis','bindings','availableContinuousW','availableEnergyWh','source'],'pumpElectrical');
  if(raw.basis!=='fixed-head-steady-running-pumps-only')throw new TypeError('unsupported pump electrical basis');
  const pumps=new Set(links.filter(l=>l.kind==='pump').map(l=>l.id));
  if(!pumps.size)throw new TypeError('pump electrical calculation requires a declared pump');
  const bindings=new Map();
  for(const b of rows(raw.bindings,0,300,'pump electrical bindings')){
    object(b,['linkId','wireToWaterEfficiency','auxiliaryRunningW','source'],'pump electrical binding');
    const linkId=id(b.linkId,'pump link ID');
    if(linkId!==b.linkId||!pumps.has(linkId)||bindings.has(linkId))throw new TypeError('unknown or duplicate pump electrical link');
    bindings.set(linkId,{linkId,wireToWaterEfficiency:num(b.wireToWaterEfficiency,.001,1,'wire-to-water efficiency'),auxiliaryRunningW:num(b.auxiliaryRunningW,0,1e12,'auxiliary running W'),source:text(b.source,'pump efficiency and auxiliary source')});
  }
  return {bindings,pumps,availableContinuousW:num(raw.availableContinuousW,0,1e15,'dedicated running power'),availableEnergyWh:num(raw.availableEnergyWh,0,1e18,'dedicated running energy'),source:text(raw.source,'dedicated running supply source')};
}
function runningPumpElectrical(h,durationS,input){
  const byId=new Map(h.links.map(l=>[l.id,l]));
  const pumpRows=[...input.pumps].map(linkId=>{
    const p=byId.get(linkId),b=input.bindings.get(linkId);
    const common={linkId,flowM3S:p?.flowM3S??null,headGainM:p?.headGainM??null,source:b?.source??null};
    if(!b)return {...common,status:'blocked',issue:'missing electrical binding',hydraulicW:null,wireInputW:null,lossW:null,auxiliaryW:null,runningW:null,runningWh:null,balanceResidualW:null};
    if(!h.converged||!h.hydraulicallyAdmissible||!p?.pumpCurveAdmissible||!Number.isFinite(p.hydraulicPowerW)||p.hydraulicPowerW<=0||p.flowM3S<=0||p.headGainM<=0)
      return {...common,status:'blocked',issue:'no supported positive steady pump point',hydraulicW:null,wireInputW:null,lossW:null,auxiliaryW:null,runningW:null,runningWh:null,balanceResidualW:null};
    const hydraulicW=p.hydraulicPowerW,wireInputW=hydraulicW/b.wireToWaterEfficiency,lossW=wireInputW-hydraulicW,auxiliaryW=b.auxiliaryRunningW,runningW=wireInputW+auxiliaryW;
    return {...common,status:'calculated-given-inputs',issue:null,wireToWaterEfficiency:b.wireToWaterEfficiency,hydraulicW,wireInputW,lossW,auxiliaryW,runningW,runningWh:runningW*durationS/3600,balanceResidualW:runningW-hydraulicW-lossW-auxiliaryW};
  });
  const valid=pumpRows.filter(p=>p.status==='calculated-given-inputs'),complete=valid.length===pumpRows.length;
  const knownRunningPowerW=sum(valid.map(p=>p.runningW)),knownRunningEnergyWh=sum(valid.map(p=>p.runningWh));
  const runningPowerW=complete?knownRunningPowerW:null,runningEnergyWh=complete?knownRunningEnergyWh:null;
  const gate=(v,limit)=>v>limit?'fail':Math.abs(v-limit)<=64*Number.EPSILON*Math.max(1,Math.abs(v),Math.abs(limit))?'requires-review':'pass-given-inputs';
  const continuousPower=complete?gate(runningPowerW,input.availableContinuousW):null,eventEnergy=complete?gate(runningEnergyWh,input.availableEnergyWh):null;
  const status=!complete?'blocked':[continuousPower,eventEnergy].includes('fail')?'fail':[continuousPower,eventEnergy].includes('requires-review')?'requires-review':'pass-given-inputs';
  return {basis:'fixed-head-steady-running-pumps-only',durationS,pumpRows,complete,knownRunningPowerW,knownRunningEnergyWh,runningPowerW,runningEnergyWh,availableContinuousW:input.availableContinuousW,availableEnergyWh:input.availableEnergyWh,source:input.source,continuousPower,eventEnergy,status,installedSourceVerified:false,startTransferChecked:false,wholeBuildingElectricalVerified:false};
}

/** Conditional steady distribution: explicit unique zero-W slots only. */
function distributionDeclarations(raw,scenarios){
 const byId=new Map(),ids=new Set(scenarios.map(s=>s.id));
 for(const d of rows(raw,0,12,'pump distribution scenes')){
  object(d,['scenarioId','electrical','bindings','source'],'pump distribution scene');
  const key=id(d.scenarioId,'distribution scenario');
  if(key!==d.scenarioId||!ids.has(key)||byId.has(key))throw new TypeError('unknown or duplicate distribution scene');
  byId.set(key,d);
 }
 return byId;
}
function runningPumpDistribution(duty,declared){
 const blocked=issue=>({status:'blocked',issue,sourceId:null,pumpLoads:[],backgroundDemandW:null,sourceDemandW:null,sourceBalanceResidualW:null,distribution:null,installedConnectionsVerified:false,startTransferChecked:false});
 if(!declared)return blocked('missing distribution scene');
 if(!duty.complete)return blocked('incomplete steady pump duty');
 try{
  const source=text(declared.source,'distribution mapping source');
  const base=runMepSystemDesignTool('electrical.distribution-tree',declared.electrical);
  const input=JSON.parse(JSON.stringify(base.input));
  const pumps=new Map(duty.pumpRows.map(p=>[p.linkId,p])),mapped=new Set(),used=new Set(),pumpLoads=[];
  const slots=input.circuits.flatMap(c=>c.loads.map(l=>({c,l})));
  for(const b of rows(declared.bindings,0,300,'pump distribution bindings')){
   object(b,['linkId','circuitId','loadId','source'],'pump distribution binding');
   for(const k of ['linkId','circuitId','loadId'])if(id(b[k],k)!==b[k])throw new TypeError('noncanonical binding ID');
   const p=pumps.get(b.linkId),matches=slots.filter(x=>x.l.id===b.loadId);
   if(!p||mapped.has(b.linkId)||used.has(b.loadId)||matches.length!==1||matches[0].c.id!==b.circuitId)throw new TypeError('unknown, duplicate or mismatched pump load binding');
   const l=matches[0].l;
   if(l.installedRealPowerW!==0||l.coincidentFactor!==1)throw new TypeError('dedicated zero load slot and unity coincidence required');
   text(l.source,'explicit pump load parameters source');
   pumpLoads.push({linkId:b.linkId,circuitId:b.circuitId,loadId:b.loadId,runningW:p.runningW,source:text(b.source,'pump mapping source')});
   mapped.add(b.linkId);used.add(b.loadId);l.installedRealPowerW=p.runningW;
  }
  if(mapped.size!==pumps.size)throw new TypeError('missing pump circuit/load binding');
  const distribution=runMepSystemDesignTool('electrical.distribution-tree',input);
  const backgroundDemandW=base.results.source.realPowerW,sourceDemandW=distribution.results.source.realPowerW,sourceBalanceResidualW=sourceDemandW-backgroundDemandW-duty.runningPowerW;
  if(Math.abs(sourceBalanceResidualW)>1e-9*Math.max(1,sourceDemandW))throw new RangeError('source real-power balance mismatch');
  const status=distribution.status==='requires-correction'?'fail':distribution.status==='calculated'?'pass-given-inputs':'requires-review';
  return {status,issue:null,source,sourceId:input.source.id,pumpLoads,backgroundDemandW,sourceDemandW,sourceBalanceResidualW,distribution,installedConnectionsVerified:false,startTransferChecked:false};
 }catch(e){return blocked(String(e.message));}
}
export function runFireWaterScenarios(raw){
  object(raw,['network','supply','outlets','scenarios','pumpElectrical','pumpDistribution'],'input');
  const network=object(raw.network,['basis','fluid','solver','nodes','links'],'network');
  const nodes=rows(network.nodes,2,120,'network.nodes');
  const nodeById=unique(nodes,'network.nodes'),reservoirs=nodes.filter(n=>n.kind==='reservoir');
  const electric=Object.hasOwn(raw,'pumpElectrical')?pumpElectricalInput(raw.pumpElectrical,rows(network.links,1,300,'network.links')):null;
  if(reservoirs.length!==1)throw new TypeError('exactly one fixed-head supply boundary is supported');
  for(const n of nodes)if(n.kind==='junction'&&n.emitter!==null)throw new TypeError('base network emitters must be explicitly null; activate only through scenario');
  const s=object(raw.supply,['nodeId','availableUsableVolumeM3','maximumSupplyFlowM3S','source'],'supply');
  const supply={nodeId:id(s.nodeId,'supply.nodeId'),availableUsableVolumeM3:num(s.availableUsableVolumeM3,0,1e9,'usable volume'),maximumSupplyFlowM3S:num(s.maximumSupplyFlowM3S,1e-9,100,'supply flow limit'),source:text(s.source,'supply')};
  if(supply.nodeId!==reservoirs[0].id)throw new TypeError('supply must identify sole reservoir');
  const outlets=rows(raw.outlets,1,119,'outlets').map(v=>{
    object(v,['id','nodeId','emitter','minimumFlowM3S','minimumPressurePa','limitSource'],'outlet');
    const e=object(v.emitter,['coefficientM3SPerHeadPower','exponent','thresholdHeadM','source'],'emitter');
    const o={id:id(v.id,'outlet.id'),nodeId:id(v.nodeId,'outlet.nodeId'),emitter:{coefficientM3SPerHeadPower:num(e.coefficientM3SPerHeadPower,1e-12,100,'emitter coefficient'),exponent:num(e.exponent,.1,2,'emitter exponent'),thresholdHeadM:num(e.thresholdHeadM,0,1e5,'emitter threshold'),source:text(e.source,'emitter')},minimumFlowM3S:num(v.minimumFlowM3S,1e-9,100,'outlet minimum flow'),minimumPressurePa:num(v.minimumPressurePa,0,1e9,'outlet minimum pressure'),limitSource:text(v.limitSource,'outlet limit')};
    if(nodeById.get(o.nodeId)?.kind!=='junction')throw new TypeError('outlet must identify a known junction');
    return o;
  });
  const outletById=unique(outlets,'outlets');
  if(new Set(outlets.map(o=>o.nodeId)).size!==outlets.length)throw new TypeError('only one independently selected outlet per node');
  const scenarios=rows(raw.scenarios,1,12,'scenarios').map(v=>{
    object(v,['id','activeOutletIds','durationS','source'],'scenario');
    const activeOutletIds=rows(v.activeOutletIds,1,119,'activeOutletIds').map(x=>id(x,'active outlet'));
    if(new Set(activeOutletIds).size!==activeOutletIds.length||activeOutletIds.some(x=>!outletById.has(x)))throw new TypeError('unknown or duplicate active outlet');
    return {id:id(v.id,'scenario.id'),activeOutletIds,durationS:num(v.durationS,1,604800,'duration'),source:text(v.source,'scenario selection and duration')};
  });
  unique(scenarios,'scenarios');
  if(Object.hasOwn(raw,'pumpDistribution')&&!electric)throw new TypeError('pump distribution requires steady pump electrical input');
  const distributions=Object.hasOwn(raw,'pumpDistribution')?distributionDeclarations(raw.pumpDistribution,scenarios):null;
  const covered=new Set(scenarios.flatMap(s=>s.activeOutletIds));
  const untestedOutletIds=outlets.filter(o=>!covered.has(o.id)).map(o=>o.id);
  const results=scenarios.map(scenario=>{
    const active=scenario.activeOutletIds.map(x=>outletById.get(x));
    const activeByNode=new Map(active.map(o=>[o.nodeId,o]));
    const hydraulic=runMepAdvancedTool('plumbing.hydraulic-network',{...network,nodes:nodes.map(n=>n.kind==='junction'?{...n,emitter:activeByNode.get(n.id)?.emitter??null}:n)});
    const h=hydraulic.results,byId=new Map(h.nodes.map(n=>[n.id,n]));
    const minimumDemandM3S=h.totalPrescribedDemandM3S+sum(active.map(o=>o.minimumFlowM3S));
    const minimumVolumeM3=minimumDemandM3S*scenario.durationS;
    const outletChecks=active.map(o=>{
      const n=byId.get(o.nodeId);
      return {outletId:o.id,nodeId:o.nodeId,flowM3S:n.emitterFlowM3S,pressurePa:n.pressurePa,flowCheck:h.converged?check(n.emitterFlowM3S,o.minimumFlowM3S,'gte',o.limitSource):null,pressureCheck:h.converged?check(n.pressurePa,o.minimumPressurePa,'gte',o.limitSource):null};
    });
    // Do not credit reduced discharge from an under-delivering system.
    // Nonconverged iterations are retained but cannot produce a required volume.
    const actualSupplyM3S=h.converged?h.totalBoundarySupplyM3S:null;
    const actualWithdrawalM3=h.converged?actualSupplyM3S*scenario.durationS:null;
    // Conservative capacity screen: retain existing discharge and reserve each
    // deficient outlet's shortfall separately; another outlet's surplus is not a credit.
    // This is not the hydraulic flow of a rebalanced network.
    const outletShortfallReserveM3S=h.converged?sum(active.map(o=>Math.max(0,o.minimumFlowM3S-byId.get(o.nodeId).emitterFlowM3S))):null;
    const requiredSupplyM3S=h.converged?Math.max(actualSupplyM3S,h.totalPrescribedDemandM3S+h.totalEmitterFlowM3S+outletShortfallReserveM3S,minimumDemandM3S):null;
    const requiredVolumeM3=requiredSupplyM3S===null?null:requiredSupplyM3S*scenario.durationS;
    const supplyCheck=requiredSupplyM3S===null?null:check(requiredSupplyM3S,supply.maximumSupplyFlowM3S,'lte',supply.source);
    const storageCheck=requiredVolumeM3===null?null:check(requiredVolumeM3,supply.availableUsableVolumeM3,'lte',supply.source);
    const minimumSupplyCheck=check(minimumDemandM3S,supply.maximumSupplyFlowM3S,'lte',supply.source);
    const minimumStorageCheck=check(minimumVolumeM3,supply.availableUsableVolumeM3,'lte',supply.source);
    const numericFailure=!h.converged||!h.hydraulicallyAdmissible||actualSupplyM3S<0||[minimumSupplyCheck,minimumStorageCheck,supplyCheck,storageCheck,...outletChecks.flatMap(o=>[o.flowCheck,o.pressureCheck])].some(c=>c?.status==='fail');
    const hydraulicStatus=numericFailure?'fail':hydraulic.status==='calculated'?'pass-given-inputs':'requires-review';
    const duty=electric?runningPumpElectrical(h,scenario.durationS,electric):null;
    const distribution=distributions?runningPumpDistribution(duty,distributions.get(scenario.id)):null;
    const components=[hydraulicStatus,...(duty?[duty.status]:[]),...(distribution?[distribution.status]:[])];
    const status=components.includes('fail')?'fail':components.every(v=>v==='pass-given-inputs')?'pass-given-inputs':'requires-review';
    return {scenario,status,minimumDemandM3S,minimumVolumeM3,actualSupplyM3S,actualWithdrawalM3,outletShortfallReserveM3S,requiredSupplyM3S,requiredVolumeM3,outletChecks,minimumSupplyCheck,minimumStorageCheck,supplyCheck,storageCheck,hydraulic,...(duty?{hydraulicStatus,pumpElectrical:duty}:{}),...(distribution?{pumpDistribution:distribution}:{})};
  });
  function governing(key){if(results.some(r=>r[key]===null))return null;return results.reduce((a,b)=>b[key]>a[key]?b:a).scenario.id;}
  const governingFlowScenarioId=governing('requiredSupplyM3S'),governingVolumeScenarioId=governing('requiredVolumeM3');
  return {model:'explicit-simultaneous-fire-water-fixed-head-budget',supply,outlets,results,untestedOutletIds,governingFlowScenarioId,governingVolumeScenarioId,maximumRequiredSupplyM3S:governingFlowScenarioId===null?null:Math.max(...results.map(r=>r.requiredSupplyM3S)),maximumRequiredVolumeM3:governingVolumeScenarioId===null?null:Math.max(...results.map(r=>r.requiredVolumeM3)),status:results.some(r=>r.status==='fail')?'fail':untestedOutletIds.length||results.some(r=>r.status!=='pass-given-inputs')?'requires-review':'pass-given-inputs',...(electric?{pumpElectricalCoverage:{declaredScenarios:results.length,completeScenarios:results.filter(r=>r.pumpElectrical.complete).length,passedScenarios:results.filter(r=>r.pumpElectrical.status==='pass-given-inputs').length,allHydraulicAndElectricalChecksPassed:results.every(r=>r.status==='pass-given-inputs')&&!untestedOutletIds.length,wholeBuildingElectricalVerified:false}}:{}),...(distributions?{pumpDistributionCoverage:{declaredScenarios:results.length,calculatedScenarios:results.filter(r=>r.pumpDistribution.distribution!==null).length,passedScenarios:results.filter(r=>r.pumpDistribution.status==='pass-given-inputs').length,allDeclaredChecksPassed:results.every(r=>r.status==='pass-given-inputs')&&!untestedOutletIds.length,installedConnectionsVerified:false}}:{}),sourceEvidenceVerified:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false,limitations:['Independent supplied scenarios only; not a simultaneous sum of alternative fire events or inferred design area.','One fixed-head boundary assumed throughout each duration, no refill credit, no dynamic tank level, valves, transient or cavitation.','Explicit per-outlet flow and pressure limits only; not automatic normative design demand or approval.','Required supply and volume are conservative capacity screens retaining current discharge plus individual outlet shortfalls; not a hydraulic solution after rebalancing or a normative sizing result.',...(electric?['Electrical duty uses only positive admissible steady hydraulic pump points and explicit wire-to-water efficiency/auxiliary data. Dedicated running limits exclude other building loads; no power-limited re-solve, start/transfer, standby or protective-device verification.']:[]),...(distributions?['Optional distribution tree checks supplied running load, approximate voltage drop and given protection parameters only; no fault calculation, actual connections, start/transfer, installed-source identity or power-limited hydraulic re-solve.']:[])]};
}
