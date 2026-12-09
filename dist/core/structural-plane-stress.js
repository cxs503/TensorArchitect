/** Bounded isotropic constant-strain triangular membrane analysis. SI only. */
import {checkJSON,plain,clone} from './production-data.js';
export const PLANE_STRESS_CST_LIMITS=Object.freeze({nodes:120,elements:500,residualTolerance:1e-8});
export const PLANE_STRESS_CST_LIMITATIONS=Object.freeze([
 '仅二维小应变、各向同性、线弹性平面应力常应变三角形；两个面内平移自由度，支座位移为零。',
 '载荷必须是明确的等效节点力；面力、体力和相邻结构作用须先按有来源的方法积分。',
 '单元应力为分片常数，不是节点连续应力；位移与应力的网格收敛须另行检查。',
 '不含板弯曲、壳、面外稳定、裂缝、塑性、配筋、地基、抗震设计或规范批准。',
 '数值平衡和来源字段不证明实际边界、材料、荷载或工程适用性已确认。',
]);
export const PLANE_STRESS_CST_SOURCES=Object.freeze([
 {title:'A. F. Bower, Applied Mechanics of Solids, 7.2',url:'https://solidmechanics.org/text/Chapter7_2/Chapter7_2.htm',use:'Plane-stress constitutive law and finite-element equilibrium.'},
 {title:'University of Alberta, Triangular Elements',url:'https://engcourses-uofa.ca/books/introduction-to-solid-mechanics/finite-element-analysis/two-dimensional-solid-elements/triangular-elements/',use:'Linear triangular interpolation and constant engineering strain.'},
 {title:'SciPy scipy.linalg.solve',url:'https://docs.scipy.org/doc/scipy/reference/generated/scipy.linalg.solve.html',use:'Independent Python validation solver; not a runtime dependency.'},
]);
const fail=(message,code='invalid_input')=>{throw Object.assign(new RangeError(message),{code});};
const num=(x,name,min=-1e16,max=1e16)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<min||x>max)fail('Invalid '+name);return Object.is(x,-0)?0:x;};
const text=(x,name,max=4000)=>{if(typeof x!=='string'||!x.trim()||x.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x))fail('Missing or invalid source: '+name);return x.trim();};
const id=(x,name)=>{const s=text(x,name,160);if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(s)||['__proto__','prototype','constructor'].includes(s))fail('Invalid '+name);return s;};
const arr=(x,n,name)=>{if(!Array.isArray(x)||x.length!==n)fail('Invalid '+name);return x;};
const zeros=n=>Array(n).fill(0),matrix=(n,m)=>Array.from({length:n},()=>zeros(m));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),mul=(a,b)=>a.map(row=>dot(row,b));
const maxabs=a=>a.reduce((s,x)=>Math.max(s,Math.abs(x)),0);
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
// Each orientation uses its own subtraction/product error scale; a remote
// component must not relax the overlap checks on a small local triangle.
const orientation=(a,b,c)=>{const p=(b[0]-a[0])*(c[1]-a[1]),q=(b[1]-a[1])*(c[0]-a[0]),d=p-q,e=16*Number.EPSILON*(Math.abs(p)+Math.abs(q));return d>e?1:d< -e?-1:0;};

export function normalizePlaneStressCST(input){
 checkJSON(input,{maxBytes:2*1024*1024});
 plain(input,['format','schemaVersion','id','name','units','source','nodes','elements'],'CST model');
 if(input.format!=='tensorarchitect-plane-stress-cst'||input.schemaVersion!==1)fail('Unsupported model');
 plain(input.units,['length','force','stress'],'CST units');
 for(const [k,v] of Object.entries({length:'m',force:'N',stress:'Pa'}))if(input.units[k]!==v)fail('Explicit SI units required');
 if(!Array.isArray(input.nodes)||input.nodes.length<3||input.nodes.length>120)fail('3–120 nodes required');
 if(!Array.isArray(input.elements)||!input.elements.length||input.elements.length>500)fail('1–500 elements required');
 const usedIds=new Set();
 const nodes=input.nodes.map((node,i)=>{
  plain(node,['id','xy','fixed','force','loadSource','supportSource'],'node '+i);
  const key=id(node.id,'node ID');if(usedIds.has(key))fail('Duplicate node '+key);usedIds.add(key);
  const xy=arr(node.xy,2,'xy').map(v=>num(v,'coordinate',-1e6,1e6));
  const fixed=arr(node.fixed,2,'fixed').map(v=>{if(typeof v!=='boolean')fail('Explicit boolean restraints required');return v;});
  const force=arr(node.force,2,'force').map(v=>num(v,'force'));
  return {id:key,xy,fixed,force,loadSource:force.some(v=>v!==0)?text(node.loadSource,'nodal load '+key):node.loadSource==null?null:text(node.loadSource,'nodal load '+key),supportSource:fixed.some(Boolean)?text(node.supportSource,'support '+key):node.supportSource==null?null:text(node.supportSource,'support '+key)};
 });
 const elementIds=new Set(),connectivity=new Set();
 const elements=input.elements.map((el,i)=>{
  plain(el,['id','nodes','E','nu','thickness','source'],'element '+i);
  const key=id(el.id,'element ID');if(elementIds.has(key))fail('Duplicate element ID');elementIds.add(key);
  const ns=arr(el.nodes,3,'element nodes').map(k=>{id(k,'node reference');if(!usedIds.has(k))fail('Unknown node '+k);return k;});
  const signature=[...ns].sort().join('\u0000');if(new Set(ns).size!==3||connectivity.has(signature))fail('Repeated node or triangle');connectivity.add(signature);
  const E=num(el.E,'E',1e-8,1e15),nu=num(el.nu,'nu'),thickness=num(el.thickness,'thickness',1e-9,1e4);
  if(nu<=-1||nu>=.5)fail('Invalid isotropic elastic material/thickness');
  return {id:key,nodes:ns,E,nu,thickness,source:text(el.source,'element '+key)};
 });
 return {format:input.format,schemaVersion:1,id:input.id==null?null:id(input.id,'model ID'),name:input.name==null?null:text(input.name,'model name',500),units:{length:'m',force:'N',stress:'Pa'},source:text(input.source,'model'),nodes,elements};
}
/** Reject overlapping triangles, coincident nodes and nonconforming hanging nodes. */
function checkTopology(model){
 const lookup=new Map(model.nodes.map((n,i)=>[n.id,i])),points=model.nodes.map(n=>n.xy);
 const span=Math.max(...[0,1].map(j=>Math.max(...points.map(p=>p[j]))-Math.min(...points.map(p=>p[j]))));
 if(!(span>0))fail('Degenerate mesh');
 for(let i=0;i<points.length;i++)for(let j=0;j<i;j++)if(points[i][0]===points[j][0]&&points[i][1]===points[j][1])fail('Coincident disconnected nodes','invalid_mesh');
 const edges=new Map(),triangles=[],used=new Set();
 for(const el of model.elements){
  const ix=el.nodes.map(k=>lookup.get(k)),p=ix.map(i=>points[i]),det=cross(...p);
  const scale=Math.max(...[0,1,2].map(i=>Math.hypot(p[i][0]-p[(i+1)%3][0],p[i][1]-p[(i+1)%3][1])**2));
  if(!Number.isFinite(det)||Math.abs(det)<=1e-12*scale||scale===0)fail('Degenerate triangle '+el.id,'invalid_mesh');
  ix.forEach(i=>used.add(i));triangles.push({ix,p,det});
  for(let k=0;k<3;k++){const a=ix[k],b=ix[(k+1)%3],key=[a,b].sort((a,b)=>a-b).join(':');const entry=edges.get(key)??{a,b,count:0};if(++entry.count>2)fail('Non-manifold triangle edge','invalid_mesh');edges.set(key,entry);}
 }
 if(used.size!==points.length)fail('Orphan node','invalid_mesh');
 for(const e of edges.values())for(let i=0;i<points.length;i++)if(i!==e.a&&i!==e.b){const a=points[e.a],b=points[e.b],p=points[i];if(orientation(a,b,p)===0&&dot(p.map((v,j)=>v-a[j]),p.map((v,j)=>v-b[j]))<0)fail('Hanging node on element edge','invalid_mesh');}
 const strictInside=(p,tri)=>[0,1,2].every(i=>orientation(tri.p[i],tri.p[(i+1)%3],p)*Math.sign(tri.det)>0);
 for(let i=0;i<triangles.length;i++)for(let j=0;j<i;j++){
  const a=triangles[i],b=triangles[j];
  if([0,1].some(k=>Math.min(...a.p.map(p=>p[k]))>=Math.max(...b.p.map(p=>p[k]))||Math.min(...b.p.map(p=>p[k]))>=Math.max(...a.p.map(p=>p[k]))))continue;
  if(a.p.some(p=>strictInside(p,b))||b.p.some(p=>strictInside(p,a)))fail('Overlapping triangles','invalid_mesh');
  for(let u=0;u<3;u++)for(let v=0;v<3;v++){
   const p=a.p[u],q=a.p[(u+1)%3],r=b.p[v],s=b.p[(v+1)%3];
   if(orientation(p,q,r)*orientation(p,q,s)<0&&orientation(r,s,p)*orientation(r,s,q)<0)fail('Crossing triangle edges','invalid_mesh');
  }
  const shared=a.ix.filter(k=>b.ix.includes(k));if(shared.length===2){const p=points[shared[0]],q=points[shared[1]],r=points[a.ix.find(k=>!shared.includes(k))],s=points[b.ix.find(k=>!shared.includes(k))];if(orientation(p,q,r)*orientation(p,q,s)>0)fail('Overlapping triangles on shared edge','invalid_mesh');}
 }
 return {lookup,span,boundaryEdgeCount:[...edges.values()].filter(e=>e.count===1).length};
}
export function solvePlaneStressCST(raw){
 const input=normalizePlaneStressCST(raw),topology=checkTopology(input),n=input.nodes.length*2;
 const K=matrix(n,n),F=input.nodes.flatMap(v=>v.force),fixed=[],free=[],elements=[];
 input.nodes.forEach((node,i)=>node.fixed.forEach((v,j)=>(v?fixed:free).push(2*i+j)));
 if(!free.length)fail('No free degrees of freedom');
 for(const el of input.elements){
  const ix=el.nodes.map(k=>topology.lookup.get(k)),[[x1,y1],[x2,y2],[x3,y3]]=ix.map(i=>input.nodes[i].xy),det=(x2-x1)*(y3-y1)-(x3-x1)*(y2-y1);
  const b=[y2-y3,y3-y1,y1-y2].map(v=>v/det),c=[x3-x2,x1-x3,x2-x1].map(v=>v/det);
  const B=[b.flatMap(v=>[v,0]),c.flatMap(v=>[0,v]),b.flatMap((v,i)=>[c[i],v])];
  const factor=el.E/(1-el.nu*el.nu),D=[[factor,el.nu*factor,0],[el.nu*factor,factor,0],[0,0,factor*(1-el.nu)/2]];
  const DB=matrix(3,6);for(let i=0;i<3;i++)for(let j=0;j<6;j++)DB[i][j]=dot(D[i],B.map(row=>row[j]));
  const area=Math.abs(det)/2,dofs=ix.flatMap(i=>[2*i,2*i+1]),volume=area*el.thickness;
  for(let i=0;i<6;i++)for(let j=0;j<6;j++)K[dofs[i]][dofs[j]]+=volume*dot(B.map(row=>row[i]),DB.map(row=>row[j]));
  elements.push({id:el.id,B,D,area,volume,dofs});
 }
 const m=free.length,L=matrix(m,m),s=free.map(i=>Math.sqrt(K[i][i]));let minScaledPivot=Infinity;
 if(s.some(x=>!Number.isFinite(x)||x<=0))fail('Singular stiffness','unstable_model');
 for(let i=0;i<m;i++)for(let j=0;j<=i;j++){
  let v=K[free[i]][free[j]]/s[i]/s[j];for(let k=0;k<j;k++)v-=L[i][k]*L[j][k];
  if(i===j){if(!Number.isFinite(v)||v<=1e-12)fail('Mechanism or ill-conditioned stiffness','unstable_model');minScaledPivot=Math.min(minScaledPivot,v);L[i][j]=Math.sqrt(v);}else L[i][j]=v/L[j][j];
 }
 const y=zeros(m),z=zeros(m),u=zeros(n);
 for(let i=0;i<m;i++){let v=F[free[i]]/s[i];for(let j=0;j<i;j++)v-=L[i][j]*y[j];y[i]=v/L[i][i];}
 for(let i=m-1;i>=0;i--){let v=y[i];for(let j=i+1;j<m;j++)v-=L[j][i]*z[j];z[i]=v/L[i][i];u[free[i]]=z[i]/s[i];}
 const ku=mul(K,u),reaction=ku.map((v,i)=>v-F[i]),forceScale=Math.max(maxabs(F),maxabs(ku),Number.MIN_VALUE);
 const residual=maxabs(free.map(i=>reaction[i]))/forceScale,totalForce=input.nodes.map((node,i)=>node.force.map((v,j)=>v+(node.fixed[j]?reaction[2*i+j]:0)));
 const balance=[0,1].map(j=>totalForce.reduce((s,v)=>s+v[j],0)),origin=input.nodes[0].xy;
 const momentBalance=input.nodes.reduce((s,node,i)=>s+(node.xy[0]-origin[0])*totalForce[i][1]-(node.xy[1]-origin[1])*totalForce[i][0],0),relativeMomentBalance=Math.abs(momentBalance)/Math.max(forceScale*topology.span,Number.MIN_VALUE);
 const work=dot(F,u),strainEnergy=dot(u,ku)/2;
 const elementResults=elements.map(e=>{const strain=mul(e.B,e.dofs.map(i=>u[i])),stress=mul(e.D,strain),[sx,sy,txy]=stress,mean=(sx+sy)/2,radius=Math.hypot((sx-sy)/2,txy);return {id:e.id,area:e.area,volume:e.volume,strain,stress,principalStress:[mean+radius,mean-radius],vonMisesStress:Math.sqrt(Math.max(0,sx*sx-sx*sy+sy*sy+3*txy*txy)),strainEnergy:e.volume*dot(strain,stress)/2};});
 const elementEnergy=elementResults.reduce((a,e)=>a+e.strainEnergy,0),energyScale=Math.max(Math.abs(work),Math.abs(2*strainEnergy),Math.abs(2*elementEnergy),Number.MIN_VALUE);
 const energyResidual=Math.max(Math.abs(work-2*strainEnergy),Math.abs(2*(elementEnergy-strainEnergy)))/energyScale;
 if(![...u,...ku,...balance,residual,relativeMomentBalance,energyResidual,work,strainEnergy,...elementResults.flatMap(e=>[e.area,e.volume,e.strainEnergy,e.vonMisesStress,...e.principalStress,...e.strain,...e.stress])].every(Number.isFinite))fail('Nonfinite result','nonfinite_result');
 const tolerance=PLANE_STRESS_CST_LIMITS.residualTolerance,passed=residual<=tolerance&&maxabs(balance)/forceScale<=tolerance&&relativeMomentBalance<=tolerance&&energyResidual<=tolerance;
 return {format:'tensorarchitect-plane-stress-cst-result',schemaVersion:1,modelId:input.id,status:passed?'calculated':'requires-correction',converged:passed,input:clone(input),units:{length:'m',force:'N',stress:'Pa',moment:'N·m',energy:'J',strain:'1'},scope:'2d-small-strain-isotropic-plane-stress-membrane',nodes:input.nodes.map((node,i)=>({id:node.id,xy:[...node.xy],displacement:u.slice(2*i,2*i+2),reaction:node.fixed.map((v,j)=>v?reaction[2*i+j]:null)})),elements:elementResults,checks:{passed,relativeFreeResidual:residual,forceBalance:balance,relativeForceBalance:maxabs(balance)/forceScale,momentBalance,momentOrigin:[...origin],relativeMomentBalance,relativeEnergyResidual:energyResidual,strainEnergy,elementEnergy,externalWork:work,tolerance},execution:{solver:'dense direct stiffness / diagonally scaled Cholesky',freeDofs:free.length,fixedDofs:fixed.length,minScaledPivot,boundaryEdgeCount:topology.boundaryEdgeCount,meshConvergenceVerified:false},stressOrder:['sigmaX','sigmaY','tauXY'],strainOrder:['epsilonX','epsilonY','engineeringGammaXY'],issues:passed?[]:[{id:'cst-equilibrium-failed',severity:'error',message:'面内平衡或能量核查未达到固定数值容差；结果仅供诊断。'}],limitations:[...PLANE_STRESS_CST_LIMITATIONS],sources:clone(PLANE_STRESS_CST_SOURCES),sourceEvidenceVerified:false,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
