/** Independent readback of the #477 nominal cage reference subset.
 * The trusted current receipt and manifest digest must come from the issuing task.
 * This is neither a general DXF importer nor external CAD edit/save acceptance. */
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {hashJSON,sha256,utf8,validateFileNames,checkJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const coord=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-6;
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const point=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>coord(v,b[i]));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const noApproval=o=>o?.engineeringApproved===false&&o.readyForConstruction===false;
const sum=(a,k)=>a.reduce((s,v)=>s+v[k],0);

function readReferenceDXF(content){
 if(typeof content!=='string'||content.length>8*1024*1024)fail('DXF size/type');
 const lines=content.replace(/\r\n/g,'\n').split('\n');
 if(lines.at(-1)==='')lines.pop();
 if(lines.length%2)fail('DXF incomplete group pair');
 const pairs=[];
 for(let i=0;i<lines.length;i+=2){
  if(!/^\s*\d+\s*$/.test(lines[i]))fail('DXF group code');
  pairs.push([Number(lines[i]),lines[i+1]]);
 }
 let header=0,units=0,sections=0,section=null,eof=false,entity=null;
 const entities=[];
 const flush=()=>{
  if(!entity)return;
  const {kind,fields:f}=entity;
  const take=k=>{if(!f.has(k))fail('Missing DXF group '+k);return f.get(k);};
  const num=k=>{const v=take(k);if(!v.trim()||!Number.isFinite(Number(v)))fail('DXF numeric group');return Number(v);};
  const layer=take(8);
  if(num(30)!==0)fail('Nonplanar reference DXF');
  const p=[num(10),num(20)];
  let out,allowed;
  if(kind==='LINE'){
   if(num(31)!==0||layer!=='TA_GEOMETRY')fail('Reference line layer/plane');
   out={kind,p,q:[num(11),num(21)]};allowed=[8,10,20,30,11,21,31];
  }else if(kind==='CIRCLE'){
   const radius=num(40);if(!(radius>0)||layer!=='TA_GEOMETRY')fail('Reference circle radius/layer');
   out={kind,p,radius};allowed=[8,10,20,30,40];
  }else if(kind==='TEXT'){
   const size=num(40);if(!(size>0)||layer!=='TA_NOTE'||take(7)!=='noto-sans-sc')fail('Reference note layer/style');
   out={kind,p,size,value:take(1)};allowed=[8,10,20,30,40,1,7];
  }else fail('Unsupported reference DXF entity '+kind);
  if([...f.keys()].some(k=>!allowed.includes(k)))fail('Unexpected DXF entity group');
  entities.push(out);entity=null;
 };
 for(let i=0;i<pairs.length;i++){
  const [k,v]=pairs[i];
  if(eof)fail('Data after DXF EOF');
  if(k===0&&v==='SECTION'){
   if(section!==null||pairs[i+1]?.[0]!==2)fail('DXF section');
   section=pairs[++i][1];
   if(section==='HEADER')header++;
   if(section==='ENTITIES')sections++;
   continue;
  }
  if(k===0&&v==='ENDSEC'){
   if(section===null)fail('DXF section close');
   if(section==='ENTITIES')flush();section=null;continue;
  }
  if(k===0&&v==='EOF'){if(section!==null)fail('Unclosed DXF section');eof=true;continue;}
  if(section==='HEADER'&&k===9&&v==='$INSUNITS'){
   if(pairs[i+1]?.[0]!==70||Number(pairs[i+1][1])!==4)fail('DXF units must be mm');
   units++;
  }
  if(section==='ENTITIES'){
   if(k===0){flush();entity={kind:v,fields:new Map()};}
   else{
    if(!entity||entity.fields.has(k))fail('Unexpected or duplicate DXF group');
    entity.fields.set(k,v);
   }
  }else if(section===null)fail('DXF group outside section');
 }
 if(!eof||header!==1||units!==1||sections!==1)fail('Incomplete DXF header/entities/EOF');
 return entities;
}
function matchEntities(actual,expected,label){
 if(actual.length!==expected.length)fail(label+' entity count mismatch');
 const eq=(a,b)=>a.kind===b.kind&&(a.kind==='LINE'?
  ((point(a.p,b.p)&&point(a.q,b.q))||(point(a.p,b.q)&&point(a.q,b.p))):
  point(a.p,b.p)&&(a.kind==='CIRCLE'?coord(a.radius,b.radius):coord(a.size,b.size)&&a.value===b.value));
 const remaining=actual.slice();
 for(const e of expected){
  const i=remaining.findIndex(a=>eq(a,e));
  if(i<0)fail(label+' geometry/note mismatch');
  remaining.splice(i,1);
 }
}
export function verifyCageReferenceDrawings(geometry,sectionDxf,elevationDxf,bindingSHA256){
 const g=geometry?.longitudinal,c=geometry?.transverse;
 if(geometry?.units!=='mm'||!noApproval(geometry)||!noApproval(g)||!noApproval(c)||
    g.units!=='mm'||g.hostId!==c.hostId||c.status!=='nominal-cage-geometry-candidate'||
    !g.solids?.length||!c.rings?.length||!digest(bindingSHA256))fail('Expected bound nominal cage geometry');
 const w=g.widthMm/2,h=g.heightMm/2,L=g.lengthMm;
 if(![w,h,L].every(v=>Number.isFinite(v)&&v>0))fail('Invalid host dimensions');
 const project=p=>{
  if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))fail('Invalid world coordinate');
  return ['x','y','z'].map(k=>p.reduce((n,v,i)=>n+(v-g.originMm[i])*g.axes[k][i],0));
 };
 const section=[],elevation=[];
 const line=(a,p,q)=>a.push({kind:'LINE',p,q});
 const box=(a,x,y,X,Y)=>{
  const p=[[x,y],[X,y],[X,Y],[x,Y]];
  for(let i=0;i<4;i++)line(a,p[i],p[(i+1)%4]);
 };
 const note=(a,value,p,size=8)=>a.push({kind:'TEXT',p,size,value});
 box(section,-w,-h,w,h);box(elevation,0,-h,L,h);
 const binding='BINDING SHA256 '+bindingSHA256;
 note(section,'REFERENCE ONLY - NOT FOR CONSTRUCTION',[-w,h+45]);
 note(section,'LOCAL SECTION - HOOP CENTRELINE 1:1 mm',[-w,h+30]);
 note(section,binding,[-w,h+15],5);
 note(elevation,'REFERENCE ONLY - NOT FOR CONSTRUCTION',[0,h+45]);
 note(elevation,'LOCAL ELEVATION - BAR AND HOOP CENTRELINES 1:1 mm',[0,h+30]);
 note(elevation,binding,[0,h+15],5);
 for(const b of g.solids){
  const p=project(b.startMm),q=project(b.endMm);
  if(!point(p.slice(0,2),[b.xMm,b.yMm])||!point(q.slice(0,2),[b.xMm,b.yMm])||
     !coord(q[2]-p[2],b.lengthMm)||!coord(p[2],g.startCoverMm)||!coord(q[2],L-g.endCoverMm)||
     !(b.diameterMm>0))fail('Bar world/local mismatch');
  section.push({kind:'CIRCLE',p:p.slice(0,2),radius:b.diameterMm/2});
  line(elevation,[p[2],p[1]],[q[2],q[1]]);
 }
 if(c.layout?.stationsUm?.length!==c.rings.length||c.schedule?.length!==c.rings.length)fail('Hoop coverage mismatch');
 let first;
 for(const [i,r] of c.rings.entries()){
  const xy=r.centerlineMm.map(project);
  if(xy.length<4||!coord(r.stationMm,c.layout.stationsUm[i]/1000)||r.stationMm<0||r.stationMm>L||
     (i>0&&r.stationMm<=c.rings[i-1].stationMm)||xy.some(p=>!coord(p[2],r.stationMm)))fail('Hoop world station mismatch');
  const p=xy.map(v=>v.slice(0,2));
  if(!first){first=p;for(let j=0;j<p.length;j++)line(section,p[j],p[(j+1)%p.length]);}
  else if(p.length!==first.length||p.some((v,j)=>!point(v,first[j])))fail('Hoop cross-section mismatch');
  const row=c.schedule[i];
  for(const k of ['id','stationMm','diameterMm','nominalLengthMm','nominalMassKg'])if(row[k]!==r[k])fail('Hoop geometry/schedule mismatch');
  line(elevation,[r.stationMm,Math.min(...p.map(v=>v[1]))],[r.stationMm,Math.max(...p.map(v=>v[1]))]);
 }
 matchEntities(readReferenceDXF(sectionDxf),section,'Section DXF');
 matchEntities(readReferenceDXF(elevationDxf),elevation,'Elevation DXF');
 return {sectionEntities:section.length,elevationEntities:elevation.length,barCount:g.solids.length,hoopCount:c.rings.length};
}
function verifyTable(content,expected,label){
 if(typeof content!=='string'||!content.startsWith('\ufeff')||!content.endsWith('\r\n'))fail(label+' CSV framing');
 const lines=content.slice(1,-2).split('\r\n');
 if(lines.length!==expected.length)fail(label+' row count');
 for(const [i,line] of lines.entries()){
  if(!/^"(?:[^"]|"")*"(?:,"(?:[^"]|"")*")*$/.test(line))fail(label+' CSV quoting');
  const fields=[...line.matchAll(/"((?:[^"]|"")*)"/g)].map(m=>m[1].replace(/""/g,'"'));
  if(!equal(fields,expected[i].map(v=>String(v??''))))fail(label+' row mismatch '+(i+1));
 }
}
export async function verifyReviewedCagePackage(pkg,expected){
 if(!digest(expected?.manifestSHA256)||!digest(expected?.hoopReceiptSHA256))fail('Trusted current manifest and hoop receipt required');
 // Snapshot the trusted digests and the same input revision before any await.
 // File records contain primitive metadata and immutable text: copy the records
 // without duplicating their potentially large strings or changing the byte budget.
 expected={manifestSHA256:expected.manifestSHA256,hoopReceiptSHA256:expected.hoopReceiptSHA256};
 const {manifest:incomingManifest,report:incomingReport,files:incomingFiles}=pkg??{};
 if(!Array.isArray(incomingFiles)||incomingFiles.length>1284)fail('Cage file coverage mismatch');
 checkJSON(incomingManifest);checkJSON(incomingReport);
 const manifest=structuredClone(incomingManifest),report=structuredClone(incomingReport);
 const files=incomingFiles.map(f=>({name:f?.name,content:f?.content,bytes:f?.bytes,sha256:f?.sha256}));
 const manifestSHA256=pkg.manifestSHA256;
 if(!noApproval(manifest)||!noApproval(report)||manifest.quantityRelease!==false||report.quantityRelease!==false||
    report.reviewOnly!==true||report.wholeBuildingVerified!==false)fail('Reference-only flags required');
 if(manifestSHA256!==expected.manifestSHA256||await hashJSON(manifest)!==expected.manifestSHA256||
    manifest.hoopReceiptSHA256!==expected.hoopReceiptSHA256||report.hoopReceiptSHA256!==expected.hoopReceiptSHA256||
    await hashJSON(report)!==manifest.reportSHA256)fail('Stale or mismatched cage manifest/receipt');
 if(!Array.isArray(files)||!Array.isArray(manifest.files)||files.length!==manifest.files.length||files.length>1284)fail('Cage file coverage mismatch');
 validateFileNames(files);validateFileNames(manifest.files);
 const byName=new Map(files.map(f=>[f.name,f]));let bytes=0;
 for(const m of manifest.files){
  const f=byName.get(m.name);
  if(!f||typeof f.content!=='string'||!digest(m.sha256)||f.sha256!==m.sha256)fail('Missing/mismatched cage file '+m.name);
  const n=utf8.encode(f.content).length;bytes+=n;
  if(bytes>64*1024*1024||n!==m.bytes||n!==f.bytes||await sha256(f.content)!==m.sha256)fail('Cage file bytes/digest mismatch '+m.name);
 }
 const consumed=new Set(),get=name=>{
  if(!byName.has(name)||consumed.has(name))fail('Missing/duplicate required file '+name);
  consumed.add(name);return byName.get(name).content;
 };
 if(await hashJSON(JSON.parse(get('coverage.json')))!==manifest.reportSHA256)fail('Coverage report mismatch');
 get('actions.csv');get('nominal-hoops.csv');
 if(!Array.isArray(report.coverage)||report.coverage.length>256||new Set(report.coverage.map(r=>r.memberId)).size!==report.coverage.length)fail('Invalid host coverage');
 verifyTable(get('coverage.csv'),[['memberId','objectId','status','barCount','hoopCount','nominalMassKg','bindingSHA256'],...report.coverage.map(r=>[r.memberId,r.objectId,r.status,r.barCount,r.hoopCount,r.nominalMassKg,r.bindingSHA256??''])],'Coverage');
 let nominalMassKg=0;const received=[];
 for(const [i,row] of report.coverage.entries()){
  if(row.status!=='nominal-cage-reference'){
   if(!equal(row.fileNames,[])||row.barCount!==0||row.hoopCount!==0||row.nominalMassKg!==null)fail('Blocked host has nominal files/quantity');
   continue;
  }
  const prefix='members/member-'+String(i+1).padStart(4,'0')+'/';
  const names=['section.dxf','elevation.dxf','geometry.json','calculation.json','schedule.csv'].map(n=>prefix+n);
  if(!equal(row.fileNames,names))fail('Host file mapping mismatch');
  const [section,elevation,geoText,calcText,schedule]=names.map(get);
  const geometry=JSON.parse(geoText),calc=JSON.parse(calcText),g=geometry.longitudinal,c=geometry.transverse,b=calc.binding;
  if(!noApproval(calc)||!digest(row.bindingSHA256)||calc.bindingSHA256!==row.bindingSHA256||
     await hashJSON(b)!==row.bindingSHA256||b.hoopReceiptSHA256!==expected.hoopReceiptSHA256||
     b.memberId!==row.memberId||b.objectId!==row.objectId||b.sectionSHA256!==row.sectionSHA256||
     g.hostId!==row.objectId||await hashJSON(geometry)!==b.geometrySHA256)fail('Host calculation/geometry binding mismatch');
  const metrics=verifyCageReferenceDrawings(geometry,section,elevation,row.bindingSHA256);
  if(metrics.barCount!==row.barCount||metrics.hoopCount!==row.hoopCount)fail('Host quantity coverage mismatch');
  const gm=sum(g.solids,'massKg'),cm=sum(c.rings,'nominalMassKg');
  if(!near(gm,g.totalMassKg)||!near(cm,c.hoopMassKg)||!near(gm,calc.nominalLongitudinalMassKg)||
     !near(cm,calc.nominalHoopMassKg)||!near(gm+cm,row.nominalMassKg))fail('Host nominal mass mismatch');
  verifyTable(schedule,[['id','kind','stationMm','diameterMm','nominalLengthMm','nominalMassKg','bindingSHA256'],
   ...g.solids.map(v=>[v.id,'straight','',v.diameterMm,v.lengthMm,v.massKg,row.bindingSHA256]),
   ...c.rings.map(v=>[v.id,'ideal-ring',v.stationMm,v.diameterMm,v.nominalLengthMm,v.nominalMassKg,row.bindingSHA256])],'Host schedule');
  nominalMassKg+=gm+cm;received.push({memberId:row.memberId,objectId:row.objectId,...metrics,nominalMassKg:gm+cm});
 }
 if(consumed.size!==files.length||!near(nominalMassKg,report.nominalMassKg))fail('Package file/mass coverage mismatch');
 return {status:'nominal-reference-readback',manifestSHA256:expected.manifestSHA256,hoopReceiptSHA256:expected.hoopReceiptSHA256,
  received,unreceivedCount:report.coverage.length-received.length,nominalMassKg,bytes,engineeringApproved:false,
  readyForConstruction:false,quantityRelease:false,externalCadEditSaveVerified:false};
}

/** Explicit one-bar centre edit in the original reference DXF subset. The
 * returned intent is never an approved reinforcement or a new BIM revision. */
export function deriveCageReferenceBarMove(geometry,sectionDxf,elevationDxf,editedSectionDxf,bindingSHA256,barId){
 verifyCageReferenceDrawings(geometry,sectionDxf,elevationDxf,bindingSHA256);
 const g=geometry.longitudinal,bar=g.solids.find(b=>b.id===barId);
 if(!bar||g.solids.filter(b=>b.id===barId).length!==1)fail('Explicit unique bar identity required');
 const original=readReferenceDXF(sectionDxf),edited=readReferenceDXF(editedSectionDxf);
 const target=original.filter(e=>e.kind==='CIRCLE'&&point(e.p,[bar.xMm,bar.yMm])&&coord(e.radius,bar.diameterMm/2));
 if(target.length!==1||original.length!==edited.length)fail('Ambiguous bar or changed entity count');
 const matches=(a,b)=>a.kind===b.kind&&(a.kind==='LINE'?
 ((point(a.p,b.p)&&point(a.q,b.q))||(point(a.p,b.q)&&point(a.q,b.p))):
 point(a.p,b.p)&&(a.kind==='CIRCLE'?coord(a.radius,b.radius):coord(a.size,b.size)&&a.value===b.value));
 const remainder=edited.slice();
 for(const e of original){
  if(e===target[0])continue;
  const i=remainder.findIndex(v=>matches(v,e));
  if(i<0)fail('Edit changes another entity');
  remainder.splice(i,1);
 }
 const next=remainder[0];
 if(remainder.length!==1||next.kind!=='CIRCLE'||!coord(next.radius,target[0].radius)||point(next.p,target[0].p))fail('Only a single explicit bar centre move is supported');
 if(g.solids.some(b=>b.id!==barId&&point(next.p,[b.xMm,b.yMm])))fail('Overlapping bar identity');
 return {barId,fromMm:[bar.xMm,bar.yMm],toMm:next.p,diameterMm:bar.diameterMm};
}

/** Consume current trusted cage receipt; return revised RC patch and matching
 * explicit cage assignment. Reissue RC and hoop reviews before rebuilding. */
export async function proposeReviewedCageSectionEdit(pkg,expected,member,assignment,edit){
 for(const v of [member,assignment,edit])checkJSON(v);
 if(typeof edit.editedSectionDxf!=='string'||edit.editedSectionDxf.length>8*1024*1024||
    !Array.isArray(pkg?.files)||pkg.files.length>1284)fail('Invalid bounded edit input');
 [member,assignment,edit]=[member,assignment,edit].map(v=>structuredClone(v));
 expected={manifestSHA256:expected?.manifestSHA256,hoopReceiptSHA256:expected?.hoopReceiptSHA256};
 // Capture the exact input revision before receiving awaits.
 pkg={manifest:structuredClone(pkg.manifest),report:structuredClone(pkg.report),manifestSHA256:pkg.manifestSHA256,
      files:pkg.files.map(f=>({name:f.name,content:f.content,bytes:f.bytes,sha256:f.sha256}))};
 await verifyReviewedCagePackage(pkg,expected);
 const row=pkg.report.coverage.find(r=>r.memberId===member.memberId);
 if(!row||row.status!=='nominal-cage-reference'||row.objectId!==member.objectId||
    assignment.memberId!==row.memberId||assignment.objectId!==row.objectId||
    assignment.sectionSHA256!==row.sectionSHA256||await hashJSON(member.section)!==row.sectionSHA256)fail('Stale member or assignment identity');
 const get=s=>pkg.files.find(f=>row.fileNames.includes(f.name)&&f.name.endsWith('/'+s)).content;
 const geometry=JSON.parse(get('geometry.json')),calc=JSON.parse(get('calculation.json'));
 if(await hashJSON(assignment)!==calc.binding.assignmentSHA256)fail('Stale cage assignment');
 const delta=deriveCageReferenceBarMove(geometry,get('section.dxf'),get('elevation.dxf'),edit.editedSectionDxf,row.bindingSHA256,edit.barId);
 const p=member.section.patches.filter(v=>v.id===delta.barId),b=assignment.bars.filter(v=>v.id===delta.barId);
 if(p.length!==1||b.length!==1||!point([p[0].xMm,p[0].yMm],delta.fromMm)||
    !point([b[0].xMm,b[0].yMm],delta.fromMm)||!coord(b[0].diameterMm,delta.diameterMm)||
    !near(p[0].widthMm,p[0].depthMm)||!near(p[0].widthMm*p[0].depthMm,Math.PI*delta.diameterMm**2/4))fail('Bar differs from analyzed patch');
 for(const v of [p[0],b[0]])[v.xMm,v.yMm]=delta.toMm;
 const g=geometry.longitudinal;
 const trial=createRcLongitudinalBarSolids({...assignment.geometry,hostId:row.objectId,originMm:g.originMm,endMm:g.endMm,
 sectionX:g.axes.x,widthMm:member.section.widthMm,heightMm:member.section.depthMm,bars:assignment.bars});
 assignment.sectionSHA256=await hashJSON(member.section);
 if(assignment.sectionSHA256===row.sectionSHA256)fail('Section revision unchanged');
 return {status:'section-edit-proposal-reanalysis-required',member,assignment,delta,
  oldSectionSHA256:row.sectionSHA256,newSectionSHA256:assignment.sectionSHA256,oldManifestSHA256:expected.manifestSHA256,
  oldHoopReceiptSHA256:expected.hoopReceiptSHA256,editedSectionSHA256:await sha256(edit.editedSectionDxf),
  trialLongitudinalGeometry:trial,requiresFreshRcReplay:true,requiresFreshHoopReview:true,
  requiresCageClearanceReview:true,modelRevisionUpdated:false,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Rebuild a single explicit section edit on the same BIM and load basis.
 * The caller supplies freshly reviewed RC and hoop receipt digests; this
 * function never creates an approval or adopts a model revision.
 * A blocked candidate is returned with its actual coverage, not zero demand.
 */
export async function rebuildReviewedCageSectionEdit(pkg,expected,workspace,review,conditions,geometrySources,members,assignment,edit,freshHoopReview,freshCageReview){
 for(const v of [workspace,review,conditions,geometrySources,members,assignment,edit,freshHoopReview,freshCageReview])checkJSON(v);
 [workspace,review,conditions,geometrySources,members,assignment,edit,freshHoopReview,freshCageReview]=
  [workspace,review,conditions,geometrySources,members,assignment,edit,freshHoopReview,freshCageReview].map(v=>structuredClone(v));
 expected={manifestSHA256:expected?.manifestSHA256,hoopReceiptSHA256:expected?.hoopReceiptSHA256};
 const old=structuredClone(pkg.report);
 if(!Array.isArray(members)||members.length!==old.coverage.length||new Set(members.map(m=>m.memberId)).size!==members.length)fail('Complete original member mapping required');
 const member=members.find(m=>m.memberId===assignment.memberId);
 if(!member)fail('Missing original edited member');
 const proposal=await proposeReviewedCageSectionEdit(pkg,expected,member,assignment,edit);
 for(const m of members){
  const row=old.coverage.find(r=>r.memberId===m.memberId);
  if(!row||row.objectId!==m.objectId||await hashJSON(m.section)!==row.sectionSHA256)fail('Original member mapping differs from received package');
 }
 if(!digest(freshCageReview.expectedReceiptSHA256)||freshCageReview.expectedReceiptSHA256===expected.hoopReceiptSHA256)fail('Fresh reviewed hoop receipt required after edit');
 const replacement=freshCageReview.assignments?.filter(a=>a.memberId===member.memberId)??[];
 if(replacement.length!==1||await hashJSON(replacement[0])!==await hashJSON(proposal.assignment))fail('Fresh cage assignment must match explicit section edit');
 const nextMembers=members.map(m=>m.memberId===member.memberId?proposal.member:m);
 const {buildReviewedFloorCoupledCagePackage}=await import('./rc-reviewed-hoop-cage-package.js');
 const next=await buildReviewedFloorCoupledCagePackage(workspace,review,conditions,geometrySources,nextMembers,freshHoopReview,freshCageReview);
 if(next.report.projectId!==old.projectId||next.report.sourceRevision!==old.sourceRevision||
    next.report.projectSHA256!==old.projectSHA256||next.report.combinationResultSHA256!==old.combinationResultSHA256)fail('Section edit rebuild requires the original BIM and combination basis');
 if(next.manifestSHA256===expected.manifestSHA256||next.report.hoopReceiptSHA256===expected.hoopReceiptSHA256)fail('Old result cannot receive edited section');
 const received=await verifyReviewedCagePackage(next,{manifestSHA256:next.manifestSHA256,hoopReceiptSHA256:freshCageReview.expectedReceiptSHA256});
 const row=next.report.coverage.find(r=>r.memberId===member.memberId);
 if(!row||row.sectionSHA256!==proposal.newSectionSHA256)fail('Edited section missing from rebuilt coverage');
 const lostHostIds=old.coverage.filter(r=>r.status==='nominal-cage-reference'&&!received.received.some(v=>v.memberId===r.memberId)).map(r=>r.memberId);
 return {status:row.status==='nominal-cage-reference'&&!lostHostIds.length?'section-edit-rebuilt-reference':'section-edit-rebuild-blocked',
  proposal,package:next,received,lostHostIds,modelRevisionUpdated:false,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
