/** Deterministic independent-audit inputs; no external engine results are fitted into these models. */
import {solveLinearFrame2D} from '../dist/core/bim-structural.js';
import {solveMepNetwork} from '../dist/core/bim-mep.js';
import {exportInformationIDS} from '../dist/core/bim-rules.js';
let state=147021;const random=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296),range=(a,b)=>a+(b-a)*random();
const beam=(L,E,A,I)=>({plane:'XZ',nodes:[{id:'N0',x:0,y:0,restraints:[true,true,true]},{id:'N1',x:L,y:0}],materials:[{id:'M',E}],sections:[{id:'S',A,I,depth:.4}],members:[{id:'E',from:'N0',to:'N1',materialId:'M',sectionId:'S'}],loads:[]});
const analytical=[];
for(let i=0;i<36;i++){
  const L=range(1,12),E=range(20e9,210e9),A=range(.005,.08),I=range(1e-6,3e-4),model=beam(L,E,A,I),kind=i%3;
  let expected;
  if(kind===0){const P=-E*I/L**2*range(.0002,.001),angle=range(-1.2,1.2),c=Math.cos(angle),s=Math.sin(angle);model.nodes[1].x=L*c;model.nodes[1].y=L*s;model.loads=[{id:'F',nodeId:'N1',fx:-s*P,fy:c*P}];const deflection=P*L**3/(3*E*I);expected={kind:'inclined-cantilever-tip',ux:-s*deflection,uy:c*deflection,rotation:P*L**2/(2*E*I)};
  }else if(kind===1){model.nodes[0].restraints=[true,true,false];model.nodes[1].restraints=[false,true,false];const q=-E*I/L**3*range(.001,.005);model.members[0].uniformLoad=[0,q];expected={kind:'simply-supported-udl',midspan:5*q*L**4/(384*E*I),reaction:-q*L/2};
  }else {model.nodes[1].restraints=[true,true,true];const q=-E*I/L**3*range(.001,.005);model.members[0].uniformLoad=[0,q];expected={kind:'fixed-fixed-udl',midspan:q*L**4/(384*E*I),reaction:-q*L/2};}
  analytical.push({id:'analytic-'+i,model,expected,actual:solveLinearFrame2D(model,{samplesPerMember:32})});
}
const frames=[];
for(let k=0;k<20;k++){
  const bays=1+k%3,storeys=1+k%2,width=range(3,6),height=range(2.8,4.5),skew=range(-.5,.5),E=range(25e9,210e9),A=range(.01,.08),I=range(2e-5,5e-4),nodes=[],members=[],loads=[];
  for(let j=0;j<=storeys;j++)for(let i=0;i<=bays;i++){const id='N'+j+'-'+i;nodes.push({id,x:i*width+j*skew,y:j*height,restraints:j===0?[true,true,true]:[false,false,false]});if(j>0)loads.push({id:'F'+j+'-'+i,nodeId:id,fx:range(-1500,1500),fy:range(-8000,-2000)});}
  for(let j=0;j<storeys;j++)for(let i=0;i<=bays;i++)members.push({id:'C'+j+'-'+i,from:'N'+j+'-'+i,to:'N'+(j+1)+'-'+i,materialId:'M',sectionId:'S'});
  for(let j=1;j<=storeys;j++)for(let i=0;i<bays;i++)members.push({id:'B'+j+'-'+i,from:'N'+j+'-'+i,to:'N'+j+'-'+(i+1),materialId:'M',sectionId:'S'});
  const model={plane:'XZ',nodes,members,loads,materials:[{id:'M',E}],sections:[{id:'S',A,I}]};frames.push({id:'frame-'+k,model,actual:solveLinearFrame2D(model)});
}
const networks=[];
for(let k=0;k<16;k++){
  const laminar=k<4,fluid={name:'Reference fluid',density:1000,dynamicViscosity:1000*1.1e-5*.3048**2,gravity:9.80665},demand=laminar?range(1e-7,5e-7):range(.003,.008),nodes=[{id:'R',position:[0,0,0],pressure:fluid.density*fluid.gravity*(laminar?1:100)},{id:'A',position:[10,0,0],demand:demand},{id:'B',position:[0,10,0],demand:demand*range(.7,1.2)},{id:'C',position:[10,10,0],demand:demand*range(.8,1.3)}];
  const edges=[['RA','R','A'],['RB','R','B'],['AC','A','C'],['BC','B','C'],['AB','A','B']].map(([id,from,to])=>({id,from,to,length:range(10,90),shape:'circle',diameter:laminar?.01:range(.06,.12),roughness:laminar?1e-9:range(.00001,.00009),minorLoss:0,model:'darcy-weisbach'}));
  const model={nodes,edges,fluid};networks.push({id:'network-'+k,regime:laminar?'laminar':'turbulent',model,actual:solveMepNetwork(model,{flowTolerance:1e-12,pressureTolerance:1e-6,maxIterations:200})});
}
const idsRules=[{id:'INFO-AUDIT',name:'所有已支持 IDS 信息类型',description:'验证交换语法和类型；不作专业合格声明。',applicability:{ifcClasses:['IFCWALL','IFCBEAM']},minOccurs:1,requirements:[{facet:'property',propertySet:'Pset_Test',name:'Real',operator:'range',value:[1,4],dataType:'IFCREAL'},{facet:'property',propertySet:'Pset_Test',name:'Flag',operator:'equals',value:true,dataType:'IFCBOOLEAN'},{facet:'property',propertySet:'Pset_Test',name:'Enum',operator:'oneOf',value:[1,2],dataType:'IFCINTEGER'},{facet:'attribute',name:'Name',operator:'exists'},{facet:'classification',name:'Test',operator:'equals',value:'C1'},{facet:'material',operator:'oneOf',value:['Concrete','Steel']}]}];
process.stdout.write(JSON.stringify({seed:147021,nodeVersion:process.version,analytical,frames,networks,ids:exportInformationIDS(idsRules)}));
