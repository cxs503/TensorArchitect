/** Same-source calculation, CAD and native IFC review delivery; never design release. */
import {buildFloorBiaxialReviewPackage} from './rc-floor-biaxial-review-package.js';
import {buildFloorBiaxialReviewIfc} from './rc-floor-biaxial-review-ifc.js';
import {hashJSON,sha256,validateFileNames} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function buildFloorBiaxialUnifiedReview(workspace,review,engineering,assignments,materialSelections){
 const p=await buildFloorBiaxialReviewPackage(workspace,review,engineering,assignments);
 const q=await buildFloorBiaxialReviewIfc(workspace,review,engineering,assignments,materialSelections);
 for(const v of [p,q]){
  if(v.reviewOnly!==true||['fullLengthVerified','engineeringApproved','regulatoryComplianceChecked','readyForConstruction','quantityRelease'].some(k=>v[k]!==false)||await hashJSON(v.binding)!==v.bindingSHA256||await hashJSON(v.members)!==v.binding.membersSHA256)fail('Invalid review source binding or release state');
 }
 if(q.physicalBIMWriteback!==false||['projectSHA256','sourceRevision','calculationBindingSHA256','previewBindingSHA256'].some(k=>p.binding[k]!==q.binding[k]))fail('Calculation/CAD and IFC source bindings differ');
 const byMember=new Map(q.members.map(m=>[m.memberId,m])),members=[],barIds=new Set();
 if(byMember.size!==q.members.length||byMember.size!==p.members.length)fail('Unified member coverage mismatch');
 for(const m of p.members){
  const n=byMember.get(m.memberId);
  if(!n||n.objectId!==m.objectId||n.levelId!==m.levelId||n.memberBindingSHA256!==m.memberBindingSHA256||n.previewStatus!==m.previewStatus||await hashJSON(n.childIds)!==await hashJSON(m.childIds))fail('Unified member identity mismatch');
  if(n.barIds.length&&(!m.editableGeometry||n.status!=='native-ifc-review-bars'))fail('IFC bars without editable source geometry');
  for(const id of n.barIds){if(barIds.has(id))fail('Duplicate unified bar identity');barIds.add(id);}
  members.push({...m,ifcStatus:n.status,ifcReason:n.reason,ifcBarIds:n.barIds});
 }
 if(barIds.size!==q.counts.bars||members.filter(m=>m.ifcBarIds.length).length!==q.counts.exportedMembers)fail('Unified IFC count mismatch');
 const files=[];
 for(const [prefix,v] of [['review',p],['ifc',q]])for(const f of v.files){
  if(typeof f.content!=='string'||await sha256(f.content)!==f.sha256)fail('Unified file digest mismatch');
  files.push({...f,name:prefix+'/'+f.name});
 }
 validateFileNames(files);
 const fileRefs=files.map(({name,sha256})=>({name,sha256})),byName=new Map(fileRefs.map(f=>[f.name,f.sha256]));
 for(const f of p.fileRefs)if(byName.get('review/'+f.name)!==f.sha256)fail('Unified CAD file reference mismatch');
 const index=JSON.parse(q.files.find(f=>f.name==='structural-rebar-review-index.json').content);
 if(index.bindingSHA256!==q.bindingSHA256||await hashJSON(index.members)!==q.binding.membersSHA256||index.fileRefs.some(f=>byName.get('ifc/'+f.name)!==f.sha256)||Boolean(barIds.size)!==byName.has('ifc/structural-rebar-review.ifc'))fail('Unified IFC index mismatch');
 const binding={projectSHA256:p.binding.projectSHA256,sourceRevision:p.binding.sourceRevision,sourceCalculationSHA256:p.binding.sourceCalculationSHA256,calculationBindingSHA256:p.binding.calculationBindingSHA256,previewBindingSHA256:p.binding.previewBindingSHA256,reviewPackageBindingSHA256:p.bindingSHA256,ifcBindingSHA256:q.bindingSHA256,membersSHA256:await hashJSON(members),filesSHA256:await hashJSON(fileRefs)},bindingSHA256=await hashJSON(binding);
 const result={format:'tensorarchitect-floor-biaxial-unified-review',schemaVersion:1,reviewOnly:true,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,physicalBIMWriteback:false,binding,bindingSHA256,members,fileRefs,counts:{sourceMembers:members.length,editableMembers:p.counts.editableMembers,ifcMembers:q.counts.exportedMembers,bars:barIds.size,stations:p.counts.stations,witnessStations:p.counts.witnessStations,files:files.length},limitations:['Same-version discrete rod calculation, CAD and native IFC straight-bar review only. No continuous resistance, transverse reinforcement, anchorage, wall/slab/foundation coupling, seismic, quantities or professional approval.','Nested CAD references are relative to review/; IFC bar identities refer to ifc/structural-rebar-review.ifc. Missing IFC geometry or material does not erase valid CAD review.']};
 const content=JSON.stringify(result,null,2)+'\n';files.push({name:'unified-review-index.json',content,sha256:await sha256(content)});validateFileNames(files);return {...result,files};
}
