import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createDesignProduction,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {inspectFrameWorkflowCapacity} from '../../dist/core/structural/frame-capacity-receipt.js';
import {runFrame3DLoadCombinations} from '../../dist/core/structural-frame3d.js';
import {checkJSON} from '../../dist/core/production-data.js';
const out=process.argv[2]??'/tmp/frame-capacity-output';fs.mkdirSync(out,{recursive:true});
const sha=x=>createHash('sha256').update(x).digest('hex'),write=(name,v)=>fs.writeFileSync(path.join(out,name),typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');
const date={createdAt:'2026-12-13T13:57:00.000Z'},E=30e9,A=.16,P=10000,H=3.6;
const id=(z,x,y)=>`N-${z}-${x}-${y}`;
function fixture(stories){
 const p=createBimProject({id:'PUBLIC-FRAME-CAPACITY-'+stories,name:'Synthetic frame capacity '+stories,floorCount:stories+1,width:24,depth:20});
 const b=p.buildings[0],nodes=[],memberAssignments=[];
 for(let z=0;z<=stories;z++)for(let x=0;x<4;x++)for(let y=0;y<4;y++)nodes.push({id:id(z,x,y),position:[b.x+2+4*x,b.y+2+4*y,p.levels[z].elevation],restraints:Array(6).fill(z===0)});
 const by=new Map(nodes.map(n=>[n.id,n]));
 function member(z,from,to,category){const objectId='BIM-'+from+'-'+to,level=p.levels[z],local=n=>[n.position[0]-b.x,n.position[1]-b.y,n.position[2]-level.elevation];const a=by.get(from),c=by.get(to),localY=category==='column'?[1,0,0]:from.split('-')[2]!==to.split('-')[2]?[0,1,0]:[-1,0,0];
 p.bim.elements.push({id:objectId,name:'Synthetic '+objectId,category,levelId:level.id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'Public synthetic fixture; no project approval',classification:null,properties:[],geometry:{kind:'segment',start:local(a),end:local(c),section:'rectangle',width:.4,height:.4,wallThickness:0}});
 memberAssignments.push({id:'M-'+from+'-'+to,objectId,from,to,materialId:'MAT',sectionId:'SEC',localY});}
 for(let z=1;z<=stories;z++)for(let x=0;x<4;x++)for(let y=0;y<4;y++){member(z-1,id(z-1,x,y),id(z,x,y),'column');if(x<3)member(z,id(z,x,y),id(z,x+1,y),'beam');if(y<3)member(z,id(z,x,y),id(z,x,y+1),'beam');}
 const loadCases=[{id:'G',name:'Uniform floor nodal loads',source:'Synthetic explicitly specified nodal load',nodalLoads:nodes.filter(n=>!n.restraints[0]).map(n=>({nodeId:n.id,forces:[0,0,-P],moments:[0,0,0]})),memberLoads:[]},{id:'X',source:'Synthetic horizontal load, independent global equilibrium reference',nodalLoads:nodes.filter(n=>n.id.startsWith('N-'+stories+'-')).map(n=>({nodeId:n.id,forces:[1000,0,0],moments:[0,0,0]})),memberLoads:[]}];
 const values={nodes,memberAssignments,materials:[{id:'MAT',E,G:12e9,density:2500,source:'Synthetic explicit material'}],sections:[{id:'SEC',A,Iy:.4**4/12,Iz:.4**4/12,J:.0036,source:'Synthetic explicit section; not design'}],loadCases,combinations:[{id:'GX',limitState:'other',source:'Synthetic arithmetic combination',factors:[{caseId:'G',factor:1},{caseId:'X',factor:1}]}],toleranceM:1e-8};
 return {workspace:createDesignProduction({project:normalizeBuildingProject(p)}),conditions:Object.fromEntries(Object.entries(values).map(([k,value])=>[k,{value,status:'provisional',source:'Synthetic explicit '+k}])),values};
}
function oracle(stories,r){const g=r.loadCases.find(x=>x.selection.id==='G'),x=r.loadCases.find(x=>x.selection.id==='X'),combo=r.combinations[0];let maxDz=0,maxRoot=0,maxSuper=0;for(const n of g.nodes){let z=Number(n.id.split('-')[1]);const expected=-P*H/(E*A)*(z*(stories+1)-z*(z+1)/2);maxDz=Math.max(maxDz,Math.abs(n.displacement[2]-expected));if(!z)maxRoot=Math.max(maxRoot,Math.abs(n.reactionForces[2]-stories*P));}
 for(let i=0;i<g.nodes.length;i++)for(let j=0;j<3;j++)maxSuper=Math.max(maxSuper,Math.abs(combo.nodes[i].displacement[j]-g.nodes[i].displacement[j]-x.nodes[i].displacement[j]));
 const horizontal=x.nodes.reduce((s,n)=>s+n.reactionForces[0],0),vertical=g.nodes.reduce((s,n)=>s+n.reactionForces[2],0);
 assert.ok(maxDz<1e-10&&maxRoot<1e-5&&maxSuper<1e-10);assert.ok(Math.abs(horizontal+16000)<1e-5&&Math.abs(vertical-16*stories*P)<1e-5);
 return {maxDzErrorM:maxDz,maxBaseReactionErrorN:maxRoot,maxSuperpositionErrorM:maxSuper,horizontalReactionN:horizontal,verticalReactionN:vertical,topDzM:g.nodes.find(n=>n.id===id(stories,0,0)).displacement[2],topUxM:x.nodes.find(n=>n.id===id(stories,0,0)).displacement[0],maxResidual:Math.max(...[g,x,combo].flatMap(r=>[r.residuals.relativeForce,r.residuals.relativeMoment,r.residuals.relativeGlobalForce,r.residuals.relativeGlobalMoment]))};}
const summary={base:'76b79db7b5bbb98ff2a071dd832228d03c2ebc6a',node:process.version,synthetic:true,records:[],negatives:[]};
for(const stories of [4,5]){const f=fixture(stories),before=JSON.stringify(f.workspace),t=performance.now(),c=await inspectFrameWorkflowCapacity(f.workspace,f.conditions);assert.equal(JSON.stringify(f.workspace),before);const {workspace,...receipt}=c;const rec={stories,...receipt,inspectMs:performance.now()-t};delete rec.model;summary.records.push(rec);write('conditions-'+stories+'.json',f.conditions);write('project-'+stories+'.json',f.workspace.project);
 if(stories===5){assert.equal(c.accepted,false);assert.equal(c.workspace,null);assert.equal(c.kernelInputRejection.path,'frame3d.nodes');continue;}
 assert.equal(c.accepted,true);const start=performance.now(),r=await runDesignProduction(workspace,date);rec.executionMs=performance.now()-start;rec.taskStatuses=r.tasks.map(t=>t.status);assert.deepEqual(rec.taskStatuses,['prepared','calculated']);const task=r.tasks[1],result=task.result.results;rec.oracle=oracle(stories,result);rec.resultSHA256=task.resultSHA256;rec.resultBytes=Buffer.byteLength(JSON.stringify(task.result));checkJSON(task.result);rec.resultWithin16MiB=true;rec.inputSHA256=task.inputSHA256;rec.samples= result.members?.length??(result.loadCases.length+result.combinations.length)*f.values.memberAssignments.length*13;
 write('model-4.json',result.input);write('calculation-4.json',result);
 let t2=performance.now();try{const d=await createProductionDelivery(workspace,date);rec.deliveryMs=performance.now()-t2;rec.deliveryFiles=d.files.length;const selected=d.files.filter(f=>f.name.endsWith('.dxf')||f.name.endsWith('.ifc')||f.name.endsWith('/calculation-book.html')||f.name.endsWith('/resolved-input.json'));rec.editableFiles=[];for(const f of selected){const name=f.name.replaceAll('/','__'),expected=d.manifest.files.find(x=>x.name===f.name);assert.equal(sha(f.content),expected.sha256);write(name,f.content);rec.editableFiles.push({name:f.name,sha256:expected.sha256,bytes:Buffer.byteLength(f.content)});}write('manifest-4.json',d.manifest);}catch(e){rec.deliveryFailure=e.message;}
 const bad=structuredClone(f.conditions);bad.memberAssignments.value.pop();const neg=await inspectFrameWorkflowCapacity(f.workspace,bad);assert.equal(neg.accepted,false);summary.negatives.push({name:'missing member',failure:neg.failure});
 const bad2=structuredClone(f.conditions);bad2.nodes.value[1].position=bad2.nodes.value[0].position;const neg2=await inspectFrameWorkflowCapacity(f.workspace,bad2);assert.equal(neg2.accepted,false);summary.negatives.push({name:'coincident/incorrect geometry',failure:neg2.failure});
 const bad3=structuredClone(f.conditions);bad3.nodes.value=null;const neg3=await inspectFrameWorkflowCapacity(f.workspace,bad3);assert.equal(neg3.accepted,false);summary.negatives.push({name:'missing explicit nodes',failure:neg3.failure});
 const large=structuredClone(result.input);large.loadCases=Array.from({length:16},(_,i)=>({...structuredClone(large.loadCases[0]),id:'LC'+i}));large.combinations=Array.from({length:24},(_,i)=>({id:'C'+i,limitState:'other',source:'synthetic budget negative',factors:[{caseId:'LC0',factor:1}]}));try{runFrame3DLoadCombinations(large,{samplesPerMember:40});assert.fail('expected budget rejection');}catch(e){assert.equal(e.code,'resource_limit');summary.negatives.push({name:'result sample budget',failure:{code:e.code,message:e.message}});}
}
summary.processPeakRSSBytes=process.resourceUsage().maxRSS*1024;write('receipt.json',summary);console.log(JSON.stringify(summary));
