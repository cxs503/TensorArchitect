/** WP-013: compose same-model drainage computation and actual editable CAD review files. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,sha256,csv,validateFileNames,utf8} from '../production-data.js';
import {buildDrainageContinuity,drainageContinuityReviewFiles} from './drainage-flow-continuity.js';
import {buildCrossServiceCoordination} from '../hvac/cross-service-envelope.js';
import {sectionReviewFiles} from '../hvac/cross-service-section.js';
import {assessDrainageCoordination,drainageCoordinationCSV} from './drainage-coordination-handoff.js';
const key=(...v)=>JSON.stringify(v);
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export function composeDrainageReview(project,drain,space,requirements,cuts){
 const coordination=assessDrainageCoordination(drain,space,requirements);
 const profiles=drainageContinuityReviewFiles(drain),sections=sectionReviewFiles(project,space,cuts);
 const pairs=new Map(),profileNames=new Map(),sectionRows=new Map(),sectionNames=new Map(),seen=new Set(),rows=[];
 const append=(map,k,v)=>{if(!map.has(k))map.set(k,[]);map.get(k).push(v);};
 for(const p of profiles.index){const k=key(p.conditionId,p.outletId);if(profileNames.has(k))throw new RangeError('duplicate profile');profileNames.set(k,'profiles/'+p.name);}
 for(const s of sections.index){const k=key(s.buildingId,s.axis,s.positionM);if(sectionNames.has(k))throw new RangeError('duplicate section');sectionNames.set(k,'sections/'+s.name);}
 for(const p of coordination.rows)append(pairs,key(p.conditionId,p.pipeId),p);
 for(const s of sections.records)if(s.category==='pipe')append(sectionRows,s.objectId,s);
 for(const r of profiles.register){
  const k=key(r.conditionId,r.objectId),pp=pairs.get(k);
  if(seen.has(k)||!pp?.length)throw new RangeError('incomplete or duplicate pipe-condition coverage');seen.add(k);
  if(pp.some(p=>p.levelId!==r.levelId||p.hydraulicStatus!==r.calculationStatus))throw new RangeError('inconsistent review state');
  const sr=sectionRows.get(r.objectId)??[],sectionFiles=sr.filter(s=>s.meshStatus==='mesh-cut').map(s=>sectionNames.get(key(s.buildingId,s.axis,s.positionM)));
  if(sectionFiles.some(n=>!n))throw new RangeError('missing section drawing');
  const profileFile=r.profileStatus==='plotted'?profileNames.get(key(r.conditionId,r.outletId)):null;
  if(r.profileStatus==='plotted'&&!profileFile)throw new RangeError('missing profile drawing');
  rows.push({conditionId:r.conditionId,pipeId:r.objectId,levelId:r.levelId,outletId:r.outletId,profileStatus:r.profileStatus,profileFile:profileFile??null,hydraulicStatus:r.calculationStatus,demandM3s:r.demandM3s,capacityM3s:r.capacityM3s,sectionFiles,sectionCoverage:!sr.length?'not-in-section-scope':sr.some(s=>s.meshStatus==='blocked-geometry')?'blocked-geometry':sectionFiles.length?'mesh-cut':'no-cut-lines',comparedPairs:pp.filter(p=>p.conservativeGapM!==null).length,declaredGapSatisfiedPairs:pp.filter(p=>p.status==='separated-by-declared-bound-gap').length,potentialPairs:pp.filter(p=>p.status.startsWith('potential')).length,unresolvedPairs:pp.filter(p=>p.status.startsWith('blocked')||p.status==='unpaired').length,clearanceStatuses:[...new Set(pp.map(p=>p.status))]});
 }
 if(seen.size!==pairs.size)throw new RangeError('unrepresented coordination rows');
 const association=coordination.association,cols=['conditionId','pipeId','levelId','outletId','profileStatus','profileFile','hydraulicStatus','demandM3s','capacityM3s','sectionFiles','sectionCoverage','comparedPairs','declaredGapSatisfiedPairs','potentialPairs','unresolvedPairs','clearanceStatuses'],assoc=['projectSHA256','drainageInputSHA256','spaceInputSHA256'];
 const files=[...profiles.files.map(f=>({...f,name:'profiles/'+f.name})),...sections.files.map(f=>({...f,name:'sections/'+f.name})),{name:'clearance-pairs.csv',mime:'text/csv',content:drainageCoordinationCSV(coordination)},{name:'pipe-review-register.csv',mime:'text/csv',content:csv([[...assoc,...cols],...rows.map(r=>[...assoc.map(k=>association[k]),...cols.map(k=>safe(Array.isArray(r[k])?r[k].join(';'):r[k]))])])}];
 validateFileNames(files);const names=new Set(files.map(f=>f.name));
 if(rows.some(r=>(r.profileFile&&!names.has(r.profileFile))||r.sectionFiles.some(n=>!names.has(n))))throw new RangeError('dangling drawing reference');
 return {schema:'tensorarchitect.drainage-review-package/1',association,rows,conditions:coordination.conditions,files,engineeringApproved:false,readyForConstruction:false,limitations:['Design demand and capacity, centreline profiles, authored mesh cuts and conservative clearance review only. No cut is not clearance approval. No vertical stack hydraulics, backwater, vent, outlet capacity, fittings, supports or statutory approval.']};
}
/** Production entry: recompute both producers from current model, bind actual file bytes. */
export async function buildDrainageReviewPackage(raw){
 checkJSON(raw);plain(raw,['drainageInput','spaceInput','clearanceRequirements','cuts'],'drainage review input');
 // Own the validated snapshot before the first asynchronous digest; callers may edit their model.
 raw=structuredClone(raw);
 const drain=await buildDrainageContinuity(raw.drainageInput),space=await buildCrossServiceCoordination(raw.spaceInput);
 const result=composeDrainageReview(normalizeBuildingProject(raw.drainageInput.project),drain,space,raw.clearanceRequirements,raw.cuts);
 const association={...result.association,inputSHA256:await hashJSON(raw)};
 const fileIndex=await Promise.all(result.files.map(async f=>({name:f.name,mime:f.mime,sha256:await sha256(f.content)})));
 const manifest={schema:result.schema,association,fileIndex,conditions:result.conditions,engineeringApproved:false,readyForConstruction:false,limitations:result.limitations};
 return {...result,association,fileIndex,files:[...result.files,{name:'review-manifest.json',mime:'application/json',content:JSON.stringify(manifest,null,2)+'\n'}]};
}

/** Read back the complete editable package against the current, explicitly supplied input.
 * A verified byte identity is not construction approval or a CAD application edit test. */
export async function verifyDrainageReviewPackage(raw){
 checkJSON(raw);plain(raw,['input','files'],'drainage receiving input');
 const snapshot=structuredClone(raw);
 if(!Array.isArray(snapshot.files))throw new TypeError('drainage receiving files required');
 for(const f of snapshot.files){
  plain(f,['name','mime','content'],'drainage receiving file');
  if(typeof f.content!=='string'||typeof f.mime!=='string')throw new TypeError('invalid drainage receiving file');
 }
 validateFileNames(snapshot.files);
 const expected=await buildDrainageReviewPackage(snapshot.input);
 if(snapshot.files.length!==expected.files.length)throw new RangeError('drainage receiving file mismatch');
 const actual=new Map(snapshot.files.map(f=>[f.name,f]));
 for(const f of expected.files){
  const received=actual.get(f.name);
  if(!received||received.mime!==f.mime||received.content!==f.content)throw new RangeError('drainage receiving file mismatch: '+f.name);
 }
 return {association:expected.association,fileCount:expected.files.length,byteCount:expected.files.reduce((n,f)=>n+utf8.encode(f.content).length,0),byteIdentityVerified:true,engineeringApproved:false,readyForConstruction:false};
}
