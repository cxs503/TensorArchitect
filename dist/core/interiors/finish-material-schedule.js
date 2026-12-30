/** Explicit, version-bound selected substrate material assemblies; never infer an installed finish. */
import {csv} from '../production-data.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
export function buildFinishMaterialSchedule(delivery,spec){
  const {schedule,horizontalDrawings,wallElevations,revealDevelopments,files}=delivery;
  const binding=['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256'];
  need(spec?.schema==='reviewed-finish-material-input/v1'&&binding.every(k=>spec[k]===schedule[k]),'Material specification revision mismatch');
  need(Array.isArray(spec.entries)&&Array.isArray(schedule.rows),'Explicit material entries required');
  const validText=v=>typeof v==='string'&&v.trim().length>0;
  const rows=new Map(), selected=new Map(), drawings=new Map();
  for(const row of schedule.rows){
    need(Number.isInteger(row.index)&&!rows.has(row.index)&&row.unit==='m2'&&Number.isFinite(row.areaM2)&&row.areaM2>=0&&['floor','ceiling','wall','skirting','reveal'].includes(row.role),'Invalid measured material schedule row');
    rows.set(row.index,row);
  }
  const add=(index,name,role)=>{
    need(rows.get(index)?.role===role&&typeof name==='string'&&files.some(f=>f.name===name&&typeof f.content==='string'),'Invalid material drawing reference');
    if(!drawings.has(index))drawings.set(index,new Set());
    drawings.get(index).add(name);
  };
  for(const idx of [horizontalDrawings,wallElevations,revealDevelopments])need(binding.every(k=>idx[k]===schedule[k]),'Material drawing revision mismatch');
  for(const p of horizontalDrawings.plans)for(const q of p.rooms)add(q.scheduleRowIndex,p.name,p.role);
  for(const p of wallElevations.faces)for(const q of p.rows)if(q.drawn)add(q.index,p.name,q.role);
  for(const p of revealDevelopments.patches)add(p.scheduleRowIndex,p.name,'reveal');
  for(const e of spec.entries){
    need(e&&rows.has(e.scheduleRowIndex)&&!selected.has(e.scheduleRowIndex),'Unknown or duplicate material row');
    need(['proposed','confirmed'].includes(e.status)&&validText(e.source)&&Array.isArray(e.layers)&&e.layers.length>0,'Explicit material assembly and source required');
    const layers=e.layers.map(l=>{
      need(l&&validText(l.materialId)&&validText(l.description)&&validText(l.source)&&(l.thicknessMm===null||(Number.isFinite(l.thicknessMm)&&l.thicknessMm>0)),'Invalid material layer or thickness in mm');
      return {materialId:l.materialId,description:l.description,source:l.source,thicknessMm:l.thicknessMm};
    });
    selected.set(e.scheduleRowIndex,{status:e.status,source:e.source,layers});
  }
  const outputRows=schedule.rows.map(row=>{
    const e=selected.get(row.index), drawingFiles=[...(drawings.get(row.index)??[])].sort();
    need(row.areaM2===0||drawingFiles.length>0,'Positive material substrate lacks drawing');
    return {scheduleRowIndex:row.index,levelId:row.levelId,spaceId:row.spaceId,wallId:row.wallId,side:row.side,edge:row.edge,role:row.role,sourceObjectIds:[...row.sourceObjectIds],substrateAreaM2:row.areaM2,priceStatus:row.priceStatus,substrateAmount:row.amount,drawingFiles,
      specificationStatus:e?.status??'missing',specificationSource:e?.source??null,layers:e?.layers??[],missingThickness:e?e.layers.some(l=>l.thicknessMm===null):null};
  });
  const index={schema:'reviewed-finish-material-schedule/v1',...Object.fromEntries(binding.map(k=>[k,schedule[k]])),currency:schedule.currency,rows:outputRows,missingSpecificationRows:outputRows.filter(r=>r.specificationStatus==='missing').map(r=>r.scheduleRowIndex),missingThicknessRows:outputRows.filter(r=>r.missingThickness===true).map(r=>r.scheduleRowIndex),engineeringApproved:false,readyForConstruction:false,scope:'Explicit ordered assembly specifications over selected measured substrates only. Not installed quantities, material pricing, compliance, or approval.'};
  const safe=v=>typeof v==='string'&&/^[\s\uFEFF]*[=+@-]/u.test(v)?"'"+v:v;
  const headers=[...binding,'scheduleRowIndex','levelId','spaceId','wallId','side','edge','role','sourceObjectIds','substrateAreaM2','priceStatus','currency','substrateAmount','drawingFiles','specificationStatus','specificationSource','layerOrdinal','materialId','description','layerSource','thicknessMm'];
  const data=outputRows.flatMap(q=>(q.layers.length?q.layers:[null]).map((l,i)=>[...binding.map(k=>schedule[k]),q.scheduleRowIndex,q.levelId,q.spaceId,q.wallId,q.side,q.edge,q.role,JSON.stringify(q.sourceObjectIds),q.substrateAreaM2,q.priceStatus,schedule.currency,q.substrateAmount,JSON.stringify(q.drawingFiles),q.specificationStatus,q.specificationSource,l?i+1:null,l?.materialId,l?.description,l?.source,l?.thicknessMm].map(safe)));
  return {index,files:[{name:'finish-material-schedule.json',content:JSON.stringify(index,null,2)+'\n'},{name:'finish-material-schedule.csv',content:csv([headers,...data])}]};
}
