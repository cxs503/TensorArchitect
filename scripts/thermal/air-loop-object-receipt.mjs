// WP-012 independent receiving aid, not a shared production contract or model writeback.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {checkJSON,hashJSON,csv,sha256} from '../../dist/core/production-data.js';
import {buildAirLoopConnectorThermal} from '../../dist/core/hvac/air-loop-connector-pressure.js';
import {buildRoomFanServiceDelivery} from '../../dist/core/hvac/room-fan-service-delivery.js';
const byId=(xs,key='id')=>{const m=new Map(xs.map(x=>[x[key],x]));if(m.size!==xs.length)throw new Error('duplicate '+key);return m;};
const need=(b,msg)=>{if(!b)throw new Error(msg);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-9*Math.max(1,Math.abs(a),Math.abs(b));
const get=(m,k)=>{need(m.has(k),'missing object '+k);return m.get(k);};
export async function receiveAirLoop(model,input,previous){
 for(const v of [model,input,previous])checkJSON(v);
 const p=normalizeBuildingProject(model),modelHash=await hashJSON(p),inputHash=await hashJSON(input);
 const c=input.connectorPressureInput.interfaceInput.combinedInput,service=c.returnPressureInput.returnInput.roomServiceInput;
 need(await hashJSON(normalizeBuildingProject(service.fanInput.project))===modelHash,'stale source model');
 const result=await buildAirLoopConnectorThermal(input),resultHash=await hashJSON(result),r=result.results;
 need(r.association.projectSHA256===modelHash&&r.association.inputSHA256===inputHash,'source association mismatch');
 need(await hashJSON(previous)===resultHash,'stored calculation differs from current replay');
 const base={projectId:p.id,modelRevision:p.revision,modelSHA256:modelHash,inputSHA256:inputHash,resultSHA256:resultHash,conditionId:service.conditionId,conditionSource:service.conditionSource,calculationTool:result.toolId,calculationVersion:result.version,calculationStatus:result.status,engineeringApproved:false,readyForConstruction:false,regulatoryComplianceChecked:false};
 const levelMap=byId(p.levels),buildingMap=byId(p.buildings),objects=byId(p.bim.elements),systems=byId(p.bim.systems);
 const activeRooms=byId([...p.spaces,...(p.bim.authoring?.rooms??[])].filter(s=>(p.bim.assignments.find(a=>a.objectId===s.id)?.phase??s.phase??'new')!=='demolished'));
 const demand=(await buildRoomFanServiceDelivery(service)).results,requirements=byId(demand.roomRows,'spaceId'),bindings=byId(demand.association.bindings,'spaceId'),topology=byId(c.loopInput.rooms,'spaceId'),returnTerminals=byId(c.returnPressureInput.returnInput.returns,'spaceId');
 const roomResults=byId(r.roomRows??[],'spaceId'),components=byId(r.components??[],'objectId'),equipment=byId(r.equipmentInterfaces.equipment,'objectId'),connectors=byId(r.connectorPressure.rows,'objectId');
 const roomRows=[];
 for(const [spaceId,room] of activeRooms){
  const req=requirements.get(spaceId),rr=roomResults.get(spaceId),t=topology.get(spaceId),minimum=req?Math.max(req.effectiveRequiredFlowM3S,get(topology,spaceId).minimumSupplyM3S):null;
  if(rr){need(req&&t,'unbound room result');const pass=rr.supplyFlowM3S>=minimum&&rr.supplyFlowM3S<=t.maximumSupplyM3S&&rr.outdoorDryAirKgS>=t.minimumOutdoorDryAirKgS;need(pass===rr.servicePassed,'room service mismatch');}
  roomRows.push({spaceId,levelId:room.levelId,terminalId:req?.terminalId??null,returnTerminalId:returnTerminals.get(spaceId)?.objectId??null,roomSHA256:bindings.get(spaceId)?.roomSHA256??null,sensibleW:req?.sensibleW??null,moistureKgS:req?.moistureKgS??null,minimumSupplyM3S:minimum,maximumSupplyM3S:t?.maximumSupplyM3S??null,minimumOutdoorDryAirKgS:t?.minimumOutdoorDryAirKgS??null,actualSupplyM3S:rr?.supplyFlowM3S??null,actualReturnM3S:rr?.returnFlowM3S??null,actualOutdoorDryAirKgS:rr?.outdoorDryAirKgS??null,serviceStatus:rr?(rr.servicePassed?'met-given-inputs':'unmet'):(req?'unresolved':'unmapped'),loadSource:req?.loadSource??null,minimumSupplySource:req?.minimumSupplySource??null,priorTerminalLimitSource:req?.priorTerminalLimitSource??null,loopRequirementSource:t?.source??null,mappingSource:bindings.get(spaceId)?.mappingSource??null});
 }
 for(const k of [...requirements.keys(),...roomResults.keys()])get(activeRooms,k);
 const ext=c.externalPressureInput.routeInput,boundaries=new Set([ext.outdoorRoute.boundary.objectId,ext.exhaustRoute.boundary.objectId]);
 const fanId=service.fanInput.fan.objectId,op=r.fan.operatingPoint,td=r.thermalDuty,thermal=td?.thermal;
 const objectRows=[],crossings=[];
 for(const e of p.bim.elements){
  if(e.phase==='demolished'||!['equipment','duct'].includes(e.category)||systems.get(e.systemId)?.discipline!=='mechanical')continue;
  const l=get(levelMap,e.levelId),b=get(buildingMap,l.buildingId),s=get(systems,e.systemId),q=components.get(e.id),eq=equipment.get(e.id),co=connectors.get(e.id),objectHash=await hashJSON(e),contextHash=await hashJSON({object:e,level:l,building:b,system:s});
  if(q){need(q.objectSHA256===objectHash,'stale component '+e.id);need(near(q.lossPa,q.lossK*q.flowM3S**2)&&near(q.inletPressurePa-q.outletPressurePa,q.lossPa),'pressure mismatch '+e.id);}
  if(eq)need(eq.objectContextSHA256===contextHash,'stale equipment context '+e.id);
  if(co)need(co.contextSHA256===contextHash&&(!q||near(co.lossPa,q.lossPa)),'stale connector context or loss '+e.id);
  const role=e.id===fanId?'fan':eq?.role??(boundaries.has(e.id)?'external-boundary':null),g=e.geometry;
  if(g.kind==='segment'){
   const a=g.start.map((n,i)=>n+[b.x,b.y,l.elevation][i]),z=g.end.map((n,i)=>n+[b.x,b.y,l.elevation][i]);
   for(const next of p.levels.filter(x=>x.buildingId===l.buildingId)){
    const plane=next.elevation;if((a[2]-plane)*(z[2]-plane)<0){const t=(plane-a[2])/(z[2]-a[2]);crossings.push({objectId:e.id,hostLevelId:l.id,crossedLevelId:next.id,systemId:s.id,xM:a[0]+t*(z[0]-a[0]),yM:a[1]+t*(z[1]-a[1]),zM:plane,status:'centerline-plane-crossing-needs-opening-and-coordination'});}
   }
  }
  objectRows.push({objectId:e.id,objectSHA256:objectHash,contextSHA256:contextHash,category:e.category,levelId:l.id,buildingId:b.id,systemId:s.id,role,path:q?.path??null,interfaceId:co?.interfaceId??null,flowM3S:q?.flowM3S??(e.id===fanId?op?.flowM3S??null:null),pressureLossPa:q?.lossPa??null,fanPressureRisePa:e.id===fanId?op?.fanTotalPressurePa??null:null,fanShaftPowerW:e.id===fanId?op?.shaftPowerW??null:null,coolingW:e.id===td?.coilObjectId?thermal?.coolingW??null:null,reheatW:e.id===td?.coilObjectId?thermal?.reheatW??null:null,condensateKgS:e.id===td?.coilObjectId?thermal?.condensateKgS??null:null,calculationCoverage:q?(q.withinRange?'pressure-calculated':'pressure-outside-range'):e.id===fanId?(op?'fan-operating-point':'fan-unresolved'):role?'geometry-reference-only':'unmapped',source:q?.source??e.description??null,installationStatus:'not-verified'});
 }
 const indexed=byId(objectRows,'objectId');for(const k of [...r.association.objectIds,...equipment.keys(),...boundaries])get(indexed,k);
 if(td){need(td.coilObjectSHA256===get(indexed,td.coilObjectId).objectSHA256,'coil binding mismatch');need(near(td.totalDryAirKgS,r.totalDryAirKgS),'thermal mass mismatch');}
 const numericService=!!r.conserved&&r.connectorPressure.allRangesCovered&&td?.capacityPassed===true&&td?.balanced===true&&roomRows.filter(x=>x.terminalId).every(x=>x.serviceStatus==='met-given-inputs');
 const coverage={mappedRooms:roomRows.filter(x=>x.terminalId).length,totalActiveModelRooms:roomRows.length,roomsMetGivenInputs:roomRows.filter(x=>x.serviceStatus==='met-given-inputs').length,pressureComponents:components.size,fanOperatingPoint:op?1:0,equipmentInterfaceObjects:equipment.size,connectorSegments:connectors.size,liveMechanicalDuctEquipmentObjects:objectRows.length,geometryReferenceOnlyObjects:objectRows.filter(x=>x.calculationCoverage==='geometry-reference-only').length,unmappedObjects:objectRows.filter(x=>x.calculationCoverage==='unmapped').map(x=>x.objectId),centerlinePlaneCrossings:crossings.length,realProjectDenominator:null};
 return {...base,numericServiceWithinDeclaredSlice:numericService,fullModelServiceVerified:false,installationVerified:false,annualEnergyVerified:false,coverage,roomRows,objectRows,crossings,issues:result.issues,limitations:['Mechanical duct/equipment inventory only; geometry reference is not a numerical component.','Level-plane centerline crossings are candidates, not slab-opening or clash verification; endpoint contacts and section envelopes are not covered.','One sourced design condition only, no manufacturer, actual installation, full building, annual energy or engineering approval.']};
}
export async function writeReceipt(dir,r){
 // Never overwrite a previous receipt. The JSON completion receipt is written last.
 await mkdir(dir);const files=[];
 for(const [name,rows] of [['rooms',r.roomRows],['objects',r.objectRows],['level-crossings',r.crossings]]){
  const keys=Object.keys(rows[0]??(name==='level-crossings'?{objectId:null,hostLevelId:null,crossedLevelId:null,systemId:null,xM:null,yM:null,zM:null,status:null}:{}));
  const safe=v=>typeof v==='string'&&/^[\s]*[=+\-@]/.test(v)?"'"+v:v;
  const file=name+'.csv',content=csv([['modelSHA256','inputSHA256','resultSHA256','conditionId',...keys],...rows.map(x=>[r.modelSHA256,r.inputSHA256,r.resultSHA256,r.conditionId,...keys.map(k=>safe(x[k]))])]);
  await writeFile(join(dir,file),content,{flag:'wx'});files.push({name:file,sha256:await sha256(content),rows:rows.length});
 }
 await writeFile(join(dir,'receipt.json'),JSON.stringify({...r,files},null,2)+'\n',{flag:'wx'});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [model,input,previous,out]=process.argv.slice(2);need(model&&input&&previous&&out,'usage: node air-loop-object-receipt.mjs model.json input.json calculation.json output-dir');
 const load=async f=>JSON.parse(await readFile(f,'utf8'));const receipt=await receiveAirLoop(await load(model),await load(input),await load(previous));await writeReceipt(out,receipt);console.log(JSON.stringify(receipt.coverage));
}
