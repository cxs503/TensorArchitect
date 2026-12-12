/** Independent outdoor/exhaust path pressure budgets at the prescribed room duty.
 * Constant moist-air density per path, sourced Darcy f and minor-loss K.
 * No assertion of an installed fan, internal AHU topology or coupled airflow. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {buildOutdoorExhaustRoute} from './outdoor-exhaust-route.js';
import {solveFanSystemOperatingPoint} from './fan-system-operating-point.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const close=(a,b)=>Math.abs(a-b)<=1e-9*Math.max(1e-6,Math.abs(a),Math.abs(b));
export async function buildOutdoorExhaustPressure(raw){
 checkJSON(raw);exact(raw,['routeInput','pathConditions'],'outdoor/exhaust pressure');
 const upstream=await buildOutdoorExhaustRoute(raw.routeInput),r=upstream.results;
 const p=normalizeBuildingProject(raw.routeInput.returnInput.roomServiceInput.fanInput.project),hashes=new Map(r.association.routeObjectHashes.map(x=>[x.objectId,x.sha256]));
 const conditions=new Map(),lossRows=[],pathRows=[],issues=[...upstream.issues];
 const issue=(kind,message)=>issues.push({id:'pressure-'+kind,severity:'error',message});
 for(const x of rows(raw.pathConditions,'path conditions',2)){
  exact(x,['kind','routeInputSHA256','deviceObjectId','deviceSHA256','boundaryOffsetPa','boundarySource','componentResistance','ductConditions','fan'],'path condition');
  if(!['outdoor','exhaust'].includes(x.kind)||conditions.has(x.kind)||x.routeInputSHA256!==r.association.inputSHA256)throw new RangeError('duplicate, unknown or stale path condition');conditions.set(x.kind,x);
 }
 if(conditions.size!==2)throw new RangeError('both path conditions required');
 for(const kind of ['outdoor','exhaust']){
  const x=conditions.get(kind),route=r.ports.find(v=>v.kind===kind),ss=r.segments.filter(s=>s.kind===kind),q=ss[0].flowM3S;
  if(x.deviceObjectId!==route.device.objectId||x.deviceSHA256!==hashes.get(x.deviceObjectId))throw new RangeError('stale or wrong device object');
  const offset=finite(x.boundaryOffsetPa,'adverse pressure offset',0,20000),boundarySource=text(x.boundarySource,'boundary pressure source');
  const air=r.agrees?(kind==='outdoor'?r.coilDuty.outside:r.returnBoundary.returnAir):null;
  const rho=air?(1+air.humidityRatio)/air.specificVolumeM3PerKgDryAir:null;
  const coeff=(v,label,keys)=>{exact(v,[...keys,'minFlowM3S','maxFlowM3S','source'],label);const min=finite(v.minFlowM3S,label+' minimum flow',0,1000);return {minFlowM3S:min,maxFlowM3S:finite(v.maxFlowM3S,label+' maximum flow',min,1000),source:text(v.source,label+' source')};};
  const inRange=(flow,v)=>flow!==null&&flow>=v.minFlowM3S&&flow<=v.maxFlowM3S;
  const comp=coeff(x.componentResistance,'non-duct component resistance',['lossK']);const componentK=finite(x.componentResistance.lossK,'component quadratic resistance',0,1e6);
  const by=new Map();
  for(const v of rows(x.ductConditions,'duct conditions',300)){
   const c=coeff(v,'duct condition',['id','objectSHA256','darcyFactor','localK']);const k=id(v.id);
   if(by.has(k)||!ss.some(s=>s.id===k)||v.objectSHA256!==hashes.get(k))throw new RangeError('unknown, duplicate or stale duct condition');
   by.set(k,{...c,darcyFactor:finite(v.darcyFactor,'Darcy factor',.001,.2),localK:finite(v.localK,'local loss coefficient',0,1000)});
  }
  if(by.size!==ss.length)throw new RangeError('complete duct loss conditions required');
  const ducts=ss.map(s=>{
   const c=by.get(s.id),g=p.bim.elements.find(e=>e.id===s.id).geometry,w=g.wallThickness;
   const a=g.width-2*w,b=g.height-2*w,D=g.section==='circle'?g.diameter-2*w:2*a*b/(a+b);
   if(!(D>0&&Number.isFinite(D)))throw new RangeError('invalid hydraulic diameter');
   const factor=c.darcyFactor*s.lengthM/D+c.localK,K=rho===null?null:factor*rho/(2*s.innerAreaM2**2);
   return {kind,id:s.id,objectSHA256:hashes.get(s.id),levelId:s.levelId,lengthM:s.lengthM,innerAreaM2:s.innerAreaM2,hydraulicDiameterM:D,...c,resistancePaPerM6S2:K,designFlowM3S:q,designLossPa:q===null||K===null?null:K*q*q,designRangeCovered:inRange(q,c),maximumVelocityMS:s.maximumVelocityMS,operatingLossPa:null,operatingVelocityMS:null};
  });lossRows.push(...ducts);
  exact(x.fan,['densityKgM3','densitySource','curveSource','curve'],'candidate fan');
  const fanDensity=finite(x.fan.densityKgM3,'curve density',.5,2),densitySource=text(x.fan.densitySource,'curve density source'),curveSource=text(x.fan.curveSource,'fan curve source');
  const totalK=rho===null?null:componentK+ducts.reduce((sum,d)=>sum+d.resistancePaPerM6S2,0),designPressurePa=q===null||totalK===null?null:offset+totalK*q*q;
  // Always validate the complete supplied curve even when upstream is blocked.
  const fan=solveFanSystemOperatingPoint({basis:'fixed-speed-common-total-pressure',densityKgM3:fanDensity,densitySource,curveSource,curve:x.fan.curve,system:{offsetPa:offset,resistancePaPerM6S2:totalK??1,source:totalK===null?'curve validation only; upstream density absent':'BIM net duct section, Darcy and local losses plus supplied component resistance'}});
  const densityAgrees=rho!==null&&close(rho,fanDensity),op=densityAgrees&&totalK!==null&&q!==null?fan.operatingPoint:null;
  const rangeCovered=ducts.every(d=>d.designRangeCovered)&&inRange(q,comp)&&op!==null&&ducts.every(d=>inRange(op.flowM3S,d))&&inRange(op.flowM3S,comp);
  if(op)for(const d of ducts){d.operatingLossPa=d.resistancePaPerM6S2*op.flowM3S**2;d.operatingVelocityMS=op.flowM3S/d.innerAreaM2;}
  const velocities=op!==null&&ducts.every(d=>d.operatingVelocityMS<=d.maximumVelocityMS&&q/d.innerAreaM2<=d.maximumVelocityMS);
  const pressureResidualPa=op===null?null:op.fanTotalPressurePa-offset-componentK*op.flowM3S**2-ducts.reduce((sum,d)=>sum+d.operatingLossPa,0);
  const match=op!==null&&close(q,op.flowM3S)&&Math.abs(pressureResidualPa)<=1e-9*Math.max(1,op.fanTotalPressurePa);
  const passed=q!==null&&q>0&&fan.status==='solved-given-inputs'&&rangeCovered&&velocities&&match;
  if(!passed)issue(kind,'Independent fan duty, flow agreement, density, coefficient coverage or velocity not demonstrated; zero flow requires separate shutoff/control evidence.');
  pathRows.push({kind,deviceObjectId:x.deviceObjectId,deviceSHA256:x.deviceSHA256,designFlowM3S:q,moistDensityKgM3:rho,curveDensityKgM3:fanDensity,densityAgrees,boundaryOffsetPa:offset,boundarySource,componentK,componentSource:comp.source,totalResistancePaPerM6S2:totalK,designPressurePa,operatingFlowM3S:op?.flowM3S??null,operatingPressurePa:op?.fanTotalPressurePa??null,shaftPowerW:op?.shaftPowerW??null,pressureResidualPa,rangeCovered,velocitiesPassed:velocities,flowAgreement:match,fanStatus:densityAgrees&&q!==null?fan.status:'not-demonstrated',curveSource,status:passed?'pass-given-inputs':'not-demonstrated'});
 }
 const lossTable={id:'outdoor-exhaust-pressure-ducts',title:'Duct pressure budget at prescribed and independent fan flow',columns:[col('kind','Service'),col('id','Duct'),col('lengthM','Length','m'),col('hydraulicDiameterM','Hydraulic diameter','m'),col('darcyFactor','Darcy f'),col('localK','Minor K'),col('designLossPa','Design loss','Pa'),col('operatingLossPa','Trial loss','Pa'),col('source','Coefficient source')],rows:lossRows};
 const pathTable={id:'outdoor-exhaust-pressure-paths',title:'Independent path fan duty (not coupled AHU)',columns:[col('kind','Service'),col('deviceObjectId','Device'),col('designFlowM3S','Design flow','m3/s'),col('moistDensityKgM3','Moist density','kg/m3'),col('designPressurePa','Required pressure','Pa'),col('operatingFlowM3S','Trial flow','m3/s'),col('operatingPressurePa','Trial pressure','Pa'),col('shaftPowerW','Trial shaft power','W'),col('status','Status'),col('curveSource','Curve source')],rows:pathRows};
 return {...upstream,toolId:'hvac.outdoor-exhaust-pressure.bim',status:issues.length?'requires-correction':'calculated',results:{...r,association:{...r.association,routeInputSHA256:r.association.inputSHA256,inputSHA256:await hashJSON(raw)},pressureDucts:lossRows,pressurePaths:pathRows},tables:[...upstream.tables,lossTable,pathTable],issues,limitations:[...upstream.limitations,'Constant density and sourced quadratic coefficients valid only in supplied flow ranges. Independent path fan trial is not an installed fan or coupled air-system solution; no return-path pressure, internal AHU connection, controls, annual energy or compliance verified.']};
}
