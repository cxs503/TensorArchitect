/** WP-010. Replay on the current project, then distinguish a solved selection
 * from whole-inventory static coverage in the supported regular frame scope.
 * No load, support, member, connection, factor or engineering approval inferred.
 */
import {PRODUCTION_FORMAT,normalizeDesignProduction} from '../design-production.js';
import {checkJSON,hashJSON,canonicalJSON,csv} from '../production-data.js';
import {buildWholeMemberFiles} from './whole-building-members.js';
import {buildBuildingReview} from './building-review.js';

const close=(x,y)=>Math.abs(x-y)<=1e-8; // m, compare reviewed coordinates only
const spanKey=({levelId,from,to})=>JSON.stringify([levelId,...[from,to].sort()]);
const json=v=>canonicalJSON(v)+'\n';

// A vertical pair must be the actual ends of the same reviewed column.
// Do not select a nearby node or average translations across a diaphragm.
function reviewedColumns(review,packet,levels,gap){
  const {audit,combinations}=review.coupled;
  const nodes=new Map(audit.nodes.map(n=>[n.id,n]));
  const expected=new Set(packet.review.auditInput.expectedBeams.map(spanKey));
  const base=Math.min(...review.floors.map(f=>f.elevationM));
  const model=combinations.results[0].request.model;
  const footingNodes=new Set(model.footings.map(f=>f.nodeId));
  if(audit.components.length!==1)gap('separate-frame-components','存在多个独立杆系，需分别核对传力路径');
  for(const n of audit.nodes){
    if(n.restraints.some(Boolean)&&!close(n.position[2],base))
      gap('elevated-restraint','非基底约束需要单独复核',{nodeId:n.id});
    if(close(n.position[2],base)&&n.restraints[2]&&!footingNodes.has(n.id))
      gap('unbound-base-restraint','竖向基底约束缺少基础绑定',{nodeId:n.id});
  }
  for(const f of model.footings)if(!close(nodes.get(f.nodeId).position[2],base))
    gap('elevated-footing','基础节点不在基底标高',{objectId:f.objectId,nodeId:f.nodeId});
  // Non-load input is identical across combinations, including support flags.
  for(const n of review.coupled.jointBalanceCases[0].surfaceRows){
    if(n.frameNodeId===null&&n.fixed.some(Boolean)&&!close(n.positionM[2],base))
      gap('elevated-surface-restraint','墙板存在独立高位约束',{objectId:n.objectId,nodeId:n.surfaceNodeId});
  }
  const columns=[];
  for(const m of audit.members){
    const {objectId,levelId}=m,location={objectId,levelId};
    if(m.category==='beam'){
      if(!expected.has(spanKey(m)))gap('unreviewed-beam-span','梁跨未列入预期梁表',location);
      continue;
    }
    const [a,b]=[nodes.get(m.from),nodes.get(m.to)].sort((u,v)=>u.position[2]-v.position[2]);
    const h=b.position[2]-a.position[2],f=levels.get(levelId);
    if(!(h>1e-8)||Math.hypot(a.position[0]-b.position[0],a.position[1]-b.position[1])>1e-8||
        !close(a.position[2],f.elevationM)||(f.nextLevelId&&!close(b.position[2],levels.get(f.nextLevelId).elevationM))){
      gap('non-storey-column','柱端不构成同一竖线上的单层测点对',location);
      continue;
    }
    columns.push({...location,memberId:m.id,lowerNodeId:a.id,upperNodeId:b.id,heightM:h});
  }
  // Establish continuity by shared reviewed joint ID, never by plan coincidence.
  const upper=new Set(columns.map(c=>c.upperNodeId));
  for(const c of columns)if(!close(levels.get(c.levelId).elevationM,base)&&!upper.has(c.lowerNodeId))
    gap('column-transfer-needs-review','上层柱未与下层柱共用已审查节点，需另核转换传力',c);
  return columns;
}

// Full contact, rectangular x/y-aligned bases. For a linear pressure field,
// p = a + b*x + c*y, the four corner average is a. Integrate its first
// moments analytically, then transfer them to the actual frame node.
// These reactions are already in frameNodes: never add them a second time.
function footingReactions(solved,nodes){
  const input=new Map(solved.request.model.footings.map(v=>[v.id,v]));
  if(input.size!==solved.result.footings.length)throw new RangeError('Footing result coverage mismatch');
  return solved.result.footings.map(f=>{
    const current=input.get(f.id);
    if(!current||current.objectId!==f.objectId||current.nodeId!==f.nodeId||f.pressurePa.length!==4)
      throw new RangeError('Footing pressure identity mismatch');
    input.delete(f.id);
    const {lengthM:L,widthM:B,centerM}=current,area=L*B;
    const node=nodes.get(f.nodeId),dx=centerM[0]-node.position[0],dy=centerM[1]-node.position[1];
    const [mm,mp,pm,pp]=f.pressurePa;
    const verticalN=area*(mm+mp+pm+pp)/4;
    const mxNm=area*B*((mp-mm)+(pp-pm))/24+dy*verticalN;
    const myNm=-area*L*((pm-mm)+(pp-mp))/24-dx*verticalN;
    const scaleN=Math.max(1e-30,verticalN),scaleNm=scaleN*Math.max(L,B);
    const relativeForceError=Math.abs(verticalN-node.reaction[2])/scaleN;
    const relativeMomentError=Math.max(Math.abs(mxNm-node.reaction[3]),Math.abs(myNm-node.reaction[4]))/scaleNm;
    if(![verticalN,mxNm,myNm,relativeForceError,relativeMomentError].every(Number.isFinite)||
       Math.max(relativeForceError,relativeMomentError)>1e-8)
      throw new RangeError('Corner pressure and frame support reactions differ');
    return {footingId:f.id,objectId:f.objectId,nodeId:f.nodeId,verticalN,mxNm,myNm,relativeForceError,relativeMomentError};
  });
}

function combinationRows(review,columns,gap){
  return review.calculationBook.cases.map((c,i)=>{
    const solved=review.coupled.combinations.results[i];
    if(solved.id!==c.id||solved.result.modelSHA256!==c.modelSHA256||
        solved.result.sourceModelSHA256!==review.project.sha256||solved.result.sourceRevision!==review.project.revision)
      throw new RangeError('Whole-building static source mismatch');
    const nodes=new Map(solved.result.frameNodes.map(n=>[n.id,n]));
    const columnResponses=columns.map(pair=>{
      const lo=nodes.get(pair.lowerNodeId).displacement,hi=nodes.get(pair.upperNodeId).displacement;
      const dxM=hi[0]-lo[0],dyM=hi[1]-lo[1],shorteningM=lo[2]-hi[2];
      return {...pair,dxM,dyM,shorteningM,horizontalDriftRatio:Math.hypot(dxM,dyM)/pair.heightM};
    });
    const cuts=c.storeyCutReview.cuts;
    for(const cut of cuts)if(cut.status!=='balanced')
      gap('blocked-storey-cut','截面未闭合，保留阻断原因，禁止填零',{caseId:c.id,elevationM:cut.elevationM});
    for(const f of review.floors){
      const matches=cuts.filter(v=>close(v.elevationM,f.elevationM));
      if(matches.length!==1)gap('missing-unique-storey-cut','楼层标高缺少唯一截面记录',{caseId:c.id,levelId:f.levelId});
    }
    const w=c.independentGlobalWrench;
    return {id:c.id,modelSHA256:c.modelSHA256,appliedZN:c.appliedZN,reactionZN:c.reactionZN,
      relativeVerticalError:c.relativeVerticalError,relativeForceError:w.relativeForceError,relativeMomentError:w.relativeMomentError,
      peakFrameTranslationM:c.peakFrameTranslationM,minFootingCornerPressurePa:c.minFootingCornerPressurePa,
      storeyCuts:cuts,columnResponses,footingReactions:footingReactions(solved,nodes)};
  });
}

function staticReport(review,packet){
  const gaps=[];
  const gap=(code,message,loc={})=>gaps.push({code,message,levelId:loc.levelId??null,objectId:loc.objectId??null,
    caseId:loc.caseId??null,nodeId:loc.nodeId??null,elevationM:loc.elevationM??null});
  const levels=new Map(review.floors.map(v=>[v.levelId,v]));
  if(!levels.size||new Set(review.floors.map(v=>v.buildingId)).size!==1)
    gap('single-building-scope-required','当前复核只支持单栋楼的完整结构范围');
  if(!review.connectivity)gap('review-required','缺少节点连接、六自由度支座和预期梁跨审查');
  if(!review.coupled)gap('calculation-required','缺少已审查的材料、截面、工况、组合与墙板基础条件');
  for(const v of review.connectivity?.existingIssues??[])gap(v.code,'拓扑审查存在未解决项',v);
  for(const v of review.connectivity?.interiorContacts??[])gap('unresolved-interior-contact','节点落在未分段杆件内部',v);
  for(const o of review.structuralObjects)if(o.phase!=='demolished'&&!o.analysisId)
    gap(o.sourceExcluded?'source-excluded':'unrepresented-object',o.sourceExcluded?'来源对象禁止进入求解':'当前分析未覆盖该构件',o);
  for(const v of review.openings)if(v.phase!=='demolished'&&!v.meshMatched)
    gap('unmatched-opening','洞口尚未绑定分析网格',v);
  for(const f of levels.values()){
    if(f.gapToNextM!==null&&!close(f.gapToNextM,0))gap('discontinuous-storey','楼层存在间隙或重叠',f);
    if(!f.liveCounts.column)gap('no-live-column','本层缺少柱对象',f);
    if(!f.liveCounts.beam)gap('no-live-beam','本层缺少梁对象',f);
    if(!f.explicitSlabIds.length)gap('no-explicit-slab','本层缺少显式楼板',f);
  }
  const columns=review.coupled?reviewedColumns(review,packet,levels,gap):[];
  const cases=review.coupled?combinationRows(review,columns,gap):[];
  const status=review.coupled?(gaps.length?'selected-static':'whole-static-candidate'):review.stage;
  return {format:'tensorarchitect-whole-building-static',schemaVersion:1,status,
    projectId:review.project.id,sourceRevision:review.project.revision,projectSHA256:review.project.sha256,
    packetSHA256:review.packetSHA256,reviewSHA256:review.reviewSHA256,
    combinationResultSHA256:review.calculationBook?.combinationResultSHA256??null,
    coverage:review.coverage,floors:review.floors,gaps,cases,units:review.units,
    outstandingReviews:review.missing,wholeBuildingVerified:false,engineeringApproved:false,readyForConstruction:false,
    limitations:['仅核对当前 BIM 中的单栋连续框架、显式楼板、膜墙和全接触基础的线弹性静力计算范围，无法发现未建模且无预期记录的对象。',
      '柱端相对水平位移按同一组合的两方向合量除以竖向间距，轴向缩短取下端减上端竖向位移。未假设刚性楼板，未作规范限值判断。',
      '组合只包含输入声明的作用，未补自重、设防参数或未申报的荷载。物理传力、稳定、抗震、承载力及施工放行仍需独立复核。']};
}

function schedules(report){
  const prefix=[report.projectSHA256,report.sourceRevision,report.packetSHA256];
  const table=(header,data)=>csv([['projectSHA256','sourceRevision','packetSHA256',...header],...data.map(row=>[...prefix,...row])]);
  const byCase=['caseId','modelSHA256'];
  return {
    'gaps.csv':table(['code','levelId','objectId','nodeId','caseId','elevationM','message'],
      report.gaps.map(g=>[g.code,g.levelId,g.objectId,g.nodeId,g.caseId,g.elevationM,g.message])),
    'balance.csv':table([...byCase,'appliedZN','reactionZN','relativeVerticalError','relativeForceError','relativeMomentError','peakFrameTranslationM','minFootingCornerPressurePa'],
      report.cases.map(c=>[c.id,c.modelSHA256,c.appliedZN,c.reactionZN,c.relativeVerticalError,c.relativeForceError,c.relativeMomentError,c.peakFrameTranslationM,c.minFootingCornerPressurePa])),
    'footing-reactions.csv':table([...byCase,'footingId','objectId','nodeId','verticalN','mxNm','myNm','relativeForceError','relativeMomentError'],
      report.cases.flatMap(c=>c.footingReactions.map(v=>[c.id,c.modelSHA256,v.footingId,v.objectId,v.nodeId,v.verticalN,v.mxNm,v.myNm,v.relativeForceError,v.relativeMomentError]))),
    'storey-cuts.csv':table([...byCase,'elevationM','status','FxN','FyN','FzN','MxNm','MyNm','MzNm','relativeForceError','relativeMomentError'],
      report.cases.flatMap(c=>c.storeyCuts.map(v=>[c.id,c.modelSHA256,v.elevationM,v.status,...(v.transfer??Array(6).fill(null)),v.forceResidual,v.momentResidual]))),
    'column-response.csv':table([...byCase,'levelId','objectId','memberId','lowerNodeId','upperNodeId','heightM','dxM','dyM','shorteningM','horizontalDriftRatio'],
      report.cases.flatMap(c=>c.columnResponses.map(v=>[c.id,c.modelSHA256,v.levelId,v.objectId,v.memberId,v.lowerNodeId,v.upperNodeId,v.heightM,v.dxM,v.dyM,v.shorteningM,v.horizontalDriftRatio])))
  };
}

/** The structural packet is bound to project content and topology. Rebuild its
 * review on a fresh project-only workspace so unrelated task edits do not
 * change the calculation bytes. The caller separately binds the delivery. */
export async function runWholeBuildingStatic(workspace,packet={}, {legacyV1=false,legacyV2=false}={}){
  const input=structuredClone(checkJSON(workspace));
  packet=structuredClone(checkJSON(packet));
  const project=input.format===PRODUCTION_FORMAT?normalizeDesignProduction(input).project:input;
  if(!project)throw new RangeError('Current BIM required');
  if(!packet||typeof packet!=='object'||Array.isArray(packet))throw new TypeError('Building packet required');
  const {cageReview,...analysis}=packet;
  if(cageReview!==undefined&&(legacyV1||!analysis.rcReview?.hoopReview))
    throw new RangeError('Cage reference requires a current reviewed hoop result and v2 attachment');
  const skyline=analysis.conditions?.staticSolver==='skyline-v1';
  if(skyline && (legacyV1||legacyV2))throw new RangeError('Skyline analysis requires a v3 structural attachment');
  const review=await buildBuildingReview(project,analysis);
  const body=staticReport(review,analysis);
  const details=review.coupled&&!legacyV1?await buildWholeMemberFiles(project,packet,review,{includeJoints:!legacyV2}):null;
  if(details){
    body.schemaVersion=skyline||details.summary.jointReview?3:2;
    if(skyline){
      body.staticSolver=review.coupled.combinations.results.map(({id,result})=>{
        const {staticSolver,freeBackwardError,forceResidual,momentResidual,energyResidual}=result.execution;
        if(staticSolver?.method!=='skyline-v1')throw new RangeError('Missing skyline execution record');
        return {id,frameNodes:result.scope.frameNodes,...staticSolver,freeBackwardError,forceResidual,momentResidual,energyResidual};
      });
    }
    body.memberReview=details.summary;
    // The analytical review binds its own inputs. The outer report additionally
    // covers the separate explicit assignment of longitudinal bars.
    body.packetSHA256=await hashJSON(packet);
  }
  const report=JSON.parse(json(checkJSON(body)));
  // The existing cross-level wall witness encodes frame and fragment keys in
  // their original insertion order. Preserve it when replaying the input. The
  // semantic hash is canonical, the delivery manifest also binds the bytes.
  const files={'whole-static.json':json(report),'review.json':json(review),
    'packet.json':JSON.stringify(packet)+'\n',...schedules(report),...details?.files};
  return {report,reportSHA256:await hashJSON(report),files};
}
