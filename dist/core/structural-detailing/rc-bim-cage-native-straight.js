/** Candidate straight bars only; use native BIM and IFC without adopting the source. */
import {buildBimRcCageReference,buildBimEquipmentRcCageReference} from './rc-bim-cage-reference.js';
import {normalizeBuildingProject} from '../building-project.js';
import {bimBaseObjectRefs} from '../bim-schema.js';
import {federationObjectRefs} from '../bim-federation-schema.js';
import {applyBimCommands,bimQuantities} from '../bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../bim-exchange.js';
import {checkJSON,plain,rows,id,unique,hashJSON,csv,sha256,utf8,validTime,text} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const sub=(a,b)=>a.map((x,i)=>x-b[i]),add=(a,b)=>a.map((x,i)=>x+b[i]),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=a=>a.map(x=>x/Math.hypot(...a));
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a),Math.abs(b));
const prop=(name,value,type='text',unit='')=>({set:'TA_Reinforcement',name,value,type,unit});
export async function buildBimCageNativeStraight(raw){
 const p=plain(structuredClone(checkJSON(raw)),['cageRequest','cageReference','expectedCageManifestSHA256','materials','createdAt'],'native cage request');
 const createdAt=validTime(p.createdAt),fresh=await buildBimRcCageReference(p.cageRequest);
 if(fresh.manifestSHA256!==p.expectedCageManifestSHA256||await hashJSON(fresh)!==await hashJSON(p.cageReference))fail('Stale or changed cage reference');
 const source=normalizeBuildingProject(p.cageRequest.hoopRequest.referenceRequest.project);
 return assembleNativeStraight(p,fresh,source,createdAt);
}
/** Same current equipment gravity receipt, current cage replay and derived candidate-only native BIM. */
export async function buildBimEquipmentCageNativeStraight(gravity,raw){
 const p=plain(structuredClone(checkJSON(raw)),['cageRequest','cageReference','expectedCageManifestSHA256','materials','createdAt'],'equipment native cage request');
 const createdAt=validTime(p.createdAt),fresh=await buildBimEquipmentRcCageReference(gravity,p.cageRequest);
 if(fresh.manifestSHA256!==p.expectedCageManifestSHA256||await hashJSON(fresh)!==await hashJSON(p.cageReference))fail('Stale or changed equipment cage reference');
 const source=normalizeBuildingProject(gravity.combinationInput.cases[0].input.project);
 return assembleNativeStraight(p,fresh,source,createdAt,{gravityReportSHA256:fresh.report.gravityReportSHA256,frameReplaySHA256:fresh.report.frameReplaySHA256});
}
async function assembleNativeStraight(p,fresh,source,createdAt,context={}){
 const r=fresh.report;
 if(await hashJSON(source)!==r.projectSHA256||source.revision!==r.sourceRevision)fail('Source BIM mismatch');
 const maps=rows(p.materials,'native cage material mappings',256);unique(maps.map(m=>id(m.memberId)),'native member IDs');
 for(const m of maps){plain(m,['memberId','objectId','materialId','idPrefix','source'],'native material mapping');id(m.objectId);id(m.materialId);if(id(m.idPrefix).length>65)fail('Bar ID prefix too long');text(m.source,'material mapping source');if(!r.coverage.some(v=>v.memberId===m.memberId&&v.objectId===m.objectId))fail('Native mapping host mismatch');}
 // Keep the shared schema's global identity namespace, including suppressed derived objects.
 const reserved=new Set([source.id,source.site.id,...['buildings','levels','spaces','walls','openings','program'].flatMap(k=>source[k].map(v=>v.id)),...bimBaseObjectRefs(source,{includeSuppressed:true}).map(v=>v.id),...['materials','types','systems','elements','issues'].flatMap(k=>source.bim[k].map(v=>v.id)),...['grids','nodes','walls','openings','rooms','slabs','constraints'].flatMap(k=>(source.bim.authoring?.[k]??[]).map(v=>v.id)),...federationObjectRefs(source).map(v=>v.id)]);
 const commands=[],bars=[],coverage=[],groups=[],reconciliationRows=[],massReviewRows=[];
 for(const v of r.coverage){
  const m=maps.find(m=>m.memberId===v.memberId),row={memberId:v.memberId,objectId:v.objectId,levelId:v.levelId,status:v.status,exportedStraightCount:null,unexportedRingCount:null,nominalStraightMassKg:null,nominalUnexportedRingMassKg:null};coverage.push(row);
  if(v.status!=='nominal-cage-reference')continue;
  const g=JSON.parse(fresh.files[v.files.find(n=>n.endsWith('/geometry.json'))]),long=g.longitudinal;row.unexportedRingCount=g.transverse.rings.length;row.nominalUnexportedRingMassKg=g.transverse.hoopMassKg;
  if(!m){row.status='missing-native-material-mapping';continue;}
  const host=source.bim.elements.find(e=>e.id===v.objectId),level=source.levels.find(l=>l.id===host?.levelId),building=source.buildings.find(b=>b.id===level?.buildingId),mat=source.bim.materials.find(a=>a.id===m.materialId),hg=host?.geometry;
  if(!host||!level||!building||host.levelId!==v.levelId||!['beam','column'].includes(host.category)||host.phase==='demolished'||host.locked||level.locked||building.locked){row.status='blocked-native-host';continue;}
  // A distinct ID prefix does not authorize a second set of reinforcement on a live host.
  const existingBarIds=source.bim.elements.filter(e=>e.category==='rebar'&&e.phase!=='demolished'&&e.properties.some(p=>p.set==='TA_Reinforcement'&&p.name==='HostId'&&p.value===host.id)).map(e=>e.id).sort();
  if(existingBarIds.length){
   row.status='blocked-existing-hosted-rebar';row.existingBarIds=existingBarIds;
   // Geometry/material coincidence is review evidence, never permission to adopt existing bars.
   const origin=[building.x,building.y,level.elevation],local=mm=>sub(mm.map(t=>t/1000),origin),same=(a,b)=>a.every((t,i)=>near(t,b[i]));
   const existing=existingBarIds.map(id=>source.bim.elements.find(e=>e.id===id));
   const assignment=p.cageRequest.assignments.find(a=>a.memberId===v.memberId),materialDensityCompatible=!!mat&&near(mat.density,assignment.geometry.densityKgM3);
   const eligible=e=>materialDensityCompatible&&e.levelId===host.levelId&&e.materialId===m.materialId&&e.geometry.kind==='segment'&&e.geometry.section==='circle'&&e.geometry.wallThickness===0&&!e.geometry.transverseBores?.length;
   const edges=long.solids.map(bar=>({candidateBarId:bar.id,existingBarIds:existing.filter(e=>{if(!eligible(e))return false;const g=e.geometry,a=local(bar.startMm),b=local(bar.endMm);return near(g.diameter,bar.diameterMm/1000)&&((same(g.start,a)&&same(g.end,b))||(same(g.end,a)&&same(g.start,b)));}).map(e=>e.id)}));
   const counts=new Map();for(const edge of edges)for(const id of edge.existingBarIds)counts.set(id,(counts.get(id)??0)+1);
   const matches=edges.filter(e=>e.existingBarIds.length===1&&counts.get(e.existingBarIds[0])===1),matched=new Set(matches.map(e=>e.existingBarIds[0]));
   row.existingReconciliation={scope:'straight-geometry-material-only',materialDensityCompatible,matches,unmatchedCandidateBarIds:edges.filter(e=>!e.existingBarIds.length).map(e=>e.candidateBarId),ambiguous:edges.filter(e=>e.existingBarIds.length>0&&!matches.includes(e)),unmatchedExistingBarIds:existingBarIds.filter(id=>!counts.has(id)),unresolvedExistingBarIds:existingBarIds.filter(id=>!matched.has(id)),quantityRelease:false};
   // Measure only the explicitly hosted existing straight solid bars from their own geometry and material.
   // A known subtotal is not a whole-member quantity; missing evidence never contributes a zero mass.
   const existingBars=existing.map(e=>{
    const g=e.geometry,density=source.bim.materials.find(a=>a.id===e.materialId)?.density??null;
    const bar={existingBarId:e.id,materialId:e.materialId,densityKgM3:density,lengthM:null,diameterM:null,nominalMassKg:null,status:'unsupported-existing-geometry'};
    if(e.levelId!==host.levelId){bar.status='existing-level-mismatch';return bar;}
    if(g.kind!=='segment'||g.section!=='circle'||g.wallThickness!==0||g.transverseBores?.length)return bar;
    const length=Math.hypot(...sub(g.end,g.start));
    if(!Number.isFinite(length)||length<=0||!Number.isFinite(g.diameter)||g.diameter<=0)return bar;
    bar.lengthM=length;bar.diameterM=g.diameter;
    if(!Number.isFinite(density)||density<=0){bar.status='missing-existing-material-density';return bar;}
    bar.nominalMassKg=Math.PI*g.diameter**2/4*length*density;bar.status='nominal-measured';return bar;
   });
   const unknown=existingBars.filter(b=>b.nominalMassKg===null),known=existingBars.filter(b=>b.nominalMassKg!==null);
   const knownExistingNominalMassKg=known.length?known.reduce((sum,b)=>sum+b.nominalMassKg,0):null,candidateNominalMassKg=long.solids.reduce((sum,b)=>sum+b.massKg,0);
   // Coincident or partially overlapping coaxial existing centerlines can double-count a physical bar.
   const coincidentExisting=new Set();for(let i=0;i<existing.length;i++)for(let j=i+1;j<existing.length;j++){
    if(existingBars[i].lengthM===null||existingBars[j].lengthM===null)continue;
    const a=existing[i].geometry,b=existing[j].geometry;
    const d=unit(sub(a.end,a.start)),length=existingBars[i].lengthM,offsets=[sub(b.start,a.start),sub(b.end,a.start)];
    const t=offsets.map(q=>dot(q,d)),axisTolM=1e-8;
    const sharedLength=Math.min(length,Math.max(...t))-Math.max(0,Math.min(...t));
    const sameAxis=offsets.every(q=>Math.hypot(...cross(q,d))<=axisTolM);
    if((same(a.start,b.start)&&same(a.end,b.end))||(same(a.start,b.end)&&same(a.end,b.start))||(sameAxis&&sharedLength>axisTolM)){coincidentExisting.add(existing[i].id);coincidentExisting.add(existing[j].id);}
   }
   const ambiguousExisting=!!(coincidentExisting.size||row.existingReconciliation.ambiguous.length),existingNominalMassKg=unknown.length||ambiguousExisting?null:knownExistingNominalMassKg;
   const status=unknown.length?'blocked-existing-unknown':ambiguousExisting?'blocked-ambiguous-existing':!materialDensityCompatible?'blocked-candidate-material-density':'nominal-comparison-only';
   const nominalDeltaKg=status==='nominal-comparison-only'?candidateNominalMassKg-existingNominalMassKg:null;
   row.existingStraightMassReview={scope:'explicit-host-straight-nominal-only',status,existingBars,unknownExistingBarIds:unknown.map(b=>b.existingBarId),coincidentExistingBarIds:[...coincidentExisting].sort(),knownExistingNominalMassKg,existingNominalMassKg,candidateNominalMassKg,nominalDeltaKg,quantityRelease:false};
   massReviewRows.push([v.memberId,v.objectId,v.levelId,v.bindingSHA256,status,existingBars.length,known.length,knownExistingNominalMassKg,existingNominalMassKg,candidateNominalMassKg,nominalDeltaKg,JSON.stringify(row.existingStraightMassReview.unknownExistingBarIds),JSON.stringify(row.existingStraightMassReview.coincidentExistingBarIds),false]);
   // Review rows are actionable references, never edit commands or released quantities.
   for(const [i,edge] of edges.entries()){
    const bar=long.solids[i],status=matches.includes(edge)?'unique-match':edge.existingBarIds.length?'ambiguous-match':'unmatched-candidate';
    reconciliationRows.push([v.memberId,v.objectId,v.levelId,v.bindingSHA256,status,bar.id,JSON.stringify(edge.existingBarIds),bar.lengthMm,bar.diameterMm,bar.massKg,materialDensityCompatible,false]);
   }
   for(const existingId of row.existingReconciliation.unresolvedExistingBarIds)reconciliationRows.push([v.memberId,v.objectId,v.levelId,v.bindingSHA256,counts.has(existingId)?'ambiguous-existing':'unmatched-existing','',JSON.stringify([existingId]),null,null,null,materialDensityCompatible,false]);
   continue;
  }
  let start,end,width,height,x,y;
  if(hg.kind==='segment'&&hg.section==='rectangle'&&hg.wallThickness===0&&!hg.transverseBores?.length){
   start=hg.start;end=hg.end;width=hg.width;height=hg.height;
   const d=unit(sub(end,start));x=unit(cross(Math.abs(d[2])>.99?[0,1,0]:[0,0,1],d));y=cross(d,x);
  }else if(host.category==='column'&&hg.kind==='box'){
   const theta=hg.rotation*Math.PI/180,c=Math.cos(theta),sin=Math.sin(theta);
   x=[c,sin,0];y=[-sin,c,0];width=hg.width;height=hg.depth;
   start=[hg.x+width/2*c-height/2*sin,hg.y+width/2*sin+height/2*c,hg.z];end=add(start,[0,0,hg.height]);
  }else{row.status='blocked-native-host';continue;}
  const assignment=p.cageRequest.assignments.find(a=>a.memberId===v.memberId);
  if(!mat||!near(mat.density,assignment.geometry.densityKgM3)){row.status='blocked-material-density';continue;}
  const origin=[building.x,building.y,level.elevation],a=add(start,origin),b=add(end,origin),length=Math.hypot(...sub(b,a)),local=mm=>sub(mm.map(t=>t/1000),origin);
  const matches=(mm,p)=>mm.every((t,i)=>near(t/1000,p[i]));
  const forward=matches(long.originMm,a)&&matches(long.endMm,b),reverse=matches(long.originMm,b)&&matches(long.endMm,a);
  if(!forward&&!reverse){row.status='blocked-host-axis';continue;}
  const axisStart=forward?start:end,z=unit(sub(forward?end:start,axisStart));
  const candidates=[];let valid=true;
  for(const [i,bar] of long.solids.entries()){
   const start=local(bar.startMm),end=local(bar.endMm),diameter=bar.diameterMm/1000,delta=sub(end,start),L=Math.hypot(...delta),s=sub(start,axisStart),e=sub(end,axisStart);
   if(!near(dot(delta,z),L)||!near(L,bar.lengthMm/1000)||[s,e].some(q=>dot(q,z)<-1e-8||dot(q,z)>length+1e-8||Math.abs(dot(q,x))+diameter/2>width/2+1e-8||Math.abs(dot(q,y))+diameter/2>height/2+1e-8)){valid=false;break;}
   const barId=m.idPrefix+'-'+String(i+1).padStart(3,'0'),volumeM3=Math.PI*diameter**2/4*L,massKg=volumeM3*mat.density;
   if(!near(massKg,bar.massKg))fail('Native nominal mass mismatch');
   const properties=[prop('HostId',host.id),prop('SourceProjectSHA256',r.projectSHA256),prop('CageBindingSHA256',v.bindingSHA256),prop('CandidateBarId',bar.id),prop('LayoutSource',m.source),prop('Shape','straight'),prop('EngineeringApproved',false,'boolean'),prop('QuantityEligible',false,'boolean')];
   candidates.push({command:{op:'add',collection:'elements',value:{id:barId,name:barId,category:'rebar',levelId:host.levelId,typeId:null,materialId:mat.id,systemId:null,phase:'new',locked:false,description:'Unapproved straight candidate only; rings, anchorage and code design excluded.',classification:null,properties,geometry:{kind:'segment',start,end,section:'circle',diameter,wallThickness:0}}},bar:{id:barId,memberId:v.memberId,objectId:v.objectId,candidateBarId:bar.id,lengthM:L,diameterM:diameter,volumeM3,massKg,bindingSHA256:v.bindingSHA256}});
  }
  if(!valid){row.status='blocked-host-containment';continue;}
  groups.push({row,candidates});
 }
 // All colliding candidate groups are refused; iteration order never grants an ID to a winner.
 const counts=new Map();for(const {candidates} of groups)for(const {bar} of candidates)counts.set(bar.id,(counts.get(bar.id)??0)+1);
 for(const {row,candidates} of groups){
  const conflicts=candidates.map(c=>c.bar.id).filter(id=>reserved.has(id)||counts.get(id)>1);
  if(conflicts.length){row.status='blocked-native-id-conflict';row.conflictingBarIds=conflicts.sort();continue;}
  commands.push(...candidates.map(c=>c.command));bars.push(...candidates.map(c=>c.bar));Object.assign(row,{status:'straight-candidates-only',exportedStraightCount:candidates.length,nominalStraightMassKg:candidates.reduce((s,c)=>s+c.bar.massKg,0)});
 }
 const report={format:'tensorarchitect-bim-cage-native-straight',schemaVersion:1,projectSHA256:r.projectSHA256,sourceRevision:r.sourceRevision,cageManifestSHA256:fresh.manifestSHA256,...context,coverage,bars,generatedProjectSHA256:null,quantityRelease:false,engineeringApproved:false,readyForConstruction:false,limitations:['Only native straight bars in a derived candidate model. All rings remain unexported, uncomputed members unknown. No anchorage, full member design or arbitrary third-party IFC edit import.']};
 const files={};
 if(commands.length){
  const generated=applyBimCommands(source,commands,{expectedRevision:source.revision}),quantities=bimQuantities(generated,{objectIds:bars.map(b=>b.id)});
  if(quantities.rows.length!==bars.length||quantities.rows.some(q=>q.quantityEligible!==false)||quantities.totals.physicalCount!==0||quantities.totals.knownMass!==0)fail('Candidate quantity isolation failed');
  for(const q of quantities.rows){const b=bars.find(b=>b.id===q.id);if(!near(q.length,b.lengthM)||!near(q.netVolume,b.volumeM3))fail('Native quantity mismatch');}
  const ifc=exportBIMIFC(generated,{createdAt}),read=importBIMIFC(ifc);if(read.validation.status!=='passed'||await hashJSON(read.project)!==await hashJSON(generated))fail('Native IFC roundtrip failed');
  report.generatedProjectSHA256=await hashJSON(generated);files['candidate-model.json']=JSON.stringify(generated)+'\n';files['candidate-model.ifc']=ifc;
 }
 files['native-straight-report.json']=JSON.stringify(report,null,2)+'\n';files['native-straight-coverage.csv']=csv([['memberId','objectId','levelId','status','exportedStraightCount','unexportedRingCount','nominalStraightMassKg','nominalUnexportedRingMassKg'],...coverage.map(v=>[v.memberId,v.objectId,v.levelId,v.status,v.exportedStraightCount,v.unexportedRingCount,v.nominalStraightMassKg,v.nominalUnexportedRingMassKg])]);
 if(reconciliationRows.length)files['native-straight-reconciliation.csv']=csv([['memberId','objectId','levelId','bindingSHA256','reviewStatus','candidateBarId','existingBarIdsJSON','candidateLengthMm','candidateDiameterMm','candidateNominalMassKg','materialDensityCompatible','quantityRelease'],...reconciliationRows]);
 if(massReviewRows.length)files['native-straight-mass-review.csv']=csv([['memberId','objectId','levelId','bindingSHA256','reviewStatus','existingBarCount','measuredExistingBarCount','knownExistingNominalMassKg','existingNominalMassKg','candidateNominalMassKg','nominalDeltaKg','unknownExistingBarIdsJSON','coincidentExistingBarIdsJSON','quantityRelease'],...massReviewRows]);
 const manifest={reportSHA256:await hashJSON(report),files:await Promise.all(Object.entries(files).map(async([name,content])=>({name,sha256:await sha256(content),bytes:utf8.encode(content).length}))),quantityRelease:false};
 return {report,manifest,manifestSHA256:await hashJSON(manifest),files};
}

/** Verify the saved derived native model and IFC by current-source replay.
 * Edited candidates are not silently accepted as a new design or released quantities. */
export async function verifyBimCageNativeStraight(raw,pkg,expectedManifestSHA256){
 const saved=plain(structuredClone(checkJSON(pkg,{maxBytes:160*1024*1024})),['report','manifest','manifestSHA256','files'],'native straight package');
 if(typeof expectedManifestSHA256!=='string'||!/^[a-f0-9]{64}$/.test(expectedManifestSHA256)||saved.manifestSHA256!==expectedManifestSHA256||await hashJSON(saved.manifest)!==expectedManifestSHA256||await hashJSON(saved.report)!==saved.manifest.reportSHA256)fail('Stale or changed native straight manifest');
 const fresh=await buildBimCageNativeStraight(raw);
 if(fresh.manifestSHA256!==expectedManifestSHA256)fail('Stale or changed native straight replay');
 const names=Object.keys(fresh.files).sort();
 if(!saved.files||typeof saved.files!=='object'||Array.isArray(saved.files)||Object.keys(saved.files).length!==names.length||names.some(n=>!Object.hasOwn(saved.files,n)||saved.files[n]!==fresh.files[n]))fail('Native straight reference file mismatch');
 return {projectSHA256:fresh.report.projectSHA256,sourceRevision:fresh.report.sourceRevision,cageManifestSHA256:fresh.report.cageManifestSHA256,manifestSHA256:fresh.manifestSHA256,generatedProjectSHA256:fresh.report.generatedProjectSHA256,fileCount:names.length,exportedStraightCount:fresh.report.bars.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}

/** Rebuild the current candidate package and compare all original bytes; never adopt edits. */
export async function verifyBimEquipmentCageNativeStraight(gravity,raw,pkg,expectedManifestSHA256){
 const saved=plain(structuredClone(checkJSON(pkg,{maxBytes:160*1024*1024})),['report','manifest','manifestSHA256','files'],'equipment native straight package');
 if(typeof expectedManifestSHA256!=='string'||!/^[a-f0-9]{64}$/.test(expectedManifestSHA256)||saved.manifestSHA256!==expectedManifestSHA256||await hashJSON(saved.manifest)!==expectedManifestSHA256||await hashJSON(saved.report)!==saved.manifest.reportSHA256)fail('Stale or changed equipment native straight manifest');
 const fresh=await buildBimEquipmentCageNativeStraight(gravity,raw);
 if(fresh.manifestSHA256!==expectedManifestSHA256)fail('Stale or changed equipment native straight replay');
 const names=Object.keys(fresh.files);
 if(!saved.files||typeof saved.files!=='object'||Array.isArray(saved.files)||Object.keys(saved.files).length!==names.length||names.some(n=>!Object.hasOwn(saved.files,n)||saved.files[n]!==fresh.files[n]))fail('Equipment native straight reference file mismatch');
 return {projectSHA256:fresh.report.projectSHA256,sourceRevision:fresh.report.sourceRevision,gravityReportSHA256:fresh.report.gravityReportSHA256,manifestSHA256:fresh.manifestSHA256,generatedProjectSHA256:fresh.report.generatedProjectSHA256,exportedStraightCount:fresh.report.bars.length,engineeringApproved:false,readyForConstruction:false,quantityRelease:false};
}
