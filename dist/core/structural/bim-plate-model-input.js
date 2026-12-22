/** Derive a conforming world-coordinate slab mesh, without inferring loads or support. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,rows,id,finite,unique,hashJSON} from '../production-data.js';
import {inspectBimMeshPlateGeometry} from './bim-mesh-plate.js';
const fail=m=>{throw new RangeError(m)},EPS=1e-8;
const close=(a,b)=>Math.abs(a-b)<=EPS;
function rectangle(r){
 if(!Array.isArray(r)||r.length!==4)fail('Four-corner axial rectangle required');
 const x=r.map(p=>p[0]),y=r.map(p=>p[1]),a=Math.min(...x),b=Math.max(...x),c=Math.min(...y),d=Math.max(...y);
 if(b-a<=EPS||d-c<=EPS||![[a,c],[b,c],[b,d],[a,d]].every(p=>r.filter(q=>close(p[0],q[0])&&close(p[1],q[1])).length===1))fail('Axial rectangular ring required');
 return [a,b,c,d];
}
function grid(raw,a,b){
 const g=rows(raw,'normalized grid',13).map(v=>finite(v,'grid fraction',0,1));
 if(g.length<2||g[0]!==0||g.at(-1)!==1||g.some((v,i)=>i>0&&v<=g[i-1]))fail('Explicit increasing grid spanning zero to one required');
 return g.map(v=>a+(b-a)*v);
}
export async function prepareBimPlateModel(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','objectId','gridX','gridY','EPa','nu','shearCorrection','foundationModulusNPerM3','sources','nodeConditions','cellLoads'],'BIM plate preparation');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project);
 if(projectSHA256!==raw.expectedProjectSHA256)fail('Stale BIM plate preparation');
 const objectId=id(raw.objectId),o=listBimObjects(project).find(v=>v.id===objectId),g=o?.geometry;
 if(!o||o.category!=='slab'||o.phase==='demolished'||!['bim','authoring'].includes(o.source)||g?.kind!=='extrusion')fail('Explicit live extruded slab required');
 const [a,b,c,d]=rectangle(g.profile),xs=grid(raw.gridX,a,b),ys=grid(raw.gridY,c,d),holes=g.holes.map(rectangle);
 const on=(v,ls)=>ls.some(x=>close(x,v));
 for(const [l,r,bottom,top] of holes)if(!(l>a+EPS&&r<b-EPS&&bottom>c+EPS&&top<d-EPS&&on(l,xs)&&on(r,xs)&&on(bottom,ys)&&on(top,ys)))fail('Opening must be interior and aligned to explicit slab grid');
 const level=project.levels.find(v=>v.id===o.levelId),building=project.buildings.find(v=>v.id===level.buildingId),elevationM=level.elevation+g.z+g.height/2;
 const nid=(i,j)=>`N${i}:${j}`,cells=[],used=new Set();
 for(let j=0;j<ys.length-1;j++)for(let i=0;i<xs.length-1;i++){
  const x=(xs[i]+xs[i+1])/2,y=(ys[j]+ys[j+1])/2;
  if(holes.some(([l,r,b,t])=>x>l&&x<r&&y>b&&y<t))continue;
  const nodeIds=[nid(i,j),nid(i+1,j),nid(i+1,j+1),nid(i,j+1)];nodeIds.forEach(k=>used.add(k));cells.push({id:`E${i}:${j}`,nodeIds});
 }
 const conditions=rows(raw.nodeConditions,'node conditions',169),loads=rows(raw.cellLoads,'cell loads',144);
 conditions.forEach(v=>plain(v,['id','fixed','supportSource'],'node condition'));loads.forEach(v=>plain(v,['id','pressurePa','source'],'cell load'));
 unique(conditions.map(v=>id(v.id)),'node condition IDs');unique(loads.map(v=>id(v.id)),'cell load IDs');
 const byNode=new Map(conditions.map(v=>[v.id,v])),byCell=new Map(loads.map(v=>[v.id,v]));
 if(conditions.length!==used.size||[...used].some(k=>!byNode.has(k)))fail('Exact explicit slab node conditions required');
 if(loads.length!==cells.length||cells.some(v=>!byCell.has(v.id)))fail('Exact explicit slab cell loads required');
 const nodes=[];for(let j=0;j<ys.length;j++)for(let i=0;i<xs.length;i++){const k=nid(i,j);if(used.has(k))nodes.push({...structuredClone(byNode.get(k)),xM:building.x+xs[i],yM:building.y+ys[j]});}
 const model={format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:g.height,EPa:raw.EPa,nu:raw.nu,shearCorrection:raw.shearCorrection,foundationModulusNPerM3:raw.foundationModulusNPerM3,sources:structuredClone(raw.sources),nodes,elements:cells.map(v=>({...structuredClone(byCell.get(v.id)),nodeIds:v.nodeIds}))};
 const association=await inspectBimMeshPlateGeometry({project,objectId,expectedProjectSHA256:projectSHA256,geometrySource:raw.sources?.geometry,model},{worldElevationM:elevationM});
 return {objectId,levelId:o.levelId,sourceRevision:project.revision,projectSHA256,modelSHA256:await hashJSON(model),model,elevationM,areaM2:association.areaM2,volumeM3:association.volumeM3,boundary:association.boundary,physicalConnectionVerified:false,engineeringApproved:false};
}
