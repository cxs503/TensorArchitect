/** WP-012: simultaneous sourced room-side terminal duty screening, not plant sizing. */
import {plain} from '../production-data.js';
const label=x=>typeof x==='string'&&!!x.trim()&&x.length<=500&&!/[\x00-\x1f\x7f]/.test(x);
const num=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max;

// Optional measured or manufacturer-declared operating point, not a circuit rating.
// No conversion of room thermal duty to electrical demand without explicit evidence.
export function assessRoomTerminalElectricalPoint(point,thermal,condition,design,identity){
 const base={scope:'vrf-indoor-terminal-only',status:'blocked',issue:null,source:null,phase:null,voltageV:null,currentA:null,powerFactor:null,apparentVA:null,activeW:null,protectionVerified:false,wholeSystemVerified:false};
 const blocked=issue=>({...base,issue});
 if(!point||typeof point!=='object'||Array.isArray(point))return blocked('missing-electrical-point');
 try{plain(point,['confirmed','source','scope','projectId','spaceId','objectId','systemId','conditionId','period','indoorC','outdoorC','relativeHumidity','loadScope','sensibleDemandW','moistureDemandKgS','sensibleCapacityW','moistureCapacityKgS','equipmentSource','candidateId','phase','voltageV','currentA','powerFactor'],'terminal electrical point');}catch(e){if(!(e instanceof TypeError))throw e;return blocked('invalid-electrical-point-fields');}
 if(thermal.kind!=='vrf-cooling'||thermal.status!=='candidate-room-duty'||!thermal.placement)return blocked('thermal-service-not-ready');
 if(point.confirmed!==true||!label(point.source)||point.scope!==base.scope)return blocked('unconfirmed-electrical-point');
 if(!label(identity?.projectId)||!label(identity?.spaceId)||point.projectId!==identity.projectId||point.spaceId!==identity.spaceId||point.objectId!==thermal.placement.objectId||point.systemId!==thermal.placement.systemId||point.equipmentSource!==thermal.source)return blocked('foreign-equipment-or-project');
 if(thermal.capacitySelection?point.candidateId!==thermal.capacitySelection.selectedId:Object.hasOwn(point,'candidateId'))return blocked('stale-or-mismatched-candidate');
 const same=(a,b,tol)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol;
 if(point.conditionId!==condition.conditionId||point.period!==condition.period||point.indoorC!==design.temperatureC||point.outdoorC!==condition.outdoorC||point.relativeHumidity!==design.relativeHumidity||point.loadScope!==thermal.loadScope||
   !same(point.sensibleDemandW,thermal.sensibleDemandW,1e-6)||!same(point.moistureDemandKgS,thermal.moistureDemandKgS,1e-12)||
   !same(point.sensibleCapacityW,thermal.sensibleCapacityW,1e-6)||!same(point.moistureCapacityKgS,thermal.moistureCapacityKgS,1e-12))return blocked('stale-or-mismatched-duty');
 if(!['single-phase','balanced-three-phase'].includes(point.phase)||!num(point.voltageV,1,1000)||!num(point.currentA,0,1000)||!num(point.powerFactor,0,1)||(point.currentA===0&&(thermal.sensibleDemandW>0||thermal.moistureDemandKgS>0)))return blocked('invalid-electrical-values');
 // RMS applied voltage for single phase; line-line RMS and line current for balanced three phase.
 const apparentVA=(point.phase==='balanced-three-phase'?Math.sqrt(3):1)*point.voltageV*point.currentA;
 return {...base,status:'candidate-terminal-electrical-point',source:point.source,phase:point.phase,voltageV:point.voltageV,currentA:point.currentA,powerFactor:point.powerFactor,apparentVA,activeW:apparentVA*point.powerFactor};
}

// Capacity points are simultaneous sensible/moisture ratings at the declared
// duty, not interpolated catalogue curves or physical installation approval.
function selectCapacity(t,condition,design,placement,valid,kind,oppositeMode,sensibleDemandW,moistureDemandKgS){
 const result={status:'blocked',issue:null,catalogSource:valid?t.source:null,selectedId:null,selectedSource:null,selectedSensibleCapacityW:null,selectedMoistureCapacityKgS:null,trials:[],installationCompatibilityVerified:false};
 const block=issue=>({...result,issue});
 if(kind!=='vrf-cooling'||Object.hasOwn(t,'water')||Object.hasOwn(t,'sensibleCapacityW')||Object.hasOwn(t,'moistureCapacityKgS'))return block('mixed-or-unsupported-capacity-mode');
 if(!valid||!placement||placement.objectId!==t.objectId||oppositeMode||!num(sensibleDemandW,0,1e9)||!num(moistureDemandKgS,0,100))return block('unconfirmed-current-demand-or-placement');
 if(!Array.isArray(t.capacityCandidates)||!t.capacityCandidates.length||t.capacityCandidates.length>100)return block('missing-or-invalid-candidates');
 const ids=new Set();
 for(const c of t.capacityCandidates){if(label(c?.id)){if(ids.has(c.id))return block('duplicate-candidate-id');ids.add(c.id);}}
 for(const c of t.capacityCandidates){
  let schemaValid=true;try{plain(c,['id','confirmed','source','conditionId','period','indoorC','outdoorC','relativeHumidity','sensibleCapacityW','moistureCapacityKgS'],'capacity candidate');}catch(e){if(!(e instanceof TypeError))throw e;schemaValid=false;}
  if(!schemaValid||!label(c.id)||!label(c.source)||c.confirmed!==true||c.conditionId!==condition.conditionId||c.period!==condition.period||c.indoorC!==design.temperatureC||c.outdoorC!==condition.outdoorC||c.relativeHumidity!==design.relativeHumidity||!num(c.sensibleCapacityW,0,1e9)||!num(c.moistureCapacityKgS,0,100)){
   result.trials.push({id:label(c?.id)?c.id:null,status:'invalid-candidate'});continue;
  }
  const sensibleShortfallW=Math.max(0,sensibleDemandW-c.sensibleCapacityW),moistureShortfallKgS=Math.max(0,moistureDemandKgS-c.moistureCapacityKgS);
  result.trials.push({id:c.id,source:c.source,sensibleCapacityW:c.sensibleCapacityW,moistureCapacityKgS:c.moistureCapacityKgS,sensibleShortfallW,moistureShortfallKgS,status:sensibleShortfallW>0||moistureShortfallKgS>0?'insufficient-capacity':'adequate-given-inputs'});
 }
 const chosen=result.trials.filter(c=>c.status==='adequate-given-inputs').sort((a,b)=>a.sensibleCapacityW-b.sensibleCapacityW||a.moistureCapacityKgS-b.moistureCapacityKgS||(a.id<b.id?-1:a.id>b.id?1:0))[0];
 if(!chosen)return block('no-adequate-current-candidate');
 return {...result,status:'candidate-selected-given-inputs',selectedId:chosen.id,selectedSource:chosen.source,selectedSensibleCapacityW:chosen.sensibleCapacityW,selectedMoistureCapacityKgS:chosen.moistureCapacityKgS};
}

export function assessThermalTerminal(row,condition,design,raw,placement,identity){
 const t=plain(raw??{},['confirmed','source','objectId','kind','conditionId','period','indoorC','outdoorC','relativeHumidity','sensibleCapacityW','moistureCapacityKgS','water','coordination','electricalPoint','capacityCandidates','candidateElectricalPoints'],'thermal terminal');
 const issues=[],issue=(field,code)=>issues.push({owner:'HVAC',objectId:t.objectId??row.spaceId,field:'thermalTerminal.'+field,code});
 const kind=['vrf-cooling','radiant-heating'].includes(t.kind)?t.kind:null;
 if(!kind)issue('kind','missing-or-invalid');
 const valid=t.confirmed===true&&label(t.source)&&condition.conditionId!=null&&condition.period!=null&&design.temperatureC!=null&&condition.outdoorC!=null&&design.relativeHumidity!=null&&t.conditionId===condition.conditionId&&t.period===condition.period&&t.indoorC===design.temperatureC&&t.outdoorC===condition.outdoorC&&t.relativeHumidity===design.relativeHumidity;
 if(!valid)issue('source/condition','unconfirmed-or-mismatched-duty');
 const exchange=row.ventilation?.directExchange??null;
 const exchangeReady=exchange?.status==='candidate-direct-exchange';
 const netSensibleW=row.sensibleW!=null&&(exchange===null||exchangeReady)?row.sensibleW+(exchange?.sensibleW??0):null;
 const netMoistureKgS=row.moistureKgS!=null&&(exchange===null||exchangeReady)?row.moistureKgS+(exchange?.moistureKgS??0):null;
 const loadScope=exchangeReady?'base-plus-explicit-direct-outdoor-exchange':exchange===null?'base-room-load-only':'blocked-direct-outdoor-exchange';
 const sensibleDemandW=kind&&netSensibleW!=null?(kind==='vrf-cooling'?Math.max(0,netSensibleW):Math.max(0,-netSensibleW)):null;
 const moistureDemandKgS=kind==='vrf-cooling'&&netMoistureKgS!=null?Math.max(0,netMoistureKgS):null;
 if(sensibleDemandW===null||kind==='vrf-cooling'&&moistureDemandKgS===null)issue('demand','missing-room-load');
 const oppositeMode=kind==='vrf-cooling'&&netSensibleW<0||kind==='radiant-heating'&&netSensibleW>0;
 if(oppositeMode)issue('kind','opposite-sensible-mode');
 const read=(v,field,min,max)=>{if(!num(v,min,max)){issue(field,'missing-or-invalid');return null;}return valid?v:null;};
 const selection=Object.hasOwn(t,'capacityCandidates')?selectCapacity(t,condition,design,placement,valid,kind,oppositeMode,sensibleDemandW,moistureDemandKgS):null;
 if(selection?.issue)issue('capacityCandidates',selection.issue);
 const sensibleCapacityW=selection?selection.selectedSensibleCapacityW:read(t.sensibleCapacityW,'sensibleCapacityW',0,1e9);
 const moistureCapacityKgS=kind==='vrf-cooling'?(selection?selection.selectedMoistureCapacityKgS:read(t.moistureCapacityKgS,'moistureCapacityKgS',0,100)):null;
 let water=null,availableW=sensibleCapacityW;
 if(kind==='radiant-heating'){
  const w=plain(t.water??{},['confirmed','source','supplyC','returnC','cpJKgK','maximumMassFlowKgS','lossW'],'radiant water');
  const confirmed=w.confirmed===true&&label(w.source)&&valid;
  if(!confirmed)issue('water.source','unconfirmed');
  const supply=read(w.supplyC,'water.supplyC',1,95),ret=read(w.returnC,'water.returnC',1,95),cp=read(w.cpJKgK,'water.cpJKgK',3000,5000),max=read(w.maximumMassFlowKgS,'water.maximumMassFlowKgS',0,1000),loss=read(w.lossW,'water.lossW',0,1e9);
  const delta=supply!=null&&ret!=null&&supply>ret&&design.temperatureC!=null&&ret>design.temperatureC?supply-ret:null;
  if(delta===null)issue('water.temperature','missing-or-invalid-heating-order');
  const ready=confirmed&&[delta,cp,max,loss].every(v=>v!=null);
  const waterCapacityW=ready?Math.max(0,max*cp*delta-loss):null;
  // A confirmed loss is not proof of active heating when the room requires cooling.
  const requiredMassFlowKgS=ready&&!oppositeMode&&sensibleDemandW!=null?(sensibleDemandW+loss)/(cp*delta):null;
  availableW=waterCapacityW!=null&&sensibleCapacityW!=null?Math.min(waterCapacityW,sensibleCapacityW):null;
  water={source:confirmed?w.source:null,supplyC:confirmed?supply:null,returnC:confirmed?ret:null,cpJKgK:confirmed?cp:null,maximumMassFlowKgS:confirmed?max:null,lossW:confirmed?loss:null,waterCapacityW,requiredMassFlowKgS};
 }
 if(!placement)issue('objectId','placement-unverified');
 const sensibleShortfallW=availableW!=null&&sensibleDemandW!=null?Math.max(0,sensibleDemandW-availableW):null;
 const moistureShortfallKgS=moistureCapacityKgS!=null&&moistureDemandKgS!=null?Math.max(0,moistureDemandKgS-moistureCapacityKgS):null;
 if(sensibleShortfallW>0)issue('sensibleCapacityW','insufficient-capacity');
 if(moistureShortfallKgS>0)issue('moistureCapacityKgS','insufficient-capacity');
 const result={kind,source:selection?selection.selectedSource:valid?t.source:null,placement,loadScope,netSensibleW,netMoistureKgS,sensibleDemandW,moistureDemandKgS,sensibleCapacityW,moistureCapacityKgS,availableW,sensibleShortfallW,moistureShortfallKgS,water,status:issues.length?'incomplete':'candidate-room-duty',issues,installedServiceVerified:false,wholeSystemVerified:false};
 if(selection)result.capacitySelection=selection;
 if(Object.hasOwn(t,'candidateElectricalPoints')){
  // One explicitly sourced point per capacity ID; never infer or interpolate power.
  const points=t.candidateElectricalPoints,selectedId=selection?.selectedId;
  let issue=null,chosen=null;
  if(Object.hasOwn(t,'electricalPoint'))issue='mixed-electrical-point-mode';
  else if(!selectedId||result.status!=='candidate-room-duty')issue='candidate-capacity-not-ready';
  else if(!Array.isArray(points)||!points.length||points.length>100)issue='invalid-candidate-electrical-points';
  else{
   const known=new Set(selection.trials.map(c=>c.id).filter(label)),seen=new Set();
   for(const p of points){
    if(!p||typeof p!=='object'||Array.isArray(p)||![Object.prototype,null].includes(Object.getPrototypeOf(p))||!label(p.candidateId)||!known.has(p.candidateId)){issue='unknown-candidate-electrical-point';break;}
    if(seen.has(p.candidateId)){issue='duplicate-candidate-electrical-point';break;}
    seen.add(p.candidateId);if(p.candidateId===selectedId)chosen=p;
   }
   if(!issue&&!chosen)issue='missing-selected-candidate-electrical-point';
  }
  const assessed=assessRoomTerminalElectricalPoint(issue?null:chosen,result,condition,design,identity);
  result.electricalPoint=issue?{...assessed,issue}:assessed.status==='candidate-terminal-electrical-point'?{...assessed,candidateId:selectedId}:assessed;
 }else if(Object.hasOwn(t,'electricalPoint'))result.electricalPoint=assessRoomTerminalElectricalPoint(t.electricalPoint,result,condition,design,identity);
 return result;
}
