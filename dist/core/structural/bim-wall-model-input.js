/** Prepare one authored wall's analytical geometry; never infer material, loads or ties. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {authoringOpeningDimensions} from '../bim-authoring.js';
import {checkJSON,plain,rows,id,text,finite,unique,hashJSON} from '../production-data.js';
import {assembleRectangularWallMembrane} from './rectangular-wall-membrane.js';
const fail=m=>{throw new RangeError(m)},EPS=1e-8;
const close=(a,b)=>Math.abs(a-b)<=EPS;
export async function prepareBimWallModel(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','objectId','subdivisionsU','subdivisionsV','EPa','nu','sources','openingSources','nodes'],'BIM wall model preparation');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(raw.expectedProjectSHA256!==projectSHA256)fail('Stale BIM wall preparation');
 const objectId=id(raw.objectId),objects=listBimObjects(project),o=objects.find(v=>v.id===objectId),a=project.bim.authoring,host=a?.walls.find(v=>v.id===objectId);
 if(!host||o?.source!=='authoring'||o.phase==='demolished'||o.materialLayers?.length)fail('Live homogeneous authored wall required');
 const f=o.frame,d=o.dimensions,level=project.levels.find(l=>l.id===o.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
 const x=close(Math.abs(f.ux),1)&&close(f.uy,0),y=close(Math.abs(f.uy),1)&&close(f.ux,0);
 if(!x&&!y)fail('Only axial authored walls supported');
 const axis=x?'+X':'+Y',reversed=x?f.ux<0:f.uy<0,start=reversed?f.b:f.a;
 const nx=finite(raw.subdivisionsU,'subdivisionsU',1,30),ny=finite(raw.subdivisionsV,'subdivisionsV',1,30);
 if(!Number.isInteger(nx)||!Number.isInteger(ny)||(nx+1)*(ny+1)>120||2*nx*ny>500)fail('Unsupported wall grid');
 const openings=a.openings.filter(v=>v.wallId===host.id),sources=rows(raw.openingSources,'opening sources',32).map(s=>{plain(s,['objectId','source'],'opening source');return {objectId:id(s.objectId),source:text(s.source,'opening source',4000)};});
 unique(sources.map(s=>s.objectId),'opening source IDs');
 const openingFail=(message,ids)=>{const error=new RangeError(message);error.wallOpeningGaps=ids.map(objectId=>({objectId,message:message+'; host wall '+host.id+'; opening '+objectId}));throw error;};
 const missing=openings.filter(v=>!sources.some(s=>s.objectId===v.id)).map(v=>v.id),extra=sources.filter(s=>!openings.some(v=>v.id===s.objectId)).map(s=>s.objectId);
 if(missing.length||extra.length)openingFail('Exact opening source coverage required',[...missing,...extra]);
 const grid=(v,step,objectId)=>{const i=Math.round(v/step);if(!close(i*step,v))openingFail('Opening edge is off the explicit wall grid',[objectId]);return i;};
 const holes=openings.map(v=>{if(objects.find(o=>o.id===v.id)?.phase==='demolished')openingFail('Demolished opening geometry not supported',[v.id]);const g=authoringOpeningDimensions(v,host,project),u=reversed?f.length-g.offset-g.width:g.offset;return {i0:grid(u,f.length/nx,v.id),i1:grid(u+g.width,f.length/nx,v.id),j0:grid(g.sill,d.height/ny,v.id),j1:grid(g.sill+g.height,d.height/ny,v.id),source:sources.find(s=>s.objectId===v.id).source};});
 const model={format:holes.length?'tensorarchitect-grid-opening-wall-membrane':'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,originM:[building.x+start[0],building.y+start[1],level.elevation],axis,lengthM:f.length,heightM:d.height,thicknessM:d.thickness,subdivisionsU:nx,subdivisionsV:ny,EPa:raw.EPa,nu:raw.nu,sources:structuredClone(raw.sources),nodes:structuredClone(raw.nodes),...(holes.length?{openings:holes}:{})};
 const mesh=assembleRectangularWallMembrane(model),areaM2=mesh.elements.reduce((s,e)=>s+e.areaM2,0);
 if(!close(areaM2,o.quantities.area)||!close(areaM2*d.thickness,o.quantities.netVolume))fail('Prepared wall net area/volume differs from BIM');
 return {objectId,levelId:o.levelId,sourceRevision:project.revision,projectSHA256,modelSHA256:await hashJSON(model),model,areaM2,volumeM3:areaM2*d.thickness,openingObjectIds:openings.map(v=>v.id),physicalConnectionVerified:false,engineeringApproved:false};
}
