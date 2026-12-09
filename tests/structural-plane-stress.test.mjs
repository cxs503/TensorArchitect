import test from 'node:test';
import assert from 'node:assert/strict';
import {solvePlaneStressCST} from '../dist/core/structural-plane-stress.js';
function patch(n,reverse=false,stress=[1e6,0]){
 const E=200e9,nu=.25,t=.1,L=2,H=1;
 const nodes=[],elements=[];
 for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
  let x=L*i/n,y=H*j/n;
  const wx=(j===0||j===n?.5:1)*H/n;
  const wy=(i===0||i===n?.5:1)*L/n;
  nodes.push({id:`${i}:${j}`,xy:[x,y],fixed:[i===0,i===0&&j===0],force:[(i===n?stress[0]*t*wx:0),(j===n?stress[1]*t*wy:j===0?-stress[1]*t*wy:0)],loadSource:'Exact uniform edge traction, integrated linear shape functions',supportSource:'Analytical patch symmetry restraints'});
 }
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
 const a=`${i}:${j}`,b=`${i+1}:${j}`,c=`${i+1}:${j+1}`,d=`${i}:${j+1}`;
 for(let tri of [[a,b,c],[a,c,d]])elements.push({id:'T'+elements.length,nodes:reverse?tri.reverse():tri,E,nu,thickness:t,source:'Synthetic homogeneous isotropic continuum'});
 }
 return {format:'tensorarchitect-plane-stress-cst',schemaVersion:1,units:{length:'m',force:'N',stress:'Pa'},source:'Analytical uniform plane-stress patch',nodes,elements};
}
function runChecks(){
 let records=[];
 for(const [n,reverse,stress] of [[1,false,[1e6,0]],[2,true,[1e6,0]],[4,false,[1e6,0]],[8,true,[1e6,0]],[4,true,[1e6,2e6]]]){
  const input=patch(n,reverse,stress),result=solvePlaneStressCST(input);
  const ex=(stress[0]-.25*stress[1])/200e9,ey=(stress[1]-.25*stress[0])/200e9;
  const uError=Math.max(...result.nodes.flatMap((v,i)=>v.displacement.map((u,j)=>Math.abs(u-input.nodes[i].xy[j]*(j?ey:ex)))))/Math.max(Math.abs(2*ex),Math.abs(ey));
  const sError=Math.max(...result.elements.flatMap(e=>e.stress.map((v,i)=>Math.abs(v-(stress[i]??0)))))/Math.max(...stress);
  const exactEnergy=.5*(stress[0]*ex+stress[1]*ey)*.2;
  const energyError=Math.abs(result.checks.strainEnergy/exactEnergy-1);
  if(!result.checks.passed||Math.max(uError,sError,energyError)>1e-9)throw Error('Analytical patch failure');
  records.push({n,reverse,stress,uError,sError,energyError,residual:result.checks.relativeFreeResidual});
 }
 for(const [name,mutate] of [['rigid body',i=>i.nodes.forEach(n=>n.fixed=[false,false])],['degenerate',i=>i.nodes[3].xy=[0,0]],['orphan',i=>i.nodes.push({id:'orphan',xy:[3,3],fixed:[true,true],force:[0,0],supportSource:'Synthetic orphan restraint'})],['missing source',i=>delete i.elements[0].source],['units',i=>i.units.length='mm']]){
  const i=patch(1);mutate(i);let rejected=false;try{solvePlaneStressCST(i)}catch(e){rejected=true}if(!rejected)throw Error('Failed negative test '+name);records.push({negative:name,rejected})
 }
 return records;
}
test('CST analytical uniaxial/biaxial traction patch and negative checks',()=>assert.equal(runChecks().length,10));
