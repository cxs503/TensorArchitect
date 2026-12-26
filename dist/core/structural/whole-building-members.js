/** WP-010/011. Export simultaneous end actions, then only explicitly supplied
 * RC trials. No inference of reinforcement or assembly from component extrema. */
import {csv,hashJSON} from '../production-data.js';
import {createDesignProduction} from '../design-production.js';
import {buildSharedJointReview} from '../structural-detailing/rc-shared-joint-review.js';
import {physicalHostSection} from '../structural-detailing/rc-bim-cage-reference.js';
import {buildReviewedCoupledMemberDemands} from './reviewed-coupled-member-demands.js';
import {buildReviewedFloorCoupledCagePackage} from '../structural-detailing/rc-reviewed-hoop-cage-package.js';
import {verifyReviewedCagePackage} from '../structural-detailing/rc-cage-package-receiving.js';

// Apply the same live-solid, dimensions and orientation gate used by the
// BIM reference path. An axis match alone is insufficient for a drawing.
function checkHost(project,model,member,section) {
  const axis=s=>member.localAxes[s[1]==='y'?1:2].map(v=>s[0]==='+'?v:-v);
  return physicalHostSection(project,member.objectId,section.section,
    axis(section.sectionAxes.x),axis(section.sectionAxes.y),
    model.nodes.find(n=>n.id===member.from).position,model.nodes.find(n=>n.id===member.to).position);
}

export async function buildWholeMemberFiles(project,packet,review,{includeJoints=true}={}) {
  const c=review.coupled,book=review.calculationBook,rc=book.rcBook;
  const d=await buildReviewedCoupledMemberDemands(c,{projectSHA256:review.project.sha256,
    sourceRevision:review.project.revision,auditSHA256:c.auditSHA256,
    combinationInputSHA256:c.combinationInputSHA256,combinationResultSHA256:book.combinationResultSHA256});
  const members=new Map(c.audit.members.map(v=>[v.id,v]));
  const identity=v=>[d.combinationResultSHA256,members.get(v.memberId).levelId,v.objectId,v.memberId,v.end,v.nodeId];
  const keys=['combinationResultSHA256','levelId','objectId','memberId','end','nodeId'];
  const files={
    'member-end-actions.csv':csv([[...keys,'combinationId','Fx_N','Fy_N','Fz_N','Mx_Nm','My_Nm','Mz_Nm',
      'ex_x','ex_y','ex_z','ey_x','ey_y','ey_z','ez_x','ez_y','ez_z'],
      ...d.rows.map(v=>[...identity(v),v.combinationId,...v.localEndActions,...v.localAxes.flat()])]),
    'member-controls.csv':csv([[...keys,'component','extreme','value','unit','governingCombinationIdsJSON'],
      ...d.controls.map(v=>[...identity({...v,nodeId:members.get(v.memberId)[v.end]}),v.component,v.kind,v.value,
        v.component[0]==='F'?'N':'N m',JSON.stringify(v.governingCombinationIds)])])
  };
  const summary={members:d.memberCount,endRows:d.rows.length,controlRows:d.controls.length,
    demandsSHA256:await hashJSON(d),quantityRelease:false,engineeringApproved:false,readyForConstruction:false};
  if(rc){
    files['rc-actions.csv']=rc.actionsCSV;
    files['rc-coverage.csv']=rc.coverageCSV;
    summary.rc={members:rc.replay.members.length,unproven:rc.replay.unproven.length,
      stations:rc.replay.members.reduce((s,v)=>s+v.actions.length,0),rcBookSHA256:rc.rcBookSHA256};
    if(rc.hoopCandidate){
      files['hoop-candidates.csv']=rc.hoopCSV;
      files['hoop-coverage.csv']=rc.hoopCoverageCSV;
      const accepted=rc.hoopCandidate.members.filter(m=>m.status==='conditional-nominal-candidate');
      summary.hoops={members:accepted.length,rings:accepted.reduce((s,v)=>s+v.rings.length,0)};
    }
  }
  if(Object.hasOwn(packet,'cageReview')){
    if(!rc?.hoopCandidate||packet.rcReview.hoopReview.coverageMode)
      throw new RangeError('Cage drawings require complete explicit RC and hoop mappings');
    const {review:topology,conditions,geometrySources,rcReview:{members:sections,hoopReview},cageReview}=packet;
    const pkg=await buildReviewedFloorCoupledCagePackage(createDesignProduction({project}),topology,
      conditions,geometrySources,sections,hoopReview,cageReview);
    const r=pkg.report;
    if(r.projectSHA256!==d.projectSHA256||r.sourceRevision!==d.sourceRevision||
       r.combinationResultSHA256!==d.combinationResultSHA256)
      throw new RangeError('Cage result does not match the current structural solve');
    const first=c.combinations.results[0];
    for(const v of r.coverage.filter(v=>v.status==='nominal-cage-reference')){
      checkHost(project,first.request.model.frame,first.result.frameMembers.find(m=>m.id===v.memberId),
        sections.find(s=>s.memberId===v.memberId));
    }
    // Parse the generated DXF geometry and schedules against the rebuilt local
    // package. The ZIP receiver additionally compares every original byte hash.
    const check=await verifyReviewedCagePackage(pkg,{manifestSHA256:pkg.manifestSHA256,
      hoopReceiptSHA256:cageReview.expectedReceiptSHA256});
    if(includeJoints){
      // Use only the cage package just verified against this exact solve.
      const jointReview=await buildSharedJointReview({frame:first.request.model.frame,pkg});
      const nodes=JSON.parse(jointReview.files['joints/review.json']).joints;
      summary.jointReview={...jointReview.summary,nodes:nodes.map(j=>({
        nodeId:j.nodeId,drawing:j.drawing,openEnds:j.openEnds,missing:j.missing,
        candidates:j.pairs.reduce((s,p)=>s+(p.clashCandidates??0),0),
        incomplete:j.pairs.some(p=>p.status==='comparison-limit'||p.clashCandidates==null)
      }))};
      Object.assign(files,jointReview.files);
    }
    for(const f of pkg.files)files['cages/'+f.name]=f.content;
    files['cages/manifest.json']=JSON.stringify(pkg.manifest)+'\n';
    summary.cages={manifestSHA256:check.manifestSHA256,received:check.received.length,
      unreceived:check.unreceivedCount,referenceDXF:2*check.received.length,
      bars:check.received.reduce((s,v)=>s+v.barCount,0),rings:check.received.reduce((s,v)=>s+v.hoopCount,0),
      nominalMassKg:check.received.length?check.nominalMassKg:null,
      externalCadEditSaveVerified:false,coverage:r.coverage};
  }
  return {summary,files};
}
