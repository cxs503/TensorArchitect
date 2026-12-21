/** Current normalized BIM carrier routes and declared conductor/device data.
 * Carrier centerlines are reference routing, not installed conductor geometry. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {checkJSON,plain,id,text,rows,finite,unique,hashJSON} from '../production-data.js';
import {screenRadialThermalDuty} from './radial-thermal-duty.js';
import {screenRadialBackupProtection} from './radial-backup-protection.js';
const TOL=.002;
const exact=(x,keys,label)=>{plain(x,keys,label);if(keys.some(k=>!Object.hasOwn(x,k)))throw new TypeError(label+' missing fields');return x;};
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const point=p=>{if(!Array.isArray(p)||p.length!==3)throw new TypeError('world xyz required');return p.map(v=>finite(v,'world coordinate',-100000,100000));};
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const table=(id,title,columns,rows)=>({id,title,columns,rows});
export async function buildRadialRouteDelivery(raw){
 checkJSON(raw);exact(raw,['project','expectedProjectSHA256','systemId','geometrySource','topologySource','protectionInput','thermalInput','nodes','routes'],'route delivery');
 // Own the validated inputs before the first asynchronous digest or route calculation.
 raw=structuredClone(raw);
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(raw.expectedProjectSHA256!==projectSHA256)throw new RangeError('stale project digest');
 const systemId=id(raw.systemId),system=project.bim.systems.find(s=>s.id===systemId);
 if(system?.discipline!=='electrical')throw new TypeError('electrical system required');
 const geometrySource=text(raw.geometrySource,'geometry source'),topologySource=text(raw.topologySource,'topology source');
 const backup=screenRadialBackupProtection(raw.protectionInput),network=raw.protectionInput.network;
 exact(raw.thermalInput,['conductors','rmsFactorPermille','rmsFactorSource'],'thermal input');
 const thermal=screenRadialThermalDuty({network,...raw.thermalInput});
 const members=project.bim.elements.filter(e=>e.systemId===systemId&&e.phase!=='demolished'),byObject=new Map(members.map(e=>[e.id,e])),used=new Set(),buildings=new Set(),hashes=[];
 function ref(objectId,category,kind){
  id(objectId);const object=byObject.get(objectId);
  if(!object||object.category!==category||object.geometry.kind!==kind||used.has(objectId))throw new RangeError('invalid or repeated system object '+objectId);
  used.add(objectId);const level=project.levels.find(l=>l.id===object.levelId),building=project.buildings.find(b=>b.id===level?.buildingId);
  if(!building)throw new RangeError('missing building');buildings.add(building.id);
  const r={object,level,building,origin:[building.x,building.y,level.elevation]};hashes.push(r);return r;
 }
 const expected=new Map([[network.sending.id,raw.protectionInput.sourceDevice.id],...network.branches.map(b=>[b.to,b.device.id])]),nodes=new Map();
 for(const n of rows(raw.nodes,'node bindings',101)){
  exact(n,['nodeId','objectId','deviceId','source'],'node binding');
  if(nodes.has(n.nodeId)||!expected.has(n.nodeId)||expected.get(n.nodeId)!==n.deviceId)throw new RangeError('wrong device binding');
  nodes.set(n.nodeId,{...n,source:text(n.source,'device binding source'),ref:ref(n.objectId,'equipment','box')});
 }
 if(nodes.size!==expected.size)throw new RangeError('incomplete node bindings');
 function port(node,p){
  const r=node.ref,g=r.object.geometry,q=point(p),a=g.rotation*Math.PI/180,c=Math.cos(a),s=Math.sin(a),x=q[0]-r.origin[0]-g.x,y=q[1]-r.origin[1]-g.y,z=q[2]-r.origin[2]-g.z;
  const local=[c*x+s*y,-s*x+c*y,z],sizes=[g.width,g.depth,g.height];
  if(local.some((v,i)=>v< -TOL||v>sizes[i]+TOL)||Math.min(...local.flatMap((v,i)=>[Math.abs(v),Math.abs(v-sizes[i])]))>TOL)throw new RangeError('port not on equipment surface');
  return q;
 }
 const edges=new Map(network.branches.map(b=>[b.id,b])),conductors=new Map(raw.thermalInput.conductors.map(c=>[c.branchId,c])),routeMap=new Map();
 const maxGap=(a,b)=>{const gap=dist(a,b);if(gap>TOL)throw new RangeError('disconnected route '+gap+' m');return gap;};
 for(const r of rows(raw.routes,'route bindings',100)){
  exact(r,['branchId','fromPortM','toPortM','portSource','segments','phaseLengthM','peLengthM','lengthSource','impedanceBindingSource'],'route binding');
  const edge=edges.get(r.branchId);if(!edge||routeMap.has(r.branchId))throw new RangeError('invalid branch binding');
  const from=nodes.get(edge.from),to=nodes.get(edge.to),start=port(from,r.fromPortM),end=port(to,r.toPortM);
  const portSource=text(r.portSource,'port source'),lengthSource=text(r.lengthSource,'length source'),impedanceBindingSource=text(r.impedanceBindingSource,'impedance length binding source');
  let prev=start,lengthM=0,maxGapM=0;const segments=[];
  for(const item of rows(r.segments,'ordered route segments',100)){
   exact(item,['objectId','direction'],'route segment');
   const gref=ref(item.objectId,'cabletray','segment'),g=gref.object.geometry;
   if(!['start-to-end','end-to-start'].includes(item.direction))throw new TypeError('direction required');
   const world=p=>p.map((v,i)=>v+gref.origin[i]);const p=[world(g.start),world(g.end)];if(item.direction==='end-to-start')p.reverse();
   maxGapM=Math.max(maxGapM,maxGap(prev,p[0]));const l=dist(...p);lengthM+=l;prev=p[1];
   segments.push({objectId:item.objectId,levelId:gref.level.id,direction:item.direction,startM:p[0],endM:p[1],lengthM:l});
  }
  if(!segments.length)throw new RangeError('empty route');
  maxGapM=Math.max(maxGapM,maxGap(prev,end));
  const phaseLengthM=finite(r.phaseLengthM,'phase length',lengthM,1e6),peLengthM=finite(r.peLengthM,'PE length',lengthM,1e6),c=conductors.get(r.branchId);
  routeMap.set(r.branchId,{branchId:r.branchId,fromNodeId:edge.from,toNodeId:edge.to,fromObjectId:from.objectId,toObjectId:to.objectId,deviceId:to.deviceId,fromPortM:start,toPortM:end,portSource,lengthSource,impedanceBindingSource,segments,lengthM,maxGapM,phaseLengthM,peLengthM,phaseSectionMM2:c.phase.sectionMilliMM2/1000,peSectionMM2:c.pe.sectionMilliMM2/1000});
 }
 if(routeMap.size!==edges.size||used.size!==members.length||buildings.size!==1||project.bim.assignments.some(a=>a.systemId===systemId&&a.phase!=='demolished'))throw new RangeError('incomplete or unsupported system geometry');
 const routes=[...routeMap.values()],objectHashes=await Promise.all(hashes.map(async r=>({objectId:r.object.id,sha256:await hashJSON({object:r.object,level:r.level,building:r.building,system})})));
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,systemId,geometrySource,topologySource,connectionToleranceM:TOL,objectHashes,nodes:[...nodes.values()].map(({ref,...n})=>n),inputSHA256:await hashJSON(raw),geometrySourceVerified:false,engineeringConditionsVerified:false};
 const quantities=routes.map(({branchId,fromObjectId,toObjectId,lengthM,phaseLengthM,peLengthM,phaseSectionMM2,peSectionMM2,deviceId})=>({branchId,fromObjectId,toObjectId,deviceId,lengthM,phaseLengthM,peLengthM,phaseSectionMM2,peSectionMM2}));
 const faults=backup.normal.results.map(r=>{const b=backup.results.find(x=>x.nodeId===r.nodeId),t=thermal.scenarios.find(x=>x.nodeId===r.nodeId);return {nodeId:r.nodeId,objectId:nodes.get(r.nodeId).objectId,minA:r.faultRange?r.faultRange.minMA/1000:null,maxA:r.faultRange?r.faultRange.maxMA/1000:null,primaryMS:r.clearing?.maximumClearingUS==null?null:r.clearing.maximumClearingUS/1000,backupMS:b.backupClearing?.maximumClearingUS==null?null:b.backupClearing.maximumClearingUS/1000,primaryI2tA2S:t.governing?.upperI2tA2S??null,backupDeviceId:b.backupDeviceId,backupStatus:b.status,primaryStatus:r.status};});
 const thermalRows=thermal.branches.flatMap(b=>b.events.flatMap(e=>['phase','pe'].map(role=>({branchId:b.branchId,nodeId:e.nodeId,role,status:e.checks?.[role]?.status??e.status,utilization:e.checks?.[role]?.utilization??null,requiredSectionMM2:e.checks?.[role]?.requiredSectionMM2??null}))));
 const tables=[
 table('radial-route-quantities','Circuit and conductor reference quantities',[col('branchId','Circuit'),col('fromObjectId','From equipment'),col('toObjectId','To equipment'),col('deviceId','Device'),col('lengthM','Carrier route','m'),col('phaseLengthM','Declared phase','m'),col('peLengthM','Declared PE','m'),col('phaseSectionMM2','Phase section','mm2'),col('peSectionMM2','PE section','mm2')],quantities),
 table('radial-route-faults','Primary and backup time screening',[col('nodeId','Node'),col('objectId','Equipment'),col('minA','Minimum','A'),col('maxA','Maximum','A'),col('primaryMS','Primary upper time','ms'),col('backupMS','Backup upper time','ms'),col('primaryI2tA2S','Primary upper I2t','A2s'),col('backupDeviceId','Backup device'),col('primaryStatus','Primary status'),col('backupStatus','Backup status')],faults),
 {...table('radial-route-thermal','Per path conductor primary thermal screening',[col('branchId','Circuit'),col('nodeId','Fault node'),col('role','Conductor'),col('status','Status'),col('utilization','Utilization'),col('requiredSectionMM2','Thermal section','mm2')],thermalRows),drawingPolicy:'report-only',drawingReason:'Complete event matrix in calculation data; not a drawing schedule.'}
 ];
 const diagrams=[{id:'radial-route-system',title:'Declared radial single-line reference',kind:'network',nodes:[...nodes.values()].map(n=>({id:n.nodeId,label:n.objectId+' / '+n.deviceId})),edges:routes.map(r=>({from:r.fromNodeId,to:r.toNodeId,label:r.branchId+' / '+r.lengthM.toFixed(3)+' m'}))}];
 for(const [i,j,key] of [[0,1,'xy'],[0,2,'xz'],[1,2,'yz']]){
  const lines=routes.flatMap(r=>r.segments.map(s=>({a:[s.startM[i],s.startM[j]],b:[s.endM[i],s.endM[j]]}))).filter(l=>dist(l.a,l.b)>1e-9);
  if(lines.length)diagrams.push({id:'radial-route-'+key,title:'Carrier centerline '+key.toUpperCase()+' reference',kind:'geometry',units:'m',lines,notes:['Carrier centerlines only; cable geometry and fittings not certified.']});
 }
 const checksPassed=backup.allDeclaredPrimaryAndBackupTimeChecksPassed&&thermal.allDeclaredChecksPassed;
 return {toolId:'electrical.radial-route-delivery.bim',discipline:'electrical',version:'1.0.0',status:'requires-correction',results:{association,routes,backup,thermal,checksPassed,backupThermalDutyChecked:false},tables,diagrams,issues:[...(!checksPassed?[{id:'radial-route-checks',severity:'error',message:'One or more declared protection or primary thermal checks not demonstrated.'}]:[]),{id:'radial-route-incomplete',severity:'error',message:'Backup thermal duty, normal-load sizing, actual cable geometry and approval remain missing.'}],limitations:['Single building, exclusive straight carrier paths and declared ports. No shared carrier, cable fill, conductor geometry, fittings or installation certification.','Declared conductor lengths, impedance envelopes, device curves and thermal properties are not inferred or independently qualified.','Normal load, backup thermal duty, fire coordination, quantities pricing and engineering approval remain incomplete.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}

/** Diagnostic coverage across explicitly scoped radial systems. Never joins
 * repeated local node names, infers ports, or certifies installed routes. */
export async function buildRadialRouteCoverage(inputs){
 checkJSON(inputs);inputs=structuredClone(rows(inputs,'scoped route inputs',20));
 if(!inputs.length)throw new RangeError('explicit route scopes required');
 const scopes=[],seen=new Set(),localNames=new Map();let projectSHA256=null;
 for(const raw of inputs){
  exact(raw,['project','expectedProjectSHA256','systemId','geometrySource','topologySource','protectionInput','thermalInput','nodes','routes'],'route delivery');
  const project=normalizeBuildingProject(raw.project),digest=await hashJSON(project),systemId=id(raw.systemId);
  if(digest!==raw.expectedProjectSHA256||projectSHA256!==null&&digest!==projectSHA256)throw new RangeError('stale or mixed project digest');
  projectSHA256=digest;
  if(seen.has(systemId)||project.bim.systems.find(s=>s.id===systemId)?.discipline!=='electrical')throw new RangeError('duplicate or invalid electrical scope');seen.add(systemId);
  // The existing protection kernel validates the declared logical tree, not its installation.
  screenRadialBackupProtection(raw.protectionInput);
  const network=raw.protectionInput.network,expected=[network.sending.id,...network.branches.map(b=>b.to)],nodeIds=new Set(expected);
  const bindings=new Map(),routes=new Map(),members=project.bim.elements.filter(e=>e.systemId===systemId&&e.phase!=='demolished'&&e.category==='equipment');
  for(const n of rows(raw.nodes,'node bindings',101)){
   if(!nodeIds.has(n.nodeId)||bindings.has(n.nodeId))throw new RangeError('ambiguous local node binding');bindings.set(n.nodeId,n);
  }
  const branchIds=new Set(network.branches.map(b=>b.id));
  for(const r of rows(raw.routes,'route bindings',100)){
   if(!branchIds.has(r.branchId)||routes.has(r.branchId))throw new RangeError('ambiguous route binding');routes.set(r.branchId,r);
  }
  let replay=null,routeError=null;
  try{replay=await buildRadialRouteDelivery(raw);}catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;routeError=e.message;}
  const bound=new Map();for(const n of bindings.values()){if(!bound.has(n.objectId))bound.set(n.objectId,[]);bound.get(n.objectId).push(n.nodeId);}
  const equipment=members.map(e=>{
   const names=bound.get(e.id)??[],n=names.length===1?names[0]:null;
   const incident=n===network.sending.id?network.branches.filter(b=>b.from===n):network.branches.filter(b=>b.to===n);
   const missing=incident.filter(b=>!routes.has(b.id)).map(b=>b.id);
   const status=names.length!==1?(names.length?'ambiguous-binding':'unbound-equipment'):!incident.length||missing.length?'missing-terminal-route':replay?'declared-route-replayed':'route-unverified';
   return {objectId:e.id,levelId:e.levelId,nodeId:n,status,missingBranchIds:missing,declaredPortGeometryChecked:!!replay,physicalPortVerified:false,normalPowerW:null,dutyConfirmed:false};
  });
  for(const nodeId of expected){if(!localNames.has(nodeId))localNames.set(nodeId,[]);localNames.get(nodeId).push({systemId,nodeId,objectId:bindings.get(nodeId)?.objectId??null});}
  scopes.push({systemId,logicalNodeCount:expected.length,logicalBranchCount:network.branches.length,logicalTreeValidated:true,missingNodeIds:expected.filter(n=>!bindings.has(n)),missingBranchIds:network.branches.filter(b=>!routes.has(b.id)).map(b=>b.id),equipment,unroutedEquipmentIds:equipment.filter(e=>['unbound-equipment','missing-terminal-route'].includes(e.status)).map(e=>e.objectId),routeStatus:replay?'declared-route-replayed':'blocked',routeError,routeGeometry:replay?.results.routes??null});
 }
 return {schema:'tensorarchitect.radial-route-coverage/1',association:{projectSHA256,inputSHA256:await hashJSON(inputs)},scopes,localNodeIdCollisions:[...localNames].filter(([,v])=>v.length>1).map(([nodeId,bindings])=>({nodeId,bindings})),physicalCollisionChecked:false,engineeringApproved:false,readyForConstruction:false};
}
export async function verifyRadialRouteCoverage(inputs,receipt){
 checkJSON(receipt);const current=await buildRadialRouteCoverage(inputs);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered route coverage receipt');return current;
}
