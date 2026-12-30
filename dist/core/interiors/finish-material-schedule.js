/** Explicit, version-bound selected substrate material assemblies; never infer an installed finish. */
import {csv} from '../production-data.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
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

/** Actual-size cross sections across rectangular measured reveal strips.
 * Positive local thickness is diagrammatic, not an inferred installation direction. */
export function buildFinishRevealMaterialSections(delivery,material){
  const binding=['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256'];
  const index=delivery.revealDevelopments;
  need(material?.schema==='reviewed-finish-material-schedule/v1'&&binding.every(k=>material[k]===delivery.schedule[k]&&index[k]===material[k]),'Reveal material section revision mismatch');
  const rows=new Map(material.rows.map(row=>[row.scheduleRowIndex,row]));
  need(rows.size===material.rows.length,'Duplicate material section row');
  const sections=[],blocked=[],files=[],names=new Set();
  for(const p of index.patches){
    const row=rows.get(p.scheduleRowIndex);
    need(row?.role==='reveal'&&row.wallId===p.wallId&&row.spaceId===p.spaceId&&row.levelId===p.levelId&&row.sourceObjectIds.includes(p.openingId)&&row.drawingFiles.includes(p.name)&&!names.has(p.name),'Invalid reveal section linkage');
    names.add(p.name);
    const refs={scheduleRowIndex:p.scheduleRowIndex,levelId:p.levelId,spaceId:p.spaceId,wallId:p.wallId,openingId:p.openingId,openingEdge:p.openingEdge,sourceDrawing:p.name};
    const stop=reason=>blocked.push({...refs,reason});
    if(row.specificationStatus!=='confirmed'){stop('material-not-confirmed');continue;}
    if(!row.layers.length||row.layers.some(l=>l.thicknessMm===null)){stop('missing-layer-thickness');continue;}
    need(row.layers.every(l=>Number.isFinite(l.thicknessMm)&&l.thicknessMm>0),'Invalid section layer thickness');
    const v=p.localVerticesM;
    need(Array.isArray(v)&&v.length>=3&&v.every(q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite)),'Invalid reveal section geometry');
    const vertical=['start','end'].includes(p.openingEdge);
    need(vertical||['head','sill'].includes(p.openingEdge),'Invalid reveal section edge');
    const lo=[Math.min(...v.map(q=>q[0])),Math.min(...v.map(q=>q[1]))],hi=[Math.max(...v.map(q=>q[0])),Math.max(...v.map(q=>q[1]))];
    const span=hi.map((x,i)=>x-lo[i]),tol=1e-7;
    const area=Math.abs(v.reduce((s,q,i)=>{const a=v[(i+1)%v.length];return s+(q[0]-lo[0])*(a[1]-lo[1])-(a[0]-lo[0])*(q[1]-lo[1]);},0))/2;
    need(Number.isFinite(p.areaM2)&&p.areaM2>0&&Math.abs(area-p.areaM2)<=tol*Math.max(1,p.areaM2),'Reveal section area mismatch');
    const corners=new Set(v.map(q=>q.map((x,i)=>Math.abs(x-lo[i])<=tol?0:Math.abs(x-hi[i])<=tol?1:2).join('')));
    if(v.length!==4||span.some(x=>x<=tol)||corners.size!==4||[...corners].some(k=>k.includes('2'))||Math.abs(span[0]*span[1]-area)>tol*Math.max(1,area)){stop('nonrectangular-reveal-patch');continue;}
    const depthAxis=vertical?0:1,depthMm=span[depthAxis]*1000;
    const primitives=[],line=(a,b)=>primitives.push({type:'line',layer:'GEOMETRY',a,b});
    let totalMm=0;
    const layers=row.layers.map((l,i)=>{
      const fromMm=totalMm,toMm=fromMm+l.thicknessMm;
      need(Number.isFinite(toMm)&&toMm>fromMm,'Invalid accumulated section thickness');
      totalMm=toMm;
      line([0,fromMm],[depthMm,fromMm]);line([depthMm,fromMm],[depthMm,toMm]);line([depthMm,toMm],[0,toMm]);line([0,toMm],[0,fromMm]);
      return {...l,ordinal:i+1,fromMm,toMm};
    });
    const notes=['REVIEW ONLY - LAYER SECTION 1:1 mm',p.openingId+' / '+p.openingEdge,'MEASURED STRIP '+depthMm.toFixed(3)+' mm; LAYERS '+totalMm.toFixed(3)+' mm','LOCAL DEPTH / DIAGRAMMATIC THICKNESS; NO FRAME OR FIXINGS',...layers.map(l=>l.ordinal+' '+l.materialId+' '+l.thicknessMm+' mm')];
    notes.forEach((value,i)=>primitives.push({type:'text',layer:'NOTE',value,at:[depthMm+20,totalMm+20-i*8],size:4}));
    const name='finish-reveal-material-section-'+String(sections.length+1).padStart(3,'0')+'.dxf';
    files.push({name,content:exportProductionSheetDXF({primitives})});
    sections.push({...refs,name,depthMm,depthAxis,depthRangeM:[lo[depthAxis],hi[depthAxis]],totalThicknessMm:totalMm,layers,source:row.specificationSource,substratePatchAreaM2:p.areaM2});
  }
  const result={schema:'reviewed-finish-reveal-material-sections/v1',...Object.fromEntries(binding.map(k=>[k,material[k]])),drawingUnits:'mm',sections,blocked,engineeringApproved:false,readyForConstruction:false,scope:'Actual-size ordered layer rectangles across rectangular measured reveal strips only. No inferred installation direction, host or frame section, fixing, waterproofing or approved construction detail.'};
  return {index:result,files:[...files,{name:'finish-reveal-material-sections.json',content:JSON.stringify(result,null,2)+'\n'}]};
}
