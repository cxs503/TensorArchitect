/** Current native rectangular slab to replayed continuous bar schedule.
 * Selected solid geometry only; not authentication of the whole structural model. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {inspectRectangularPlateObject} from '../structural/bim-rectangular-plate.js';
import {buildRcSlabBendingBarSchedule} from './rc-slab-bending-bar-schedule.js';
import {checkJSON,plain,hashJSON,text,id} from '../production-data.js';
const fail=m=>{throw new RangeError(m);},tol=1e-8;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol;
export async function bindRcBimSlabBars(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','geometrySource','replay'],'current BIM slab bars');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project),geometrySource=text(raw.geometrySource,'reviewed slab geometry source',4000),p=raw.replay,s=p?.scheduleInput;
 if(project.schemaVersion!==2||raw.expectedProjectSHA256!==projectSHA256||s?.expectedSourceModelSHA256!==projectSHA256||s?.expectedSourceRevision!==project.revision)fail('Current BIM SHA-256 or revision mismatch');
 const objectId=id(p.objectId),o=listBimObjects(project).find(v=>v.id===objectId);
 if(o?.category!=='slab')fail('Selected explicit slab required; foundation is a separate design');
 const {g,level,building,corner,u,v,a,b,t,z}=inspectRectangularPlateObject(project,o);
 const axial=w=>(near(Math.abs(w[0]),1)&&near(w[1],0))||(near(Math.abs(w[1]),1)&&near(w[0],0));
 if(!axial(u)||!axial(v))fail('Axis-aligned rectangular slab required');
 const corners=[[0,0],[a,0],[a,b],[0,b]].map(([i,j])=>[building.x+corner[0]+i*u[0]+j*v[0],building.y+corner[1]+i*u[1]+j*v[1]]);
 const xs=corners.map(c=>c[0]),ys=corners.map(c=>c[1]);
 const boundsM={x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys),mid:level.elevation+z+t/2,t};
 // Existing replay validates complete mapped Q4 coverage, solid rectangular tiling,
 // simultaneous sampled actions, common non-load basis and source digests.
 const analysis=await buildRcSlabBendingBarSchedule(p);
 if(analysis.sourceModelSHA256!==projectSHA256||analysis.sourceRevision!==project.revision||analysis.objectId!==objectId)fail('Replayed slab identity mismatch');
 if(!Object.keys(boundsM).every(k=>near(boundsM[k],analysis.geometryMm[k]/1000)))fail('Analysis slab bounds, midplane or thickness mismatch');
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,objectId,levelId:level.id,buildingId:building.id,objectSHA256:await hashJSON({id:objectId,category:o.category,geometry:g,phase:o.phase,level,building}),geometrySource,boundsM,areaM2:a*b,netVolumeM3:a*b*t,elementIds:analysis.elementIds.slice(),toleranceM:tol,selectedSlabGeometryVerified:true,otherAnalysisObjectsVerified:false,engineeringConditionsVerified:false};
 return {format:'tensorarchitect-rc-bim-slab-bars-result',schemaVersion:1,status:analysis.status==='sampled-steel-candidate-selected'?'nominal-slab-reference-calculated':'requires-correction',association,analysis,analysisSHA256:await hashJSON(analysis),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Selected explicit non-demolished axis-aligned homogeneous rectangular slab only. No opening, rotated non-axis-aligned or concave slab, or other analysis object authentication.','Existing sampled ideal bending steel and nominal straight axes only; no punching, shear, serviceability, anchorage, normative or actual BIM writeback approval.']};
}
