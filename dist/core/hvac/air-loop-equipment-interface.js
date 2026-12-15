/** Source-bound centerline interfaces missing from the current ideal-junction air loop.
 * This is a diagnostic; connector resistance is deliberately not assumed zero. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {buildCombinedAirLoop} from './combined-air-loop.js';
import {buildSingleFanAirLoop} from './single-fan-air-loop.js';
const tol=.002;
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const exact=(o,k,l)=>{plain(o,k,l);if(k.some(v=>!Object.hasOwn(o,v)))throw new TypeError(l+' missing fields');};
export async function buildAirLoopEquipmentInterface(raw){
 checkJSON(raw);exact(raw,['combinedInput','mixerObjectId','connections'],'equipment interfaces');
 const c=raw.combinedInput,ri=c.returnPressureInput.returnInput,f=ri.roomServiceInput.fanInput,er=c.externalPressureInput.routeInput;
 const solved=await buildCombinedAirLoop(c),p=normalizeBuildingProject(f.project),projectSHA256=await hashJSON(p),a=solved.results.association;
 if(a.projectSHA256!==projectSHA256||a.inputSHA256!==await hashJSON(c))throw new RangeError('source pressure result mismatch');
 const objects=new Map(p.bim.elements.map(e=>[e.id,e])),mixer=id(raw.mixerObjectId);
 const internal=c.loopInput.internal,recirc=c.loopInput.recirculation;
 if(internal.length!==1||recirc.length!==1)throw new RangeError('one coil and one recirculation device required');
 const ids={collector:ri.collector.objectId,exhaust:er.exhaustRoute.device.objectId,outdoor:er.outdoorRoute.device.objectId,recirc:recirc[0].objectId,mixer,coil:internal[0].objectId,fan:f.fan.objectId};
 if(new Set(Object.values(ids)).size!==7||a.objectIds.includes(mixer))throw new RangeError('distinct equipment roles required');
 const {equipment,interfaces,allCenterlinesConnected}=await inspectAirLoopEquipmentGeometry(p,ids,a.objectIds,raw.connections,[['collector',ri.collector.portM],['exhaust',er.exhaustRoute.device.portM],['outdoor',er.outdoorRoute.device.portM],['fan',f.fan.portM]]);
 const issues=[...solved.issues,...interfaces.filter(x=>x.geometryStatus!=='centerline-connected').map(x=>({id:'interface-'+x.id,severity:'error',message:'Equipment interface '+x.geometryStatus})),{id:'interface-pressure',severity:'error',message:'Internal connection pressure losses and junction/port geometry are not represented by this check; ideal pressure solution is provisional.'}];
 const table={id:'air-loop-equipment-interfaces',title:'Equipment interface source-bound centerline checks',columns:[col('id','Interface'),col('fromObjectId','From'),col('toObjectId','To'),col('lengthM','Connector length','m'),col('maxGapM','Maximum endpoint gap','m'),col('geometryStatus','Centerline status'),col('pressureStatus','Pressure coverage')],rows:interfaces};
 const diagrams=[[0,1,'plan'],[0,2,'xz'],[1,2,'yz']].flatMap(([i,j,k])=>{const lines=interfaces.flatMap(x=>x.segments).map(s=>({a:[s.fromM[i],s.fromM[j]],b:[s.toM[i],s.toM[j]]})).filter(l=>distance(l.a,l.b)>1e-9);return lines.length?[{id:'air-interface-'+k,title:'AHU connector '+k,kind:'geometry',units:'m',lines,notes:['Reference centerline only; no installed port alignment, sizing or pressure approval.']}]:[];});
 return {...solved,toolId:'hvac.air-loop-equipment-interface.bim',status:'requires-correction',results:{...solved.results,association:{...a,combinedInputSHA256:a.inputSHA256,inputSHA256:await hashJSON(raw)},equipmentInterfaces:{equipment,interfaces,allCenterlinesConnected,pressureComplete:false,toleranceM:tol}},tables:[...solved.tables,table],diagrams:[...solved.diagrams,...diagrams],issues,limitations:[...solved.limitations,'Explicit box-surface points and hollow duct centerline continuity only. No port normal/section fit, fittings, clash, leakage, placement approval or connector pressure qualification. Missing connection loss is not zero.'],readyForConstruction:false};
}

/** Shared source-bound centerline check, used by both legacy and shared-tree adapters. */
export async function inspectAirLoopEquipmentGeometry(p,ids,occupiedObjectIds,connections,externalPorts=[]){
 const objects=new Map(p.bim.elements.map(e=>[e.id,e]));
 if(new Set(Object.values(ids)).size!==7||occupiedObjectIds.includes(ids.mixer))throw new RangeError('distinct equipment roles required');
 function ref(k,category,kind){const e=objects.get(id(k)),l=p.levels.find(v=>v.id===e?.levelId),b=p.buildings.find(v=>v.id===l?.buildingId),s=p.bim.systems.find(v=>v.id===e?.systemId);if(!e||!l||!b||s?.discipline!=='mechanical'||e.category!==category||e.geometry.kind!==kind||e.phase==='demolished')throw new RangeError('invalid live mechanical object '+k);return {e,l,b,s,origin:[b.x,b.y,l.elevation]};}
 const eq=Object.fromEntries(Object.entries(ids).map(([role,k])=>[role,ref(k,'equipment','box')]));
 if(Object.values(eq).some(v=>v.b.id!==eq.fan.b.id))throw new RangeError('one building required');
 const required=[['collector','exhaust'],['collector','recirc'],['recirc','mixer'],['outdoor','mixer'],['mixer','coil'],['coil','fan']];
 const expected=new Map(required.map(([a,b])=>[a+'-'+b,[a,b]])),given=new Map(),used=new Set(occupiedObjectIds),ports=new Map();
 for(const [role,point] of externalPorts)ports.set(role,[point]);
 function port(role,v){exact(v,['pointM','source'],'equipment port');const q=rows(v.pointM,'port point',3).map(x=>finite(x,'coordinate',-1e5,1e5));if(q.length!==3)throw new RangeError('3D port required');const {e,origin}=eq[role],g=e.geometry,[x,y,z]=q.map((n,i)=>n-origin[i]-[g.x,g.y,g.z][i]),t=g.rotation*Math.PI/180,k=[Math.cos(t)*x+Math.sin(t)*y,-Math.sin(t)*x+Math.cos(t)*y,z],size=[g.width,g.depth,g.height];if(k.some((n,i)=>n< -tol||n>size[i]+tol)||Math.min(...k.flatMap((n,i)=>[Math.abs(n),Math.abs(n-size[i])]))>tol)throw new RangeError('port not on equipment surface');const prior=ports.get(role)??[];if(prior.some(p=>distance(p,q)<=tol))throw new RangeError('duplicate or existing external port');ports.set(role,[...prior,q]);return {pointM:q,source:text(v.source,'port source')};}
 for(const v of rows(connections,'connections',6)){exact(v,['id','from','to','ducts'],'equipment connection');const key=id(v.id),roles=expected.get(key);if(!roles||given.has(key))throw new RangeError('unknown or duplicate equipment interface');const [fromRole,toRole]=roles,from=port(fromRole,v.from),to=port(toRole,v.to),segments=[];let last=from.pointM,maxGapM=0,lengthM=0;
  for(const d of rows(v.ducts,'interface duct chain',100)){exact(d,['objectId','objectContextSHA256','direction','source'],'interface duct');const k=id(d.objectId),r=ref(k,'duct','segment');if(used.has(k)||r.b.id!==eq.fan.b.id||r.s.id!==eq.mixer.s.id)throw new RangeError('reused or wrong-system connector');used.add(k);const contextSHA256=await hashJSON({object:r.e,level:r.l,building:r.b,system:r.s});if(contextSHA256!==d.objectContextSHA256)throw new RangeError('stale connector context');const g=r.e.geometry;if(!['start-to-end','end-to-start'].includes(d.direction)||!(g.wallThickness>0))throw new RangeError('directed hollow duct required');const ends=[g.start,g.end].map(q=>q.map((n,i)=>n+r.origin[i]));if(d.direction==='end-to-start')ends.reverse();const len=distance(...ends),w=g.wallThickness,area=g.section==='circle'?Math.PI*(g.diameter-2*w)**2/4:(g.width-2*w)*(g.height-2*w);if(!(len>0&&area>0))throw new RangeError('invalid connector dimensions');maxGapM=Math.max(maxGapM,distance(last,ends[0]));last=ends[1];lengthM+=len;segments.push({objectId:k,contextSHA256,levelId:r.l.id,fromM:ends[0],toM:ends[1],lengthM:len,innerAreaM2:area,source:text(d.source,'connector source')});}
  maxGapM=Math.max(maxGapM,distance(last,to.pointM));given.set(key,{from,to,segments,maxGapM,lengthM,geometryStatus:maxGapM<=tol?'centerline-connected':'disconnected'});
 }
 const equipment=await Promise.all(Object.entries(eq).map(async([role,r])=>({role,objectId:r.e.id,levelId:r.l.id,objectContextSHA256:await hashJSON({object:r.e,level:r.l,building:r.b,system:r.s})})));
 const interfaces=[...expected].map(([key,[u,v]])=>({id:key,fromObjectId:ids[u],toObjectId:ids[v],...(given.get(key)??{from:null,to:null,segments:[],maxGapM:null,lengthM:null,geometryStatus:'missing'}),pressureStatus:'not-demonstrated'}));
 const allCenterlinesConnected=interfaces.every(x=>x.geometryStatus==='centerline-connected');
 return {equipment,interfaces,allCenterlinesConnected,pressureComplete:false,toleranceM:tol};
}

 /** Shared-tree path roles must be at the actual adjacent ends of the solved network.
  * The result is a geometry diagnostic, not a connector-inclusive pressure result. */
export async function buildSharedTreeEquipmentInterfaces(raw){
 checkJSON(raw);exact(raw,['loopInput','mixerObjectId','connections'],'shared-tree equipment interfaces');
 const x=raw.loopInput;
 if(x.sharedTree!==true)throw new RangeError('shared tree required');
 const solved=await buildSingleFanAirLoop(x),p=normalizeBuildingProject(x.project),a=solved.results.association;
 if(a.projectSHA256!==await hashJSON(p)||a.inputSHA256!==await hashJSON(x))throw new RangeError('source pressure result mismatch');
 if(x.internal.length!==1||x.recirculation.length!==1)throw new RangeError('one coil and one recirculation device required');
 const ids={collector:x.commonReturn.at(-1).objectId,exhaust:x.exhaust[0].objectId,outdoor:x.outdoor.at(-1).objectId,recirc:x.recirculation[0].objectId,mixer:id(raw.mixerObjectId),coil:x.internal[0].objectId,fan:x.fan.objectId};
 const geometry=await inspectAirLoopEquipmentGeometry(p,ids,a.objectIds,raw.connections);
 return {schema:'tensorarchitect.shared-tree-equipment-interfaces/1',association:{projectSHA256:a.projectSHA256,loopInputSHA256:a.inputSHA256,inputSHA256:await hashJSON(raw)},geometry,idealPressureConserved:solved.results.conserved===true,status:'requires-correction',engineeringApproved:false,readyForConstruction:false,limitations:['Six explicit equipment centerlines only, not port orientation or section fit. Existing shared-tree external port geometry and connector pressure losses are not qualified. Ideal pressure result excludes connector losses.']};
}
