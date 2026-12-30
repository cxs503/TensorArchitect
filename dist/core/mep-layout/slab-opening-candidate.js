/** Explicit enlargement of one authored slab hole, isolated review model only. */
import {checkJSON,clone,plain,finite,text,hashJSON,sha256,csv} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {elementGeometry} from '../bim-geometry.js';
import {checkSlabPenetrations} from './slab-penetration.js';
import {createSlabPenetrationDrawing} from './slab-penetration-drawing.js';
const need=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
const pair=p=>JSON.stringify([p.pipeId,p.slabId]);
const xy=(p,label)=>{need(Array.isArray(p)&&p.length===2,label);return p.map(v=>finite(v,label,-10000,10000));};
// Conservative broad-phase audit: an unselected modeled service is never
// accepted as clear. Even separated bare bounds omit wrapping and allowances.
async function modeledServiceReview(project,projectSHA256,slab,selectedCheck,checks){
  const EPS=1e-8,level=project.levels.find(l=>l.id===slab.levelId),buildingId=level.buildingId;
  const levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
  const hostBoundsM={min:[...selectedCheck.outerSlabXY.min,selectedCheck.slabBottomM],max:[...selectedCheck.outerSlabXY.max,selectedCheck.slabTopM]};
  const selected=new Map(checks.filter(c=>c.slabId===slab.id).map(c=>[c.pipeId,c]));
  const objects=[];
  for(const e of project.bim.elements){
    const l=levels.get(e.levelId);
    if(!['pipe','duct','cabletray'].includes(e.category)||!['new','existing'].includes(e.phase)||l?.buildingId!==buildingId)continue;
    const common={objectId:e.id,objectSHA256:await hashJSON(e),category:e.category,levelId:e.levelId,systemId:e.systemId};
    if(selected.has(e.id)){
      objects.push({...common,status:'selected-crossing-reviewed',crossingStatus:selected.get(e.id).status,requiresReview:true});continue;
    }
    const g=e.geometry,b=buildings.get(l.buildingId);
    let bounds=null;
    if(g?.kind==='segment'&&((e.category==='pipe'&&g.section==='circle')||(['duct','cabletray'].includes(e.category)&&g.section==='rectangle'))){
      const radius=g.section==='circle'?g.diameter/2:Math.hypot(g.width,g.height)/2;
      const origin=[b.x,b.y,l.elevation];
      bounds={min:origin.map((v,i)=>v+Math.min(g.start[i],g.end[i])-radius),max:origin.map((v,i)=>v+Math.max(g.start[i],g.end[i])+radius)};
    }
    const overlaps=bounds&&bounds.min.every((v,i)=>v<=hostBoundsM.max[i]+EPS&&bounds.max[i]>=hostBoundsM.min[i]-EPS);
    objects.push({...common,status:!bounds?'unsupported-geometry':overlaps?'bare-bounds-possible-host-overlap':'bare-bounds-separated',bareConservativeBoundsM:bounds,wrappingBasis:null,requiresReview:true});
  }
  return {projectId:project.id,projectRevision:project.revision,projectSHA256,buildingId,hostId:slab.id,hostSHA256:await hashJSON(slab),units:'m',hostBoundsM,objects,unselectedCount:objects.filter(o=>o.status!=='selected-crossing-reviewed').length,completeCrossingInventoryVerified:false,engineeringApproved:false,scope:'Same-building live modeled pipes, ducts and cable trays only. Conservative bare bounds are an audit, not actual collision or clearance; wrapping, fittings, other services and physical inventory are unverified.'};
}
// Portable per-object review schedules, bound to each actual model and host.
// These are unresolved coordination records, not approvals or a complete survey.
async function serviceReviewDelivery(before,after){
  const files=[],versions=[];
  for(const [stage,audit] of [['before',before],['after',after]]){
    const columns=['projectId','projectRevision','projectSHA256','hostId','hostSHA256','objectId','objectSHA256','category','levelId','systemId','status','crossingStatus','requiresReview'];
    const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
    const content=csv([columns,...audit.objects.map(o=>columns.map(k=>safe(Object.hasOwn(o,k)?o[k]:audit[k])))]);
    const name=`slab-service-review-${stage}.csv`,digest=await sha256(content);
    files.push({name,mime:'text/csv',content,sha256:digest});
    versions.push({stage,projectId:audit.projectId,projectRevision:audit.projectRevision,projectSHA256:audit.projectSHA256,hostId:audit.hostId,hostSHA256:audit.hostSHA256,auditSHA256:await hashJSON(audit),name,sha256:digest,objectCount:audit.objects.length,unselectedCount:audit.unselectedCount});
  }
  // A host revision invalidates reuse of its prior review, even when a service
  // object and its conservative screening outcome are unchanged. This is a
  // dependency handoff, not a claim that an actual prior approval exists.
  const prior=new Map(before.objects.map(o=>[o.objectId,o]));
  need(prior.size===before.objects.length&&prior.size===after.objects.length,'Service review inventory changed during host edit');
  const snapshot=(audit,o)=>({projectRevision:audit.projectRevision,projectSHA256:audit.projectSHA256,hostSHA256:audit.hostSHA256,objectSHA256:o.objectSHA256,status:o.status,crossingStatus:o.crossingStatus??null});
  const objectTransitions=after.objects.map(o=>{
    const previous=prior.get(o.objectId);need(previous,'Service review object missing before host edit');prior.delete(o.objectId);
    return {projectId:after.projectId,buildingId:after.buildingId,hostId:after.hostId,objectId:o.objectId,category:o.category,levelId:o.levelId,systemId:o.systemId,before:snapshot(before,previous),after:snapshot(after,o),objectChanged:previous.objectSHA256!==o.objectSHA256,hostChanged:before.hostSHA256!==after.hostSHA256,outcomeChanged:previous.status!==o.status||(previous.crossingStatus??null)!==(o.crossingStatus??null),requiresReview:true,priorReviewReusable:false};
  });
  need(prior.size===0,'Service review object missing after host edit');
  const manifest={units:'m',versions,objectTransitions,completeCrossingInventoryVerified:false,engineeringApproved:false,scope:'Per-object modeled service review only; all rows require review, including selected declared crossings. Not a construction or approval record.'};
  return {manifest,manifestSHA256:await hashJSON(manifest),files};
}
export async function prepareSlabOpeningCandidate(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','crossings','edit'],'opening candidate');
  const project=normalizeBuildingProject(input.project),baseSHA256=await hashJSON(project);
  need(baseSHA256===input.expectedProjectSHA256&&baseSHA256===await hashJSON(input.project),'Current normalized project pin required');
  const edit=input.edit;plain(edit,['slabId','pipeId','holeIndex','minWorldM','maxWorldM','source'],'explicit hole edit');
  const source=text(edit.source,'candidate geometry source'),before=await checkSlabPenetrations({project,expectedProjectSHA256:baseSHA256,crossings:input.crossings});
  const selected=before.checks.find(c=>pair(c)===pair(edit));need(selected,'Explicit selected crossing required');
  const slab=project.bim.elements.find(e=>e.id===edit.slabId);need(!slab.locked,'Locked slab');
  const i=finite(edit.holeIndex,'hole index',0,31);need(Number.isInteger(i)&&i===selected.bestInstallationHoleIndex,'Selected existing best hole index required');
  const old=selected.holes[i].actualHoleXY,lo=xy(edit.minWorldM,'world min'),hi=xy(edit.maxWorldM,'world max');
  need(lo.every((v,k)=>v<=old.min[k]&&hi[k]>=old.max[k]),'Enlargement must contain old hole');
  need(lo.some((v,k)=>v<old.min[k]||hi[k]>old.max[k]),'No geometric change');
  const candidate=clone(project),target=candidate.bim.elements.find(e=>e.id===slab.id),level=project.levels.find(l=>l.id===slab.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
  const [x,y]=[lo[0]-building.x,lo[1]-building.y], [X,Y]=[hi[0]-building.x,hi[1]-building.y];
  target.geometry.holes[i]=[[x,y],[X,y],[X,Y],[x,Y]];candidate.revision++;
  const revised=normalizeBuildingProject(candidate),candidateSHA256=await hashJSON(revised);
  const nextRequest={project:revised,expectedProjectSHA256:candidateSHA256,crossings:input.crossings};
  const after=await checkSlabPenetrations(nextRequest),checked=after.checks.find(c=>pair(c)===pair(edit));
  need(checked.status==='clear-for-declared-crossing'&&checked.holes[i].installationMarginM>after.toleranceM,'Edited hole does not provide declared clearance');
  const previousVolume=elementGeometry(slab,project).quantities.netVolume,currentVolume=elementGeometry(revised.bim.elements.find(e=>e.id===slab.id),revised).quantities.netVolume;
  const oldArea=(old.max[0]-old.min[0])*(old.max[1]-old.min[1]),newArea=(hi[0]-lo[0])*(hi[1]-lo[1]);
  const quantity={slabId:slab.id,unit:'m3',beforeNetVolume:previousVolume,afterNetVolume:currentVolume,deltaNetVolume:currentVolume-previousVolume,independentDelta:-(newArea-oldArea)*slab.geometry.height};
  need(Math.abs(quantity.deltaNetVolume-quantity.independentDelta)<=1e-8*Math.max(1,Math.abs(previousVolume)),'Geometry quantity mismatch');
  const affected=[];for(const c of after.checks){const prior=before.checks.find(p=>pair(p)===pair(c));affected.push({pipeId:c.pipeId,slabId:c.slabId,before:prior.status,after:c.status,requiresReview:c.slabId===slab.id,geometryChanged:await hashJSON(c)!==await hashJSON(prior)});}
  const audit=await modeledServiceReview(revised,candidateSHA256,revised.bim.elements.find(e=>e.id===slab.id),checked,after.checks);
  const beforeAudit=await modeledServiceReview(project,baseSHA256,slab,selected,before.checks);
  const reviewDelivery=await serviceReviewDelivery(beforeAudit,audit);
  return {candidate:revised,baseSHA256,candidateSHA256,modeledServiceReview:audit,modeledServiceReviewDelivery:reviewDelivery,edit:{...edit,source},quantity,affected,beforeDrawing:await createSlabPenetrationDrawing({project,expectedProjectSHA256:baseSHA256,crossings:input.crossings}),afterDrawing:await createSlabPenetrationDrawing(nextRequest),structuralApproval:false,readyForConstruction:false,scope:'Selected existing rectangular through hole enlargement only; not a cutting instruction. Selected crossings only; all host slab structural, firestop, finish and budget dependencies require review. No rate or approval inferred.'};
}
/** Replay the current pinned input, not a caller-supplied output digest. */
export async function receiveSlabServiceReviewDelivery(raw,delivery){
  checkJSON(delivery);
  const expected=(await prepareSlabOpeningCandidate(raw)).modeledServiceReviewDelivery;
  need(await hashJSON(delivery)===await hashJSON(expected),'Slab service review delivery differs from current model replay');
  return {manifestSHA256:expected.manifestSHA256,versions:expected.manifest.versions,objectTransitions:expected.manifest.objectTransitions,technicalReplayVerified:true,engineeringApproved:false,readyForConstruction:false};
}
