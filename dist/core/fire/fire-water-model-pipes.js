/** WP-013: actual native straight hollow pipe geometry to the fire-water scenario solver. */
import {normalizeBuildingProject} from '../building-project.js';
import {engineeringGeometryFingerprint} from '../bim-engineering-math.js';
import {runFireWaterScenarios} from './fire-water-scenarios.js';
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
 return {projectId:p.id,sourceRevision:p.revision,geometryHash,pipeRows,totalPipeLengthM:pipeRows.reduce((s,p)=>s+p.lengthM,0),scenarioRows,result,modelPipeGeometryLinked:true,physicalConnectionsVerified:false,wholeBuildingFireCoverageVerified:false,engineeringApproved:false,limitations:['One building, straight circular hollow pipes only; endpoints checked only between mapped pipes, not pump, fittings or outlet installation.','Geometry fingerprint detects changes; not a signed receipt. Roughness, local losses, supply, demand, pump and electrical conditions must be explicit.']};
}
