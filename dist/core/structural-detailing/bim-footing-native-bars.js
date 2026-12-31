/** WP-011: review-only native footing bars from the current, recomputed screened reference. */
import {normalizeBuildingProject} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {checkJSON,plain,rows,id,text,unique,hashJSON,sha256,utf8} from '../production-data.js';
import {buildBimFootingScreenedReference,buildBimFootingScreenedReferenceFromFreshCombination} from './bim-footing-screened-reference.js';

export function checkedFootingBar(bar,bounds,origin,rho){
 const reject=()=>{throw new RangeError('Invalid footing bar geometry or nominal mass');};
 const vec=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
 const {startM:s,endM:e,diameterMm:d,axis}=bar;
 if(!vec(s)||!vec(e)||!vec(origin)||!vec(bounds.min)||!vec(bounds.max)||!bounds.min.every((x,i)=>x<bounds.max[i])||!Number.isFinite(d)||d<1||d>100||!Number.isFinite(rho)||rho<=0||!['X','Y'].includes(axis))reject();
 const j=axis==='X'?0:1,L=e[j]-s[j],radius=d/2000;
 if(!(L>0)||e.some((x,i)=>i!==j&&Math.abs(x-s[i])>1e-9))reject();
 const lengthM=Math.hypot(...e.map((x,i)=>x-s[i])),volumeM3=Math.PI*radius*radius*lengthM,massKg=volumeM3*rho;
 const near=(a,b)=>Number.isFinite(b)&&Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(a));
 if(!near(lengthM,bar.lengthM)||!near(massKg,bar.massKg))reject();
 if(s.some((x,i)=>Math.min(x,e[i])-(i===j?0:radius)<bounds.min[i]-1e-9||Math.max(x,e[i])+(i===j?0:radius)>bounds.max[i]+1e-9))reject();
 return {geometry:{kind:'segment',section:'circle',wallThickness:0,diameter:d/1000,start:s.map((x,i)=>x-origin[i]),end:e.map((x,i)=>x-origin[i])},lengthM,volumeM3,massKg};
}

const prop=(name,value,type='text',unit='')=>({set:'TA_Reinforcement',name,value,type,unit});
export async function prepareBimFootingNativeBars(raw,materialSelections){
 return prepareBars(raw,materialSelections);
}
export async function prepareBimFootingNativeBarsFromFreshCombination(raw,materialSelections,fresh){
 if(fresh===undefined)throw new RangeError('Expected same-process fresh linear combination result');
 return prepareBars(raw,materialSelections,fresh);
}
async function prepareBars(raw,materialSelections,fresh){
 checkJSON(raw);checkJSON(materialSelections);
 raw=structuredClone(raw);materialSelections=structuredClone(materialSelections);
 const project=normalizeBuildingProject(raw.project),source=await (fresh===undefined?buildBimFootingScreenedReference(raw):buildBimFootingScreenedReferenceFromFreshCombination(raw,fresh));
 const selections=rows(materialSelections,'footing material selections',1600);
 unique(selections.map(s=>id(s.objectId)),'selected footing identities');
 const objects=listBimObjects(project),used=new Set(objects.map(o=>o.id)),elements=[],coverage=[];
 const fail=m=>{throw new RangeError(m);};
 for(const s of selections){
  plain(s,['objectId','materialId','source','expectedCombinationSHA256'],'footing material selection');
  if(s.expectedCombinationSHA256!==source.combinationSHA256||!source.coverage.some(o=>o.objectId===s.objectId))fail('Stale or foreign footing material selection');
  id(s.materialId);text(s.source,'explicit footing material source',4000);
 }
 for(const row of source.coverage){
  const base={objectId:row.objectId,footingId:row.footingId,levelId:row.levelId,geometryStatus:row.status,cases:row.cases};
  const selection=selections.find(s=>s.objectId===row.objectId);
  if(!selection||row.status!=='geometry-bound'||!row.barCount){
   coverage.push({...base,status:!selection?'missing-explicit-material-selection':row.status!=='geometry-bound'?row.status:'missing-reference-geometry',elementIds:[],nominalMassKg:null});continue;
  }
  try{
   const host=objects.find(o=>o.id===row.objectId),level=project.levels.find(l=>l.id===host.levelId),building=project.buildings.find(b=>b.id===level.buildingId),origin=[building.x,building.y,level.elevation];
   const trial=raw.trials.find(t=>t.footingId===row.footingId),material=project.bim.materials.find(m=>m.id===selection.materialId);
   if(!material||!trial||material.density!==trial.densityKgM3)fail('Missing material or density differs from trial');
   if(project.bim.elements.some(e=>e.category==='rebar'&&e.properties.some(p=>p.set==='TA_Reinforcement'&&p.name==='HostId'&&p.value===row.objectId)))fail('Existing hosted bars require reconciliation');
   const rec=source.reference.report.coverage.find(r=>r.footingId===row.footingId);
   const file=source.reference.files.find(f=>rec.fileNames.includes(f.name)&&f.name.endsWith('/geometry.json'));
   if(!file||file.bytes!==utf8.encode(file.content).length||file.sha256!==await sha256(file.content))fail('Invalid reference geometry file');
   const bars=JSON.parse(file.content);if(!Array.isArray(bars)||bars.length!==row.barCount)fail('Incomplete footing bar geometry');
   const ids=new Set(),axes=new Set(),draft=[];let nominalMassKg=0;
   for(const bar of bars){
    const barId=id(bar.id),key=JSON.stringify([bar.startM,bar.endM]);
    if(bar.objectId!==row.objectId||bar.footingId!==row.footingId||used.has(barId)||ids.has(barId)||axes.has(key))fail('Duplicate or foreign footing bar');
    const g=checkedFootingBar(bar,host.bounds,origin,material.density);
    ids.add(barId);axes.add(key);nominalMassKg+=g.massKg;
    draft.push({id:barId,name:barId,category:'rebar',levelId:level.id,typeId:null,materialId:material.id,systemId:null,phase:'new',locked:false,description:'Review-only footing reinforcement; no adoption or construction approval.',classification:null,properties:[prop('HostId',row.objectId),prop('SourceProjectSHA256',source.projectSHA256),prop('SourceRevision',source.sourceRevision,'number'),prop('HostSHA256',row.objectSHA256),prop('CombinationSHA256',source.combinationSHA256),prop('ReferenceManifestSHA256',source.reference.manifestSHA256),prop('LayoutSource',selection.source),prop('Layer','bottom'+bar.axis),prop('Status','candidate-only'),prop('EngineeringApproved',false,'boolean'),prop('QuantityEligible',false,'boolean'),prop('CompleteMemberDetailing',false,'boolean'),prop('NominalDiameter',g.geometry.diameter,'number','m'),prop('BarLength',g.lengthM,'number','m')],geometry:g.geometry});
   }
   if(!Number.isFinite(rec.nominalMassKg)||Math.abs(nominalMassKg-rec.nominalMassKg)>1e-8*Math.max(1,nominalMassKg))fail('Nominal footing mass mismatch');
   const preview=structuredClone(project);preview.bim.elements.push(...elements,...draft);
   const normalized=normalizeBuildingProject(preview),accepted=normalized.bim.elements.filter(e=>ids.has(e.id));
   if(accepted.length!==draft.length)fail('Native footing bar coverage mismatch');
   for(const k of ids)used.add(k);elements.push(...accepted);
   coverage.push({...base,status:'native-review-candidates-prepared',elementIds:[...ids],nominalMassKg});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;coverage.push({...base,status:'requires-correction',reason:e.message,elementIds:[],nominalMassKg:null});}
 }
 return {format:'tensorarchitect-bim-footing-native-bars',schemaVersion:1,projectSHA256:source.projectSHA256,sourceRevision:source.sourceRevision,combinationSHA256:source.combinationSHA256,referenceManifestSHA256:source.reference.manifestSHA256,coverage,elements,elementsSHA256:await hashJSON(elements),engineeringApproved:false,quantityRelease:false,readyForConstruction:false,physicalBIMWriteback:false,wholeBuildingVerified:false,limitations:['Straight review-only bars from explicit rectangular footing trial. No anchorage, full code resistance, collision, soil or formal receiving approval.']};
}
