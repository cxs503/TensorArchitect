/** Review-only straight bars from fresh discrete physical circular equilibrium.
 * Never a design adoption, continuous capacity check, IFC or construction release. */
import {buildReviewedFloorSourceBiaxialCalculation} from './rc-floor-source-biaxial-calculation.js';
import {runReviewedFloorFrame} from '../structural/floor-frame-handoff.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {renderStraightBarCandidateDrawings} from './rc-reviewed-coupled-candidate-drawing.js';
import {checkJSON,plain,rows,hashJSON,sha256} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===3&&b.length===3&&a.every((x,i)=>Number.isFinite(x)&&Math.abs(x-b[i])<=1e-9);
const signed=(axis,axes)=>axes[axis.endsWith('y')?1:2].map(x=>axis.startsWith('-')?-x:x);
export async function buildReviewedFloorSourceBiaxialPreview(workspace,review,engineering,assignments){
 checkJSON(assignments);const input=rows(structuredClone(assignments),'preview assignments',128);
 const sections=input.map(({geometry,...section})=>section);
 // The calculation owns identity, version, section mapping, action selection and equilibrium.
 const calc=await buildReviewedFloorSourceBiaxialCalculation(workspace,review,engineering,sections);
 const r=await runReviewedFloorFrame(workspace,review,engineering);
 if(!r.stageCalculated||r.projectSHA256!==calc.binding.projectSHA256||r.sourceRevision!==calc.binding.sourceRevision||await hashJSON(r.calculation)!==calc.binding.sourceCalculationSHA256)fail('Preview frame differs from fresh biaxial calculation');
 const members=[],files=[];
 for(const [i,m] of calc.members.entries()){
  const a=input.find(v=>v.memberId===m.memberId),row={memberId:m.memberId,objectId:m.objectId,levelId:m.levelId,childIds:m.childIds,calculationStatus:m.status,calculationMemberSHA256:await hashJSON(m),status:m.status,reason:m.reason,geometry:null,binding:null,bindingSHA256:null,fileRefs:[]};members.push(row);
  if(m.status!=='discrete-witnesses')continue;
  const actions=m.children.flatMap(c=>c.result.actions);
  if(!m.children.length||!actions.length||m.children.some(c=>!c.result.actions.length)||actions.some(v=>!v.sectionalCheck.converged||!v.sectionalCheck.witness?.physicalCircularStrain||v.sectionalCheck.witness.stressIntegration!=='material-band circular slice Gauss-Legendre 16')){row.status='blocked-physical-witness';continue;}
  if(!a.geometry){row.status='missing-preview-geometry';continue;}
  const source=r.audit.members.find(v=>v.id===m.memberId&&v.objectId===m.objectId),from=r.audit.nodes.find(v=>v.id===source?.from),to=r.audit.nodes.find(v=>v.id===source?.to);
  if(!from||!to)fail('Source axis missing from reviewed frame');
  const originMm=from.position.map(x=>x*1000),endMm=to.position.map(x=>x*1000),d=endMm.map((x,j)=>x-originMm[j]),length=Math.hypot(...d),axis=d.map(x=>x/length),local=actions[0].localAxes,map=m.children[0].result.sectionAxes;
  if(!(length>0)||!same(local[0],axis)||m.children.some(c=>c.result.sectionAxes.x!==map.x||c.result.sectionAxes.y!==map.y)||actions.some(v=>v.localAxes.some((x,j)=>!same(x,local[j])))) {row.status='blocked-preview-axis';continue;}
  const sectionX=signed(map.x,local),sectionY=signed(map.y,local),{widthMm,depthMm}=m.section;
  let g;
  try{
   plain(a.geometry,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'explicit preview geometry');
   g=createRcLongitudinalBarSolids({...a.geometry,hostId:m.objectId,originMm,endMm,sectionX,widthMm,heightMm:depthMm,bars:m.barGeometry.bars.map(v=>({id:v.id,xMm:v.xMm,yMm:depthMm/2-v.depthMm,diameterMm:v.diameterMm}))});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;row.status='blocked-preview-geometry';row.reason=e.message;continue;}
  if(!same(g.axes.y,sectionY)){row.status='blocked-preview-axis';continue;}
  const binding={calculationBindingSHA256:calc.bindingSHA256,calculationMemberSHA256:row.calculationMemberSHA256,assignmentSHA256:await hashJSON(a),geometrySHA256:await hashJSON(g)};
  const bindingSHA256=await hashJSON(binding),drawings=renderStraightBarCandidateDrawings(g,'REVIEW ONLY SHA256 '+bindingSHA256);
  row.status='editable-biaxial-review-preview';row.geometry=g;row.binding=binding;row.bindingSHA256=bindingSHA256;
  for(const [name,content] of [['review-section.dxf',drawings.sectionDxf],['review-straight-lengths.dxf',drawings.cutLengthsDxf]]){
   const f={name:'member-'+String(i+1).padStart(4,'0')+'/'+name,content,sha256:await sha256(content)};files.push(f);row.fileRefs.push({name:f.name,sha256:f.sha256});
  }
 }
 const coverage=members.map(({geometry,...m})=>m),binding={calculationBindingSHA256:calc.bindingSHA256,coverageSHA256:await hashJSON(coverage)},bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-reviewed-floor-biaxial-preview',schemaVersion:1,reviewOnly:true,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,counts:{sourceMembers:members.length,editable:members.filter(v=>v.geometry!==null).length},binding,bindingSHA256,limitations:['Discrete physical circular equilibrium witnesses and explicit straight bar geometry only. No continuous resistance, transverse steel, anchorage, seismic, stability or code check.','Review DXF only; nominal geometry mass is not an accepted quantity. No schedule, IFC, adoption or construction release.']};
 const content=JSON.stringify({...common,coverage},null,2)+'\n';files.push({name:'review-coverage.json',content,sha256:await sha256(content)});
 return {...common,members,files};
}
