/** Bind sourced room cooling/moisture loads to the existing current-BIM
 * fixed-speed fan delivery. A capacity screen, not a room equilibrium design. */
import {normalizeBuildingProject} from '../building-project.js';
import {authoringClearHeight} from '../bim-authoring.js';
import {pointInWalkableSpace} from '../bim-rules-spatial.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON} from '../production-data.js';
import {psychrometricState} from './psychrometrics.js';
import {FAN_TREE_TOOL,runFanTreeProductionTool} from '../project-tasks/fan-tree-production.js';
const exact=(o,keys,label)=>{plain(o,keys,label);if(keys.some(k=>!Object.hasOwn(o,k)))throw new TypeError(label+' missing fields');return o;};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
export async function buildRoomFanServiceDelivery(raw){
 checkJSON(raw);exact(raw,['fanInput','conditionId','conditionSource','supply','rooms'],'room fan service');
 const f=raw.fanInput,project=normalizeBuildingProject(f.project),digest=await hashJSON(project);
 if(digest!==f.expectedProjectSHA256)throw new RangeError('stale project digest');
 const conditionId=id(raw.conditionId),conditionSource=text(raw.conditionSource,'condition source');
 const supply=psychrometricState(raw.supply),rho=(1+supply.humidityRatio)/supply.specificVolumeM3PerKgDryAir;
 if(typeof f.fan?.densityKgM3!=='number'||Math.abs(f.fan.densityKgM3-rho)>1e-8*rho)throw new RangeError('fan density inconsistent with declared supply state');
 const terminalIds=new Set(f.terminals.map(t=>t.id)),roomIds=new Set(),seen=new Set(),roomRows=[],bindings=[];
 const buildingIds=new Set();
 const authored=project.bim?.authoring?.rooms??[],phase=r=>project.bim.assignments.find(a=>a.objectId===r.id)?.phase??r.phase??'new';
 const allRooms=[...project.spaces.map(room=>({room,kind:'rectangular'})),...authored.map(room=>({room,kind:'authored-profile'}))].filter(v=>phase(v.room)!=='demolished');
 const contains=({room,kind},x,y)=>kind==='rectangular'?x>=room.x&&x<=room.x+room.width&&y>=room.y&&y<=room.y+room.depth:pointInWalkableSpace([x,y],room.profile,room.holes);
 // A center within 0.1 micrometre of any profile edge is ambiguous, including hole edges.
 const nearBoundary=(room,x,y)=>[room.profile,...room.holes].some(ring=>ring.some(([ax,ay],i)=>{
  const [bx,by]=ring[(i+1)%ring.length],dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
  return Math.hypot(x-ax-t*dx,y-ay-t*dy)<=1e-7;
 }));
 for(const r of rows(raw.rooms,'room demand',300)){
  exact(r,['spaceId','terminalId','temperatureC','relativeHumidity','sensibleW','moistureKgS','minimumSupplyM3S','stateSource','loadSource','minimumSupplySource','mappingSource'],'room demand');
  const spaceId=id(r.spaceId),terminalId=id(r.terminalId);
  if(roomIds.has(spaceId)||seen.has(terminalId)||!terminalIds.has(terminalId))throw new RangeError('duplicate or unknown room/terminal binding');
  const entry=allRooms.find(s=>s.room.id===spaceId),room=entry?.room,terminal=project.bim.elements.find(e=>e.id===terminalId);
  if(!room||!terminal||terminal.levelId!==room.levelId||terminal.geometry.kind!=='box')throw new RangeError('room and terminal level/geometry mismatch');
  const g=terminal.geometry,a=g.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
  // Declared equipment envelope center, not certification of diffuser air throw.
  const x=g.x+c*g.width/2-s*g.depth/2,y=g.y+s*g.width/2+c*g.depth/2;
  if(!contains(entry,x,y)||entry.kind==='authored-profile'&&nearBoundary(room,x,y))throw new RangeError('terminal center outside declared room or on ambiguous profile boundary');
  if(allRooms.some(v=>v.room.id!==spaceId&&v.room.levelId===room.levelId&&contains(v,x,y)))throw new RangeError('terminal center has ambiguous room identity');
  const level=project.levels.find(l=>l.id===room.levelId),building=project.buildings.find(b=>b.id===level.buildingId);if(g.z+g.height/2<0||g.z+g.height/2>(entry.kind==='authored-profile'?authoringClearHeight(project,room.levelId):level.height))throw new RangeError('terminal center outside room level');buildingIds.add(building.id);
  const stateSource=text(r.stateSource,'room state source'),loadSource=text(r.loadSource,'room load source'),minimumSupplySource=text(r.minimumSupplySource,'minimum total supply source'),mappingSource=text(r.mappingSource,'room mapping source');
  const roomAir=psychrometricState({temperatureC:r.temperatureC,relativeHumidity:r.relativeHumidity,pressurePa:supply.pressurePa,sources:{temperatureC:stateSource,relativeHumidity:stateSource,pressurePa:supply.sources.pressurePa}});
  const sensibleW=finite(r.sensibleW,'room sensible cooling',0,1e9),moistureKgS=finite(r.moistureKgS,'room moisture generation',0,100),minimumSupplyM3S=finite(r.minimumSupplyM3S,'minimum total supply',0,1000);
  const sensiblePerKg=(1006+1860*supply.humidityRatio)*(roomAir.temperatureC-supply.temperatureC),moisturePerKg=roomAir.humidityRatio-supply.humidityRatio;
  // This slice does not admit heating, humidifying, or a zero/negative cooling or drying potential.
  if(!(sensiblePerKg>0&&moisturePerKg>0))throw new RangeError('unsupported nonpositive room cooling/drying potential');
  const sensibleFlowM3S=sensibleW/sensiblePerKg*supply.specificVolumeM3PerKgDryAir,moistureFlowM3S=moistureKgS/moisturePerKg*supply.specificVolumeM3PerKgDryAir;
  const requiredFlowM3S=finite(Math.max(minimumSupplyM3S,sensibleFlowM3S,moistureFlowM3S),'derived room airflow',0,1000);
  roomIds.add(spaceId);seen.add(terminalId);
  const roomSHA256=await hashJSON(entry.kind==='authored-profile'?{room,level,building,clearHeightM:authoringClearHeight(project,room.levelId)}:{room,level,building}),terminalSHA256=await hashJSON({terminal,level,building});
  bindings.push({spaceId,terminalId,roomGeometryKind:entry.kind,roomSHA256,terminalSHA256,levelId:room.levelId,buildingId:building.id,stateSource,loadSource,minimumSupplySource,mappingSource,roomAir,sensiblePerKg,moisturePerKg});
  roomRows.push({spaceId,terminalId,levelId:room.levelId,sensibleW,moistureKgS,minimumSupplyM3S,sensibleFlowM3S,moistureFlowM3S,requiredFlowM3S,loadSource,minimumSupplySource});
 }
 if(!roomRows.length||seen.size!==terminalIds.size||buildingIds.size!==1)throw new RangeError('all terminals in one building require room bindings');
 // The old required airflow is an additional explicit floor, never silently weakened.
 const effectiveInput=structuredClone(f);
 for(const t of effectiveInput.terminals){
  const row=roomRows.find(r=>r.terminalId===t.id),old=finite(t.requiredFlowM3S,'prior terminal demand',0,1000);
  row.priorTerminalFlowM3S=old;row.priorTerminalLimitSource=text(t.limitSource,'prior terminal limit source');row.effectiveRequiredFlowM3S=Math.max(old,row.requiredFlowM3S);
  t.requiredFlowM3S=row.effectiveRequiredFlowM3S;
  // Keep original source in the immutable input; do not pretend to qualify it.
  t.limitSource='maximum of supplied terminal demand and room load/supply demand; see room service input';
 }
 const fan=await runFanTreeProductionTool(FAN_TREE_TOOL,effectiveInput);
 const analysis=fan.results.analysis,issues=[...fan.issues];
 for(const row of roomRows){
  const b=bindings.find(x=>x.terminalId===row.terminalId),t=analysis.network?.terminals.find(x=>x.id===row.terminalId);
  row.actualFlowM3S=t?.flowM3S??null;
  row.availableSensibleW=t?t.flowM3S/supply.specificVolumeM3PerKgDryAir*b.sensiblePerKg:null;
  row.availableMoistureRemovalKgS=t?t.flowM3S/supply.specificVolumeM3PerKgDryAir*b.moisturePerKg:null;
  row.status=t&&t.servicePassed&&t.withinCoefficientRange?'pass-given-inputs':'not-demonstrated';
  if(row.status!=='pass-given-inputs')issues.push({id:'room-service-'+row.spaceId,severity:'error',message:'Room terminal demand or applicable coefficient range not demonstrated.'});
 }
 const uncoveredSpaceIds=allRooms.filter(v=>v.kind==='rectangular'&&!roomIds.has(v.room.id)).map(v=>v.room.id);
 const uncoveredAuthoredRoomIds=allRooms.filter(v=>v.kind==='authored-profile'&&!roomIds.has(v.room.id)).map(v=>v.room.id);
 const totalRequiredFlowM3S=roomRows.reduce((sum,r)=>sum+r.effectiveRequiredFlowM3S,0);
 const table={id:'room-fan-service',title:'Room cooling, moisture and total supply service (capacity only)',columns:[col('spaceId','Room'),col('terminalId','Terminal'),col('levelId','Level'),col('sensibleW','Sensible demand','W'),col('moistureKgS','Moisture generation','kg/s'),col('minimumSupplyM3S','Minimum total supply','m3/s'),col('sensibleFlowM3S','Sensible flow','m3/s'),col('moistureFlowM3S','Moisture flow','m3/s'),col('priorTerminalFlowM3S','Prior demand','m3/s'),col('priorTerminalLimitSource','Prior demand source'),col('effectiveRequiredFlowM3S','Effective required','m3/s'),col('actualFlowM3S','Solved flow','m3/s'),col('availableSensibleW','Sensible capacity','W'),col('availableMoistureRemovalKgS','Moisture capacity','kg/s'),col('status','Status'),col('loadSource','Load source'),col('minimumSupplySource','Supply source')],rows:roomRows};
 return {toolId:'hvac.room-fan-service.bim',discipline:'hvac',version:'1.0.0',status:issues.length?'requires-correction':'calculated',results:{association:{...fan.results.association,inputSHA256:await hashJSON(raw),conditionId,conditionSource,bindings},supply,roomRows,totalRequiredFlowM3S,uncoveredSpaceIds,allProjectRectangularSpacesMapped:uncoveredSpaceIds.length===0,uncoveredAuthoredRoomIds,allProjectRoomObjectsMapped:uncoveredSpaceIds.length===0&&uncoveredAuthoredRoomIds.length===0,fan:fan.results,declaredRoomCapacityPassed:!issues.length},tables:[...fan.tables,table],diagrams:fan.diagrams,issues,limitations:[...fan.limitations,'One selected design condition, one active rectangular or authored-profile room per terminal (terminal center only; no full envelope or room-overlap certification), homogeneous supplied terminal air state and constant-density network. Provided loads not calculated or independently qualified here.','Minimum total supply is not outdoor-air ventilation. Capacity check does not establish room temperature/humidity equilibrium, comfort, controls, energy, coil selection or full-building coverage.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
