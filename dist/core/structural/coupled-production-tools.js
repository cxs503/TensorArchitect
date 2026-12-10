/** Explicit shared-DOF analyses presented through the existing production contract. */
import {solvePlateFrameCoupling,solveWallPlateFrameCoupling} from './plate-frame-coupling.js';
import {normalizeFrame3D} from '../structural-frame3d.js';
import {checkJSON,plain,clone,hashJSON} from '../production-data.js';

const PLATE_FRAME='structure.plate-frame.coupled';
const WALL_PLATE_FRAME='structure.wall-plate-frame.coupled';
const DOFS=['ux','uy','uz','rx','ry','rz'];
const END_FORCES=['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'];
const SOURCE='Public synthetic axial reference; not a project design condition. 公开合成轴压解析算例，不是实际工程条件。';
const REPORT_REASON='完整逐行数值、来源和符号约定保存在同任务 CSV 与计算书；图纸仅绘制实际分析几何与摘要，不将单工况结果或单元中心值冒充设计包络或施工图。';
const COMMON_LIMITS=[
  '仅显式共享自由度的小变形线弹性静力分析，总组装自由度不超过 650；框架必须在耦合前独立稳定。',
  '仅一个明确的框架节点荷载工况及板单元均布压力；零指定支座位移、零板地基弹簧，不支持框架分布载、自重或荷载组合。',
  '水平 Mindlin 板仅含弯曲自由度，不含板膜力；直线等截面三维框架沿用原内核范围。',
  '连接节点须明确列出、坐标重合且共享约束相容；不自动连接不匹配边、杆中间点或刚域偏心，不自动从 BIM 建立整体分析模型。',
  '仅交付真实节点、杆端力、单元中心结果、界面残差与分析几何；未完成配筋、截面承载力、稳定、抗震、规范校核或施工批准。',
  '模型中的来源、构件 objectId 与源摘要只作追溯记录；本适配层不验证原件真实性或 BIM 对应关系。'
];
const WALL_LIMITS=[
  '墙仅为一片沿全局 +X 或 +Y 的竖直矩形 CST 膜，允许明确节点力；不含洞口、墙弯曲或面外刚度。',
  '墙、板经明确重合的框架节点共享自由度；墙面外位移为未建模的 null，不是零位移约束。'
];

/** Returns a raw model; callers pass {model} to the production tool. */
export function createCoupledProductionExample({wall=false}={}){
  if(typeof wall!=='boolean')throw new TypeError('wall 必须为布尔值');
  const E=30e9,A=.1,H=3,P=1000,xy=[[0,0],[2,0],[2,2],[0,2]],nodes=[],members=[];
  xy.forEach(([x,y],i)=>{
    nodes.push(
      {id:'B'+i,position:[x,y,0],restraints:Array(6).fill(true),prescribed:Array(6).fill(0)},
      {id:'T'+i,position:[x,y,H],restraints:Array(6).fill(false),prescribed:Array(6).fill(0)}
    );
    members.push({id:'C'+i,from:'B'+i,to:'T'+i,materialId:'M',sectionId:'S',localY:[1,0,0],objectId:null});
  });
  const model={
    format:wall?'tensorarchitect-wall-plate-frame-coupling':'tensorarchitect-plate-frame-coupling',schemaVersion:1,
    elevationM:H,elevationSource:SOURCE,
    frame:{
      format:'tensorarchitect-frame3d',schemaVersion:1,id:'SYNTHETIC-COUPLED-FRAME',
      name:wall?'合成墙板框架轴压解析算例':'合成板框架四轴向柱解析算例',
      units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:SOURCE},
      nodes,members,materials:[{id:'M',E,G:12.5e9,source:SOURCE}],
      sections:[{id:'S',A,Iy:.002,Iz:.002,J:.004,source:SOURCE}],
      loadCases:[{id:'SYNTHETIC-STATIC',name:'显式合成单工况',source:SOURCE,
        nodalLoads:wall?[0,1].map(i=>({nodeId:'T'+i,forces:[0,0,-P],moments:[0,0,0]})):[],memberLoads:[]}],
      combinations:[],assumptions:[
        SOURCE,
        '四根 H=3 m、E=30 GPa、A=0.1 m² 的固定端柱；2×2 m 板承受 1000 Pa 向下压力。',
        wall?'另设 +X 矩形膜 E=30 GPa、nu=0、t=0.1 m；T0/T1 各附加向下 1000 N，使统一轴压位移 w=1e-6 m。':'独立轴向参考 w=P×H/(E×A)=1e-6 m；框架全局 uz=-w。'
      ]
    },
    plate:{
      format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,
      shearCorrection:5/6,foundationModulusNPerM3:0,
      nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:SOURCE})),
      elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:P,source:SOURCE}],
      sources:{geometry:SOURCE,material:SOURCE,foundation:SOURCE,shearCorrection:SOURCE}
    },
    connections:xy.map((_,i)=>({plateNodeId:'P'+i,frameNodeId:'T'+i,source:SOURCE}))
  };
  if(wall){
    model.wall={
      format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis:'+X',originM:[0,0,0],
      lengthM:2,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.1,
      sources:{geometry:SOURCE,material:SOURCE,mesh:SOURCE},
      nodes:[0,1].flatMap(j=>[0,1].map(i=>({id:'W'+i+':'+j,fixed:[j===0,j===0],force:[0,0],supportSource:SOURCE,loadSource:SOURCE})))
    };
    model.wallConnections=[['W0:0','B0'],['W1:0','B1'],['W0:1','T0'],['W1:1','T1']]
      .map(([wallNodeId,frameNodeId])=>({wallNodeId,frameNodeId,source:SOURCE}));
  }
  return model;
}

const table=(id,title,columns,rows,{summary=false}={})=>({
  id,title,columns:columns.map(([key,label,unit])=>({key,label,...(unit?{unit}:{})})),rows,
  ...(summary?{}:{drawingPolicy:'report-only',drawingReason:REPORT_REASON})
});

// Arrays are preserved as complete JSON records, including empty arrays. No input
// field is omitted or reduced to an envelope, and the full raw model is also kept.
function inputRecords(value,path='model',out=[]){
  if(Array.isArray(value)){
    if(!value.length)out.push({path,value:[]});
    else value.forEach((item,i)=>out.push({path:path+'['+i+']',value:clone(item)}));
  }else if(value&&typeof value==='object'){
    if(!Object.keys(value).length)out.push({path,value:{}});
    else for(const [key,item] of Object.entries(value))inputRecords(item,path+'.'+key,out);
  }else out.push({path,value});
  return out;
}

function sourceRecords(value,path='model',out=[],selected=false){
  if(value&&typeof value==='object'){
    for(const [key,item] of Object.entries(value)){
      const next=Array.isArray(value)?path+'['+key+']':path+'.'+key;
      sourceRecords(item,next,out,selected||/source|basis|assumptions|confirmedBy/i.test(key));
    }
  }else if(selected)out.push({path,value});
  return out;
}

function geometryDiagrams(model,frame,analysis,modelSHA256){
  const frameNodes=new Map(analysis.frameNodes.map(n=>[n.id,n.position]));
  const plateNodes=new Map(analysis.plateNodes.map(n=>[n.id,n.position]));
  const wallNodes=new Map((analysis.wallNodes??[]).map(n=>[n.id,n.position]));
  const segments=frame.members.map(m=>[frameNodes.get(m.from),frameNodes.get(m.to)]);
  for(const element of analysis.plateElements)for(let i=0;i<element.nodeIds.length;i++){
    segments.push([plateNodes.get(element.nodeIds[i]),plateNodes.get(element.nodeIds[(i+1)%element.nodeIds.length])]);
  }
  for(const element of analysis.wallElements??[])for(let i=0;i<element.nodeIds.length;i++){
    segments.push([wallNodes.get(element.nodeIds[i]),wallNodes.get(element.nodeIds[(i+1)%element.nodeIds.length])]);
  }
  return [['xy',0,1],['xz',0,2],['yz',1,2]].map(([view,x,y])=>{
    const lines=[],seen=new Set();
    for(const [p,q] of segments){
      const a=[p[x],p[y]],b=[q[x],q[y]];
      // A valid 3D segment can collapse in an orthographic projection. Keep
      // coordinates unchanged and draw coincident projected segments only once.
      if(Math.hypot(b[0]-a[0],b[1]-a[1])<=1e-9)continue;
      const key=[JSON.stringify(a),JSON.stringify(b)].sort().join('|');
      if(seen.has(key))continue;seen.add(key);lines.push({a,b});
    }
    return {
      id:'coupled-geometry-'+view,title:'耦合模型实际分析几何 '+view.toUpperCase()+' 投影',kind:'geometry',units:'m',lines,
      notes:[
        '原始模型 '+view.toUpperCase()+' 正交投影；重合线仅绘制一次，退化线不绘制；非变形、配筋或施工图。',
        '框架杆、板网格'+(model.wall?'与墙三角网格':'')+'来自本次显式模型；完整三维坐标、连接和来源见同任务 CSV 与计算书。',
        '模型 SHA-256：'+modelSHA256
      ]
    };
  });
}

function interfaceRows(links,frame,analysis,{wall=false}={}){
  const inputNodes=new Map(frame.nodes.map(n=>[n.id,n]));
  const resultNodes=new Map(analysis.frameNodes.map(n=>[n.id,n]));
  return links.flatMap(link=>link.globalDofOrder.map((component,i)=>{
    const dof=DOFS.indexOf(component),node=resultNodes.get(link.frameNodeId);
    const plateResidual=wall?link.plateResidualN[i]:link.plateResidualInGlobalDofs[i];
    const frameResidual=wall?link.frameResidualN[i]:link.frameResidualInGlobalDofs[i];
    const wallResidual=wall?link.wallResidualN[i]:(link.wallResidualInGlobalDofs?.[i]??0);
    const sumResidual=plateResidual+frameResidual+wallResidual,supportReaction=node.reaction[dof];
    return {
      ...(wall?{wallNodeId:link.wallNodeId}:{plateNodeId:link.plateNodeId}),frameNodeId:link.frameNodeId,
      component,unit:dof<3?'N':'N·m',plateResidual,frameResidual,wallResidual,sumResidual,supportReaction,
      balanceResidual:sumResidual-supportReaction,restrained:inputNodes.get(link.frameNodeId).restraints[dof],source:link.source
    };
  }));
}

function presentation(model,analysis,modelSHA256){
  const frame=normalizeFrame3D(model.frame),frameById=new Map(frame.nodes.map(n=>[n.id,n]));
  const membersById=new Map(frame.members.map(m=>[m.id,m]));
  const plateById=new Map(model.plate.nodes.map(n=>[n.id.trim(),n]));
  const hasWall=!!analysis.wallNodes;
  const interfaceColumns=[
    ['frameNodeId','框架节点'],['component','全局自由度'],['unit','本行力/力矩单位'],
    ['plateResidual','板 K·u−F'],['frameResidual','框架 K·u−F'],['wallResidual','墙 K·u−F'],
    ['sumResidual','各侧残差之和'],['supportReaction','框架记录的总支座反力'],
    ['balanceResidual','残差和减支座反力'],['restrained','该自由度是否约束'],['source','明确连接依据']
  ];
  const executionUnits={freeDofs:'1',maxFreeBackwardError:'1',forceResidual:'1',momentResidual:'1',energyResidual:'1',
    frameEnergyJ:'J',plateEnergyJ:'J',wallEnergyJ:'J',externalWorkJ:'J',iterativeRefinementSteps:'1'};
  const tables=[
    table('coupled-summary','显式耦合分析范围与本次模型摘要',[['metric','字段'],['value','值'],['unit','单位']],
      [
        ['modelSHA256',modelSHA256,''],['analysisFormat',analysis.format,''],['elevationM',analysis.elevationM,'m'],
        ['frameNodes',analysis.frameNodes.length,'1'],['frameMembers',analysis.frameMembers.length,'1'],
        ['plateNodes',analysis.plateNodes.length,'1'],['plateElements',analysis.plateElements.length,'1'],
        ['plateFrameConnections',analysis.connections.length,'1'],
        ...(hasWall?[['wallNodes',analysis.wallNodes.length,'1'],['wallElements',analysis.wallElements.length,'1'],['wallFrameConnections',analysis.wallConnections.length,'1']]:[]),
        ['freeDofs',analysis.execution.freeDofs,'1'],['engineeringApproved',false,''],['readyForConstruction',false,'']
      ].map(([metric,value,unit])=>({metric,value,unit})),{summary:true}),
    table('coupled-input-records','完整显式模型输入记录（结构化字段按 JSON 保留）',[['path','模型路径'],['value','完整原值']],inputRecords(model)),
    table('coupled-frame-nodes','全部框架节点、位移、转角及总支座反力',[
      ['id','节点'],['xM','X','m'],['yM','Y','m'],['zM','Z','m'],
      ['uxM','ux','m'],['uyM','uy','m'],['uzM','uz','m'],['rxRad','rx','rad'],['ryRad','ry','rad'],['rzRad','rz','rad'],
      ['FxN','Fx','N'],['FyN','Fy','N'],['FzN','Fz','N'],['MxNm','Mx','N·m'],['MyNm','My','N·m'],['MzNm','Mz','N·m'],
      ['restraints','约束 [ux,uy,uz,rx,ry,rz]'],['prescribed','指定支座位移 [m,m,m,rad,rad,rad]']
    ],analysis.frameNodes.map(n=>({id:n.id,xM:n.position[0],yM:n.position[1],zM:n.position[2],
      uxM:n.displacement[0],uyM:n.displacement[1],uzM:n.displacement[2],rxRad:n.rotation[0],ryRad:n.rotation[1],rzRad:n.rotation[2],
      FxN:n.reaction[0],FyN:n.reaction[1],FzN:n.reaction[2],MxNm:n.reaction[3],MyNm:n.reaction[4],MzNm:n.reaction[5],
      restraints:clone(frameById.get(n.id).restraints),prescribed:clone(frameById.get(n.id).prescribed)}))),
    table('coupled-frame-members','全部框架杆件局部轴与十二分量杆端作用力',[
      ['id','杆件'],['from','I 节点'],['to','J 节点'],['objectId','输入对象引用（未经 BIM 对应核验）'],
      ['materialId','材料'],['sectionId','截面'],['localY','输入局部 Y 提示'],['axisX','局部 x 的全局分量'],['axisY','局部 y 的全局分量'],['axisZ','局部 z 的全局分量'],
      ...END_FORCES.map((key,i)=>[key,key,[0,1,2,6,7,8].includes(i)?'N':'N·m'])
    ],analysis.frameMembers.map(m=>{
      const input=membersById.get(m.id);
      return {id:m.id,from:input.from,to:input.to,objectId:m.objectId,materialId:input.materialId,sectionId:input.sectionId,
        localY:clone(input.localY),axisX:clone(m.localAxes[0]),axisY:clone(m.localAxes[1]),axisZ:clone(m.localAxes[2]),
        ...Object.fromEntries(END_FORCES.map((key,i)=>[key,m.localEndForces[i]]))};
    })),
    table('coupled-frame-loads','全部明确框架节点外力与工况来源',[
      ['caseId','单工况'],['nodeId','节点'],['FxN','Fx','N'],['FyN','Fy','N'],['FzN','Fz','N'],
      ['MxNm','Mx','N·m'],['MyNm','My','N·m'],['MzNm','Mz','N·m'],['source','荷载来源']
    ],frame.loadCases.flatMap(c=>c.nodalLoads.map(n=>({caseId:c.id,nodeId:n.nodeId,FxN:n.forces[0],FyN:n.forces[1],FzN:n.forces[2],
      MxNm:n.moments[0],MyNm:n.moments[1],MzNm:n.moments[2],source:c.source})))),
    table('coupled-plate-nodes','全部板节点局部与全局位移、转角、独立支座反力',[
      ['id','节点'],['xM','X','m'],['yM','Y','m'],['zM','Z','m'],['wM','局部 w（向下）','m'],
      ['betaXRad','beta_x','rad'],['betaYRad','beta_y','rad'],['QwN','Qw','N'],['QbetaXNm','Qbeta_x','N·m'],['QbetaYNm','Qbeta_y','N·m'],
      ['globalUzM','全局 uz','m'],['globalRxRad','全局 rx','rad'],['globalRyRad','全局 ry','rad'],
      ['globalFzN','全局 Fz','N'],['globalMyNm','全局 My','N·m'],['globalMxNm','全局 Mx','N·m'],['fixed','板局部约束'],['supportSource','支承来源']
    ],analysis.plateNodes.map(n=>({id:n.id,xM:n.position[0],yM:n.position[1],zM:n.position[2],wM:n.deflectionM,
      betaXRad:n.slopeRotationRad[0],betaYRad:n.slopeRotationRad[1],QwN:n.reaction[0],QbetaXNm:n.reaction[1],QbetaYNm:n.reaction[2],
      globalUzM:n.globalUzM,globalRxRad:n.globalRotationXYRad[0],globalRyRad:n.globalRotationXYRad[1],
      globalFzN:n.globalReactionInPlateDofs[0],globalMyNm:n.globalReactionInPlateDofs[1],globalMxNm:n.globalReactionInPlateDofs[2],
      fixed:clone(plateById.get(n.id).fixed),supportSource:plateById.get(n.id).supportSource}))),
    table('coupled-plate-elements','全部板单元压力、中心位移及中心内力（非设计包络）',[
      ['id','单元'],['nodeIds','逆时针节点'],['areaM2','面积','m²'],['pressurePa','向下压力','Pa'],
      ['centerDeflectionM','中心局部 w','m'],['centerGlobalUzM','中心全局 uz','m'],['Mx','局部 Mx','N·m/m'],['My','局部 My','N·m/m'],
      ['Mxy','局部 Mxy','N·m/m'],['Qx','局部 Qx','N/m'],['Qy','局部 Qy','N/m'],['source','几何与压力来源']
    ],analysis.plateElements.map(el=>({id:el.id,nodeIds:clone(el.nodeIds),areaM2:el.areaM2,pressurePa:el.pressurePa,
      centerDeflectionM:el.centerDeflectionM,centerGlobalUzM:el.centerGlobalUzM,Mx:el.bendingMomentPerWidthNmPerM[0],
      My:el.bendingMomentPerWidthNmPerM[1],Mxy:el.bendingMomentPerWidthNmPerM[2],Qx:el.transverseShearPerWidthNPerM[0],Qy:el.transverseShearPerWidthNPerM[1],source:el.source}))),
    table('coupled-plate-frame-interfaces','全部板框架共享自由度残差与支座反力核对',
      [['plateNodeId','板节点'],...interfaceColumns],interfaceRows(analysis.connections,frame,analysis)),
    table('coupled-execution','全部数值平衡、能量与执行检查',[['metric','内核检查项'],['value','原始数值'],['unit','单位']],
      Object.entries(analysis.execution).map(([metric,value])=>({metric,value,unit:executionUnits[metric]??''}))),
    table('coupled-sources','全部输入来源、条件依据与模型摘要',[['path','来源路径'],['value','完整记录']],
      [{path:'modelSHA256',value:modelSHA256},...sourceRecords(model),
        {path:'analysis.frameSourceModelHash',value:analysis.frameSourceModelHash},
        ...sourceRecords({frameBasis:analysis.frameBasis,plateSources:analysis.plateSources,...(hasWall?{wallSources:analysis.wallSources}:{})},'analysis')]),
    table('coupled-sign-conventions','完整局部/全局符号、界面作用与未建模分量约定',[['topic','约定'],['value','完整定义']],
      [...Object.entries(analysis.signConvention).map(([topic,value])=>({topic,value})),
        ...(hasWall?[{topic:'wallAxes',value:clone(analysis.wallAxes)},{topic:'wallStrainOrder',value:clone(analysis.wallStrainOrder)},
          {topic:'wallStressOrder',value:clone(analysis.wallStressOrder)}]:[])])
  ];
  if(hasWall){
    tables.push(
      table('coupled-wall-nodes','全部墙膜节点、局部/全局位移、外力及独立支座反力',[
        ['id','节点'],['xM','X','m'],['yM','Y','m'],['zM','Z','m'],['uM','局部 U 坐标','m'],['vM','局部 V 坐标','m'],
        ['localUM','局部 U 位移','m'],['localVM','局部 V 位移','m'],['globalUxM','全局 ux（面外为 null）','m'],
        ['globalUyM','全局 uy（面外为 null）','m'],['globalUzM','全局 uz','m'],['RuN','局部 U 反力','N'],['RvN','局部 V 反力','N'],
        ['FxN','全局 Fx 反力','N'],['FyN','全局 Fy 反力','N'],['FzN','全局 Fz 反力','N'],
        ['forceUN','局部 U 外力','N'],['forceVN','局部 V 外力','N'],['fixed','[U,V] 约束'],['supportSource','支承来源'],['loadSource','节点力来源']
      ],analysis.wallNodes.map(n=>({id:n.id,xM:n.position[0],yM:n.position[1],zM:n.position[2],uM:n.xy[0],vM:n.xy[1],
        localUM:n.localDisplacementM[0],localVM:n.localDisplacementM[1],globalUxM:n.globalDisplacementM[0],globalUyM:n.globalDisplacementM[1],globalUzM:n.globalDisplacementM[2],
        RuN:n.localReactionN[0],RvN:n.localReactionN[1],FxN:n.globalReactionN[0],FyN:n.globalReactionN[1],FzN:n.globalReactionN[2],
        forceUN:n.forceN[0],forceVN:n.forceN[1],fixed:clone(n.fixed),supportSource:n.supportSource,loadSource:n.loadSource}))),
      table('coupled-wall-elements','全部墙膜 CST 单元面积、体积、应变与应力',[
        ['id','单元'],['nodeIds','三角节点'],['areaM2','面积','m²'],['volumeM3','体积','m³'],
        ['epsilonU','epsilonU','1'],['epsilonV','epsilonV','1'],['gammaUV','工程 gammaUV','1'],
        ['sigmaU','sigmaU','Pa'],['sigmaV','sigmaV','Pa'],['tauUV','tauUV','Pa']
      ],analysis.wallElements.map(el=>({id:el.id,nodeIds:clone(el.nodeIds),areaM2:el.areaM2,volumeM3:el.volumeM3,
        epsilonU:el.strain[0],epsilonV:el.strain[1],gammaUV:el.strain[2],sigmaU:el.stress[0],sigmaV:el.stress[1],tauUV:el.stress[2]}))),
      table('coupled-wall-frame-interfaces','全部墙框架共享平移残差与支座反力核对',
        [['wallNodeId','墙节点'],...interfaceColumns],interfaceRows(analysis.wallConnections,frame,analysis,{wall:true}))
    );
  }
  return {tables,diagrams:geometryDiagrams(model,frame,analysis,modelSHA256)};
}

function outputUnits(modelType,wall){
  const prefix='results.analysis.',units={
    'results.model':modelType,
    [prefix+'elevationM']:'m',
    [prefix+'frameNodes.*.position.*']:'m',[prefix+'frameNodes.*.displacement.*']:'m',[prefix+'frameNodes.*.rotation.*']:'rad',
    [prefix+'frameMembers.*.localAxes.*.*']:'1',
    [prefix+'plateNodes.*.position.*']:'m',[prefix+'plateNodes.*.deflectionM']:'m',[prefix+'plateNodes.*.slopeRotationRad.*']:'rad',
    [prefix+'plateNodes.*.globalUzM']:'m',[prefix+'plateNodes.*.globalRotationXYRad.*']:'rad',
    [prefix+'plateElements.*.areaM2']:'m²',[prefix+'plateElements.*.pressurePa']:'Pa',
    [prefix+'plateElements.*.centerDeflectionM']:'m',[prefix+'plateElements.*.centerGlobalUzM']:'m',
    [prefix+'plateElements.*.bendingMomentPerWidthNmPerM.*']:'N·m/m',[prefix+'plateElements.*.transverseShearPerWidthNPerM.*']:'N/m'
  };
  for(let i=0;i<6;i++)units[prefix+'frameNodes.*.reaction.'+i]=i<3?'N':'N·m';
  for(let i=0;i<12;i++)units[prefix+'frameMembers.*.localEndForces.'+i]=[0,1,2,6,7,8].includes(i)?'N':'N·m';
  for(let i=0;i<3;i++){
    for(const key of ['reaction','globalReactionInPlateDofs'])units[prefix+'plateNodes.*.'+key+'.'+i]=i===0?'N':'N·m';
    for(const key of ['plateResidualInGlobalDofs','frameResidualInGlobalDofs',...(wall?['wallResidualInGlobalDofs']:[])]){
      units[prefix+'connections.*.'+key+'.'+i]=i===0?'N':'N·m';
    }
  }
  for(const key of ['freeDofs','maxFreeBackwardError','forceResidual','momentResidual','energyResidual'])units[prefix+'execution.'+key]='1';
  for(const key of ['frameEnergyJ','plateEnergyJ','externalWorkJ'])units[prefix+'execution.'+key]='J';
  if(wall){
    for(const key of ['position','xy','localDisplacementM','globalDisplacementM'])units[prefix+'wallNodes.*.'+key+'.*']='m';
    for(const key of ['localReactionN','globalReactionN','forceN'])units[prefix+'wallNodes.*.'+key+'.*']='N';
    for(const key of ['wallResidualN','frameResidualN','plateResidualN'])units[prefix+'wallConnections.*.'+key+'.*']='N';
    Object.assign(units,{
      [prefix+'wallElements.*.areaM2']:'m²',[prefix+'wallElements.*.volumeM3']:'m³',
      [prefix+'wallElements.*.strain.*']:'1',[prefix+'wallElements.*.stress.*']:'Pa',
      [prefix+'wallAxes.U.*']:'1',[prefix+'wallAxes.V.*']:'1',[prefix+'wallAxes.originM.*']:'m',
      [prefix+'execution.wallEnergyJ']:'J',[prefix+'execution.iterativeRefinementSteps']:'1'
    });
    for(const [key,unit] of Object.entries({lengthM:'m',heightM:'m',subdivisionsU:'1',subdivisionsV:'1',EPa:'Pa',nu:'1',thicknessM:'m'}))units[prefix+'wallParameters.'+key]=unit;
  }
  return units;
}

export function listCoupledProductionTools(){
  return [false,true].map(wall=>{
    const modelType=wall?'wall-plate-frame-coupling-model':'plate-frame-coupling-model';
    return {
      id:wall?WALL_PLATE_FRAME:PLATE_FRAME,name:wall?'显式墙板框架共享自由度分析':'显式板框架共享自由度分析',discipline:'structure',
      description:(wall?'单片矩形墙膜、水平板与独立稳定框架':'水平板与独立稳定框架')+'的显式共享自由度静力分析；最多 650 DOF、单工况、明确连接；完整节点与内力、界面残差、计算书及真实几何投影联动，不自动建立 BIM 整体模型。',
      inputExample:{model:createCoupledProductionExample({wall})},inputUnits:{length:'m',force:'N',stress:'Pa',rotation:'rad'},
      inputPathUnits:{model:modelType},outputUnits:outputUnits(modelType,wall),limitations:[...COMMON_LIMITS,...(wall?WALL_LIMITS:[])],sources:[]
    };
  });
}

export async function runCoupledProductionTool(toolId,input){
  if(![PLATE_FRAME,WALL_PLATE_FRAME].includes(toolId))throw new RangeError('未知耦合分析工具 '+toolId);
  checkJSON(input);plain(input,['model'],'耦合分析输入');
  if(!Object.hasOwn(input,'model'))throw new TypeError('耦合分析需要明确 model');
  const wall=toolId===WALL_PLATE_FRAME,model=clone(input.model);
  const analysis=(wall?solveWallPlateFrameCoupling:solvePlateFrameCoupling)(model);
  const modelSHA256=await hashJSON(model);
  return {
    format:'tensorarchitect-coupled-production-result',schemaVersion:1,toolId,discipline:'structure',version:'1.0.0',status:'calculated',
    results:{model,modelSHA256,analysis},...presentation(model,analysis,modelSHA256),issues:[],
    limitations:[...analysis.limitations,...COMMON_LIMITS,...(wall?WALL_LIMITS:[])],
    engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false
  };
}
