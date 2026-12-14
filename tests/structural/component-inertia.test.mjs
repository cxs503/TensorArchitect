import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleWallMembraneInertia,assembleFrameInertia} from '../../dist/core/structural/component-inertia.js';
const src='Public synthetic component inertia',rho=2500,E=30e9,G=12.5e9,A=.1,Iy=.002,Iz=.003,J=.004,L=3;
const near=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t*Math.max(1e-12,Math.abs(b)),a+' != '+b);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),mul=(A,v)=>A.map(r=>dot(r,v)),energy=(M,v)=>dot(v,mul(M,v));
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function wall(n=1){const nodes=[];for(let j=0;j<=n;j++)for(let i=0;i<=n;i++)nodes.push({id:'W'+i+':'+j,fixed:[j===0,j===0],force:[0,0],supportSource:src,loadSource:src});return {model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,originM:[1,2,3],axis:'+Y',lengthM:2,heightM:3,subdivisionsU:n,subdivisionsV:n,EPa:E,nu:.2,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes},mass:{densityKgPerM3:rho,source:src}};}
function frame(n=1,axis=[1,0,0],branch=null){const nodes=[],members=[];for(let i=0;i<=n;i++){nodes.push({id:'N'+i,position:axis.map(x=>x*L*i/n),restraints:Array.from({length:6},(_,d)=>i===0||(branch!==null&&!branch.includes(d)))});if(i)members.push({id:'B'+i,from:'N'+(i-1),to:'N'+i,materialId:'M',sectionId:'S',localY:[0,1,0]});}return {id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G,density:rho,source:src}],sections:[{id:'S',A,Iy,Iz,J,source:src}],loadCases:[{id:'L',source:src,nodalLoads:[]}]};}
test('CST wall: exact triangle coefficient, physical mass and centroid rotation',()=>{for(const n of [1,3,6]){const a=assembleWallMembraneInertia(wall(n)),m=rho*2*3*.1;near(a.physicalMassKg,m);const v=a.nodes.flatMap(p=>[-(p.xy[1]-1.5),p.xy[0]-1]);near(energy(a.M,v),m*(2**2+3**2)/12);if(n===1){near(a.M[0][0],m/6);near(a.M[0][2],m/24);near(a.M[0][6],m/12);}console.log('wall mass',n,a.physicalMassKg,a.massChecks);}});
test('frame: closed form local coefficients and arbitrary orientation rigid motion energy',()=>{const a=assembleFrameInertia(frame(1,[1/3,2/3,2/3])),m=rho*A*L,b=a.members[0].localMass,ip=rho*(Iy+Iz)*L;near(a.physicalMassKg,m);near(b[0][6],m/6);near(b[3][9],ip/6);near(b[1][1],156*m/420);near(b[2][4],-22*L*m/420);near(b[5][11],-3*L**2*m/420);const axis=[1/3,2/3,2/3],omega=[.3,-.2,.4],v=a.model.nodes.flatMap(p=>[...cross(omega,p.position),...omega]),expected=m*dot(cross(omega,axis),cross(omega,axis))*L**2/3+ip*dot(omega,axis)**2;near(energy(a.M,v),expected);console.log('frame rigid energy',energy(a.M,v),expected,a.massChecks);});
// Independent inverse iteration on the existing stiffness solve; test only, not a production eigen solver.
function fundamental(a){const M=a.free.map(i=>a.free.map(j=>a.M[i][j]));let v=a.free.map((_,i)=>1+Math.sin(i+1));for(let k=0;k<150;k++){v=a.solve(mul(M,v));const norm=Math.sqrt(energy(M,v));v=v.map(x=>x/norm);}const K=a.free.map(i=>a.free.map(j=>a.K[i][j])),lambda=energy(K,v)/energy(M,v),kv=mul(K,v),mv=mul(M,v);assert.ok(Math.hypot(...kv.map((x,i)=>x-lambda*mv[i]))/(Math.hypot(...kv)+lambda*Math.hypot(...mv))<1e-7);return Math.sqrt(lambda)/(2*Math.PI);}
test('axial, torsional and both bending cantilever fundamental frequencies converge to continuum',()=>{for(const [name,branch,exact] of [['axial',[0],Math.sqrt(E/rho)/(4*L)],['torsion',[3],Math.sqrt(G*J/(rho*(Iy+Iz)))/(4*L)],['bending-y',[1,5],1.875104068711961**2*Math.sqrt(E*Iz/(rho*A))/(2*Math.PI*L**2)],['bending-z',[2,4],1.875104068711961**2*Math.sqrt(E*Iy/(rho*A))/(2*Math.PI*L**2)]]){let prev=Infinity;for(const n of [1,2,4,8]){const a=assembleFrameInertia(frame(n,[1,0,0],branch)),f=fundamental(a),err=Math.abs(f/exact-1);assert.ok(err<prev);prev=err;console.log('frequency',name,n,f,exact,err);}assert.ok(prev<.01);}});
test('missing/zero density or source, nonzero load and prescribed displacement reject',()=>{for(const change of [p=>delete p.mass.densityKgPerM3,p=>p.mass.densityKgPerM3=0,p=>p.mass.source='',p=>p.model.nodes[0].force=[1,0]]){const p=wall();change(p);assert.throws(()=>assembleWallMembraneInertia(p));}for(const change of [p=>delete p.materials[0].density,p=>p.materials[0].density=0,p=>p.materials[0].source='',p=>p.nodes[0].prescribed=[.01,0,0,0,0,0],p=>p.loadCases[0].nodalLoads=[{nodeId:'N1',forces:[1,0,0],moments:[0,0,0]}],p=>p.loadCases[0].gravity={source:src,acceleration:[0,0,-9.81]}]){const p=frame();change(p);assert.throws(()=>assembleFrameInertia(p));}});

test('one physical object cannot own the same mass segment twice, including reversed and aliased endpoints', () => {
  const model = frame();
  const original = model.members[0];
  original.objectId = 'column-1';
  model.members.push({...original, id: 'duplicate'});
  const duplicate = model.members[1];
  const check = () => assert.throws(() => assembleFrameInertia(model), /Duplicate mass segment.*column-1.*B1.*duplicate/);
  check();
  [duplicate.from, duplicate.to] = [duplicate.to, duplicate.from];
  check();
  model.nodes.push({...model.nodes[0], id: 'base-alias'});
  duplicate.to = 'base-alias';
  model.sections.push({...model.sections[0], id: 'other-section', A: 2*A});
  duplicate.sectionId = 'other-section';
  check();
});

test('adjacent analysis segments of the same object and coincident independent objects retain each member mass', () => {
  const subdivided = frame(3);
  for (const member of subdivided.members) member.objectId = 'column-1';
  near(assembleFrameInertia(subdivided).physicalMassKg, rho*A*L);
  for (const [first, second] of [['column-1', 'column-2'], ['column-1', null], [null, null]]) {
    const model = frame();
    model.members[0].objectId = first;
    const one = assembleFrameInertia(model);
    model.members.push({...model.members[0], id: 'B2', objectId: second});
    const two = assembleFrameInertia(model);
    near(two.physicalMassKg, 2*one.physicalMassKg);
    one.M.forEach((row, i) => row.forEach((value, j) => near(two.M[i][j], 2*value)));
    assert.match(two.massOwnershipBasis, /without objectId are counted individually/);
  }
});

test('frame inertia inherits the support and reduced static stiffness requirements', () => {
  const model = frame();
  model.nodes[0].restraints.fill(false);
  assert.throws(() => assembleFrameInertia(model), /restraints/);
  model.nodes[0].restraints = [true, true, true, false, false, false];
  assert.throws(() => assembleFrameInertia(model), /stiffness/);
  model.nodes.forEach(node => node.restraints.fill(true));
  const fixed = assembleFrameInertia(model);
  assert.equal(fixed.free.length, 0);
  near(fixed.physicalMassKg, rho*A*L);
});
