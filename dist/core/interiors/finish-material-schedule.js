/** Explicit, version-bound selected substrate material assemblies; never infer an installed finish. */
import {csv} from '../production-data.js';
import {appendFinishSectionDimensions} from './finish-section-dimensions.js';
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
    const dimensions=appendFinishSectionDimensions(primitives,depthMm,layers);
    const notes=['REVIEW ONLY - LAYER SECTION 1:1 mm',p.openingId+' / '+p.openingEdge,'MEASURED STRIP '+depthMm.toFixed(3)+' mm; LAYERS '+totalMm.toFixed(3)+' mm','LOCAL DEPTH / DIAGRAMMATIC THICKNESS; NO FRAME OR FIXINGS',...layers.map(l=>l.ordinal+' '+l.materialId+' '+l.thicknessMm+' mm')];
    notes.forEach((value,i)=>primitives.push({type:'text',layer:'NOTE',value,at:[depthMm+20,totalMm+20-i*8],size:4}));
    const name='finish-reveal-material-section-'+String(sections.length+1).padStart(3,'0')+'.dxf';
    files.push({name,content:exportProductionSheetDXF({primitives})});
    sections.push({...refs,name,depthMm,depthAxis,depthRangeM:[lo[depthAxis],hi[depthAxis]],totalThicknessMm:totalMm,layers,dimensions,source:row.specificationSource,substratePatchAreaM2:p.areaM2});
  }
  const result={schema:'reviewed-finish-reveal-material-sections/v1',...Object.fromEntries(binding.map(k=>[k,material[k]])),drawingUnits:'mm',sections,blocked,engineeringApproved:false,readyForConstruction:false,scope:'Actual-size ordered layer rectangles across rectangular measured reveal strips only. No inferred installation direction, host or frame section, fixing, waterproofing or approved construction detail.'};
  return {index:result,files:[...files,{name:'finish-reveal-material-sections.json',content:JSON.stringify(result,null,2)+'\n'}]};
}

/** Explicit vertical cuts within contiguous measured rectangular wall-finish patches.
 * Local S/Z is in metres; drawing X is cut length, Y is diagrammatic layer thickness (mm). */
export function buildFinishWallMaterialSections(delivery,material,requests){
  const binding=['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256'],index=delivery.wallElevations;
  need(material?.schema==='reviewed-finish-material-schedule/v1'&&index?.schema==='reviewed-finish-wall-elevations/v1'&&binding.every(k=>material[k]===delivery.schedule[k]&&index[k]===material[k]),'Wall material section revision mismatch');
  need(Array.isArray(requests)&&Array.isArray(material.rows),'Explicit wall section requests required');
  const rows=new Map(material.rows.map(r=>[r.scheduleRowIndex,r])),ids=new Set(),sections=[],blocked=[],files=[],tol=1e-7;
  need(rows.size===material.rows.length,'Duplicate material section row');
  for(const q of requests){
    need(q&&typeof q.id==='string'&&q.id.trim()&&!ids.has(q.id)&&typeof q.source==='string'&&q.source.trim()&&[q.sM,q.zFromM,q.zToM].every(Number.isFinite)&&q.zToM-q.zFromM>tol,'Invalid or duplicate wall section request');ids.add(q.id);
    const row=rows.get(q.scheduleRowIndex);
    need(row?.role==='wall','Wall material section requires measured wall row');
    const faces=index.faces.filter(f=>f.rows.some(r=>r.index===q.scheduleRowIndex&&r.role==='wall'));
    need(faces.length===1,'Missing or duplicate wall material face');const f=faces[0];
    need(['levelId','spaceId','wallId','side','edge'].every(k=>row[k]===f[k])&&row.drawingFiles.includes(f.name),'Wall section identity mismatch');
    const refs={id:q.id,scheduleRowIndex:q.scheduleRowIndex,levelId:f.levelId,spaceId:f.spaceId,wallId:f.wallId,side:f.side,edge:f.edge,sourceDrawing:f.name,sourceObjectIds:row.sourceObjectIds,requestSource:q.source,sM:q.sM,zFromM:q.zFromM,zToM:q.zToM};
    const stop=reason=>blocked.push({...refs,reason});
    if(row.specificationStatus!=='confirmed'){stop('material-not-confirmed');continue;}
    if(!row.layers.length||row.layers.some(l=>l.thicknessMm===null)){stop('missing-layer-thickness');continue;}
    need(row.layers.every(l=>Number.isFinite(l.thicknessMm)&&l.thicknessMm>0),'Invalid wall section layer thickness');
    const candidates=f.patches.filter(p=>p.role==='wall'&&p.scheduleRowIndex===q.scheduleRowIndex).flatMap(p=>{
      const v=p.localVerticesM;
      need(Array.isArray(v)&&v.length>=3&&v.every(a=>Array.isArray(a)&&a.length===2&&a.every(Number.isFinite)),'Invalid wall section patch');
      const lo=[Math.min(...v.map(a=>a[0])),Math.min(...v.map(a=>a[1]))],hi=[Math.max(...v.map(a=>a[0])),Math.max(...v.map(a=>a[1]))];
      const area=Math.abs(v.reduce((s,a,i)=>{const b=v[(i+1)%v.length];return s+(a[0]-lo[0])*(b[1]-lo[1])-(b[0]-lo[0])*(a[1]-lo[1]);},0))/2;
      need(area>0&&Math.abs(area-p.areaM2)<=tol*Math.max(1,area),'Wall section patch area mismatch');
      const corners=new Set(v.map(a=>a.map((x,i)=>Math.abs(x-lo[i])<=tol?0:Math.abs(x-hi[i])<=tol?1:2).join('')));
      const rectangular=v.length===4&&corners.size===4&&![...corners].some(k=>k.includes('2'))&&Math.abs((hi[0]-lo[0])*(hi[1]-lo[1])-area)<=tol*Math.max(1,area);
      if(!rectangular||q.sM<=lo[0]+tol||q.sM>=hi[0]-tol||q.zFromM>=hi[1]||q.zToM<=lo[1])return [];
      need(Number.isInteger(p.firstEntityOrdinal)&&p.firstEntityOrdinal>0,'Missing measured wall patch entity ordinal');
      return [{patch:p,lo:lo[1],hi:hi[1]}];
    }).sort((a,b)=>a.lo-b.lo||a.hi-b.hi);
    if(!candidates.length){stop('cut-not-inside-single-measured-rectangular-patch');continue;}
    need(new Set(candidates.map(c=>c.patch.firstEntityOrdinal)).size===candidates.length,'Duplicate measured wall patch entity ordinal');
    // Require exact shared Z coordinates: do not bridge a gap, even within geometry tolerance.
    let contiguous=true;
    for(let i=1;i<candidates.length;i++){
      need(candidates[i].lo>=candidates[i-1].hi,'Ambiguous wall section patch overlap');
      if(candidates[i].lo!==candidates[i-1].hi)contiguous=false;
    }
    if(!contiguous||q.zFromM<=candidates[0].lo+tol||q.zToM>=candidates.at(-1).hi-tol){stop('cut-not-covered-by-contiguous-measured-rectangular-patches');continue;}
    const patchCoverage=candidates.map(c=>({firstEntityOrdinal:c.patch.firstEntityOrdinal,patchAreaM2:c.patch.areaM2,zRangeM:[Math.max(c.lo,q.zFromM),Math.min(c.hi,q.zToM)]}));
    need(f.originWorldM?.length===3&&f.originWorldM.every(Number.isFinite)&&f.axisWorldXY?.length===2&&f.axisWorldXY.every(Number.isFinite)&&Math.abs(Math.hypot(...f.axisWorldXY)-1)<=tol,'Invalid wall section world transform');
    const patch=candidates[0].patch,lengthMm=(q.zToM-q.zFromM)*1000,primitives=[],line=(a,b)=>primitives.push({type:'line',layer:'GEOMETRY',a,b});let totalMm=0;
    const layers=row.layers.map((l,i)=>{const fromMm=totalMm,toMm=fromMm+l.thicknessMm;need(Number.isFinite(toMm)&&toMm>fromMm,'Invalid accumulated wall section thickness');totalMm=toMm;line([0,fromMm],[lengthMm,fromMm]);line([lengthMm,fromMm],[lengthMm,toMm]);line([lengthMm,toMm],[0,toMm]);line([0,toMm],[0,fromMm]);return {...l,ordinal:i+1,fromMm,toMm};});
    const dimensions=appendFinishSectionDimensions(primitives,lengthMm,layers);
    const notes=['REVIEW ONLY - WALL FINISH LAYERS 1:1 mm',q.id+' / '+f.wallId,'CUT '+lengthMm.toFixed(3)+' mm; LAYERS '+totalMm.toFixed(3)+' mm','DIAGRAMMATIC THICKNESS; NO HOST, FIXINGS OR INSTALLATION DIRECTION',...layers.map(l=>l.ordinal+' '+l.materialId+' '+l.thicknessMm+' mm')];
    notes.forEach((value,i)=>primitives.push({type:'text',layer:'NOTE',value,at:[lengthMm+20,totalMm+20-i*8],size:4}));
    const name='finish-wall-material-section-'+String(ids.size).padStart(3,'0')+'.dxf';
    const world=z=>[f.originWorldM[0]+q.sM*f.axisWorldXY[0],f.originWorldM[1]+q.sM*f.axisWorldXY[1],f.originWorldM[2]+z];
    files.push({name,content:exportProductionSheetDXF({primitives})});sections.push({...refs,name,worldEndpointsM:[world(q.zFromM),world(q.zToM)],patchFirstEntityOrdinal:candidates.length===1?patch.firstEntityOrdinal:null,substratePatchAreaM2:candidates.length===1?patch.areaM2:null,patchCoverage,lengthMm,totalThicknessMm:totalMm,layers,dimensions,specificationSource:row.specificationSource});
  }
  const result={schema:'reviewed-finish-wall-material-sections/v1',...Object.fromEntries(binding.map(k=>[k,material[k]])),drawingUnits:'mm',worldUnits:'m',sections,blocked,engineeringApproved:false,readyForConstruction:false,scope:'Explicit vertical cuts within exactly contiguous rectangular measured wall patches, diagrammatic layer thickness only. No host or installation detail, fixing, waterproofing, print or construction approval.'};
  return {index:result,files:[...files,{name:'finish-wall-material-sections.json',content:JSON.stringify(result,null,2)+'\n'}]};
}
