/** Read-only candidate: selected authored rectangular rooms, native mechanical box
 * terminals, and explicit ceiling exclusions. Local measurement view is not a BIM model.
 * Reuses the existing opening, finish and finite-prism kernels. */
import {checkJSON,plain,rows,unique,id,text,finite,hashJSON,sha256,json,csv} from '../production-data.js';
import {measureAuthoredIndependentRoomPairs} from '../interiors/authored-multilevel-finish.js';
import {coordinateAuthoredFinishDucts} from './authored-finish-duct-coordination.js';
import {checkCeilingOpeningEquipment} from './ceiling-opening-equipment.js';
import {rectangularZoneRelation,checkRectangularZoneClearances} from './rectangular-zone-clearance.js';
import {horizontalCylinderZoneRelation} from './horizontal-pipe-zone.js';
import {segmentBoxDistance} from './pipe-clearance.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {buildCeilingMaintenanceViews} from './ceiling-maintenance-views.js';
const EPS=1e-8,need=(ok,m)=>{if(!ok)throw new RangeError(m);},key=(s,o)=>JSON.stringify([s,o]);
function buildCeilingReviewLocator(manifest){
 const levels=manifest.levels.map(level=>{
  const plan=manifest.plans.find(p=>p.levelId===level.levelId);
  if(!plan)throw new RangeError('review drawing missing for '+level.levelId);
  const rooms=level.rooms.filter(room=>!room.scopeClear).map(room=>{
   const groups=plan.groups.filter(g=>g.spaceId===room.spaceId),boundary=groups.find(g=>g.kind==='room');
   if(!boundary)throw new RangeError('review room drawing missing for '+room.spaceId);
   return {spaceId:room.spaceId,levelId:level.levelId,issues:[...room.issues],reviewState:'requires-review',scopeClear:false,
    drawing:{name:plan.name,sha256:plan.sha256,roomBoundary:boundary,groups},
    serviceChecks:room.serviceChecks.filter(c=>c.status!=='clear-for-declared-envelope'),
    heightReview:room.heightReview,terminal:room.terminal};
  });
  return {levelId:level.levelId,rooms,unboundEquipmentIds:level.unboundEquipmentIds,uncoveredNonterminalServiceIds:level.uncoveredNonterminalServiceIds};
 });
 return {projectId:manifest.projectId,projectRevision:manifest.projectRevision,projectSHA256:manifest.projectSHA256,inputsSHA256:manifest.inputsSHA256,units:'m',drawingUnits:'mm',levels,engineeringApproved:false,readyForConstruction:false,scope:'Review-only localization from computed room and drawing receipts. Unbound equipment and uncovered services are level-only candidates, not inferred room assignments.'};
}
export async function coordinateAuthoredCeilingTerminals(raw){
 checkJSON(raw);const input=structuredClone(raw);plain(input,['project','finishOptions','routes','terminals'],'authored ceiling terminals');
 const {project,finishOptions,routes}=input,finish=await measureAuthoredIndependentRoomPairs(project,finishOptions),duct=await coordinateAuthoredFinishDucts({project,finishOptions,routes});
 const specs=rows(input.terminals,'terminal bindings',100);unique(specs.map(s=>id(s.equipmentId,'equipment')),'equipment binding');unique(specs.map(s=>key(id(s.spaceId,'space'),id(s.openingId,'opening'))),'opening binding');unique(specs.map(s=>s.spaceId),'one terminal per selected room');
 const elements=project.bim.elements,live=e=>['new','existing'].includes(e.phase),equipment=elements.filter(e=>live(e)&&e.category==='equipment'),byId=new Map(elements.map(e=>[e.id,e])),systems=new Map(project.bim.systems.map(s=>[s.id,s]));
 const options=new Map(finishOptions.pairs.flatMap(p=>p.rooms.map(o=>[o.spaceId,o]))),roomResults=new Map(finish.results.flatMap(f=>f.measurements.map(m=>[m.rooms[0].horizontal.spaceId,m]))),bindings=new Map();
 for(const s of specs){plain(s,['spaceId','openingId','equipmentId','geometrySource','requiredEdgeGapM','gapSource'],'terminal binding');const m=roomResults.get(s.spaceId),h=m?.rooms[0].horizontal,e=byId.get(s.equipmentId);need(h?.ceiling.exclusions.some(x=>x.id===s.openingId)&&e&&live(e)&&e.category==='equipment'&&e.geometry?.kind==='box'&&e.levelId===h.levelId&&systems.get(e.systemId)?.discipline==='mechanical','selected opening and live same-level mechanical box required');text(s.geometrySource,'geometry source');text(s.gapSource,'gap source');finite(s.requiredEdgeGapM,'edge gap',0,10);bindings.set(s.spaceId,s);}
 const levels=[],files=[],plans=[];
 for(const level of duct.levels){const l=project.levels.find(q=>q.id===level.levelId),b=project.buildings.find(q=>q.id===l.buildingId),levelEquipment=equipment.filter(e=>e.levelId===l.id),unbound=levelEquipment.filter(e=>!specs.some(s=>s.equipmentId===e.id)).map(e=>e.id),rooms=[],groups=[],primitives=[];
  const outline=(verts,layer,refs)=>{const first=primitives.length+1;verts.forEach((p,i)=>primitives.push({type:'line',a:p.slice(0,2).map(x=>x*1000),b:verts[(i+1)%verts.length].slice(0,2).map(x=>x*1000),layer}));groups.push({...refs,layer:'TA_'+layer,firstEntityOrdinal:first,verticesM:verts});};
  for(const dr of level.rooms){const m=roomResults.get(dr.spaceId),h=m.rooms[0].horizontal,o=options.get(dr.spaceId),{u,v}=m.measurementReceipt.frame,origin=m.measurementReceipt.roomLocalOriginWorldM,local=q=>{const dx=q[0]-origin[0],dy=q[1]-origin[1];return [dx*u[0]+dy*u[1],dx*v[0]+dy*v[1],q[2]-origin[2]];},world=q=>[origin[0]+q[0]*u[0]+q[1]*v[0],origin[1]+q[0]*u[1]+q[1]*v[1],origin[2]+q[2]];
   const ext=h.ceiling.outerVertices.map(local),w=Math.max(...ext.map(p=>p[0])),d=Math.max(...ext.map(p=>p[1]));
   const s=bindings.get(dr.spaceId),issues=dr.issues.filter(x=>x!=='openings-require-coordination'&&x!=='uncovered-services');
   // Keep review identity stable across severity changes. Exact status and world location
   // remain in serviceChecks; a boundary review is not a confirmed collision.
   for(const check of dr.checks)if(check.status!=='clear-for-declared-envelope')issues.push('service-zone-review:'+check.kind+':'+check.segmentId);
   const heightReview={clearHeightM:h.clearHeightM,requiredClearHeightM:h.requiredClearHeightM,marginM:h.marginM,status:h.heightStatus,source:h.clearHeightSource};
   if(heightReview.status!=='above-target')issues.push('finished-clear-height-review');
   if(h.floor.exclusions.length)issues.push('floor-openings-not-covered');
   if(level.uncoveredServiceIds.some(x=>!levelEquipment.some(e=>e.id===x)))issues.push('uncovered-nonterminal-services');
   if(unbound.length)issues.push('unbound-level-equipment');
   if(h.ceiling.exclusions.some(x=>x.id!==s?.openingId))issues.push('unbound-ceiling-opening');
   outline(h.ceiling.outerVertices,'GEOMETRY',{kind:'room',spaceId:dr.spaceId});
   for(const hole of h.ceiling.exclusions)outline(hole.vertices,'TABLE',{kind:'opening',spaceId:dr.spaceId,openingId:hole.id});
   // Net ceiling patches use the actual measured exclusion, not an independent area formula.
   for(const [i,p] of h.ceiling.patches.entries())outline(p.vertices,'FRAME',{kind:'finish-patch',spaceId:dr.spaceId,patchIndex:i});
   let terminal=null;
   if(s){const e=byId.get(s.equipmentId),g=e.geometry,a=local([b.x+g.x,b.y+g.y,l.elevation+g.z]),theta=g.rotation*Math.PI/180,angle=Math.atan2(Math.sin(theta)*u[0]-Math.cos(theta)*u[1],Math.cos(theta)*u[0]+Math.sin(theta)*u[1])*180/Math.PI;
    // One-room axis-aligned projected view for existing kernel; no persistence or replacement of source model.
    const projection={format:project.format,schemaVersion:2,units:'m',id:project.id,revision:project.revision,buildings:[{id:b.id,x:0,y:0,width:w,depth:d}],levels:[{...l,elevation:0}],spaces:[{id:dr.spaceId,levelId:l.id,x:0,y:0,width:w,depth:d}],bim:{assignments:[],systems:[systems.get(e.systemId)],elements:[{...e,geometry:{...g,x:a[0],y:a[1],z:a[2],rotation:angle}}]}};
    const projectionSHA256=await hashJSON(projection),report=await checkCeilingOpeningEquipment({project:projection,finishOptions:{expectedProjectSHA256:projectionSHA256,expectedRevision:project.revision,currency:o.currency,selections:[{spaceId:o.spaceId,floor:o.floor,ceiling:o.ceiling,requiredClearHeightM:o.requiredClearHeightM,clearHeightSource:o.clearHeightSource}]},pairs:[s]}),c=report.checks[0];
    const xy=c.equipmentWorldFootprint,lo=[Math.min(...xy.map(p=>p[0])),Math.min(...xy.map(p=>p[1])),a[2]],hi=[Math.max(...xy.map(p=>p[0])),Math.max(...xy.map(p=>p[1])),a[2]+g.height];
    if(lo[0]<=EPS||lo[1]<=EPS||hi[0]>=w-EPS||hi[1]>=d-EPS||lo[2]<=h.floor.offsetM+h.requiredClearHeightM+EPS||hi[2]>=l.height-EPS)issues.push('terminal-room-level-or-target-review');
    if(c.status!=='fits-declared-opening')issues.push(c.status);
    const obstacles=[];for(const dc of dr.checks.filter(c=>c.kind==='finished')){
     const obstacle=byId.get(dc.segmentId),dg=obstacle.geometry,margin=dc.requiredClearanceM,w=dc.wrappingM;
     if(obstacle.category==='pipe'){
      // The terminal's room-local AABB is conservative for a rotated equipment box.
      // Exact finite pipe envelope against that box; conservative capsule for clearance.
      const bare=horizontalCylinderZoneRelation(dc.localStartM,dc.localEndM,dg.diameter,lo,hi),wrapped=horizontalCylinderZoneRelation(dc.localStartM,dc.localEndM,dg.diameter+2*w,lo,hi);
      const witness=segmentBoxDistance(dc.localStartM,dc.localEndM,lo,hi),marginM=witness.distanceM-dg.diameter/2-w-margin;
      const relation={...witness,marginM,method:'conservative-capsule',relation:marginM>EPS?'separated':marginM< -EPS?'overlap':'boundary-review'};
      const status=bare.relation!=='separated'?'bare-envelope-review':wrapped.relation!=='separated'?'wrapping-envelope-review':relation.relation!=='separated'?'clearance-review':'clear-for-declared-envelope';
      obstacles.push({segmentId:dc.segmentId,category:obstacle.category,bare,wrapped,relation,status});
      if(status!=='clear-for-declared-envelope')issues.push('terminal-pipe-envelope-review:'+dc.segmentId);
     }else{
      const relation=rectangularZoneRelation(dc.localStartM,dc.localEndM,dg.width+2*w,dg.height+2*w,lo.map(x=>x-margin),hi.map(x=>x+margin));
      obstacles.push({segmentId:dc.segmentId,relation});if(relation.relation!=='separated')issues.push('terminal-duct-envelope-review:'+dc.segmentId);
     }
    }
    const footprint=xy.map(world);outline(footprint,'SYSTEM',{kind:'equipment',spaceId:dr.spaceId,openingId:s.openingId,equipmentId:e.id});terminal={...s,projectionSHA256,projectionReportSHA256:await hashJSON(report),status:c.status,minimumEdgeGapM:c.minimumEdgeGapM,belowPlaneM:c.belowPlaneM,abovePlaneM:c.abovePlaneM,geometryLocalMinM:lo,geometryLocalMaxM:hi,equipmentWorldFootprint:footprint,obstacles};
   }
   const wallFaces=m.rooms[0].wall.details.map(({wallId,side,worldEndpoints,openings,openingDeductionM2,netFaceM2,patches})=>({wallId,side,worldEndpoints,openings,openingDeductionM2,netFaceM2,patches}));
   const finishMeasurement={lines:m.lines,knownSubtotal:m.knownSubtotal,selectedScopeTotal:m.selectedScopeTotal,wallFaces:wallFaces.map(({patches,...face})=>face),geometrySHA256:await hashJSON({floor:h.floor,ceiling:h.ceiling,wallFaces})};
   const scopeClear=issues.length===0&&dr.checks.length>0&&dr.checks.every(x=>x.status==='clear-for-declared-envelope')&&h.heightStatus==='above-target';rooms.push({finishMeasurement,spaceId:dr.spaceId,levelId:l.id,ceilingGrossM2:h.ceiling.grossAreaM2,ceilingDeductionM2:h.ceiling.deductionM2,ceilingNetM2:h.ceiling.netAreaM2,ceilingAmount:h.ceiling.amount,serviceChecks:dr.checks,heightReview,terminal,issues,scopeClear});
  }
  // Duct receiver already aggregates every independently measured pair once per level.
  // Reuse its finish-only totals, not its coordinated total (ceiling openings are reviewed here).
  const scopeClear=rooms.every(r=>r.scopeClear);levels.push({levelId:l.id,rooms,unboundEquipmentIds:unbound,uncoveredNonterminalServiceIds:level.uncoveredServiceIds.filter(x=>!levelEquipment.some(e=>e.id===x)),knownSubtotal:level.knownFinishSubtotal,coordinatedSelectedFinishTotal:scopeClear?level.finishOnlyTotal:null,scopeClear});
  const xmax=Math.max(...groups.flatMap(g=>g.verticesM.map(p=>p[0]))),ymax=Math.max(...groups.flatMap(g=>g.verticesM.map(p=>p[1])));const notes=['CEILING TERMINAL - REVIEW ONLY','LEVEL '+l.id+' REV '+project.revision,'WORLD XY 1:1 mm; plane elevations in receipt','GEOMETRY room / TABLE void / FRAME net patches / SYSTEM terminal',...rooms.map(r=>r.spaceId+' NET '+r.ceilingNetM2.toFixed(3)+' m2 '+(r.terminal?r.terminal.equipmentId+' '+r.terminal.status:'NO MATCHED TERMINAL'))];notes.forEach((value,i)=>primitives.push({type:'text',value,at:[(xmax+.5)*1000,(ymax-i*.2)*1000],size:80,layer:'NOTE'}));
  const name='ceiling-terminal-'+String(plans.length+1).padStart(3,'0')+'.dxf',content=exportProductionSheetDXF({primitives});files.push({name,mime:'application/dxf',content,sha256:await sha256(content)});plans.push({name,sha256:files.at(-1).sha256,levelId:l.id,groups,entityCount:primitives.length});
 }
 const manifest={projectId:finish.projectId,projectRevision:finish.projectRevision,projectSHA256:finish.projectSHA256,inputsSHA256:await hashJSON(input),finishOptionsSHA256:finish.optionsSHA256,levels,plans,knownSubtotal:finish.knownSubtotal,coordinatedSelectedFinishTotal:levels.every(l=>l.coordinatedSelectedFinishTotal!==null)?finish.knownSubtotal:null,coverageDenominator:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Explicit independently measured room pairs, one selected mechanical box per authored rectangular room, explicit ceiling exclusion, selected same-level horizontal rectangular ducts/trays and circular pipes. Terminal bounding-box and clearance checks are conservative; pipe finite-envelope contact/overlap is separate from capsule clearance review. No ceiling thickness, terminal connection, access route, maintenance, other systems, complete coverage or approval.'};
 const table=csv([['modelSHA256','level','space','equipment','opening','gross_m2','deduction_m2','net_m2','known_ceiling_amount','scope_clear'],...levels.flatMap(l=>l.rooms.map(r=>[manifest.projectSHA256,l.levelId,r.spaceId,r.terminal?.equipmentId,r.terminal?.openingId,r.ceilingGrossM2,r.ceilingDeductionM2,r.ceilingNetM2,r.ceilingAmount,r.scopeClear]))]);
 files.push({name:'ceiling-quantities.csv',mime:'text/csv',content:table,sha256:await sha256(table)});
 const reviewContent=json(buildCeilingReviewLocator(manifest)),reviewFile={name:'ceiling-review-locator.json',mime:'application/json',content:reviewContent,sha256:await sha256(reviewContent)};files.push(reviewFile);manifest.reviewLocator={name:reviewFile.name,sha256:reviewFile.sha256};return {manifest,files};
}

/** Re-execute two native model revisions for the same explicit ceiling/terminal scope.
 * Candidate quantities remain separate from coordinated totals; a failed clearance
 * cannot turn an unknown coordinated price into zero. Returns the new editable drawings. */
export async function recalculateAuthoredCeilingTerminalRevision(raw){
 checkJSON(raw);const input=structuredClone(raw);plain(input,['previous','current','expectedPreviousInputsSHA256'],'ceiling terminal revision');
 const {previous,current}=input;need(previous&&current,'two explicit coordination inputs required');
 need(await hashJSON(previous)===input.expectedPreviousInputsSHA256,'previous input digest mismatch');
 need(previous.project.id===current.project.id&&current.project.revision===previous.project.revision+1,'same project and next revision required');
 // Restrict comparison to an identical scope, prices and clearance conditions. Only
 // model geometry may change; option digests/revisions must be independently rebound.
 const scope=x=>{const o=structuredClone(x.finishOptions);delete o.expectedProjectSHA256;delete o.expectedRevision;for(const p of o.pairs)for(const r of p.rooms){delete r.expectedProjectSHA256;delete r.expectedRevision;}return {finishOptions:o,routes:x.routes,terminals:x.terminals};};
 need(await hashJSON(scope(previous))===await hashJSON(scope(current)),'fixed selection and measurement conditions required');
 const before=await coordinateAuthoredCeilingTerminals(previous),after=await coordinateAuthoredCeilingTerminals(current),a=before.manifest,b=after.manifest;
 // Compare the actual generated world-coordinate primitives per room, not just local
 // clearances and scalar quantities. Ignore drawing entity order and revision notes.
 const worldGeometryByRoom=async m=>{const groups=new Map();for(const plan of m.plans)for(const g of plan.groups){const k=key(plan.levelId,g.spaceId),{firstEntityOrdinal,...geometry}=g;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(geometry);}return new Map(await Promise.all([...groups].map(async ([k,v])=>[k,await hashJSON(v)])));};
 const oldWorld=await worldGeometryByRoom(a),newWorld=await worldGeometryByRoom(b);
 const snapshot=(r,worldGeometrySHA256)=>({worldGeometrySHA256,finishMeasurement:r.finishMeasurement,scopeClear:r.scopeClear,issues:r.issues,heightReview:r.heightReview,ceilingGrossM2:r.ceilingGrossM2,ceilingDeductionM2:r.ceilingDeductionM2,ceilingNetM2:r.ceilingNetM2,ceilingAmount:r.ceilingAmount,terminalId:r.terminal?.equipmentId??null,terminalStatus:r.terminal?.status??null,minimumEdgeGapM:r.terminal?.minimumEdgeGapM??null,terminalLocalMinM:r.terminal?.geometryLocalMinM??null,terminalLocalMaxM:r.terminal?.geometryLocalMaxM??null,obstacles:r.terminal?.obstacles??[],serviceChecks:r.serviceChecks});
 const byRoom=m=>new Map(m.levels.flatMap(l=>l.rooms.map(r=>[key(l.levelId,r.spaceId),r]))),old=byRoom(a),next=byRoom(b);need(old.size===next.size&&[...old.keys()].every(k=>next.has(k)),'selected room/level identity changed');
 const delta=(x,y)=>Number.isFinite(x)&&Number.isFinite(y)?y-x:null,rooms=[];
 for(const [k,r] of old){const s=next.get(k);need(oldWorld.has(k)&&newWorld.has(k),'selected room drawing geometry missing');const x=snapshot(r,oldWorld.get(k)),y=snapshot(s,newWorld.get(k));const coordinationTransition=x.scopeClear?(y.scopeClear?'clear-unchanged':'introduced-review'):(y.scopeClear?'resolved-review':'persisting-review');const oldIssues=new Set(x.issues),newIssues=new Set(y.issues),issueChanges={added:[...newIssues].filter(i=>!oldIssues.has(i)).sort(),removed:[...oldIssues].filter(i=>!newIssues.has(i)).sort(),retained:[...newIssues].filter(i=>oldIssues.has(i)).sort()};rooms.push({levelId:r.levelId,spaceId:r.spaceId,before:x,after:y,coordinationTransition,issueChanges,worldGeometryChanged:x.worldGeometrySHA256!==y.worldGeometrySHA256,finishChanged:await hashJSON(x.finishMeasurement)!==await hashJSON(y.finishMeasurement),finishKnownSubtotalDelta:delta(x.finishMeasurement.knownSubtotal,y.finishMeasurement.knownSubtotal),changed:await hashJSON(x)!==await hashJSON(y),ceilingNetDeltaM2:delta(x.ceilingNetM2,y.ceilingNetM2),ceilingAmountDelta:delta(x.ceilingAmount,y.ceilingAmount)});}
 const revision={projectId:b.projectId,previousRevision:a.projectRevision,currentRevision:b.projectRevision,previousProjectSHA256:a.projectSHA256,currentProjectSHA256:b.projectSHA256,previousInputsSHA256:a.inputsSHA256,currentInputsSHA256:b.inputsSHA256,previousCoordinatedSelectedFinishTotal:a.coordinatedSelectedFinishTotal,currentCoordinatedSelectedFinishTotal:b.coordinatedSelectedFinishTotal,coordinatedSelectedFinishDelta:delta(a.coordinatedSelectedFinishTotal,b.coordinatedSelectedFinishTotal),knownSubtotalDelta:delta(a.knownSubtotal,b.knownSubtotal),rooms,previousFiles:before.files.map(({name,sha256})=>({name,sha256})),currentFiles:after.files.map(({name,sha256})=>({name,sha256})),wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Fixed selected rooms, rates, clearances and terminal bindings; reported changes cover selected finish measurement rows, measured surface geometry, compared coordination fields, emitted ceiling room world geometry and declared room service checks, not all model or discipline dependencies.'};
 const content=json(revision);return {revision,manifest:b,files:[...after.files,{name:'ceiling-terminal-revision.json',mime:'application/json',content,sha256:await sha256(content)}]};
}

/** Resolve a room-level issue from trusted current task pins and actual persisted files. */
export async function resolveAuthoredCeilingReviewLocation(raw){
 checkJSON(raw);const {expected,locator,drawing,selection}=structuredClone(raw);
 plain(raw,['expected','locator','drawing','selection'],'ceiling review receiver');
 plain(expected,['projectId','projectRevision','projectSHA256','inputsSHA256','locatorSHA256'],'current receipt pins');
 plain(selection,['levelId','spaceId','issueId'],'review selection');
 id(expected.projectId,'project');id(selection.levelId,'level');id(selection.spaceId,'space');text(selection.issueId,'issue',500);
 need(Number.isSafeInteger(expected.projectRevision)&&expected.projectRevision>=0,'invalid current revision');
 const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 for(const k of ['projectSHA256','inputsSHA256','locatorSHA256'])need(digest(expected[k]),'invalid receipt digest '+k);
 const verify=async(f,name,mime,sha)=>{
  plain(f,['name','mime','content','sha256'],'review file');
  need(f.name===name&&f.mime===mime&&typeof f.content==='string','review file identity mismatch');
  need(digest(sha)&&f.sha256===sha&&await sha256(f.content)===sha,'review file digest mismatch');
 };
 await verify(locator,'ceiling-review-locator.json','application/json',expected.locatorSHA256);
 const q=JSON.parse(locator.content);checkJSON(q);
 for(const k of ['projectId','projectRevision','projectSHA256','inputsSHA256'])need(q[k]===expected[k],'stale or foreign review '+k);
 need(q.units==='m'&&q.drawingUnits==='mm'&&q.engineeringApproved===false&&q.readyForConstruction===false,'invalid review scope');
 const levels=q.levels.filter(l=>l.levelId===selection.levelId);need(levels.length===1,'review level missing or ambiguous');
 const rooms=levels[0].rooms.filter(r=>r.spaceId===selection.spaceId);need(rooms.length===1,'review room missing or ambiguous');
 const room=rooms[0];need(room.levelId===selection.levelId&&room.reviewState==='requires-review'&&room.scopeClear===false,'invalid room review');
 need(room.issues.filter(i=>i===selection.issueId).length===1,'review issue missing or ambiguous');
 need(!['unbound-level-equipment','uncovered-nonterminal-services'].includes(selection.issueId),'level-only evidence cannot be assigned to a room');
 const d=room.drawing;
 need(d.roomBoundary.kind==='room'&&d.roomBoundary.spaceId===selection.spaceId&&d.groups.some(g=>g.kind==='room'&&g.spaceId===selection.spaceId),'review room drawing missing');
 await verify(drawing,d.name,'application/dxf',d.sha256);
 return {projectId:q.projectId,projectRevision:q.projectRevision,projectSHA256:q.projectSHA256,inputsSHA256:q.inputsSHA256,locatorSHA256:expected.locatorSHA256,levelId:selection.levelId,spaceId:selection.spaceId,issueId:selection.issueId,units:q.units,drawingUnits:q.drawingUnits,room,locationScope:'room-review-context',engineeringApproved:false,readyForConstruction:false};
}

async function readCeilingReviewLocator(expected,locator){
 plain(expected,['projectId','projectRevision','projectSHA256','inputsSHA256','locatorSHA256'],'current receipt pins');
 id(expected.projectId,'project');need(Number.isSafeInteger(expected.projectRevision)&&expected.projectRevision>=0,'invalid current revision');
 const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 for(const k of ['projectSHA256','inputsSHA256','locatorSHA256'])need(digest(expected[k]),'invalid receipt digest '+k);
 plain(locator,['name','mime','content','sha256'],'review file');
 need(locator.name==='ceiling-review-locator.json'&&locator.mime==='application/json'&&typeof locator.content==='string','review file identity mismatch');
 need(locator.sha256===expected.locatorSHA256&&await sha256(locator.content)===expected.locatorSHA256,'review file digest mismatch');
 const q=JSON.parse(locator.content);checkJSON(q);
 for(const k of ['projectId','projectRevision','projectSHA256','inputsSHA256'])need(q[k]===expected[k],'stale or foreign review '+k);
 need(q.units==='m'&&q.drawingUnits==='mm'&&q.engineeringApproved===false&&q.readyForConstruction===false,'invalid review scope');
 return q;
}

/** Resolve a level-only review object against the actual pinned native model.
 * No room membership, collision witness, drawing entity or access clearance is inferred. */
export async function resolveAuthoredCeilingLevelReview(raw){
 checkJSON(raw);const {expected,locator,project,selection}=structuredClone(raw);
 plain(raw,['expected','locator','project','selection'],'ceiling level review receiver');
 plain(selection,['levelId','issueId','objectId'],'level review selection');
 id(selection.levelId,'level');id(selection.objectId,'object');
 const q=await readCeilingReviewLocator(expected,locator);
 const fields={'unbound-level-equipment':'unboundEquipmentIds','uncovered-nonterminal-services':'uncoveredNonterminalServiceIds'};
 need(Object.hasOwn(fields,selection.issueId),'unsupported level review issue');
 const ls=q.levels.filter(l=>l.levelId===selection.levelId);need(ls.length===1,'review level missing or ambiguous');
 need(ls[0][fields[selection.issueId]].filter(x=>x===selection.objectId).length===1,'review object missing or ambiguous');
 need(project.id===expected.projectId&&project.revision===expected.projectRevision&&project.units==='m'&&await hashJSON(project)===expected.projectSHA256,'stale or foreign native model');
 const levels=project.levels.filter(l=>l.id===selection.levelId),objects=project.bim.elements.filter(e=>e.id===selection.objectId);
 need(levels.length===1&&objects.length===1,'native level or object missing or ambiguous');
 const l=levels[0],e=objects[0],buildings=project.buildings.filter(b=>b.id===l.buildingId);
 need(e.levelId===l.id&&['new','existing'].includes(e.phase)&&buildings.length===1,'native object level or phase mismatch');
 need((e.category==='equipment')===(selection.issueId==='unbound-level-equipment'),'native object category mismatch');
 const b=buildings[0];for(const v of [b.x,b.y,l.elevation])finite(v,'native coordinate origin');
 return {projectId:q.projectId,projectRevision:q.projectRevision,projectSHA256:q.projectSHA256,inputsSHA256:q.inputsSHA256,locatorSHA256:expected.locatorSHA256,levelId:l.id,buildingId:b.id,issueId:selection.issueId,objectId:e.id,category:e.category,systemId:e.systemId??null,units:'m',sourceGeometry:e.geometry??null,buildingLevelOriginM:[b.x,b.y,l.elevation],spaceId:null,locationScope:'level-object-review-context',engineeringApproved:false,readyForConstruction:false};
}

/** Review an explicitly reserved maintenance box for a currently selected unbound
 * equipment object. Reuses finite rectangular service/zone checks; never certifies
 * access, a complete obstacle inventory, or equipment/room membership. */
export async function reviewAuthoredCeilingMaintenance(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['expected','locator','project','selection','zone','segments'],'ceiling maintenance review');
 const {expected,locator,project,selection,zone,segments}=input;
 const location=await resolveAuthoredCeilingLevelReview({expected,locator,project,selection});
 need(location.issueId==='unbound-level-equipment','explicit unbound equipment selection required');
 plain(zone,['id','minLocalM','maxLocalM','requiredClearanceM','source'],'maintenance zone');
 const selected=rows(segments,'selected rectangular obstacles',200);
 need(selected.length>0,'explicit obstacle selection required');
 const checks=selected.map(s=>{
  plain(s,['segmentId','geometrySource','wrappingM','wrappingSource','crossLevel'],'maintenance obstacle');
  const {crossLevel,...spec}=s;
  const es=project.bim.elements.filter(e=>e.id===s.segmentId);
  need(es.length===1,'unique obstacle required');
  const level=project.levels.find(l=>l.id===es[0].levelId);
  need(level?.buildingId===location.buildingId&&((es[0].levelId===location.levelId&&crossLevel===undefined)||(es[0].levelId!==location.levelId&&crossLevel===true)),'same-level obstacle or explicit same-building cross-level selection required');
  return {...spec,zone:{...zone,kind:'maintenance',hostId:location.objectId,levelId:location.levelId}};
 });
 const result=await checkRectangularZoneClearances({project,expectedProjectSHA256:expected.projectSHA256,checks});
 const report={projectId:location.projectId,projectRevision:location.projectRevision,projectSHA256:location.projectSHA256,ceilingInputsSHA256:location.inputsSHA256,locatorSHA256:location.locatorSHA256,maintenanceInputsSHA256:await hashJSON(input),units:'m',location,checks:result.checks,selectedRectangularChecksClear:result.scopeClear,completeAccessVerified:false,coverageDenominator:null,engineeringApproved:false,readyForConstruction:false,scope:(selected.some(s=>s.crossLevel===true)?'Selected same-building rectangular duct/tray including explicit cross-level objects':'Selected same-level rectangular duct/tray')+' versus explicitly reserved maintenance box. Bare contact, wrapping and conservative clearance are separate; no room assignment, actual access path, equipment attachment, other obstacles or whole-model approval.'};
 const content=json(report);
 return {report,files:[{name:'ceiling-maintenance-review.json',mime:'application/json',content,sha256:await sha256(content)}]};
}

/** Opt-in drawing handoff; original maintenance receipt stays byte-compatible. */
export async function deliverAuthoredCeilingMaintenanceViews(raw){
 const reviewed=await reviewAuthoredCeilingMaintenance(raw);
 const views=buildCeilingMaintenanceViews(reviewed.report);
 const files=await Promise.all(views.files.map(async f=>({...f,sha256:await sha256(f.content)})));
 const index={...views.index,reviewReportSHA256:reviewed.files[0].sha256,files:files.map(({name,sha256})=>({name,sha256}))};
 const content=json(index);
 return {...reviewed,viewIndex:index,files:[...reviewed.files,...files,{name:'ceiling-maintenance-views.json',mime:'application/json',content,sha256:await sha256(content)}]};
}
