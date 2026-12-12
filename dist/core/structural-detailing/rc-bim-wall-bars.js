/** Bind the existing wall bar schedule to a current native authored solid wall.
 * This verifies the selected host geometry only, not the complete analysis model.
 */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {authoringWallFrame,authoringWallDimensions} from '../bim-authoring.js';
import {checkJSON,plain,hashJSON,text,id} from '../production-data.js';
import {designRcWallMembraneBars} from './rc-wall-membrane-bar-schedule.js';
const fail=m=>{throw new RangeError(m);},tol=1e-8;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=tol;
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>near(v,b[i]));
export async function bindRcBimWallBars(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','geometrySource','replay'],'current BIM wall bars');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project),geometrySource=text(raw.geometrySource,'reviewed wall geometry source',4000),p=raw.replay,s=p?.scheduleInput;
 if(project.schemaVersion!==2||raw.expectedProjectSHA256!==projectSHA256||s?.expectedSourceModelSHA256!==projectSHA256||s?.expectedSourceRevision!==project.revision)fail('Current BIM SHA-256 or revision mismatch');
 const objectId=id(p.objectId),a=project.bim?.authoring,w=a?.walls.find(v=>v.id===objectId),o=listBimObjects(project).find(v=>v.id===objectId);
 if(!w||!o||o.source!=='authoring'||o.category!=='wall'||o.phase==='demolished')fail('Only current explicit non-demolished authored walls supported');
 const d=authoringWallDimensions(w,project),f=authoringWallFrame(w,a),level=project.levels.find(v=>v.id===w.levelId),building=project.buildings.find(v=>v.id===level.buildingId);
 if(d.layers.length||o.materialLayers?.length||a.openings.some(v=>v.wallId===objectId))fail('Layered or opened wall not supported');
 const axis=near(Math.abs(f.ux),1)&&near(f.uy,0)?'+X':near(Math.abs(f.uy),1)&&near(f.ux,0)?'+Y':null;
 if(!axis)fail('Only axis-aligned authored walls supported');
 const start=axis==='+X'?(f.a[0]<=f.b[0]?f.a:f.b):(f.a[1]<=f.b[1]?f.a:f.b);
 const origin=[building.x+start[0],building.y+start[1],level.elevation];
 if(!near(o.quantities.area,f.length*d.height)||!near(o.quantities.netVolume,f.length*d.height*d.thickness))fail('Wall solid quantity mismatch');
 const m=s.cases?.[0]?.recoveryInput?.feedbackInput?.model?.wall;
 if(!m||m.axis!==axis||!same(m.originM,origin)||!near(m.lengthM,f.length)||!near(m.heightM,d.height)||!near(m.thicknessM,d.thickness)||m.openings?.length)fail('Analysis wall midplane, axis, extent or thickness mismatch');
 // Existing specialist replays every case, validates the common non-load basis,
 // verifies coverage and refuses stale schedule hashes before emitting bars.
 const analysis=await designRcWallMembraneBars(p);
 if(analysis.sourceModelSHA256!==projectSHA256||analysis.sourceRevision!==project.revision||analysis.objectId!==objectId)fail('Replayed wall identity mismatch');
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,objectId,levelId:level.id,buildingId:building.id,objectSHA256:await hashJSON({wall:w,frame:f,dimensions:d,level,building}),geometrySource,axis,originM:origin,lengthM:f.length,heightM:d.height,thicknessM:d.thickness,netVolumeM3:o.quantities.netVolume,areaM2:o.quantities.area,toleranceM:tol,selectedWallGeometryVerified:true,otherAnalysisObjectsVerified:false,engineeringConditionsVerified:false};
 return {format:'tensorarchitect-rc-bim-wall-bars-result',schemaVersion:1,status:analysis.status==='nominal-tie-layout-selected'?'nominal-wall-reference-calculated':'requires-correction',association,analysis,analysisSHA256:await hashJSON(analysis),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Selected native authored solid wall geometry only; other frame, plate and footing objects and engineering conditions not authenticated. No whole-building acceptance.','Existing sampled membrane steel screen and nominal straight axes only; no wall bending, opening, compression resistance, anchorage, code or physical BIM insertion.']};
}
