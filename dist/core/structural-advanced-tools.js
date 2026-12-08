/** Production catalog adapter. All examples are synthetic verification inputs. */
import {solveFrame3DModal,solveFrame3DResponseSpectrum,solveFrame3DLinearBuckling,STRUCTURAL_ADVANCED_LIMITATIONS,STRUCTURAL_ADVANCED_SOURCES} from './structural-advanced.js';
import {clone,checkJSON} from './production-data.js';

export function createStructuralAdvancedExample(segments=4){
  if(!Number.isSafeInteger(segments)||segments<1||segments>30)throw new RangeError('segments must be 1–30');
  const model={format:'tensorarchitect-frame3d',schemaVersion:1,id:'synthetic-dynamic-cantilever-'+segments,name:'合成三维悬臂模态、谱与压屈校核；不是工程模型',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:'Synthetic 4 m prismatic cantilever for continuum / independent numerical verification; not a Chinese code design case.'},nodes:Array.from({length:segments+1},(_,i)=>({id:'N'+i,position:[4*i/segments,0,0],restraints:Array(6).fill(i===0)})),materials:[{id:'MAT',E:200e9,G:80e9,density:7850,source:'Explicit synthetic E/G/density; no engineering grade selection.'}],sections:[{id:'SEC',A:.02,Iy:2e-5,Iz:5e-5,J:1e-5,source:'Independent synthetic principal-axis area and moments.'}],members:Array.from({length:segments},(_,i)=>({id:'M'+i,from:'N'+i,to:'N'+(i+1),materialId:'MAT',sectionId:'SEC',localY:[0,1,0]})),loadCases:[{id:'P',source:'Explicit synthetic 1 kN axial tip compression; not a factored design action.',nodalLoads:[{nodeId:'N'+segments,forces:[-1000,0,0],moments:[0,0,0]}],memberLoads:[]}],combinations:[],assumptions:['Rigid joints, homogeneous density, straight prismatic section, small-displacement elastic stiffness.']};
  const mass={formulation:'consistent-member',source:'Member density only; no implied floor, occupancy or load-to-mass conversion.',units:{translation:'kg',rotation:'kg·m²'},nodalMasses:[]};
  const options={modeCount:Math.min(12,segments*6),eigenTolerance:1e-14,residualTolerance:1e-7,orthogonalityTolerance:1e-8,maxSweeps:80};
  return {model,mass,options};
}
const modalExample=createStructuralAdvancedExample();
const spectrumExample={...clone(modalExample),options:{...modalExample.options,modeCount:24},direction:[0,1,0],spectrum:{kind:'pseudo-acceleration',units:{period:'s',acceleration:'m/s²'},source:'Synthetic flat 2 m/s² pseudo-acceleration spectrum at 5% damping; not selected from a Chinese seismic standard.',dampingRatio:.05,interpolation:'linear',outOfRange:'error',points:[{period:0,acceleration:2},{period:100,acceleration:2}]},combination:'CQC',minimumEffectiveMassRatio:.9};
const bucklingExample={model:clone(modalExample.model),reference:{kind:'load-case',id:'P',source:'Proportional multiplication of the synthetic 1 kN compression pattern.'},options:{modeCount:4,eigenTolerance:1e-14,residualTolerance:1e-7,orthogonalityTolerance:1e-8,maxSweeps:80}};
const commonInputUnits={'model.nodes.*.position.*':'m','model.nodes.*.prescribed.*':'m / rad','model.materials.*.E':'Pa','model.materials.*.G':'Pa','model.materials.*.density':'kg/m³','model.sections.*.A':'m²','model.sections.*.Iy':'m⁴','model.sections.*.Iz':'m⁴','model.sections.*.J':'m⁴','model.loadCases.*.nodalLoads.*.forces.*':'N','model.loadCases.*.nodalLoads.*.moments.*':'N·m','model.loadCases.*.memberLoads.*.forcePerLength.*':'N/m','model.loadCases.*.memberLoads.*.torsionPerLength':'N·m/m','model.loadCases.*.gravity.acceleration.*':'m/s²','mass.nodalMasses.*.translation.*':'kg','mass.nodalMasses.*.rotation.*':'kg·m²','options.modeCount':'1','options.eigenTolerance':'1','options.residualTolerance':'1','options.orthogonalityTolerance':'1','options.maxSweeps':'1'};
const commonOutputUnits={'modes.*.eigenvalue':'s⁻²','modes.*.angularFrequency':'rad/s','modes.*.frequency':'Hz','modes.*.period':'s','modes.*.generalizedMass':'1','modes.*.relativeResidual':'1','modes.*.participation.*.factor':'kg^0.5','modes.*.participation.*.effectiveMass':'kg','modes.*.participation.*.physicalMassRatio':'1','modes.*.participation.*.projectedMassRatio':'1','modes.*.shape.*.translation.*':'kg^(-0.5)','modes.*.shape.*.rotation.*':'m^(-1)·kg^(-0.5)','massSummary.*.physicalMass':'kg','massSummary.*.projectedMass':'kg','massSummary.*.unrepresentedMass':'kg','massSummary.*.freeDofInfluenceMass':'kg','massSummary.*.cumulativeEffectiveMass':'kg','massSummary.*.cumulativePhysicalMassRatio':'1','massSummary.*.cumulativeProjectedMassRatio':'1','memberPhysicalMass':'kg','execution.maxRelativeResidual':'1','execution.relativeOffDiagonal':'1','execution.maxMassOrthogonalityError':'1'};
const descriptors=[
  {id:'structure.frame3d.modal',name:'三维杆系模态与有效质量',description:'实际组装一致/显式节点质量并求解广义特征问题，输出归一振型、周期、特征残差、正交性和双分母有效质量。',inputExample:modalExample,inputUnits:{length:'m',force:'N',mass:'kg',rotaryInertia:'kg·m²',density:'kg/m³'},inputPathUnits:commonInputUnits,outputUnits:commonOutputUnits},
  {id:'structure.frame3d.response-spectrum',name:'显式单方向反应谱 SRSS / CQC',description:'实际重算模态，按显式伪加速度谱插值，组合节点位移和杆端力，并对物理质量参与阈值给出未通过状态。',inputExample:spectrumExample,inputUnits:{length:'m',mass:'kg',period:'s',acceleration:'m/s²',damping:'1'},inputPathUnits:{...commonInputUnits,'direction.*':'1','spectrum.points.*.period':'s','spectrum.points.*.acceleration':'m/s²','spectrum.dampingRatio':'1','minimumEffectiveMassRatio':'1'},outputUnits:{...Object.fromEntries(Object.entries(commonOutputUnits).map(([k,v])=>['modal.'+k,v])),'nodes.*.displacement.*':'m','nodes.*.rotation.*':'rad','members.*.localEndForcePeak.*':'N / N·m','supports.*.elasticForcePeak.*':'N','supports.*.elasticMomentPeak.*':'N·m','baseElasticForcePeak.*':'N','modalResponses.*.spectralAcceleration':'m/s²','modalResponses.*.participationFactor':'kg^0.5','modalResponses.*.effectiveMass':'kg','modalResponses.*.modalCoordinate':'m·kg^0.5','massCheck.physicalMass':'kg','massCheck.projectedMass':'kg','massCheck.unrepresentedMass':'kg','massCheck.cumulativeEffectiveMass':'kg','massCheck.cumulativePhysicalMassRatio':'1','massCheck.cumulativeProjectedMassRatio':'1','massCheck.minimumEffectiveMassRatio':'1'}},
  {id:'structure.frame3d.buckling',name:'参考轴力几何刚度与线性特征屈曲',description:'先实际求解参考工况/组合轴力，再积分变轴力几何刚度，求解比例荷载临界系数与屈曲形状。',inputExample:bucklingExample,inputUnits:{length:'m',force:'N',stress:'Pa',loadFactor:'1'},inputPathUnits:commonInputUnits,outputUnits:{'criticalLoadFactor':'1','modes.*.loadFactor':'1','modes.*.reciprocalEigenvalue':'1','modes.*.relativeResidual':'1','modes.*.shape.*.translation.*':'normalized amplitude','modes.*.shape.*.rotation.*':'normalized amplitude / m','referenceAxialForces.*.compressionAtI':'N','referenceAxialForces.*.compressionAtJ':'N','referenceAxialForces.*.uniformAxialLoad':'N/m','referenceMaxNodalDisplacement':'m','execution.maxRelativeResidual':'1'}}
].map(d=>{
  // Production paths are relative to the complete tool envelope. Its wildcard
  // matcher matches numeric array indices only, not object keys such as X/Y/Z.
  const outputUnits={};
  for(const [path,unit] of Object.entries(d.outputUnits)){
    const paths=path.includes('.participation.*.')?['X','Y','Z'].map(axis=>path.replace('.participation.*.','.participation.'+axis+'.')):path.includes('massSummary.*.')?['X','Y','Z'].map(axis=>path.replace('massSummary.*.','massSummary.'+axis+'.')):[path];
    for(const p of paths)outputUnits['results.'+p]=unit;
  }
  const inputPathUnits={model:'frame3d-model',...d.inputPathUnits};
  delete inputPathUnits['model.nodes.*.prescribed.*'];
  for(let i=0;i<6;i++)inputPathUnits['model.nodes.*.prescribed.'+i]=i<3?'m':'rad';
  if(d.id==='structure.frame3d.response-spectrum'){
    delete outputUnits['results.members.*.localEndForcePeak.*'];
    for(let i=0;i<12;i++){
      const unit=i%6<3?'N':'N·m';
      outputUnits['results.members.*.localEndForcePeak.'+i]=unit;
      outputUnits['results.modalResponses.*.memberEndForces.*.values.'+i]=unit;
    }
    outputUnits['results.modalResponses.*.baseElasticForce.*']='N';
  }
  return {...d,inputPathUnits,outputUnits,discipline:'structure',limitations:[...STRUCTURAL_ADVANCED_LIMITATIONS],sources:clone(STRUCTURAL_ADVANCED_SOURCES)};
});

export function listStructuralAdvancedTools(){return clone(descriptors);}
function table(id,title,columns,rows){return {id,title,columns,rows};}
function modalTables(result){
  return [table('frame-modal','三维模态 / 数值残差',[{key:'mode',label:'模态'},{key:'frequency',label:'频率',unit:'Hz'},{key:'period',label:'周期',unit:'s'},{key:'relativeResidual',label:'特征残差',unit:'1'},{key:'effectiveMassX',label:'X 有效质量',unit:'kg'},{key:'effectiveMassY',label:'Y 有效质量',unit:'kg'},{key:'effectiveMassZ',label:'Z 有效质量',unit:'kg'}],result.modes.map(m=>({mode:m.mode,frequency:m.frequency,period:m.period,relativeResidual:m.relativeResidual,effectiveMassX:m.participation.X.effectiveMass,effectiveMassY:m.participation.Y.effectiveMass,effectiveMassZ:m.participation.Z.effectiveMass}))),table('frame-modal-mass','物理质量、投影质量与保留模态质量',[{key:'axis',label:'方向'},{key:'physicalMass',label:'物理总质量',unit:'kg'},{key:'projectedMass',label:'当前空间投影质量',unit:'kg'},{key:'cumulativeEffectiveMass',label:'保留模态有效质量',unit:'kg'},{key:'cumulativePhysicalMassRatio',label:'有效/物理',unit:'1'},{key:'cumulativeProjectedMassRatio',label:'有效/投影',unit:'1'}],Object.entries(result.massSummary).map(([axis,r])=>({axis,...r})))];
}
export function runStructuralAdvancedTool(toolId,input){
  const descriptor=descriptors.find(t=>t.id===toolId);if(!descriptor)throw new RangeError('Unknown advanced structural tool '+toolId);
  checkJSON(input);let results,tables;
  if(toolId==='structure.frame3d.modal'){results=solveFrame3DModal(input);tables=modalTables(results);}
  else if(toolId==='structure.frame3d.response-spectrum'){
    results=solveFrame3DResponseSpectrum(input);tables=[...modalTables(results.modal),table('frame-spectrum-mass','单方向谱质量阈值核查',[{key:'physicalMass',label:'物理总质量',unit:'kg'},{key:'cumulativeEffectiveMass',label:'参与质量',unit:'kg'},{key:'cumulativePhysicalMassRatio',label:'有效/物理',unit:'1'},{key:'minimumEffectiveMassRatio',label:'显式要求',unit:'1'},{key:'passed',label:'是否达到输入阈值'}],[results.massCheck]),table('frame-spectrum-nodes','单方向谱组合分量峰值（不同时发生）',[{key:'id',label:'节点'},{key:'ux',label:'ux 峰值',unit:'m'},{key:'uy',label:'uy 峰值',unit:'m'},{key:'uz',label:'uz 峰值',unit:'m'},{key:'rx',label:'rx 峰值',unit:'rad'},{key:'ry',label:'ry 峰值',unit:'rad'},{key:'rz',label:'rz 峰值',unit:'rad'}],results.nodes.map(n=>({id:n.id,ux:n.displacement[0],uy:n.displacement[1],uz:n.displacement[2],rx:n.rotation[0],ry:n.rotation[1],rz:n.rotation[2]}))),table('frame-spectrum-member-forces','杆端分量峰值（不可独立求和）',[{key:'id',label:'杆件'},...['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'].map(key=>({key,label:key,unit:key.startsWith('M')?'N·m':'N'}))],results.members.map(m=>({id:m.id,...Object.fromEntries(m.localEndForceOrder.map((k,i)=>[k,m.localEndForcePeak[i]]))})))];
  }else{
    results=solveFrame3DLinearBuckling(input);tables=[table('frame-buckling','理想线性分岔（未进行非线性 P–Delta）',[{key:'mode',label:'模态'},{key:'loadFactor',label:'参考荷载临界倍数',unit:'1'},{key:'relativeResidual',label:'特征残差',unit:'1'}],results.modes.map(m=>({mode:m.mode,loadFactor:m.loadFactor,relativeResidual:m.relativeResidual}))),table('frame-buckling-reference','实际参考轴力（受压为正）',[{key:'id',label:'杆件'},{key:'compressionAtI',label:'I 端压力',unit:'N'},{key:'compressionAtJ',label:'J 端压力',unit:'N'},{key:'uniformAxialLoad',label:'均布轴载',unit:'N/m'}],results.referenceAxialForces)];
  }
  return {format:'tensorarchitect-structural-advanced-tool-result',schemaVersion:1,toolId,version:'1.0.0',discipline:'structure',status:results.status,inputs:clone(input),results,tables,diagrams:[],quantities:[],issues:clone(results.issues),limitations:clone(results.limitations),sources:clone(STRUCTURAL_ADVANCED_SOURCES),engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
