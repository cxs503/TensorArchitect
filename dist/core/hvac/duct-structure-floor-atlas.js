/** WP-012: floor-indexed review projections of all available duct/structure pairs.
 * All other disciplines, unpaired objects and exact cut sections remain outside this output. */
import {checkJSON,hashJSON} from '../production-data.js';
import {productionSheetFiles} from '../production-drawings.js';
import {buildSharedTreeDuctStructureCoordination} from './duct-structure-coordination.js';
import {normalizeBuildingProject} from '../building-project.js';

export function projectDuctStructureFloorAtlas(receipt,levelIds){
 if(!Array.isArray(levelIds)||!levelIds.length||new Set(levelIds).size!==levelIds.length||levelIds.some(x=>typeof x!=='string'||!x))throw new RangeError('explicit unique level scope required');
 if(!receipt.association||!Array.isArray(receipt.rows)||receipt.coverage.expectedPairs!==receipt.rows.length)throw new RangeError('inconsistent pair coverage');
 const valid=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===3&&b.length===3&&a.every((v,i)=>Number.isFinite(v)&&Number.isFinite(b[i])&&b[i]>v);
 const pairs=new Set(),objects=new Map();
 const key=(kind,id)=>JSON.stringify([kind,id]);
 function add(kind,id,level,lo,hi){
  if(typeof id!=='string'||!id||!levelIds.includes(level))throw new RangeError('object outside explicit level scope');
  const k=key(kind,id),v={kind,id,level,lo,hi};
  if(objects.has(k)&&JSON.stringify(objects.get(k))!==JSON.stringify(v))throw new RangeError('inconsistent object bounds');
  objects.set(k,v);return k;
 }
 for(const r of receipt.rows){
  const d=add('duct',r.ductObjectId,r.ductLevelId,r.boundMinM,r.boundMaxM),s=add('structure',r.structureObjectId,r.structureLevelId,r.structureBoundMinM,r.structureBoundMaxM),k=JSON.stringify([d,s]);
  if(pairs.has(k))throw new RangeError('duplicate pair');
  pairs.add(k);
  if(r.candidatePointM!==null&&(!valid(r.boundMinM,r.boundMaxM)||!valid(r.structureBoundMinM,r.structureBoundMaxM)||!Array.isArray(r.candidatePointM)||r.candidatePointM.length!==3||!r.candidatePointM.every((v,i)=>Number.isFinite(v)&&v>=Math.max(r.boundMinM[i],r.structureBoundMinM[i])-1e-9&&v<=Math.min(r.boundMaxM[i],r.structureBoundMaxM[i])+1e-9)))throw new RangeError('invalid candidate position');
 }
 const sheets=[],floors=[];
 const fmt=n=>Number(n.toFixed(6)).toString();
 for(const [i,level] of levelIds.entries()){
  const rows=receipt.rows.filter(r=>r.ductLevelId===level);
  const keys=[...new Set(rows.flatMap(r=>[key('duct',r.ductObjectId),key('structure',r.structureObjectId)]))];
  const scope=keys.map(k=>objects.get(k)),known=scope.filter(o=>valid(o.lo,o.hi)),unknown=scope.filter(o=>!known.includes(o));
  const min=[0,1,2].map(j=>known.length?Math.min(...known.map(o=>o.lo[j])):0),max=[0,1,2].map(j=>known.length?Math.max(...known.map(o=>o.hi[j])):0);
  const span=max.map((v,j)=>v-min[j]),den=Math.max(1,Math.ceil(1000*Math.max(span[0]/160,span[1]/105,span[2]/105))),k=1000/den;
  if(!Number.isFinite(den))throw new RangeError('invalid drawing scale');
  const sheet={format:'tensorarchitect-production-sheet',schemaVersion:1,id:'duct-structure-floor-'+(i+1),title:'Duct / structure floor review '+(i+1),projectName:'Coordination review',kind:'coordination-floor-envelope-projections',discipline:'hvac',taskId:'duct-structure-coordination',sourceInputSHA256:receipt.association.ductStructureInputSHA256,paper:{name:'A3',widthMm:420,heightMm:297},modelSpaceUnit:'mm',scaleLabel:'Paper space 1:'+den,primitives:[],sourceReferences:[],engineeringApproved:false,readyForConstruction:false};
  const line=(a,b,layer)=>sheet.primitives.push({type:'line',a,b,layer});
  const label=(value,x,y,size=2.7,layer='TEXT')=>sheet.primitives.push({type:'text',value:String(value),at:[x,y],size,layer});
  const rect=(a,b,layer)=>{line(a,[b[0],a[1]],layer);line([b[0],a[1]],b,layer);line(b,[a[0],b[1]],layer);line([a[0],b[1]],a,layer);};
  const candidates=rows.filter(r=>r.candidatePointM!==null),blocked=rows.filter(r=>r.status.startsWith('blocked')||!r.insulationConfirmed);
  const index={sheetId:sheet.id,levelId:level,pairCount:rows.length,plottedObjects:known.length,unplottedObjects:unknown.map(o=>({kind:o.kind,id:o.id,levelId:o.level})),candidateCount:candidates.length,blockedPairCount:blocked.length,pairs:rows.map((r,j)=>({pairNumber:j+1,ductId:r.ductObjectId,structureId:r.structureObjectId,structureLevelId:r.structureLevelId,status:r.status,insulationConfirmed:r.insulationConfirmed,axisOverlapM:r.axisOverlapM,candidatePointM:r.candidatePointM})),objects:scope.map((o,j)=>({objectNumber:j+1,...o}))};
  rect([10,10],[410,287],'FRAME');
  label('HVAC / structure floor atlas - review only',15,277,4);
  label('Duct level '+(i+1)+' / '+level.slice(0,65),15,266,2.7);
  label('Pairs '+rows.length+'; candidates '+candidates.length+'; blocked or unconfirmed '+blocked.length,15,256,2.7,'NOTE');
  label('Objects plotted '+known.length+'; unplotted '+unknown.length+'; see index for identities',15,247,2.7);
  label('All paired obstacles including other levels; projections are NOT cut sections.',15,238,2.6,'NOTE');
  label('Paper scale 1:'+den+'; D/S object numbers, C pair numbers; world units m',15,229,2.6);
  for(const [view,axis,left] of [['XY plan projection',1,20],['XZ elevation projection',2,220]]){
   label(view,left,214,3.4);rect([left,88],[left+180,209],'FRAME');
   const project=v=>[left+10+(v[0]-min[0])*k,96+(v[axis]-min[axis])*k];
   for(const o of known){
    const a=project(o.lo),b=project(o.hi),layer=o.kind==='duct'?'SYSTEM':'GEOMETRY',n=scope.indexOf(o)+1;
    rect(a,b,layer);label((o.kind==='duct'?'D':'S')+n,a[0],a[1],2.2,layer);
    sheet.sourceReferences.push({view,objectNumber:n,objectId:o.id,kind:o.kind,levelId:o.level,worldMinM:o.lo,worldMaxM:o.hi,paperMinMM:a,paperMaxMM:b});
   }
   for(const r of candidates){const p=project(r.candidatePointM),n=rows.indexOf(r)+1;sheet.primitives.push({type:'circle',center:p,radius:1.5,layer:'NOTE'});label('C'+n,p[0]+1.5,p[1],2.2,'NOTE');sheet.sourceReferences.push({view,pairNumber:n,candidatePointM:r.candidatePointM,paperPointMM:p});}
   label('Origin X '+fmt(min[0])+'; '+(axis===1?'Y ':'Z ')+fmt(min[axis]),left,80,2.3);
   label('Span X '+fmt(span[0])+'; '+(axis===1?'Y ':'Z ')+fmt(span[axis]),left,73,2.3);
  }
  label(rows.length?'Full IDs and blocked pairs in accompanying index.':'NO PAIRED OBJECTS - coverage not established.',15,61,2.7,'NOTE');
  label('Unpaired ducts across scope: '+receipt.coverage.ductsWithoutObstacles.length+'; see index.',15,52,2.6,'NOTE');
  label('Input SHA256: '+receipt.association.ductStructureInputSHA256,15,40,2.2);
  label('Project SHA256: '+receipt.association.projectSHA256,15,32,2.2);
  label('Outer bounds only; not construction approval.',15,22,2.8,'NOTE');
  sheet.sourceReferences.push({association:receipt.association,levelId:level,coverage:index});
  sheets.push(sheet);floors.push(index);
 }
 return {sheets,index:{association:receipt.association,coverage:receipt.coverage,floors,unpairedDuctIds:receipt.coverage.ductsWithoutObstacles,limitations:['Grouped by duct level, not by actual cut plane; overlapping projections can be ambiguous.','Only paired straight duct and authored structure outer bounds; unpaired duct geometry and other disciplines not plotted.','No exact clash, installation, construction or acceptance.'],engineeringApproved:false,readyForConstruction:false},engineeringApproved:false,readyForConstruction:false};
}
export async function buildSharedTreeDuctStructureFloorAtlas(raw,receipt){
 checkJSON(receipt);
 const current=await buildSharedTreeDuctStructureCoordination(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered duct structure receipt');
 const project=normalizeBuildingProject(raw.clearanceInput.portFitInput.interfaceInput.loopInput.project);
 const atlas=projectDuctStructureFloorAtlas(current,project.levels.map(l=>l.id));
 return {...atlas,files:productionSheetFiles(atlas.sheets)};
}
