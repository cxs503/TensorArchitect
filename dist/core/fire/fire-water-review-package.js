/** WP-013: same-model fire-water projections, schedules and replayable receiving manifest. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,clone,hashJSON,sha256,validateFileNames,utf8} from '../production-data.js';
import {assessFireWaterBimDrawings} from './fire-water-bim-routes.js';

export async function buildFireWaterReviewPackage(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','routes','projections'],'fire review package input');
 const input=clone(raw),project=normalizeBuildingProject(input.project);
 if(!Array.isArray(input.projections)||!input.projections.length||input.projections.length>3||new Set(input.projections).size!==input.projections.length||input.projections.some(p=>!['xy','xz','yz'].includes(p)))throw new RangeError('explicit unique fire projections required');
 const projectSHA256=await hashJSON(project);
 if(projectSHA256!==input.expectedProjectSHA256)throw new RangeError('stale project');
 const association={projectSHA256,inputSHA256:await hashJSON(input)},files=new Map(),drawings=[];
 let reference=null;
 for(const projection of input.projections){
  const result=assessFireWaterBimDrawings(project,{routes:input.routes,projection});
  if(reference===null)reference=result.review;
  else if(JSON.stringify(reference)!==JSON.stringify(result.review))throw new RangeError('inconsistent fire hydraulic replay');
  for(const file of result.files){
   const name=file.name==='fire-bim-projection-register.csv'?'fire-bim-'+projection+'-projection-register.csv':file.name;
   const old=files.get(name);
   if(old){if(old.mime!==file.mime||old.content!==file.content)throw new RangeError('inconsistent shared fire file '+name);}
   else files.set(name,{...file,name});
  }
  drawings.push(...result.drawings.map(d=>({...d,projection,registerFile:'fire-bim-'+projection+'-projection-register.csv'})));
 }
 const review=reference,coverage={geometryComplete:review.geometryComplete,mappedPipeCount:review.routeRows.filter(r=>r.status==='mapped-straight-pipe').length,declaredLinkCount:review.routeRows.length,unmappedObjectIds:review.unmappedObjectIds,missingNodeIds:review.missingNodeIds,declaredScenarioCount:review.declaredReview.scenarioRows.length,modelScenarioCount:review.modelReview?.scenarioRows.length??0,modelHydraulicStates:review.modelReview?.scenarioRows.map(s=>({scenarioId:s.scenarioId,hydraulicState:s.hydraulicState,status:s.status}))??[]};
 const members=[...files.values()];validateFileNames(members);
 if(drawings.some(d=>!files.has(d.fileName)||!files.has(d.registerFile)))throw new RangeError('dangling fire drawing reference');
 const fileIndex=await Promise.all(members.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})));
 const manifest={schema:'tensorarchitect.fire-water-review-package/1',association,coverage,status:review.status,drawings,fileIndex,sourceModelBound:true,engineeringApproved:false,readyForConstruction:false,limitations:[...review.limitations,'Editable DXF centerlines and CSVs only; replayed file identity is not CAD application edit/resave, fire strategy, equipment selection, installation or professional acceptance.']};
 const resultFiles=[...members,{name:'fire-review-manifest.json',mime:'application/json',content:JSON.stringify(manifest,null,2)+'\n'}];validateFileNames(resultFiles);
 return {...manifest,files:resultFiles};
}

export async function verifyFireWaterReviewPackage(raw){
 checkJSON(raw);plain(raw,['input','files'],'fire receiving input');
 const snapshot=clone(raw);
 if(!Array.isArray(snapshot.files))throw new TypeError('fire receiving files required');
 for(const f of snapshot.files){plain(f,['name','mime','content'],'fire receiving file');if(typeof f.mime!=='string'||typeof f.content!=='string')throw new TypeError('invalid fire receiving file');}
 validateFileNames(snapshot.files);
 const expected=await buildFireWaterReviewPackage(snapshot.input);
 if(snapshot.files.length!==expected.files.length)throw new RangeError('fire receiving file mismatch');
 const actual=new Map(snapshot.files.map(f=>[f.name,f]));
 for(const f of expected.files){const got=actual.get(f.name);if(!got||got.mime!==f.mime||got.content!==f.content)throw new RangeError('fire receiving file mismatch: '+f.name);}
 return {association:expected.association,coverage:expected.coverage,status:expected.status,fileCount:expected.files.length,byteCount:expected.files.reduce((n,f)=>n+utf8.encode(f.content).length,0),byteIdentityVerified:true,engineeringApproved:false,readyForConstruction:false};
}
