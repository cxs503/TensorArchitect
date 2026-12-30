/** WP-013: actual native straight hollow pipe geometry to the fire-water scenario solver. */
import {normalizeBuildingProject} from '../building-project.js';
import {engineeringGeometryFingerprint} from '../bim-engineering-math.js';
import {runFireWaterScenarios} from './fire-water-scenarios.js';
import {buildFireWaterReviewSchedule} from './fire-water-review-schedule.js';
import {checkJSON,plain,hashJSON,sha256,utf8,csv,validateFileNames,canonicalJSON} from '../production-data.js';
const check=(ok,message)=>{if(!ok)throw new RangeError(message);};
export function runFireWaterModelPipes(raw){
 const p=normalizeBuildingProject(raw.project);
 check(raw.projectId===p.id&&raw.sourceRevision===p.revision,'stale project identity or revision');
 check(Array.isArray(raw.bindings)&&raw.bindings.length>0,'pipe bindings required');
 const input=JSON.parse(JSON.stringify(raw.fireWaterInput)),network=input.network;
 const nodes=new Map(network.nodes.map(n=>[n.id,n])),pipes=new Map(network.links.filter(l=>l.kind==='pipe').map(l=>[l.id,l]));
 const elements=new Map(p.bim.elements.map(e=>[e.id,e])),levels=new Map(p.levels.map(l=>[l.id,l])),buildings=new Map(p.buildings.map(b=>[b.id,b]));
 const assignments=new Map((p.bim.assignments??[]).map(a=>[a.objectId,a]));
 const ids=new Set(),bound=new Set(),positions=new Map(),buildingIds=new Set(),pipeRows=[];
 function endpoint(nodeId,point){
  check(nodes.has(nodeId),'unknown pipe endpoint node');
  check(Math.abs(nodes.get(nodeId).elevationM-point[2])<=1e-6,'pipe endpoint elevation mismatch');
  const prev=positions.get(nodeId);
  check(!prev||Math.hypot(...point.map((v,i)=>v-prev[i]))<=1e-6,'pipe endpoint coordinate mismatch');
  positions.set(nodeId,point);
 }
 for(const b of raw.bindings){
  check(b&&b.confirmed===true&&typeof b.source==='string'&&b.source.trim()&&typeof b.reversed==='boolean','unconfirmed pipe mapping');
  check(pipes.has(b.linkId)&&!bound.has(b.linkId)&&!ids.has(b.objectId),'unknown or duplicate pipe mapping');
  const e=elements.get(b.objectId),g=e?.geometry,l=levels.get(e?.levelId),building=buildings.get(l?.buildingId);
  check(e?.category==='pipe'&&(assignments.get(e.id)?.phase??e.phase)!=='demolished'&&g?.kind==='segment'&&g.section==='circle'&&l&&building,'unsupported or inactive native pipe');
  check(g.wallThickness>0&&g.diameter>2*g.wallThickness,'explicit hollow pipe geometry required');
  const link=pipes.get(b.linkId);
  check(!Object.hasOwn(link,'lengthM')&&!Object.hasOwn(link,'diameterM'),'duplicate pipe geometry input');
  const point=a=>[a[0]+building.x,a[1]+building.y,a[2]+l.elevation];
  const startM=point(b.reversed?g.end:g.start),endM=point(b.reversed?g.start:g.end);
  endpoint(link.from,startM);endpoint(link.to,endM);
  const lengthM=Math.hypot(...endM.map((v,i)=>v-startM[i])),diameterM=g.diameter-2*g.wallThickness;
  check(lengthM>0&&diameterM>0,'invalid pipe geometry');
  link.lengthM=lengthM;link.diameterM=diameterM;
  ids.add(e.id);bound.add(link.id);buildingIds.add(building.id);
  pipeRows.push({linkId:link.id,objectId:e.id,levelId:l.id,buildingId:building.id,from:link.from,to:link.to,startM,endM,lengthM,innerDiameterM:diameterM,outerDiameterM:g.diameter,wallThicknessM:g.wallThickness,source:b.source});
 }
 check(bound.size===pipes.size,'unmapped hydraulic pipe');
 check(buildingIds.size===1,'cross-building pipe network unsupported');
 const geometryHash=engineeringGeometryFingerprint(p,[...ids]);
 check(raw.expectedGeometryHash===geometryHash,'stale pipe geometry fingerprint');
 const result=runFireWaterScenarios(input);
 const scenarioRows=result.results.map(s=>({scenarioId:s.scenario.id,status:s.status,pipes:pipeRows.map(p=>{
  const h=s.hydraulic.results.links.find(l=>l.id===p.linkId);
  const usable=s.hydraulic.results.converged&&s.hydraulic.results.hydraulicallyAdmissible;
  return {linkId:p.linkId,objectId:p.objectId,flowM3S:usable?h.flowM3S:null,headLossM:usable?h.computedHeadLossM:null,velocityMS:usable?h.velocityMS:null};
 })}));
 return {projectId:p.id,sourceRevision:p.revision,geometryHash,resolvedFireWaterInput:input,pipeRows,totalPipeLengthM:pipeRows.reduce((s,p)=>s+p.lengthM,0),scenarioRows,result,modelPipeGeometryLinked:true,physicalConnectionsVerified:false,wholeBuildingFireCoverageVerified:false,engineeringApproved:false,limitations:['One building, straight circular hollow pipes only; endpoints checked only between mapped pipes, not pump, fittings or outlet installation.','Geometry fingerprint detects changes; not a signed receipt. Roughness, local losses, supply, demand, pump and electrical conditions must be explicit.']};
}

/** Replay model-derived geometry through the existing review schedule, not a second input geometry. */
export async function buildFireWaterModelPipeHandoff(raw){
 checkJSON(raw);plain(raw,['modelInput','outletLevels'],'model pipe handoff');
 const input=structuredClone(raw),model=runFireWaterModelPipes(input.modelInput),project=normalizeBuildingProject(input.modelInput.project);
 const levels=new Map(project.levels.map(l=>[l.id,l])),buildingId=model.pipeRows[0].buildingId;
 check(Array.isArray(input.outletLevels)&&input.outletLevels.every(a=>levels.get(a?.levelId)?.buildingId===buildingId),'outlet level outside mapped building');
 const review=buildFireWaterReviewSchedule({fireInput:model.resolvedFireWaterInput,outletLevels:input.outletLevels});
 check(canonicalJSON(model.result)===canonicalJSON(review.result),'inconsistent model hydraulic replay');
 const association={projectId:model.projectId,sourceRevision:model.sourceRevision,geometryHash:model.geometryHash,inputSHA256:await hashJSON(input)};
 const safe=v=>typeof v==='string'&&(/^[\s]*[=+@-]|^[\t\r\n]/.test(v))?"'"+v:v;
 const table=(name,keys,rows)=>({name,mime:'text/csv',content:csv([keys,...rows.map(r=>keys.map(k=>safe(r[k])))])});
 const pipeRows=model.pipeRows.map(p=>({...p,startM:p.startM.join(';'),endM:p.endM.join(';')}));
 const pumpRows=model.result.results.flatMap(s=>(s.pumpElectrical?.pumpRows??[]).map(p=>({...p,scenarioId:s.scenario.id,scenarioStatus:s.status,dutyStatus:s.pumpElectrical.status})));
 const dutyRows=model.result.results.map(s=>({scenarioId:s.scenario.id,status:s.status,durationS:s.scenario.durationS,electricalStatus:s.pumpElectrical?.status??'not-requested',runningPowerW:s.pumpElectrical?.runningPowerW??null,runningEnergyWh:s.pumpElectrical?.runningEnergyWh??null,distributionStatus:s.pumpDistribution?.status??'not-requested',sourceId:s.pumpDistribution?.sourceId??null,sourceDemandW:s.pumpDistribution?.sourceDemandW??null,sourceBalanceResidualW:s.pumpDistribution?.sourceBalanceResidualW??null}));
 const files=[...review.files,table('fire-model-pipes.csv',['objectId','linkId','levelId','buildingId','from','to','startM','endM','lengthM','innerDiameterM','outerDiameterM','wallThicknessM','source'],pipeRows),table('fire-model-pump-duty.csv',['scenarioId','scenarioStatus','dutyStatus','linkId','status','issue','source','flowM3S','headGainM','wireToWaterEfficiency','hydraulicW','wireInputW','lossW','auxiliaryW','runningW','runningWh','balanceResidualW'],pumpRows),table('fire-model-scene-power.csv',['scenarioId','status','durationS','electricalStatus','runningPowerW','runningEnergyWh','distributionStatus','sourceId','sourceDemandW','sourceBalanceResidualW'],dutyRows)];
 // Distribution is an optional declared scenario calculation, never an installed-system receipt.
 if(Object.hasOwn(model.resolvedFireWaterInput,'pumpDistribution')){
  const scenes=[],circuits=[],bindings=[],checks=[];
  for(const s of model.result.results){
   const d=s.pumpDistribution,r=d.distribution?.results,scenarioId=s.scenario.id;
   scenes.push({scenarioId,scenarioStatus:s.status,distributionStatus:d.status,issue:d.issue,sourceId:d.sourceId,source:d.source,backgroundDemandW:d.backgroundDemandW,sourceDemandW:d.sourceDemandW,sourceBalanceResidualW:d.sourceBalanceResidualW,sourceReactivePowerVar:r?.source.reactivePowerVar,sourceApparentPowerVA:r?.source.apparentPowerVA,sourceCurrentA:r?.source.currentA,sourceCapacityVA:r?.source.capacityVA,circuitCount:r?.circuits.length??null,checkCount:r?.checks.length??null});
   for(const c of r?.circuits??[])circuits.push({...c,scenarioId,distributionStatus:d.status,circuitId:c.id});
   for(const b of d.pumpLoads)bindings.push({...b,scenarioId,distributionStatus:d.status});
   for(const c of r?.checks??[])checks.push({...c,scenarioId,distributionStatus:d.status,checkId:c.id});
  }
  files.push(table('fire-model-distribution-scenes.csv',['scenarioId','scenarioStatus','distributionStatus','issue','sourceId','source','backgroundDemandW','sourceDemandW','sourceBalanceResidualW','sourceReactivePowerVar','sourceApparentPowerVA','sourceCurrentA','sourceCapacityVA','circuitCount','checkCount'],scenes),table('fire-model-distribution-circuits.csv',['scenarioId','distributionStatus','circuitId','parentId','name','realPowerW','reactivePowerVar','apparentPowerVA','currentA','ampacityA','ratingA','voltageDropV','cumulativeVoltageDropV','receivingVoltageV','absoluteVoltageDeviationFraction','conventionalOperatingCurrentA','breakingCapacityA','prospectiveShortCircuitA'],circuits),table('fire-model-distribution-bindings.csv',['scenarioId','distributionStatus','linkId','circuitId','loadId','runningW','source'],bindings),table('fire-model-distribution-checks.csv',['scenarioId','distributionStatus','checkId','title','actual','operator','limit','unit','source','status'],checks));
 }
 validateFileNames(files);
 const fileIndex=await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})));
 const manifest={schema:'tensorarchitect.fire-water-model-pipe-handoff/1',association,status:review.status,pipeCount:pipeRows.length,totalPipeLengthM:model.totalPipeLengthM,scenarioCount:dutyRows.length,missingLevelOutletIds:review.missingLevelOutletIds,untestedOutletIds:review.untestedOutletIds,fileIndex,physicalConnectionsVerified:false,wholeBuildingFireCoverageVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:[...model.limitations,...review.limitations,'CSV review and replay only; pump equipment/ports, actual installation and receiving CAD client remain unverified.']};
 files.push({name:'fire-model-pipe-manifest.json',mime:'application/json',content:JSON.stringify(manifest,null,2)+'\n'});validateFileNames(files);
 return {...manifest,files};
}
export async function verifyFireWaterModelPipeHandoff(raw,files){
 checkJSON(files);check(Array.isArray(files),'handoff files required');
 for(const f of files){plain(f,['name','mime','content'],'handoff file');check(typeof f.content==='string'&&typeof f.mime==='string','invalid handoff file');}
 validateFileNames(files);
 const expected=await buildFireWaterModelPipeHandoff(raw),actual=new Map(files.map(f=>[f.name,f]));
 check(files.length===expected.files.length,'model pipe handoff file mismatch');
 for(const f of expected.files){const got=actual.get(f.name);check(got?.mime===f.mime&&got.content===f.content,'model pipe handoff file mismatch: '+f.name);}
 return {association:expected.association,status:expected.status,fileCount:expected.files.length,byteIdentityVerified:true,engineeringApproved:false,readyForConstruction:false};
}
