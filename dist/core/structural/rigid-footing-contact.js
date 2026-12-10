/** Rigid rectangular footing on uniform, compression-only Winkler springs (SI).
 * Positive downward settlement and vertical compressive load. Eccentricities
 * locate the vertical force resultant relative to the footing centre.
 */
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const norm=v=>Math.max(...v.map(Math.abs));
const fail=m=>{throw new RangeError(m);};
const rectangle=[[-1,-1],[1,-1],[1,1],[-1,1]];
function exactObject(v,keys,label){
  if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail(label+': plain object required');
  const d=Object.getOwnPropertyDescriptors(v);
  if(Reflect.ownKeys(d).length!==keys.length||keys.some(k=>!Object.hasOwn(d,k)||!Object.hasOwn(d[k],'value')))fail(label+': exact data fields required');
  return Object.fromEntries(keys.map(k=>[k,d[k].value]));
}
const numeric={lengthM:[0.01,100],widthM:[0.01,100],subgradeModulusNPerM3:[1e3,1e12],verticalLoadN:[1,1e10],eccentricityXM:[-40,40],eccentricityYM:[-40,40]};
function normalize(raw){
  const keys=Object.keys(numeric),p=exactObject(raw,[...keys,'sources'],'footing'),sources=exactObject(p.sources,keys,'sources');
  for(const k of keys){
    const [lo,hi]=numeric[k];
    if(typeof p[k]!=='number'||!Number.isFinite(p[k])||p[k]<lo||p[k]>hi)fail(k+': outside supported numerical range');
    if(typeof sources[k]!=='string'||!sources[k].trim()||sources[k].length>4000)fail(k+': explicit source required');
  }
  if(Math.abs(2*p.eccentricityXM/p.lengthM)>.8||Math.abs(2*p.eccentricityYM/p.widthM)>.8)fail('Resultant outside bounded eccentricity range');
  return {...p,sources};
}
function clip(q){
  const out=[];
  for(let i=0;i<4;i++){
    const a=rectangle[i],b=rectangle[(i+1)%4],sa=dot(q,[1,...a]),sb=dot(q,[1,...b]);
    if(sa>=0)out.push(a);
    if((sa<0&&sb>0)||(sa>0&&sb<0)){
      const t=sa/(sa-sb);
      out.push(a.map((x,j)=>x+t*(b[j]-x)));
    }
  }
  return out;
}
// Degree-two exact integration of [1,x,y]^T[1,x,y] over clipped polygon.
function integrals(q){
  const polygon=clip(q),H=Array.from({length:3},()=>[0,0,0]);let area=0;
  for(let i=1;i+1<polygon.length;i++){
    const a=polygon[0],b=polygon[i],c=polygon[i+1],A=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))/2;
    area+=A;
    for(const w of [[2/3,1/6,1/6],[1/6,2/3,1/6],[1/6,1/6,2/3]]){
      const v=[1,dot(w,[a[0],b[0],c[0]]),dot(w,[a[1],b[1],c[1]])];
      for(let j=0;j<3;j++)for(let k=0;k<3;k++)H[j][k]+=A/12*v[j]*v[k];
    }
  }
  return {polygon,H,areaFraction:area/4,resultants:H.map(row=>dot(row,q))};
}
function solve3(H,r){
  const m=H.map((row,i)=>[...row,r[i]]);
  for(let i=0;i<3;i++){
    let p=i;for(let j=i+1;j<3;j++)if(Math.abs(m[j][i])>Math.abs(m[p][i]))p=j;
    [m[i],m[p]]=[m[p],m[i]];
    if(!(Math.abs(m[i][i])>1e-14))fail('Ill-conditioned contact tangent');
    for(let j=i+1;j<3;j++){const s=m[j][i]/m[i][i];for(let k=i;k<4;k++)m[j][k]-=s*m[i][k];}
  }
  const x=[0,0,0];for(let i=2;i>=0;i--)x[i]=(m[i][3]-m[i].slice(i+1,3).reduce((s,v,j)=>s+v*x[i+j+1],0))/m[i][i];
  return x;
}
/** Bounded static equilibrium only: no soil yield, bearing-capacity or settlement compliance. */
export function solveRigidFootingContact(raw){
  const input=normalize(raw),{lengthM:L,widthM:B,subgradeModulusNPerM3:k,verticalLoadN:P,eccentricityXM:ex,eccentricityYM:ey}=input;
  const target=[1,2*ex/L,2*ey/B],res=s=>s.resultants.map((v,i)=>v-target[i]);
  let q=[1,3*target[1],3*target[2]],s=integrals(q),iterations=0;
  for(;norm(res(s))>1e-12&&iterations<80;iterations++){
    const step=solve3(s.H,res(s));let accepted=false;
    for(let alpha=1;alpha>=2**-25;alpha/=2){
      const next=q.map((v,i)=>v-alpha*step[i]),candidate=integrals(next);
      if(candidate.areaFraction>0&&norm(res(candidate))<norm(res(s))){q=next;s=candidate;accepted=true;break;}
    }
    if(!accepted)fail('Contact iteration failed to reduce equilibrium residual');
  }
  const residual=norm(res(s)),p0=P/(L*B),w0=p0/k;
  const pressure=([x,y])=>p0*Math.max(0,dot(q,[1,x,y]));
  const cornerPressuresPa=rectangle.map(pressure),contactPolygonM=s.polygon.map(([x,y])=>[x*L/2,y*B/2]);
  const resultantN=P*s.resultants[0],firstMomentXNm=P*L/2*s.resultants[1],firstMomentYNm=P*B/2*s.resultants[2];
  const settlement={centerM:w0*q[0],slopeX:2*w0*q[1]/L,slopeY:2*w0*q[2]/B};
  const energyJ=.5*P*w0*dot(q,s.resultants),externalWorkJ=P*(settlement.centerM+ex*settlement.slopeX+ey*settlement.slopeY);
  const energyResidual=Math.abs(2*energyJ-externalWorkJ)/Math.max(1e-30,Math.abs(2*energyJ)+Math.abs(externalWorkJ));
  if(residual>1e-10||energyResidual>1e-10||!(s.areaFraction>0&&s.areaFraction<=1+1e-12)||![
    ...q,...cornerPressuresPa,...Object.values(settlement),energyJ,externalWorkJ,resultantN,firstMomentXNm,firstMomentYNm,residual,energyResidual
  ].every(Number.isFinite))fail('Contact equilibrium or energy verification failed');
  return {format:'tensorarchitect-rigid-footing-contact-result',schemaVersion:1,method:'rigid rectangular footing / unilateral linear Winkler / exact clipped polygon moments',
    input,contactStatus:Math.min(...rectangle.map(v=>dot(q,[1,...v])))>=0?'full-contact':'partial-contact',
    contactAreaM2:L*B*s.areaFraction,contactAreaFraction:s.areaFraction,contactPolygonM,
    pressure:{meanOverFootprintPa:p0,affineNormalized:q,cornerOrder:['-x,-y','+x,-y','+x,+y','-x,+y'],cornerPressuresPa,maxPa:Math.max(...cornerPressuresPa)},
    settlement,resultants:{verticalForceN:resultantN,firstMomentXNm,firstMomentYNm,normalizedResidual:residual},
    execution:{iterations,elasticEnergyJ:energyJ,externalWorkJ,relativeEnergyResidual:energyResidual},
    engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false,
    limitations:['Rigid rectangular footing; uniform linear independent compression-only springs; small displacement, prescribed vertical force and eccentricities only.',
      'No horizontal load, sliding, soil yielding, layered soil, settlement interaction, nonlinear material, foundation bending, bearing capacity, geotechnical or code approval. Eccentricity bounds are numerical scope, not design criteria.']};
}
