/** Prepare native straight rebar candidates, without modifying or saving the current model.
 * The integration owner supplies explicit materials and may apply the returned elements
 * through the existing current-revision BIM workflow, with its own review and invalidation.
 */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,hashJSON,id,text} from '../production-data.js';
import {bindRcBimSlabBars} from './rc-bim-slab-bars.js';
import {bindRcBimWallBars} from './rc-bim-wall-bars.js';
import {buildRcSurfaceBarBatch} from './rc-surface-bar-reference.js';
const fail=m=>{throw new RangeError(m);};
const prop=(name,value,type='text',unit='')=>({set:'TA_Reinforcement',name,value,type,unit});
export async function prepareRcSurfaceBarNativeCandidates(projectInput,scope,requests,materialSelections){
 checkJSON(projectInput);checkJSON(scope);checkJSON(requests);checkJSON(materialSelections);
 const project=normalizeBuildingProject(projectInput),projectSHA256=await hashJSON(project),projectKey=buildingProjectKey(project);
 scope=structuredClone(scope);requests=structuredClone(requests);materialSelections=structuredClone(materialSelections);
 if(project.schemaVersion!==2||scope.projectSHA256!==projectSHA256||scope.projectKey!==projectKey||scope.sourceRevision!==project.revision)fail('Current project identity mismatch');
 if(!Array.isArray(scope.objects)||!scope.objects.length||scope.objects.length>128||!Array.isArray(requests)||!Array.isArray(materialSelections)||requests.length!==scope.objects.length||materialSelections.length!==scope.objects.length)fail('Incomplete selected scope');
 const expected=new Map(scope.objects.map(o=>[id(o.objectId),o.kind]));
 if(expected.size!==scope.objects.length)fail('Duplicate selected host');
 const selected=new Map(),bindings=[],seen=new Set();
 for(const m of materialSelections){plain(m,['objectId','materialId','source'],'material selection');const k=id(m.objectId),materialId=id(m.materialId),source=text(m.source,'material selection source',4000),material=project.bim.materials.find(x=>x.id===materialId);if(!expected.has(k)||selected.has(k)||!material||!Number.isFinite(material.density)||material.density<=0)fail('Missing, duplicate or unquantified material selection');selected.set(k,{materialId,source,density:material.density});}
 for(const r of requests){plain(r,['geometrySource','replay'],'current replay request');const k=id(r.replay?.objectId),kind=expected.get(k);if(seen.has(k)||!['slab','wall'].includes(kind))fail('Duplicate or unexpected replay host');seen.add(k);bindings.push(await (kind==='slab'?bindRcBimSlabBars:bindRcBimWallBars)({project,expectedProjectSHA256:projectSHA256,geometrySource:r.geometrySource,replay:r.replay}));}
 const batch=await buildRcSurfaceBarBatch(scope,bindings),common={format:'tensorarchitect-rc-surface-bar-native-candidates',schemaVersion:1,projectKey,projectSHA256,sourceRevision:project.revision,scheduleSHA256:batch.scheduleSHA256,scopeSHA256:batch.scopeSHA256,batchObjectsSHA256:batch.objectsSHA256,statusRows:batch.statusRows,selectedScopeOnly:true,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,physicalBIMWriteback:false,crossBarCollisionChecked:false};
 if(batch.status!=='nominal-reference-calculated')return {...common,status:'requires-correction',elements:null,quantity:null,elementsSHA256:null};
 const byHost=new Map(bindings.map(b=>[b.association.objectId,b.association])),objects=listBimObjects(project),existing=new Set(objects.map(o=>o.id)),elements=[];
 // Existing hosted bars require explicit reconciliation by the owner, never append a second layout.
 for(const e of project.bim.elements.filter(e=>e.category==='rebar'))if(e.properties.some(p=>p.set==='TA_Reinforcement'&&p.name==='HostId'&&expected.has(p.value)))fail('Existing hosted reinforcement requires reconciliation');
 for(const result of batch.objects){const a=byHost.get(result.objectId),host=objects.find(o=>o.id===a.objectId),level=project.levels.find(l=>l.id===a.levelId),building=project.buildings.find(b=>b.id===a.buildingId),m=selected.get(a.objectId);
  if(!host||!level||!building||host.levelId!==level.id||level.buildingId!==building.id||host.phase==='demolished'||m.density!==result.densityKgM3)fail('Host or selected material density mismatch');
  const origin=[building.x,building.y,level.elevation],local=v=>v.map((n,i)=>n/1000-origin[i]);
  for(const row of result.schedule){if(existing.has(row.id))fail('Existing native object ID');existing.add(row.id);
   const properties=[prop('HostId',a.objectId),prop('SourceProjectKey',projectKey),prop('SourceProjectSHA256',projectSHA256),prop('SourceRevision',project.revision,'number'),prop('CoupledScheduleSHA256',batch.scheduleSHA256),prop('BindingSHA256',result.bindingSHA256),prop('AnalysisSHA256',result.analysisSHA256),prop('HostSHA256',result.objectSHA256),prop('LayoutSource',result.geometrySource),prop('MaterialSelectionSource',m.source),prop('Shape','straight'),prop('Layer',row.layer),prop('NominalDiameter',row.diameterMm/1000,'number','m'),prop('BarLength',row.lengthMm/1000,'number','m'),prop('CompleteMemberDetailing',false,'boolean')];
   elements.push({id:row.id,name:row.id,category:'rebar',levelId:level.id,typeId:null,materialId:m.materialId,systemId:null,phase:'new',locked:false,description:'Nominal straight reference reinforcement; not anchorage, clash, resistance or construction approval.',classification:null,properties,geometry:{kind:'segment',section:'circle',wallThickness:0,diameter:row.diameterMm/1000,start:local(row.startMm),end:local(row.endMm)}});
  }
 }
 // Validate against the existing complete model schema and its object/complexity budgets.
 // This is an ephemeral clone only; no new project revision or physical model is returned.
 const draft=structuredClone(project);draft.bim.elements.push(...elements);const normalized=normalizeBuildingProject(draft),ids=new Set(elements.map(e=>e.id)),candidates=normalized.bim.elements.filter(e=>ids.has(e.id));
 const out={...common,status:'native-candidates-prepared',elements:candidates,quantity:batch.quantity,elementsSHA256:await hashJSON(candidates)};checkJSON(out);return out;
}
