/** Bounded rectangular Mindlin plate/Winkler solver. No project inputs or code approvals. */
export function solveRectangularMindlinPlate(input) {
  const fail=(m)=>{throw new RangeError(m)};
  const obj=(v,keys,name)=>{if(!v||Object.getPrototypeOf(v)!==Object.prototype||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)||!('value' in Object.getOwnPropertyDescriptor(v,k))))fail('Invalid '+name);return v};
  const number=(v,lo,hi,name)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)fail('Invalid '+name);return v};
  const integer=(v,lo,hi,name)=>{number(v,lo,hi,name);if(!Number.isInteger(v))fail('Invalid '+name);return v};
  const source=(v,name)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail('Missing source '+name);return v.trim()};
  const p=obj(input,['format','schemaVersion','lengthM','widthM','thicknessM','EPa','nu','shearCorrection','subdivisionsX','subdivisionsY','pressurePa','foundationModulusNPerM3','edgeRestraints','sources'],'input');
  if(p.format!=='tensorarchitect-rectangular-mindlin-plate'||p.schemaVersion!==1)fail('Unsupported plate format');
  const a=number(p.lengthM,.01,1e3,'lengthM'),b=number(p.widthM,.01,1e3,'widthM'),t=number(p.thicknessM,.00001,1e2,'thicknessM');
  if(t/Math.min(a,b)>.2||t/Math.min(a,b)<.001)fail('Thickness/span outside bounded 0.001–0.2 range');
  const E=number(p.EPa,1e3,1e15,'EPa'),nu=number(p.nu,-.49,.49,'nu'),kap=number(p.shearCorrection,.1,1,'shearCorrection');
  const nx=integer(p.subdivisionsX,2,12,'subdivisionsX'),ny=integer(p.subdivisionsY,2,12,'subdivisionsY'),hx=a/nx,hy=b/ny;
  if(Math.max(hx/hy,hy/hx)>10)fail('Rectangular element aspect ratio exceeds 10');
  const q=number(p.pressurePa,-1e9,1e9,'pressurePa'),k=number(p.foundationModulusNPerM3,0,1e12,'foundationModulusNPerM3');
  obj(p.sources,['geometry','material','pressure','foundation','shearCorrection'],'sources');const sources=Object.fromEntries(Object.entries(p.sources).map(([n,v])=>[n,source(v,n)]));
  obj(p.edgeRestraints,['left','right','bottom','top'],'edgeRestraints');
  const restraints=Object.fromEntries(Object.entries(p.edgeRestraints).map(([key,v])=>{obj(v,['fixed','source'],'edge restraint');if(!Array.isArray(v.fixed)||v.fixed.length!==3||[0,1,2].some(i=>!Object.hasOwn(v.fixed,i)||typeof v.fixed[i]!=='boolean'))fail('Explicit three boolean restraints required');return [key,{fixed:v.fixed.slice(),source:source(v.source,key)}]}));
  const nn=(nx+1)*(ny+1),nd=3*nn,zero=n=>new Float64Array(n),K=Array.from({length:nd},()=>zero(nd)),F=zero(nd),fixed=Array(nd).fill(false),nodes=[],elements=[];
  const D=E*t**3/(12*(1-nu**2)),S=kap*E/(2*(1+nu))*t,Db=[[D,D*nu,0],[D*nu,D,0],[0,0,D*(1-nu)/2]];
  for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
    const n=j*(nx+1)+i,edges=[...(i===0?['left']:[]),...(i===nx?['right']:[]),...(j===0?['bottom']:[]),...(j===ny?['top']:[])];
    const f=[0,1,2].map(d=>edges.some(e=>restraints[e].fixed[d]));
    for(let d=0;d<3;d++)fixed[3*n+d]=f[d];nodes.push({id:'N'+n,xM:i*hx,yM:j*hy,fixed:f,supportSources:edges.map(e=>restraints[e].source)});
  }
  function shape(x,y){
    const X=[-1,1,1,-1],Y=[-1,-1,1,1],N=X.map((s,i)=>(1+s*x)*(1+Y[i]*y)/4),dx=X.map((s,i)=>s*(1+Y[i]*y)/(2*hx)),dy=Y.map((s,i)=>s*(1+X[i]*x)/(2*hy));
    return {N,dx,dy};
  }
  // MITC4 shear tying on rectangular elements: interpolate covariant
  // shear components at the four edge midpoints. No reduced-integration
  // hourglass mode is introduced by replacing the entire shear integral.
  const sx=(x,y)=>{const s=shape(x,y),v=zero(12);for(let i=0;i<4;i++){v[3*i]=s.dx[i];v[3*i+1]=-s.N[i]}return v};
  const sy=(x,y)=>{const s=shape(x,y),v=zero(12);for(let i=0;i<4;i++){v[3*i]=s.dy[i];v[3*i+2]=-s.N[i]}return v};
  const lowerX=sx(0,-1),upperX=sx(0,1),leftY=sy(-1,0),rightY=sy(1,0);
  function matrices(x,y){
    const {N,dx,dy}=shape(x,y),B=Array.from({length:3},()=>zero(12)),g=[zero(12),zero(12)],w=zero(12);
    for(let i=0;i<4;i++){B[0][3*i+1]=dx[i];B[1][3*i+2]=dy[i];B[2][3*i+1]=dy[i];B[2][3*i+2]=dx[i];w[3*i]=N[i]}
    for(let l=0;l<12;l++){g[0][l]=((1-y)*lowerX[l]+(1+y)*upperX[l])/2;g[1][l]=((1-x)*leftY[l]+(1+x)*rightY[l])/2}
    return {B,g,w};
  }
  const gauss=[-1/Math.sqrt(3),1/Math.sqrt(3)],weight=hx*hy/4,ke=Array.from({length:12},()=>zero(12)),fe=zero(12);
  for(const x of gauss)for(const y of gauss){
    const {B,g,w}=matrices(x,y);
    for(let i=0;i<12;i++){fe[i]+=weight*q*w[i];for(let j=0;j<12;j++){let z=S*(g[0][i]*g[0][j]+g[1][i]*g[1][j])+k*w[i]*w[j];for(let r=0;r<3;r++)for(let c=0;c<3;c++)z+=B[r][i]*Db[r][c]*B[c][j];ke[i][j]+=weight*z}}
  }
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const ids=[j*(nx+1)+i,j*(nx+1)+i+1,(j+1)*(nx+1)+i+1,(j+1)*(nx+1)+i],dof=ids.flatMap(n=>[3*n,3*n+1,3*n+2]);
    elements.push({id:'E'+elements.length,ids,dof});for(let l=0;l<12;l++){F[dof[l]]+=fe[l];for(let m=0;m<12;m++)K[dof[l]][dof[m]]+=ke[l][m]}
  }
  const free=Array.from({length:nd},(_,i)=>i).filter(i=>!fixed[i]),nf=free.length;if(!nf)fail('No free degrees of freedom');
  const scale=free.map(i=>Math.sqrt(K[i][i]));if(scale.some(s=>!(s>0)||!Number.isFinite(s)))fail('Nonpositive stiffness diagonal');
  const L=Array.from({length:nf},()=>zero(nf));let minPivot=Infinity;
  for(let i=0;i<nf;i++)for(let j=0;j<=i;j++){let v=K[free[i]][free[j]]/scale[i]/scale[j];for(let l=0;l<j;l++)v-=L[i][l]*L[j][l];if(i===j){minPivot=Math.min(minPivot,v);if(!(v>1e-12))fail('Singular, unstable or ill-conditioned plate stiffness');L[i][j]=Math.sqrt(v)}else L[i][j]=v/L[j][j]}
  const v=zero(nf),u=zero(nd);
  for(let i=0;i<nf;i++){let z=F[free[i]]/scale[i];for(let j=0;j<i;j++)z-=L[i][j]*v[j];v[i]=z/L[i][i]}
  for(let i=nf-1;i>=0;i--){let z=v[i];for(let j=i+1;j<nf;j++)z-=L[j][i]*v[j];v[i]=z/L[i][i];u[free[i]]=v[i]/scale[i]}
  const dot=(x,y)=>x.reduce((s,z,i)=>s+z*y[i],0);
  const Ku=K.map(row=>dot(row,u)),R=Ku.map((z,i)=>z-F[i]);
  // Scale the backward error by the actual absolute term sum, not by
  // unrelated geometry or mixed force/moment units.
  let maxResidual=0;
  for(const i of free){const scale=K[i].reduce((s,x,j)=>s+Math.abs(x*u[j]),Math.abs(F[i]));maxResidual=Math.max(maxResidual,Math.abs(R[i])/Math.max(1e-30,scale))}
  let springForce=0,springEnergy=0,bendingEnergy=0,shearEnergy=0;
  const elementResults=elements.map(e=>{
    const ue=e.dof.map(i=>u[i]);
    for(const x of gauss)for(const y of gauss){const {B,g,w}=matrices(x,y),cur=B.map(r=>dot(r,ue)),mom=Db.map(r=>dot(r,cur)),gam=g.map(r=>dot(r,ue)),def=dot(w,ue);springForce+=weight*k*def;springEnergy+=.5*weight*k*def**2;bendingEnergy+=.5*weight*dot(cur,mom);shearEnergy+=.5*weight*S*dot(gam,gam)}
    const {B,g,w}=matrices(0,0),cur=B.map(r=>dot(r,ue));return {id:e.id,nodeIds:e.ids.map(i=>nodes[i].id),centerDeflectionM:dot(w,ue),bendingMomentPerWidthNmPerM:Db.map(r=>dot(r,cur)),transverseShearPerWidthNPerM:g.map(r=>S*dot(r,ue))};
  });
  const supportForce=nodes.reduce((s,n,i)=>s+(n.fixed[0]?R[3*i]:0),0),applied=q*a*b;
  const forceResidual=Math.abs(applied+supportForce-springForce)/Math.max(1e-30,Math.abs(applied)+Math.abs(supportForce)+Math.abs(springForce));
  const work=dot(F,u),energy=bendingEnergy+shearEnergy+springEnergy,energyResidual=Math.abs(2*energy-work)/Math.max(1e-30,Math.abs(2*energy)+Math.abs(work));
  if(![...u,...R,maxResidual,forceResidual,energyResidual].every(Number.isFinite)||maxResidual>1e-9||forceResidual>1e-6||energyResidual>1e-6)fail('Plate equilibrium or energy verification failed');
  return {format:'tensorarchitect-rectangular-mindlin-plate-result',schemaVersion:1,method:'rectangular four-node Mindlin plate; MITC4 edge-midpoint shear tying; 2x2 integration; bilateral Winkler foundation',sources,edgeRestraints:restraints,units:{length:'m',rotation:'rad',force:'N',moment:'N·m',plateMoment:'N·m/m',transverseShear:'N/m',energy:'J'},parameters:{lengthM:a,widthM:b,thicknessM:t,EPa:E,nu,shearCorrection:kap,pressurePa:q,foundationModulusNPerM3:k,subdivisionsX:nx,subdivisionsY:ny,D_Nm:D,S_NPerM:S},nodes:nodes.map((n,i)=>({...n,deflectionM:u[3*i],slopeRotationRad:[u[3*i+1],u[3*i+2]],reaction:[0,1,2].map(d=>fixed[3*i+d]?R[3*i+d]:0)})),elements:elementResults,execution:{freeDofs:nf,minScaledPivot:minPivot,maxFreeBackwardError:maxResidual,verticalForceRelativeResidual:forceResidual,energyRelativeResidual:energyResidual,appliedForceN:applied,edgeSupportForceN:supportForce,foundationResistingForceN:springForce,bendingEnergyJ:bendingEnergy,shearEnergyJ:shearEnergy,foundationEnergyJ:springEnergy,externalWorkJ:work},engineeringApproved:false,readyForConstruction:false,limitations:['Regular rectangular midsurface only; no openings, arbitrary quadrilaterals, membrane or frame coupling.','Uniform isotropic small-displacement linear-elastic plate, explicit uniform pressure and zero edge restraints.','Bilateral linear Winkler springs are not soil bearing capacity, contact/uplift, settlement interaction or geotechnical approval.','Element moments/shears are center samples, not design envelopes; no reinforcement, punching, crack, seismic or code verification.']};
}
