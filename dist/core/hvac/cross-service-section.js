/** WP-012: real authored BIM mesh cuts and separate conservative outer-envelope cuts.
 * Native 1:1 mm review DXF; no collision, clearance or construction approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {elementGeometry,geometrySection} from '../bim-geometry.js';
import {checkJSON,hashJSON,csv} from '../production-data.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {buildCrossServiceCoordination} from './cross-service-envelope.js';
const services=new Set(['duct','pipe','cabletray']);
const structures=new Set(['beam','column','slab','foundation','roof','wall']);
const scope=e=>e.phase!=='demolished'&&(services.has(e.category)||structures.has(e.category)||e.category==='equipment');
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
const validBound=(lo,hi)=>Array.isArray(lo)&&Array.isArray(hi)&&lo.length===3&&hi.length===3&&lo.every((v,i)=>Number.isFinite(v)&&Number.isFinite(hi[i])&&hi[i]>v);
const eps=1e-9;
export function sectionReviewFiles(project,receipt,cuts){
 if(!Array.isArray(cuts)||!cuts.length||cuts.length>16)throw new RangeError('one to sixteen explicit sections required');
 const levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
 const elements=project.bim.elements.filter(scope),by=new Map(elements.map(e=>[e.id,e]));
 if(by.size!==elements.length||elements.length>1800)throw new RangeError('invalid or excessive section object scope');
 const outer=new Map(receipt.objects.map(o=>[o.objectId,o]));
 if(outer.size!==receipt.objects.length||elements.filter(e=>services.has(e.category)).some(e=>!outer.has(e.id))||receipt.objects.some(o=>!by.has(o.objectId)||!services.has(by.get(o.objectId).category)))throw new RangeError('section service scope differs from receipt');
 const records=[],index=[],files=[],seen=new Set(),meshes=new Map();
 for(const e of elements){
  const l=levels.get(e.levelId);if(!l||!buildings.has(l.buildingId))throw new RangeError('unknown section object placement');
  let mesh=null,reason=null;
  try{mesh=elementGeometry(e,project);}catch(err){if(!(err instanceof RangeError||err instanceof TypeError))throw err;reason=err.message;}
  meshes.set(e.id,{mesh,reason});
 }
 for(const [i,cut] of cuts.entries()){
  if(!cut||!buildings.has(cut.buildingId)||!['x','y'].includes(cut.axis)||!Number.isFinite(cut.positionM)||Math.abs(cut.positionM)>100000)throw new RangeError('invalid world section station');
  const key=JSON.stringify([cut.buildingId,cut.axis,cut.positionM]);if(seen.has(key))throw new RangeError('duplicate section station');seen.add(key);
  const c=cut.axis==='x'?0:1,h=1-c,primitives=[],sectionRows=[],horizontal=[];
  const xy=p=>[p[h]*1000,p[2]*1000];
  const line=(a,b,layer)=>{if(a[0]!==b[0]||a[1]!==b[1])primitives.push({type:'line',a,b,layer});};
  const label=(value,at,layer='TEXT')=>primitives.push({type:'text',value,at,size:100,layer});
  const rect=(lo,hi,layer)=>{const a=xy(lo),b=xy(hi);line(a,[b[0],a[1]],layer);line([b[0],a[1]],b,layer);line(b,[a[0],b[1]],layer);line([a[0],b[1]],a,layer);};
  const inScope=elements.filter(e=>levels.get(e.levelId).buildingId===cut.buildingId);
  for(const e of inScope){
   const {mesh,reason}=meshes.get(e.id);let segments=[],status=mesh?'no-cut-lines':'blocked-geometry';
   if(mesh){segments=geometrySection([{...mesh,id:e.id}],{axis:cut.axis,position:cut.positionM})[0]?.segments??[];if(segments.length)status='mesh-cut';}
   const o=outer.get(e.id),boundOK=o&&validBound(o.minM,o.maxM),boundCut=!!boundOK&&cut.positionM>=o.minM[c]-eps&&cut.positionM<=o.maxM[c]+eps;
   const layer=structures.has(e.category)?'GEOMETRY':'SYSTEM';
   for(const s of segments){const a=xy(s[0]),b=xy(s[1]);line(a,b,layer);horizontal.push(a[0],b[0]);}
   if(segments.length)label(e.id+' '+e.category,xy(segments[0][0]),layer);
   if(boundCut){rect(o.minM,o.maxM,'TABLE');horizontal.push(o.minM[h]*1000,o.maxM[h]*1000);}
   const row={section:i+1,buildingId:cut.buildingId,axis:cut.axis,positionM:cut.positionM,objectId:e.id,levelId:e.levelId,category:e.category,meshStatus:status,meshReason:reason,meshSegmentCount:segments.length,meshSegmentsM:segments,tessellation:mesh?.tessellation??null,outerStatus:o?(boundCut?o.boundKind+'-cut':boundOK?o.boundKind+'-off-plane':'unavailable'):'not-assessed',allowanceStatus:o?.allowanceStatus??'not-assessed'};
   sectionRows.push(row);records.push(row);
  }
  let candidates=0;
  for(const p of receipt.pairs){
   if(!p.status.startsWith('potential'))continue;
   const a=outer.get(p.aId),b=outer.get(p.bId);
   if(!a||!b||a.buildingId!==cut.buildingId||b.buildingId!==cut.buildingId||!validBound(a.minM,a.maxM)||!validBound(b.minM,b.maxM))continue;
   const lo=a.minM.map((v,k)=>Math.max(v,b.minM[k])),hi=a.maxM.map((v,k)=>Math.min(v,b.maxM[k]));
   if(lo.some((v,k)=>v>hi[k]+eps)||cut.positionM<lo[c]-eps||cut.positionM>hi[c]+eps)continue;
   const at=xy(lo.map((v,k)=>(v+hi[k])/2));primitives.push({type:'circle',center:at,radius:50,layer:'NOTE'});label(p.aId+' / '+p.bId+' outer candidate',at,'NOTE');candidates++;
  }
  const b=buildings.get(cut.buildingId),left=horizontal.length?horizontal.reduce((a,v)=>Math.min(a,v),Infinity)-500:b[cut.axis==='x'?'y':'x']*1000-500,right=horizontal.length?horizontal.reduce((a,v)=>Math.max(a,v),-Infinity)+500:left+1000;
  const floors=project.levels.filter(l=>l.buildingId===cut.buildingId);
  for(const l of floors){const z=l.elevation*1000;line([left,z],[right,z],'FRAME');label(l.id+' Z='+l.elevation+'m',[left,z],'FRAME');}
  const z0=floors.length?Math.min(...floors.map(l=>l.elevation))*1000-500:-500;
  label('1:1 mm mesh section '+cut.axis+'='+cut.positionM+'m; '+cut.buildingId,[left,z0]);
  label('TABLE = conservative outer bound; NOTE = envelope candidate; not approved',[left,z0-150],'NOTE');
  label('Project '+receipt.association.projectSHA256,[left,z0-300],'NOTE');label('Input '+receipt.association.inputSHA256,[left,z0-450],'NOTE');
  const blocked=sectionRows.filter(x=>x.meshStatus==='blocked-geometry').map(x=>x.objectId),unknown=sectionRows.filter(x=>services.has(x.category)&&x.allowanceStatus!=='explicit').map(x=>x.objectId);
  label('Uncomputed mesh '+blocked.length+'; unconfirmed outer allowance '+unknown.length+'; see CSV',[left,z0-600],'NOTE');
  if(primitives.length>200000)throw new RangeError('section drawing primitive limit');
  const name='cross-service-section-'+(i+1)+'.dxf';
  files.push({name,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
  index.push({name,...cut,levelIds:floors.map(l=>l.id),objects:sectionRows.length,meshCut:sectionRows.filter(x=>x.meshStatus==='mesh-cut').length,meshBlockedIds:blocked,unconfirmedAllowanceIds:unknown,outerCuts:sectionRows.filter(x=>x.outerStatus.endsWith('-cut')).length,candidateCount:candidates});
 }
 const columns=['section','buildingId','axis','positionM','objectId','levelId','category','meshStatus','meshReason','meshSegmentCount','outerStatus','allowanceStatus'];
 files.push({name:'cross-service-section-register.csv',mime:'text/csv',content:csv([['projectSHA256','inputSHA256',...columns],...records.map(x=>[receipt.association.projectSHA256,receipt.association.inputSHA256,...columns.map(k=>safe(x[k]))])])});
 return {association:receipt.association,index,records,files,engineeringApproved:false,readyForConstruction:false,limitations:['Authored mesh plane intersections only; circular geometry uses existing faceted mesh. Separate straight-service conservative envelope cuts; candidate marks are not exact clashes. No derived architecture/structural geometry, supports, fittings or installation clearance certification. No fire-service identity inferred.']};
}
export async function buildCrossServiceSectionFiles(raw,receipt,cuts){
 checkJSON(raw);checkJSON(receipt);checkJSON(cuts);
 raw=structuredClone(raw);receipt=structuredClone(receipt);cuts=structuredClone(cuts);
 const current=await buildCrossServiceCoordination(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered service receipt');
 const project=normalizeBuildingProject(raw.project),out=sectionReviewFiles(project,current,cuts);
 return {...out,sectionSHA256:await hashJSON({association:current.association,cuts})};
}
