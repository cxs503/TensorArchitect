/** 1:1 editable reference drawings, never construction approval. */
import {buildReviewedCoupledLongitudinalCandidate} from './rc-reviewed-coupled-longitudinal.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {csv,sha256,hashJSON} from '../production-data.js';
export function renderStraightBarCandidateDrawings(g,bindingLabel){
 if(g.engineeringApproved!==false||g.readyForConstruction!==false||!g.solids?.length)throw new RangeError('Expected unapproved straight-bar geometry');
 if(typeof bindingLabel!=='string'||!/^[A-Za-z0-9 .:_-]{1,350}$/.test(bindingLabel))throw new RangeError('Invalid drawing binding label');
 const section=[],lengths=[],line=(t,a,b)=>t.push({type:'line',a,b,layer:'GEOMETRY'}),note=(t,value,at,size=8)=>t.push({type:'text',value,at,size,layer:'NOTE'});
 const w=g.widthMm/2,h=g.heightMm/2,c=[[-w,-h],[w,-h],[w,h],[-w,h]];
 c.forEach((a,i)=>line(section,a,c[(i+1)%4]));
 note(section,'TRIAL ONLY - NOT FOR CONSTRUCTION',[-w,h+40]);
 note(section,'LOCAL SECTION 1:1 mm',[-w,h+25]);
 note(section,bindingLabel,[-w,h+12],5);
 note(lengths,'TRIAL ONLY - INDIVIDUAL STRAIGHT BAR CUT LENGTHS 1:1 mm',[0,45]);
 note(lengths,bindingLabel,[0,30],5);
 g.solids.forEach((b,i)=>{
  section.push({type:'circle',center:[b.xMm,b.yMm],radius:b.diameterMm/2,layer:'GEOMETRY'});
  note(section,b.id,[b.xMm+b.diameterMm/2+2,b.yMm],5);
  const y=-40*i;line(lengths,[0,y],[b.lengthMm,y]);
  note(lengths,b.id+' D'+b.diameterMm+' L='+b.lengthMm.toFixed(3)+' mm',[0,y+9],6);
 });
 return {sectionDxf:exportProductionSheetDXF({primitives:section}),cutLengthsDxf:exportProductionSheetDXF({primitives:lengths})};
}
export async function buildReviewedCoupledCandidateDrawing(reviewed,current,input){
 const candidate=await buildReviewedCoupledLongitudinalCandidate(reviewed,current,input);
 const common={format:'tensorarchitect-reviewed-coupled-candidate-drawing',schemaVersion:1,candidate,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 if(candidate.status!=='candidate-straight-bars-partial-uniaxial')return {...common,status:candidate.status,files:[]};
 const binding={memberId:candidate.memberId,objectId:candidate.objectId,sourceRevision:candidate.sourceRevision,projectSHA256:candidate.projectSHA256,sourceResultSHA256:candidate.sourceResultSHA256,candidateInputSHA256:candidate.candidateInputSHA256,geometrySHA256:candidate.geometrySHA256,scheduleSHA256:candidate.scheduleSHA256};
 const bindingSHA256=await hashJSON(binding),drawings=renderStraightBarCandidateDrawings(candidate.geometry,'BINDING SHA256 '+bindingSHA256);
 const table=csv([['barId','memberId','objectId','diameterMm','lengthMm','nominalMassKg','bindingSHA256'],...candidate.schedule.map(b=>[b.barId,b.memberId,b.objectId,b.diameterMm,b.lengthMm,b.nominalMassKg,bindingSHA256])]);
 const data=[['section.dxf',drawings.sectionDxf],['straight-cut-lengths.dxf',drawings.cutLengthsDxf],['bar-schedule.csv',table],['binding.json',JSON.stringify({...binding,bindingSHA256},null,2)+'\n']];
 const files=await Promise.all(data.map(async([name,content])=>({name,content,sha256:await sha256(content)})));
 return {...common,status:'editable-reference-candidate',binding,bindingSHA256,files,limitations:['Local section and individual cut lengths, not a structural plan or fabrication detail.','No transverse links, anchorage, seismic, native CAD receiving, IFC or adoption.']};
}
