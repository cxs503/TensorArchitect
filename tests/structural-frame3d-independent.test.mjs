import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeFrame3D, solveLinearFrame3D, runFrame3DLoadCombinations} from '../dist/core/structural-frame3d.js';

// Independent oracle: section resultants follow from equilibrium of the part
// beyond a cut. Tip displacement/rotation follows from unit-load virtual work.
// No element/global stiffness matrix, nodal interpolation or linear solver is
// used here. Seven-point quadrature integrates the resulting polynomials.
const SEED = 8403;
const add = (a,b) => a.map((x,i) => x+b[i]);
const sub = (a,b) => a.map((x,i) => x-b[i]);
const scale = (a,s) => a.map(x => x*s);
const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = v => scale(v,1/Math.hypot(...v));
const basis = i => [0,1,2].map(j => i===j?1:0);
const maxAbs = values => Math.max(...values.map(Math.abs));
const relativeVectorError = (actual,expected) => maxAbs(sub(actual,expected))/Math.max(1e-15,maxAbs(expected));
const globalVector = (axes,v) => [0,1,2].map(i => axes.reduce((s,a,j) => s+a[i]*v[j],0));

function randomGenerator(seed){
  let state=seed>>>0;
  const uniform=()=>{
    state=(state+0x6D2B79F5)>>>0;
    let t=Math.imul(state^(state>>>15),state|1);
    t^=t+Math.imul(t^(t>>>7),t|61);
    return ((t^(t>>>14))>>>0)/4294967296;
  };
  const normal=()=>Math.sqrt(-2*Math.log(Math.max(Number.MIN_VALUE,uniform())))*Math.cos(2*Math.PI*uniform());
  return {uniform,normal,vector:()=>[normal(),normal(),normal()]};
}

function gaussLegendre(count){
  const points=[];
  for(let i=1;i<=count;i++){
    let x=Math.cos(Math.PI*(i-.25)/(count+.5)),derivative=0;
    for(let iteration=0;iteration<30;iteration++){
      let previous=1,current=x;
      for(let k=2;k<=count;k++){
        const next=((2*k-1)*x*current-(k-1)*previous)/k;
        previous=current;current=next;
      }
      derivative=count*(x*current-previous)/(x*x-1);
      const next=x-current/derivative;
      if(Math.abs(next-x)<1e-15){x=next;break;}
      x=next;
    }
    points.push({x,weight:2/((1-x*x)*derivative*derivative)});
  }
  return points;
}
const QUADRATURE=gaussLegendre(7);

function syntheticPolyline(random,memberCount,index){
  const positions=[[0,0,0]],bars=[];
  for(let i=0;i<memberCount;i++){
    const x=unit(random.vector());
    let candidate=random.vector(),projection=sub(candidate,scale(x,dot(candidate,x)));
    while(Math.hypot(...projection)<.1){candidate=random.vector();projection=sub(candidate,scale(x,dot(candidate,x)));}
    const y=unit(projection),z=cross(x,y),length=.7+2.3*random.uniform();
    const material={id:'MAT'+i,E:120e9+100e9*random.uniform(),G:40e9+50e9*random.uniform(),source:'Synthetic independent virtual-work oracle'};
    const section={id:'SEC'+i,A:.01+.025*random.uniform(),Iy:1e-5+6e-5*random.uniform(),Iz:1e-5+6e-5*random.uniform(),J:1e-5+3e-5*random.uniform(),source:'Explicit synthetic principal-axis properties'};
    bars.push({axes:[x,y,z],length,q:scale(random.vector(),200),torque:30*random.normal(),material,section});
    positions.push(add(positions.at(-1),scale(x,length)));
  }
  const force=scale(random.vector(),900),moment=scale(random.vector(),100);
  const input={
    format:'tensorarchitect-frame3d',schemaVersion:1,id:'independent-spatial-polyline-'+index,
    units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},
    basis:{source:'Deterministic synthetic statics/virtual-work verification; not an engineering project'},
    nodes:positions.map((position,i)=>({id:'N'+i,position,restraints:Array(6).fill(i===0)})),
    materials:bars.map(b=>b.material),sections:bars.map(b=>b.section),
    members:bars.map((b,i)=>({id:'M'+i,from:'N'+i,to:'N'+(i+1),materialId:b.material.id,sectionId:b.section.id,localY:b.axes[1]})),
    loadCases:[{id:'L',source:'Explicit synthetic six-component tip action and local distributed actions',nodalLoads:[{nodeId:'N'+memberCount,forces:force,moments:moment}],memberLoads:bars.map((b,i)=>({memberId:'M'+i,forcePerLength:b.q,torsionPerLength:b.torque}))}],
    combinations:[],
  };
  return {input,positions,bars,force,moment};
}

function oracle(caseData){
  const {positions,bars,force,moment}=caseData,tipPosition=positions.at(-1);
  // F and M are the actions of every downstream load on the cut section.
  function cutResultants(memberIndex,distance){
    const current=bars[memberIndex],point=add(positions[memberIndex],scale(current.axes[0],distance));
    let F=[...force],M=add(moment,cross(sub(tipPosition,point),force));
    for(let j=memberIndex;j<bars.length;j++){
      const b=bars[j],start=j===memberIndex?point:positions[j],length=j===memberIndex?b.length-distance:b.length;
      const distributedForce=scale(globalVector(b.axes,b.q),length),centre=add(start,scale(b.axes[0],length/2));
      F=add(F,distributedForce);
      M=add(M,add(cross(sub(centre,point),distributedForce),scale(b.axes[0],b.torque*length)));
    }
    return {point,F,M};
  }
  const tip=Array(6).fill(0),samples=[];let strainEnergy=0;
  for(let i=0;i<bars.length;i++){
    const b=bars[i],{axes,length,material:m,section:s}=b;
    const compliance=[1/(m.E*s.A),1/(m.G*s.J),1/(m.E*s.Iy),1/(m.E*s.Iz)];
    for(const {x,weight} of QUADRATURE){
      const distance=(x+1)*length/2,{point,F,M}=cutResultants(i,distance);
      const actions=[dot(axes[0],F),dot(axes[0],M),dot(axes[1],M),dot(axes[2],M)];
      const integrationWeight=weight*length/2;
      strainEnergy+=integrationWeight*.5*actions.reduce((sum,a,k)=>sum+a*a*compliance[k],0);
      for(let dof=0;dof<6;dof++){
        const virtualForce=dof<3?basis(dof):[0,0,0];
        const virtualMoment=add(cross(sub(tipPosition,point),virtualForce),dof>=3?basis(dof-3):[0,0,0]);
        const virtualActions=[dot(axes[0],virtualForce),dot(axes[0],virtualMoment),dot(axes[1],virtualMoment),dot(axes[2],virtualMoment)];
        tip[dof]+=integrationWeight*actions.reduce((sum,a,k)=>sum+a*compliance[k]*virtualActions[k],0);
      }
    }
    samples.push(Array.from({length:13},(_,j)=>{
      const {F,M}=cutResultants(i,j*length/12);
      // The exported shear convention uses the actions on the opposite cut face.
      return [dot(axes[0],F),-dot(axes[1],F),-dot(axes[2],F),dot(axes[0],M),dot(axes[1],M),dot(axes[2],M)];
    }));
  }
  return {tip,strainEnergy,samples};
}

test('independent statics/virtual work: six seeded heterogeneous 3D polylines, six tip DOFs, distributed force/torque and strain energy',t=>{
  const random=randomGenerator(SEED),memberCounts=[2,3,4,5,6,4];
  const summary={seed:SEED,memberCounts,maxRelativeErrors:{tip6DOF:0,strainEnergy:0,sectionForces:0},maximumEquilibriumResidual:0};
  for(const [index,count] of memberCounts.entries()){
    const data=syntheticPolyline(random,count,index),expected=oracle(data),actual=solveLinearFrame3D(data.input,{samplesPerMember:12});
    const tip=actual.nodes.at(-1),tipError=relativeVectorError([...tip.displacement,...tip.rotation],expected.tip);
    const energyError=Math.abs(actual.strainEnergy-expected.strainEnergy)/expected.strainEnergy;
    const actualSections=actual.members.flatMap(b=>b.samples.flatMap(s=>[s.N,s.Vy,s.Vz,s.T,s.My,s.Mz]));
    const sectionError=relativeVectorError(actualSections,expected.samples.flat(2));
    assert.equal(actual.converged,true,'case '+index+' numerical equilibrium');
    for(const [key,error] of Object.entries({tip6DOF:tipError,strainEnergy:energyError,sectionForces:sectionError})){
      assert.ok(Number.isFinite(error)&&error<2e-8,'case '+index+' '+key+' relative error '+error);
      summary.maxRelativeErrors[key]=Math.max(summary.maxRelativeErrors[key],error);
    }
    summary.maximumEquilibriumResidual=Math.max(summary.maximumEquilibriumResidual,...['relativeForce','relativeMoment','relativeGlobalForce','relativeGlobalMoment'].map(k=>actual.residuals[k]));
    assert.equal(actual.engineeringApproved,false);assert.equal(actual.regulatoryComplianceChecked,false);assert.equal(actual.readyForConstruction,false);
  }
  t.diagnostic(JSON.stringify(summary));
});

test('independent quartic beam solution: simultaneous support settlement, end moment, distributed load and positive/negative combination',t=>{
  const length=4,settlement=.003,E=200e9,Iy=2e-5,EI=E*Iy;
  const actions=[{id:'L1',q:-550,moment:275},{id:'L2',q:120,moment:-85}];
  const input={
    format:'tensorarchitect-frame3d',schemaVersion:1,id:'independent-loaded-settlement',
    units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:'Synthetic independent continuous-beam boundary solution'},
    nodes:[{id:'A',position:[0,0,0],restraints:Array(6).fill(true)},{id:'B',position:[length,0,0],restraints:[false,false,true,false,false,false],prescribed:[0,0,settlement,0,0,0]}],
    materials:[{id:'MAT',E,G:80e9,source:'Explicit synthetic elasticity'}],sections:[{id:'SEC',A:.02,Iy,Iz:5e-5,J:1e-5,source:'Explicit synthetic principal section'}],
    members:[{id:'M',from:'A',to:'B',materialId:'MAT',sectionId:'SEC',localY:[0,1,0]}],
    loadCases:actions.map(a=>({id:a.id,source:'Synthetic explicit action',nodalLoads:[{nodeId:'B',forces:[0,0,0],moments:[0,a.moment,0]}],memberLoads:[{memberId:'M',forcePerLength:[0,0,a.q]}]})),
    combinations:[{id:'C',source:'Synthetic combination; not a normative coefficient selection',limitState:'other',factors:[{caseId:'L1',factor:1.7},{caseId:'L2',factor:-.6}]}],
  };
  const report=runFrame3DLoadCombinations(input),combined={q:1.7*actions[0].q-.6*actions[1].q,moment:1.7*actions[0].moment-.6*actions[1].moment};
  let maxRelativeError=0;
  for(const [i,result] of [...report.loadCases,...report.combinations].entries()){
    const {q,moment}=i<2?actions[i]:combined;
    // w(x)=a*x²+b*x³+q*x⁴/(24EI), w(L)=settlement,
    // w''(L)=-moment/EI and w(0)=w'(0)=0. Rotation ry=-w'.
    const b=(-moment/EI-2*settlement/length**2-5*q*length**2/(12*EI))/(4*length);
    const a=settlement/length**2-b*length-q*length**2/(24*EI);
    const expectedRotation=-(2*a*length+3*b*length**2+q*length**3/(6*EI));
    const checks=[[result.nodes[1].rotation[1],expectedRotation],[result.nodes[0].reactionForces[2],6*EI*b],[result.nodes[1].reactionForces[2],-6*EI*b-q*length],[result.nodes[1].displacement[2],settlement]];
    for(const sample of result.members[0].samples)checks.push([sample.displacement[2],a*sample.x**2+b*sample.x**3+q*sample.x**4/(24*EI)]);
    for(const [actual,expected] of checks){
      const error=Math.abs(actual-expected)/Math.max(1e-8,Math.abs(expected));
      maxRelativeError=Math.max(maxRelativeError,error);assert.ok(error<1e-10,'case '+i+' loaded settlement error '+error);
    }
    assert.equal(result.converged,true);
  }
  const translated=structuredClone(input),offset=[99999990,-99999990,50000000];
  for(const node of translated.nodes)node.position=add(node.position,offset);
  const shifted=runFrame3DLoadCombinations(translated);let maximumOffsetDifference=0;
  for(const [i,result] of [...report.loadCases,...report.combinations].entries()){
    const after=[...shifted.loadCases,...shifted.combinations][i];
    for(let j=0;j<result.nodes.length;j++)maximumOffsetDifference=Math.max(maximumOffsetDifference,maxAbs(sub(result.nodes[j].displacement,after.nodes[j].displacement)),maxAbs(sub(result.nodes[j].rotation,after.nodes[j].rotation)));
  }
  assert.equal(shifted.converged,true);assert.equal(maximumOffsetDifference,0);
  t.diagnostic(JSON.stringify({cases:3,maximumRelativeError:maxRelativeError,globalOffset:offset,maximumOffsetDifference,supportSettlementAppliedOnce:true}));
});

test('direct structural API rejects sparse constraints, numeric vectors and model rows before normalization can infer missing values',()=>{
  const source=syntheticPolyline(randomGenerator(SEED),2,0).input;
  const mutations=[
    ['restraints',m=>{delete m.nodes[0].restraints[3];}],
    ['position',m=>{delete m.nodes[1].position[1];}],
    ['prescribed',m=>{m.nodes[0].prescribed=Array(6).fill(0);delete m.nodes[0].prescribed[4];}],
    ['localY',m=>{delete m.members[0].localY[0];}],
    ['forces',m=>{delete m.loadCases[0].nodalLoads[0].forces[1];}],
    ['moments',m=>{delete m.loadCases[0].nodalLoads[0].moments[2];}],
    ['forcePerLength',m=>{delete m.loadCases[0].memberLoads[0].forcePerLength[2];}],
    ['acceleration',m=>{const acceleration=[0,0,-9.81];delete acceleration[0];m.loadCases[0].gravity={acceleration,source:'Synthetic gravity'};}],
    ['nodes',m=>{delete m.nodes[1];}],
    ['sections',m=>{delete m.sections[0];}],
    ['nodalLoads',m=>{delete m.loadCases[0].nodalLoads[0];}],
  ];
  for(const [field,mutate] of mutations){
    const input=structuredClone(source);mutate(input);
    assert.throws(()=>normalizeFrame3D(input),error=>error.code==='invalid_input'&&error.path.includes(field)&&/稀疏数组/.test(error.message),field+' must have an explicit own value at every index');
  }
});
