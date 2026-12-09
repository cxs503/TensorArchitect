import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {solvePlaneStressCST,normalizePlaneStressCST} from '../dist/core/structural-plane-stress.js';
import {createPlaneStressExample,createWallPlaneStressModel,runPlaneStressTool,listPlaneStressTools} from '../dist/core/structural-plane-stress-tools.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery,createProductionExample} from '../dist/core/design-production.js';
import {productionInputUnit,productionOutputUnit,listProductionTools} from '../dist/core/production-tools.js';
const CST='structure.plane-stress.cst',WALL='structure.plane-stress.wall';
const near=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),a+' != '+b);
const wall=()=>structuredClone(listPlaneStressTools().find(t=>t.id===WALL).inputExample);

test('strict membrane model rejects unsupported physics, unsafe JSON and unexplained restraints',()=>{
 const missing=createPlaneStressExample();delete missing.nodes[0].supportSource;assert.throws(()=>solvePlaneStressCST(missing),/support/);
 const unknown=createPlaneStressExample();unknown.plateBending=true;assert.throws(()=>solvePlaneStressCST(unknown),/未知/);
 const getter=createPlaneStressExample();Object.defineProperty(getter,'source',{get(){throw new Error('getter executed');},enumerable:true});assert.throws(()=>solvePlaneStressCST(getter),e=>!e.message.includes('getter executed'));
 const unit=createPlaneStressExample();unit.units.stress='MPa';assert.throws(()=>solvePlaneStressCST(unit),/SI/);
 const nu=createPlaneStressExample();nu.elements[0].nu=.5;assert.throws(()=>solvePlaneStressCST(nu),/material/);
 const original=createPlaneStressExample(),before=structuredClone(original);solvePlaneStressCST(original);assert.deepEqual(original,before);
 assert.equal(normalizePlaneStressCST(original).nodes[0].supportSource,original.nodes[0].supportSource);
});

test('actual shear patch recovers engineering shear strain, principal stresses and torque balance',()=>{
 const m=createPlaneStressExample(3),L=2,H=1,t=.1,tau=2e6;
 for(const n of m.nodes){const [x,y]=n.xy;const i=Math.round(x/L*3),j=Math.round(y/H*3);n.fixed=[i===0&&j===0,j===0];n.force=[(j===3?1:j===0?-1:0)*tau*t*L/3*(i===0||i===3?.5:1),(i===3?1:i===0?-1:0)*tau*t*H/3*(j===0||j===3?.5:1)];n.supportSource='Zero bottom vertical displacement and origin horizontal anchor for exact u=gamma*y, v=0';}
 const r=solvePlaneStressCST(m),G=200e9/(2*1.25),gamma=tau/G;
 for(const n of r.nodes){near(n.displacement[0],gamma*n.xy[1],1e-12);near(n.displacement[1],0,1e-12);}
 for(const e of r.elements){near(e.strain[2],gamma,1e-12);near(e.stress[0],0,1e-6);near(e.stress[1],0,1e-6);near(e.stress[2],tau);near(e.principalStress[0],tau);near(e.principalStress[1],-tau);near(e.vonMisesStress,Math.sqrt(3)*tau);}
 assert.equal(r.checks.passed,true);assert.ok(r.checks.relativeMomentBalance<1e-12);
 assert.equal(r.execution.meshConvergenceVerified,false);assert.equal(r.readyForConstruction,false);
});

test('nonconforming overlapping and coincident mesh topology is rejected',()=>{
 const coincident=createPlaneStressExample(2);coincident.nodes[4].xy=[...coincident.nodes[0].xy];assert.throws(()=>solvePlaneStressCST(coincident),/Coincident/);
 const hanging=createPlaneStressExample(1);hanging.nodes.push({id:'H',xy:[1,0],fixed:[false,false],force:[0,0]});hanging.elements.push({...hanging.elements[0],id:'H-T',nodes:['H','N1:0','N1:1']});assert.throws(()=>solvePlaneStressCST(hanging),/Hanging|manifold/);
 const overlap=createPlaneStressExample(1);overlap.elements.push({...overlap.elements[0],id:'OVERLAP',nodes:['N0:0','N1:0','N0:1']});assert.throws(()=>solvePlaneStressCST(overlap),/Overlapping|Crossing/);
});

test('remote large coordinates never relax local overlapping-triangle rejection',()=>{
 const m={format:'tensorarchitect-plane-stress-cst',schemaVersion:1,units:{length:'m',force:'N',stress:'Pa'},source:'Independent mixed-scale overlap negative fixture',nodes:[],elements:[]};
 for(const [k,pts] of [[[0,0],[.01,0],[0,.01]],[[.002,.002],[.012,.002],[.002,.012]],[[999999,999999],[1000000,999999],[999999,1000000]]].entries()){
  const ids=[];for(const [j,xy] of pts.entries()){const id='G'+k+'N'+j;ids.push(id);m.nodes.push({id,xy,fixed:j===0?[true,true]:j===1?[false,true]:[false,false],force:j===2?[1,0]:[0,0],supportSource:'Synthetic independent supports',loadSource:'Synthetic nodal load'});}
  m.elements.push({id:'E'+k,nodes:ids,E:1e9,nu:.2,thickness:.1,source:'Synthetic linear material'});
 }
 assert.throws(()=>solvePlaneStressCST(m),/Overlapping|Crossing/);
});

test('legal colon-containing node IDs never collide in mesh drawing edge keys',async()=>{
 const model=createPlaneStressExample(1),names=['A','B:C','C','A:B'],mapping=new Map(model.nodes.map((n,i)=>[n.id,names[i]]));
 model.nodes.forEach(n=>n.id=mapping.get(n.id));model.elements.forEach(e=>e.nodes=e.nodes.map(n=>mapping.get(n)));
 const r=await runPlaneStressTool(CST,{model});assert.equal(r.status,'calculated');assert.equal(r.diagrams[0].lines.length,5);
});

test('wall analysis integrates edge tractions and maps actual thickness and world mid-surface',async()=>{
 const input=wall(),before=structuredClone(input),r=await runPlaneStressTool(WALL,input),a=r.results.association,model=r.results.model,original=input.project.walls.find(w=>w.id===input.wallId);
 assert.deepEqual(input,before);assert.equal(r.status,'calculated');assert.equal(a.wallId,input.wallId);assert.match(a.projectSHA256,/^[a-f0-9]{64}$/);
 near(model.elements.reduce((s,e)=>s+r.results.analysis.elements.find(v=>v.id===e.id).volume,0),a.volumeM3);
 for(let k=0;k<2;k++)near(model.nodes.reduce((s,n)=>s+n.force[k],0),input.tractions[0].tractionPa[k]*original.thickness*a.lengthM);
 for(const node of a.nodes){const xy=model.nodes.find(n=>n.id===node.id).xy;for(let k=0;k<3;k++)near(node.position[k],a.worldFrame.origin[k]+a.worldFrame.u[k]*xy[0]+a.worldFrame.v[k]*xy[1]);}
 assert.equal(a.verification.materialAssignmentVerified,false);assert.equal(a.verification.completeWallDesign,false);
 assert.ok(r.tables.some(t=>t.id==='cst-bim-world-nodes'));assert.ok(r.diagrams[0].lines.length>0);
});

test('wall axis reversals and changed model locations recompute association and source identity',async()=>{
 const base=wall(),initial=await createWallPlaneStressModel(base);
 for(const direction of ['x','-x','y','-y']){
  const input=wall(),w=input.project.walls.find(w=>w.id===input.wallId);Object.assign(w,{x1:2,y1:3,x2:direction.includes('x')?8:2,y2:direction.includes('y')?9:3});
  if(direction.startsWith('-')){[w.x1,w.x2]=[w.x2,w.x1];[w.y1,w.y2]=[w.y2,w.y1];}
  input.project.buildings[0].x+=2;input.project.buildings[0].y+=3;
  const r=await runPlaneStressTool(WALL,input);assert.equal(r.status,'calculated');near(r.results.association.lengthM,6);
  const expected=direction.includes('x')?[direction.startsWith('-')?-1:1,0,0]:[0,direction.startsWith('-')?-1:1,0];
  assert.deepEqual(r.results.association.worldFrame.u,expected);assert.notEqual(r.results.association.projectSHA256,initial.association.projectSHA256);
 }
});

test('wall openings, deleted objects, guessed unknown material and mesh overflow are rejected',async()=>{
 const hole=wall();hole.project.openings.push({id:'CST-OPENING',wallId:hole.wallId,name:'actual opening',kind:'window',offset:.5,width:1,height:1,sill:1,locked:false});await assert.rejects(()=>runPlaneStressTool(WALL,hole),/洞口/);
 const missing=wall();missing.wallId='MISSING';await assert.rejects(()=>runPlaneStressTool(WALL,missing),/原生直墙/);
 const dead=wall();dead.project.bim.assignments.find(a=>a.objectId===dead.wallId).phase='demolished';await assert.rejects(()=>runPlaneStressTool(WALL,dead),/拆除/);
 const mat=wall();delete mat.material.source;await assert.rejects(()=>runPlaneStressTool(WALL,mat),/来源|依据|文本/);
 const large=wall();large.mesh={along:30,height:30};await assert.rejects(()=>runPlaneStressTool(WALL,large),/120节点/);
 const unconstrained=wall();unconstrained.supports=[{edge:'bottom',fixed:[true,false],source:'Incomplete constraint for negative fixture'}];await assert.rejects(()=>runPlaneStressTool(WALL,unconstrained),/Mechanism/);
});

test('catalogue units and all-tool synthetic workflow contain executable membrane tasks',async()=>{
 assert.ok(listProductionTools().some(t=>t.id===CST));assert.ok(listProductionTools().some(t=>t.id===WALL));
 assert.equal(productionInputUnit(CST,['model','elements','0','E']),'Pa');
 assert.equal(productionOutputUnit(CST,['results','analysis','nodes','0','displacement','0']),'m');
 assert.equal(productionOutputUnit(WALL,['results','model']),'plane-stress-cst-model');
 const w=createProductionExample(),selected=w.tasks.filter(t=>[CST,WALL].includes(t.toolId));w.tasks=selected;
 assert.equal(selected.length,2);const r=await runDesignProduction(w);assert.equal(r.summary.calculatedCount,2,JSON.stringify(r.issues));
 assert.equal(r.summary.professionalSignoff,false);
});

test('production binds wall mesh to solver by typed model output, blocks stale source and failed upstream',async()=>{
 const input=wall(),w=createDesignProduction({project:input.project}),a=createProductionTask(WALL,{taskId:'wall',project:w.project,example:true}),b=createProductionTask(CST,{taskId:'mesh',example:true});
 b.bindings=[{targetPath:['model'],source:{kind:'task',id:'wall',path:['results','model'],unit:'plane-stress-cst-model'},targetUnit:'plane-stress-cst-model'}];w.tasks=[b,a];
 const first=await runDesignProduction(w);assert.equal(first.summary.calculatedCount,2);assert.equal(first.tasks[0].upstream[0].taskId,'wall');
 a.input.material.E*=2;const changed=await runDesignProduction(w);assert.notEqual(changed.tasks[0].resultSHA256,first.tasks[0].resultSHA256);
 w.project.name+=' edited';const stale=await runDesignProduction(w);assert.equal(stale.tasks[1].status,'stale');assert.equal(stale.tasks[0].status,'blocked');
 const invalid=createDesignProduction(),bad=createProductionTask(CST,{taskId:'invalid',example:true}),down=createProductionTask(CST,{taskId:'down',example:true});bad.input.model.nodes.forEach(n=>n.fixed=[false,false]);down.dependsOn=['invalid'];invalid.tasks=[bad,down];
 const rr=await runDesignProduction(invalid);assert.equal(rr.tasks[0].status,'blocked');assert.equal(rr.tasks[1].status,'blocked');assert.equal(rr.tasks[1].result,null);
});

test('actual membrane CAD/report/IFC package includes full tables and hash-bound current execution',async()=>{
 const input=wall(),w=createDesignProduction({project:input.project,name:'CST current-source delivery test'});
 w.tasks=[createProductionTask(CST,{taskId:'membrane',example:true}),createProductionTask(WALL,{taskId:'wall',project:w.project,example:true})];
 const d=await createProductionDelivery(w,{createdAt:'2026-12-09T00:00:00Z'}),files=new Map(d.files.map(f=>[f.name,f]));
 const manifest=JSON.parse(files.get('manifest.json').content),report=JSON.parse(files.get('production-report.json').content);
 assert.equal(report.summary.calculatedCount,2);assert.equal(manifest.readyForConstruction,false);
 assert.ok([...files.keys()].some(p=>p.endsWith('.ifc')));assert.ok([...files.keys()].filter(p=>p.endsWith('.dxf')).length>0);
 for(const task of report.tasks){const stem='tasks/'+task.id;assert.ok(files.has(stem+'/calculation-book.html'));const index=JSON.parse(files.get(stem+'/tables-index.json').content);assert.equal(index.find(x=>x.id==='cst-model-elements').rowCount,task.result.results.model.elements.length);assert.ok(files.get(stem+'/calculation-book.html').content.includes('板弯曲'));}
 for(const f of manifest.files){const data=files.get(f.name).content;assert.equal(createHash('sha256').update(data).digest('hex'),f.sha256);}
});
