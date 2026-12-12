/** Explicit current-BIM frame/footing geometry -> existing discrete RC section witnesses. */
import {normalizeBuildingProject,buildingProjectKey} from '../building-project.js';
import {listBimObjects} from '../bim-model.js';
import {buildStructuralModelFromBim} from '../structural-design.js';
import {assembleRcFootingClosedCage} from '../structural-detailing/rc-footing-closed-cage.js';
import {createRcClosedHoopGeometry} from '../structural-detailing/rc-closed-hoop-geometry.js';
import {selectRcFootingULinkShearPitch} from '../structural-detailing/rc-footing-u-link-shear-pitch.js';
import {assembleRcFootingSelectedOpenCage} from '../structural-detailing/rc-footing-selected-open-cage.js';
import {createRcULinkGeometry} from '../structural-detailing/rc-u-link-geometry.js';
import {selectRcFootingLongitudinal} from '../structural-detailing/rc-footing-longitudinal-selection.js';
import {recoverCoupledFootingActions} from '../structural/coupled-footing-actions.js';
import {replayRcFootingBiaxial} from '../structural-detailing/rc-footing-biaxial-replay.js';
import {checkJSON,plain,hashJSON,unique} from '../production-data.js';
export const FOOTING_RC_TOOL='structure.rc.footing-biaxial.bim';
export const FOOTING_LONGITUDINAL_TOOL='structure.rc.footing-longitudinal.bim';
export const FOOTING_OPEN_CAGE_TOOL='structure.rc.footing-open-cage.bim';
export const FOOTING_SHEAR_PITCH_TOOL='structure.rc.footing-u-link-shear-pitch.bim';
export const FOOTING_CLOSED_CAGE_TOOL='structure.rc.footing-closed-cage.bim';
const example={project:null,replay:null},TOL=1e-8;
const limits=['仅一个明确静态工况，所有声明杆件轴线和轴对齐矩形基础顶面参考位置与当前 BIM 核对；板墙实体对应尚未验证。','仅已选竖直矩形柱的截面几何尺寸与方向、两端及中点同时轴力双轴弯矩平衡见证；剪扭保留但未验算。','有效刚度、钢筋布置、材料本构、荷载和土体参数均由显式来源输入，未验证真实材料/地勘；基础顶面不是实际土体接触面。','不是完整结构体系、连续长度、承载力、配筋施工设计或规范批准。'];
const longLimits=[...limits,'有限目录内最小名义直筋质量；等面积方形补丁近似，仅三处平衡见证。','圆筋网格为贯通直筋参考实体，零端退距；未设计锚固、搭接、箍筋或实际端部构造。'];
const cageLimits=[...longLimits,'仅显式开口U筋与已选纵筋参考组合，保留未证实状态；不等同闭合抗震箍筋。','局部截面、名义站位与净距，不验证剪扭承载力、锚固、搭接、实际安装或规范。'];
const pitchLimits=[...cageLimits,'只检查单工况单向剪力的给定理想化两腿钢筋项；端部双倍偏距计入有效间距，不计混凝土贡献。','正交剪力或扭矩超出内核舍入范围、候选不足或笼几何未证实，禁止输出选中参考实体。'];
const closedLimits=[...longLimits,'同工况剪扭理想横向钢筋项与名义闭合圆角箍几何；显式有效面积、力臂及应力不代表规范抗力。','几何闭合不等同受力闭合；不验证混凝土压杆、纵向抗扭、锚固搭接、接头或抗震构造，不回写正式物理BIM。'];
const col=(key,label,unit)=>({key,label,...(unit?{unit}:{})});
const fail=m=>{throw new RangeError(m);};
const dist=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export function listFootingRcProductionTools(){return [{id:FOOTING_RC_TOOL,name:'当前 BIM 地基耦合柱截面平衡见证',discipline:'structure',description:'重放明确静态地基耦合计算，核对当前框架轴线、基础几何和选定柱截面，保留同时六分量作用与三处截面见证。',inputExample:example,inputUnits:{length:'m'},limitations:limits,sources:[]},{id:FOOTING_LONGITUDINAL_TOOL,name:'当前 BIM 地基耦合纵筋候选与参考实体',discipline:'structure',description:'复用同一当前模型及内力回放，筛查显式纵筋候选，输出名义直筋几何及量表。',inputExample:example,inputUnits:{length:'m'},limitations:longLimits,sources:[]},{id:FOOTING_OPEN_CAGE_TOOL,name:'当前 BIM 纵筋与开口U筋笼参考交付',discipline:'structure',description:'绑定同一当前BIM及已选纵筋摘要，复用开口U筋间距、净距和内包络核验，输出名义钢筋笼。',inputExample:example,inputUnits:{length:'m'},limitations:cageLimits,sources:[]},{id:FOOTING_SHEAR_PITCH_TOOL,name:'当前 BIM 单向剪力与开口U筋间距候选',discipline:'structure',description:'按明确提供的理想化钢筋项、实际站距和当前模型筛查间距候选，输出名义钢筋笼及计算依据。',inputExample:example,inputUnits:{length:'m'},limitations:pitchLimits,sources:[]},{id:FOOTING_CLOSED_CAGE_TOOL,name:'当前 BIM 剪扭闭箍候选与参考钢筋笼',discipline:'structure',description:'核对当前模型与已选纵筋，复用同工况剪扭、闭箍站位及内包络筛查，交付名义钢筋量表与参考几何。',inputExample:example,inputUnits:{length:'m'},limitations:closedLimits,sources:[]}];}
export function footingRcObjectIds(raw){const q=(['tensorarchitect-rc-footing-selected-open-cage','tensorarchitect-rc-footing-u-link-shear-pitch','tensorarchitect-rc-footing-closed-cage'].includes(raw.replay?.format)?raw.replay.selectionInput:raw.replay)?.recoveryInput?.feedbackInput;return [...(Array.isArray(q?.model?.frame?.members)?q.model.frame.members.map(m=>m?.objectId):[]),...(Array.isArray(q?.footings)?q.footings.map(f=>f?.objectId):[])];}
export async function runFootingRcProductionTool(toolId,raw){
 if(toolId===FOOTING_OPEN_CAGE_TOOL)return runOpenCage(raw);
 if(toolId===FOOTING_SHEAR_PITCH_TOOL)return runShearPitch(raw);
 if(toolId===FOOTING_CLOSED_CAGE_TOOL)return runClosedCage(raw);
 if(![FOOTING_RC_TOOL,FOOTING_LONGITUDINAL_TOOL].includes(toolId))fail('未知地基截面工具');checkJSON(raw);plain(raw,Object.keys(example),'地基截面输入');
 const project=normalizeBuildingProject(raw.project),projectSHA256=await hashJSON(project),p=raw.replay,q=p?.recoveryInput?.feedbackInput,frame=q?.model?.frame;
 if(project.schemaVersion!==2||p?.expectedSourceModelSHA256!==projectSHA256||p?.expectedSourceRevision!==project.revision||q?.expectedSourceModelSHA256!==projectSHA256||q?.expectedSourceRevision!==project.revision||frame?.sourceModelHash!==projectSHA256||frame?.sourceRevision!==project.revision)fail('当前完整BIM摘要或修订不符');
 const objectIds=unique(footingRcObjectIds(raw),'完整杆件及基础对象');
 const mapped=await buildStructuralModelFromBim({project,modelId:frame.id,name:frame.name,basis:frame.basis,toleranceM:TOL,nodes:frame.nodes,memberAssignments:frame.members,materials:frame.materials,sections:frame.sections,loadCases:frame.loadCases,combinations:frame.combinations,assumptions:frame.assumptions});
 if(!mapped.results.model)fail('框架轴线或节点映射未通过');
 const objects=new Map(listBimObjects(project).map(o=>[o.id,o])),selected=objects.get(p.objectId),member=frame.members.find(m=>m.id===p.memberId);
 if(!selected||selected.category!=='column'||selected.source!=='bim'||selected.phase==='demolished'||selected.geometry?.kind!=='box'||member?.objectId!==selected.id)fail('仅支持选定当前竖直矩形柱');
 const buildingId=selected.buildingId,feet=q.footings.map(f=>{const o=objects.get(f.objectId),g=o?.geometry,level=project.levels.find(l=>l.id===o?.levelId),b=project.buildings.find(b=>b.id===level?.buildingId);if(!o||o.category!=='foundation'||o.phase==='demolished'||o.source!=='bim'||g?.kind!=='box'||!b||b.id!==buildingId||g.rotation%360!==0)fail('仅支持同楼栋轴对齐矩形基础');const center=[b.x+g.x+g.width/2,b.y+g.y+g.depth/2,level.elevation+g.z+g.height];if(dist(center,f.centerM)>TOL||Math.abs(g.width-f.lengthM)>TOL||Math.abs(g.depth-f.widthM)>TOL)fail('基础顶面参考坐标或平面尺寸不符');return {objectId:o.id,nodeId:f.nodeId,centerM:center,lengthM:g.width,widthM:g.depth,source:f.source};});
 if(frame.members.some(m=>objects.get(m.objectId)?.buildingId!==buildingId))fail('声明框架须同一楼栋');
 const longitudinal=toolId===FOOTING_LONGITUDINAL_TOOL;
 const analysis=longitudinal?await selectRcFootingLongitudinal(p):await replayRcFootingBiaxial(p);
 const localAxes=longitudinal?(await recoverCoupledFootingActions(p.recoveryInput)).frameMembers.find(m=>m.id===p.memberId).localAxes:analysis.localAxes;
 const g=selected.geometry,r=g.rotation*Math.PI/180,widthAxis=[Math.cos(r),Math.sin(r),0],depthAxis=[-Math.sin(r),Math.cos(r),0];
 const dimensions=axis=>{const v=localAxes[axis[1]==='y'?1:2].map(x=>axis[0]==='-'?-x:x);if(Math.abs(Math.abs(dot(v,widthAxis))-1)<=TOL&&Math.abs(dot(v,depthAxis))<=TOL&&Math.abs(v[2])<=TOL)return g.width;if(Math.abs(Math.abs(dot(v,depthAxis))-1)<=TOL&&Math.abs(dot(v,widthAxis))<=TOL&&Math.abs(v[2])<=TOL)return g.depth;fail('截面轴与矩形柱物理方向不符');};
 if(Math.abs(p.section.widthMm/1000-dimensions(p.sectionAxes.x))>TOL||Math.abs(p.section.depthMm/1000-dimensions(p.sectionAxes.y))>TOL)fail('截面尺寸与当前柱不符');
 const association={projectSHA256,projectKey:buildingProjectKey(project),sourceRevision:project.revision,buildingId,objectIds,selectedObjectId:selected.id,objectHashes:await Promise.all(objectIds.map(async objectId=>{const o=objects.get(objectId),level=project.levels.find(l=>l.id===o.levelId);return {objectId,sha256:await hashJSON({object:project.bim.elements.find(e=>e.id===objectId)??null,level,building:project.buildings.find(b=>b.id===level.buildingId),category:o.category,source:o.source,geometry:o.geometry,typeId:o.typeId,materialId:o.materialId})};})),frameAxisToleranceM:TOL,plateWallPhysicalMappingVerified:false,engineeringConditionsVerified:false};
 if(longitudinal){
  const passed=analysis.status==='discrete-candidate-selected',solids=analysis.selectedSolids;
  const selectedTrial=analysis.trials.find(t=>t.id===analysis.selectedCandidateId)??null;
  const tables=[{id:'longitudinal-candidates',title:'纵筋候选筛查（非规范设计）',columns:[col('id','候选'),col('diameterMm','直径','mm'),col('barCount','根数'),col('steelAreaMm2','钢筋面积','mm²'),col('nominalMassKg','名义质量','kg'),col('status','状态'),col('reasons','原因')],rows:analysis.trials.map(({id,diameterMm,barCount,steelAreaMm2,nominalMassKg,status,reasons})=>({id,diameterMm,barCount,steelAreaMm2,nominalMassKg,status,reasons}))},{id:'longitudinal-bars',title:'所选贯通直筋参考明细',columns:[col('id','钢筋'),col('diameterMm','直径','mm'),col('lengthMm','长度','mm'),col('massKg','名义质量','kg'),col('actualCoverMm','侧保护层','mm'),col('startMm','起点','mm'),col('endMm','终点','mm')],rows:(solids?.solids??[]).map(({id,diameterMm,lengthMm,massKg,actualCoverMm,startMm,endMm})=>({id,diameterMm,lengthMm,massKg,actualCoverMm,startMm,endMm}))},{id:'longitudinal-witnesses',title:'所选候选三站截面见证',columns:[col('station','位置'),col('axialKN','轴压','kN'),col('momentXKNm','Mx','kN·m'),col('momentYKNm','My','kN·m'),col('residual','残差')],rows:(selectedTrial?.sectionalReplay.actions??[]).map(a=>({station:a.station,...a.demand,residual:a.sectionalCheck.maxScaledResidual}))}];
  const diagrams=solids?[[0,2,'xz'],[1,2,'yz']].map(([i,j,k])=>({id:'longitudinal-'+k,title:'纵筋中心线参考 '+k,kind:'geometry',units:'m',lines:solids.solids.map(b=>({a:[b.startMm[i]/1000,b.startMm[j]/1000],b:[b.endMm[i]/1000,b.endMm[j]/1000]})),notes:['贯通直筋参考，未设计锚固、搭接、箍筋或规范构造。']})):[];
  return {toolId,discipline:'structure',version:'1.0.0',status:passed?'calculated':'requires-correction',results:{analysis,association,frameMapping:mapped.results.mapping,coverage:mapped.results.coverage,footings:feet},tables,diagrams,issues:passed?[]:[{id:'longitudinal-unproven',severity:'error',message:'无已建立三站平衡见证的候选，阻断后续任务。'}],limitations:longLimits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 }
 const stationRows=analysis.actions.map(a=>({station:a.station,xM:a.xM,...a.frameActionsSI,...a.demand,residual:a.sectionalCheck.maxScaledResidual,status:a.sectionalCheck.status}));
 const tables=[{id:'footing-rc-stations',title:'同时六分量截面作用（非设计包络）',columns:[col('station','位置'),col('xM','轴距','m'),...['N','Vy','Vz','T','My','Mz'].map(k=>col(k,k,['N','Vy','Vz'].includes(k)?'N':'N·m'))],rows:stationRows},{id:'footing-rc-witnesses',title:'三处轴力与双轴弯矩平衡见证',columns:[col('station','位置'),col('axialKN','轴压','kN'),col('momentXKNm','Mx','kN·m'),col('momentYKNm','My','kN·m'),col('residual','残差'),col('status','状态')],rows:stationRows},{id:'footing-rc-frame-map',title:'当前BIM框架轴线映射',drawingPolicy:'report-only',drawingReason:'保留全部实际杆件轴线核对，不声称板墙实体或配筋已完成。',columns:[col('memberId','杆件'),col('objectId','对象'),col('lengthM','长度','m'),col('axisDeviationM','轴线偏差','m')],rows:mapped.results.mapping},{id:'footing-rc-foundations',title:'基础顶面参考几何及来源',columns:[col('objectId','对象'),col('nodeId','节点'),col('centerM','中心','m'),col('lengthM','长度','m'),col('widthM','宽度','m'),col('source','来源')],rows:feet}];
 const nodes=new Map(frame.nodes.map(n=>[n.id,n.position])),a=nodes.get(member.from),b=nodes.get(member.to),diagrams=[[0,2,'xz'],[1,2,'yz']].map(([i,j,k])=>({id:'footing-rc-'+k,title:'已核对柱轴线 '+k,kind:'geometry',units:'m',lines:[{a:[a[i],a[j]],b:[b[i],b[j]]}],notes:['仅分析轴线定位，不是结构配筋施工图。']}));
 const passed=analysis.status==='discrete-equilibrium-witnesses';return {toolId,discipline:'structure',version:'1.0.0',status:passed?'calculated':'requires-correction',results:{analysis,association,frameMapping:mapped.results.mapping,coverage:mapped.results.coverage,footings:feet},tables,diagrams,issues:passed?[]:[{id:'footing-rc-unproven',severity:'error',message:'一处或多处截面平衡见证未能建立，阻断后续任务。'}],limitations:limits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}

/** Replay current-model selection before the existing nominal cage assembly. */
async function runOpenCage(raw){
 checkJSON(raw);plain(raw,Object.keys(example),'钢筋笼输入');
 const p=raw.replay;plain(p,['format','schemaVersion','selectionInput','expectedSelectionSHA256','link'],'选筋钢筋笼');
 // Reuse exactly the same current-BIM geometry and section gate as longitudinal production.
 const upstream=await runFootingRcProductionTool(FOOTING_LONGITUDINAL_TOOL,{project:raw.project,replay:p.selectionInput});
 const selected=upstream.results.analysis;
 if(await hashJSON(selected)!==p.expectedSelectionSHA256)fail('纵筋选择结果摘要不符');
 const analysis=await assembleRcFootingSelectedOpenCage(p);
 return presentOpenCage(p,upstream,selected,analysis);
}
async function presentOpenCage(p,upstream,selected,analysis){
 const passed=analysis.status==='nominal-open-cage-demonstrated';
 const association={...upstream.results.association,selectionSHA256:analysis.selectionSHA256,selectedCandidateId:analysis.selectedCandidateId,cageSHA256:analysis.cageSHA256};
 const g=analysis.geometry,q=analysis.quantities,diag=analysis.diagnostics;
 const tables=[{id:'open-cage-quantities',title:'参考钢筋笼名义数量（非施工计量）',columns:[col('kind','类别'),col('count','根/件数'),col('lengthMm','名义长度','mm'),col('massKg','名义质量','kg')],rows:q?[{kind:'纵筋',count:q.longitudinalCount,lengthMm:q.longitudinalLengthMm,massKg:g.longitudinal.reduce((s,b)=>s+b.massKg,0)},{kind:'开口U筋',count:q.linkCount,lengthMm:q.linkLengthMm,massKg:g.transverse.reduce((s,b)=>s+b.massKg,0)},{kind:'合计',count:q.longitudinalCount+q.linkCount,lengthMm:q.longitudinalLengthMm+q.linkLengthMm,massKg:q.totalMassKg}]:[]},{id:'open-cage-stations',title:'显式U筋站位',columns:[col('stationMm','轴向位置','mm'),col('status','检查状态')],rows:(diag?.layout?.stationsUm??[]).map(v=>({stationMm:v/1000,status:passed?'nominal':'待修正'}))},{id:'open-cage-placement',title:'纵筋相对名义内包络',columns:[col('barId','钢筋'),col('marginMm','余量','mm'),col('pass','给定条件')],rows:diag?.innerPlacement??[]}];
 const diagrams=[];
 if(passed){
  const l=p.link,layout=p.selectionInput.layout,link=createRcULinkGeometry({geometrySource:l.geometrySource,densitySource:layout.densitySource,diameterMm:l.diameterMm,outerWidthMm:l.outerWidthMm,outerHeightMm:l.outerHeightMm,innerRadiusMm:l.innerRadiusMm,tailLengthMm:l.tailLengthMm,densityKgM3:layout.densityKgM3,chordToleranceMm:l.chordToleranceMm});
  if(await hashJSON(link.segments)!==await hashJSON(g.linkCenterline))fail('U筋中心线复算不一致');
  const trial=selected.trials.find(t=>t.id===selected.selectedCandidateId),m=v=>v/1000,pts=link.polylineMm.map(p=>p.map(m));
  diagrams.push({id:'open-cage-section',title:'开口U筋及纵筋局部截面参考',kind:'geometry',units:'m',lines:pts.slice(1).map((b,i)=>({a:pts[i],b})),circles:trial.bars.map(b=>({center:[m(b.xMm),m(b.yMm)],radius:m(b.diameterMm/2)})),notes:['局部截面坐标；U筋为中心线弦段，非闭合箍。','不表示锚固、抗震或规范构造批准。']});
  for(const [i,key] of [[0,'xz'],[1,'yz']]){const k=i===0?'xMm':'yMm',coords=pts.map(p=>p[i]),lo=Math.min(...coords),hi=Math.max(...coords),length=selected.selectedSolids.lengthMm;
   const lines=trial.bars.map(b=>({a:[m(b[k]),0],b:[m(b[k]),m(length)]}));for(const v of diag.layout.stationsUm)lines.push({a:[lo,v/1e6],b:[hi,v/1e6]});
   diagrams.push({id:'open-cage-'+key,title:'纵筋及U筋中心线投影 '+key,kind:'geometry',units:'m',lines,notes:['局部轴向坐标及名义站位；不代表配筋施工图。']});}
 }
 return {toolId:FOOTING_OPEN_CAGE_TOOL,discipline:'structure',version:'1.0.0',status:passed?'calculated':'requires-correction',results:{analysis,association,frameMapping:upstream.results.frameMapping,coverage:upstream.results.coverage,footings:upstream.results.footings},tables,diagrams,issues:passed?[]:[{id:'open-cage-unproven',severity:'error',message:'钢筋笼名义布置未证实：'+analysis.reasons.join(', ')}],limitations:cageLimits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}

/** Only a demonstrated pitch candidate may supply geometry to the existing presentation. */
async function runShearPitch(raw){
 checkJSON(raw);plain(raw,Object.keys(example),'U筋间距输入');
 const p=raw.replay;plain(p,['format','schemaVersion','selectionInput','expectedSelectionSHA256','link','shearModel','candidates'],'剪力间距候选');
 const upstream=await runFootingRcProductionTool(FOOTING_LONGITUDINAL_TOOL,{project:raw.project,replay:p.selectionInput}),selected=upstream.results.analysis;
 if(await hashJSON(selected)!==p.expectedSelectionSHA256)fail('纵筋选择结果摘要不符');
 const analysis=await selectRcFootingULinkShearPitch(p),passed=analysis.status==='nominal-shear-pitch-selected';
 if(analysis.selectionSHA256!==p.expectedSelectionSHA256)fail('间距结果纵筋摘要不符');
 const association={...upstream.results.association,selectionSHA256:analysis.selectionSHA256,selectedCandidateId:analysis.selectedLongitudinalCandidateId,selectedPitchCandidateId:analysis.selectedPitchCandidateId,selectedCageResultSHA256:null};
 const d=analysis.demand,model=analysis.shearModel;
 const tables=[{id:'shear-pitch-basis',title:'给定单向钢筋剪力项及来源（非规范承载力）',columns:[col('metric','项目'),col('value','值'),col('unit','单位')],rows:[{metric:'截面y向剪力',value:d?.sectionYShearN??null,unit:'N'},{metric:'截面x向剪力',value:d?.sectionXShearN??null,unit:'N'},{metric:'扭矩',value:d?.torsionNm??null,unit:'N·m'},{metric:'理论间距上限',value:d?.requiredPitchUpperBoundMm??null,unit:'mm'},{metric:'有效力臂',value:model.leverArmMm,unit:'mm'},{metric:'给定有效钢筋应力',value:model.effectiveSteelStressMPa,unit:'MPa'},{metric:'cotθ',value:model.cotTheta},{metric:'理想化模型',value:model.formula},{metric:'适用性来源',value:model.source},{metric:'钢筋来源',value:model.steelSource}]},{id:'shear-pitch-candidates',title:'U筋间距候选及实际有效间距',columns:[col('id','候选'),col('maximumPitchUm','名义间距上限','μm'),col('effectivePitchMm','有效间距','mm'),col('steelShearTermN','理想钢筋项','N'),col('utilization','利用率'),col('nominalLinkMassKg','U筋名义质量','kg'),col('status','状态'),col('reasons','原因')],rows:analysis.trials.map(({id,maximumPitchUm,effectivePitchMm,steelShearTermN,utilization,nominalLinkMassKg,status,reasons})=>({id,maximumPitchUm,effectivePitchMm,steelShearTermN,utilization,nominalLinkMassKg,status,reasons}))}];
 let diagrams=[];
 if(passed){
  const cage=analysis.selectedCage,trial=analysis.trials.find(t=>t.id===analysis.selectedPitchCandidateId);
  const digest=await hashJSON(cage);
  if(!trial||trial.cageSHA256!==digest||cage.selectionSHA256!==analysis.selectionSHA256||await hashJSON(cage.geometry.longitudinal)!==await hashJSON(selected.selectedSolids.solids))fail('选中钢筋笼摘要或纵筋身份不符');
  association.selectedCageResultSHA256=digest;
  const presentation=await presentOpenCage(p,upstream,selected,cage);
  tables.push(...presentation.tables);diagrams=presentation.diagrams;
 }else if(analysis.selectedCage!==null)fail('未证实候选不得提供钢筋笼');
 return {toolId:FOOTING_SHEAR_PITCH_TOOL,discipline:'structure',version:'1.0.0',status:passed?'calculated':'requires-correction',results:{analysis,association,frameMapping:upstream.results.frameMapping,coverage:upstream.results.coverage,footings:upstream.results.footings},tables,diagrams,issues:passed?[]:[{id:'shear-pitch-unproven',severity:'error',message:'U筋间距未证实：'+analysis.reasons.join(', ')}],limitations:pitchLimits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}

/** Preserve the same physical column/footing gate and replay the specialist closed-cage solver. */
async function runClosedCage(raw){
 checkJSON(raw);plain(raw,Object.keys(example),'闭箍钢筋笼输入');
 const p=raw.replay;plain(p,['format','schemaVersion','selectionInput','expectedSelectionSHA256','hoop','shearModel','candidates'],'闭箍候选');
 const upstream=await runFootingRcProductionTool(FOOTING_LONGITUDINAL_TOOL,{project:raw.project,replay:p.selectionInput}),selected=upstream.results.analysis;
 if(await hashJSON(selected)!==p.expectedSelectionSHA256)fail('纵筋选择结果摘要不符');
 const analysis=await assembleRcFootingClosedCage(p),passed=analysis.status==='nominal-closed-cage-demonstrated',d=analysis.diagnostics,sc=d?.screen,g=analysis.geometry,q=analysis.quantities,sch=analysis.schedule;
 if(analysis.selectionSHA256!==p.expectedSelectionSHA256||analysis.objectId!==upstream.results.association.selectedObjectId||analysis.sourceModelSHA256!==upstream.results.association.projectSHA256)fail('闭箍结果与当前构件来源不符');
 const association={...upstream.results.association,selectionSHA256:analysis.selectionSHA256,selectedPitchCandidateId:analysis.selectedPitchCandidateId,geometrySHA256:null,scheduleSHA256:null};
 const tables=[{id:'closed-cage-actions',title:'同工况三站剪扭作用（非完整包络）',columns:[col('xM','轴距','m'),col('VxN','Vx','N'),col('VyN','Vy','N'),col('torqueNmm','扭矩','N·mm')],rows:d?.actions??[]},{id:'closed-cage-pitch',title:'闭箍实际间距候选（理想横向钢筋项）',columns:[col('id','候选'),col('maximumPitchUm','名义上限','μm'),col('effectivePitchUm','有效间距','μm'),col('maxUtilization','最大利用率'),col('count','箍数'),col('admitted','通过给定条件'),col('reasons','原因')],rows:(sc?.trials??[]).map(t=>({id:t.id,maximumPitchUm:t.maximumPitchUm,effectivePitchUm:t.effectivePitchUm,maxUtilization:t.maxUtilization,count:t.layout?.count??null,...d.trialAdmission.find(a=>a.id===t.id)}))},{id:'closed-cage-leg-demand',title:'四腿有符号理想需求（非规范抗力）',columns:[col('caseId','工况'),col('leg','箍腿'),col('demand','需求','N/mm'),col('pitchLimitMm','理想间距上限','mm')],rows:(sc?.cases??[]).flatMap(c=>Object.entries(c.signedLegDemandNPerMm).map(([leg,demand])=>({caseId:c.id,leg,demand,pitchLimitMm:sc.pitchLimitMm})))},{id:'closed-cage-placement',title:'纵筋相对闭箍内包络',columns:[col('barId','钢筋'),col('marginMm','余量','mm'),col('pass','给定条件')],rows:d?.innerPlacement??[]},{id:'closed-cage-quantities',title:'闭箍钢筋笼名义量（非施工计量）',columns:[col('kind','类别'),col('count','根数'),col('lengthMm','名义长度','mm'),col('massKg','名义质量','kg')],rows:q?[{kind:'纵筋',count:q.longitudinalCount,lengthMm:q.longitudinalLengthMm,massKg:q.longitudinalMassKg},{kind:'闭箍',count:q.hoopCount,lengthMm:q.hoopLengthMm,massKg:q.hoopMassKg},{kind:'合计',count:q.longitudinalCount+q.hoopCount,lengthMm:q.longitudinalLengthMm+q.hoopLengthMm,massKg:q.totalMassKg}]:[]},{id:'closed-cage-stations',title:'同构件显式闭箍站位',columns:[col('objectId','对象'),col('id','箍筋'),col('stationMm','轴向位置','mm'),col('diameterMm','直径','mm'),col('lengthMm','中心线长度','mm'),col('massKg','名义质量','kg')],rows:(g?.transverse??[]).map(({objectId,id,stationMm,diameterMm,lengthMm,massKg})=>({objectId,id,stationMm,diameterMm,lengthMm,massKg}))}];
 const diagrams=[];
 if(passed){
  if(!g||!q||!sch||await hashJSON(g)!==analysis.geometrySHA256||await hashJSON(sch)!==analysis.scheduleSHA256||await hashJSON(g.longitudinal)!==await hashJSON(selected.selectedSolids.solids)||sch.objectId!==analysis.objectId||g.host.objectId!==analysis.objectId)fail('闭箍几何、量表或纵筋身份摘要不符');
  association.geometrySHA256=analysis.geometrySHA256;association.scheduleSHA256=analysis.scheduleSHA256;
  const h=p.hoop,l=p.selectionInput.layout,ring=createRcClosedHoopGeometry({diameterMm:h.diameterMm,outerWidthMm:h.outerWidthMm,outerHeightMm:h.outerHeightMm,innerRadiusMm:h.innerRadiusMm,surfaceChordToleranceMm:h.surfaceChordToleranceMm,radialSides:h.radialSides,geometrySource:h.geometrySource,densityKgM3:l.densityKgM3,densitySource:l.densitySource,stationMm:0});
  if(ring.centerlineLengthMm!==sch.centerlineLengthMm||ring.enclosedCenterlineAreaMm2!==sch.enclosedCenterlineAreaMm2)fail('闭箍中心线复算不一致');
  const m=v=>v/1000,pts=ring.centerlineMm.map(v=>v.map(m)),bars=sch.longitudinal;
  diagrams.push({id:'closed-cage-section',title:'闭箍中心线与纵筋局部截面参考',kind:'geometry',units:'m',lines:pts.map((a,i)=>({a,b:pts[(i+1)%pts.length]})),circles:bars.map(b=>({center:[m(b.xMm),m(b.yMm)],radius:m(b.diameterMm/2)})),notes:['几何闭合仅为名义参考；不表示接头、传力闭合或施工批准。']});
  for(const [i,key] of [[0,'xz'],[1,'yz']]){const k=i===0?'xMm':'yMm',coords=pts.map(v=>v[i]),lo=Math.min(...coords),hi=Math.max(...coords),lines=bars.map(b=>({a:[m(b[k]),0],b:[m(b[k]),m(g.host.lengthMm)]}));for(const v of sch.stationsMm)lines.push({a:[lo,m(v)],b:[hi,m(v)]});diagrams.push({id:'closed-cage-'+key,title:'闭箍及纵筋局部站位参考 '+key,kind:'geometry',units:'m',lines,notes:['局部轴向参考，非施工图或实体BIM回写。']});}
 }else if(g!==null||q!==null||sch!==null)fail('未证实候选不得提供选中闭箍成果');
 return {toolId:FOOTING_CLOSED_CAGE_TOOL,discipline:'structure',version:'1.0.0',status:passed?'calculated':'requires-correction',results:{analysis,association,frameMapping:upstream.results.frameMapping,coverage:upstream.results.coverage,footings:upstream.results.footings},tables,diagrams,issues:passed?[]:[{id:'closed-cage-unproven',severity:'error',message:'闭箍候选未证实：'+analysis.reasons.join(', ')}],limitations:closedLimits,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
