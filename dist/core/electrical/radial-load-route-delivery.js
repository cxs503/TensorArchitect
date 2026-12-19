import {buildRadialRouteDelivery} from './radial-route-delivery.js';
import {buildRadialBackupDutyDelivery} from './radial-backup-duty-delivery.js';
import {solveRadialPQNetwork} from './radial-pq-network.js';
import {checkJSON,plain,text,finite,rows,hashJSON} from '../production-data.js';
const exact=(v,ks,l)=>{plain(v,ks,l);if(ks.some(k=>!Object.hasOwn(v,k)))throw new TypeError(l+' missing fields');return v;};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const inside=(v,r)=>v>=r.min/1000&&v<=r.max/1000;
const currentCheck=(a,l)=>a==null?'unresolved':a>l?'fail':Math.abs(a-l)<=1e-10*Math.max(1,a,l)&&a!==0?'requires-review':'pass';
// Separate balanced normal and prospective A-PE fault conditions; supplied
// phase impedance envelope must contain normal series impedance.
export async function buildRadialLoadRouteDelivery(raw){
 checkJSON(raw);exact(raw,['routeInput','normalInput','ratings'],'load route');
 // Own the validated inputs before the first asynchronous digest or route calculation.
 raw=structuredClone(raw);
 const route=await buildRadialRouteDelivery(raw.routeInput),rd=route.results,pq=raw.normalInput,n=raw.routeInput.protectionInput.network,normal=solveRadialPQNetwork(pq);
 const nodes=new Map(rd.association.nodes.map(v=>[v.nodeId,v])),edges=new Map(n.branches.map(b=>[b.id,b]));
 if(pq.sending.id!==n.sending.id||pq.nodes.length!==nodes.size-1||pq.branches.length!==edges.size)throw new RangeError('normal/fault topology mismatch');
 const v=pq.sending.lineVoltageV*1000/Math.sqrt(3);
 if(v<n.sending.voltageMV.min||v>n.sending.voltageMV.max)throw new RangeError('source voltage outside declared envelope');
 for(const l of pq.nodes)if(l.id===pq.sending.id||!nodes.has(l.id))throw new RangeError('unbound load node');
 const ratings=exact(raw.ratings,['source','branches'],'ratings'),sr=exact(ratings.source,['deviceId','maximumContinuousA','source'],'source rating');
 if(sr.deviceId!==raw.routeInput.protectionInput.sourceDevice.id)throw new RangeError('source device mismatch');
 const sourceRating=finite(sr.maximumContinuousA,'source rating',0,1e9);text(sr.source,'source rating data');
 const routes=new Map(rd.routes.map(r=>[r.branchId,r])),rm=new Map();
 for(const r of rows(ratings.branches,'branch ratings',100)){
  exact(r,['branchId','deviceId','phaseSectionMM2','ampacityA','ampacitySource','deviceContinuousA','deviceSource'],'branch rating');
  const b=routes.get(r.branchId);
  if(!b||rm.has(r.branchId)||b.deviceId!==r.deviceId||b.phaseSectionMM2!==r.phaseSectionMM2)throw new RangeError('conductor/device rating mismatch');
  finite(r.ampacityA,'ampacity',0,1e9);finite(r.deviceContinuousA,'device current',0,1e9);text(r.ampacitySource,'ampacity source');text(r.deviceSource,'device source');rm.set(r.branchId,r);
 }
 if(rm.size!==edges.size)throw new RangeError('incomplete ratings');
 for(const b of pq.branches){
  const e=edges.get(b.id),r=rm.get(b.id);
  if(!e||b.from!==e.from||b.to!==e.to)throw new RangeError('branch topology mismatch');
  if(!inside(b.resistanceOhmPerPhase,e.phaseLoop.resistanceMOhm)||!inside(b.reactanceOhmPerPhase,e.phaseLoop.reactanceMOhm))throw new RangeError('phase impedance mismatch');
  if(b.maximumLineCurrentA!==Math.min(r.ampacityA,r.deviceContinuousA))throw new RangeError('current limit not bound to ratings');
 }
 const duty=buildRadialBackupDutyDelivery(raw.routeInput.protectionInput,raw.routeInput.thermalInput),vn=new Map((normal.solution?.nodes??[]).map(v=>[v.id,v])),ib=new Map((normal.solution?.branches??[]).map(b=>[b.id,b]));
 const loadRows=pq.nodes.map(l=>{const x=vn.get(l.id),s=x?[x.minimumVoltage.status,x.maximumVoltage.status]:[];return {nodeId:l.id,objectId:nodes.get(l.id).objectId,realPowerW:l.realPowerW,reactivePowerVar:l.reactivePowerVar,lineVoltageV:x?.lineVoltageV??null,minimumLineVoltageV:l.minimumLineVoltageV,maximumLineVoltageV:l.maximumLineVoltageV,voltageStatus:!x?'unresolved':s.includes('fail')?'fail':s.includes('requires-review')?'requires-review':'pass',loadSource:l.source};});
 const branchRows=rd.routes.map(r=>{const b=ib.get(r.branchId),rating=rm.get(r.branchId),up=r.fromNodeId===pq.sending.id?pq.sending.lineVoltageV:vn.get(r.fromNodeId)?.lineVoltageV,down=vn.get(r.toNodeId)?.lineVoltageV;return {branchId:r.branchId,fromObjectId:r.fromObjectId,toObjectId:r.toObjectId,deviceId:r.deviceId,phaseSectionMM2:r.phaseSectionMM2,phaseLengthM:r.phaseLengthM,lineCurrentA:b?.lineCurrentA??null,ampacityA:rating.ampacityA,deviceContinuousA:rating.deviceContinuousA,currentStatus:b?.current.status??'unresolved',voltageDropV:up==null||down==null?null:up-down,realLossW:b?.realLossW??null,ampacitySource:rating.ampacitySource,deviceSource:rating.deviceSource};});
 const sourceCurrentA=normal.solution?normal.solution.sendingApparentVA/(Math.sqrt(3)*pq.sending.lineVoltageV):null,sourceStatus=currentCheck(sourceCurrentA,sourceRating);
 const sourceRow={objectId:nodes.get(pq.sending.id).objectId,deviceId:sr.deviceId,lineCurrentA:sourceCurrentA,maximumContinuousA:sourceRating,sourceStatus,apparentVA:normal.solution?.sendingApparentVA??null,realPowerW:normal.solution?.sendingRealPowerW??null,realLossW:normal.solution?.realLossW??null,ratingSource:sr.source};
 const all=rd.checksPassed&&normal.allProvidedNumericChecksPassed&&sourceStatus==='pass'&&duty.allDeclaredChecksPassed;
 const tables=[...route.tables,...duty.tables,
 {id:'radial-load-nodes',title:'Bound normal load and voltage schedule',columns:[col('nodeId','Node'),col('objectId','Equipment'),col('realPowerW','Real load','W'),col('reactivePowerVar','Reactive load','var'),col('lineVoltageV','Line voltage','V'),col('minimumLineVoltageV','Min voltage','V'),col('maximumLineVoltageV','Max voltage','V'),col('voltageStatus','Status'),col('loadSource','Load source')],rows:loadRows},
 {id:'radial-load-branches',title:'Bound normal feeder and rating schedule',columns:[col('branchId','Circuit'),col('fromObjectId','From'),col('toObjectId','To'),col('deviceId','Device'),col('phaseSectionMM2','Phase section','mm2'),col('phaseLengthM','Declared phase length','m'),col('lineCurrentA','Line current','A'),col('ampacityA','Declared ampacity','A'),col('deviceContinuousA','Device rating','A'),col('currentStatus','Status'),col('voltageDropV','Branch drop','V'),col('realLossW','Loss','W'),col('ampacitySource','Ampacity source'),col('deviceSource','Device source')],rows:branchRows},
 {id:'radial-load-source',title:'Bound source demand and rating schedule',columns:[col('objectId','Equipment'),col('deviceId','Device'),col('lineCurrentA','Line current','A'),col('maximumContinuousA','Device rating','A'),col('sourceStatus','Status'),col('apparentVA','Apparent demand','VA'),col('realPowerW','Real demand','W'),col('realLossW','Feeder loss','W'),col('ratingSource','Rating source')],rows:[sourceRow]}];
 return {...route,toolId:'electrical.radial-load-route-delivery.bim',version:'1.0.0',status:'requires-correction',results:{...rd,association:{...rd.association,routeInputSHA256:rd.association.inputSHA256,inputSHA256:await hashJSON(raw)},normal,duty,sourceRow,loadRows,branchRows,allDeclaredChecksPassed:all,checksPassed:all,backupThermalDutyChecked:true},tables,
 issues:[...route.issues.filter(i=>i.id!=='radial-route-incomplete'),...(!all?[{id:'radial-load-duty-checks',severity:'error',message:'Normal load or primary/backup protection/thermal checks not demonstrated.'}]:[]),{id:'radial-load-route-incomplete',severity:'error',message:'Actual cable geometry, verified device/material data, fire coordination, pricing and professional approval remain missing.'}],
 limitations:['Single building, exclusive straight carrier reference paths, balanced three-phase PQ normal load and separate A-PE fault conditions. No neutral sizing, harmonic, motor starting, cable fill or automatic equipment selection.','Supplied ampacity, continuous ratings, loads and impedance are not independently qualified. Actual cable geometry, fire coordination, pricing and professional approval remain incomplete.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
