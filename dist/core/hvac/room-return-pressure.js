/** Prescribed-flow return pressure budget for the current BIM return tree.
 * No coupled fan/branch operating point or installed damper selection. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {buildRoomAirReturnRoute} from './room-air-return-route.js';
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(x=>!Object.hasOwn(o,x)))throw new TypeError(l+' missing fields');};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export async function buildRoomReturnPressure(raw){
 checkJSON(raw);exact(raw,['returnInput','returnInputSHA256','ductConditions','terminalConditions','availablePressurePa','pressureSource'],'return pressure');
 const upstream=await buildRoomAirReturnRoute(raw.returnInput),r=upstream.results;
 if(raw.returnInputSHA256!==r.association.inputSHA256)throw new RangeError('stale return input');
 const p=normalizeBuildingProject(raw.returnInput.roomServiceInput.fanInput.project),hashes=new Map(r.association.returnObjectHashes.map(x=>[x.objectId,x.sha256]));
 const available=finite(raw.availablePressurePa,'available collector suction',0,20000),pressureSource=text(raw.pressureSource,'available pressure source');
 const conditions=(values,objects,label,keys)=>{const map=new Map();for(const v of rows(values,label,300)){exact(v,['id','objectSHA256','minFlowM3S','maxFlowM3S','source',...keys],label);const k=id(v.id);if(map.has(k)||!objects.includes(k)||v.objectSHA256!==hashes.get(k))throw new RangeError('unknown, duplicate or stale '+label);const min=finite(v.minFlowM3S,'minimum flow',0,1000),max=finite(v.maxFlowM3S,'maximum flow',min,1000);map.set(k,{...v,minFlowM3S:min,maxFlowM3S:max,source:text(v.source,label+' source')});}if(map.size!==objects.length)throw new RangeError('incomplete '+label);return map;};
 const ducts=conditions(raw.ductConditions,r.segments.map(s=>s.id),'duct conditions',['darcyFactor','localK']),terms=conditions(raw.terminalConditions,r.roomRows.map(s=>s.objectId),'terminal conditions',['resistancePaPerM6S2']);
 const issues=[...upstream.issues],issue=(key,message)=>issues.push({id:'return-pressure-'+key,severity:'error',message});
 const validFlow=(q,c)=>q!==null&&q>0&&q>=c.minFlowM3S&&q<=c.maxFlowM3S;
 const segments=r.segments.map(s=>{
  const c=ducts.get(s.id),f=finite(c.darcyFactor,'Darcy factor',.001,.2),k=finite(c.localK,'local K',0,1000),g=p.bim.elements.find(e=>e.id===s.id).geometry,w=g.wallThickness,a=g.width-2*w,b=g.height-2*w,D=g.section==='circle'?g.diameter-2*w:2*a*b/(a+b);
  if(!(D>0&&Number.isFinite(D)))throw new RangeError('invalid hydraulic diameter');
  const rooms=r.roomRows.filter(t=>t.pathIds.includes(s.id));
  const mass=rooms.some(t=>t.returnDryAirKgS===null)?null:rooms.reduce((m,t)=>m+t.returnDryAirKgS*(1+r.association.bindings.find(x=>x.spaceId===t.spaceId).roomAir.humidityRatio),0);
  const q=s.flowM3S,rho=q!==null&&q>0&&mass!==null?mass/q:null;
  const loss=rho===null?null:(f*s.lengthM/D+k)*rho/2*(q/s.innerAreaM2)**2;
  const covered=validFlow(q,c)&&loss!==null&&s.status==='pass-given-inputs';if(!covered)issue(s.id,'Prescribed duct duty or supplied coefficient range not demonstrated.');
  return {...s,objectSHA256:c.objectSHA256,coefficientSource:c.source,hydraulicDiameterM:D,moistMassKgS:mass,moistDensityKgM3:rho,darcyFactor:f,localK:k,designLossPa:loss,coefficientRangeCovered:covered};
 });
 const by=new Map(segments.map(s=>[s.id,s]));
 const paths=r.roomRows.map(t=>{
  const c=terms.get(t.objectId),k=finite(c.resistancePaPerM6S2,'terminal quadratic resistance',0,1e6),q=t.returnFlowM3S,terminalLoss=q===null?null:k*q*q,ss=t.pathIds.map(x=>by.get(x));
  const ductLoss=ss.some(s=>s.designLossPa===null)?null:ss.reduce((sum,s)=>sum+s.designLossPa,0),required=terminalLoss===null||ductLoss===null?null:terminalLoss+ductLoss;
  const covered=validFlow(q,c)&&ss.every(s=>s.coefficientRangeCovered);if(!covered)issue(t.objectId,'Terminal or route coefficient range not demonstrated.');
  const tolerance=1e-9*Math.max(1,available,required??0),capacity=covered&&required!==null&&available+tolerance>=required;
  if(!capacity)issue(t.objectId+'-capacity','Supplied collector suction cannot demonstrate prescribed return duty.');
  return {...t,objectSHA256:c.objectSHA256,terminalResistancePaPerM6S2:k,terminalSource:c.source,terminalLossPa:terminalLoss,ductLossPa:ductLoss,requiredPressurePa:required,availablePressurePa:available,additionalBalancePressurePa:capacity?Math.max(0,available-required):null,status:capacity?'pass-given-inputs':'not-demonstrated'};
 });
 const complete=paths.length>0&&paths.every(t=>t.requiredPressurePa!==null),critical=complete?Math.max(...paths.map(t=>t.requiredPressurePa)):null;
 const criticalSpaceIds=critical===null?[]:paths.filter(t=>Math.abs(t.requiredPressurePa-critical)<=1e-9*Math.max(1,critical)).map(t=>t.spaceId);
 const ductTable={id:'return-pressure-ducts',title:'Return duct prescribed-flow pressure loss',columns:[col('id','Duct'),col('levelId','Level'),col('flowM3S','Flow','m3/s'),col('hydraulicDiameterM','Net hydraulic diameter','m'),col('moistDensityKgM3','Moist density','kg/m3'),col('darcyFactor','Darcy f'),col('localK','Local K'),col('designLossPa','Loss','Pa'),col('coefficientSource','Coefficient source')],rows:segments};
 const pathTable={id:'return-pressure-paths',title:'Room to collector pressure and balancing requirement',columns:[col('spaceId','Room'),col('objectId','Terminal'),col('terminalLossPa','Terminal loss','Pa'),col('ductLossPa','Duct loss','Pa'),col('requiredPressurePa','Required','Pa'),col('availablePressurePa','Available','Pa'),col('additionalBalancePressurePa','Additional balancing','Pa'),col('status','Status'),col('terminalSource','Terminal source')],rows:paths};
 return {...upstream,toolId:'hvac.room-return-pressure.bim',status:issues.length?'requires-correction':'calculated',results:{...r,association:{...r.association,returnInputSHA256:r.association.inputSHA256,inputSHA256:await hashJSON(raw)},pressureSegments:segments,pressurePaths:paths,pressureBudget:{criticalRequiredPressurePa:critical,criticalSpaceIds,availablePressurePa:available,pressureSource,allPathsCovered:paths.every(t=>t.status==='pass-given-inputs')}},tables:[...upstream.tables,ductTable,pathTable],issues,limitations:[...upstream.limitations,'Prescribed return-flow pressure budget only. Uniform pressure at room reference and collector; sourced loss coefficients at supplied flow; no elevation buoyancy, junction pressure recovery, fan coupling, damper hardware, internal AHU connection, equipment selection or construction approval.']};
}
