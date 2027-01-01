/** WP-012. Current authored BIM to one steady, sourced design point.
 * The selected external walls must be whole room faces. A detached profile
 * requires explicit wall bindings. No spatial guessing or inferred U-values. */
import {normalizeBuildingProject} from '../building-project.js';
import {authoringClearHeight,authoringOpeningDimensions,authoringWallDimensions,authoringWallFrame} from '../bim-authoring.js';
import {pointInWalkableSpace,segmentInWalkableSpace} from '../bim-rules-spatial.js';
import {elementGeometry} from '../bim-geometry.js';
import {polygonArea} from '../geometry.js';
import {checkJSON,plain,id,text,rows,unique,hashJSON,csv,escapeHTML} from '../production-data.js';
import {buildRoomConditionBatch} from './room-condition-batch.js';
import {assessNaturalOpeningService} from './room-natural-opening-service.js';
import {assessThermalTerminal} from './room-thermal-terminal-service.js';

const present=x=>x!=null;
const sum=(list,key)=>list.reduce((n,o)=>n+o[key],0);
const label=x=>typeof x==='string' && !!x.trim() && x.length<=500 && !/[\x00-\x1f\x7f]/.test(x);
const number=(max,min=0)=>x=>Number.isFinite(x)&&x>=min&&x<=max;
const owners={geometry:'architecture',use:'operator',envelope:'envelope designer',condition:'HVAC',design:'HVAC',terminal:'HVAC'};

// Missing values stay null. Missing provenance disables only that group.
function group(row,name,record,checks){
 const g=record??{};
 plain(g,['confirmed','source',...Object.keys(checks)],name);
 const report=(field,code)=>row.issues.push({owner:owners[name],objectId:row.spaceId,field:name+'.'+field,code});
 if(!label(g.source))report('source','missing-or-invalid');
 if(g.confirmed!==true)report('confirmed','unconfirmed');
 const source=label(g.source)&&g.confirmed===true?g.source:null,out={source};
 for(const [key,test] of Object.entries(checks)){
  const ok=test(g[key]);
  if(!ok)report(key,g[key]==null?'missing':'invalid');
  out[key]=ok&&source?g[key]:null;
 }
 return out;
}

// A normalized editor opening can contain default dimensions absent from its source.
function hasSourcedOpeningDimensions(ctx,o){
 const p=ctx.p,raw=ctx.asserted.get(o.id);
 const typeId=p.bim.assignments.find(v=>v.objectId===o.id)?.typeId??o.typeId;
 const typed=p.bim.types.find(v=>v.id===typeId)?.parameters;
 return !!typed||(raw?.width!=null&&raw?.height!=null);
}

// The normalized editor may fill missing location coordinates with zero.
// Area is independent of placement: preserve known thermal dimensions while
// withholding spatial drawing/coordination evidence that has no source.
function sourcedOpeningPlacement(ctx,o,d,point){
 const raw=ctx.asserted.get(o.id);
 const offsetM=Number.isFinite(raw?.offset)?d.offset:null;
 const sillM=o.kind==='door'||Number.isFinite(raw?.sill)?d.sill:null;
 const located=offsetM!==null&&sillM!==null;
 return {offsetM,sillM,segmentM:located?[point(offsetM),point(offsetM+d.width)]:null,
  ...(located?{}:{placementStatus:'unresolved-source-placement'})};
}

function exterior(ctx,r,record,row,geometry,condition,design){
 const {p,a,active}=ctx;
 const edges=[...r.boundary,...r.holeBoundaries.flat()];
 const linked=edges.filter(e=>a.walls.find(w=>w.id===e.wallId).kind==='external');
 const external=linked.map(e=>e.wallId);
 const ids=record.exteriorWallIds==null?external:rows(record.exteriorWallIds,'exterior walls',300).map(x=>id(x));
 unique(ids,'exterior wall IDs');
 if(r.boundary.length&&(external.length!==ids.length||external.some(k=>!ids.includes(k))))throw new RangeError('exterior wall list differs from room boundary');
 const envelope=group(row,'envelope',record.envelope,{components:Array.isArray});
 const specs=new Map();
 for(const item of rows(record.envelope?.components??[],'components',300)){
  plain(item,['objectId','uWM2K','azimuthDeg','shgc','irradianceWM2','reverse'],'component');
  const key=id(item.objectId);
  if(specs.has(key))throw new RangeError('duplicate thermal component '+key);
  specs.set(key,item);
 }
 const report=(objectId,field,code,owner='envelope designer')=>row.issues.push({owner,objectId,field,code});
 const read=(objectId,key,test)=>{
  const v=specs.get(objectId)?.[key];
  if(!test(v)){report(objectId,key,v==null?'missing':'invalid');return null;}
  return envelope.source?v:null;
 };
 const boundaries=[],solar=[],used=new Set();
 let complete=!!geometry.source&&!!envelope.source&&ids.length>0;
 if(!ids.length)report(r.id,'exteriorWallIds','missing','architecture');
 const conduct=(item,key)=>{
  used.add(key);
  item.uWM2K=read(key,'uWM2K',number(100,Number.MIN_VALUE));
  item.conductanceWK=item.areaM2!=null&&item.uWM2K!=null&&geometry.source?item.areaM2*item.uWM2K:null;
  item.conductionW=[item.conductanceWK,condition.outdoorC,design.temperatureC].every(present)?
   item.conductanceWK*(condition.outdoorC-design.temperatureC):null;
  if(item.conductanceWK==null||condition.outdoorC==null)complete=false;
  else boundaries.push({id:key,conductanceWK:item.conductanceWK,temperatureC:condition.outdoorC,source:envelope.source});
 };
 for(const wallId of ids){
  const w=a.walls.find(v=>v.id===wallId);
  if(!w||w.levelId!==r.levelId||w.kind!=='external')throw new RangeError('unknown, non-external or wrong-level host '+wallId);
  if(!active(w)){complete=false;report(wallId,'wall','demolished','architecture');continue;}
  if(ctx.hosts.has(wallId))throw new RangeError('ambiguous exterior wall ownership '+wallId);
  ctx.hosts.add(wallId);
  const f=authoringWallFrame(w,a),h=authoringWallDimensions(w,p).height;
  const reverse=linked.find(e=>e.wallId===wallId)?.reverse??specs.get(wallId)?.reverse;
  // Traversing the room boundary, the room lies to the left of each wall.
  const azimuthDeg=typeof reverse==='boolean'?(Math.atan2(f.uy,-f.ux)*180/Math.PI+(reverse?180:0)-p.site.northDegrees+720)%360:null;
  const point=d=>[f.a[0]+d*f.ux,f.a[1]+d*f.uy];
  const apertures=[];
  for(const o of a.openings.filter(v=>v.wallId===wallId&&active(v))){
   const d=authoringOpeningDimensions(o,w,p);
   if(!hasSourcedOpeningDimensions(ctx,o)){
    report(o.id,'width/height','missing-source-dimensions','architecture');
    complete=false;
    used.add(o.id);
    solar.push(null);
    apertures.push({areaM2:null});
    continue;
   }
   const placement=sourcedOpeningPlacement(ctx,o,d,point);
   if(placement.placementStatus)report(o.id,'openingPlacement','missing-source-placement','architecture');
   const item={openingId:o.id,wallId,kind:o.kind,widthM:d.width,heightM:d.height,sillM:placement.sillM,
    offsetM:placement.offsetM,azimuthDeg,areaM2:d.width*d.height,segmentM:placement.segmentM,
    ...(placement.placementStatus?{placementStatus:placement.placementStatus}:{})};
   conduct(item,o.id);
   apertures.push(item);
   if(o.kind==='window'){
    const az=read(o.id,'azimuthDeg',number(360));
    const aligned=azimuthDeg!==null&&az!==null&&Math.abs((az-azimuthDeg+540)%360-180)<1e-5;
    if(azimuthDeg===null)report(wallId,'reverse','missing','architecture');
    else if(az!==null&&!aligned)report(o.id,'azimuthDeg','orientation-mismatch');
    item.shgc=read(o.id,'shgc',number(1));
    item.irradianceWM2=read(o.id,'irradianceWM2',number(5000));
    item.solarW=aligned&&geometry.source&&item.shgc!=null&&item.irradianceWM2!=null?item.areaM2*item.shgc*item.irradianceWM2:null;
    solar.push(item.solarW);
    row.windows.push(item);
   }else row.doors.push(item);
  }
  const grossM2=f.length*h,opaqueM2=apertures.some(o=>o.areaM2===null)?null:grossM2-sum(apertures,'areaM2');
  if(opaqueM2< -1e-7)throw new RangeError('negative net wall area');
  const wall={wallId,segmentM:[f.a,f.b],heightM:h,azimuthDeg,grossM2,areaM2:opaqueM2==null?null:Math.max(0,opaqueM2)};
  conduct(wall,wallId);
  row.walls.push(wall);
 }
 if([...specs.keys()].some(k=>!used.has(k)))throw new RangeError('foreign or stale thermal component');
 if(used.size>300)throw new RangeError('thermal boundary limit');
 row.solarW=ids.length&&geometry.source&&solar.every(present)?solar.reduce((a,b)=>a+b,0):null;
 return complete?boundaries:null;
}

function locateTerminal(ctx,r,record,row,thermal=false){
 const {coordination,...mapping}=plain(record.terminal??{},['source','confirmed','objectId','maximumFlowM3S','coordination'],'terminal');
 const t=group(row,'terminal',mapping,{objectId:label,maximumFlowM3S:thermal?x=>x===null:number(1000,Number.MIN_VALUE)});
 if(t.objectId===null)return null;
 const {p,active}=ctx,objectId=id(t.objectId);
 if(ctx.terminals.has(objectId))throw new RangeError('duplicate terminal '+objectId);
 ctx.terminals.add(objectId);
 const e=p.bim.elements.find(e=>e.id===objectId);
 const fail=code=>{row.issues.push({owner:'HVAC',objectId,field:'terminal',code});return null;};
 if(!e||!active(e)||e.category!=='equipment'||e.levelId!==r.levelId||e.geometry.kind!=='box'||
    !p.bim.systems.some(s=>s.id===e.systemId&&s.discipline==='mechanical'))return fail('invalid-equipment-or-system');
 const g=e.geometry,footprintM=elementGeometry(e,p).vertices.slice(0,4).map(([x,y])=>[x-row.originM[0],y-row.originM[1]]);
 const inside=footprintM.every((v,i)=>segmentInWalkableSpace(v,footprintM[(i+1)%4],r.profile,r.holes))&&
   !r.holes.some(h=>h.some(v=>pointInWalkableSpace(v,footprintM)));
 if(!inside||g.z<0||g.z+g.height>row.clearHeightM)return fail('outside-room-or-height');
 const terminal={objectId,systemId:e.systemId,footprintM,bottomElevationM:row.originM[2]+g.z,
  topElevationM:row.originM[2]+g.z+g.height,maximumFlowM3S:t.maximumFlowM3S,source:t.source,
  quantity:1,mountingLoadN:null,serviceClearanceM:null,penetration:null,coordinationSource:null,coordinationIssues:[]};
 const c=coordination??{};
 plain(c,['confirmed','source','mountingLoadN','serviceClearanceM','penetration'],'coordination');
 if(c.confirmed===true&&label(c.source)){
  terminal.coordinationSource=c.source;
  if(number(1e9)(c.mountingLoadN))terminal.mountingLoadN=c.mountingLoadN;
  if(number(100)(c.serviceClearanceM))terminal.serviceClearanceM=c.serviceClearanceM;
  // An explicit reservation request is not a command to cut the host.
  if(c.penetration){
   const request=plain(c.penetration,['wallId','offsetM','bottomM','widthM','heightM'],'reservation');
   const wall=ctx.a.walls.find(w=>w.id===request.wallId&&w.levelId===r.levelId&&active(w));
   if(wall&&number(10000)(request.offsetM)&&number(100)(request.bottomM)&&number(100,.001)(request.widthM)&&number(100,.001)(request.heightM)&&
      request.offsetM+request.widthM<=authoringWallFrame(wall,ctx.a).length&&
      request.bottomM+request.heightM<=authoringWallDimensions(wall,p).height){
    const hostOpenings=ctx.a.openings.filter(o=>o.wallId===wall.id&&active(o));
    const unresolved=hostOpenings.some(o=>!hasSourcedOpeningDimensions(ctx,o));
    // The editor's default offset and window sill are not source coordinates.
    // Doors are constrained to the floor by the existing authoring contract.
    const hasPlacement=o=>{
     const raw=ctx.asserted.get(o.id);
     return Number.isFinite(raw?.offset)&&(o.kind==='door'||Number.isFinite(raw?.sill));
    };
    const unresolvedPlacement=hostOpenings.some(o=>!hasPlacement(o));
    const overlaps=hostOpenings.some(o=>{
     if(!hasSourcedOpeningDimensions(ctx,o)||!hasPlacement(o))return false;
     const d=authoringOpeningDimensions(o,wall,p);
     return request.offsetM<d.offset+d.width&&request.offsetM+request.widthM>d.offset&&
            request.bottomM<d.sill+d.height&&request.bottomM+request.heightM>d.sill;
    });
    if(overlaps)terminal.coordinationIssues.push('overlapping-opening');
    if(unresolved)terminal.coordinationIssues.push('unresolved-host-opening-dimensions');
    if(unresolvedPlacement)terminal.coordinationIssues.push('unresolved-host-opening-placement');
    if(!overlaps&&!unresolved&&!unresolvedPlacement)terminal.penetration=request;
   }else terminal.coordinationIssues.push('invalid-reservation');
  }
 }
 for(const k of ['mountingLoadN','serviceClearanceM','penetration'])if(terminal[k]==null)terminal.coordinationIssues.push('unverified:'+k);
 return terminal;
}

function prepareRoom(ctx,record){
 plain(record,['spaceId','exteriorWallIds','geometry','envelope','design','use','terminal','ventilation','thermalTerminal'],'room');
 const {p,a,active}=ctx,spaceId=id(record.spaceId),r=a.rooms.find(v=>v.id===spaceId&&active(v));
 if(!r||ctx.selected.has(spaceId))throw new RangeError('duplicate or unknown active authored room '+spaceId);
 ctx.selected.add(spaceId);
 const level=p.levels.find(l=>l.id===r.levelId),building=p.buildings.find(b=>b.id===level.buildingId);
 const row={spaceId,levelId:r.levelId,buildingId:building.id,originM:[building.x,building.y,level.elevation],
  profileM:r.profile,holesM:r.holes,areaM2:polygonArea(r.profile)-r.holes.reduce((s,h)=>s+polygonArea(h),0),
  clearHeightM:authoringClearHeight(p,r.levelId),walls:[],windows:[],doors:[],issues:[]};
 const geometry=group(row,'geometry',record.geometry,{});
 row.geometryStatus=geometry.source?'source-confirmed':'provisional';
 row.wallBinding=r.boundary.length?'room-boundary':'explicit-whole-walls';
 const condition=group(row,'condition',ctx.condition,{conditionId:label,period:label,outdoorC:number(80,-80),supply:x=>!!x&&typeof x==='object'&&!Array.isArray(x)});
 const design=group(row,'design',record.design,{temperatureC:number(60),relativeHumidity:number(1),
  minimumSupplyM3S:number(1000),outdoorM3SPerPerson:number(10),outdoorM3SPerM2:number(10)});
 const use=group(row,'use',record.use,{purpose:label,occupants:x=>Number.isInteger(x)&&number(1e5)(x),
  sensibleWPerPerson:number(1e4),moistureKgSPerPerson:number(.001),otherSensibleW:number(1e8),otherMoistureKgS:number(100)});
 const boundaries=exterior(ctx,r,record,row,geometry,condition,design);
 row.minimumOutdoorM3S=geometry.source&&[use.occupants,design.outdoorM3SPerPerson,design.outdoorM3SPerM2].every(present)?
  use.occupants*design.outdoorM3SPerPerson+row.areaM2*design.outdoorM3SPerM2:null;
 if(Object.hasOwn(record,'ventilation')){
  // Use current exterior hosts, including windows whose source dimensions were missing.
  const hosts=new Set(row.walls.map(w=>w.wallId)),resolved=new Map(row.windows.map(w=>[w.openingId,w]));
  const windows=a.openings.filter(o=>o.kind==='window'&&active(o)&&hosts.has(o.wallId)).map(o=>resolved.get(o.id)??{openingId:o.id,widthM:null,heightM:null});
  const inventoryComplete=hosts.size>0&&!row.issues.some(i=>i.field==='exteriorWallIds'||i.code==='demolished');
  row.ventilation=assessNaturalOpeningService({windows,inventoryComplete,geometryConfirmed:!!geometry.source,conditionId:condition.conditionId,period:condition.period,indoorC:design.temperatureC,outdoorC:condition.outdoorC,indoorRelativeHumidity:design.relativeHumidity,minimumOutdoorM3S:row.minimumOutdoorM3S},record.ventilation);
  row.issues.push(...row.ventilation.issues.map(i=>({...i,objectId:i.objectId??spaceId})));
 }
 row.terminal=record.terminal==null&&(Object.hasOwn(record,'thermalTerminal')||row.ventilation?.strategy==='natural')?null:locateTerminal(ctx,r,record,row);
 const identified=!!(condition.conditionId&&condition.period);
 row.internalW=identified&&[use.purpose,use.occupants,use.sensibleWPerPerson,use.otherSensibleW].every(present)?
  use.occupants*use.sensibleWPerPerson+use.otherSensibleW:null;
 row.moistureKgS=identified&&[use.purpose,use.occupants,use.moistureKgSPerPerson,use.otherMoistureKgS].every(present)?
  use.occupants*use.moistureKgSPerPerson+use.otherMoistureKgS:null;
 row.conductionW=boundaries&&design.temperatureC!=null?sum([...row.walls,...row.windows,...row.doors],'conductionW'):null;
 row.sensibleW=[row.internalW,row.conductionW,row.solarW].every(present)?row.internalW+row.conductionW+row.solarW:null;
 if(Object.hasOwn(record,'thermalTerminal')){
  const t=record.thermalTerminal??{};
  const placement=geometry.source&&t.objectId!=null?locateTerminal(ctx,r,{terminal:{confirmed:t.confirmed??false,source:t.source??null,objectId:t.objectId,maximumFlowM3S:null,coordination:t.coordination??null}},row,true):null;
  row.thermalTerminal=assessThermalTerminal(row,condition,design,t,placement,{projectId:p.id,spaceId});
  row.issues.push(...row.thermalTerminal.issues);
  if(row.thermalTerminal.electricalPoint?.status==='blocked')row.issues.push({owner:'Electrical',objectId:t.objectId??spaceId,field:'thermalTerminal.electricalPoint',code:row.thermalTerminal.electricalPoint.issue});
 }
 // A natural or unconfirmed ventilation strategy cannot stand in for an outdoor-air fan handoff.
 const fanEligible=row.ventilation===undefined||['mechanical','mixed'].includes(row.ventilation.strategy);
 const available=fanEligible&&row.terminal?.maximumFlowM3S!=null&&row.minimumOutdoorM3S!=null;
 const fields={spaceId,temperatureC:design.temperatureC,relativeHumidity:design.relativeHumidity,stateSource:design.source,
  internalSensibleW:row.internalW!=null&&row.solarW!=null?row.internalW+row.solarW:null,moistureKgS:row.moistureKgS,
  loadSource:use.source,boundaries,minimumSupplyM3S:design.minimumSupplyM3S,minimumSupplySource:design.source,
  terminalId:available?row.terminal.objectId:null,mappingSource:available?row.terminal.source:null};
 return {row,fields,condition,identified};
}

const display=x=>x==null?'pending':Number(x.toPrecision(6)).toString();
function review(row,a){
 const {spaceId,levelId,terminal,profileM,holesM}=row;
 const thermal=row.thermalTerminal,placed=thermal?.placement;
 const stamp=a.inputSHA256;
 const header='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 460" data-project-sha256="'+a.projectSHA256+'" data-input-sha256="'+stamp+'">'+
  '<rect width="760" height="460" fill="#fff"/><g font-family="sans-serif" fill="#153350">'+
  '<text x="24" y="30" font-size="16">'+escapeHTML(levelId+' / '+spaceId)+' · REV '+a.revision+' · REVIEW ONLY</text>';
 const ventilation=row.ventilation===undefined?'':'<text x="24" y="381" font-size="12">Ventilation: '+(row.ventilation.strategy===null?'pending':row.ventilation.strategy+' (candidate)')+' · Operable clear area '+display(row.ventilation.clearAreaM2)+' m² · Effective '+display(row.ventilation.effectiveOpeningAreaM2)+' m²</text><text x="24" y="395" font-size="12">Natural screening '+display(row.ventilation.naturalFlowM3S)+' m³/s · Sashes '+display(row.ventilation.operableSashCount)+' · Not installed or code verified</text>';
 const thermalText=thermal?'<text x="24" y="367" font-size="12">'+escapeHTML((thermal.kind??'thermal pending')+' '+(placed?.objectId??'pending')+' · Room duty '+display(thermal.sensibleDemandW)+' W / available '+display(thermal.availableW)+' W · '+thermal.status)+'</text>':'';
 const exchange=row.ventilation?.directExchange;
 const exchangeText=exchange?'<text x="24" y="353" font-size="12">Direct outdoor exchange '+display(exchange.dryAirKgS)+' kg/s · '+display(exchange.sensibleW)+' W · '+display(exchange.moistureKgS)+' kg/s moisture</text>':'';
 const ev=row.ventilation?.strategyEvidence;
 const concept=ev?'Concept: '+ev.strategy+' ('+(!ev.confirmed?'unconfirmed':!ev.conditionMatches?'condition mismatch':'source confirmed')+')':'Concept: pending';
 const evidenceText=row.ventilation||thermal?.water?'<text x="24" y="423" font-size="10">'+escapeHTML((row.ventilation?concept+' · Outdoor-air credit '+display(row.ventilation.outdoorAirCreditM3S)+' m³/s · Thermal credit '+display(row.ventilation.thermalLoadCreditW)+' W':'')+(thermal?.water?(row.ventilation?' · ':'')+'Water duty '+display(thermal.water.requiredMassFlowKgS)+' kg/s':''))+'</text>':'';
 const footer=exchangeText+thermalText+ventilation+'<text x="24" y="408" font-size="14">'+display(row.sensibleW)+' W sensible · '+display(row.requiredFlowM3S)+' m³/s supply · '+row.status+'</text>'+evidenceText+
  '<text x="24" y="436" font-family="monospace" font-size="10">Input SHA256 '+stamp+'</text></g></svg>';
 const points=[...profileM,...row.walls.flatMap(w=>w.segmentM)],xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
 const x0=Math.min(...xs),y0=Math.max(...ys),scale=Math.min(680/(Math.max(...xs)-x0),282/(y0-Math.min(...ys)));
 const xy=([x,y])=>[40+(x-x0)*scale,84+(y0-y)*scale].join(',');
 const loop=ring=>'M'+ring.map(xy).join('L')+'Z';
 const unlocated=[...row.windows,...row.doors].filter(o=>o.placementStatus==='unresolved-source-placement');
 const placementNote=unlocated.length?'<text x="24" y="74" font-size="10">Unlocated openings: '+unlocated.length+' · no spatial approval; see calculation issues</text>':'';
 const windows=row.windows.filter(o=>o.segmentM!==null).map(o=>'<polyline data-id="'+o.openingId+'" points="'+o.segmentM.map(xy).join(' ')+'" stroke="#1075b4" stroke-width="6"><title>'+o.openingId+' '+display(o.areaM2)+' m²</title></polyline>').join('');
 const planSVG=header+'<text x="24" y="58" font-size="13">Local plan · '+display(row.areaM2)+' m² · '+row.geometryStatus+' · blue windows · '+((terminal??placed)?.objectId??'terminal pending')+'</text>'+placementNote+
  '<path fill-rule="evenodd" fill="#f0f4f6" stroke="#415b72" d="'+[profileM,...holesM].map(loop).join(' ')+'"/>'+windows+
  (terminal?'<path data-id="'+terminal.objectId+'" fill="#ca621e" stroke="#6b3011" d="'+loop(terminal.footprintM)+'"/>':'')+(placed?'<path data-id="'+placed.objectId+'" fill="#17856a" stroke="#095445" d="'+loop(placed.footprintM)+'"/>':'')+footer;
 const systemSVG=header+'<text x="24" y="58" font-size="13">Service mapping only · no duct route or network solution</text>'+
  [(terminal??placed)?.systemId,(terminal??placed)?.objectId,spaceId].map((v,i)=>'<g transform="translate('+(28+i*245)+',165)"><rect width="206" height="82" rx="5" fill="#eef4f7" stroke="#93abb9"/><text x="12" y="28" font-size="13">'+['Mechanical system','Terminal','Room'][i]+'</text><text x="12" y="56" font-size="15"'+(v?.length>18?' textLength="178" lengthAdjust="spacingAndGlyphs"':'')+'>'+(v??'pending')+'</text></g>').join('')+
  ((terminal??placed)?'<path d="M234 206h39l-6 -5m6 5l-6 5M479 206h39l-6 -5m6 5l-6 5" fill="none" stroke="#386380" stroke-width="2"/>':'')+
  '<text x="28" y="290" font-size="14">Rated flow '+display(terminal?.maximumFlowM3S)+' m³/s · Minimum outdoor air '+display(row.minimumOutdoorM3S)+' m³/s</text>'+footer;
 return {spaceId,levelId,planSVG,systemSVG};
}

/** Await with the current project and its normalized hash. Return replayable
 * batchFields, so the existing fan handoff can use {project, ...batchFields}. */
/** Current active room inventory, demand-only; natural screening is not delivered outdoor air. */
export function summarizeOutdoorAirDemand(inventory,rooms){
 const validId=x=>typeof x==='string'&&x.trim().length>0;
 const ids=new Map();
 for(const v of inventory){
  if(!validId(v.id)||!validId(v.levelId)||ids.has(v.id))throw new RangeError('invalid or duplicate outdoor-air room inventory');
  ids.set(v.id,v.levelId);
 }
 const selected=new Map();
 for(const v of rooms){
  if(!ids.has(v.spaceId)||ids.get(v.spaceId)!==v.levelId||selected.has(v.spaceId))throw new RangeError('foreign, duplicate or wrong-level outdoor-air room');
  if(v.minimumOutdoorM3S!==null&&(!Number.isFinite(v.minimumOutdoorM3S)||v.minimumOutdoorM3S<0))throw new RangeError('invalid minimum outdoor-air demand');
  selected.set(v.spaceId,v);
 }
 const roomRows=inventory.map(({id:spaceId,levelId})=>{
  const r=selected.get(spaceId),minimumOutdoorM3S=r?.minimumOutdoorM3S??null;
  return {spaceId,levelId,demandStatus:!r?'unselected':minimumOutdoorM3S===null?'missing-demand':'known-demand',
   minimumOutdoorM3S,ventilationStrategy:r?.ventilation?.strategy??null,
   naturalScreeningM3S:r?.ventilation?.naturalFlowM3S??null,
   naturalScreeningShortfallM3S:r?.ventilation?.screeningShortfallM3S??null,
   outdoorAirDeliveryVerified:false};
 });
 const summarize=rs=>{
  const known=rs.filter(x=>x.demandStatus==='known-demand'),subtotal=known.length?known.reduce((s,x)=>s+x.minimumOutdoorM3S,0):null;
  if(subtotal!==null&&!Number.isFinite(subtotal))throw new RangeError('outdoor-air demand subtotal overflow');
  return {activeRooms:rs.length,knownDemandRooms:known.length,unknownDemandSpaceIds:rs.filter(x=>x.demandStatus!=='known-demand').map(x=>x.spaceId),
   knownMinimumOutdoorSubtotalM3S:subtotal,totalMinimumOutdoorM3S:rs.length>0&&known.length===rs.length?subtotal:null};
 };
 return {scope:'declared-minimum-outdoor-air-demand-only',...summarize(roomRows),
  levels:[...new Set(roomRows.map(r=>r.levelId))].map(levelId=>({levelId,...summarize(roomRows.filter(r=>r.levelId===levelId))})),
  roomRows,outdoorAirDeliveryVerified:false,wholeBuildingMEPVerified:false};
}

export async function buildRoomOpeningDelivery(raw){
 checkJSON(raw);
 const input=structuredClone(raw);
 plain(input,['project','expectedProjectSHA256','sourceRevision','condition','rooms'],'opening delivery');
 const sourceRevision=text(input.sourceRevision,'source revision',500),p=normalizeBuildingProject(input.project);
 const projectSHA256=await hashJSON(p);
 if(input.expectedProjectSHA256!==projectSHA256)throw new RangeError('stale project digest');
 const a=p.bim?.authoring;
 if(!a||!rows(input.rooms,'selected rooms',300).length)throw new RangeError('select at least one authored room');
 // The authoring editor can supply draft dimensions. Thermal service must not
 // use defaults in place of dimensions absent from the source record.
 const asserted=new Map(input.project.bim.authoring.openings?.map(o=>[o.id,o])??[]);
 const active=r=>(p.bim.assignments.find(x=>x.objectId===r.id)?.phase??r.phase)!=='demolished';
 const ctx={p,a,active,asserted,condition:input.condition,selected:new Set(),terminals:new Set(),hosts:new Set()};
 const items=input.rooms.map(r=>prepareRoom(ctx,r)),rooms=items.map(v=>v.row);
 const {condition,identified}=items[0];
 const association={projectId:p.id,revision:p.revision,projectSHA256,sourceRevision,inputSHA256:await hashJSON(input),
  conditionId:condition.conditionId,period:condition.period};
 let batchFields=null,batchReceipt=null;
 if(identified){
  batchFields={expectedProjectSHA256:projectSHA256,conditions:[{conditionId:id(condition.conditionId),conditionSource:condition.source+' | opening input '+association.inputSHA256,
   supply:condition.supply,rooms:items.map(v=>v.fields)}]};
  const run=()=>buildRoomConditionBatch({project:input.project,...batchFields});
  batchReceipt=await run();
  const current=batchReceipt.conditions[0];
  let blocked=false;
  for(const {row,fields} of items){
   const s=current.roomRows.find(v=>v.spaceId===row.spaceId);
   if(s.sensibleW!=null){
    if(row.sensibleW===null||Math.abs(s.sensibleW-row.sensibleW)>1e-7*Math.max(1,Math.abs(s.sensibleW)))throw new RangeError('inconsistent room heat balance');
    row.sensibleW=s.sensibleW;
   }
   row.requiredFlowM3S=s.requiredFlowM3S;
   for(const code of s.issues.filter(i=>!i.startsWith('missing:')))row.issues.push({objectId:row.spaceId,owner:'HVAC',field:'batch',code});
   if(fields.terminalId&&s.requiredFlowM3S!=null&&s.requiredFlowM3S>row.terminal.maximumFlowM3S){
    row.issues.push({owner:'HVAC',objectId:fields.terminalId,field:'maximumFlowM3S',code:'insufficient-capacity'});
    fields.terminalId=null;fields.mappingSource=null;blocked=true;
   }
  }
  if(blocked)batchReceipt=await run();
 }
 for(const [i,r] of rooms.entries()){
  r.requiredFlowM3S??=null;
  r.status=r.issues.length?'incomplete':'candidate';
  r.dependencySHA256=await hashJSON({condition:input.condition??null,parameters:input.rooms[i],room:r});
 }
 const inventory=[...p.spaces,...a.rooms].filter(active);
 const coverage={activeRooms:inventory.length,selected:rooms.length,unselectedSpaceIds:inventory.filter(v=>!ctx.selected.has(v.id)).map(v=>v.id),
  sensibleCalculated:rooms.filter(r=>r.sensibleW!=null).length,airflowCalculated:rooms.filter(r=>r.requiredFlowM3S!=null).length,
  incompleteSpaceIds:rooms.filter(r=>r.status!=='candidate').map(r=>r.spaceId)};
 const includeElectricalPoint=rooms.some(r=>r.thermalTerminal?.electricalPoint);
 const electricalKeys=['status','issue','scope','phase','voltageV','currentA','powerFactor','apparentVA','activeW','source'];
 const equipmentCSV=csv([['projectSHA256','inputSHA256','levelId','spaceId','systemId','terminalId','quantity','bottomElevationM','topElevationM','ratedFlowM3S','requiredFlowM3S','sensibleW','minimumOutdoorM3S','status','mountingLoadN','serviceClearanceM','reservationWallId','coordinationIssues','ventilationStrategy','operableSashCount','operableClearAreaM2','effectiveOpeningAreaM2','naturalScreeningM3S','screeningShortfallM3S','thermalKind','thermalObjectId','thermalSystemId','thermalDemandW','thermalAvailableW','thermalMoistureDemandKgS','thermalMoistureCapacityKgS','thermalRequiredWaterKgS','thermalStatus','thermalBottomElevationM','thermalTopElevationM','thermalMountingLoadN','thermalServiceClearanceM','thermalReservationWallId','conceptualVentilationStrategy','conceptualVentilationSource','conceptualVentilationConfirmed','directOutdoorExchangeKgS','directOutdoorSensibleW','directOutdoorMoistureKgS','thermalLoadScope','conceptualVentilationConditionMatches','conceptualVentilationGeometryConfirmed','outdoorAirCreditM3S','thermalLoadCreditW','ventilationVerified',...(includeElectricalPoint?electricalKeys.map(k=>'terminalElectrical_'+k):[])],
  ...rooms.map(r=>[projectSHA256,association.inputSHA256,r.levelId,r.spaceId,r.terminal?.systemId,r.terminal?.objectId,r.terminal?.quantity,
   r.terminal?.bottomElevationM,r.terminal?.topElevationM,r.terminal?.maximumFlowM3S,r.requiredFlowM3S,r.sensibleW,r.minimumOutdoorM3S,r.status,
   r.terminal?.mountingLoadN,r.terminal?.serviceClearanceM,r.terminal?.penetration?.wallId,r.terminal?.coordinationIssues.join(' | '),r.ventilation?.strategy,r.ventilation?.operableSashCount,r.ventilation?.clearAreaM2,r.ventilation?.effectiveOpeningAreaM2,r.ventilation?.naturalFlowM3S,r.ventilation?.screeningShortfallM3S,r.thermalTerminal?.kind,r.thermalTerminal?.placement?.objectId,r.thermalTerminal?.placement?.systemId,r.thermalTerminal?.sensibleDemandW,r.thermalTerminal?.availableW,r.thermalTerminal?.moistureDemandKgS,r.thermalTerminal?.moistureCapacityKgS,r.thermalTerminal?.water?.requiredMassFlowKgS,r.thermalTerminal?.status,r.thermalTerminal?.placement?.bottomElevationM,r.thermalTerminal?.placement?.topElevationM,r.thermalTerminal?.placement?.mountingLoadN,r.thermalTerminal?.placement?.serviceClearanceM,r.thermalTerminal?.placement?.penetration?.wallId,r.ventilation?.strategyEvidence?.strategy,(r.ventilation?.strategyEvidence?.source==null?null:"'"+r.ventilation.strategyEvidence.source),r.ventilation?.strategyEvidence?.confirmed,r.ventilation?.directExchange?.dryAirKgS,r.ventilation?.directExchange?.sensibleW,r.ventilation?.directExchange?.moistureKgS,r.thermalTerminal?.loadScope,r.ventilation?.strategyEvidence?.conditionMatches,r.ventilation?.strategyEvidence?.geometryConfirmed,r.ventilation?.outdoorAirCreditM3S,r.ventilation?.thermalLoadCreditW,r.ventilation?.ventilationVerified,...(includeElectricalPoint?electricalKeys.map(k=>{const v=r.thermalTerminal?.electricalPoint?.[k];return k==='source'&&v!=null?"'"+v:v;}):[])])]);
 const limitations=['Steady centre-line exterior wall area, opaque doors and whole-window solar gain. Other loads must be supplied explicitly. No transient, heating, plant or annual result.',
  'Outdoor air is a separate requirement. No mixing, network capacity, installation, maintenance access, structural reaction or penetration approval.',
  'Opt-in natural ventilation is a separate source-bound screening calculation. No inference from frame symbols or nominal window area, no reduction in thermal or outdoor-air requirements; VRF and radiant heating are not demonstrated by a fan mapping.',
  'Opt-in thermal terminal duty compares explicitly confirmed simultaneous room-side capacity at one design point; includes optional explicitly sourced direct untreated outdoor exchange only, excludes unmodeled outdoor exchange, plant diversity, refrigerant network, radiant surface temperature and hydraulic solution. No installed or whole-system service verification.'];
 if(includeElectricalPoint)limitations.push('Opt-in VRF indoor terminal electrical point uses explicitly matched RMS voltage, line current and true power factor at a confirmed room duty; not outdoor plant power, annual electricity, circuit loading, conductor sizing or protection design.');
 const report={schema:'tensorarchitect.room-opening-delivery/1',association,coverage,outdoorAirDemandCoverage:summarizeOutdoorAirDemand(inventory,rooms),rooms,limitations,engineeringApproved:false,readyForConstruction:false};
 const calculationJSON=JSON.stringify({...report,condition:input.condition??null,parameters:input.rooms},null,2)+'\n';
 const result={...report,batchFields,batchReceipt,equipmentCSV,calculationJSON,sheets:rooms.map(r=>review(r,association))};
 checkJSON(result);
 return result;
}

export async function verifyRoomOpeningDelivery(raw,receipt){
 checkJSON(receipt);
 const snapshot=structuredClone(receipt),current=await buildRoomOpeningDelivery(raw);
 if(await hashJSON(current)!==await hashJSON(snapshot))throw new RangeError('stale or altered room opening delivery');
 return current;
}
