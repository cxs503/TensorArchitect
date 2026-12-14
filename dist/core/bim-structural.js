/** Linear elastic planar Euler–Bernoulli frame analysis; SI units, three DOFs per node. */
import {normalizeFrame2D,engineeringNumber} from './bim-engineering-schema.js';
import {solvePositiveDefinite,maxAbs,stableEngineeringHash,engineeringGeometryFingerprint,engineeringModelAssociation,engineeringAnalyticalGeometryFingerprint} from './bim-engineering-math.js';

const multiply=(a,v)=>a.map(row=>row.reduce((s,x,j)=>s+x*v[j],0));
function memberMatrices(member,nodes,materials,sections){
  const a=nodes.get(member.from),b=nodes.get(member.to),material=materials.get(member.materialId),section=sections.get(member.sectionId),dx=b.x-a.x,dy=b.y-a.y,L=Math.hypot(dx,dy),c=dx/L,s=dy/L,EA=material.E*section.A,EI=material.E*section.I;
  const k=Array.from({length:6},()=>Array(6).fill(0)),A=EA/L,B=12*EI/L**3,C=6*EI/L**2,D=4*EI/L,F=2*EI/L;
  k[0][0]=A;k[0][3]=-A;k[3][0]=-A;k[3][3]=A;
  const indices=[1,2,4,5],bend=[[B,C,-B,C],[C,D,-C,F],[-B,-C,B,-C],[C,F,-C,D]];
  for(let i=0;i<4;i++)for(let j=0;j<4;j++)k[indices[i]][indices[j]]=bend[i][j];
  const T=[[c,s,0,0,0,0],[-s,c,0,0,0,0],[0,0,1,0,0,0],[0,0,0,c,s,0],[0,0,0,-s,c,0],[0,0,0,0,0,1]];
  const global=Array.from({length:6},()=>Array(6).fill(0));for(let i=0;i<6;i++)for(let j=0;j<6;j++)for(let p=0;p<6;p++)for(let q=0;q<6;q++)global[i][j]+=T[p][i]*k[p][q]*T[q][j];
  const [qx,qy]=member.uniformLoad,fixedLoad=[qx*L/2,qy*L/2,qy*L*L/12,qx*L/2,qy*L/2,-qy*L*L/12],globalLoad=Array.from({length:6},(_,i)=>T.reduce((sum,row,j)=>sum+row[i]*fixedLoad[j],0));
  return {L,c,s,EA,EI,k,T,global,fixedLoad,globalLoad,section};
}

export function solveLinearFrame2D(input,{residualTolerance=1e-7,samplesPerMember=24}={}){
  const model=normalizeFrame2D(input),{nodes,members}=model;
  engineeringNumber(residualTolerance,'归一化残差容差',1e-12,.01);engineeringNumber(samplesPerMember,'杆件采样数',2,100);
  if(!Number.isSafeInteger(samplesPerMember))throw new RangeError('杆件采样数须为整数');
  if(!nodes.length||!members.length)return {status:'not-configured',converged:false,engineeringApproved:false,scope:'linear-elastic-frame-2d',nodes:[],members:[],diagnostics:['请建立二维分析杆件、材料、截面、支座及荷载。']};
  const byNode=new Map(nodes.map(n=>[n.id,n])),index=new Map(nodes.map((n,i)=>[n.id,i*3])),materials=new Map(model.materials.map(m=>[m.id,m])),sections=new Map(model.sections.map(s=>[s.id,s])),ndof=nodes.length*3;
  const K=Array.from({length:ndof},()=>new Float64Array(ndof)),force=new Float64Array(ndof),prepared=[];
  for(const member of members){const data=memberMatrices(member,byNode,materials,sections),ia=index.get(member.from),ib=index.get(member.to),dofs=[ia,ia+1,ia+2,ib,ib+1,ib+2];
    for(let i=0;i<6;i++){force[dofs[i]]+=data.globalLoad[i];for(let j=0;j<6;j++)K[dofs[i]][dofs[j]]+=data.global[i][j];}prepared.push({member,data,dofs});
  }
  for(const load of model.loads){const i=index.get(load.nodeId);force[i]+=load.fx;force[i+1]+=load.fy;force[i+2]+=load.moment;}
  const free=[],fixed=[],u=new Float64Array(ndof);for(const node of nodes){const base=index.get(node.id);for(let j=0;j<3;j++)if(node.restraints[j]){fixed.push(base+j);u[base+j]=node.prescribed[j];}else free.push(base+j);}
  if(!fixed.length)throw new RangeError('二维框架缺少支座约束');
  const reduced=free.map(i=>free.map(j=>K[i][j])),rhs=free.map(i=>force[i]-fixed.reduce((sum,j)=>sum+K[i][j]*u[j],0));
  const solved=solvePositiveDefinite(reduced,rhs);for(let i=0;i<free.length;i++)u[free[i]]=solved[i];
  const internal=K.map(row=>row.reduce((sum,k,j)=>sum+k*u[j],0)),residual=internal.map((f,i)=>f-force[i]),forceScale=Math.max(1,maxAbs(Array.from(force)),maxAbs(internal)),relativeResidual=maxAbs(free.map(i=>residual[i]))/forceScale;
  if(Array.from(u).some(v=>!Number.isFinite(v)))throw new RangeError('结构计算出现非有限位移');
  const outputNodes=nodes.map(n=>{const i=index.get(n.id);return {id:n.id,name:n.name,x:n.x,y:n.y,ux:u[i],uy:u[i+1],rotation:u[i+2],restraints:n.restraints,reactions:[0,1,2].map(j=>n.restraints[j]?residual[i+j]:0)};});
  const outputMembers=prepared.map(({member,data,dofs})=>{
    const localDisplacement=multiply(data.T,dofs.map(i=>u[i])),localEndForces=multiply(data.k,localDisplacement).map((v,i)=>v-data.fixedLoad[i]),[qx,qy]=member.uniformLoad,samples=[];
    for(let i=0;i<=samplesPerMember;i++){
      const t=i/samplesPerMember,x=t*data.L,N1=1-3*t*t+2*t**3,N2=data.L*(t-2*t*t+t**3),N3=3*t*t-2*t**3,N4=data.L*(-t*t+t**3);
      const axial=(1-t)*localDisplacement[0]+t*localDisplacement[3]+qx*x*(data.L-x)/(2*data.EA),transverse=N1*localDisplacement[1]+N2*localDisplacement[2]+N3*localDisplacement[4]+N4*localDisplacement[5]+qy*x*x*(data.L-x)**2/(24*data.EI);
      const a=byNode.get(member.from),b=byNode.get(member.to),ux=data.c*axial-data.s*transverse,uy=data.s*axial+data.c*transverse;
      const axialForce=-localEndForces[0]-qx*x,shear=localEndForces[1]+qy*x,moment=-localEndForces[2]+localEndForces[1]*x+qy*x*x/2;
      const maxNormalStress=data.section.depth==null?null:Math.abs(axialForce)/data.section.A+Math.abs(moment)*data.section.depth/(2*data.section.I);
      samples.push({x,a:(1-t)*a.x+t*b.x,b:(1-t)*a.y+t*b.y,ux,uy,axialDisplacement:axial,transverseDisplacement:transverse,axialForce,shear,moment,maxNormalStress});
    }
    return {id:member.id,name:member.name,objectId:member.objectId,from:member.from,to:member.to,length:data.L,localDisplacement,localEndForces,samples,maxDisplacement:Math.max(...samples.map(p=>Math.hypot(p.ux,p.uy))),maxNormalStress:data.section.depth==null?null:Math.max(...samples.map(p=>p.maxNormalStress))};
  });
  const equilibrium={fx:0,fy:0,moment:0};for(let i=0;i<nodes.length;i++){const x=nodes[i].x,y=nodes[i].y;equilibrium.fx+=force[3*i]+outputNodes[i].reactions[0];equilibrium.fy+=force[3*i+1]+outputNodes[i].reactions[1];equilibrium.moment+=force[3*i+2]+outputNodes[i].reactions[2]+x*(force[3*i+1]+outputNodes[i].reactions[1])-y*(force[3*i]+outputNodes[i].reactions[0]);}
  const strainEnergy=.5*u.reduce((sum,v,i)=>sum+v*internal[i],0),diagnostics=[];
  if(outputMembers.some(m=>m.maxDisplacement/m.length>.02))diagnostics.push('计算位移超过杆长的 2%；小变形假设需要复核，未进行二阶效应分析。');
  const converged=relativeResidual<=residualTolerance;if(!converged)diagnostics.push('线性方程残差未达到给定容差。');
  return {status:converged?(diagnostics.length?'requires-review':'solved'):'failed',converged,engineeringApproved:false,scope:'2D prismatic linear-elastic Euler–Bernoulli frame, rigid member joints; no shear deformation, P–Delta, plasticity, buckling or reinforcement design',sourceRevision:model.sourceRevision,inputHash:stableEngineeringHash(model),plane:model.plane,units:{length:'m',force:'N',moment:'N·m',stress:'Pa',rotation:'rad'},dofs:{total:ndof,free:free.length,restrained:fixed.length},nodes:outputNodes,members:outputMembers,residuals:{relativeFreeDof:relativeResidual,tolerance:residualTolerance,globalEquilibrium:equilibrium},strainEnergy,maxDisplacement:Math.max(...outputMembers.map(m=>m.maxDisplacement)),diagnostics};
}

/** Extract only straight frame members lying in the requested plane; never invent supports/loads. */
export function createStructuralAnalysisFromElements(project,{plane='XZ',planeCoordinate=0,tolerance=.001,objectIds=null,E=30e9}={}){
  engineeringNumber(tolerance,'分析平面容差',1e-8,.1);engineeringNumber(E,'弹性模量',1,1e13);
  const axes=plane==='XY'?[0,1,2]:plane==='YZ'?[1,2,0]:plane==='XZ'?[0,2,1]:null;if(!axes)throw new RangeError('分析平面不受支持');
  const nodes=[],members=[],sections=[],diagnostics=[],levels=new Map(project.levels.map(l=>[l.id,l])),buildings=new Map(project.buildings.map(b=>[b.id,b]));
  const nodeAt=p=>{const x=p[axes[0]],y=p[axes[1]];let n=nodes.find(n=>Math.hypot(n.x-x,n.y-y)<=tolerance);if(!n){n={id:'SN'+(nodes.length+1),name:'分析节点 '+(nodes.length+1),x,y,restraints:[false,false,false],prescribed:[0,0,0]};nodes.push(n);}return n.id;};
  for(const e of project.bim?.elements??[]){if(!['beam','column'].includes(e.category)||objectIds&&!objectIds.includes(e.id))continue;const g=e.geometry,l=levels.get(e.levelId),b=buildings.get(l?.buildingId);if(!l||!b)continue;const origin=[b.x,b.y,l.elevation];let a,z,A,I,depth;
    if(g.transverseBores){diagnostics.push({objectId:e.id,reason:'横向开孔改变局部截面；未用等截面直梁代算。'});continue;}
    if(g.kind==='segment'&&g.section==='rectangle'&&!g.wallThickness){a=g.start.map((x,i)=>x+origin[i]);z=g.end.map((x,i)=>x+origin[i]);const axis=z.map((x,i)=>x-a[i]),L=Math.hypot(...axis),u=axis.map(x=>x/L);const normal=[0,0,0];normal[axes[2]]=1;
      // Existing segment roll convention must be reviewed for arbitrary axes; choose only horizontal rectangular beams here.
      if(Math.abs(u[2])>1e-8||plane==='XY'){diagnostics.push({objectId:e.id,reason:'倾斜矩形扫掠的截面主轴需要显式指定；未自动投影。'});continue;}A=g.width*g.height;I=g.width*g.height**3/12;depth=g.height;
    }else if(g.kind==='box'&&e.category==='column'&&Math.abs(g.rotation??0)<1e-8){a=[origin[0]+g.x+g.width/2,origin[1]+g.y+g.depth/2,origin[2]+g.z];z=[a[0],a[1],a[2]+g.height];A=g.width*g.depth;depth=plane==='XZ'?g.width:g.depth;I=plane==='XZ'?g.depth*g.width**3/12:g.width*g.depth**3/12;}
    else {diagnostics.push({objectId:e.id,reason:'仅自动提取无旋转矩形柱和水平实心矩形梁；其他截面须显式建立分析对象。'});continue;}
    if(Math.max(Math.abs(a[axes[2]]-planeCoordinate),Math.abs(z[axes[2]]-planeCoordinate))>tolerance){diagnostics.push({objectId:e.id,reason:'构件不在指定分析平面内，未投影。'});continue;}
    const sectionId='SS-'+e.id;sections.push({id:sectionId,name:e.name+' 截面',A,I,depth});members.push({id:'SM-'+e.id,name:e.name,from:nodeAt(a),to:nodeAt(z),materialId:'SMAT-E',sectionId,objectId:e.id,uniformLoad:[0,0]});
  }
  const model=normalizeFrame2D({plane,nodes,members,sections,materials:[{id:'SMAT-E',name:'用户指定线弹性模量',E,density:null}],loads:[],sourceRevision:project.revision,sourceGeometryHash:engineeringGeometryFingerprint(project,members.map(e=>e.objectId)),assumptions:['源 BIM 直杆件投影到指定平面；未自动补齐节点刚域、偏心或几何间隙。','截面已从支持的实体几何读取；材料 E、支座和荷载须独立确认。']},project);
  model.sourceAnalysisHash=engineeringAnalyticalGeometryFingerprint(model,'structure');
  return {model,diagnostics,limitations:['提取不会自动补齐构件偏心、节点刚域或梁柱物理间隙。','支座、荷载及材料模量须由设计者确认。','二维模型不能判断三维稳定、扭转、抗震、承载力或配筋。']};
}

/** Portable request only: no claim that a remote Tensor solver has run. */
export function createTensorSolverJob(project,{solver='TensorFEM',analysis=project.bim?.engineering?.structure,requestedOutputs=['displacement','reaction','member-force']}={}){
  if(solver!=='TensorFEM')throw new RangeError('当前桥接仅定义 TensorFEM 二维线弹性框架任务');const model=normalizeFrame2D(analysis,project),association=engineeringModelAssociation(project,model,'structure');if(association.status==='stale')throw new RangeError('源 BIM 几何已变化；请重新提取或复核分析模型后导出任务');if(!Array.isArray(requestedOutputs)||!requestedOutputs.length||requestedOutputs.some(x=>!['displacement','reaction','member-force','stress'].includes(x)))throw new RangeError('求解任务输出请求不受支持');
  return {format:'tensorarchitect-analysis-job',schemaVersion:1,solver,capability:'linear-elastic-frame-2d',status:'not-submitted',projectId:project.id,sourceRevision:project.revision,inputHash:stableEngineeringHash(model),modelAssociation:association,units:{length:'m',force:'N',stress:'Pa'},analysis:model,objectMap:model.members.map(m=>({analysisId:m.id,objectId:m.objectId})),requestedOutputs,execution:null};
}
