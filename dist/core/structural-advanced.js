/**
 * Small, bounded 3-D Euler–Bernoulli frame dynamics and linear bifurcation.
 * This module solves equations; it does not select a design spectrum, perform
 * seismic code checks, or replace nonlinear/material buckling analysis.
 */
import {assembleFrame3DSystem,runFrame3DLoadCombinations} from './structural-frame3d.js';
import {checkJSON,plain,text,id,finite,clone} from './production-data.js';
import {stableEngineeringHash} from './bim-engineering-math.js';

export const STRUCTURAL_ADVANCED_LIMITS=Object.freeze({freeDofs:240,modes:120,spectrumPoints:1000,maxSweeps:160});
export const STRUCTURAL_ADVANCED_SOURCES=Object.freeze([
  {title:'OpenSees modalProperties',url:'https://opensees.github.io/OpenSeesDocumentation/user/manual/analysis/modalProperties.html',use:'Generalized mass, modal participation and effective modal mass; our denominator choices are explicitly reported.'},
  {title:'OpenSees responseSpectrumAnalysis',url:'https://opensees.github.io/OpenSeesDocumentation/user/manual/analysis/responseSpectrumAnalysis.html',use:'Modal displacement Phi × participation × pseudo-acceleration / eigenvalue, with separate modal combination.'},
  {title:'OpenSees response spectrum example (CQC)',url:'https://opensees.github.io/OpenSeesDocumentation/_downloads/026d1d71fa35d09c00166c08c030f9d5/responseSpectrumAnalysisExample.py',use:'Official example linked from the responseSpectrumAnalysis manual; this module implements the common equal-damping CQC specialization.'},
  {title:'Flexcom beam finite element matrices',url:'https://flexcom.fea.solutions/finite-element-formulation.html',use:'Linear/Hermite interpolation; consistent mass integral and axial-force geometric-stiffness integral. No claim of running Flexcom.'},
  {title:'DIANA generalized eigenproblem',url:'https://manuals.dianafea.com/d101/Analys/node498.html',use:'Modal and linearized buckling generalized eigenproblems; linear buckling has limited physical applicability.'},
  {title:'SciPy scipy.linalg.eigh',url:'https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.eigh.html',use:'Independent validation solver, not a dependency of this JavaScript implementation.'}
]);
export const STRUCTURAL_ADVANCED_LIMITATIONS=Object.freeze([
  '限直线、等截面、刚接、主轴截面的 Euler–Bernoulli 线弹性三维杆系；不含剪切变形、板壳、刚域、释放、翘曲扭转或材料非线性。',
  '一致质量采用轴向线性、弯曲 Hermite 插值和 ρ(Iy+Iz) 扭转惯量；未含弯曲横向转动惯量修正。附加节点质量/惯量为全局对角项，不推断荷载转质量。',
  '模态关于未变形、无预应力刚度求解；非零支座位移不支持。网格离散误差须由细化比较评估，数值残差不代表连续体精度。',
  '未自动选取场地、设防、阻尼修正、抗震等级、方向组合、偶然偏心、扭转不规则或规范验算；所有输入谱和质量来源需项目确认。',
  '特征屈曲是参考轴力比例放大的理想线弹性分岔，未实施 P–Delta 非线性平衡、缺陷、初始弯曲/弯矩几何刚度、侧扭/局部屈曲或材料承载力。',
  '计算结果、通过数值检查或达到输入质量阈值，均不构成中国规范合格或施工签发结论。'
]);
const DOFS=['ux','uy','uz','rx','ry','rz'];
const END_FORCES=['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ'];
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const norm=a=>Math.hypot(...a);
const matvec=(a,x)=>a.map(r=>dot(r,x));
const zeros=n=>Array.from({length:n},()=>new Float64Array(n));
const maximum=a=>a.reduce((s,x)=>Math.max(s,Math.abs(x)),0);
const matrixNorm=a=>Math.sqrt(a.reduce((s,r)=>s+dot(r,r),0));
const reduced=(a,free)=>free.map(i=>Float64Array.from(free,j=>a[i][j]));
const issue=(code,severity,message)=>({id:code,code,severity,message,objectIds:[]});
function fail(path,message,code='invalid_input'){throw Object.assign(new RangeError(path+': '+message),{path,code});}
function positive(v,path,max=1e18){finite(v,path,Number.MIN_VALUE,max);return v;}
function integer(v,path,min,max){finite(v,path,min,max);if(!Number.isSafeInteger(v))fail(path,'须为整数');return v;}
function array(v,path,max,min=0){if(!Array.isArray(v)||v.length<min||v.length>max)fail(path,`数量须为 ${min}–${max}`);return v;}
function vector(v,path,min=-1e18,max=1e18){return array(v,path,3,3).map((x,i)=>finite(x,path+'.'+i,min,max));}
function finish(result){checkJSON(result,{maxBytes:64*1024*1024});return result;}

function options(input={}){
  plain(input,['modeCount','eigenTolerance','residualTolerance','orthogonalityTolerance','maxSweeps'],'options');
  return {
    modeCount:integer(input.modeCount??12,'options.modeCount',1,STRUCTURAL_ADVANCED_LIMITS.modes),
    eigenTolerance:finite(input.eigenTolerance??1e-14,'options.eigenTolerance',1e-15,1e-8),
    residualTolerance:finite(input.residualTolerance??1e-7,'options.residualTolerance',1e-12,1e-4),
    orthogonalityTolerance:finite(input.orthogonalityTolerance??1e-8,'options.orthogonalityTolerance',1e-12,1e-4),
    maxSweeps:integer(input.maxSweeps??80,'options.maxSweeps',1,STRUCTURAL_ADVANCED_LIMITS.maxSweeps)
  };
}
function system(model){
  const a=assembleFrame3DSystem(model);
  if(!a.free.length)fail('model.nodes','没有可求解的自由度','no_free_dofs');
  if(a.free.length>STRUCTURAL_ADVANCED_LIMITS.freeDofs)fail('model.nodes',`高级稠密求解器限 ${STRUCTURAL_ADVANCED_LIMITS.freeDofs} 个自由度`,'resource_limit');
  if(a.model.nodes.some(n=>n.prescribed.some(v=>v!==0)))fail('model.nodes.prescribed','高级分析不支持非零支座位移','unsupported_prescribed_displacement');
  return a;
}

/** Diagonal equilibration makes the positive-definiteness test unit independent. */
function cholesky(a,path,code){
  const n=a.length,l=zeros(n),d=a.map((r,i)=>{
    if(!(r[i]>0)||!Number.isFinite(r[i]))fail(path,'对角项非正，矩阵秩亏或非正定',code);
    return Math.sqrt(r[i]);
  });
  let minScaledPivot=Infinity;
  for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
    let x=a[i][j]/d[i]/d[j];
    for(let k=0;k<j;k++)x-=l[i][k]*l[j][k];
    if(i===j){minScaledPivot=Math.min(minScaledPivot,x);if(!(x>1e-12))fail(path,'缩放 Cholesky 枢轴 ≤ 1e-12：秩亏、非正定或病态',code);l[i][j]=Math.sqrt(x);}else l[i][j]=x/l[j][j];
  }
  for(let i=0;i<n;i++)for(let j=0;j<=i;j++)l[i][j]*=d[i];
  return {l,minScaledPivot};
}
function lower(l,b){const x=new Float64Array(b.length);for(let i=0;i<b.length;i++){let v=b[i];for(let j=0;j<i;j++)v-=l[i][j]*x[j];x[i]=v/l[i][i];}return x;}
function upper(l,b){const x=new Float64Array(b.length);for(let i=b.length-1;i>=0;i--){let v=b[i];for(let j=i+1;j<b.length;j++)v-=l[j][i]*x[j];x[i]=v/l[i][i];}return x;}
function cholSolve(l,b){return upper(l,lower(l,b));}
function congruence(a,l){
  const n=a.length,left=zeros(n),out=zeros(n);
  for(let j=0;j<n;j++){const x=lower(l,a.map(r=>r[j]));for(let i=0;i<n;i++)left[i][j]=x[i];}
  for(let i=0;i<n;i++)out[i]=lower(l,left[i]);
  for(let i=0;i<n;i++)for(let j=0;j<i;j++){const x=(out[i][j]+out[j][i])/2;out[i][j]=x;out[j][i]=x;}
  return out;
}

/** Cyclic symmetric Jacobi. Failure to meet the stated norm tolerance is fatal. */
function symmetricEigen(a,opt){
  const n=a.length,b=a.map(r=>Float64Array.from(r)),v=zeros(n);
  for(let i=0;i<n;i++)v[i][i]=1;
  const scale=matrixNorm(a);if(!Number.isFinite(scale))fail('eigenproblem','非有限矩阵','non_finite_result');
  let sweep=0,relativeOffDiagonal=0;
  for(;sweep<=opt.maxSweeps;sweep++){
    let off=0;for(let i=0;i<n;i++)for(let j=0;j<i;j++)off+=2*b[i][j]**2;
    relativeOffDiagonal=Math.sqrt(off)/Math.max(Number.MIN_VALUE,scale);
    if(relativeOffDiagonal<=opt.eigenTolerance)break;
    if(sweep===opt.maxSweeps)fail('eigenproblem',`Jacobi 在 ${sweep} 扫描后未收敛；相对非对角范数 ${relativeOffDiagonal}`,'eigen_nonconvergence');
    for(let p=0;p<n-1;p++)for(let q=p+1;q<n;q++){
      const apq=b[p][q];if(apq===0)continue;
      const tau=(b[q][q]-b[p][p])/(2*apq);
      const t=tau===0?1:Math.sign(tau)/(Math.abs(tau)+Math.hypot(1,tau));
      const c=1/Math.hypot(1,t),s=t*c;
      b[p][p]-=t*apq;b[q][q]+=t*apq;b[p][q]=0;b[q][p]=0;
      for(let k=0;k<n;k++){
        if(k!==p&&k!==q){const kp=b[k][p],kq=b[k][q];b[k][p]=b[p][k]=c*kp-s*kq;b[k][q]=b[q][k]=s*kp+c*kq;}
        const vp=v[k][p],vq=v[k][q];v[k][p]=c*vp-s*vq;v[k][q]=s*vp+c*vq;
      }
    }
  }
  const pairs=Array.from({length:n},(_,j)=>({value:b[j][j],vector:v.map(r=>r[j])})).sort((x,y)=>x.value-y.value);
  if(pairs.some(p=>!Number.isFinite(p.value)||p.vector.some(x=>!Number.isFinite(x))))fail('eigenproblem','特征求解出现非有限值','non_finite_result');
  return {pairs,sweeps:sweep,relativeOffDiagonal};
}
function transform(local,item){
  const out=zeros(12),tmp=zeros(12),T=item.T;
  for(let i=0;i<12;i++)for(let k=0;k<12;k++)if(local[i][k])for(let j=0;j<12;j++)tmp[i][j]+=local[i][k]*T[k][j];
  for(let i=0;i<12;i++)for(let k=0;k<12;k++)if(T[k][i])for(let j=0;j<12;j++)out[i][j]+=T[k][i]*tmp[k][j];
  return out;
}
function assemble(matrix,local,item){const g=transform(local,item);for(let i=0;i<12;i++)for(let j=0;j<12;j++)matrix[item.dofs[i]][item.dofs[j]]+=g[i][j];}
function memberMass(item){
  const m=zeros(12),L=item.L,rho=item.material.density,A=item.section.A;
  for(const [i,j,c] of [[0,6,rho*A*L/6],[3,9,rho*(item.section.Iy+item.section.Iz)*L/6]]){m[i][i]=m[j][j]=2*c;m[i][j]=m[j][i]=c;}
  const c=rho*A*L/420,B=[[156,22*L,54,-13*L],[22*L,4*L*L,13*L,-3*L*L],[54,13*L,156,-22*L],[-13*L,-3*L*L,-22*L,4*L*L]];
  for(const [indices,signs] of [[[1,5,7,11],[1,1,1,1]],[[2,4,8,10],[1,-1,1,-1]]])for(let i=0;i<4;i++)for(let j=0;j<4;j++)m[indices[i]][indices[j]]=c*B[i][j]*signs[i]*signs[j];
  return m;
}
function massMatrix(a,input){
  plain(input,['formulation','source','units','nodalMasses'],'mass');
  if(!['consistent-member','explicit-nodal'].includes(input.formulation))fail('mass.formulation','须为 consistent-member / explicit-nodal');
  const source=text(input.source,'mass.source');
  plain(input.units,['translation','rotation'],'mass.units');
  if(input.units.translation!=='kg'||input.units.rotation!=='kg·m²')fail('mass.units','须明确 translation=kg、rotation=kg·m²');
  const nodalMasses=array(input.nodalMasses,'mass.nodalMasses',a.model.nodes.length).map((r,i)=>{
    const p='mass.nodalMasses.'+i;plain(r,['nodeId','translation','rotation','source'],p);
    const nodeId=id(r.nodeId,p+'.nodeId');if(!a.index.has(nodeId))fail(p+'.nodeId','节点不存在');
    return {nodeId,translation:vector(r.translation,p+'.translation',0),rotation:vector(r.rotation,p+'.rotation',0),source:text(r.source,p+'.source')};
  });
  if(new Set(nodalMasses.map(r=>r.nodeId)).size!==nodalMasses.length)fail('mass.nodalMasses','节点重复');
  const M=zeros(a.ndof);let memberPhysicalMass=0;
  if(input.formulation==='consistent-member')for(const item of a.prepared){
    if(item.material.density==null)fail('model.materials.'+item.material.id+'.density','一致质量需要每个已用材料的显式密度','missing_density');
    assemble(M,memberMass(item),item);memberPhysicalMass+=item.material.density*item.section.A*item.L;
  }
  for(const row of nodalMasses){const offset=a.index.get(row.nodeId);[...row.translation,...row.rotation].forEach((m,j)=>{M[offset+j][offset+j]+=m;});}
  const inputMass={formulation:input.formulation,source,units:{translation:'kg',rotation:'kg·m²'},nodalMasses};
  return {M,input:inputMass,memberPhysicalMass};
}
function nodesFor(a,vector){const full=new Float64Array(a.ndof);a.free.forEach((g,i)=>{full[g]=vector[i];});return a.model.nodes.map((n,i)=>({id:n.id,translation:Array.from(full.slice(6*i,6*i+3)),rotation:Array.from(full.slice(6*i+3,6*i+6))}));}
function massDirection(a,M,Mf,l,direction){
  const rigid=Array.from({length:a.ndof},(_,i)=>i%6<3?direction[i%6]:0),force=matvec(M,rigid),b=a.free.map(i=>force[i]);
  const physicalMass=dot(rigid,force),projectedMass=dot(b,cholSolve(l,b));
  return {direction:[...direction],inertiaVector:b,physicalMass,projectedMass,unrepresentedMass:Math.max(0,physicalMass-projectedMass),freeDofInfluenceMass:dot(a.free.map(i=>rigid[i]),matvec(Mf,a.free.map(i=>rigid[i])))};
}
function signature(input){return {inputHash:stableEngineeringHash(input),hashPurpose:'deterministic change detection; not cryptographic authenticity'};}
function base(a,input,scope){return {format:'tensorarchitect-frame3d-advanced-result',schemaVersion:1,modelId:a.model.id,sourceModelHash:a.model.sourceModelHash,sourceRevision:a.model.sourceRevision,...signature(input),scope,converged:true,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad',frequency:'Hz',period:'s',acceleration:'m/s²',inertia:'kg·m²'},dofs:{total:a.ndof,free:a.free.length,restrained:a.fixed.length,order:[...DOFS]},issues:[],limitations:[...STRUCTURAL_ADVANCED_LIMITATIONS],methodSources:clone(STRUCTURAL_ADVANCED_SOURCES)};}

function modal(input){
  plain(input,['model','mass','options'],'modal');const opt=options(input.options),a=system(input.model),mass=massMatrix(a,input.mass),M=reduced(mass.M,a.free),K=reduced(a.K,a.free);
  const factor=cholesky(M,'mass','singular_mass'),eig=symmetricEigen(congruence(K,factor.l),opt);
  if(eig.pairs.some(p=>p.value<=0))fail('eigenproblem','零/负特征值：存在刚体、机构、不稳定或数值失效','nonpositive_eigenvalue');
  const directions=[[1,0,0],[0,1,0],[0,0,1]].map(d=>massDirection(a,mass.M,M,factor.l,d));
  const selected=eig.pairs.slice(0,Math.min(opt.modeCount,a.free.length)),vectors=[],modes=[];
  let maxResidual=0,maxOrthogonalityError=0;
  for(let i=0;i<selected.length;i++){
    const pair=selected[i];let phi=Array.from(upper(factor.l,pair.vector));
    const mphi=matvec(M,phi),normalization=Math.sqrt(dot(phi,mphi));phi=phi.map(x=>x/normalization);
    const pivot=phi.reduce((best,x,j)=>Math.abs(x)>Math.abs(phi[best])?j:best,0);if(phi[pivot]<0)phi=phi.map(x=>-x);
    const mp=matvec(M,phi),kp=matvec(K,phi),residual=norm(kp.map((x,j)=>x-pair.value*mp[j]))/Math.max(Number.MIN_VALUE,norm(kp)+Math.abs(pair.value)*norm(mp));
    maxResidual=Math.max(maxResidual,residual);
    for(let j=0;j<vectors.length;j++)maxOrthogonalityError=Math.max(maxOrthogonalityError,Math.abs(dot(vectors[j],mp)));
    maxOrthogonalityError=Math.max(maxOrthogonalityError,Math.abs(dot(phi,mp)-1));
    vectors.push(phi);
    const participation=directions.map(d=>{const gamma=dot(phi,d.inertiaVector),effectiveMass=gamma**2;return {factor:gamma,effectiveMass,physicalMassRatio:d.physicalMass>0?effectiveMass/d.physicalMass:0,projectedMassRatio:d.projectedMass>0?effectiveMass/d.projectedMass:0};});
    modes.push({mode:i+1,eigenvalue:pair.value,angularFrequency:Math.sqrt(pair.value),frequency:Math.sqrt(pair.value)/(2*Math.PI),period:2*Math.PI/Math.sqrt(pair.value),generalizedMass:dot(phi,mp),relativeResidual:residual,participation:Object.fromEntries(['X','Y','Z'].map((axis,j)=>[axis,participation[j]])),shape:nodesFor(a,phi)});
  }
  if(maxResidual>opt.residualTolerance)fail('eigenproblem',`特征方程相对残差 ${maxResidual} 超过 ${opt.residualTolerance}`,'eigen_residual');
  if(maxOrthogonalityError>opt.orthogonalityTolerance)fail('eigenproblem',`质量正交误差 ${maxOrthogonalityError} 超过 ${opt.orthogonalityTolerance}`,'eigen_orthogonality');
  const summary=Object.fromEntries(directions.map((d,j)=>{
    const axis=['X','Y','Z'][j],effectiveMass=modes.reduce((s,m)=>s+m.participation[axis].effectiveMass,0);
    return [axis,{direction:d.direction,physicalMass:d.physicalMass,projectedMass:d.projectedMass,unrepresentedMass:d.unrepresentedMass,freeDofInfluenceMass:d.freeDofInfluenceMass,cumulativeEffectiveMass:effectiveMass,cumulativePhysicalMassRatio:d.physicalMass>0?effectiveMass/d.physicalMass:0,cumulativeProjectedMassRatio:d.projectedMass>0?effectiveMass/d.projectedMass:0}];
  }));
  const next=eig.pairs[modes.length],nextUnretainedFrequency=next?Math.sqrt(next.value)/(2*Math.PI):null,retainedBoundaryRelativeGap=next?(nextUnretainedFrequency-modes.at(-1).frequency)/nextUnretainedFrequency:null;
  const result={...base(a,input,'3d-linear-frame-consistent-or-explicit-mass-modal'),status:'calculated',mass:mass.input,memberPhysicalMass:mass.memberPhysicalMass,requestedModeCount:opt.modeCount,computedModeCount:modes.length,availableModeCount:a.free.length,nextUnretainedFrequency,retainedBoundaryRelativeGap,modes,massSummary:summary,massParticipationBasis:'uniform base translation of all nodes; b=(M R)_free includes fixed-end consistent-mass coupling; effective mass=(phi^T b)^2 for mass-normalized phi',modeShapeUnits:{translation:'kg^(-1/2)',rotation:'m^(-1)·kg^(-1/2)'},normalization:'phi^T M_free phi = 1; modal shape is a normalized vector, not an actual displacement',execution:{solver:'scaled Cholesky congruence + symmetric cyclic Jacobi',options:opt,sweeps:eig.sweeps,relativeOffDiagonal:eig.relativeOffDiagonal,maxRelativeResidual:maxResidual,maxMassOrthogonalityError:maxOrthogonalityError,minScaledMassPivot:factor.minScaledPivot}};
  if(opt.modeCount>a.free.length)result.issues.push(issue('mode-count-clamped','info','请求模态数超过自由度数；已计算全部可用模态。'));
  if(retainedBoundaryRelativeGap!==null&&retainedBoundaryRelativeGap<1e-6)result.issues.push(issue('truncated-frequency-cluster','warning','保留边界落在相对频差小于 1e-6 的近重根组内；应增加模态数保留完整子空间。'));
  return {a,mass,M,K,factor,vectors,result,opt};
}
export function solveFrame3DModal(input){checkJSON(input);return finish(modal(input).result);}

/** Equal modal damping; r <= 1 makes the symmetric expression well-conditioned. */
export function equalDampingCQCCorrelation(omegaI,omegaJ,dampingRatio){
  positive(omegaI,'omegaI');positive(omegaJ,'omegaJ');finite(dampingRatio,'dampingRatio',1e-6,.5);
  const r=Math.min(omegaI,omegaJ)/Math.max(omegaI,omegaJ),z=dampingRatio;
  return 8*z*z*(1+r)*r**1.5/((1-r*r)**2+4*z*z*r*(1+r)**2);
}
function spectrum(input){
  plain(input,['kind','units','source','dampingRatio','interpolation','outOfRange','points'],'spectrum');
  if(input.kind!=='pseudo-acceleration')fail('spectrum.kind','仅支持 pseudo-acceleration；不得将绝对加速度谱直接当伪加速度谱');
  plain(input.units,['period','acceleration'],'spectrum.units');if(input.units.period!=='s'||input.units.acceleration!=='m/s²')fail('spectrum.units','谱单位须为 s / m/s²；不自动将 g 转换');
  if(input.interpolation!=='linear'||input.outOfRange!=='error')fail('spectrum','须明确 linear 插值和 error 范围外策略；不隐式外推');
  const points=array(input.points,'spectrum.points',STRUCTURAL_ADVANCED_LIMITS.spectrumPoints,2).map((p,i)=>{plain(p,['period','acceleration'],'spectrum.points.'+i);return {period:finite(p.period,'period',0,1e8),acceleration:finite(p.acceleration,'acceleration',0,1e6)};});
  if(points.some((p,i)=>i&&p.period<=points[i-1].period))fail('spectrum.points','周期须严格递增，不允许重复');
  return {kind:input.kind,units:{period:'s',acceleration:'m/s²'},source:text(input.source,'spectrum.source'),dampingRatio:finite(input.dampingRatio,'spectrum.dampingRatio',1e-6,.5),interpolation:'linear',outOfRange:'error',points};
}
function ordinate(curve,T){
  const p=curve.points;if(T<p[0].period||T>p.at(-1).period)fail('spectrum.points',`模态周期 ${T} s 超出显式谱范围`,'spectrum_out_of_range');
  const i=p.findIndex(x=>x.period>=T);if(i===0)return p[0].acceleration;
  const a=p[i-1],b=p[i];return a.acceleration+(b.acceleration-a.acceleration)*(T-a.period)/(b.period-a.period);
}
function combine(values,correlation){
  let sum=0,scale=0;for(let i=0;i<values.length;i++)for(let j=0;j<values.length;j++){const term=values[i]*correlation[i][j]*values[j];sum+=term;scale+=Math.abs(term);}
  if(sum < -1e-12*Math.max(Number.MIN_VALUE,scale))fail('combination','组合二次型为负，不能生成结果','invalid_combination');
  return Math.sqrt(Math.max(0,sum));
}
export function solveFrame3DResponseSpectrum(input){
  checkJSON(input);plain(input,['model','mass','options','direction','spectrum','combination','minimumEffectiveMassRatio'],'responseSpectrum');
  const direction=vector(input.direction,'direction',-1,1);if(Math.abs(norm(direction)-1)>1e-10)fail('direction','须显式给出全局单位方向向量');
  if(!['SRSS','CQC'].includes(input.combination))fail('combination','须为 SRSS / CQC');
  const threshold=finite(input.minimumEffectiveMassRatio,'minimumEffectiveMassRatio',.01,1),curve=spectrum(input.spectrum);
  const {a,mass,M,factor,vectors,result:modalResult,opt}=modal({model:input.model,mass:input.mass,options:input.options??{}});
  const directionalMass=massDirection(a,mass.M,M,factor.l,direction);
  if(!(directionalMass.physicalMass>0)||directionalMass.projectedMass<=1e-14*directionalMass.physicalMass)fail('direction','激励方向无可参与的质量','no_participating_mass');
  const modes=modalResult.modes,correlation=modes.map((mi,i)=>modes.map((mj,j)=>input.combination==='SRSS'?(i===j?1:0):equalDampingCQCCorrelation(mi.angularFrequency,mj.angularFrequency,curve.dampingRatio)));
  const responses=modes.map((mode,i)=>{
    const gamma=dot(vectors[i],directionalMass.inertiaVector),Sa=ordinate(curve,mode.period),amplitude=gamma*Sa/mode.eigenvalue,freeDisplacement=vectors[i].map(x=>x*amplitude),full=new Float64Array(a.ndof);
    a.free.forEach((g,j)=>{full[g]=freeDisplacement[j];});
    const memberEndForces=a.prepared.map(item=>({id:item.member.id,objectId:item.member.objectId,values:matvec(item.k,matvec(item.T,item.dofs.map(g=>full[g])))}));
    // Elastic forces at supports are reported separately from any direct rigid
    // support-mass inertia. They are not a signed total earthquake load case.
    const ku=matvec(a.K,full),supportElasticActions=a.fixed.map(g=>({dof:g,value:ku[g]}));
    const baseElasticForce=[0,1,2].map(axis=>supportElasticActions.filter(r=>r.dof%6===axis).reduce((s,r)=>s+r.value,0));
    return {mode:mode.mode,period:mode.period,spectralAcceleration:Sa,participationFactor:gamma,effectiveMass:gamma**2,modalCoordinate:amplitude,displacement:Array.from(full),memberEndForces,supportElasticActions,baseElasticForce};
  });
  const nodes=a.model.nodes.map((n,i)=>({id:n.id,displacement:[0,1,2].map(j=>combine(responses.map(r=>r.displacement[6*i+j]),correlation)),rotation:[0,1,2].map(j=>combine(responses.map(r=>r.displacement[6*i+3+j]),correlation))}));
  const members=a.prepared.map((item,i)=>({id:item.member.id,objectId:item.member.objectId,localEndForceOrder:[...END_FORCES],localEndForcePeak:END_FORCES.map((_,j)=>combine(responses.map(r=>r.memberEndForces[i].values[j]),correlation))}));
  const supports=a.model.nodes.map((n,i)=>({id:n.id,elasticForcePeak:[0,1,2].map(j=>n.restraints[j]?combine(responses.map(r=>r.supportElasticActions.find(v=>v.dof===6*i+j)?.value??0),correlation):0),elasticMomentPeak:[0,1,2].map(j=>n.restraints[j+3]?combine(responses.map(r=>r.supportElasticActions.find(v=>v.dof===6*i+j+3)?.value??0),correlation):0)}));
  const effectiveMass=responses.reduce((s,r)=>s+r.effectiveMass,0),physicalRatio=effectiveMass/directionalMass.physicalMass,projectedRatio=effectiveMass/directionalMass.projectedMass;
  const issues=modalResult.issues.map(i=>i.code==='truncated-frequency-cluster'?{...i,severity:'error'}:i);
  if(physicalRatio+1e-10<threshold)issues.push(issue('insufficient-effective-mass','error',`保留模态有效质量/物理总质量为 ${physicalRatio}，低于显式要求 ${threshold}；增加模态、细化网格并核查约束及附加质量。`));
  if(input.combination==='SRSS'&&modes.some((mi,i)=>modes.slice(i+1).some(mj=>mj.angularFrequency/mi.angularFrequency<1.1)))issues.push(issue('srss-close-modes','warning','存在频率比小于 1.1 的模态；SRSS 忽略相关性，此数值提示不是规范判定，应评估显式 CQC。'));
  const closePair=modalResult.computedModeCount<modalResult.availableModeCount&&modalResult.computedModeCount===opt.modeCount;
  return finish({...base(a,input,'3d-linear-frame-single-direction-response-spectrum'),status:issues.some(i=>i.severity==='error')?'requires-correction':'calculated',issues,modal:modalResult,direction,spectrum:curve,combination:input.combination,correlationMatrix:correlation,modalResponses:responses,nodes,members,supports,baseElasticForcePeak:[0,1,2].map(j=>combine(responses.map(r=>r.baseElasticForce[j]),correlation)),massCheck:{physicalMass:directionalMass.physicalMass,projectedMass:directionalMass.projectedMass,unrepresentedMass:directionalMass.unrepresentedMass,cumulativeEffectiveMass:effectiveMass,cumulativePhysicalMassRatio:physicalRatio,cumulativeProjectedMassRatio:projectedRatio,minimumEffectiveMassRatio:threshold,criterion:'effective mass / full physical mass in input direction',passed:physicalRatio+1e-10>=threshold,truncatedModes:closePair},interpretation:'Outputs are unsigned component peak estimates from one base translation direction, not a simultaneous signed equilibrium state. End-force peaks cannot be independently summed or treated as a statically balanced load case.',limitations:[...STRUCTURAL_ADVANCED_LIMITATIONS,'响应谱不含缺失质量/刚性响应修正、残余模态修正、方向组合或基底附加质量的直接惯性反力。输出支座量是 K u 的弹性支座作用峰值，不等于含全部支座惯性项的总基底反力。','当前统一平动影响向量包含所有节点；投影质量可小于物理质量，约束集中质量和有限网格无法表达的惯性不得从物理分母隐去。','截断的重根模态子空间可能使响应依赖基向量；应包含整个近重根组并做模态数收敛比较。']});
}

/** Integral of compression P(x) times slope-shape products; N(x) may vary linearly. */
function geometricMatrix(item,endAxial,uniformAxial){
  const g=zeros(12),L=item.L,t=Math.sqrt(3/5),gauss=[[-t,5/9],[0,8/9],[t,5/9]];
  for(const [xi,w] of gauss){
    const s=(xi+1)/2,x=s*L,compression=endAxial+uniformAxial*x;
    const derivative=[(-6*s+6*s*s)/L,1-4*s+3*s*s,(6*s-6*s*s)/L,-2*s+3*s*s];
    for(const [indices,signs] of [[[1,5,7,11],[1,1,1,1]],[[2,4,8,10],[1,-1,1,-1]]])for(let i=0;i<4;i++)for(let j=0;j<4;j++)g[indices[i]][indices[j]]+=w*L/2*compression*derivative[i]*derivative[j]*signs[i]*signs[j];
  }
  return g;
}
export function solveFrame3DLinearBuckling(input){
  checkJSON(input);plain(input,['model','reference','options'],'buckling');
  plain(input.reference,['kind','id','source'],'reference');
  if(!['load-case','combination'].includes(input.reference.kind))fail('reference.kind','须为 load-case / combination');
  const reference={kind:input.reference.kind,id:id(input.reference.id,'reference.id'),source:text(input.reference.source,'reference.source')},opt=options(input.options),a=system(input.model);
  const calculations=runFrame3DLoadCombinations(a.model,{samplesPerMember:2,residualTolerance:opt.residualTolerance});
  const referenceResult=(reference.kind==='load-case'?calculations.loadCases:calculations.combinations).find(r=>r.selection.id===reference.id);
  if(!referenceResult)fail('reference.id','参考工况/组合不存在');
  if(!referenceResult.converged)fail('reference','参考静力计算未收敛','reference_nonconvergence');
  const G=zeros(a.ndof),referenceAxialForces=[];
  for(let i=0;i<a.prepared.length;i++){
    const item=a.prepared[i],r=referenceResult.members[i],p0=r.localEndForces[0],qx=r.uniformLoad.forcePerLength[0];
    assemble(G,geometricMatrix(item,p0,qx),item);
    referenceAxialForces.push({id:item.member.id,objectId:item.member.objectId,compressionAtI:p0,compressionAtJ:p0+qx*item.L,uniformAxialLoad:qx,units:{compression:'N',uniformAxialLoad:'N/m'},signConvention:'positive compression; tension contributes stabilizing negative geometric stiffness'});
  }
  const K=reduced(a.K,a.free),Gf=reduced(G,a.free),factor=cholesky(K,'stiffness','unstable_model'),eig=symmetricEigen(congruence(Gf,factor.l),opt);
  const muScale=Math.max(Number.MIN_VALUE,...eig.pairs.map(p=>Math.abs(p.value))),positivePairs=eig.pairs.filter(p=>p.value>Math.max(1e-14*muScale,Number.MIN_VALUE)).sort((x,y)=>y.value-x.value);
  if(!positivePairs.length)fail('reference','参考荷载没有可检出的正比例压屈特征值；不表示无限承载力','no_positive_buckling_mode');
  const pairs=positivePairs.slice(0,opt.modeCount),modes=[];let maxResidual=0;
  for(let i=0;i<pairs.length;i++){
    const loadFactor=1/pairs[i].value;let shape=Array.from(upper(factor.l,pairs[i].vector));
    const translations=shape.filter((_,j)=>a.free[j]%6<3),translationScale=maximum(translations),divisor=translationScale||maximum(shape);shape=shape.map(x=>x/divisor);
    const pivot=shape.reduce((best,x,j)=>Math.abs(x)>Math.abs(shape[best])?j:best,0);if(shape[pivot]<0)shape=shape.map(x=>-x);
    const kp=matvec(K,shape),gp=matvec(Gf,shape),relativeResidual=norm(kp.map((v,j)=>v-loadFactor*gp[j]))/Math.max(Number.MIN_VALUE,norm(kp)+Math.abs(loadFactor)*norm(gp));
    maxResidual=Math.max(maxResidual,relativeResidual);
    modes.push({mode:i+1,loadFactor,reciprocalEigenvalue:pairs[i].value,relativeResidual,normalization:translationScale?'max absolute free translation = 1':'no translational component; max absolute free rotation = 1',shape:nodesFor(a,shape)});
  }
  if(maxResidual>opt.residualTolerance)fail('eigenproblem',`屈曲特征残差 ${maxResidual} 超过 ${opt.residualTolerance}`,'eigen_residual');
  const issues=[];
  if(modes[0].loadFactor<=1)issues.push(issue('reference-at-or-above-ideal-buckling','error','参考荷载已达到/超过本模型理想线弹性分岔载荷；不得继续按未屈曲线弹性结果作为稳定设计。'));
  if(referenceResult.diagnostics.length)issues.push(issue('reference-static-diagnostics','warning',referenceResult.diagnostics.join('；')));
  return finish({...base(a,input,'3d-frame-axial-initial-stress-linear-eigenvalue-buckling'),status:issues.some(i=>i.severity==='error')?'requires-correction':'calculated',issues,reference,referenceAxialForces,referenceStaticResiduals:referenceResult.residuals,referenceMaxNodalDisplacement:referenceResult.maxNodalDisplacement,referenceNodes:referenceResult.nodes,criticalLoadFactor:modes[0].loadFactor,modes,requestedModeCount:opt.modeCount,computedModeCount:modes.length,availablePositiveModeCount:positivePairs.length,nonPositiveReciprocalEigenvalueCount:eig.pairs.length-positivePairs.length,reciprocalEigenvalueRange:{minimum:eig.pairs[0].value,maximum:eig.pairs.at(-1).value},equation:'K phi = lambda G_compression(reference) phi; applied reference action is multiplied by lambda',modeShapeNormalization:'Each mode states its arbitrary normalization; the shape is not a predicted deflection.',execution:{solver:'scaled Cholesky K congruence + symmetric cyclic Jacobi on L_K^(-1) G L_K^(-T), K=L_K L_K^T',geometricStiffness:'three-point Gauss integral of P(x) B_slope^T B_slope, exact for linearly varying axial force and cubic Hermite interpolation',options:opt,sweeps:eig.sweeps,relativeOffDiagonal:eig.relativeOffDiagonal,maxRelativeResidual:maxResidual,minScaledStiffnessPivot:factor.minScaledPivot,nonlinearEquilibriumPerformed:false,initialDisplacementStiffnessIncluded:false}});
}
