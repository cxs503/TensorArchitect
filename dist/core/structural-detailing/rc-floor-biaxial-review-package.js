/** Same-version review delivery for the original BIM rod members. No design release. */
import {buildReviewedFloorSourceBiaxialCalculation} from './rc-floor-source-biaxial-calculation.js';
import {buildReviewedFloorSourceBiaxialPreview} from './rc-floor-source-biaxial-preview.js';
import {buildFloorBiaxialReviewBook} from './rc-floor-biaxial-review-book.js';
import {buildFloorBiaxialSpatialReview} from './rc-floor-biaxial-spatial-review.js';
import {checkJSON,rows,hashJSON,sha256,validateFileNames} from '../production-data.js';
const fail=m=>{throw new RangeError(m);};
export async function buildFloorBiaxialReviewPackage(workspace,review,engineering,assignments){
 checkJSON(assignments);const input=rows(structuredClone(assignments),'package assignments',128);
 const calc=await buildReviewedFloorSourceBiaxialCalculation(workspace,review,engineering,input.map(({geometry,...section})=>section));
 const preview=await buildReviewedFloorSourceBiaxialPreview(workspace,review,engineering,input);
 if(preview.binding.calculationBindingSHA256!==calc.bindingSHA256)fail('Review package calculation differs from fresh preview');
 const book=await buildFloorBiaxialReviewBook(preview,preview.bindingSHA256),spatial=await buildFloorBiaxialSpatialReview(preview,preview.bindingSHA256);
 if(book.binding.calculationBindingSHA256!==calc.bindingSHA256||spatial.binding.calculationBindingSHA256!==calc.bindingSHA256||spatial.binding.reviewBookBindingSHA256!==book.bindingSHA256)fail('Review package drawing binding mismatch');
 const sections=new Map(book.levels.flatMap(l=>l.pages.flatMap(p=>p.entries.map(e=>[e.memberId,{entry:e,name:'section/'+p.name,sha256:p.sha256}]))));
 const projections=new Map(spatial.levels.flatMap(l=>l.entries.map(e=>[e.memberId,{entry:e,name:'spatial/'+l.name,sha256:l.sha256}])));
 const byMember=new Map(preview.members.map(m=>[m.memberId,m]));
 if([byMember,sections,projections].some(m=>m.size!==calc.members.length))fail('Review package member coverage mismatch');
 const members=[];
 for(const c of calc.members){
  const p=byMember.get(c.memberId),s=sections.get(c.memberId),v=projections.get(c.memberId);
  if(!p||!s||!v||p.objectId!==c.objectId||p.levelId!==c.levelId||p.calculationMemberSHA256!==await hashJSON(c)||[s.entry,v.entry].some(e=>e.objectId!==c.objectId||e.memberBindingSHA256!==p.bindingSHA256))fail('Review package member identity mismatch');
  members.push({memberId:c.memberId,objectId:c.objectId,levelId:c.levelId,childIds:c.childIds,calculationStatus:c.status,previewStatus:p.status,reason:p.reason??null,stations:c.children.reduce((n,x)=>n+x.result.actions.length,0),calculationMemberSHA256:p.calculationMemberSHA256,memberBindingSHA256:p.bindingSHA256,editableGeometry:p.geometry!==null,memberDrawings:p.fileRefs.map(f=>({name:'preview/'+f.name,sha256:f.sha256})),sectionSheet:{name:s.name,sha256:s.sha256,located:s.entry.sectionCenterMm!==null},spatialSheet:{name:v.name,sha256:v.sha256,located:v.entry.axis!==null}});
 }
 const files=[];
 for(const [group,output] of [['calculation',calc],['preview',preview],['section',book],['spatial',spatial]])for(const f of output.files){
  if(typeof f.content!=='string'||await sha256(f.content)!==f.sha256)fail('Review package file digest mismatch');
  files.push({name:group+'/'+f.name,content:f.content,sha256:f.sha256});
 }
 validateFileNames(files);
 const fileRefs=files.map(({name,sha256})=>({name,sha256})),byName=new Map(fileRefs.map(f=>[f.name,f.sha256]));
 for(const m of members)for(const f of [...m.memberDrawings,m.sectionSheet,m.spatialSheet])if(byName.get(f.name)!==f.sha256)fail('Review package member drawing reference mismatch');
 const binding={projectSHA256:calc.binding.projectSHA256,sourceRevision:calc.binding.sourceRevision,sourceCalculationSHA256:calc.binding.sourceCalculationSHA256,calculationBindingSHA256:calc.bindingSHA256,previewBindingSHA256:preview.bindingSHA256,reviewBookBindingSHA256:book.bindingSHA256,spatialBindingSHA256:spatial.bindingSHA256,membersSHA256:await hashJSON(members),filesSHA256:await hashJSON(fileRefs)},bindingSHA256=await hashJSON(binding);
 const common={format:'tensorarchitect-floor-biaxial-review-package',schemaVersion:1,reviewOnly:true,fullLengthVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,quantityRelease:false,binding,bindingSHA256,counts:{sourceMembers:calc.counts.sourceMembers,discreteWitnessMembers:calc.counts.discreteWitnessMembers,editableMembers:preview.counts.editable,stations:calc.counts.stations,witnessStations:calc.counts.witnessStations,files:files.length},members,fileRefs,limitations:['Review package of discrete same-combination rod equilibrium, straight longitudinal bars, local sections and source-level world XY projections. Not a full structural model, storey cut, IFC, approved calculation book, construction drawing or quantity.','Missing candidates remain explicit. No continuous resistance, transverse reinforcement, anchorage, seismic, overall stability, wall/slab/foundation coupling or engineering acceptance.']};
 const content=JSON.stringify(common,null,2)+'\n';files.push({name:'review-package-index.json',content,sha256:await sha256(content)});
 validateFileNames(files);return {...common,files};
}
