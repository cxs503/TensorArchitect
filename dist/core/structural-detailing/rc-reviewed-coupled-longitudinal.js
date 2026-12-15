/** Explicit trial straight bars derived into equivalent RC layers and candidate geometry.
 * No adopted reinforcement, anchorage, end-cut physical verification or normative design.
 */
import {checkRcReviewedCoupledMember} from './rc-reviewed-coupled-member-check.js';
import {createRcLongitudinalBarSolids} from './rc-longitudinal-bar-solids.js';
import {checkJSON,plain,id,text,choice,finite,rows,unique,hashJSON} from '../production-data.js';
const fail=m=>{throw new RangeError(m)};
const neg=v=>v.map(x=>-x);
export async function buildReviewedCoupledLongitudinalCandidate(reviewed,current,input){
 checkJSON(input);
 const a=plain(input,['memberId','objectId','sectionId','compressionTop','basis','section','bars','geometry'],'explicit circular bar candidate');
 const memberId=id(a.memberId),objectId=id(a.objectId),sectionId=id(a.sectionId),top=choice(a.compressionTop,['+z','-z','+y','-y'],'compression top'),basis=text(a.basis,'candidate source',4000);
 const s=plain(a.section,['widthMm','depthMm','source','concrete','steel'],'section without independent layer overrides');
 const b=finite(s.widthMm,'width',50,10000),h=finite(s.depthMm,'depth',50,10000);
 const g=plain(a.geometry,['sideCoverMm','startCoverMm','endCoverMm','minimumGapMm','densityKgM3','sides','geometrySource','densitySource','clearanceSource'],'explicit geometry conditions');
 const bars=rows(a.bars,'circular bars',128).map(v=>{
  plain(v,['id','xMm','depthMm','diameterMm'],'bar');
  return {id:id(v.id),xMm:finite(v.xMm,'width coordinate',-b/2,b/2),depthMm:finite(v.depthMm,'depth from top',0,h),diameterMm:finite(v.diameterMm,'diameter',1,100)};
 });
 unique(bars.map(v=>v.id),'bar ids');if(!bars.length)fail('No circular bars');
 // Only aligned equal-diameter bars in each depth band. Do not silently merge overlapping bands.
 const groups=new Map();
 for(const v of bars){
  const existing=groups.get(v.depthMm);
  if(existing&&existing.thicknessMm!==v.diameterMm)fail('Mixed diameter in equivalent depth band');
  const q=existing??{centerMm:v.depthMm,thicknessMm:v.diameterMm,areaMm2:0,barIds:[]};
  q.areaMm2+=Math.PI*v.diameterMm**2/4;q.barIds.push(v.id);groups.set(v.depthMm,q);
 }
 const mapping=[...groups.values()].sort((x,y)=>x.centerMm-y.centerMm).map((v,i)=>({id:'band-'+i,...v}));
 const section={...s,layers:mapping.map(({barIds,...v})=>({...v,source:basis}))};
 const assignment={memberId,objectId,sectionId,compressionTop:top,basis,section};
 const check=await checkRcReviewedCoupledMember(reviewed,current,assignment);
 const common={format:'tensorarchitect-reviewed-coupled-longitudinal-candidate',schemaVersion:1,memberId,objectId,sectionId,sourceRevision:check.sourceRevision,projectSHA256:check.projectSHA256,sourceResultSHA256:check.sourceResultSHA256,candidateInputSHA256:await hashJSON(input),sectionAssignment:assignment,layerMapping:mapping,sectionCheck:check,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,limitations:['Circular bars represented by equal-area rectangular bands for the uniaxial trial; not exact circular-fiber resistance.','Straight candidate bars only; bar end covers do not prove reinforcement at end cuts or anchorage. No shear, torsion, links, splice, stability, seismic, BIM adoption or code approval.']};
 if(check.status!=='partial-uniaxial-check')return {...common,status:check.status,geometry:null,schedule:[]};
 const m=reviewed.audit.members.find(v=>v.id===memberId),from=reviewed.audit.nodes.find(v=>v.id===m.from),to=reviewed.audit.nodes.find(v=>v.id===m.to);
 const [ax,ay,az]=check.actions[0].localAxes;
 const originMm=from.position.map(x=>x*1000),endMm=to.position.map(x=>x*1000),delta=endMm.map((x,i)=>x-originMm[i]),len=Math.hypot(...delta);
 if(!Number.isFinite(len)||len<=0||ax.some((x,i)=>Math.abs(x-delta[i]/len)>1e-9))fail('Solved member axis differs from reviewed endpoints');
 const sectionX=top==='+z'?ay:top==='-z'?neg(ay):top==='+y'?neg(az):az;
 const geometry=createRcLongitudinalBarSolids({...g,hostId:objectId,originMm,endMm,sectionX,widthMm:b,heightMm:h,bars:bars.map(v=>({id:v.id,xMm:v.xMm,yMm:h/2-v.depthMm,diameterMm:v.diameterMm}))});
 const expectedY=top==='+z'?az:top==='-z'?neg(az):top==='+y'?ay:neg(ay);
 if(geometry.axes.y.some((v,i)=>Math.abs(v-expectedY[i])>1e-9))fail('Section top differs from solved local axes');
 const schedule=geometry.solids.map(v=>({barId:v.id,memberId,objectId,diameterMm:v.diameterMm,lengthMm:v.lengthMm,nominalMassKg:v.massKg,startMm:v.startMm,endMm:v.endMm,layerId:mapping.find(q=>q.barIds.includes(v.id)).id}));
 return {...common,status:'candidate-straight-bars-partial-uniaxial',geometry,schedule,geometrySHA256:await hashJSON(geometry),scheduleSHA256:await hashJSON(schedule)};
}
