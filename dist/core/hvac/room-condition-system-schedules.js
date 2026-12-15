/** WP-012: editable schedules from one verified pressure and thermal revision.
 * New implementation; not recovered historical export bytes. Path rows are references,
 * not extra quantities or physical connection/installation evidence.
 */
import {csv} from '../production-data.js';
import {verifyRoomConditionPressureHandoff,verifyRoomConditionPressureThermalHandoff} from './room-condition-pressure-handoff.js';
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
const serialize=rows=>csv(rows.map(r=>r.map(safe)));
const must=(v,why)=>{if(!v)throw new RangeError(why);};
const index=(a,k)=>{const m=new Map(a.map(x=>[x[k],x]));must(m.size===a.length,'duplicate '+k);return m;};
const roomKeys=['spaceId','levelId','terminalId','sensibleW','moistureKgS','requiredFlowM3S','actualFlowM3S','actualDryAirKgS','outdoorDryAirKgS','sensibleCapacityW','moistureCapacityKgS','servicePassed'];
const componentKeys=['objectId','objectSHA256','path','lossK','specificVolumeM3PerKgDryAir','dryAirKgS','flowM3S','inletPressurePa','outletPressurePa','lossPa','withinRange','source'];

// Straight duct quantities only; model coordinates, not surveyed or installed geometry.
const ductGeometryKeys=['objectId','objectSHA256','path','levelId','buildingId','systemId','geometryStatus','section','startXM','startYM','startZM','endXM','endYM','endZM','lengthM','outerWidthM','outerHeightM','outerDiameterM','wallThicknessM','innerAreaM2','grossOuterLateralAreaM2','reason'];
export function measureScheduleDuct(project,element,component){
 const g=element.geometry,l=project.levels?.find(x=>x.id===element.levelId),b=project.buildings?.find(x=>x.id===l?.buildingId);
 const row={objectId:component.objectId,objectSHA256:component.objectSHA256,path:component.path,levelId:element.levelId,buildingId:b?.id,systemId:element.systemId,geometryStatus:'unmeasured',section:g?.section};
 const missing=reason=>({...row,reason});
 if(element.category!=='duct'||g?.kind!=='segment')return missing('No supported straight duct segment');
 const xyz=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite),origin=[b?.x,b?.y,l?.elevation];
 if(!xyz(origin)||!xyz(g.start)||!xyz(g.end))return missing('Missing finite building/level origin or endpoints');
 const a=g.start.map((v,i)=>v+origin[i]),z=g.end.map((v,i)=>v+origin[i]),lengthM=Math.hypot(...g.end.map((v,i)=>v-g.start[i]));
 const t=g.wallThickness,positive=v=>Number.isFinite(v)&&v>0;
 if(!xyz(a)||!xyz(z)||!positive(lengthM)||!positive(t))return missing('Invalid length or hollow wall thickness');
 let dimensions,innerAreaM2,perimeter;
 if(g.section==='rectangle'&&positive(g.width)&&positive(g.height)&&g.width>2*t&&g.height>2*t){dimensions={outerWidthM:g.width,outerHeightM:g.height};innerAreaM2=(g.width-2*t)*(g.height-2*t);perimeter=2*(g.width+g.height);}
 else if(g.section==='circle'&&positive(g.diameter)&&g.diameter>2*t){dimensions={outerDiameterM:g.diameter};innerAreaM2=Math.PI*(g.diameter-2*t)**2/4;perimeter=Math.PI*g.diameter;}
 else return missing('Unsupported or invalid hollow cross-section');
 const grossOuterLateralAreaM2=perimeter*lengthM;
 if(!positive(innerAreaM2)||!positive(grossOuterLateralAreaM2))return missing('Invalid calculated duct quantity');
 return {...row,...dimensions,geometryStatus:'straight-segment-reference',startXM:a[0],startYM:a[1],startZM:a[2],endXM:z[0],endYM:z[1],endZM:z[2],lengthM,wallThicknessM:t,innerAreaM2,grossOuterLateralAreaM2,reason:null};
}

/** Projection only: arguments must come from verified production results.
 * Public production callers must use buildRoomConditionSystemSchedules below.
 */
export function projectVerifiedRoomSystemSchedules(input,pressure,thermal){
 const a=thermal.association,pa=pressure.association;
 must(a.projectSHA256===pa.projectSHA256&&a.pressureHandoffInputSHA256===pa.pressureHandoffInputSHA256,'different pressure and thermal revision');
 const identities=['projectSHA256','pressureHandoffInputSHA256','pressureThermalInputSHA256','conditionId','pressureStatus','thermalStatus'];
 const summary=[[...identities,'loadCalculated','roomCount','servicePassedRooms','actualFlowM3S','totalDryAirKgS','outdoorDryAirKgS','fanPressurePa','shaftPowerW','coolingW','reheatW','condensateKgS','capacityPassed','pressureReason','thermalReason']];
 const rooms=[[...identities,...roomKeys,'issues']];
 const components=[[...identities,...componentKeys]];
 const devices=[[...identities,'objectId','objectSHA256','role','flowM3S','dryAirKgS','pressurePa','shaftPowerW','coolingW','reheatW','condensateKgS','capacityPassed','source']];
 const paths=[[...identities,'pathId','spaceId','sequence','objectId','objectSHA256']];
 const ductGeometry=[[...identities,...ductGeometryKeys]];
 const tBy=index(thermal.conditions,'conditionId'),lBy=index(input.loopConditions,'conditionId');
 must(tBy.size===pressure.conditions.length,'different condition coverage');
 for(const p of pressure.conditions){
  const t=tBy.get(p.conditionId);must(t&&t.pressureStatus===p.status,'different condition status');
  const prefix=[a.projectSHA256,a.pressureHandoffInputSHA256,a.pressureThermalInputSHA256,p.conditionId,p.status,t.status];
  const r=p.actualFlowM3S!=null&&p.delivery?.results?.conserved?p.delivery.results:null;
  const d=t.thermalDelivery?.results?.thermalDuty,op=r?.fan?.operatingPoint;
  summary.push([...prefix,p.coverage.loadCalculated,p.roomRows.length,p.servicePassedRooms,p.actualFlowM3S,r?.totalDryAirKgS,r?.outdoorDryAirKgS,op?.fanTotalPressurePa,op?.shaftPowerW,d?.thermal?.coolingW,d?.thermal?.reheatW,d?.thermal?.condensateKgS,d?.capacityPassed,p.reason,t.reason]);
  for(const row of p.roomRows)rooms.push([...prefix,...roomKeys.map(k=>row[k]),(row.issues??[]).join('; ')]);
  if(!r)continue;
  const loop=lBy.get(p.conditionId)?.loopInput;must(loop,'missing verified loop input');
  const by=index(r.components,'objectId'),elements=index(loop.project.bim.elements,'id'),used=new Set();
  for(const c of r.components){
   const element=elements.get(c.objectId);must(element,'unknown pressure object');
   components.push([...prefix,...componentKeys.map(k=>c[k])]);
   if(element.category==='duct'){const q=measureScheduleDuct(loop.project,element,c);ductGeometry.push([...prefix,...ductGeometryKeys.map(k=>q[k])]);}
   if(element.category==='equipment')devices.push([...prefix,c.objectId,c.objectSHA256,d?.coilObjectId===c.objectId?'coil':'pressure-equipment',c.flowM3S,c.dryAirKgS,c.lossPa,null,d?.coilObjectId===c.objectId?d.thermal.coolingW:null,d?.coilObjectId===c.objectId?d.thermal.reheatW:null,d?.coilObjectId===c.objectId?d.thermal.condensateKgS:null,d?.coilObjectId===c.objectId?d.capacityPassed:null,c.source]);
  }
  must(!by.has(loop.fan.objectId)&&elements.has(loop.fan.objectId),'invalid fan identity');
  devices.push([...prefix,loop.fan.objectId,loop.fan.objectSHA256,'fan',op.flowM3S,r.totalDryAirKgS,op.fanTotalPressurePa,op.shaftPowerW,null,null,null,null,loop.fan.curveSource]);
  const path=(name,space,group)=>{const seen=new Set();for(const [i,x] of group.entries()){
   const c=by.get(x.objectId);must(c&&c.objectSHA256===x.objectSHA256&&!seen.has(c.objectId),'invalid path membership');
   seen.add(c.objectId);used.add(c.objectId);paths.push([...prefix,name,space,i+1,c.objectId,c.objectSHA256]);
  }};
  for(const x of loop.rooms){path('supply',x.spaceId,[...loop.commonSupply,...x.supply]);path('return',x.spaceId,[...x.return,...loop.commonReturn]);}
  for(const k of ['internal','recirculation','outdoor','exhaust'])path(k,null,loop[k]);
  must(used.size===by.size,'unreferenced pressure component');
 }
 const tables={summary,rooms,components,devices,paths,ductGeometry};
 return {schema:'tensorarchitect.room-condition-system-schedules/1',association:a,tables:Object.fromEntries(Object.entries(tables).map(([k,v])=>[k,{rowCount:v.length-1,csv:serialize(v)}])),engineeringApproved:false,readyForConstruction:false,limitations:['Pressure components are unique per condition; paths are ordered references, not physical port validation or additional quantities. Device rows are calculation candidates, not selected or installed devices. Duct quantities are per condition, not additive across conditions; gross straight outer lateral area excludes fittings, joints, insulation, supports and waste. Unmeasured ducts retain rows without fabricated quantities. Blank values denote unavailable or not applicable; no construction approval.']};
}
export async function buildRoomConditionSystemSchedules(raw,receipt){
 const thermal=await verifyRoomConditionPressureThermalHandoff(raw,receipt);
 const pressure=await verifyRoomConditionPressureHandoff(raw.pressureInput,raw.pressureReceipt);
 return projectVerifiedRoomSystemSchedules(raw.pressureInput,pressure,thermal);
}
