/** Candidate host-wall review sheets from the actual finish takeoff.
 * Existing A3 production writer, metres in source diagrams, mm on paper.
 * Partition edges are computational cells, not specified joints or finishes.
 */
import {createProductionSheets,productionSheetFiles} from '../production-drawings.js';
import {canonicalJSON,checkJSON,hashJSON,sha256,utf8,validateFileNames} from '../production-data.js';
import {compareWindowFinishRevision} from './window-finish-revision.js';
import {resolvedUntypedHostOpenings,resolvedFinishHostWall,finishHostSheetSource} from './window-host-geometry.js';
import {verifyWindowRevealPatch} from './window-reveal-sheet-geometry.js';
const need=(v,m)=>{if(!v)throw new RangeError('Finish sheets: '+m);};
const one=(items,id)=>{const found=items.filter(x=>x.id===id);need(found.length===1,'missing or duplicate '+id);return found[0];};
const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const eq=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(a),Math.abs(b));
const line=(a,b)=>({a,b});
function ring(p){return p.map((a,i)=>line(a,p[(i+1)%p.length]));}
function rect(u,z,w,h){return ring([[u,z],[u+w,z],[u+w,z+h],[u,z+h]]);}
function distinct(lines){
  const seen=new Set();return lines.filter(({a,b})=>{
    if(dist(a,b)<1e-9)return false;
    const key=[JSON.stringify(a),JSON.stringify(b)].sort().join('|');
    if(seen.has(key))return false;seen.add(key);return true;
  });
}
/** Opt-in writer. The digest comes from the trusted original task/input record.
 * Replay both revisions, including evidence-gated quantities and budgets.
 * Native CAD source authenticity and professional approval remain external. */
export async function createPinnedWindowFinishSheets(revision,input,side,expectedInputSHA256){
  need(['before','after'].includes(side)&&typeof expectedInputSHA256==='string'&&/^[0-9a-f]{64}$/.test(expectedInputSHA256),'pinned input digest');
  input=structuredClone(checkJSON(input));revision=structuredClone(checkJSON(revision));
  need(await hashJSON(input)===expectedInputSHA256,'pinned input digest mismatch');
  const project=input[side+'Project'];
  need(project&&await hashJSON(project)===revision[side]?.projectSHA256,'pinned project digest mismatch');
  const expected=await compareWindowFinishRevision(input);
  need(canonicalJSON(expected)===canonicalJSON(revision),'pinned finish source mismatch: full revision');
  const row=expected[side],f=row.finish;
  const sourceReplay={state:'replayed-candidate',sourceProjectSHA256:row.projectSHA256,sourceProjectRevision:project.revision,
    wallId:expected.wallId,levelId:expected.levelId,revealSourceReceipt:f.revealSourceReceipt,quantities:f.quantities,
    budget:f.budget,candidateOnly:true,quantityEligible:false,engineeringApproved:false};
  return writeWindowFinishSheets(expected,project,side,expectedInputSHA256,sourceReplay);
}
/** Receive the actual professional sheet inventory, not a self-declared hash list.
 * Caller supplies the independently retained original task-input pin. The index
 * is compared as canonical JSON; sheet files are checked byte for byte.
 * This does not establish native CAD authenticity or target-client acceptance. */
export async function receivePinnedWindowFinishSheets(revision,input,side,expectedInputSHA256,received){
  need(received&&Array.isArray(received.files),'missing received sheets');
  const index=structuredClone(checkJSON(received.index));
  const files=received.files.map(f=>{
    need(f&&typeof f.name==='string'&&typeof f.mime==='string'&&
      (typeof f.content==='string'||f.content instanceof Uint8Array),'invalid received sheet descriptor');
    return {name:f.name,mime:f.mime,content:typeof f.content==='string'?utf8.encode(f.content):new Uint8Array(f.content)};
  });
  validateFileNames(files);
  const expected=await createPinnedWindowFinishSheets(revision,input,side,expectedInputSHA256);
  need(canonicalJSON(index)===canonicalJSON(expected.index),'received sheet index differs from pinned replay');
  need(files.length===expected.files.length,'received sheet inventory mismatch');
  const actual=new Map(files.map(f=>[f.name,f]));
  const receipts=[];
  for(const f of expected.files){
    const a=actual.get(f.name),body=utf8.encode(f.content);
    need(a&&a.mime===f.mime&&a.content.length===body.length&&
      a.content.every((v,i)=>v===body[i]),'received sheet differs from pinned replay '+f.name);
    receipts.push({name:f.name,mime:f.mime,bytes:body.length,sha256:await sha256(body)});
  }
  return {format:'tensorarchitect-window-finish-sheet-receipt/1',state:'producer-replayed-exact-bytes',
    inputSHA256:expectedInputSHA256,indexSHA256:await hashJSON(index),projectSHA256:index.projectSHA256,
    projectRevision:index.projectRevision,side,wallId:index.wallId,openingId:index.openingId,files:receipts,
    candidateOnly:true,quantityEligible:false,engineeringApproved:false,readyForConstruction:false,targetClientReceivingVerified:false};
}
/** Consume the complete decoded archive inventory, not a projection of expected
 * filenames. Use the shared bounded ZIP reader before calling this adapter.
 * Other disciplines' members are outside this receipt. Both revisions must pass. */
export async function receivePinnedWindowFinishArchive(revision,input,expectedInputSHA256,entries){
  need(entries instanceof Map,'complete decoded archive Map required');
  validateFileNames([...entries.keys()].map(name=>({name})));
  const root='room-coordination/window-finish/', sides=['before','after'];
  const packages=sides.map(side=>{
    const stem=root+side+'-sheets', indexPath=stem+'.json', files=[];
    let index;
    for(const [name,content] of entries){
      if(!name.toLowerCase().startsWith(stem))continue;
      need(content instanceof Uint8Array,'invalid archive sheet bytes '+name);
      if(name===indexPath){index=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(content));continue;}
      need(name.startsWith(stem+'/'),'unexpected archive sheet path '+name);
      const mime=name.endsWith('.dxf')?'application/dxf':name.endsWith('.svg')?'image/svg+xml':null;
      need(mime,'unexpected archive sheet type '+name);
      files.push({name,mime,content:new Uint8Array(content)});
    }
    need(index!==undefined,'missing archive sheet index '+indexPath);
    return {index,files};
  });
  input=structuredClone(checkJSON(input));revision=structuredClone(checkJSON(revision));
  const receipts=[];
  for(const [i,side] of sides.entries())
    receipts.push(await receivePinnedWindowFinishSheets(revision,input,side,expectedInputSHA256,packages[i]));
  return {format:'tensorarchitect-window-finish-archive-receipt/1',state:'both-revisions-replayed-exact-bytes',
    inputSHA256:expectedInputSHA256,receipts,candidateOnly:true,wholeBuildingVerified:false,
    engineeringApproved:false,quantityEligible:false,readyForConstruction:false,targetClientReceivingVerified:false};
}
export function createWindowFinishSheets(revision,project,side,inputSHA256){
  return writeWindowFinishSheets(revision,project,side,inputSHA256);
}
function writeWindowFinishSheets(revision,project,side,inputSHA256,sourceReplay){
  need(['before','after'].includes(side)&&/^[0-9a-f]{64}$/.test(inputSHA256),'revision side or input digest');
  const row=revision[side],f=row.finish,a=project.bim.authoring;
  need(revision.candidateOnly===true&&revision.engineeringApproved===false&&revision.readyForConstruction===false&&
    project.id===revision.projectId&&f.projectId===project.id&&f.projectRevision===project.revision&&
    f.sourceProjectKey===row.projectSHA256&&f.wallId===revision.wallId&&f.levelId===revision.levelId,'foreign or approved result');
  const w=resolvedFinishHostWall(project,one(a.walls,revision.wallId)),level=one(project.levels,revision.levelId),building=one(project.buildings,level.buildingId);
  const hosted=resolvedUntypedHostOpenings(project,w);
  const n0=one(a.nodes,w.startNodeId),n1=one(a.nodes,w.endNodeId),opening=one(hosted,revision.openingId);
  need(w.levelId===level.id&&n0.buildingId===building.id&&n1.buildingId===building.id&&opening.wallId===w.id&&opening.kind==='window','host association');
  const L=dist([n0.x,n0.y],[n1.x,n1.y]),origin=[building.x+n0.x,building.y+n0.y,level.elevation],
    u=[(n1.x-n0.x)/L,(n1.y-n0.y)/L,0],normal=[-u[1],u[0],0],face=(f.side==='left'?1:-1)*w.thickness/2;
  need(L>0&&origin.every(Number.isFinite)&&['left','right'].includes(f.side)&&Number.isFinite(face)&&Number.isFinite(w.height),'invalid host frame');
  // Reject a stale host before validating its derived patches.
  const layers=w.constructionLayers;
  need(canonicalJSON(layers)===canonicalJSON((f.hostConstruction?.layers??[]).map(({netVolumeM3,...l})=>l)),'stale host construction');
  need(row.hostSheetSource&&canonicalJSON(row.hostSheetSource)===canonicalJSON(finishHostSheetSource(w,hosted,n0,n1,level,building)),'stale host sheet geometry');
  const projectPoint=p=>{
    need(Array.isArray(p)&&p.length===3&&p.every(Number.isFinite),'invalid world vertex');
    const d=p.map((v,i)=>v-origin[i]);return [d[0]*u[0]+d[1]*u[1],d[2],d[0]*normal[0]+d[1]*normal[1]];
  };
  const dims=[{a:[0,0],b:[L,0],offset:-.35},
    {a:[opening.offset,opening.sill],b:[opening.offset+opening.width,opening.sill],offset:opening.height+.18},
    {a:[opening.offset+opening.width,opening.sill],b:[opening.offset+opening.width,opening.sill+opening.height],offset:-.18}];
  if(opening.sill>1e-9)dims.push({a:[opening.offset,0],b:[opening.offset,opening.sill],offset:.18});
  const elevation=[...rect(0,0,L,w.height),...hosted.flatMap(o=>rect(o.offset,o.sill,o.width,o.height))],reveals=[],seenRevealEdges=new Set();
  for(const [i,p] of f.patches.entries()){
    need(p.wallId===w.id&&['wall','skirting','reveal'].includes(p.role)&&Array.isArray(p.vertices)&&p.vertices.length===4,'invalid patch association');
    const q=p.vertices.map(projectPoint);
    if(p.role==='reveal'){
      if(p.openingId!==opening.id)continue;
      need(!seenRevealEdges.has(p.edge),'duplicate reveal edge');
      const geometryReceipt=verifyWindowRevealPatch(p,q,opening,face,w.thickness);
      seenRevealEdges.add(p.edge);
      const x=dist(p.vertices[0],p.vertices[1]),y=dist(p.vertices[1],p.vertices[2]);
      need(x>0&&y>0&&eq(x*y,p.areaM2)&&eq(dist(p.vertices[2],p.vertices[3]),x)&&eq(dist(p.vertices[3],p.vertices[0]),y),'invalid reveal area');
      reveals.push({id:'reveal-'+p.edge+'-'+i,title:'Window reveal '+p.edge+' / unfolded surface',kind:'geometry',units:'m',
        lines:rect(0,0,x,y),dimensions:[{a:[0,0],b:[x,0],offset:-Math.min(.08,y/2)},{a:[x,0],b:[x,y],offset:-Math.min(.08,x/2)}],
        notes:['Candidate substrate surface; not installed thickness or a construction junction.','World vertices and opening identity in the sheet index.'],
        patchIndex:i,openingId:p.openingId,edge:p.edge,areaM2:p.areaM2,worldVerticesM:p.vertices,geometryReceipt});
    }else{
      need(q.every(v=>eq(v[2],face)&&v[0]>=-1e-7&&v[0]<=L+1e-7&&v[1]>=-1e-7&&v[1]<=w.height+1e-7),'face patch outside host plane');
      elevation.push(...ring(q.map(v=>v.slice(0,2))));
    }
  }
  // Two true section planes of the rough host geometry, not unfolded reveals.
  // Intervals are half-open at the cut coordinate; no inferred frame or layers.
  const T=w.thickness,H=w.height;
  need([T,H].every(v=>Number.isFinite(v)&&v>0),'invalid host dimensions');
  for(const o of hosted)need([o.offset,o.width,o.sill,o.height].every(Number.isFinite)&&o.offset>=0&&o.sill>=0&&o.width>0&&o.height>0&&o.offset+o.width<=L+1e-8&&o.sill+o.height<=H+1e-8,'invalid aperture dimensions '+o.id);
  function solids(limit,voids){
    let end=0;const out=[];
    for(const [lo,hi] of voids.sort((a,b)=>a[0]-b[0])){
      if(lo>end+1e-9)out.push([end,lo]);end=Math.max(end,hi);
    }
    if(end<limit-1e-9)out.push([end,limit]);return out;
  }
  const zCut=opening.sill+opening.height/2,uCut=opening.offset+opening.width/2;
  const horizontal=solids(L,hosted.filter(o=>o.sill<=zCut&&zCut<o.sill+o.height).map(o=>[o.offset,o.offset+o.width]));
  const vertical=solids(H,hosted.filter(o=>o.offset<=uCut&&uCut<o.offset+o.width).map(o=>[o.sill,o.sill+o.height]));
  // Recompute gross, void and net volumes from the same bounded rough host.
  // The schedule is a geometric candidate, never a procurement or rate table.
  let materialSchedule=null;
  if(layers.length){
    const gross=L*H,voidArea=hosted.reduce((sum,o)=>sum+o.width*o.height,0),net=gross-voidArea;
    const host=f.hostConstruction;
    need(net>=0&&eq(host.netHostAreaM2,net)&&host.candidateOnly===true&&host.quantityEligible===false,'stale host material quantities');
    const display=n=>Number(n.toFixed(6));
    const rows=layers.map((l,i)=>{
      const grossVolumeM3=gross*l.thickness,deductedVolumeM3=voidArea*l.thickness,netVolumeM3=net*l.thickness;
      need(eq(host.layers[i].netVolumeM3,netVolumeM3),'stale host material quantities');
      return {layer:i+1,materialId:l.materialId,name:l.name,function:l.function,thicknessMm:display(l.thickness*1000),grossVolumeM3:display(grossVolumeM3),deductedVolumeM3:display(deductedVolumeM3),netVolumeM3:display(netVolumeM3)};
    });
    materialSchedule={wallId:w.id,typeId:layers[0].typeId,levelId:level.id,openingIds:hosted.map(o=>o.id),
      grossAreaM2:gross,deductedAreaM2:voidArea,netAreaM2:net,displayDecimals:6,candidateOnly:true,quantityEligible:false,
      table:{id:'host-material-schedule',title:'Rough host construction layers / candidate quantities',columns:[
        {key:'layer',label:'Layer order'},{key:'materialId',label:'Material ID'},{key:'name',label:'Layer name'},{key:'function',label:'Function'},
        {key:'thicknessMm',label:'Thickness',unit:'mm'},{key:'grossVolumeM3',label:'Gross',unit:'m3'},
        {key:'deductedVolumeM3',label:'Deducted',unit:'m3'},{key:'netVolumeM3',label:'Net',unit:'m3'}],rows}};
  }
  const interfaces=layers.slice(0,-1).map(l=>l.v1M);
  const notes=[layers.length?'Rough host cut / BIM construction layer interfaces; no frame, flashing or fixing design.':'Rough host cut only; window frame, layers, flashing and fixings not specified.', 'Half-open cut convention; no construction or metering approval.'];
  const cuts=[{id:'host-window-plan-cut',title:'Window horizontal cut / rough host',kind:'geometry',units:'m',
    cut:{axes:['u','v'],fixedAxis:'z',fixedM:zCut,worldElevationM:origin[2]+zCut,solidIntervalsM:horizontal},
    lines:horizontal.flatMap(([a,b])=>[...rect(a,-T/2,b-a,T),...interfaces.map(v=>line([a,v],[b,v]))]),
    dimensions:[{a:[opening.offset,-T/2],b:[opening.offset+opening.width,-T/2],offset:-.12},{a:[0,-T/2],b:[0,T/2],offset:.12}],notes},
    {id:'host-window-vertical-cut',title:'Window vertical cut / rough host',kind:'geometry',units:'m',
    cut:{axes:['v','z'],fixedAxis:'u',fixedM:uCut,worldOriginM:origin.map((v,i)=>v+uCut*u[i]),solidIntervalsM:vertical},
    lines:vertical.flatMap(([a,b])=>[...rect(-T/2,a,T,b-a),...interfaces.map(v=>line([v,a],[v,b]))]),
    dimensions:[{a:[T/2,opening.sill],b:[T/2,opening.sill+opening.height],offset:-.12},{a:[-T/2,0],b:[T/2,0],offset:-.12}],notes}];
  if(opening.sill>1e-9)cuts[1].dimensions.push({a:[-T/2,0],b:[-T/2,opening.sill],offset:.12});
  if(layers.length)for(const cut of cuts){
    cut.cut.constructionLayers=layers;
    // Dimension the actual declared normal-direction interfaces at a real solid
    // edge of this cut, not at an opening or a fictional installed frame.
    const plan=cut.cut.fixedAxis==='z',edge=cut.cut.solidIntervalsM.at(-1)?.[1];
    need(Number.isFinite(edge),'no solid host interval for layer dimensions');
    const step=plan?Math.max(.35,L/12):Math.max(.25,H/16);
    cut.cut.layerDimensions=layers.map((l,i)=>{
      const a=plan?[edge,l.v0M]:[l.v0M,edge],b=plan?[edge,l.v1M]:[l.v1M,edge];
      const dimensionIndex=cut.dimensions.length;
      cut.dimensions.push({a,b,offset:(plan?-1:1)*step*(i+1)});
      return {dimensionIndex,layerIndex:l.index,typeId:l.typeId,materialId:l.materialId,thicknessM:l.thickness};
    });
  }
  const diagrams=[{id:'host-elevation',title:'Selected host wall / interior elevation',kind:'geometry',units:'m',lines:distinct(elevation),dimensions:dims,
    notes:['Review only. Partition edges are calculation cells, not finish joints.','Dimensions mm; local wall direction and level datum in sheet index.','No material, construction or metering approval.']},...reveals,...cuts];
  const sheets=createProductionSheets({diagrams},{projectName:project.id,discipline:'Architecture / interiors',taskId:'window-finish-'+side,revision:project.revision,inputSHA256});
  need(sheets.length===diagrams.length,'sheet coverage mismatch');
  const index={format:'tensorarchitect-window-finish-sheets/1',side,projectId:project.id,projectRevision:project.revision,
    projectSHA256:row.projectSHA256,sourceSHA256:row.sourceSHA256,coordinationSHA256:row.coordinationSHA256,inputSHA256,
    levelId:revision.levelId,roomId:revision.roomId,wallId:w.id,openingId:opening.id,frameId:revision.frameId,
    worldFrame:{originM:origin,wallDirection:u,leftNormal:normal,faceOffsetM:face},sourceUnit:'m',paperUnit:'mm',
    ...(f.hostConstruction?{hostConstruction:f.hostConstruction}:{}),
    ...(sourceReplay?{sourceReplay:{...sourceReplay,inputSHA256}}:{}),
    sheets:sheets.map((s,i)=>({id:s.id,scaleLabel:s.scaleLabel,sourceReferences:s.sourceReferences,diagram:diagrams[i]})),
    candidateOnly:true,engineeringApproved:false,readyForConstruction:false,targetClientReceivingVerified:false};
  // Keep existing geometry IDs stable; the schedule has its own page sequence.
  const prefix='room-coordination/window-finish/'+side+'-sheets';
  const files=productionSheetFiles(sheets,prefix);
  if(materialSchedule){
    const scheduleSheets=createProductionSheets({tables:[materialSchedule.table]},{projectName:project.id,discipline:'Architecture / interiors',taskId:'window-finish-'+side+'-material',revision:project.revision,inputSHA256});
    index.materialSchedule={...materialSchedule,sheets:scheduleSheets.map(s=>({id:s.id,scaleLabel:s.scaleLabel,sourceReferences:s.sourceReferences}))};
    files.push(...productionSheetFiles(scheduleSheets,prefix));
  }
  return {index,files};
}
