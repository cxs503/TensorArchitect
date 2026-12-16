/** World-coordinate review projections of verified straight-bar previews.
 * Source-level grouping, not intersection with a storey cutting plane. */
import {buildFloorBiaxialReviewBook} from './rc-floor-biaxial-review-book.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {hashJSON,sha256,finite,validateFileNames} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const xyz=p=>{if(!Array.isArray(p)||p.length!==3)fail('Expected XYZ in mm');return p.map(v=>finite(v,'world coordinate',-1e9,1e9));};
const projection=(a,b)=>{const startMm=xyz(a),endMm=xyz(b),lengthXYMm=Math.hypot(endMm[0]-startMm[0],endMm[1]-startMm[1]);return {startMm,endMm,lengthXYMm,kind:lengthXYMm<=1e-7?'point-symbol':'line'};};
export async function buildFloorBiaxialSpatialReview(preview,expectedPreviewBindingSHA256){
 // Reuse the existing strict member/file/geometry/binding acceptance; retain its source sheet references.
 const book=await buildFloorBiaxialReviewBook(preview,expectedPreviewBindingSHA256);
 const members=new Map(preview.members.map(m=>[m.memberId,m])),levels=[],files=[];
 for(const [i,l] of book.levels.entries()){
  const entries=[],primitives=[],located=[];
  const label=(value,at,size=25)=>primitives.push({type:'text',value,at,size,layer:'NOTE'});
  const line=(a,b,layer)=>primitives.push({type:'line',a,b,layer});
  const draw=(p,layer)=>{const a=p.startMm.slice(0,2),b=p.endMm.slice(0,2);if(p.kind==='line')line(a,b,layer);else {const [x,y]=a,r=15;line([x-r,y],[x+r,y],'NOTE');line([x,y-r],[x,y+r],'NOTE');}};
  for(const e of l.pages.flatMap(p=>p.entries)){
   const m=members.get(e.memberId);
   const entry={memberId:e.memberId,objectId:e.objectId,childIds:e.childIds,status:e.status,reason:e.reason,memberBindingSHA256:e.memberBindingSHA256,sourceDrawingRefs:e.sourceDrawingRefs,axis:null,bars:[]};entries.push(entry);
   if(m.geometry===null)continue;
   const g=m.geometry;entry.axis=projection(g.originMm,g.endMm);
   draw(entry.axis,'SYSTEM');located.push(entry.axis.startMm,entry.axis.endMm);
   for(const b of g.solids){const p=projection(b.startMm,b.endMm);entry.bars.push({id:b.id,diameterMm:finite(b.diameterMm,'bar diameter',1,100),...p});draw(p,'GEOMETRY');located.push(p.startMm,p.endMm);}
  }
  const x=located.length?Math.min(...located.map(v=>v[0])):0,y=located.length?Math.max(...located.map(v=>v[1])):0;
  label('REVIEW ONLY - WORLD XY mm 1:1 - NOT A STOREY CUT OR CONSTRUCTION PLAN',[x,y+180],35);
  label('SOURCE LEVEL '+(l.levelId??'UNASSIGNED')+' - AXIS SYSTEM / BAR GEOMETRY / POINT CROSS SYMBOL 30 mm',[x,y+125]);
  label('UNLOCATED '+entries.filter(e=>e.axis===null).length+' - SEE INDEX - COINCIDENT PROJECTIONS POSSIBLE',[x,y+80]);
  const name='level-'+String(i+1).padStart(3,'0')+'/review-world-xy.dxf',content=exportProductionSheetDXF({primitives}),f={name,content,sha256:await sha256(content)};
  files.push(f);levels.push({levelId:l.levelId,name,sha256:f.sha256,sourceMembers:entries.length,located:entries.filter(e=>e.axis!==null).length,entries});
 }
 const binding={previewBindingSHA256:expectedPreviewBindingSHA256,reviewBookBindingSHA256:book.bindingSHA256,calculationBindingSHA256:book.binding.calculationBindingSHA256,levelsSHA256:await hashJSON(levels)},bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-floor-biaxial-spatial-review',schemaVersion:1,reviewOnly:true,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,binding,bindingSHA256,levels,counts:{sourceMembers:book.counts.sourceMembers,located:book.counts.editable,unlocated:book.counts.sourceMembers-book.counts.editable,sheets:files.length},limitations:['World XY orthographic axis and straight-bar centerline projections, grouped by source level, not storey cuts. Original XYZ retained; vertical or coincident projections can overlap; 30 mm crosses are symbolic, not section or bar diameters.','Blocked members have no verified preview geometry and remain unlocated in the index. No wall/slab/foundation layout, continuous capacity, transverse steel, anchorage, seismic, quantities or approval.']};
 const content=JSON.stringify(common,null,2)+'\n';files.push({name:'spatial-review-index.json',content,sha256:await sha256(content)});
 validateFileNames(files);return {...common,files};
}
