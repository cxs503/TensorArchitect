/** Undeformed component inertia in SI, compatible with existing static DOF ordering. */
import {assembleRectangularWallMembrane} from './rectangular-wall-membrane.js';
import {assembleFrame3DSystem} from '../structural-frame3d.js';
import {checkJSON,plain,finite,text} from '../production-data.js';
const zeros=n=>Array.from({length:n},()=>new Float64Array(n));
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const energy=(M,v)=>dot(v,M.map(r=>dot(r,v)));
const symmetry=M=>Math.max(...M.map((r,i)=>Math.max(...r.map((x,j)=>Math.abs(x-M[j][i])))))/Math.max(Number.MIN_VALUE,...M.map(r=>Math.max(...r.map(Math.abs))));
const verify=(M,mass,translations)=>{
 const partition=Math.max(...translations.map(v=>Math.abs(energy(M,v)/mass-1))),sym=symmetry(M);
 if(!Number.isFinite(mass)||mass<=0||!Number.isFinite(partition)||partition>1e-10||!Number.isFinite(sym)||sym>1e-12)fail('Component mass partition or symmetry failed');
 return {partitionRelativeError:partition,symmetryRelativeError:sym};
};
export function assembleWallMembraneInertia(input){
 checkJSON(input);const p=plain(input,['model','mass'],'wall inertia'),m=plain(p.mass,['densityKgPerM3','source'],'wall mass');
 const density=finite(m.densityKgPerM3,'wall density',1e-9,1e6),source=text(m.source,'mass source',4000),a=assembleRectangularWallMembrane(p.model);
 if(a.F.some(x=>x!==0))fail('Unloaded wall required; prestress not supported');
 const M=zeros(a.nd);let mass=0;
 for(const e of a.elements){const me=density*e.volumeM3;mass+=me;for(let i=0;i<3;i++)for(let j=0;j<3;j++)for(let d=0;d<2;d++)M[e.dof[2*i+d]][e.dof[2*j+d]]+=me*(i===j?2:1)/12;}
 const translations=[0,1].map(d=>Array.from({length:a.nd},(_,i)=>+(i%2===d)));
 return {...a,M,physicalMassKg:mass,massSource:source,densityKgPerM3:density,massChecks:verify(M,mass,translations),inertiaBasis:'CST in-plane translations only; no out-of-plane inertia or rotations'};
}
// A source object can span several finite elements. Node aliases can also refer
// to the same position, so compare exact SI endpoints independently of direction.
function checkFrameMassOwnership(prepared) {
 const owners = new Map();
 for (const {member, a, b} of prepared) {
  if (member.objectId === null) continue;
  const endpoints = [a.position.join(','), b.position.join(',')].sort();
  const key = JSON.stringify([member.objectId, ...endpoints]);
  if (owners.has(key)) {
   fail(`Duplicate mass segment for objectId ${member.objectId} in members ${owners.get(key)} and ${member.id}`);
  }
  owners.set(key, member.id);
 }
}
/** Requires a supported, unloaded frame with stable static stiffness on its free DOFs. */
export function assembleFrameInertia(input){
 checkJSON(input);const a=assembleFrame3DSystem(input),M=zeros(a.ndof),members=[];let mass=0;
 if(a.prescribed.some(x=>x!==0)||a.model.combinations.length||a.model.loadCases.length!==1||a.model.loadCases.some(c=>c.gravity||c.nodalLoads.some(l=>[...l.forces,...l.moments].some(x=>x!==0))||c.memberLoads.some(l=>[...l.forcePerLength,l.torsionPerLength].some(x=>x!==0))))fail('Unloaded frame with zero prescribed displacements required; prestress not supported');
 checkFrameMassOwnership(a.prepared);
 for(const e of a.prepared){
  const {L,section:s,material:m,T,dofs}=e,rho=finite(m.density,'frame density',1e-9,1e6),me=rho*s.A*L,ip=rho*(s.Iy+s.Iz)*L,B=zeros(12);mass+=me;
  for(const [i,j,v] of [[0,6,me],[3,9,ip]]){B[i][i]=B[j][j]=v/3;B[i][j]=B[j][i]=v/6;}
  const H=[[156,22*L,54,-13*L],[22*L,4*L*L,13*L,-3*L*L],[54,13*L,156,-22*L],[-13*L,-3*L*L,-22*L,4*L*L]];
  for(const [idx,sgn] of [[[1,5,7,11],[1,1,1,1]],[[2,4,8,10],[1,-1,1,-1]]])for(let i=0;i<4;i++)for(let j=0;j<4;j++)B[idx[i]][idx[j]]=me*H[i][j]*sgn[i]*sgn[j]/420;
  const BT=B.map(r=>T.map((_,j)=>dot(r,T.map(t=>t[j]))));
  for(let i=0;i<12;i++)for(let j=0;j<12;j++)M[dofs[i]][dofs[j]]+=dot(T.map(t=>t[i]),BT.map(r=>r[j]));
  members.push({id:e.member.id,objectId:e.member.objectId,massKg:me,polarMassMomentKgM2:ip,densityKgPerM3:rho,materialSource:m.source,sectionSource:s.source,localMass:B});
 }
 const translations=[0,1,2].map(d=>Array.from({length:a.ndof},(_,i)=>+(i%6===d)));
 return {...a,M,physicalMassKg:mass,members,massChecks:verify(M,mass,translations),inertiaBasis:'Euler-Bernoulli consistent centerline translation, linear torsion with polar area moment Iy+Iz; no bending rotary inertia, eccentricity, added or nonstructural mass',
  massOwnershipBasis:'Exact endpoint pairs may occur once per declared objectId. Members without objectId are counted individually. Partial overlaps and near-coincident endpoints require source review.',
  supportBasis:'Requires at least one support restraint and positive definite static stiffness on any free DOFs.'};
}
