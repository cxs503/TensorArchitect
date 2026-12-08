/** Black-box fixtures for independent continuum/integral/SciPy validation. */
import {createStructuralAdvancedExample,listStructuralAdvancedTools} from '../dist/core/structural-advanced-tools.js';
import {solveFrame3DModal,solveFrame3DResponseSpectrum,solveFrame3DLinearBuckling,equalDampingCQCCorrelation} from '../dist/core/structural-advanced.js';

const cases=[];
function add(name,p,{spectrum=false,buckling=true}={}){
  const modal=solveFrame3DModal(p),b={model:p.model,reference:{kind:'load-case',id:'P',source:'Independent verification fixture'},options:{...p.options,modeCount:Math.min(8,p.options.modeCount)}};
  const row={name,input:p,modal,buckling:buckling?{input:b,result:solveFrame3DLinearBuckling(b)}:null};
  if(spectrum){const input={...p,...Object.fromEntries(Object.entries(listStructuralAdvancedTools().find(t=>t.id.endsWith('response-spectrum')).inputExample).filter(([k])=>!['model','mass','options'].includes(k)))};row.spectrum={input,result:solveFrame3DResponseSpectrum(input)};}
  cases.push(row);
}
for(const n of [1,2,4,8,16]){const p=createStructuralAdvancedExample(n);p.options.modeCount=n*6;add('cantilever-'+n,p,{spectrum:n===4});}
const spatial=createStructuralAdvancedExample(4);
spatial.model.nodes.forEach((n,i)=>{n.position=[[0,0,0],[1.1,.4,1.2],[2.8,1.3,1.8],[4.1,.8,2.6],[4.7,2.1,4]][i];});
spatial.model.members.forEach((m,i)=>{m.localY=[1,-1,.3];});
spatial.model.materials.push({id:'MAT2',E:135e9,G:51e9,density:6900,source:'Independent mixed material test'});
spatial.model.sections.push({id:'SEC2',A:.015,Iy:6e-5,Iz:1.9e-5,J:2e-5,source:'Independent unsymmetric inertia ordering'});
spatial.model.members[1].materialId='MAT2';spatial.model.members[2].sectionId='SEC2';
spatial.mass.nodalMasses=[{nodeId:'N2',translation:[130,170,210],rotation:[4,9,7],source:'Explicit anisotropic attached masses / global diagonal inertias'}];
spatial.model.loadCases[0].nodalLoads[0].forces=[-1000,-300,-700];
spatial.options.modeCount=24;add('spatial-mixed-material-and-added-mass',spatial,{spectrum:true});
const variable=createStructuralAdvancedExample(4);variable.options.modeCount=24;variable.model.loadCases[0].nodalLoads=[];
variable.model.loadCases[0].memberLoads=variable.model.members.map(m=>({memberId:m.id,forcePerLength:[-1000,0,0],torsionPerLength:0}));
add('linearly-varying-reference-axial-force',variable);
for(const n of [1,2,4,8]){const p=createStructuralAdvancedExample(n);p.model.nodes[0].restraints=[true,true,true,true,false,false];p.model.nodes.at(-1).restraints=[false,true,true,false,false,false];p.options.modeCount=Math.min(120,p.model.nodes.reduce((s,n)=>s+n.restraints.filter(x=>!x).length,0));add('pin-ended-'+n,p);}
const correlations=[.01,.1,.5,.9,.99,1,1.01,2,10,100].map(r=>({omegaI:10,omegaJ:10*r,dampingRatio:.05,value:equalDampingCQCCorrelation(10,10*r,.05)}));
console.log(JSON.stringify({format:'tensorarchitect-structural-advanced-independent-fixtures',cases,correlations}));
