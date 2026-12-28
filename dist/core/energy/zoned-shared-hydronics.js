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

// Darcy-Weisbach fixed-factor head loss. BIM segment dimensions are metres;
// diameter is outside diameter. No inferred fittings or Reynolds-dependent factor.
export function circularPipeHeadCoefficient(geometry,frictionFactor,minorLossK,gravityMS2){
 checkJSON(geometry);
 if(geometry?.kind!=='segment'||geometry.section!=='circle'||geometry.transverseBores?.length)throw new RangeError('unsupported pipe geometry');
 const d=finite(geometry.diameter,'outside diameter',1e-6,100),w=finite(geometry.wallThickness,'wall thickness',1e-9,d/2);
 const D=d-2*w;if(D<=0)throw new RangeError('invalid pipe bore');
 const points=[geometry.start,geometry.end].map(p=>{if(!Array.isArray(p)||p.length!==3)throw new RangeError('3D pipe endpoints required');return p.map(x=>finite(x,'pipe coordinate'));});
 const L=Math.hypot(...points[1].map((v,i)=>v-points[0][i]));if(L<1e-6)throw new RangeError('zero pipe length');
 const f=finite(frictionFactor,'declared Darcy friction factor',1e-8,1),k=finite(minorLossK,'declared minor loss K',0,1e6),g=finite(gravityMS2,'gravity',1,20);
 const A=Math.PI*D*D/4,coefficient=(f*L/D+k)/(2*g*A*A);
 return {lengthM:L,outsideDiameterM:d,insideDiameterM:D,areaM2:A,wallVolumeM3:Math.PI*w*(d-w)*L,externalLateralAreaM2:Math.PI*d*L,coefficient:finite(coefficient,'pipe coefficient',0,1e12)};
}
// Explicit branch membership is supplied by the designer; this does not infer
// hydraulic connectivity from proximity, or validate route/ports/installation.
async function resolveModeledBranches(branches,elements,plumbingSystems,systemId,fluid){
 const used=new Set(),geometryEvidence=[];
 const resolved=[];
 for(const b of rows(branches,'branches',100)){
  if(!Object.hasOwn(b,'pipeSegments')){resolved.push(b);continue;}
  exact(b,['coilObjectId','pipeSegments','remainingCoefficient','source'],'geometry branch');
  const coilObjectId=id(b.coilObjectId),source=text(b.source,'branch topology source'),remaining=finite(b.remainingCoefficient,'declared coil and other non-pipe coefficient',0,1e12);
  const segments=[];
  for(const x of rows(b.pipeSegments,'pipe segments',100)){
   exact(x,['objectId','objectSHA256','frictionFactor','minorLossK','source'],'pipe loss basis');
   const k=id(x.objectId),e=elements.get(k);text(x.source,'pipe friction and fittings source');
   const links=e?.properties.filter(p=>p.set==='TensorArchitectChilledWater'&&p.name==='SystemId')??[];
   if(!e||e.category!=='pipe'||e.phase==='demolished'||!plumbingSystems.has(e.systemId)||links.length!==1||links[0].type!=='text'||links[0].unit||links[0].value!==systemId||used.has(k)||await hashJSON(e)!==x.objectSHA256)throw new RangeError('foreign, unlinked, duplicate or stale pipe identity');
   used.add(k);segments.push({...x,pipeSystemId:e.systemId,...circularPipeHeadCoefficient(e.geometry,x.frictionFactor,x.minorLossK,fluid.gravityMS2)});
  }
  if(!segments.length)throw new RangeError('nonempty pipe segment inventory required');
  const coefficient=finite(remaining+segments.reduce((n,x)=>n+x.coefficient,0),'branch coefficient',1e-6,1e12);
  resolved.push({coilObjectId,coefficient,source});geometryEvidence.push({coilObjectId,remainingCoefficient:remaining,coefficient,segments,source});
 }
 return {branches:resolved,geometryEvidence};
}


// Quantity is limited to explicitly resolved straight pipe bodies, not a full
// network takeoff. Repeated operating conditions never multiply installed length.
export function summarizeMappedPipeQuantities(conditions){
 const byId=new Map(),conflicts=new Set(),coverage=[];
 for(const c of conditions)for(const p of c.plants){
  const mapped=p.geometryEvidence??[],expected=p.water?.coils?.length??null;
  coverage.push({conditionId:c.conditionId,systemId:p.systemId,status:p.status,expectedCoils:expected,mappedCoils:mapped.length});
  for(const b of mapped)for(const s of b.segments){
   const row={objectId:s.objectId,objectSHA256:s.objectSHA256,systemId:p.systemId,pipeSystemId:s.pipeSystemId,coilObjectId:b.coilObjectId,lengthM:s.lengthM,outsideDiameterM:s.outsideDiameterM,insideDiameterM:s.insideDiameterM,wallVolumeM3:s.wallVolumeM3,externalLateralAreaM2:s.externalLateralAreaM2};
   const prev=byId.get(row.objectId);
   if(prev){
    if(JSON.stringify(prev.row)!==JSON.stringify(row))conflicts.add(row.objectId);
    prev.conditions.add(c.conditionId);
   }else byId.set(row.objectId,{row,conditions:new Set([c.conditionId])});
  }
 }
 const objects=[...byId.values()].filter(v=>!conflicts.has(v.row.objectId)).map(v=>({...v.row,conditionIds:[...v.conditions].sort()})).sort((a,b)=>a.objectId.localeCompare(b.objectId));
 const sum=k=>objects.length?objects.reduce((n,v)=>n+v[k],0):null;
 return {scope:'explicitly-mapped-straight-pipe-bodies-only',objects,coverage,conflictingObjectIds:[...conflicts].sort(),knownLengthM:sum('lengthM'),knownWallVolumeM3:sum('wallVolumeM3'),knownExternalLateralAreaM2:sum('externalLateralAreaM2'),wholeNetworkQuantityComplete:false,price:null,limitations:['No allowance for fittings, insulation, supports, common unmapped pipes, penetrations or installation. Coverage is mapped coils per condition, not proof of full pipe routing. Conflicting object assignments excluded. No prices inferred.']};
}

export async function buildZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,basis){
 for(const x of [raw,receipt,coolingBasis,coolingReceipt,basis])checkJSON(x);
 [raw,receipt,coolingBasis,coolingReceipt,basis]=[raw,receipt,coolingBasis,coolingReceipt,basis].map(x=>structuredClone(x));
 exact(basis,['projectSHA256','sourceRevision','coolingReceiptSHA256','conditions'],'hydronic basis');
 const cooling=await verifyZonedSharedCooling(raw,receipt,coolingBasis,coolingReceipt),project=normalizeBuildingProject(raw.pressureInput.batchInput.project),coolingReceiptSHA256=await hashJSON(cooling);
 if(basis.projectSHA256!==cooling.association.projectSHA256||basis.sourceRevision!==project.revision||basis.coolingReceiptSHA256!==coolingReceiptSHA256)throw new RangeError('stale hydronic binding');
 const elements=new Map(project.bim.elements.map(e=>[e.id,e])),plumbingSystems=new Set(project.bim.systems.filter(s=>s.discipline==='plumbing').map(s=>s.id)),by=new Map();
 for(const c of rows(basis.conditions,'conditions',50)){exact(c,['conditionId','plants'],'condition');const k=id(c.conditionId),current=cooling.conditions.find(v=>v.conditionId===k);if(!current||by.has(k))throw new RangeError('unknown or duplicate condition');const plants=new Map();for(const p of rows(c.plants,'plants',50)){exact(p,['systemId','fluid','network'],'plant');const s=id(p.systemId);if(plants.has(s)||!current.plants.some(v=>v.systemId===s))throw new RangeError('unknown or duplicate plant');plants.set(s,p);}by.set(k,plants);}
 const conditions=[];
 for(const c of cooling.conditions){const plants=[];for(const p of c.plants){const b=by.get(c.conditionId)?.get(p.systemId),base={systemId:p.systemId,coolingStatus:p.status,water:null,status:'blocked-fluid',reason:null};
  try{if(!b?.fluid)throw new RangeError('explicit fluid basis required');const duties=p.coils.map(v=>({coilObjectId:v.coilObjectId,coolingKW:v.coolingKW}));base.water=solveSharedCoilWaterNetwork(duties,b.fluid,null);let network=null,geometryEvidence=[];
   if(b.network!==null){exact(b.network,['basis','commonCoefficient','branches','pumps','source',...(b.network.basis==='closed-balanced-parallel-quadratic-common-speed'?['control']:[])],'modeled network');const pumps=[];for(const x of rows(b.network.pumps,'modeled pumps',32)){exact(x,['objectSHA256','curve'],'pump');const e=elements.get(id(x.curve?.id));if(!e||e.category!=='equipment'||e.phase==='demolished'||e.systemId!==p.systemId||e.id===p.equipmentObjectId||p.coils.some(v=>v.coilObjectId===e.id)||await hashJSON(e)!==x.objectSHA256)throw new RangeError('foreign or stale pump identity');pumps.push(x.curve);}const mapped=await resolveModeledBranches(b.network.branches,elements,plumbingSystems,p.systemId,b.fluid);geometryEvidence=mapped.geometryEvidence;network={...b.network,pumps,branches:mapped.branches};}
   const water=solveSharedCoilWaterNetwork(duties,b.fluid,network);plants.push({...base,water,...(geometryEvidence.length?{geometryEvidence}:{}),status:water.status==='candidate-water-duty'&&p.status!=='candidate-coincident-duty'?'requires-correction':water.status});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;plants.push({...base,status:'blocked-water-input',reason:e.message});}}
  const valid=plants.filter(p=>p.water?.hydraulicPowerW!=null),complete=valid.length===plants.length&&valid.length>0&&c.completeService;conditions.push({conditionId:c.conditionId,plants,knownHydraulicW:valid.length?valid.reduce((n,p)=>n+p.water.hydraulicPowerW,0):null,completeService:complete&&plants.every(p=>p.status==='candidate-water-duty')});}
 const association={...cooling.association,coolingReceiptSHA256,hydronicBasisSHA256:await hashJSON(basis)},keys=['conditionId','systemId','coilObjectId','requiredFlowM3S','actualFlowM3S','branchHeadM','headResidualM','flowSatisfied','status'];
 const coilCSV=csv([['projectSHA256','sourceRevision','hydronicBasisSHA256',...keys],...conditions.flatMap(c=>c.plants.flatMap(p=>(p.water?.coils??[]).map(v=>[association.projectSHA256,association.sourceRevision,association.hydronicBasisSHA256,...keys.map(k=>safe({...v,conditionId:c.conditionId,systemId:p.systemId,status:p.status}[k]))])))]);
 const pipeQuantity=summarizeMappedPipeQuantities(conditions),qKeys=['objectId','objectSHA256','systemId','pipeSystemId','coilObjectId','lengthM','outsideDiameterM','insideDiameterM','wallVolumeM3','externalLateralAreaM2','conditionIds'];
 const pipeQuantityCSV=csv([['projectSHA256','sourceRevision','hydronicBasisSHA256',...qKeys],...pipeQuantity.objects.map(v=>[association.projectSHA256,association.sourceRevision,association.hydronicBasisSHA256,...qKeys.map(k=>safe(k==='conditionIds'?v[k].join(';'):v[k]))])]);
 return {schema:'tensorarchitect.zoned-shared-hydronics/1',association,conditions,coilCSV,pipeQuantity,pipeQuantityCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Fixed-open parallel quadratic branches and common series loss, fixed-speed pumps with ideal check valves. Branch coefficients are declared equivalent losses or derived from explicitly mapped BIM circular segments in plumbing systems linked to the mechanical plant by TensorArchitectChilledWater/SystemId, with declared fixed Darcy factors and minor losses; topology, fittings and installation are not verified. Design temperature rise is prescribed, not actual heat transfer; optional steady ideal balancing and common speed affinity scaling with declared valve limits; no dynamic valve control, NPSH, pump electricity or annual energy.']};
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

/** WP-012: pump electrical duty at the verified actual speed, head and flow.
 * Wire-to-water efficiency excludes the separately declared auxiliary load.
 * No efficiency extrapolation, inferred standby, or summing alternative conditions. */
export function accountSharedHydronicPumpPower(water,fluid,modeledPumps,evidence){
 for(const v of [water,fluid,modeledPumps,evidence])checkJSON(v);
 const ids=new Map();
 for(const m of rows(modeledPumps,'modeled pumps',32)){
  exact(m,['objectSHA256','curve'],'modeled pump');
  const k=id(m.curve.id);if(ids.has(k)||!/^[a-f0-9]{64}$/.test(m.objectSHA256))throw new RangeError('duplicate or invalid pump identity');ids.set(k,m);
 }
 const by=new Map();
 for(const e of rows(evidence,'pump electrical evidence',32)){
  const k=id(e.pumpId);if(!ids.has(k)||by.has(k))throw new RangeError('foreign or duplicate pump evidence');by.set(k,e);
 }
 const base={pumps:[],knownElectricW:null,completeElectricW:null,completeLossW:null,balanceResidualW:null,status:'blocked-hydraulic-duty'};
 const op=water?.pumpResult?.operatingPoint;
 if(!op?.checks.balanced||water.hydraulicPowerW===null||water.hydraulicPowerW===undefined)return base;
 if(op.pumps.length!==ids.size||op.pumps.some(p=>!ids.has(p.id))||new Set(op.pumps.map(p=>p.id)).size!==ids.size)throw new RangeError('hydraulic pump inventory mismatch');
 const rho=finite(fluid.densityKgM3,'density',500,1500),g=finite(fluid.gravityMS2,'gravity',1,20),speed=water.control?.speedRatio??1;
 finite(speed,'actual speed ratio',.01,1);
 const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1e-9,Math.abs(a),Math.abs(b));
 for(const p of op.pumps){
  const m=ids.get(p.id),e=by.get(p.id),hydraulicW=rho*g*p.flowM3S*(p.pumpHeadM??0);
  const row={pumpId:p.id,objectSHA256:m.objectSHA256,hydraulicState:p.state,speedRatio:p.enabled?speed:0,flowM3S:p.flowM3S,headM:p.pumpHeadM,hydraulicW,electricW:null,lossW:null,source:null,status:'blocked-electric-input',reason:null};
  try{
   if(!e)throw new RangeError('explicit point evidence required');
   exact(e,['pumpId','objectSHA256','mode','speedRatio','flowM3S','headM','wireToWaterEfficiency','auxiliaryW','availableElectricW','source'],'pump evidence');
   if(e.objectSHA256!==m.objectSHA256)throw new RangeError('stale pump identity');
   const src=text(e.source,'electric source'),aux=finite(e.auxiliaryW,'auxiliary W',0,1e8),cap=finite(e.availableElectricW,'available W',0,1e10);
   let power;
   if(p.state==='conducting'){
    if(e.mode!=='conducting'||!close(finite(e.speedRatio,'speed ratio',.01,1),speed)||!close(finite(e.flowM3S,'flow m3/s',0,100),p.flowM3S)||!close(finite(e.headM,'head m',0,1e4),p.pumpHeadM))throw new RangeError('efficiency evidence does not match actual speed, flow and head');
    power=hydraulicW/finite(e.wireToWaterEfficiency,'wire to water efficiency',1e-6,1)+aux;
   }else if(p.state==='disabled'){
    if(e.mode!=='disabled-standby'||e.speedRatio!==0||e.flowM3S!==0||e.headM!==null||e.wireToWaterEfficiency!==null)throw new RangeError('explicit disabled standby required');
    power=aux;
   }else throw new RangeError('enabled nonconducting or below-range pump not characterized');
   row.electricW=power;row.lossW=power-hydraulicW;row.source=src;row.status=power>cap?'electric-capacity-limited':power>0&&close(power,cap)?'requires-review':'calculated';
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;row.reason=e.message;}
  base.pumps.push(row);
 }
 const valid=base.pumps.filter(p=>p.electricW!==null),sum=k=>valid.reduce((a,p)=>a+p[k],0);
 if(valid.length)base.knownElectricW=sum('electricW');
 if(valid.length!==base.pumps.length||!valid.length)return {...base,status:'blocked-electric-input'};
 base.completeElectricW=base.knownElectricW;base.completeLossW=sum('lossW');base.balanceResidualW=base.completeElectricW-water.hydraulicPowerW-base.completeLossW;
 base.status=Math.abs(base.balanceResidualW)>1e-9*Math.max(1,base.completeElectricW)?'numerical-failure':water.status!=='candidate-water-duty'||valid.some(p=>p.status==='electric-capacity-limited')?'requires-correction':valid.some(p=>p.status==='requires-review')?'requires-review':'candidate-electric-duty';
 return base;
}
export async function buildZonedSharedHydronicsElectric(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis){
 for(const x of [raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis])checkJSON(x);
 [raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis]=[raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis].map(x=>structuredClone(x));
 exact(electricBasis,['projectSHA256','sourceRevision','hydronicReceiptSHA256','conditions'],'electric basis');
 const h=await verifyZonedSharedHydronics(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt),digest=await hashJSON(h);
 if(electricBasis.projectSHA256!==h.association.projectSHA256||electricBasis.sourceRevision!==h.association.sourceRevision||electricBasis.hydronicReceiptSHA256!==digest)throw new RangeError('stale hydronic electric binding');
 const bindings=new Map();
 for(const c of rows(electricBasis.conditions,'electric conditions',50)){
  exact(c,['conditionId','plants'],'electric condition');const k=id(c.conditionId),current=h.conditions.find(v=>v.conditionId===k);
  if(!current||bindings.has(k))throw new RangeError('unknown or duplicate electric condition');
  const plants=new Map();
  for(const p of rows(c.plants,'electric plants',50)){
   exact(p,['systemId','pumps'],'electric plant');const k=id(p.systemId);
   if(plants.has(k)||!current.plants.some(v=>v.systemId===k))throw new RangeError('unknown or duplicate electric plant');plants.set(k,p.pumps);
  }
  bindings.set(k,plants);
 }
 const conditions=h.conditions.map(c=>{
  const hb=hydronicBasis.conditions.find(v=>v.conditionId===c.conditionId);
  const plants=c.plants.map(p=>{
   const b=hb?.plants.find(v=>v.systemId===p.systemId),base={systemId:p.systemId,waterStatus:p.status,power:null,status:'blocked-hydraulic-duty',reason:null};
   try{
    if(!b?.network){if(bindings.get(c.conditionId)?.has(p.systemId))throw new RangeError('electric evidence without network');return base;}
    const power=accountSharedHydronicPumpPower(p.water,b.fluid,b.network.pumps,bindings.get(c.conditionId)?.get(p.systemId)??[]);
    return {...base,power,status:p.status!=='candidate-water-duty'&&power.status==='candidate-electric-duty'?'requires-correction':power.status};
   }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;return {...base,status:'blocked-electric-input',reason:e.message};}
  });
  const valid=plants.filter(p=>p.power?.knownElectricW!=null),knownElectricW=valid.length?valid.reduce((n,p)=>n+p.power.knownElectricW,0):null;
  const complete=plants.length>0&&plants.every(p=>p.power?.completeElectricW!=null);
  return {conditionId:c.conditionId,plants,knownElectricW,completeElectricW:complete?knownElectricW:null,completeService:complete&&c.completeService&&plants.every(p=>p.status==='candidate-electric-duty')};
 });
 const association={...h.association,hydronicReceiptSHA256:digest,electricBasisSHA256:await hashJSON(electricBasis)};
 const prefix=['projectSHA256','sourceRevision','hydronicReceiptSHA256','electricBasisSHA256'],keys=['pumpId','objectSHA256','hydraulicState','speedRatio','flowM3S','headM','hydraulicW','electricW','lossW','status','reason','source'];
 const pumpCSV=csv([[...prefix,'conditionId','systemId',...keys],...conditions.flatMap(c=>c.plants.flatMap(p=>(p.power?.pumps??[]).map(v=>[...prefix.map(k=>association[k]),c.conditionId,p.systemId,...keys.map(k=>v[k])].map(safe))))]);
 return {schema:'tensorarchitect.zoned-shared-hydronics-electric/1',association,conditions,pumpCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Steady point evidence only; alternative conditions are not summed. No energy schedule, efficiency curve interpolation, motor starting, installation approval or annual estimate.']};
}
export async function verifyZonedSharedHydronicsElectric(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,result){
 checkJSON(result);result=structuredClone(result);
 const current=await buildZonedSharedHydronicsElectric(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered shared hydronic electric result');return current;
}

/** WP-012: central cooling/pump input from coincident replayed duties.
 * Other loads remain independently declared. Use build/verify to authenticate. */
import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
export function prepareSharedPlantHourlyAccounting(cooling,electric,accounting,bindings,inventory){
 for(const x of [cooling,electric,accounting,bindings,inventory])checkJSON(x);
 if(accounting?.systems?.cooling?.carrier!=='electricity')throw new RangeError('electric cooling boundary required');
 const wanted=new Map(),allIds=new Set();
 for(const p of rows(inventory,'plant inventory',50)){
  exact(p,['systemId','pumpIds'],'plant inventory');const k=id(p.systemId);
  if(wanted.has(k))throw new RangeError('duplicate plant inventory');
  const ids=rows(p.pumpIds,'pump IDs',32).map(v=>id(v));
  for(const v of ids){if(allIds.has(v))throw new RangeError('duplicate pump identity');allIds.add(v);}
  wanted.set(k,new Set(ids));
 }
 if(!wanted.size)throw new RangeError('nonempty plant inventory required');
 const rawSteps=rows(accounting.steps,'hourly accounting steps',8784);
 for(const s of rawSteps)if(s.coolingDemandKW!==null||s.coolingPerformanceRatio!==null||s.electricLoadsKW?.pumps!==null)throw new RangeError('explicit null cooling demand, ratio and pump placeholders required');
 // Temporary numeric placeholders validate schema only; never calculate energy with them.
 const a=normalizeOperationalEnergyInput({...accounting,steps:rawSteps.map(s=>({...s,coolingDemandKW:0,coolingPerformanceRatio:1,electricLoadsKW:{...s.electricLoadsKW,pumps:0}}))});
 const hour=3600000,start=Date.parse(a.period.start),end=Date.parse(a.period.end),n=(end-start)/hour;
 if(start%hour!==0||!Number.isInteger(n)||n<1||n>8784)throw new RangeError('exact UTC hourly period required');
 const cs=new Map(cooling.conditions.map(c=>[c.conditionId,c])),es=new Map(electric.conditions.map(c=>[c.conditionId,c])),stepIds=new Set(a.steps.map(s=>s.id)),by=new Map();
 if(cs.size!==cooling.conditions.length||es.size!==electric.conditions.length||cs.size!==es.size||[...cs.keys()].some(k=>!es.has(k)))throw new RangeError('coincident condition inventory mismatch');
 for(const b of rows(bindings,'hourly bindings',8784)){
  exact(b,['stepId','conditionId','source'],'hourly binding');const k=id(b.stepId);
  if(by.has(k)||!stepIds.has(k)||!cs.has(id(b.conditionId)))throw new RangeError('unknown or duplicate hourly binding');
  text(b.source,'hourly source');by.set(k,b);
 }
 const hourly=[],filled=[],usedHours=new Set(),sumKnown=values=>{const vs=values.filter(v=>v!==null);return vs.length?finite(vs.reduce((x,y)=>x+y,0),'known energy',0):null;};
 for(const s of a.steps){
  const t=Date.parse(s.start);
  if(t%hour!==0||Date.parse(s.end)!==t+hour||usedHours.has(t))throw new RangeError('exact unique hourly steps required');
  usedHours.add(t);
  const b=by.get(s.id),c=cs.get(b?.conditionId),e=es.get(b?.conditionId),plants=[];
  const cBy=new Map((c?.plants??[]).map(p=>[p.systemId,p])),eBy=new Map((e?.plants??[]).map(p=>[p.systemId,p]));
  if(cBy.size!==(c?.plants??[]).length||eBy.size!==(e?.plants??[]).length||[...cBy.keys(),...eBy.keys()].some(k=>!wanted.has(k)))throw new RangeError('foreign or duplicate plant in receipt');
  for(const [systemId,ids] of wanted){
   const cp=cBy.get(systemId),ep=eBy.get(systemId),pr=ep?.power,pRows=pr?.pumps??[],pIds=new Set(pRows.map(p=>p.pumpId));
   if(pIds.size!==pRows.length||[...pIds].some(k=>!ids.has(k)))throw new RangeError('foreign or duplicate pump in receipt');
   const num=v=>v==null?null:finite(v,'replayed power or demand',0);
   const coolingKW=num(cp?.totalElectricKW),deliveredKW=num(cp?.performance?.deliveredCoolingKW),knownPumpW=num(pr?.knownElectricW);
   const pumpComplete=ids.size>0&&pIds.size===ids.size&&pRows.every(p=>Number.isFinite(p.electricW)&&p.electricW>=0)&&pr?.completeElectricW!=null;
   if(pumpComplete&&Math.abs(pRows.reduce((n,p)=>n+p.electricW,0)-pr.completeElectricW)>1e-8*Math.max(1,pr.completeElectricW))throw new RangeError('pump power sum mismatch');
   plants.push({systemId,coolingKW,deliveredKW,knownPumpKW:knownPumpW===null?null:knownPumpW/1000,pumpComplete,coolingComplete:coolingKW!==null&&deliveredKW!==null,servicePassed:cp?.status==='candidate-coincident-duty'&&ep?.status==='candidate-electric-duty'});
  }
  const knownCoolingKW=sumKnown(plants.map(p=>p.coolingKW)),knownPumpKW=sumKnown(plants.map(p=>p.knownPumpKW)),deliveredKW=sumKnown(plants.map(p=>p.deliveredKW));
  const completePower=plants.every(p=>p.coolingComplete&&p.pumpComplete)&&c?.completeElectricKW!=null&&e?.completeElectricW!=null;
  const completeService=completePower&&c?.completeService===true&&e?.completeService===true&&plants.every(p=>p.servicePassed);
  // Existing ratio ledger cannot encode nonzero off-state cooling auxiliary.
  const ratio=completeService?(deliveredKW===0?(knownCoolingKW===0?1:null):knownCoolingKW>0?deliveredKW/knownCoolingKW:null):null;
  const ready=completeService&&Number.isFinite(ratio)&&ratio>0&&ratio<=100;
  if(ready)filled.push({...s,coolingDemandKW:deliveredKW,coolingPerformanceRatio:ratio,electricLoadsKW:{...s.electricLoadsKW,pumps:knownPumpKW}});
  hourly.push({stepId:s.id,hourUTC:new Date(t).toISOString(),conditionId:b?.conditionId??null,source:b?.source??null,plants,knownCoolingKW,knownPumpKW,deliveredKW,completePower,completeService,readyForLedger:ready});
 }
 const missingHours=Array.from({length:n},(_,i)=>start+i*hour).filter(t=>!usedHours.has(t)).map(t=>new Date(t).toISOString());
 const knownCoolingKWh=sumKnown(hourly.map(h=>h.knownCoolingKW)),knownPumpKWh=sumKnown(hourly.map(h=>h.knownPumpKW)),completePowerPeriod=!missingHours.length&&hourly.every(h=>h.completePower),completeServicePeriod=completePowerPeriod&&hourly.every(h=>h.completeService);
 const ledgerReady=completeServicePeriod&&hourly.every(h=>h.readyForLedger);
 return {hourly,missingHours,knownCoolingKWh,knownPumpKWh,knownPlantKWh:sumKnown([knownCoolingKWh,knownPumpKWh]),completePlantKWh:completePowerPeriod?sumKnown([knownCoolingKWh,knownPumpKWh]):null,completePowerPeriod,completeServicePeriod,ledgerReady,preparedAccounting:ledgerReady?{...a,steps:filled}:null};
}

/** Execute the existing interval ledger, then independently reconcile the
 * authenticated plant duty to its individual interval and period totals.
 * Other loads are still declared, not authenticated by this adapter. */
export function calculateSharedPlantHourlyLedger(prepared){
 if(prepared?.ledgerReady!==true)return null;
 const ledger=calculateOperationalEnergy(prepared.preparedAccounting);
 const hours=prepared.hourly,steps=ledger.results.steps;
 if(!Array.isArray(hours)||hours.length!==steps.length||!ledger.coverage.completeDeclaredPeriod)throw new RangeError('shared plant ledger coverage mismatch');
 const near=(a,b,label)=>{if(!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a-b)>1e-9*Math.max(1,Math.abs(a),Math.abs(b)))throw new RangeError('shared plant ledger reconciliation: '+label);};
 for(let i=0;i<steps.length;i++){
  const s=steps[i],h=hours[i];
  if(s.id!==h.stepId||Date.parse(s.start)!==Date.parse(h.hourUTC)||s.hours!==1||h.readyForLedger!==true)throw new RangeError('shared plant ledger interval mismatch');
  near(s.coolingElectricityKWh,h.knownCoolingKW,'cooling '+s.id);
  near(s.pumpsElectricityKWh,h.knownPumpKW,'pumps '+s.id);
  near(s.deliveredCoolingKWh,h.deliveredKW,'delivered cooling '+s.id);
  near(s.electricDemandKWh,s.gridImportKWh+s.pvSelfUseKWh,'electricity '+s.id);
  near(s.pvAvailableKWh,s.pvSelfUseKWh+s.pvExportKWh+s.pvCurtailedKWh,'PV '+s.id);
 }
 const totals=ledger.results.totals;
 near(totals.coolingElectricityKWh,prepared.knownCoolingKWh,'period cooling');
 near(totals.pumpsElectricityKWh,prepared.knownPumpKWh,'period pumps');
 near(totals.coolingElectricityKWh+totals.pumpsElectricityKWh,prepared.completePlantKWh,'period plant');
 return ledger;
}

export async function buildZonedSharedPlantHourly(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt,accounting,schedule){
 for(const x of [raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt,accounting,schedule])checkJSON(x);
 [raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt,accounting,schedule]=[raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt,accounting,schedule].map(x=>structuredClone(x));
 const e=await verifyZonedSharedHydronicsElectric(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt),electricReceiptSHA256=await hashJSON(e),accountingSHA256=await hashJSON(accounting);
 exact(schedule,['projectSHA256','sourceRevision','electricReceiptSHA256','accountingSHA256','steps'],'shared plant schedule');
 if(schedule.projectSHA256!==e.association.projectSHA256||schedule.sourceRevision!==e.association.sourceRevision||schedule.electricReceiptSHA256!==electricReceiptSHA256||schedule.accountingSHA256!==accountingSHA256)throw new RangeError('stale shared plant hourly binding');
 const inventory=new Map(coolingBasis.plants.map(p=>[p.systemId,new Set()]));
 for(const c of hydronicBasis.conditions)for(const p of c.plants)for(const m of p.network?.pumps??[])inventory.get(p.systemId).add(m.curve.id);
 const result=prepareSharedPlantHourlyAccounting(coolingReceipt,e,accounting,schedule.steps,[...inventory].map(([systemId,ids])=>({systemId,pumpIds:[...ids]})));
 const association={...e.association,electricReceiptSHA256,accountingSHA256,scheduleSHA256:await hashJSON(schedule)};
 const keys=['stepId','hourUTC','conditionId','knownCoolingKW','knownPumpKW','deliveredKW','completePower','completeService','readyForLedger','source'];
 const hourlyCSV=csv([['projectSHA256','sourceRevision','scheduleSHA256',...keys],...result.hourly.map(h=>[association.projectSHA256,association.sourceRevision,association.scheduleSHA256,...keys.map(k=>safe(h[k]))])]);
 return {schema:'tensorarchitect.zoned-shared-plant-hourly/1',association,...result,ledger:calculateSharedPlantHourlyLedger(result),hourlyCSV,engineeringApproved:false,readyForConstruction:false,limitations:['Only replayed central cooling including declared auxiliary and modeled pump electricity authenticated here. Fan, heating, lighting, other electricity, PV and carbon factors remain independently declared; no comfort, whole-building validation or annual extrapolation. Explicit hourly steady condition selection, no inferred off state. Nonzero cooling auxiliary at zero cooling duty cannot be represented by existing COP ledger; power known but ledger blocked. Missing device/hour or unserved duty blocks complete ledger.']};
}
export async function verifyZonedSharedPlantHourly(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt,accounting,schedule,result){
 checkJSON(result);result=structuredClone(result);
 const current=await buildZonedSharedPlantHourly(raw,receipt,coolingBasis,coolingReceipt,hydronicBasis,hydronicReceipt,electricBasis,electricReceipt,accounting,schedule);
 if(await hashJSON(current)!==await hashJSON(result))throw new RangeError('stale or altered shared plant hourly result');return current;
}
