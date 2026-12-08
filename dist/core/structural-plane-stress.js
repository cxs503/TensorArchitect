/** Bounded two-dimensional constant-strain triangular membrane solver. SI only. */
export function solvePlaneStressCST(input) {
  const fail=m=>{throw new Error(m)};
  const num=(x,name)=>{if(typeof x!=='number'||!Number.isFinite(x))fail('Invalid '+name);return x};
  const src=(x,name)=>{if(typeof x!=='string'||!x.trim())fail('Missing source: '+name)};
  const id=(x,name)=>{if(typeof x!=='string'||!x.trim())fail('Invalid '+name);return x};
  const arr=(x,n,name)=>{if(!Array.isArray(x)||x.length!==n)fail('Invalid '+name);return x};
  const zeros=n=>Array(n).fill(0);
  const matrix=(n,m)=>Array.from({length:n},()=>zeros(m));
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
  const mul=(a,b)=>a.map(row=>dot(row,b));
  const maxabs=a=>a.reduce((s,x)=>Math.max(s,Math.abs(x)),0);
  if(!input||input.format!=='tensorarchitect-plane-stress-cst'||input.schemaVersion!==1)fail('Unsupported model');
  for(const [k,v] of Object.entries({length:'m',force:'N',stress:'Pa'}))if(input.units?.[k]!==v)fail('Explicit SI units required');
  src(input.source,'model');
  if(!Array.isArray(input.nodes)||input.nodes.length<3||input.nodes.length>120)fail('3–120 nodes required');
  if(!Array.isArray(input.elements)||!input.elements.length||input.elements.length>500)fail('1–500 elements required');
  const n=input.nodes.length*2, K=matrix(n,n), F=zeros(n), fixed=[],free=[], lookup=new Map();
  input.nodes.forEach((node,i)=>{
    const key=id(node.id,'node ID');if(lookup.has(key))fail('Duplicate node '+key);lookup.set(key,i);
    arr(node.xy,2,'xy').forEach(v=>num(v,'coordinate'));
    arr(node.fixed,2,'fixed').forEach((v,j)=>{if(typeof v!=='boolean')fail('Explicit boolean restraints required');(v?fixed:free).push(2*i+j)});
    arr(node.force,2,'force').forEach((v,j)=>F[2*i+j]=num(v,'force'));
    if(node.force.some(v=>v!==0))src(node.loadSource,'nodal load '+key);
  });
  if(!free.length)fail('No free degrees of freedom');
  const used=new Set(),ids=new Set(),connectivity=new Set(), elements=[];
  for(const el of input.elements){
    const key=id(el.id,'element ID');if(ids.has(key))fail('Duplicate element ID');ids.add(key);
    src(el.source,'element '+key);const E=num(el.E,'E'),nu=num(el.nu,'nu'),t=num(el.thickness,'thickness');
    if(E<=0||nu<=-1||nu>=0.5||t<=0)fail('Invalid isotropic elastic material/thickness');
    const ix=arr(el.nodes,3,'element nodes').map(k=>{if(!lookup.has(k))fail('Unknown node '+k);return lookup.get(k)});
    const signature=ix.slice().sort((a,b)=>a-b).join(',');
    if(new Set(ix).size!==3||connectivity.has(signature))fail('Repeated node or triangle');
    connectivity.add(signature);ix.forEach(i=>used.add(i));
    const [[x1,y1],[x2,y2],[x3,y3]]=ix.map(i=>input.nodes[i].xy);
    const det=(x2-x1)*(y3-y1)-(x3-x1)*(y2-y1);
    const scale=Math.max((x2-x1)**2+(y2-y1)**2,(x3-x1)**2+(y3-y1)**2,(x3-x2)**2+(y3-y2)**2);
    if(!Number.isFinite(det)||!Number.isFinite(scale)||Math.abs(det)<=1e-12*scale||scale===0)fail('Degenerate triangle '+key);
    const b=[y2-y3,y3-y1,y1-y2].map(v=>v/det),c=[x3-x2,x1-x3,x2-x1].map(v=>v/det);
    const B=[b.flatMap(v=>[v,0]),c.flatMap(v=>[0,v]),b.flatMap((v,i)=>[c[i],v])];
    const factor=E/(1-nu*nu),D=[[factor,nu*factor,0],[nu*factor,factor,0],[0,0,factor*(1-nu)/2]];
    const DB=matrix(3,6);for(let i=0;i<3;i++)for(let j=0;j<6;j++)DB[i][j]=dot(D[i],B.map(row=>row[j]));
    const area=Math.abs(det)/2,dofs=ix.flatMap(i=>[2*i,2*i+1]),volume=area*t;
    for(let i=0;i<6;i++)for(let j=0;j<6;j++)K[dofs[i]][dofs[j]]+=volume*dot(B.map(row=>row[i]),DB.map(row=>row[j]));
    elements.push({id:key,B,D,area,volume,dofs});
  }
  if(used.size!==input.nodes.length)fail('Orphan node');
  const m=free.length, L=matrix(m,m), s=free.map(i=>Math.sqrt(K[i][i]));
  if(s.some(x=>!Number.isFinite(x)||x<=0))fail('Singular stiffness');
  for(let i=0;i<m;i++)for(let j=0;j<=i;j++){
    let v=K[free[i]][free[j]]/s[i]/s[j];
    for(let k=0;k<j;k++)v-=L[i][k]*L[j][k];
    if(i===j){if(!Number.isFinite(v)||v<=1e-12)fail('Mechanism or ill-conditioned stiffness');L[i][j]=Math.sqrt(v);}
    else L[i][j]=v/L[j][j];
  }
  const y=zeros(m),z=zeros(m),u=zeros(n);
  for(let i=0;i<m;i++){let v=F[free[i]]/s[i];for(let j=0;j<i;j++)v-=L[i][j]*y[j];y[i]=v/L[i][i]}
  for(let i=m-1;i>=0;i--){let v=y[i];for(let j=i+1;j<m;j++)v-=L[j][i]*z[j];z[i]=v/L[i][i];u[free[i]]=z[i]/s[i]}
  const ku=mul(K,u),reaction=ku.map((v,i)=>v-F[i]);
  const forceScale=Math.max(maxabs(F),maxabs(ku),Number.MIN_VALUE);
  const residual=maxabs(free.map(i=>reaction[i]))/forceScale;
  const balance=[0,1].map(j=>input.nodes.reduce((a,node,i)=>a+F[2*i+j]+(node.fixed[j]?reaction[2*i+j]:0),0));
  const work=dot(F,u),strainEnergy=dot(u,ku)/2;
  const elementResults=elements.map(e=>{
    const strain=mul(e.B,e.dofs.map(i=>u[i])),stress=mul(e.D,strain);
    return {id:e.id,area:e.area,volume:e.volume,strain,stress,strainEnergy:e.volume*dot(strain,stress)/2};
  });
  const elementEnergy=elementResults.reduce((a,e)=>a+e.strainEnergy,0);
  const energyScale=Math.max(Math.abs(work),Math.abs(2*strainEnergy),Math.abs(2*elementEnergy),Number.MIN_VALUE);
  const energyResidual=Math.max(Math.abs(work-2*strainEnergy),Math.abs(2*(elementEnergy-strainEnergy)))/energyScale;
  if(![...u,...ku,...balance,residual,energyResidual,work,strainEnergy,...elementResults.flatMap(e=>[e.area,e.volume,e.strainEnergy,...e.strain,...e.stress])].every(Number.isFinite))fail('Nonfinite result');
  const passed=residual<=1e-8&&maxabs(balance)/forceScale<=1e-8&&energyResidual<=1e-8;
  return {format:'tensorarchitect-plane-stress-cst-result',schemaVersion:1,status:passed?'computed':'requires-correction',nodes:input.nodes.map((node,i)=>({id:node.id,displacement:u.slice(2*i,2*i+2),reaction:node.fixed.map((v,j)=>v?reaction[2*i+j]:null)})),elements:elementResults,checks:{passed,relativeFreeResidual:residual,forceBalance:balance,relativeEnergyResidual:energyResidual,strainEnergy,elementEnergy,externalWork:work,tolerance:1e-8},stressOrder:['sigmaX','sigmaY','tauXY'],strainOrder:['epsilonX','epsilonY','engineeringGammaXY'],limitations:['Linear isotropic constant-strain plane-stress triangles, small displacement, zero prescribed support movement, explicit nodal forces only. No plate bending, shells, cracking, reinforcement, seismic or code approval.'],engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
}
