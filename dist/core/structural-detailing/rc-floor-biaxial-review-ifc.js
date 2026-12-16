/** Fresh source-bound straight longitudinal reinforcement IFC review copy, never adoption. */
import {buildReviewedFloorSourceBiaxialPreview} from './rc-floor-source-biaxial-preview.js';
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../bim-exchange.js';
import {checkJSON,plain,rows,id,text,hashJSON,sha256} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const prop=(name,value,type='text',unit='')=>({set:'TA_Reinforcement',name,value,type,unit});
const near=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<=1e-6);
export async function buildFloorBiaxialReviewIfc(workspace,review,engineering,assignments,materialSelections){
 checkJSON(materialSelections);const project=normalizeBuildingProject(workspace.project),projectSHA256=await hashJSON(project),selections=new Map();
 for(const a of rows(structuredClone(materialSelections),'material selections',128)){
  plain(a,['objectId','materialId','source'],'review material selection');const objectId=id(a.objectId),materialId=id(a.materialId),source=text(a.source,'explicit review material source',4000);
  if(selections.has(objectId))fail('Duplicate review material selection');selections.set(objectId,{materialId,source});
 }
 const preview=await buildReviewedFloorSourceBiaxialPreview(workspace,review,engineering,assignments);
 if(!preview.reviewOnly||await hashJSON(preview.binding)!==preview.bindingSHA256||await hashJSON(preview.members.map(({geometry,...m})=>m))!==preview.binding.coverageSHA256)fail('Preview binding mismatch');
 const objects=listBimObjects(project),ids=new Set(objects.map(o=>o.id)),hosts=new Set(preview.members.map(m=>m.objectId));
 if(hosts.size!==preview.members.length||[...selections.keys()].some(k=>!hosts.has(k)))fail('Unknown or duplicate source host');
 const hosted=new Set(project.bim.elements.filter(e=>e.category==='rebar').flatMap(e=>e.properties.filter(p=>p.set==='TA_Reinforcement'&&p.name==='HostId').map(p=>p.value))),members=[],elements=[];
 for(const m of preview.members){
  const row={memberId:m.memberId,objectId:m.objectId,levelId:m.levelId,childIds:m.childIds,previewStatus:m.status,memberBindingSHA256:m.bindingSHA256,status:m.status,reason:m.reason??null,barIds:[]};members.push(row);
  if(!m.geometry)continue;
  const g=m.geometry,host=project.bim.elements.find(e=>e.id===m.objectId),level=project.levels.find(l=>l.id===m.levelId),building=project.buildings.find(b=>b.id===level?.buildingId),selection=selections.get(m.objectId),material=project.bim.materials.find(x=>x.id===selection?.materialId);
  if(!host||!level||!building||host.levelId!==level.id||!['beam','column'].includes(host.category)||host.phase==='demolished'||host.geometry.kind!=='segment'||host.geometry.section!=='rectangle'||host.geometry.wallThickness!==0||host.geometry.transverseBores?.length){row.status='blocked-ifc-host';continue;}
  const offset=[building.x,building.y,level.elevation],world=v=>v.map((n,i)=>(n+offset[i])*1000),local=v=>v.map((n,i)=>n/1000-offset[i]);
  if(!near(g.originMm,world(host.geometry.start))||!near(g.endMm,world(host.geometry.end))||Math.abs(g.widthMm-host.geometry.width*1000)>1e-6||Math.abs(g.heightMm-host.geometry.height*1000)>1e-6){row.status='blocked-ifc-host-geometry';continue;}
  if(!selection||!material||!(material.density>0)||g.solids.some(b=>Math.abs(b.massKg/b.volumeM3-material.density)>1e-6)){row.status='blocked-ifc-material';continue;}
  if(hosted.has(m.objectId)){row.status='blocked-existing-hosted-bars';continue;}
  if(g.hostId!==host.id||g.engineeringApproved!==false||g.readyForConstruction!==false||await hashJSON(g)!==m.binding.geometrySHA256||await hashJSON(m.binding)!==m.bindingSHA256)fail('Preview geometry binding mismatch');
  for(const bar of g.solids){
   const barId='review-rb-'+(await hashJSON({objectId:m.objectId,barId:bar.id})).slice(0,48);
   if(ids.has(barId))fail('Native review bar ID collision');ids.add(barId);row.barIds.push(barId);
   elements.push({id:barId,name:barId,category:'rebar',levelId:level.id,typeId:null,materialId:material.id,systemId:null,phase:'new',locked:false,description:'REVIEW ONLY straight longitudinal reinforcement; not construction or quantities.',classification:null,properties:[prop('HostId',host.id),prop('SourceProjectSHA256',projectSHA256),prop('SourceRevision',project.revision,'number'),prop('CalculationBindingSHA256',preview.binding.calculationBindingSHA256),prop('PreviewBindingSHA256',preview.bindingSHA256),prop('MemberBindingSHA256',m.bindingSHA256),prop('CandidateBarId',bar.id),prop('MaterialSelectionSource',selection.source),prop('QuantityEligible',false,'boolean'),prop('CompleteMemberDetailing',false,'boolean')],geometry:{kind:'segment',section:'circle',wallThickness:0,diameter:bar.diameterMm/1000,start:local(bar.startMm),end:local(bar.endMm)}});
  }
  row.status='native-ifc-review-bars';
 }
 const draft=structuredClone(project);draft.bim.elements.push(...elements);const native=normalizeBuildingProject(draft);
 const candidates=native.bim.elements.filter(e=>elements.some(v=>v.id===e.id)),binding={projectSHA256,sourceRevision:project.revision,previewBindingSHA256:preview.bindingSHA256,calculationBindingSHA256:preview.binding.calculationBindingSHA256,membersSHA256:await hashJSON(members),candidatesSHA256:await hashJSON(candidates),reviewModelSHA256:await hashJSON(native)},bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-floor-biaxial-review-ifc',schemaVersion:1,reviewOnly:true,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,physicalBIMWriteback:false,binding,bindingSHA256,members,counts:{sourceMembers:members.length,exportedMembers:members.filter(m=>m.barIds.length).length,bars:candidates.length},limitations:['Native review copy of straight longitudinal bars only; no continuous capacity, links, anchorage, lap, clash, seismic or approval.','QuantityEligible=false on generated bars; existing source objects unchanged. Native IFC roundtrip does not establish independent external IFC acceptance.']};
 const files=[];
 if(candidates.length){const content=exportBIMIFC(native,{createdAt:'2000-01-01T00:00:00.000Z'}),received=importBIMIFC(content);if(received.validation.status!=='passed'||await hashJSON(received.project)!==binding.reviewModelSHA256)fail('Native IFC graph receiving failed');files.push({name:'structural-rebar-review.ifc',content,sha256:await sha256(content)});}
 const content=JSON.stringify({...common,fileRefs:files.map(({name,sha256})=>({name,sha256}))},null,2)+'\n';files.push({name:'structural-rebar-review-index.json',content,sha256:await sha256(content)});
 if(await hashJSON(normalizeBuildingProject(workspace.project))!==projectSHA256)fail('Source project changed during review');
 return {...common,files};
}
