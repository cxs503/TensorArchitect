/** Local file adapter; integration owner supplies authorized inputs and a new output directory. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {deliverReviewedFloors} from '../../dist/core/source-adapters/reviewed-floor-delivery.js';
import {sha256,validateFileNames} from '../../dist/core/production-data.js';
import {listBimObjects,bimQuantities,exportBimScheduleCSV,exportBimQuantitiesCSV} from '../../dist/core/bim-model.js';
import {importBIMIFC} from '../../dist/core/bim-exchange.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {measureAuthoredCombinedRoomFinishBudget,measureAuthoredJointCombinedRoomFinishBudget} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {jointFinishRevisionLedger} from '../../dist/core/cost/joint-finish-revision-ledger.js';
import {assertGroupedSourceClosure,summarizeGroupedFinishRevision,summarizeGroupedFinishPriceReview} from '../../dist/core/cost/grouped-finish-revision.js';
const require=(condition,message)=>{if(!condition)throw new Error(message);};
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const flat=name=>typeof name==='string'&&path.basename(name)===name;
const sameIds=(a,b)=>Array.isArray(a)&&a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));

const sourceBindings=m=>[...m.mapping,...(m.retainedSourceMapping??[])];

// The external source-map digest is mandatory. This checks receipt integrity,
// not the original admission decision, CAD source interpretation or approval.
async function verifyReceipt(dir,expected,details=false){
  require(digest(expected),'Expected source-map SHA256 required');
  require((await fs.lstat(dir)).isDirectory(),'Receipt must be a real directory');
  async function read(name){
    require(flat(name),'Unexpected output path');
    const file=path.join(dir,name);
    require((await fs.lstat(file)).isFile(),'Not a regular receipt file: '+name);
    return fs.readFile(file);
  }
  const source=await read('source-map.json');
  require(await sha256(source)===expected,'Source-map SHA256 mismatch');
  const m=JSON.parse(source.toString('utf8'));
  require(m.engineeringApproved===false&&Array.isArray(m.files)&&Array.isArray(m.mapping),'Invalid candidate receipt');
  const entries=validateFileNames([...m.files,{name:'source-map.json'}]);
  require(entries.every(f=>flat(f.name))&&sameIds(await fs.readdir(dir),entries.map(f=>f.name)),'Receipt file set mismatch');
  const required=['model.json','model.ifc','objects.csv','quantities.csv','admitted-quantities.json','BIM-drawings-index.json'];
  require(required.every(n=>m.files.some(f=>f.name===n)),'Required receipt file missing');
  const parsed=new Map(),exchange=new Map();
  for(const f of m.files){
    const bytes=await read(f.name);
    require(digest(f.sha256)&&await sha256(bytes)===f.sha256,'Receipt file SHA256 mismatch: '+f.name);
    if(['model.ifc','objects.csv','quantities.csv'].includes(f.name))exchange.set(f.name,bytes);
    if(f.name==='model.json')require(f.sha256===m.modelSHA256,'Model SHA256 mismatch');
    if(['model.json','admitted-quantities.json','BIM-drawings-index.json'].includes(f.name))parsed.set(f.name,JSON.parse(bytes.toString('utf8')));
  }
  const model=parsed.get('model.json'),objects=listBimObjects(model),by=new Map(objects.map(o=>[o.id,o]));
  require(model.id===m.projectId&&model.revision===m.projectRevision,'Receipt model identity/revision mismatch');
  const ids=m.mapping.map(v=>v.objectId);
  require(m.retainedSourceMapping===undefined||(digest(m.revisionOfSourceMapSHA256)&&Array.isArray(m.retainedSourceMapping)),'Invalid retained source mapping');
  const bindings=sourceBindings(m);
  require(new Set(bindings.map(v=>v.objectId)).size===bindings.length&&ids.length>0&&bindings.every(v=>{
    const o=by.get(v.objectId);
    return o?.source==='authoring'&&o.levelId===v.levelId&&o.category===v.category&&
      (['door','window'].includes(o.category)?o.hostId===v.hostId&&by.get(o.hostId)?.category==='wall':v.hostId===undefined);
  }),'Receipt source-object mapping mismatch');
  const admitted=parsed.get('admitted-quantities.json');
  require(sameIds(admitted.rows.map(v=>v.id),ids),'Receipt admitted quantity IDs mismatch');
  // Recompute using the current model quantity engine, not the submitted totals.
  // Match JSON representation (including unknown/null values) rather than JS -0.
  const measured=JSON.parse(JSON.stringify(bimQuantities(model,{objectIds:ids})));
  require(isDeepStrictEqual(admitted,measured),'Receipt admitted quantities disagree with model');
  // Check complete exchange outputs, including objects not admitted in this run.
  for(const [name,expectedCSV] of [['objects.csv',exportBimScheduleCSV(model)],['quantities.csv',exportBimQuantitiesCSV(model)]])
    require(exchange.get(name).equals(Buffer.from(expectedCSV,'utf8')),'Receipt full-model CSV disagrees with model: '+name);
  const ifc=importBIMIFC(exchange.get('model.ifc').toString('utf8'));
  require(ifc.validation.status==='passed'&&isDeepStrictEqual(ifc.project,normalizeBuildingProject(model)),'Receipt IFC disagrees with model');
  const index=parsed.get('BIM-drawings-index.json');
  require(m.mapping.every(v=>index.sheets.some(s=>s.objectIds.includes(v.objectId))),'Receipt mapped object absent from drawings');
  if(m.floorCoverage!==undefined){
    require(Array.isArray(m.floorCoverage)&&sameIds(m.floorCoverage.map(v=>v.levelId),model.levels.map(l=>l.id)),'Receipt floor coverage mismatch');
    for(const row of m.floorCoverage){
      const admitted=ids.filter(id=>by.get(id).levelId===row.levelId);
      const other=objects.filter(o=>o.levelId===row.levelId&&!ids.includes(o.id)).map(o=>o.id);
      require(row.completeFloorCoverageClaimed===false&&row.admissionState===(admitted.length?'selected-source-objects':'not-admitted-this-run')&&sameIds(row.admittedObjectIds,admitted)&&sameIds(row.otherModelObjectIds,other),'Receipt floor object coverage mismatch');
    }
    require(sameIds(m.unassignedOtherModelObjectIds,objects.filter(o=>!ids.includes(o.id)&&!model.levels.some(l=>l.id===o.levelId)).map(o=>o.id)),'Receipt unassigned object coverage mismatch');
  }
  const summary={projectId:model.id,revision:model.revision,objects:ids.length,files:entries.length,sourceMapSHA256:expected,receiptVerified:true,engineeringApproved:false};
  return details?{summary,manifest:m,by,objectCount:objects.length,model,index,basis:{buildings:model.buildings,levels:model.levels}}:summary;
}
// Optional stronger receiving: independently pinned original input bytes and
// the same admitted report are replayed through the existing production entry.
// This is deterministic admission replay, NOT independent CAD interpretation.
async function verifySourceReplay(dir,expected,project,admission,admissionSHA,pairs,previousMap=null){
  const actual=await verifyReceipt(dir,expected,true);
  const m=actual.manifest;
  require(digest(admissionSHA)&&admissionSHA===m.admissionSHA256,'Replay admission SHA256 mismatch');
  require(pairs.length>=2&&pairs.length%2===0,'Replay requires original SOURCE REPORT pairs');
  const projectText=await fs.readFile(project,'utf8'),decision=await fs.readFile(admission,'utf8');
  require(await sha256(projectText)===m.baseProjectSHA256,'Replay base model SHA256 mismatch');
  const inputs=[];
  for(let i=0;i<pairs.length;i+=2)inputs.push({sourceBytes:await fs.readFile(pairs[i]),reportText:await fs.readFile(pairs[i+1],'utf8')});
  const replay=await deliverReviewedFloors(projectText,decision,admissionSHA,inputs,previousMap);
  require(replay.manifest.modelSHA256===m.modelSHA256,'Replay native model disagrees with receipt');
  for(const field of ['mapping','omissions','floorCoverage','unassignedOtherModelObjectIds','drawingOmissions','sharedWallMode','revisionOfSourceMapSHA256','retainedSourceMapping'])
    require(isDeepStrictEqual(replay.manifest[field],m[field]),'Replay source map disagrees: '+field);
  const name='cad-boundary-source-evidence.json',entry=m.files.find(f=>f.name===name);
  require(entry,'Replay requires room boundary source evidence');
  const bytes=await fs.readFile(path.join(dir,name));
  require(await sha256(bytes)===entry.sha256,'Replay evidence changed after receipt verification');
  const rebuilt=replay.files.find(f=>f.name===name);
  require(rebuilt&&bytes.equals(Buffer.from(rebuilt.content,'utf8')),'Replay room boundary evidence disagrees with original inputs');
  // Receipt integrity alone permits a producer to re-pin an edited or stale
  // drawing. Reconstruct the complete drawing set from the pinned admission.
  // IFC and tables have separate semantic checks in verifyReceipt.
  require(sameIds(m.files.map(f=>f.name),replay.manifest.files.map(f=>f.name)),
    'Replay delivery file set disagrees with original inputs');
  const drawings=replay.files.filter(f=>/\.(?:dxf|svg)$/i.test(f.name)||
    ['BIM-drawings-index.json','BIM-drawing-book.html'].includes(f.name));
  require(drawings.some(f=>f.name.endsWith('.dxf'))&&
    drawings.some(f=>f.name==='BIM-drawings-index.json')&&
    drawings.some(f=>f.name==='BIM-drawing-book.html'),'Replay drawing set missing');
  for(const f of drawings){
    const file=path.join(dir,f.name);
    require((await fs.lstat(file)).isFile(),'Replay drawing is not a regular file: '+f.name);
    const actualBytes=await fs.readFile(file);
    const entry=m.files.find(v=>v.name===f.name);
    require(await sha256(actualBytes)===entry.sha256,'Replay drawing changed after receipt verification: '+f.name);
    require(actualBytes.equals(Buffer.from(f.content,'utf8')),
      'Replay drawing disagrees with original inputs: '+f.name);
  }
  return {...actual.summary,sourceReplayVerified:true,sourcePairs:inputs.length,
    drawingReplayVerified:true,drawingReplayFiles:drawings.length,
    roomEvidenceCount:JSON.parse(rebuilt.content).rooms.length,sourceEvidenceSHA256:entry.sha256,
    originalCADInterpretationRevalidated:false,engineeringApproved:false};
}

// Optional independently pinned starting model, not approval of its objects.
async function verifyInitialBase(file,expected){
  require(digest(expected),'Expected initial base SHA256 required');
  require((await fs.lstat(file)).isFile(),'Initial base must be a regular file');
  const bytes=await fs.readFile(file);
  require(await sha256(bytes)===expected,'Initial base SHA256 mismatch');
  const model=JSON.parse(bytes.toString('utf8')),objects=listBimObjects(model),by=new Map(objects.map(o=>[o.id,o]));
  require(by.size===objects.length,'Initial base duplicate model object ID');
  return {manifest:{projectId:model.id,projectRevision:model.revision,modelSHA256:expected},by,basis:{buildings:model.buildings,levels:model.levels}};
}
// Additive receipt history only: no automatic re-admission of historical sources.
async function verifyChain(pairs,initial=null){
  require(pairs.length>=(initial?2:4)&&pairs.length%2===0,'Chain requires DIR SHA pairs (at least two without an initial base)');
  const history=new Map(),stages=[];
  let previous=initial,current;
  for(let i=0;i<pairs.length;i+=2){
    current=await verifyReceipt(pairs[i],pairs[i+1],true);
    const {manifest:m,by,summary}=current;
    require(Array.isArray(m.floorCoverage),'Chain requires explicit floor coverage');
    require(by.size===current.objectCount,'Chain duplicate model object ID');
    const ids=m.mapping.map(v=>v.objectId);
    if(previous){
      require(m.projectId===previous.manifest.projectId&&m.projectRevision===previous.manifest.projectRevision+1,'Chain project or revision mismatch');
      require(m.baseProjectSHA256===previous.manifest.modelSHA256,'Chain base model SHA256 mismatch');
      require(isDeepStrictEqual(current.basis,previous.basis),'Chain building/level basis changed');
      require(ids.every(id=>!previous.by.has(id)),'Chain re-admission of existing object');
      for(const [id,object] of previous.by){
        require(by.has(id)&&isDeepStrictEqual(by.get(id),object),'Chain retained object changed: '+id);
      }
      require(by.size===previous.by.size+ids.length,'Chain contains unbound new objects');
    }
    for(const id of ids){
      require(!history.has(id),'Chain duplicate admission ID');
      history.set(id,summary.sourceMapSHA256);
    }
    stages.push({revision:m.projectRevision,sourceMapSHA256:summary.sourceMapSHA256,modelSHA256:m.modelSHA256,admittedObjectIds:ids});
    previous=current;
  }
  const currentIds=new Set(current.manifest.mapping.map(v=>v.objectId));
  return {projectId:current.summary.projectId,revision:current.summary.revision,chainVerified:true,stages,
    historicallyBoundObjects:history.size,currentAdmissionObjects:currentIds.size,
    historicalObjectIds:[...history.keys()].filter(id=>!currentIds.has(id)),
    unboundFinalObjectIds:[...current.by.keys()].filter(id=>!history.has(id)),
    originalSourcesRevalidated:false,initialBaseVerified:initial!==null,
    ...(initial?{initialBaseSHA256:initial.manifest.modelSHA256,initialBaseObjectIds:[...initial.by.keys()]}:{}),engineeringApproved:false};
}
async function verifyRevision(beforeDir,beforeSHA,afterDir,afterSHA,details=false){
  const before=await verifyReceipt(beforeDir,beforeSHA,true),after=await verifyReceipt(afterDir,afterSHA,true),m=after.manifest;
  require(m.revisionOfSourceMapSHA256===beforeSHA&&m.baseProjectSHA256===before.manifest.modelSHA256&&m.projectId===before.manifest.projectId&&m.projectRevision===before.manifest.projectRevision+1&&isDeepStrictEqual(before.basis,after.basis)&&m.sharedWallMode===before.manifest.sharedWallMode,'Revision receipt base mismatch');
  const levelIds=[...new Set(m.mapping.map(v=>v.levelId))],revisedLevels=new Set(levelIds),old=sourceBindings(before.manifest).filter(v=>revisedLevels.has(v.levelId)),ids=m.mapping.map(v=>v.objectId);
  require(m.mapping.every(v=>old.some(p=>p.objectId===v.objectId&&p.levelId===v.levelId&&p.category===v.category&&p.hostId===v.hostId&&isDeepStrictEqual(p.sourcePaths,v.sourcePaths)&&isDeepStrictEqual(p.translation,v.translation)&&isDeepStrictEqual(p.reviewBindings?.map(w=>[w.roomId,w.levelId,w.sourcePaths,w.translation]),v.reviewBindings?.map(w=>[w.roomId,w.levelId,w.sourcePaths,w.translation]))))&&sameIds(ids,old.map(v=>v.objectId)),'Revision source identity mismatch');
  require([...before.by.values()].filter(o=>revisedLevels.has(o.levelId)).every(o=>ids.includes(o.id)),'Revision floor contains unbound geometry');
  require(before.by.size===after.by.size&&[...before.by].every(([id,o])=>after.by.has(id)&&(ids.includes(id)||isDeepStrictEqual(o,after.by.get(id)))),'Revision retained object changed');
  // The previous receipt digest pins the inherited records. Never promote
  // retained geometry to current admission or regenerate prior evidence.
  require(isDeepStrictEqual(m.retainedSourceMapping??[],sourceBindings(before.manifest).filter(v=>!ids.includes(v.objectId))),'Revision retained source mapping mismatch');
  // Report only the actual verified pair. Stable IDs are not evidence of
  // unchanged professional calculations. Unknown values must stay unknown.
  const oldRows=new Map(bimQuantities(before.model,{objectIds:ids}).rows.map(r=>[r.id,r]));
  const newRows=new Map(bimQuantities(after.model,{objectIds:ids}).rows.map(r=>[r.id,r]));
  const fields=['length','area','grossVolume','netVolume','surfaceArea','mass','cost','carbon'];
  const objects=ids.map(id=>{
    const a=oldRows.get(id),b=newRows.get(id);
    require(a&&b,'Revision quantity object missing');
    const quantities=Object.fromEntries(fields.map(k=>{
      const x=Number.isFinite(a[k])?a[k]:null,y=Number.isFinite(b[k])?b[k]:null;
      return [k,{before:x,after:y,delta:x===null||y===null?null:y-x}];
    }));
    return {id,category:b.category,changed:!isDeepStrictEqual(before.by.get(id),after.by.get(id))||!isDeepStrictEqual(a,b),quantities};
  });
  const changed=new Set(objects.filter(o=>o.changed).map(o=>o.id));
  // Conservative union of old and new sheet references, including removed views.
  const affectedDrawingFiles=[...new Set([before.index,after.index].flatMap(index=>index.sheets.filter(s=>s.objectIds.some(id=>changed.has(id))).map(s=>s.dxf)))].sort();
  const revisionImpact={baseModelSHA256:before.manifest.modelSHA256,modelSHA256:m.modelSHA256,
    baseRevision:before.manifest.projectRevision,revision:m.projectRevision,levelId:levelIds.length===1?levelIds[0]:null,levelIds,
    reviewedObjectIds:ids,retainedObjectIds:[...after.by.keys()].filter(id=>!ids.includes(id)),objects,affectedDrawingFiles,
    currency:after.model.bim.settings.currency,professionalRecalculationRequired:changed.size>0,
    professionalRecalculationExecuted:false,engineeringApproved:false,
    limits:['Quantity delta is a model estimate, not a priced budget. Null values remain unknown.','Drawing list is object-reference impact, not complete dependency analysis. Retained objects do not imply retained professional validity.']};
  const receipt={...after.summary,revisionVerified:true,previousSourceMapSHA256:beforeSHA,revisionImpact};
  return details?{receipt,before,after}:receipt;
}
// Recalculate the same explicitly selected room finish scope on the two verified
// One independently pinned initial admission, followed only by controlled
// revisions of that same source-bound scope. Do not infer missing bindings
// across additive admissions, or silently accept a skipped predecessor.
async function verifyRevisionChainFromBase(baseFile,baseSHA,pairs){
  require(pairs.length>=4&&pairs.length%2===0,'Revision chain requires an initial admission and at least one revision');
  const initial=await verifyInitialBase(baseFile,baseSHA);
  const first=await verifyReceipt(pairs[0],pairs[1],true);
  require(first.manifest.revisionOfSourceMapSHA256===undefined,'Revision chain must start with an admission');
  await verifyChain(pairs.slice(0,2),initial);
  const stages=[{kind:'admission',revision:first.summary.revision,sourceMapSHA256:pairs[1],modelSHA256:first.manifest.modelSHA256,reviewedObjectIds:first.manifest.mapping.map(v=>v.objectId)}];
  const latest=new Map(first.manifest.mapping.map(v=>[v.objectId,pairs[1]]));
  for(let i=2;i<pairs.length;i+=2){
    const {receipt,after}=await verifyRevision(pairs[i-2],pairs[i-1],pairs[i],pairs[i+1],true);
    const impact=receipt.revisionImpact;
    require(sameIds(sourceBindings(after.manifest).map(v=>v.objectId),[...latest.keys()]),'Revision chain source scope changed');
    for(const id of impact.reviewedObjectIds)latest.set(id,pairs[i+1]);
    stages.push({kind:'revision',revision:receipt.revision,sourceMapSHA256:pairs[i+1],modelSHA256:impact.modelSHA256,reviewedObjectIds:impact.reviewedObjectIds,reviewedLevelIds:impact.levelIds,retainedObjectIds:impact.retainedObjectIds,affectedDrawingFiles:impact.affectedDrawingFiles});
  }
  return {projectId:first.summary.projectId,revision:stages.at(-1).revision,initialBaseSHA256:baseSHA,revisionChainVerified:true,stages,sourceBoundObjects:latest.size,latestSourceMapByObject:[...latest].map(([objectId,sourceMapSHA256])=>({objectId,sourceMapSHA256})),originalSourcesRevalidated:false,professionalRecalculationExecuted:false,engineeringApproved:false};
}
// Reconstruct every stage from its separately pinned original bytes. This
// verifies deterministic native admission and drawing replay, not independent
// interpretation of the CAD or any professional approval.
async function verifySourceRevisionChainFromBase(baseFile,baseSHA,planFile,planSHA){
  require(digest(planSHA)&&(await fs.lstat(planFile)).isFile(),'Expected regular source replay plan and SHA256');
  const bytes=await fs.readFile(planFile);
  require(await sha256(bytes)===planSHA,'Source replay plan SHA256 mismatch');
  const plan=JSON.parse(bytes.toString('utf8'));
  const nonempty=v=>typeof v==='string'&&v.trim().length>0;
  require(plan&&plan.schemaVersion===1&&Array.isArray(plan.stages)&&plan.stages.length>=2,'Source replay plan requires an admission and at least one revision');
  for(const s of plan.stages){
    require(s&&nonempty(s.dir)&&digest(s.sourceMapSHA256)&&nonempty(s.admission)&&digest(s.admissionSHA256)&&Array.isArray(s.inputs)&&s.inputs.length>0&&s.inputs.every(x=>x&&nonempty(x.source)&&nonempty(x.report)),'Invalid source replay stage');
  }
  const stages=plan.stages;
  const chain=await verifyRevisionChainFromBase(baseFile,baseSHA,stages.flatMap(s=>[s.dir,s.sourceMapSHA256]));
  const replayStages=[];
  for(let i=0;i<stages.length;i++){
    const s=stages[i],prior=i===0?null:stages[i-1];
    let previousMap=null;
    if(prior){
      previousMap=await fs.readFile(path.join(prior.dir,'source-map.json'),'utf8');
      require(await sha256(previousMap)===prior.sourceMapSHA256,'Replay previous source map changed');
    }
    const replay=await verifySourceReplay(s.dir,s.sourceMapSHA256,prior?path.join(prior.dir,'model.json'):baseFile,s.admission,s.admissionSHA256,s.inputs.flatMap(x=>[x.source,x.report]),previousMap);
    replayStages.push({kind:chain.stages[i].kind,revision:chain.stages[i].revision,sourceMapSHA256:s.sourceMapSHA256,sourcePairs:replay.sourcePairs,drawingReplayFiles:replay.drawingReplayFiles,roomEvidenceCount:replay.roomEvidenceCount,sourceEvidenceSHA256:replay.sourceEvidenceSHA256});
  }
  return {...chain,sourceReplayPlanSHA256:planSHA,sourceRevisionChainReplayVerified:true,replayStages,originalCADInterpretationRevalidated:false,engineeringApproved:false};
}
// CAD revisions. Rebinding the options is a new decision, never inherited approval.
async function verifyFinishRevision(oldDir,oldSHA,newDir,newSHA,oldOptions,oldOptionsSHA,newOptions,newOptionsSHA){
  const {receipt,before,after}=await verifyRevision(oldDir,oldSHA,newDir,newSHA,true);
  async function readOptions(file,expected){
    require(digest(expected)&&(await fs.lstat(file)).isFile(),'Expected regular finish options file and SHA256');
    const bytes=await fs.readFile(file);require(await sha256(bytes)===expected,'Finish options SHA256 mismatch');
    return JSON.parse(bytes.toString('utf8'));
  }
  const a=await readOptions(oldOptions,oldOptionsSHA),b=await readOptions(newOptions,newOptionsSHA);
  return {...receipt,finishRevision:await measureFinishPair({receipt,before,after},a,b,oldOptionsSHA,newOptionsSHA)};
}
function validateFinishPairScope({receipt,before,after},a,b,allowRetained=false,checkOpenings=allowRetained){
  const {expectedProjectSHA256:ah,expectedRevision:ar,...scopeA}=a;
  const {expectedProjectSHA256:bh,expectedRevision:br,...scopeB}=b;
  require(isDeepStrictEqual(scopeA,scopeB),'Finish measurement scope or prices changed; separate review required');
  const ids=new Set([a.spaceId,...a.selections.flatMap(s=>[s.wallId,...(s.revealDetails??[]).map(r=>r.openingId)])]);
  const level=sourceBindings(before.manifest).find(m=>m.objectId===a.spaceId)?.levelId;
  const retained=!receipt.revisionImpact.levelIds.includes(level);
  require(!retained||allowRetained,'Finish room is outside revised source scope');
  for(const stage of [before,after]){
    const mapped=new Map(sourceBindings((retained?before:stage).manifest).map(m=>[m.objectId,m]));
    require(level&&mapped.get(a.spaceId)?.levelId===level&&mapped.get(a.spaceId)?.category==='space','Finish room is outside revised source scope');
    for(const selection of a.selections){
      const wall=mapped.get(selection.wallId);
      require(wall?.category==='wall'&&wall.levelId===level,'Finish wall is outside revised source scope');
      for(const reveal of selection.revealDetails??[]){
        const opening=mapped.get(reveal.openingId);
        require(['door','window'].includes(opening?.category)&&opening.levelId===level&&opening.hostId===wall.objectId,'Finish reveal is outside revised source scope');
      }
      if(checkOpenings)for(const opening of stage.by.values())if(opening.hostId===wall.objectId&&['door','window'].includes(opening.category)){
        require(mapped.get(opening.id)?.hostId===wall.objectId&&mapped.get(opening.id)?.levelId===level,'Finish opening lacks source binding');
        ids.add(opening.id);
      }
    }
  }
  if(retained)require([...ids].every(id=>before.by.has(id)&&isDeepStrictEqual(before.by.get(id),after.by.get(id))),'Retained finish object changed');
  return {ids,level,retained};
}
// Apply the same source closure at the measurement boundary for every CLI entry.
function validateClosedFinishScope(verified,a,b,roomIds,allowRetained=false){
  const scope=validateFinishPairScope(verified,a,b,allowRetained,true);
  assertGroupedSourceClosure(sourceBindings(verified.before.manifest),roomIds,scope.ids);
  if(!scope.retained)assertGroupedSourceClosure(verified.after.manifest.mapping,roomIds,scope.ids);
  return scope;
}
async function measureFinishPair(verified,a,b,oldOptionsSHA,newOptionsSHA,allowRetained=false){
  const {before,after}=verified,{ids,level,retained}=validateClosedFinishScope(verified,a,b,[a.spaceId],allowRetained);
  const previous=await measureAuthoredCombinedRoomFinishBudget(before.model,a);
  const current=await measureAuthoredCombinedRoomFinishBudget(after.model,b);
  const quantities=current.quantities.map(q=>{const p=previous.quantities.find(x=>x.role===q.role);return {role:q.role,unit:q.unit,before:p.areaM2,after:q.areaM2,delta:q.areaM2-p.areaM2};});
  const priceDelta=previous.heightAndPriceGatedSelectedScopeTotal===null||current.heightAndPriceGatedSelectedScopeTotal===null?null:current.heightAndPriceGatedSelectedScopeTotal-previous.heightAndPriceGatedSelectedScopeTotal;
  return {previousOptionsSHA256:oldOptionsSHA,currentOptionsSHA256:newOptionsSHA,scopeObjectIds:[...ids],quantities,selectedScopePriceDelta:priceDelta,previous,current,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,levelId:level,retainedSourceScope:retained};
}
// Independent room scopes only. Shared wall/door allocation needs the existing joint engine.
async function verifyFinishBatchRevision(oldDir,oldSHA,newDir,newSHA,oldOptions,oldOptionsSHA,newOptions,newOptionsSHA){
  const verified=await verifyRevision(oldDir,oldSHA,newDir,newSHA,true);
  async function readBatch(file,expected){
    require(digest(expected)&&(await fs.lstat(file)).isFile(),'Expected regular finish batch file and SHA256');
    const bytes=await fs.readFile(file);require(await sha256(bytes)===expected,'Finish batch SHA256 mismatch');
    const rows=JSON.parse(bytes.toString('utf8'));
    require(Array.isArray(rows)&&rows.length>0&&rows.length<=100,'Explicit bounded finish room batch required');
    require(rows.every(r=>r&&typeof r.spaceId==='string')&&new Set(rows.map(r=>r.spaceId)).size===rows.length,'Duplicate or invalid finish room');
    return rows;
  }
  const a=await readBatch(oldOptions,oldOptionsSHA),b=await readBatch(newOptions,newOptionsSHA);
  require(sameIds(a.map(r=>r.spaceId),b.map(r=>r.spaceId)),'Finish batch room scope changed');
  require([...a,...b].every(r=>r.currency===a[0].currency),'Mixed finish batch currencies');
  const rooms=[],used=new Set();
  for(const row of a){
    const current=b.find(x=>x.spaceId===row.spaceId);
    const r=await measureFinishPair(verified,row,current,oldOptionsSHA,newOptionsSHA,true);
    require(r.scopeObjectIds.every(id=>!used.has(id)),'Shared finish object requires joint measurement');
    r.scopeObjectIds.forEach(id=>used.add(id));rooms.push({spaceId:row.spaceId,...r});
  }
  const quantities=rooms[0].quantities.map(q=>{
    const rows=rooms.map(r=>r.quantities.find(x=>x.role===q.role&&x.unit===q.unit));
    require(rows.every(Boolean),'Inconsistent finish quantity roles');
    const before=rows.reduce((n,x)=>n+x.before,0),after=rows.reduce((n,x)=>n+x.after,0);
    require(Number.isFinite(before)&&Number.isFinite(after),'Nonfinite finish batch quantities');
    return {role:q.role,unit:q.unit,before,after,delta:after-before};
  });
  const total=key=>rooms.every(r=>Number.isFinite(r[key].heightAndPriceGatedSelectedScopeTotal))?rooms.reduce((n,r)=>n+r[key].heightAndPriceGatedSelectedScopeTotal,0):null;
  const beforeTotal=total('previous'),afterTotal=total('current');
  require([beforeTotal,afterTotal].every(v=>v===null||Number.isFinite(v)),'Nonfinite finish batch price');
  return {...verified.receipt,finishBatchRevision:{previousOptionsSHA256:oldOptionsSHA,currentOptionsSHA256:newOptionsSHA,currency:a[0].currency,rooms,quantities,selectedScopeBefore:beforeTotal,selectedScopeAfter:afterTotal,selectedScopePriceDelta:beforeTotal===null||afterTotal===null?null:afterTotal-beforeTotal,coverageDenominator:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false}};
}

// A shared host is not an independent room batch: measure both sides and
// allocate its reveal strips once using the existing joint measurement engine.
async function verifyJointFinishRevision(oldDir,oldSHA,newDir,newSHA,oldOptions,oldOptionsSHA,newOptions,newOptionsSHA){
  const verified=await verifyRevision(oldDir,oldSHA,newDir,newSHA,true),{receipt,before,after}=verified;
  async function read(file,expected){
    require(digest(expected)&&(await fs.lstat(file)).isFile(),'Expected regular finish options file and SHA256');
    const bytes=await fs.readFile(file);require(await sha256(bytes)===expected,'Finish options SHA256 mismatch');
    return JSON.parse(bytes.toString('utf8'));
  }
  const a=await read(oldOptions,oldOptionsSHA),b=await read(newOptions,newOptionsSHA);
  return {...receipt,jointFinishRevision:await measureJointFinishPair(verified,a,b,oldOptionsSHA,newOptionsSHA)};
}
async function measureJointFinishPair(verified,a,b,oldOptionsSHA,newOptionsSHA,allowRetained=false){
  const {receipt,before,after}=verified;
  require(a&&b&&Array.isArray(a.rooms)&&Array.isArray(b.rooms)&&a.rooms.length===2&&b.rooms.length===2&&a.rooms[0].spaceId!==a.rooms[1].spaceId&&a.openingId===b.openingId,'Same shared door and two distinct rooms required');
  require(before.manifest.sharedWallMode==='opposite-source-pairs-v1'&&after.manifest.sharedWallMode===before.manifest.sharedWallMode,'Shared source receipt required');
  const ids=a.rooms.map(r=>r.spaceId),level=sourceBindings(before.manifest).find(m=>m.objectId===ids[0])?.levelId,retained=!receipt.revisionImpact.levelIds.includes(level);
  require(level&&(!retained||allowRetained),'Joint finish room is outside revised source scope');
  for(const stage of [before,after]){
    const map=new Map(sourceBindings((retained?before:stage).manifest).map(m=>[m.objectId,m])),door=map.get(a.openingId),wall=map.get(door?.hostId);
    require(door?.category==='door'&&wall?.category==='wall'&&door.levelId===level&&wall.levelId===level,'Shared door and host outside revised source scope');
    for(const object of [door,wall])require(sameIds(object.reviewBindings?.map(w=>w.roomId),ids),'Shared object lacks both room witnesses');
  }
  const scopeObjectIds=new Set();
  for(let i=0;i<2;i++){
    const scope=validateClosedFinishScope(verified,a.rooms[i],b.rooms[i],ids,allowRetained);
    scope.ids.forEach(id=>scopeObjectIds.add(id));
  }
  const previous=await measureAuthoredJointCombinedRoomFinishBudget(before.model,a),current=await measureAuthoredJointCombinedRoomFinishBudget(after.model,b);
  require(previous.levelId===level&&current.levelId===level&&previous.currency===current.currency,'Joint finish level or currency changed');
  const quantities=current.quantities.map(q=>{const p=previous.quantities.find(x=>x.role===q.role&&x.unit===q.unit);require(p&&Number.isFinite(p.areaM2)&&Number.isFinite(q.areaM2),'Invalid joint quantity');return {role:q.role,unit:q.unit,before:p.areaM2,after:q.areaM2,delta:q.areaM2-p.areaM2};});
  const x=previous.coordinatedSelectedScopeTotal,y=current.coordinatedSelectedScopeTotal;
  return {previousOptionsSHA256:oldOptionsSHA,currentOptionsSHA256:newOptionsSHA,scopeObjectIds:[...scopeObjectIds],quantities,ledger:jointFinishRevisionLedger(previous,current,ids),previous,current,selectedScopePriceDelta:x===null||y===null?null:y-x,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,levelId:level,retainedSourceScope:retained};
}

async function verifyGroupedFinishRevision(oldDir,oldSHA,newDir,newSHA,oldOptions,oldOptionsSHA,newOptions,newOptionsSHA){
  const verified=await verifyRevision(oldDir,oldSHA,newDir,newSHA,true);
  async function read(file,expected){
    require(digest(expected)&&(await fs.lstat(file)).isFile(),'Expected regular finish group file and SHA256');
    const bytes=await fs.readFile(file);require(await sha256(bytes)===expected,'Finish group SHA256 mismatch');
    const groups=JSON.parse(bytes.toString('utf8'));
    require(Array.isArray(groups)&&groups.length>0&&groups.length<=100&&groups.every(g=>g&&['room','joint'].includes(g.kind)&&g.options),'Explicit bounded finish groups required');
    return groups;
  }
  const a=await read(oldOptions,oldOptionsSHA),b=await read(newOptions,newOptionsSHA);
  require(a.length===b.length&&a.every((g,i)=>g.kind===b[i].kind),'Finish group order or kind changed');
  const groups=[],summaries=[];
  for(let i=0;i<a.length;i++){
    const kind=a[i].kind,p=a[i].options,q=b[i].options;
    const oldRooms=kind==='joint'?p.rooms:[p],newRooms=kind==='joint'?q.rooms:[q];
    require(Array.isArray(oldRooms)&&Array.isArray(newRooms)&&oldRooms.length===newRooms.length&&oldRooms.length===(kind==='joint'?2:1),'Invalid grouped room options');
    const result=kind==='joint'?await measureJointFinishPair(verified,p,q,oldOptionsSHA,newOptionsSHA,true):await measureFinishPair(verified,p,q,oldOptionsSHA,newOptionsSHA,true);
    const roomIds=kind==='joint'?p.rooms.map(r=>r.spaceId):[p.spaceId];
    const beforeTotal=kind==='joint'?result.previous.coordinatedSelectedScopeTotal:result.previous.heightAndPriceGatedSelectedScopeTotal;
    const afterTotal=kind==='joint'?result.current.coordinatedSelectedScopeTotal:result.current.heightAndPriceGatedSelectedScopeTotal;
    groups.push({kind,roomIds,...result});
    summaries.push({kind,roomIds,levelId:result.levelId,currency:result.current.currency,scopeObjectIds:result.scopeObjectIds,quantities:result.quantities,beforeTotal,afterTotal});
  }
  return {...verified.receipt,groupedFinishRevision:{previousOptionsSHA256:oldOptionsSHA,currentOptionsSHA256:newOptionsSHA,groups,...summarizeGroupedFinishRevision(summaries),priceReview:summarizeGroupedFinishPriceReview(groups)}};
}

const args=process.argv.slice(2);
if(args[0]==='--verify-source-revision-chain-from-base'){
  require(args.length===5,'Usage: --verify-source-revision-chain-from-base BASE BASE_SHA PLAN PLAN_SHA');
  console.log(JSON.stringify(await verifySourceRevisionChainFromBase(...args.slice(1))));
}else if(args[0]==='--verify-revision-chain-from-base'){
  require(args.length>=7&&args.length%2===1,'Usage: --verify-revision-chain-from-base BASE BASE_SHA ADMISSION_DIR SHA REVISION_DIR SHA [DIR SHA ...]');
  console.log(JSON.stringify(await verifyRevisionChainFromBase(args[1],args[2],args.slice(3))));
}else if(args[0]==='--verify-chain-from-base'){
  require(args.length>=5&&args.length%2===1,'Usage: node reviewed-floor-delivery.mjs --verify-chain-from-base BASE BASE_SHA DIR SHA [DIR SHA ...]');
  console.log(JSON.stringify(await verifyChain(args.slice(3),await verifyInitialBase(args[1],args[2]))));
}else if(args[0]==='--verify-chain'){
  console.log(JSON.stringify(await verifyChain(args.slice(1))));
}else if(args[0]==='--verify-grouped-finish-revision'){
  require(args.length===9,'Usage: --verify-grouped-finish-revision OLD_DIR OLD_SHA NEW_DIR NEW_SHA OLD_OPTIONS OLD_OPTIONS_SHA NEW_OPTIONS NEW_OPTIONS_SHA');
  console.log(JSON.stringify(await verifyGroupedFinishRevision(...args.slice(1))));
}else if(args[0]==='--verify-joint-finish-revision'){
  require(args.length===9,'Usage: --verify-joint-finish-revision OLD_DIR OLD_SHA NEW_DIR NEW_SHA OLD_OPTIONS OLD_OPTIONS_SHA NEW_OPTIONS NEW_OPTIONS_SHA');
  console.log(JSON.stringify(await verifyJointFinishRevision(...args.slice(1))));
}else if(args[0]==='--verify-finish-batch-revision'){
  require(args.length===9,'Usage: --verify-finish-batch-revision OLD_DIR OLD_SHA NEW_DIR NEW_SHA OLD_OPTIONS OLD_OPTIONS_SHA NEW_OPTIONS NEW_OPTIONS_SHA');
  console.log(JSON.stringify(await verifyFinishBatchRevision(...args.slice(1))));
}else if(args[0]==='--verify-finish-revision'){
  require(args.length===9,'Usage: --verify-finish-revision OLD_DIR OLD_SHA NEW_DIR NEW_SHA OLD_OPTIONS OLD_OPTIONS_SHA NEW_OPTIONS NEW_OPTIONS_SHA');
  console.log(JSON.stringify(await verifyFinishRevision(...args.slice(1))));
}else if(args[0]==='--verify-revision'){
  require(args.length===5,'Usage: --verify-revision OLD_DIR OLD_SHA NEW_DIR NEW_SHA');
  console.log(JSON.stringify(await verifyRevision(...args.slice(1))));
}else if(args[0]==='--verify-source-replay'){
  require(args.length>=8&&args.length%2===0,'Usage: --verify-source-replay OUT MAP_SHA BASE ADMISSION ADMISSION_SHA SOURCE REPORT [SOURCE REPORT ...]');
  console.log(JSON.stringify(await verifySourceReplay(...args.slice(1,6),args.slice(6))));
}else if(args[0]==='--verify-source-revision-replay'){
  require(args.length>=9&&args.length%2===1,'Usage: --verify-source-revision-replay OLD_DIR OLD_SHA NEW_DIR NEW_SHA ADMISSION ADMISSION_SHA SOURCE REPORT [SOURCE REPORT ...]');
  const [oldDir,oldSHA,newDir,newSHA,admission,admissionSHA]=args.slice(1,7);
  await verifyRevision(oldDir,oldSHA,newDir,newSHA);
  const previousMap=await fs.readFile(path.join(oldDir,'source-map.json'),'utf8');
  require(await sha256(previousMap)===oldSHA,'Replay previous source map changed');
  console.log(JSON.stringify(await verifySourceReplay(newDir,newSHA,path.join(oldDir,'model.json'),admission,admissionSHA,args.slice(7),previousMap)));
}else if(args[0]==='--verify'){
  require(args.length===3,'Usage: node reviewed-floor-delivery.mjs --verify OUT SOURCE_MAP_SHA');
  console.log(JSON.stringify(await verifyReceipt(args[1],args[2])));
}else{
  const revise=args[0]==='--revise';
  const previousDir=revise?args[1]:null,previousSHA=revise?args[2]:null;
  if(revise)await verifyReceipt(previousDir,previousSHA);
  const [project,admission,expected,out,...pairs]=revise?[path.join(previousDir,'model.json'),...args.slice(3)]:args;
  if(!out||!expected||!pairs.length||pairs.length%2)throw new Error('Usage: node reviewed-floor-delivery.mjs PROJECT ADMISSION ADMISSION_SHA NEW_OUT SOURCE REPORT [SOURCE REPORT ...]');
  const inputs=[];
  for(let i=0;i<pairs.length;i+=2)inputs.push({sourceBytes:await fs.readFile(pairs[i]),reportText:await fs.readFile(pairs[i+1],'utf8')});
  const previousMap=revise?await fs.readFile(path.join(previousDir,'source-map.json'),'utf8'):null;
  if(revise)require(await sha256(previousMap)===previousSHA,'Previous source map changed');
  const result=await deliverReviewedFloors(await fs.readFile(project,'utf8'),await fs.readFile(admission,'utf8'),expected,inputs,previousMap);
  const sourceMapSHA256=await sha256(result.files.find(f=>f.name==='source-map.json').content);
  await fs.mkdir(out);
  try{
    for(const f of result.files){require(flat(f.name),'Unexpected output path');await fs.writeFile(path.join(out,f.name),f.content,{flag:'wx'});}
    console.log(JSON.stringify(revise?await verifyRevision(previousDir,previousSHA,out,sourceMapSHA256):await verifyReceipt(out,sourceMapSHA256)));
  }catch(error){
    await fs.rm(out,{recursive:true,force:true});
    throw error;
  }
}
