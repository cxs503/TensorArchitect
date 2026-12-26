/**
 * Bounded, static 3D Euler–Bernoulli frame analysis in explicit SI units.
 * Six DOFs/node, rigid joints, straight prismatic members, principal section axes.
 * Numerical equilibrium is not a material, seismic or regulatory design check.
 */
import {SKYLINE_LIMITS, useStaticSkyline, StaticSparseMatrix, factorStaticSkyline} from './structural/static-skyline.js';
import {stableEngineeringHash} from './bim-engineering-math.js';

const LIMITS=Object.freeze({nodes:80,members:400,loadCases:16,combinations:24,resultSamplePoints:60000});
const UNITS=Object.freeze({length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'});
const DOFS=Object.freeze(['ux','uy','uz','rx','ry','rz']);
const END_FORCES=Object.freeze(['FxI','FyI','FzI','MxI','MyI','MzI','FxJ','FyJ','FzJ','MxJ','MyJ','MzJ']);
const LIMITATIONS=Object.freeze([
  '仅计算直杆、等截面、刚性节点的三维小变形线弹性静力响应；截面 y/z 轴须为主轴。',
  '未实现剪切变形、剪力墙/板壳、刚域/偏心、杆端释放、翘曲扭转、接触、塑性、稳定或 P–Delta。',
  '未实现模态、反应谱、时程或抗震验算；未执行现行规范自动荷载组合。组合系数均为显式输入。',
  '未进行混凝土承载力、配筋、裂缝、钢构件稳定、节点、地基基础或抗浮设计。',
  '节点 prescribed 为所有工况及组合共同的支座位移，始终只施加一次；不是被组合系数放大的独立荷载工况。',
  '杆件截面力极值按本模块支持的均布载解析求得；变形最大值是采样值，不保证捕捉所有内部极值。',
  '输入来源、objectId 与源模型摘要是追溯记录，未自动证明原件真实性或 BIM 几何对应关系。'
]);
const SOURCES=Object.freeze([
  {title:'OpenSees — Elastic Beam Column Element',url:'https://opensees.github.io/OpenSeesDocumentation/user/manual/model/elements/elasticBeamColumn.html',use:'三维线弹性梁的 A/E/G/J/Iy/Iz 参数与模型范围；非本模块已运行 OpenSees 的证明。'},
  {title:'OpenSees — Linear Transformation',url:'https://opensees.github.io/OpenSeesDocumentation/user/manual/model/geomTransf/Linear.html',use:'局部坐标、右手轴系及刚度/力向全局坐标变换。此模块用 localY 提示向量，接口不同于 OpenSees vecxz。'}
]);
const clone=value=>structuredClone(value);
const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
function fail(path,message,code='invalid_input'){const error=new RangeError(path+': '+message);error.code=code;error.path=path;throw error;}
function object(value,path,keys){if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail(path,'必须为普通对象');for(const key of Object.keys(value))if(!keys.includes(key))fail(path+'.'+key,'未知或未支持字段');return value;}
function text(value,path,{empty=false,max=4000}={}){if(typeof value!=='string'||value.length>max||(!empty&&!value.trim())||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))fail(path,'文本无效');return value.trim();}
function id(value,path){const result=text(value,path,{max:160});if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(result)||['__proto__','constructor','prototype'].includes(result))fail(path,'ID 无效');return result;}
function number(value,path,{min=-1e15,max=1e15,positive=false}={}){if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||positive&&value<=0)fail(path,'须为范围内有限数值');return value;}
function vector(value,n,path,options){if(!Array.isArray(value)||value.length!==n)fail(path,`须含 ${n} 个数值`);rows(value,path,n,n);return value.map((v,i)=>number(v,`${path}[${i}]`,options));}
function rows(value,path,max,min=0){if(!Array.isArray(value)||value.length<min||value.length>max)fail(path,`数组数量须为 ${min}–${max}`);for(let i=0;i<value.length;i++)if(!own(value,i))fail(`${path}[${i}]`,'数组索引须显式提供，不支持稀疏数组');return value;}
function unique(items,path,key='id'){const seen=new Set();for(const row of items){if(seen.has(row[key]))fail(path,'重复 '+key+': '+row[key]);seen.add(row[key]);}return items;}
function optionalHash(value,path){if(value==null)return null;if(typeof value!=='string'||!/^[a-f0-9]{64}$/i.test(value))fail(path,'须为 SHA-256 十六进制摘要');return value.toLowerCase();}
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm=a=>Math.hypot(...a);
const maxAbs=a=>a.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
const scale=(a,s)=>a.map(v=>v*s);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const add=(a,b)=>a.map((v,i)=>v+b[i]);
const multiply=(a,v)=>a.map(row=>dot(row,v));
const toGlobal=(axes,v)=>[0,1,2].map(i=>axes.reduce((sum,row,j)=>sum+row[i]*v[j],0));
function finiteResult(value,path='result'){if(typeof value==='number'&&!Number.isFinite(value))fail(path,'计算出现非有限数值','non_finite_result');if(Array.isArray(value))value.forEach((v,i)=>finiteResult(v,`${path}[${i}]`));else if(value&&typeof value==='object')for(const [k,v] of Object.entries(value))finiteResult(v,path+'.'+k);}

// Default dense continuous static frame budget. Only explicit skyline statics use a separate budget.
// Independent frame, support motion, modal and external tools retain their limits.
export const COUPLED_STATIC_DOF_LIMIT=650;
export const COUPLED_STATIC_NODE_LIMIT=Math.floor(COUPLED_STATIC_DOF_LIMIT/DOFS.length);
export function normalizeFrame3D(input){return normalizeBoundedFrame(input,LIMITS.nodes);}
export function coupledStaticNodeLimit(method){
  return useStaticSkyline(method)?SKYLINE_LIMITS.frameNodes:COUPLED_STATIC_NODE_LIMIT;
}
export function normalizeCoupledStaticFrame(input,method){
  const model=normalizeBoundedFrame(input,coupledStaticNodeLimit(method));
  const [load]=model.loadCases;
  if(model.loadCases.length!==1||model.combinations.length||load.gravity||load.memberLoads.length||
     model.nodes.some(n=>n.prescribed.some(v=>v!==0)))
    fail('frame3d','One explicit nodal case only; no member gravity or prescribed motion');
  return model;
}
function normalizeBoundedFrame(input,nodeLimit){
  const p='frame3d';object(input,p,['format','schemaVersion','id','name','units','basis','sourceRevision','sourceModelHash','nodes','materials','sections','members','loadCases','combinations','assumptions']);
  if(input.format!==undefined&&input.format!=='tensorarchitect-frame3d'||input.schemaVersion!==undefined&&input.schemaVersion!==1)fail(p,'不支持的模型格式或版本');
  object(input.units,p+'.units',Object.keys(UNITS));for(const [key,value] of Object.entries(UNITS))if(input.units[key]!==value)fail(p+'.units.'+key,'须明确为 '+value);
  object(input.basis,p+'.basis',['source','sourceDocumentHash','confirmedBy']);
  const basis={source:text(input.basis.source,p+'.basis.source'),sourceDocumentHash:optionalHash(input.basis.sourceDocumentHash,p+'.basis.sourceDocumentHash'),confirmedBy:input.basis.confirmedBy==null?null:text(input.basis.confirmedBy,p+'.basis.confirmedBy')};
  const nodes=unique(rows(input.nodes,p+'.nodes',nodeLimit,2).map((row,i)=>{
    const q=`${p}.nodes[${i}]`;object(row,q,['id','position','restraints','prescribed']);
    if(!Array.isArray(row.restraints)||row.restraints.length!==6||row.restraints.some(v=>typeof v!=='boolean'))fail(q+'.restraints','须显式提供 6 个布尔约束');rows(row.restraints,q+'.restraints',6,6);
    const prescribed=vector(row.prescribed??[0,0,0,0,0,0],6,q+'.prescribed',{min:-1e6,max:1e6});
    if(prescribed.some((v,j)=>!row.restraints[j]&&v!==0))fail(q+'.prescribed','自由 DOF 不可指定非零位移');
    return {id:id(row.id,q+'.id'),position:vector(row.position,3,q+'.position',{min:-1e8,max:1e8}),restraints:[...row.restraints],prescribed};
  }),p+'.nodes');
  const materials=unique(rows(input.materials,p+'.materials',100,1).map((row,i)=>{
    const q=`${p}.materials[${i}]`;object(row,q,['id','E','G','density','source']);
    return {id:id(row.id,q+'.id'),E:number(row.E,q+'.E',{positive:true,max:1e14}),G:number(row.G,q+'.G',{positive:true,max:1e14}),density:row.density==null?null:number(row.density,q+'.density',{positive:true,max:1e6}),source:text(row.source,q+'.source')};
  }),p+'.materials');
  const sections=unique(rows(input.sections,p+'.sections',LIMITS.members,1).map((row,i)=>{
    const q=`${p}.sections[${i}]`;object(row,q,['id','A','Iy','Iz','J','source']);
    return {id:id(row.id,q+'.id'),A:number(row.A,q+'.A',{positive:true,max:1e6}),Iy:number(row.Iy,q+'.Iy',{positive:true,max:1e12}),Iz:number(row.Iz,q+'.Iz',{positive:true,max:1e12}),J:number(row.J,q+'.J',{positive:true,max:1e12}),source:text(row.source,q+'.source')};
  }),p+'.sections');
  const byNode=new Map(nodes.map(row=>[row.id,row])),byMaterial=new Map(materials.map(row=>[row.id,row])),bySection=new Map(sections.map(row=>[row.id,row]));
  const members=unique(rows(input.members,p+'.members',LIMITS.members,1).map((row,i)=>{
    const q=`${p}.members[${i}]`;object(row,q,['id','from','to','materialId','sectionId','localY','objectId']);
    const member={id:id(row.id,q+'.id'),from:id(row.from,q+'.from'),to:id(row.to,q+'.to'),materialId:id(row.materialId,q+'.materialId'),sectionId:id(row.sectionId,q+'.sectionId'),localY:vector(row.localY,3,q+'.localY'),objectId:row.objectId==null?null:id(row.objectId,q+'.objectId')};
    if(!byNode.has(member.from)||!byNode.has(member.to)||member.from===member.to)fail(q,'节点引用无效');
    if(!byMaterial.has(member.materialId)||!bySection.has(member.sectionId))fail(q,'材料或截面引用不存在');
    const axis=sub(byNode.get(member.to).position,byNode.get(member.from).position),L=norm(axis),hint=norm(member.localY);
    if(L<1e-6)fail(q,'杆长须至少 1e-6 m');if(!hint||norm(cross(scale(axis,1/L),scale(member.localY,1/hint)))<1e-8)fail(q+'.localY','方向提示不可为零或平行于杆轴');
    return member;
  }),p+'.members');
  const byMember=new Map(members.map(row=>[row.id,row]));
  const loadCases=unique(rows(input.loadCases,p+'.loadCases',LIMITS.loadCases,1).map((row,i)=>{
    const q=`${p}.loadCases[${i}]`;object(row,q,['id','name','source','nodalLoads','memberLoads','gravity']);
    const nodalLoads=unique(rows(row.nodalLoads??[],q+'.nodalLoads',nodeLimit).map((load,j)=>{
      const r=`${q}.nodalLoads[${j}]`;object(load,r,['nodeId','forces','moments']);const nodeId=id(load.nodeId,r+'.nodeId');if(!byNode.has(nodeId))fail(r+'.nodeId','节点不存在');
      return {nodeId,forces:vector(load.forces,3,r+'.forces'),moments:vector(load.moments,3,r+'.moments')};
    }),q+'.nodalLoads','nodeId');
    const memberLoads=unique(rows(row.memberLoads??[],q+'.memberLoads',LIMITS.members).map((load,j)=>{
      const r=`${q}.memberLoads[${j}]`;object(load,r,['memberId','forcePerLength','torsionPerLength']);const memberId=id(load.memberId,r+'.memberId');if(!byMember.has(memberId))fail(r+'.memberId','杆件不存在');
      return {memberId,forcePerLength:vector(load.forcePerLength,3,r+'.forcePerLength'),torsionPerLength:number(load.torsionPerLength??0,r+'.torsionPerLength')};
    }),q+'.memberLoads','memberId');
    let gravity=null;
    if(row.gravity!=null){object(row.gravity,q+'.gravity',['acceleration','source']);gravity={acceleration:vector(row.gravity.acceleration,3,q+'.gravity.acceleration',{min:-1e4,max:1e4}),source:text(row.gravity.source,q+'.gravity.source')};for(const member of members)if(byMaterial.get(member.materialId).density==null)fail(q+'.gravity','自重需要每个已用材料的显式 density');}
    return {id:id(row.id,q+'.id'),name:text(row.name??row.id,q+'.name'),source:text(row.source,q+'.source'),nodalLoads,memberLoads,gravity};
  }),p+'.loadCases');
  const byCase=new Set(loadCases.map(row=>row.id));
  const combinations=unique(rows(input.combinations??[],p+'.combinations',LIMITS.combinations).map((row,i)=>{
    const q=`${p}.combinations[${i}]`;object(row,q,['id','name','source','limitState','factors']);
    if(!['ULS','SLS','other'].includes(row.limitState))fail(q+'.limitState','须明确 ULS/SLS/other；该标签不执行规范验算');
    const factors=unique(rows(row.factors,q+'.factors',LIMITS.loadCases,1).map((factor,j)=>{
      const r=`${q}.factors[${j}]`;object(factor,r,['caseId','factor']);const caseId=id(factor.caseId,r+'.caseId');if(!byCase.has(caseId))fail(r+'.caseId','工况不存在');return {caseId,factor:number(factor.factor,r+'.factor',{min:-100,max:100})};
    }),q+'.factors','caseId');
    return {id:id(row.id,q+'.id'),name:text(row.name??row.id,q+'.name'),source:text(row.source,q+'.source'),limitState:row.limitState,factors};
  }),p+'.combinations');
  for(const combination of combinations)if(byCase.has(combination.id))fail(p+'.combinations','工况与组合 ID 不得重名');
  const sourceRevision=input.sourceRevision==null?null:number(input.sourceRevision,p+'.sourceRevision',{min:0,max:Number.MAX_SAFE_INTEGER});if(sourceRevision!==null&&!Number.isSafeInteger(sourceRevision))fail(p+'.sourceRevision','须为整数版本');
  const assumptions=rows(input.assumptions??[],p+'.assumptions',50).map((value,i)=>text(value,`${p}.assumptions[${i}]`));
  return {format:'tensorarchitect-frame3d',schemaVersion:1,id:id(input.id,p+'.id'),name:text(input.name??input.id,p+'.name'),units:{...UNITS},basis,sourceRevision,sourceModelHash:optionalHash(input.sourceModelHash,p+'.sourceModelHash'),nodes,materials,sections,members,loadCases,combinations,assumptions};
}

function normalizeOptions(options={},single=false){
  object(options,'options',single?['loadCaseId','samplesPerMember','residualTolerance']:['samplesPerMember','residualTolerance']);
  const samplesPerMember=number(options.samplesPerMember??12,'options.samplesPerMember',{min:2,max:40});if(!Number.isSafeInteger(samplesPerMember))fail('options.samplesPerMember','须为整数');
  const residualTolerance=number(options.residualTolerance??1e-8,'options.residualTolerance',{min:1e-12,max:1e-4});
  return {samplesPerMember,residualTolerance,loadCaseId:options.loadCaseId==null?null:id(options.loadCaseId,'options.loadCaseId')};
}

/** Factor once, solve many RHS; diagonal scaling avoids mixing force/moment magnitudes. */
function factorPositiveDefinite(matrix){
  const n=matrix.length;if(!n)return ()=>[];
  const diagonal=matrix.map((row,i)=>{if(!Number.isFinite(row[i])||row[i]<=0)fail('stiffness','存在零刚度或未连接自由度','unstable_model');return Math.sqrt(row[i]);});
  const l=Array.from({length:n},()=>new Float64Array(n));
  for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
    let value=matrix[i][j]/diagonal[i]/diagonal[j];if(!Number.isFinite(value))fail('stiffness','非有限刚度','non_finite_result');
    for(let k=0;k<j;k++)value-=l[i][k]*l[j][k];
    if(i===j){if(value<=1e-12)fail('stiffness','矩阵奇异或病态，存在机构或约束不足','unstable_model');l[i][j]=Math.sqrt(value);}else l[i][j]=value/l[j][j];
  }
  return rhs=>{
    const y=new Float64Array(n),x=new Float64Array(n);
    for(let i=0;i<n;i++){let v=rhs[i]/diagonal[i];for(let j=0;j<i;j++)v-=l[i][j]*y[j];y[i]=v/l[i][i];}
    for(let i=n-1;i>=0;i--){let v=y[i];for(let j=i+1;j<n;j++)v-=l[j][i]*x[j];x[i]=v/l[i][i];}
    return Array.from(x,(value,i)=>value/diagonal[i]);
  };
}
function memberMatrices(member,model,byNode,byMaterial,bySection){
  const a=byNode.get(member.from),b=byNode.get(member.to),section=bySection.get(member.sectionId),material=byMaterial.get(member.materialId);
  const delta=sub(b.position,a.position),L=norm(delta),x=scale(delta,1/L),hint=scale(member.localY,1/norm(member.localY)),y0=sub(hint,scale(x,dot(hint,x))),y=scale(y0,1/norm(y0)),z=cross(x,y),axes=[x,y,z];
  const k=Array.from({length:12},()=>new Float64Array(12));
  for(const [i,j,value] of [[0,6,material.E*section.A/L],[3,9,material.G*section.J/L]]){k[i][i]=value;k[j][j]=value;k[i][j]=-value;k[j][i]=-value;}
  for(const [indices,signs,I] of [[[1,5,7,11],[1,1,1,1],section.Iz],[[2,4,8,10],[1,-1,1,-1],section.Iy]]){
    const EI=material.E*I,B=12*EI/L**3,C=6*EI/L**2,D=4*EI/L,F=2*EI/L,block=[[B,C,-B,C],[C,D,-C,F],[-B,-C,B,-C],[C,F,-C,D]];
    for(let i=0;i<4;i++)for(let j=0;j<4;j++)k[indices[i]][indices[j]]=block[i][j]*signs[i]*signs[j];
  }
  const T=Array.from({length:12},()=>new Float64Array(12));for(const offset of [0,3,6,9])for(let i=0;i<3;i++)for(let j=0;j<3;j++)T[offset+i][offset+j]=axes[i][j];
  const kt=Array.from({length:12},()=>new Float64Array(12)),global=Array.from({length:12},()=>new Float64Array(12));
  for(let i=0;i<12;i++)for(let j=0;j<12;j++)for(let h=0;h<12;h++)kt[i][j]+=k[i][h]*T[h][j];
  for(let i=0;i<12;i++)for(let j=0;j<12;j++)for(let h=0;h<12;h++)global[i][j]+=T[h][i]*kt[h][j];
  return {member,a,b,L,axes,k,T,global,material,section};
}
function prepare(model,skyline=false){
  const byNode=new Map(model.nodes.map(row=>[row.id,row])),byMaterial=new Map(model.materials.map(row=>[row.id,row])),bySection=new Map(model.sections.map(row=>[row.id,row]));
  const index=new Map(model.nodes.map((row,i)=>[row.id,i*6])),ndof=model.nodes.length*6,
    K=skyline?new StaticSparseMatrix(ndof):Array.from({length:ndof},()=>new Float64Array(ndof));
  const prepared=model.members.map(member=>{const item=memberMatrices(member,model,byNode,byMaterial,bySection),ia=index.get(member.from),ib=index.get(member.to),dofs=[0,1,2,3,4,5].map(i=>ia+i).concat([0,1,2,3,4,5].map(i=>ib+i));
    for(let i=0;i<12;i++)for(let j=0;j<12;j++){
      if(skyline)K.add(dofs[i],dofs[j],item.global[i][j]);
      else K[dofs[i]][dofs[j]]+=item.global[i][j];
    }
    return {...item,dofs};
  });
  const free=[],fixed=[],prescribed=new Float64Array(ndof);
  for(let i=0;i<model.nodes.length;i++)for(let j=0;j<6;j++)if(model.nodes[i].restraints[j]){fixed.push(6*i+j);prescribed[6*i+j]=model.nodes[i].prescribed[j];}else free.push(6*i+j);
  if(!fixed.length)fail('restraints','模型没有支座约束','unstable_model');
  // Check frame stability independently, before surfaces or soil can brace it.
  const solve=skyline?factorStaticSkyline(K,free).solve:factorPositiveDefinite(free.map(i=>free.map(j=>K[i][j])));
  return {K,prepared,index,free,fixed,prescribed,solve,ndof};
}
/**
 * In-memory analysis kernel for the advanced frame tools. This validates the
 * original model and reuses exactly the static solver's member matrices,
 * transformations, supports and stability check. Matrices and solve() are not
 * a portable result format; callers must not expose this object as JSON.
 */
export function assembleFrame3DSystem(input){
  const model=normalizeFrame3D(input);
  return {model,...prepare(model)};
}
export function assembleCoupledStaticFrame(input,method){
  const model=normalizeCoupledStaticFrame(input,method);
  return {model,...prepare(model,useStaticSkyline(method))};
}
function equivalentLoads(q,L){const [qx,qy,qz,mx]=q;return [qx*L/2,qy*L/2,qz*L/2,mx*L/2,-qz*L*L/12,qy*L*L/12,qx*L/2,qy*L/2,qz*L/2,mx*L/2,qz*L*L/12,-qy*L*L/12];}
function buildCaseLoads(loadCase,prepared){
  const force=new Float64Array(prepared.ndof),memberUniform=new Map();
  for(const load of loadCase.nodalLoads){const i=prepared.index.get(load.nodeId);for(let j=0;j<3;j++){force[i+j]+=load.forces[j];force[i+3+j]+=load.moments[j];}}
  const specified=new Map(loadCase.memberLoads.map(load=>[load.memberId,load]));
  for(const item of prepared.prepared){
    const row=specified.get(item.member.id),q=row?[...row.forcePerLength,row.torsionPerLength]:[0,0,0,0];
    if(loadCase.gravity){const body=multiply(item.axes,scale(loadCase.gravity.acceleration,item.material.density*item.section.A));for(let j=0;j<3;j++)q[j]+=body[j];}
    memberUniform.set(item.member.id,q);
    const equivalent=equivalentLoads(q,item.L);for(let j=0;j<12;j++)force[item.dofs[j]]+=item.T.reduce((s,row,k)=>s+row[j]*equivalent[k],0);
  }
  return {force,memberUniform};
}
function sectionForces(end,q,x){return {N:-end[0]-q[0]*x,Vy:end[1]+q[1]*x,Vz:end[2]+q[2]*x,T:-end[3]-q[3]*x,My:-end[4]-end[2]*x-q[2]*x*x/2,Mz:-end[5]+end[1]*x+q[1]*x*x/2};}
function sectionExtrema(end,q,L){
  const candidates=[0,L];if(q[1]!==0){const x=-end[1]/q[1];if(x>0&&x<L)candidates.push(x);}if(q[2]!==0){const x=-end[2]/q[2];if(x>0&&x<L)candidates.push(x);}
  const rows=candidates.map(x=>({x,...sectionForces(end,q,x)})),result={};
  for(const key of ['N','Vy','Vz','T','My','Mz']){const min=rows.reduce((a,b)=>b[key]<a[key]?b:a),max=rows.reduce((a,b)=>b[key]>a[key]?b:a);result[key]={min:{value:min[key],x:min.x},max:{value:max[key],x:max.x}};}return result;
}
/** Three-point Gauss integration is exact for the supported polynomial strain energy. */
function memberStrainEnergy(end,q,L,material,section){
  const t=Math.sqrt(3/5),points=[[-t,5/9],[0,8/9],[t,5/9]];
  return points.reduce((sum,[xi,weight])=>{
    const s=sectionForces(end,q,(xi+1)*L/2);
    return sum+weight*L/4*(s.N*s.N/(material.E*section.A)+s.T*s.T/(material.G*section.J)+s.My*s.My/(material.E*section.Iy)+s.Mz*s.Mz/(material.E*section.Iz));
  },0);
}
function analyzeResult(model,prepared,loads,selection,options){
  const {K,free,fixed,prescribed}=prepared,u=Array.from(prescribed),rhs=free.map(i=>loads.force[i]-fixed.reduce((s,j)=>s+K[i][j]*u[j],0)),solution=prepared.solve(rhs);
  for(let i=0;i<free.length;i++)u[free[i]]=solution[i];
  const internal=K.map(row=>dot(row,u)),residual=internal.map((value,i)=>value-loads.force[i]);
  finiteResult(u,'displacement');finiteResult(residual,'residual');
  const translationDofs=u.map((_,i)=>i).filter(i=>i%6<3),rotationDofs=u.map((_,i)=>i).filter(i=>i%6>=3),freeTranslation=free.filter(i=>i%6<3),freeRotation=free.filter(i=>i%6>=3);
  const forceScale=Math.max(1,maxAbs(translationDofs.map(i=>loads.force[i])),maxAbs(translationDofs.map(i=>internal[i]))),momentScale=Math.max(1,maxAbs(rotationDofs.map(i=>loads.force[i])),maxAbs(rotationDofs.map(i=>internal[i])));
  const relativeForceResidual=maxAbs(freeTranslation.map(i=>residual[i]))/forceScale,relativeMomentResidual=maxAbs(freeRotation.map(i=>residual[i]))/momentScale;
  const nodes=model.nodes.map((node,i)=>({id:node.id,position:[...node.position],displacement:u.slice(i*6,i*6+3),rotation:u.slice(i*6+3,i*6+6),restraints:[...node.restraints],reactionForces:[0,1,2].map(j=>node.restraints[j]?residual[i*6+j]:0),reactionMoments:[0,1,2].map(j=>node.restraints[j+3]?residual[i*6+j+3]:0)}));
  const members=prepared.prepared.map(item=>{
    const {L,section,material}=item,q=loads.memberUniform.get(item.member.id),localDisplacement=multiply(item.T,item.dofs.map(i=>u[i])),equivalent=equivalentLoads(q,L),localEndForces=multiply(item.k,localDisplacement).map((v,i)=>v-equivalent[i]),samples=[];
    for(let i=0;i<=options.samplesPerMember;i++){
      const t=i/options.samplesPerMember,x=t*L,N1=1-3*t*t+2*t**3,N2=L*(t-2*t*t+t**3),N3=3*t*t-2*t**3,N4=L*(-t*t+t**3),bubble=x*x*(L-x)**2/24;
      const local=[(1-t)*localDisplacement[0]+t*localDisplacement[6]+q[0]*x*(L-x)/(2*material.E*section.A),N1*localDisplacement[1]+N2*localDisplacement[5]+N3*localDisplacement[7]+N4*localDisplacement[11]+q[1]*bubble/(material.E*section.Iz),N1*localDisplacement[2]-N2*localDisplacement[4]+N3*localDisplacement[8]-N4*localDisplacement[10]+q[2]*bubble/(material.E*section.Iy)];
      const twist=(1-t)*localDisplacement[3]+t*localDisplacement[9]+q[3]*x*(L-x)/(2*material.G*section.J);
      samples.push({x,position:add(item.a.position,scale(item.axes[0],x)),displacement:toGlobal(item.axes,local),localDisplacement:local,twist,...sectionForces(localEndForces,q,x)});
    }
    return {id:item.member.id,objectId:item.member.objectId,from:item.member.from,to:item.member.to,materialId:item.member.materialId,sectionId:item.member.sectionId,length:L,localAxes:clone(item.axes),uniformLoad:{forcePerLength:q.slice(0,3),torsionPerLength:q[3]},localDisplacement,localEndForces,sectionForceExtrema:sectionExtrema(localEndForces,q,L),strainEnergy:memberStrainEnergy(localEndForces,q,L,material,section),samples,maxSampledDisplacement:Math.max(...samples.map(row=>norm(row.displacement)))};
  });
  const origin=model.nodes[0].position,equilibriumForce=[0,0,0],equilibriumMoment=[0,0,0];let appliedForceMagnitude=0,appliedMomentMagnitude=0;
  for(let i=0;i<nodes.length;i++){
    const f=[0,1,2].map(j=>loads.force[6*i+j]+nodes[i].reactionForces[j]),m=[0,1,2].map(j=>loads.force[6*i+3+j]+nodes[i].reactionMoments[j]),arm=sub(nodes[i].position,origin),moment=add(m,cross(arm,f));
    for(let j=0;j<3;j++){equilibriumForce[j]+=f[j];equilibriumMoment[j]+=moment[j];}
    appliedForceMagnitude+=norm([0,1,2].map(j=>loads.force[6*i+j]))+norm(nodes[i].reactionForces);
    appliedMomentMagnitude+=norm([0,1,2].map(j=>loads.force[6*i+3+j]))+norm(nodes[i].reactionMoments)+norm(arm)*(norm([0,1,2].map(j=>loads.force[6*i+j]))+norm(nodes[i].reactionForces));
  }
  const relativeGlobalForce=norm(equilibriumForce)/Math.max(1,appliedForceMagnitude),relativeGlobalMoment=norm(equilibriumMoment)/Math.max(1,appliedMomentMagnitude),maxResidual=Math.max(relativeForceResidual,relativeMomentResidual,relativeGlobalForce,relativeGlobalMoment),converged=maxResidual<=options.residualTolerance,diagnostics=[];
  if(!converged)diagnostics.push('方程或整体平衡残差超过显式容差。');
  if(members.some(row=>row.maxSampledDisplacement/row.length>.02))diagnostics.push('采样位移超过某杆长的2%；小变形假设需复核，此阈值仅为数值适用性提示。');
  const result={format:'tensorarchitect-frame3d-result',schemaVersion:1,modelId:model.id,inputHash:stableEngineeringHash(model),hashPurpose:'deterministic change detection; not cryptographic authenticity',sourceRevision:model.sourceRevision,sourceModelHash:model.sourceModelHash,status:!converged?'failed':diagnostics.length?'requires-review':'solved',converged,scope:'3d-linear-elastic-static-euler-bernoulli-frame',engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,selection:clone(selection),units:{...UNITS,moment:'N·m',distributedForce:'N/m',distributedTorque:'N·m/m'},dofOrder:[...DOFS],localEndForceOrder:[...END_FORCES],dofs:{total:prepared.ndof,free:free.length,restrained:fixed.length},nodes,members,residuals:{relativeForce:relativeForceResidual,relativeMoment:relativeMomentResidual,relativeGlobalForce,relativeGlobalMoment,tolerance:options.residualTolerance,globalForce:equilibriumForce,globalMoment:equilibriumMoment,momentOrigin:[...origin]},strainEnergy:members.reduce((sum,m)=>sum+m.strainEnergy,0),nodalQuadraticEnergy:.5*dot(u,internal),maxNodalDisplacement:Math.max(...nodes.map(row=>norm(row.displacement))),maxSampledDisplacement:Math.max(...members.map(row=>row.maxSampledDisplacement)),diagnostics,limitations:[...LIMITATIONS],methodSources:clone(SOURCES)};
  finiteResult(result);return result;
}

export function solveLinearFrame3D(input,options={}){
  const model=normalizeFrame3D(input),opt=normalizeOptions(options,true),caseId=opt.loadCaseId??(model.loadCases.length===1?model.loadCases[0].id:null);
  if(caseId===null)fail('options.loadCaseId','多个工况时须明确选择');const loadCase=model.loadCases.find(row=>row.id===caseId);if(!loadCase)fail('options.loadCaseId','工况不存在');
  const prepared=prepare(model);return analyzeResult(model,prepared,buildCaseLoads(loadCase,prepared),{kind:'load-case',id:loadCase.id,name:loadCase.name,source:loadCase.source},opt);
}

function envelope(results){
  if(!results.length)return {basis:'none',caseIds:[],nodes:[],members:[]};
  const extrema=items=>({min:items.reduce((a,b)=>b.value<a.value?b:a),max:items.reduce((a,b)=>b.value>a.value?b:a)});
  const nodes=results[0].nodes.map((node,i)=>({id:node.id,dofs:Object.fromEntries(DOFS.map((name,j)=>[name,extrema(results.map(r=>({value:j<3?r.nodes[i].displacement[j]:r.nodes[i].rotation[j-3],caseId:r.selection.id})))])),reactionForces:[0,1,2].map(j=>extrema(results.map(r=>({value:r.nodes[i].reactionForces[j],caseId:r.selection.id})))),reactionMoments:[0,1,2].map(j=>extrema(results.map(r=>({value:r.nodes[i].reactionMoments[j],caseId:r.selection.id}))))}));
  const members=results[0].members.map((member,i)=>({id:member.id,objectId:member.objectId,localEndForces:END_FORCES.map((name,j)=>({name,...extrema(results.map(r=>({value:r.members[i].localEndForces[j],caseId:r.selection.id})))})),sectionForces:Object.fromEntries(['N','Vy','Vz','T','My','Mz'].map(key=>[key,{min:results.map(r=>({...r.members[i].sectionForceExtrema[key].min,caseId:r.selection.id})).reduce((a,b)=>b.value<a.value?b:a),max:results.map(r=>({...r.members[i].sectionForceExtrema[key].max,caseId:r.selection.id})).reduce((a,b)=>b.value>a.value?b:a)}]))}));
  return {basis:results[0].selection.kind,caseIds:results.map(r=>r.selection.id),nodes,members};
}
export function runFrame3DLoadCombinations(input,options={}){
  const model=normalizeFrame3D(input),opt=normalizeOptions(options),count=model.loadCases.length+model.combinations.length;
  if(count*model.members.length*(opt.samplesPerMember+1)>LIMITS.resultSamplePoints)fail('options.samplesPerMember','结果采样量超过有界执行上限；减少单次工况、杆件或采样数','resource_limit');
  const prepared=prepare(model),loads=new Map(model.loadCases.map(row=>[row.id,buildCaseLoads(row,prepared)]));
  const loadCases=model.loadCases.map(row=>analyzeResult(model,prepared,loads.get(row.id),{kind:'load-case',id:row.id,name:row.name,source:row.source},opt));
  const combinations=model.combinations.map(row=>{
    const force=new Float64Array(prepared.ndof),memberUniform=new Map(model.members.map(m=>[m.id,[0,0,0,0]]));
    for(const factor of row.factors){const action=loads.get(factor.caseId);for(let i=0;i<force.length;i++)force[i]+=factor.factor*action.force[i];for(const [key,q] of action.memberUniform)for(let i=0;i<4;i++)memberUniform.get(key)[i]+=factor.factor*q[i];}
    return analyzeResult(model,prepared,{force,memberUniform},{kind:'combination',id:row.id,name:row.name,source:row.source,limitState:row.limitState,factors:clone(row.factors)},opt);
  });
  const all=[...loadCases,...combinations],converged=all.every(row=>row.converged);
  return {format:'tensorarchitect-frame3d-calculation',schemaVersion:1,modelId:model.id,inputHash:stableEngineeringHash(model),sourceRevision:model.sourceRevision,sourceModelHash:model.sourceModelHash,input:clone(model),status:!converged?'failed':all.some(row=>row.status==='requires-review')?'requires-review':'calculated',converged,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,scope:'3d-linear-elastic-static-euler-bernoulli-frame',units:{...UNITS},loadCases,combinations,envelopes:{loadCases:envelope(loadCases),combinations:envelope(combinations)},objectMap:model.members.map(m=>({memberId:m.id,objectId:m.objectId})),assumptions:[...model.assumptions],limitations:[...LIMITATIONS],methodSources:clone(SOURCES),execution:{solver:'TensorArchitect frame3d',method:'direct stiffness with scaled Cholesky; shared stiffness factorization',loadCasesSolved:loadCases.length,combinationsSolved:combinations.length,modellingAndCodeDesignChecksPerformed:false}};
}

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formatNumber=value=>Number.isFinite(value)?value===0?'0':Number(value.toPrecision(8)).toString():String(value);
function htmlTable(headers,rows){return '<table><thead><tr>'+headers.map(h=>'<th>'+escape(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>'<td>'+escape(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';}
/** Recompute from normalized input; a supplied solved=true result cannot manufacture a report. */
export function exportFrame3DCalculationHTML(input,options={}){
  const report=runFrame3DLoadCombinations(input,options),model=report.input;
  const sections=[];
  sections.push('<h1>'+escape(model.name)+' — 三维杆系静力计算书</h1><p class="state">计算状态：'+escape(report.status)+'。本计算书未作规范合格、配筋或施工签发结论。</p>');
  sections.push(htmlTable(['记录','内容'],[['模型 ID',model.id],['输入变化摘要',report.inputHash],['源模型 SHA-256',model.sourceModelHash??'未提供'],['源版本',model.sourceRevision??'未提供'],['依据',model.basis.source],['单位','m / N / Pa / kg / rad；力矩 N·m'],['自由度顺序',DOFS.join(', ')],['局部端力顺序',END_FORCES.join(', ')],['结果规模',`${model.nodes.length} 节点，${model.members.length} 杆件，${report.loadCases.length} 工况，${report.combinations.length} 组合`]]));
  sections.push('<h2>模型、材料与边界</h2>'+htmlTable(['材料','E (Pa)','G (Pa)','density (kg/m³)','来源'],model.materials.map(m=>[m.id,formatNumber(m.E),formatNumber(m.G),m.density===null?'未提供':formatNumber(m.density),m.source]))+htmlTable(['截面','A (m²)','Iy (m⁴)','Iz (m⁴)','J (m⁴)','来源'],model.sections.map(s=>[s.id,...['A','Iy','Iz','J'].map(k=>formatNumber(s[k])),s.source]))+htmlTable(['节点','坐标 (m)','约束 ux/uy/uz/rx/ry/rz','指定平移/转角 (m/rad)'],model.nodes.map(n=>[n.id,n.position.map(formatNumber).join(', '),n.restraints.map(v=>v?'固定':'自由').join('/'),n.prescribed.map(formatNumber).join(', ')]))+htmlTable(['杆件','I → J','材料/截面','localY 提示向量','BIM objectId'],model.members.map(m=>[m.id,m.from+' → '+m.to,m.materialId+' / '+m.sectionId,m.localY.map(formatNumber).join(', '),m.objectId??'未关联'])));
  sections.push('<h2>工况与显式组合</h2>'+htmlTable(['工况','来源','节点载荷条目','均布载条目','重力加速度 (m/s²)'],model.loadCases.map(c=>[c.id,c.source,c.nodalLoads.length,c.memberLoads.length,c.gravity?c.gravity.acceleration.map(formatNumber).join(', '):'未施加']))+htmlTable(['组合','标签','表达式','来源'],model.combinations.map(c=>[c.id,c.limitState,c.factors.map(f=>formatNumber(f.factor)+' × '+f.caseId).join(' + '),c.source])));
  for(const result of [...report.loadCases,...report.combinations]){
    sections.push('<section class="case"><h2>'+escape(result.selection.id)+' / '+escape(result.selection.name)+'</h2><p>状态：'+escape(result.status)+'；最大节点平移 '+formatNumber(result.maxNodalDisplacement)+' m；最大采样平移 '+formatNumber(result.maxSampledDisplacement)+' m。</p>'+htmlTable(['检查','实际值'],[['自由 DOF 力相对残差',formatNumber(result.residuals.relativeForce)],['自由 DOF 力矩相对残差',formatNumber(result.residuals.relativeMoment)],['整体力平衡 (N)',result.residuals.globalForce.map(formatNumber).join(', ')],['整体力矩平衡 (N·m)',result.residuals.globalMoment.map(formatNumber).join(', ')],['数值容差',formatNumber(result.residuals.tolerance)],['应变能 (J)',formatNumber(result.strainEnergy)]])+htmlTable(['节点','平移 (m)','转角 (rad)','反力 (N)','反力矩 (N·m)'],result.nodes.map(n=>[n.id,n.displacement.map(formatNumber).join(', '),n.rotation.map(formatNumber).join(', '),n.reactionForces.map(formatNumber).join(', '),n.reactionMoments.map(formatNumber).join(', ')]))+htmlTable(['杆件','局部 I 端 Fx/Fy/Fz (N)','局部 I 端 Mx/My/Mz (N·m)','局部 J 端 Fx/Fy/Fz (N)','局部 J 端 Mx/My/Mz (N·m)'],result.members.map(m=>[m.id,...[0,3,6,9].map(i=>m.localEndForces.slice(i,i+3).map(formatNumber).join(', '))]))+result.diagnostics.map(d=>'<p class="state">'+escape(d)+'</p>').join('')+'</section>');
  }
  sections.push('<h2>范围与未完成的设计验算</h2><ul>'+LIMITATIONS.map(v=>'<li>'+escape(v)+'</li>').join('')+'</ul><h2>方法资料</h2><ul>'+SOURCES.map(s=>'<li><a href="'+escape(s.url)+'">'+escape(s.title)+'</a> — '+escape(s.use)+'</li>').join('')+'</ul><h2>可复算原始输入</h2><pre>'+escape(JSON.stringify(model,null,2))+'</pre>');
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escape(model.name)+' 三维杆系计算书</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:1180px;margin:auto;padding:28px;color:#172f3b}h1,h2{color:#16495a}table{border-collapse:collapse;width:100%;font-size:12px;margin:16px 0;table-layout:auto}th,td{border:1px solid #cad9df;padding:7px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#edf3f5}.state{padding:10px;background:#fff4db;border-left:4px solid #a66d13}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px;background:#f4f6f7;padding:16px}@media print{body{padding:0;font-size:10pt}.case{break-before:page}table{font-size:8pt}tr{break-inside:avoid}h2{break-after:avoid}a{color:inherit}}</style></head><body>'+sections.join('\n')+'</body></html>';
}

export const FRAME3D_LIMITS=LIMITS;
