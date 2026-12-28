/** WP-012: coincident verified coil duty to a closed, fixed-open parallel water network. */
import {checkJSON,plain,id,text,finite,rows,hashJSON,csv} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {verifyZonedSharedCooling} from './zoned-shared-cooling.js';
import {solveParallelPumpDuty} from '../plumbing/parallel-pump-duty.js';
const exact=(v,ks,l)=>{plain(v,ks,l);if(ks.some(k=>!Object.hasOwn(v,k)))throw new TypeError(l+' missing fields');};
const safe=v=>typeof v==='string'&&(/^[\s]*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
/** Each branch coefficient includes both supply and return and the coil, in m/(m3/s)^2.
 * Shared common loss is in series. All declared branches remain open. */
export function solveSharedCoilWaterNetwork(coils,fluid,network){
 for(const v of [coils,fluid,network])checkJSON(v);
 if(network?.basis==='closed-balanced-parallel-quadratic-common-speed')return solveBalancedCoilWaterNetwork(coils,fluid,network);
 exact(fluid,['densityKgM3','cpJKgK','temperatureRiseK','gravityMS2','source'],'fluid');
 const rho=finite(fluid.densityKgM3,'density',500,1500),cp=finite(fluid.cpJKgK,'cp',3000,5000),dt=finite(fluid.temperatureRiseK,'temperature rise',.1,40),g=finite(fluid.gravityMS2,'gravity',1,20);text(fluid.source,'fluid source');
 const ids=new Set(),design=rows(coils,'coils',100).map(c=>{exact(c,['coilObjectId','coolingKW'],'coil duty');const k=id(c.coilObjectId);if(ids.has(k))throw new RangeError('duplicate coil');ids.add(k);const q=c.coolingKW===null?null:1000*finite(c.coolingKW,'cooling kW',0,1e8)/(rho*cp*dt);return {...c,requiredFlowM3S:q,designResidualW:q===null?null:rho*cp*dt*q-1000*c.coolingKW,actualFlowM3S:null,branchHeadM:null,headResidualM:null,flowSatisfied:null};});
 if(!design.length)throw new RangeError('nonempty coil inventory required');
 const known=design.filter(c=>c.requiredFlowM3S!==null),sum=known.length?known.reduce((n,c)=>n+c.requiredFlowM3S,0):null,complete=known.length===design.length;
 const base={coils:design,knownRequiredFlowM3S:sum,completeRequiredFlowM3S:complete?sum:null,pumpResult:null,commonHeadM:null,branchHeaderHeadM:null,massResidualM3S:null,hydraulicPowerW:null,status:'blocked-coil-duty'};
 if(network===null)return {...base,status:'blocked-network'};
 exact(network,['basis','commonCoefficient','branches','pumps','source'],'network');if(network.basis!=='closed-fixed-open-parallel-quadratic')throw new RangeError('unsupported water topology');
 const common=finite(network.commonCoefficient,'common coefficient',0,1e12),source=text(network.source,'network source'),branches=new Map();
 for(const b of rows(network.branches,'branches',100)){exact(b,['coilObjectId','coefficient','source'],'branch');const k=id(b.coilObjectId);if(!ids.has(k)||branches.has(k))throw new RangeError('foreign or duplicate coil branch');text(b.source,'branch source');branches.set(k,finite(b.coefficient,'branch coefficient',1e-6,1e12));}
 if(branches.size!==ids.size)return {...base,status:'blocked-branch-inventory'};
 if(!complete)return base;
 if(sum===0)return {...base,status:'no-design-demand'};
 const conductance=[...branches.values()].reduce((n,k)=>n+1/Math.sqrt(k),0),parallel=1/(conductance*conductance),K=common+parallel;
 const pumpResult=solveParallelPumpDuty({basis:'fixed-speed-parallel-quadratic-ideal-check-valves',pumps:network.pumps,system:{staticHeadM:0,coefficient:K,source},minimumFlowM3S:sum,minimumHeaderHeadM:0,dutySource:fluid.source});
 const op=pumpResult.operatingPoint;if(!op?.checks.balanced)return {...base,pumpResult,status:'unresolved-pump-duty'};
 const Q=op.totalFlowM3S,hCommon=common*Q*Q,hBranch=parallel*Q*Q;
 const out=design.map(c=>{const k=branches.get(c.coilObjectId),q=Q/Math.sqrt(k)/conductance,h=k*q*q;return {...c,actualFlowM3S:q,branchHeadM:h,headResidualM:h-hBranch,flowSatisfied:q>=c.requiredFlowM3S};});
 const mass=out.reduce((n,c)=>n+c.actualFlowM3S,0)-Q,hydraulicPowerW=rho*g*op.pumps.reduce((n,p)=>n+(p.pumpHeadM??0)*p.flowM3S,0);
 const balanced=Math.abs(mass)<=1e-10*Math.max(Q,1e-12)&&Math.abs(hCommon+hBranch-op.headerHeadM)<=1e-10*Math.max(1,op.headerHeadM)&&out.every(c=>Math.abs(c.headResidualM)<=1e-10*Math.max(1,hBranch));
 return {...base,coils:out,pumpResult,commonHeadM:hCommon,branchHeaderHeadM:hBranch,massResidualM3S:mass,hydraulicPowerW,status:!balanced?'numerical-failure':pumpResult.status==='pass-given-inputs'&&out.every(c=>c.flowSatisfied)?'candidate-water-duty':'requires-correction'};
}
export async function buildZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,basis){
 for(const x of [raw,receipt,coolingBasis,coolingReceipt,basis])checkJSON(x);
 [raw,receipt,coolingBasis,coolingReceipt,basis]=[raw,receipt,coolingBasis,coolingReceipt,basis].map(x=>structuredClone(x));
 exact(basis,['projectSHA256','sourceRevision','coolingReceiptSHA256','conditions'],'hydronic basis');
 const cooling=await verifyZonedSharedCooling(raw,receipt,coolingBasis,coolingReceipt),project=normalizeBuildingProject(raw.pressureInput.batchInput.project),coolingReceiptSHA256=await hashJSON(cooling);
 if(basis.projectSHA256!==cooling.association.projectSHA256||basis.sourceRevision!==project.revision||basis.coolingReceiptSHA256!==coolingReceiptSHA256)throw new RangeError('stale hydronic binding');
 const elements=new Map(project.bim.elements.map(e=>[e.id,e])),by=new Map();
 for(const c of rows(basis.conditions,'conditions',50)){exact(c,['conditionId','plants'],'condition');const k=id(c.conditionId),current=cooling.conditions.find(v=>v.conditionId===k);if(!current||by.has(k))throw new RangeError('unknown or duplicate condition');const plants=new Map();for(const p of rows(c.plants,'plants',50)){exact(p,['systemId','fluid','network'],'plant');const s=id(p.systemId);if(plants.has(s)||!current.plants.some(v=>v.systemId===s))throw new RangeError('unknown or duplicate plant');plants.set(s,p);}by.set(k,plants);}
 const conditions=[];
 for(const c of cooling.conditions){const plants=[];for(const p of c.plants){const b=by.get(c.conditionId)?.get(p.systemId),base={systemId:p.systemId,coolingStatus:p.status,water:null,status:'blocked-fluid',reason:null};
  try{if(!b?.fluid)throw new RangeError('explicit fluid basis required');const duties=p.coils.map(v=>({coilObjectId:v.coilObjectId,coolingKW:v.coolingKW}));base.water=solveSharedCoilWaterNetwork(duties,b.fluid,null);let network=null;
   if(b.network!==null){exact(b.network,['basis','commonCoefficient','branches','pumps','source',...(b.network.basis==='closed-balanced-parallel-quadratic-common-speed'?['control']:[])],'modeled network');const pumps=[];for(const x of rows(b.network.pumps,'modeled pumps',32)){exact(x,['objectSHA256','curve'],'pump');const e=elements.get(id(x.curve?.id));if(!e||e.category!=='equipment'||e.phase==='demolished'||e.systemId!==p.systemId||e.id===p.equipmentObjectId||p.coils.some(v=>v.coilObjectId===e.id)||await hashJSON(e)!==x.objectSHA256)throw new RangeError('foreign or stale pump identity');pumps.push(x.curve);}network={...b.network,pumps};}
   const water=solveSharedCoilWaterNetwork(duties,b.fluid,network);plants.push({...base,water,status:water.status==='candidate-water-duty'&&p.status!=='candidate-coincident-duty'?'requires-correction':water.status});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;plants.push({...base,status:'blocked-water-input',reason:e.message});}}
  const valid=plants.filter(p=>p.water?.hydraulicPowerW!=null),complete=valid.length===plants.length&&valid.length>0&&c.completeService;conditions.push({conditionId:c.conditionId,plants,knownHydraulicW:valid.length?valid.reduce((n,p)=>n+p.water.hydraulicPowerW,0):null,completeService:complete&&plants.every(p=>p.status==='candidate-water-duty')});}
 const association={...cooling.association,coolingReceiptSHA256,hydronicBasisSHA256:await hashJSON(basis)},keys=['conditionId','systemId','coilObjectId','requiredFlowM3S','actualFlowM3S','branchHeadM','headResidualM','flowSatisfied','status'];
 const coilCSV=csv([['projectSHA256','sourceRevision','hydronicBasisSHA256',...keys],...conditions.flatMap(c=>c.plants.flatMap(p=>(p.water?.coils??[]).map(v=>[association.projectSHA256,association.sourceRevision,association.hydronicBasisSHA256,...keys.map(k=>safe({...v,conditionId:c.conditionId,systemId:p.systemId,status:p.status}[k]))])))]);
 return {schema:'tensorarchitect.zoned-shared-hydronics/1',association,conditions,coilCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Fixed-open parallel quadratic branches and common series loss, fixed-speed pumps with ideal check valves. Branch coefficients are declared equivalent losses, not extracted from installed pipes. Design temperature rise is prescribed, not actual heat transfer; optional steady ideal balancing and common speed affinity scaling with declared valve limits; no dynamic valve control, NPSH, pump electricity or annual energy.']};
}
export async function verifyZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,basis,result){checkJSON(result);result=structuredClone(result);const current=await buildZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,basis);if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered shared hydronics result');return current;}

// Steady design balancing: positive coil targets, ideal quadratic valves,
// common speed affinity scaling within explicitly declared operating limits.
export function solveBalancedCoilWaterNetwork(coils,fluid,network){
 for(const x of [coils,fluid,network])checkJSON(x);
 exact(network,['basis','commonCoefficient','branches','pumps','source','control'],'controlled network');
 if(network.basis!=='closed-balanced-parallel-quadratic-common-speed')throw new RangeError('unsupported control topology');
 const {control,...rest}=network,fixed={...rest,basis:'closed-fixed-open-parallel-quadratic'};
 const design=solveSharedCoilWaterNetwork(coils,fluid,null),baseline=solveSharedCoilWaterNetwork(coils,fluid,fixed);
 const blocked=(status,detail={})=>({...design,status,control:{...detail,source:control?.source??null}});
 if(baseline.status==='blocked-branch-inventory'||design.completeRequiredFlowM3S===null)return blocked(baseline.status);
 if(design.completeRequiredFlowM3S===0)return blocked('no-design-demand');
 if(design.coils.some(c=>c.requiredFlowM3S===0))return blocked('blocked-zero-coil-target');
 if(control===null)return blocked('blocked-control');
 exact(control,['minimumSpeedRatio','maximumSpeedRatio','valves','source'],'control');
 const lo=finite(control.minimumSpeedRatio,'minimum speed ratio',.01,1),hi=finite(control.maximumSpeedRatio,'maximum speed ratio',lo,1);
 text(control.source,'control source');
 const valves=new Map();
 for(const v of rows(control.valves,'control valves',100)){
  exact(v,['coilObjectId','maximumAddedCoefficient','source'],'valve');
  const k=id(v.coilObjectId);if(valves.has(k)||!design.coils.some(c=>c.coilObjectId===k))throw new RangeError('foreign or duplicate valve');
  text(v.source,'valve source');valves.set(k,finite(v.maximumAddedCoefficient,'maximum valve coefficient',0,1e12));
 }
 if(valves.size!==design.coils.length)return blocked('blocked-valve-inventory');
 const loss=new Map(fixed.branches.map(b=>[b.coilObjectId,b])),Q=design.completeRequiredFlowM3S;
 const targetBranchHeadM=Math.max(...design.coils.map(c=>loss.get(c.coilObjectId).coefficient*c.requiredFlowM3S**2)),targetHeaderHeadM=targetBranchHeadM+fixed.commonCoefficient*Q**2;
 const settings=design.coils.map(c=>{
  const b=loss.get(c.coilObjectId),effective=Math.max(b.coefficient,targetBranchHeadM/c.requiredFlowM3S**2);
  return {coilObjectId:c.coilObjectId,requiredFlowM3S:c.requiredFlowM3S,baseCoefficient:b.coefficient,addedCoefficient:effective-b.coefficient,effectiveCoefficient:effective,maximumAddedCoefficient:valves.get(c.coilObjectId)};
 });
 const detail={targetBranchHeadM,targetHeaderHeadM,valves:settings,minimumSpeedRatio:lo,maximumSpeedRatio:hi,source:control.source};
 if(settings.some(v=>!Number.isFinite(v.effectiveCoefficient)||v.addedCoefficient>v.maximumAddedCoefficient||v.effectiveCoefficient>1e12))return blocked('valve-range-limited',{targetBranchHeadM,targetHeaderHeadM});
 const active=fixed.pumps.filter(p=>p.enabled);
 if(!active.length)return blocked('no-enabled-pumps',detail);
 const at=s=>active.reduce((total,p)=>total+Math.sqrt(Math.max(0,(s*s*p.shutoffHeadM-targetHeaderHeadM)/(p.pumpCoefficient+p.branchCoefficient))),0);
 const tol=1e-10*Q;
 if(at(hi)<Q-tol||at(lo)>Q+tol)return blocked('speed-range-limited',detail);
 let a=lo,b=hi;
 for(let i=0;i<100;i++){const m=(a+b)/2;if(m===a||m===b)break;if(at(m)<Q)a=m;else b=m;}
 const speedRatio=Math.abs(at(a)-Q)<=Math.abs(at(b)-Q)?a:b;
 const adjusted={...fixed,branches:fixed.branches.map(v=>({...v,coefficient:settings.find(s=>s.coilObjectId===v.coilObjectId).effectiveCoefficient})),pumps:fixed.pumps.map(p=>({...p,shutoffHeadM:p.shutoffHeadM*speedRatio**2,minimumFlowM3S:p.minimumFlowM3S*speedRatio,maximumFlowM3S:p.maximumFlowM3S*speedRatio}))};
 const result=solveSharedCoilWaterNetwork(coils,fluid,adjusted),op=result.pumpResult?.operatingPoint;
 const out={...detail,speedRatio,baselineHydraulicPowerW:baseline.hydraulicPowerW,flowToleranceM3S:tol};
 if(!op?.checks.balanced)return {...result,status:'unresolved-controlled-pump-duty',control:out};
 const checked=result.coils.map(c=>({...c,flowSatisfied:Math.abs(c.actualFlowM3S-c.requiredFlowM3S)<=1e-10*c.requiredFlowM3S}));
 const pass=result.status!=='numerical-failure'&&op.checks.positiveFlow&&op.checks.allEnabledPumpsConduct&&op.checks.minimumHeaderHead&&Math.abs(op.totalFlowM3S-Q)<=tol&&checked.every(c=>c.flowSatisfied);
 return {...result,coils:checked,status:pass?'candidate-water-duty':'requires-correction',control:out};
}
