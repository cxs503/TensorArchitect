/** WP-010. Public manufactured solution, SI. Every joint is named in the
 * construction schedule. Neither nearest-neighbour ties nor guessed loads. */
import test from 'node:test';
import './static-skyline.test.mjs';
import {checkSkylineDelivery} from '../project-delivery/whole-building.test.mjs';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {createDesignProduction} from '../../dist/core/design-production.js';
import {previewStructuralWorkflow} from '../../dist/core/project-structural-workflow.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {verifyAndAuditFloorConnectivity} from '../../dist/core/structural/floor-connectivity-audit.js';
import {runReviewedFloorCoupled} from '../../dist/core/structural/reviewed-floor-coupled.js';
import {runWholeBuildingStatic} from '../../dist/core/structural/whole-building-static.js';
import {normalizeFrame3D} from '../../dist/core/structural-frame3d.js';

const source='Manufactured axial series',H=3,E=30e9,A=.1,P=5000,K=20e6;
const near=(v,w)=>assert.ok(Math.abs(v-w)<=1e-8*Math.abs(w),v+' != '+w);

async function grid(nx,ny,floors,singleYLine=false){
  const project=createBimProject({id:'PUBLIC-COUPLED-GRID',floorCount:floors});
  project.walls=[];project.spaces=[];project.openings=[];
  const b=project.buildings[0],levels=project.levels;
  Object.assign(b,{x:0,y:0});
  for(const [i,l] of levels.entries())Object.assign(l,{elevation:i*H,height:i===floors-1?H+.1:H,slabThickness:.1});
  project.bim.suppressedDerivedIds=levels.map(l=>'slab-'+l.id);
  const authored=project.bim.authoring={schemaVersion:1,grids:[],openings:[],rooms:[],constraints:[],slabs:[],
    nodes:[{id:'WL',name:'A',x:0,y:0,buildingId:b.id},{id:'WR',name:'B',x:2,y:0,buildingId:b.id}],
    walls:[{id:'TOPWALL',name:'Top wall',levelId:levels.at(-1).id,startNodeId:'WL',endNodeId:'WR',heightMode:'fixed',height:H,thickness:.1}]};
  const joints=new Map(),spans=new Map(),supports=[],expectedBeams=[],footings=[],plates=[],nodalLoads=[];
  const node=(i,x,y)=>'N'+i+'_'+x+'_'+y,pt=(x,y)=>'P'+x+'_'+y;
  function member(category,from,to,level){
    const id='M'+spans.size,levelId=level.id,local=k=>joints.get(k).position.map((v,i)=>i===2?v-level.elevation:v);
    project.bim.elements.push({id,name:id,category,levelId,geometry:{kind:'segment',
      start:local(from),end:local(to),section:'rectangle',width:.4,height:.25,wallThickness:0}});
    spans.set(id,{from,to});
    if(category==='beam')expectedBeams.push({levelId,from,to,source});
  }
  for(let i=0;i<=floors;i++){
    const nodes=[],elements=[],connections=[];
    for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
      const nodeId=node(i,x,y),position=[2*x,2*y,H*i];
      joints.set(nodeId,{nodeId,position,endpointIds:[],source});
      supports.push({nodeId,restraints:Array(6).fill(i===0),source});
      if(!i){
        const id='F'+nodeId;
        project.bim.elements.push({id,name:id,category:'foundation',levelId:levels[0].id,
          geometry:{kind:'box',x:2*x-.5,y:2*y-.5,z:-.5,width:1,depth:1,height:.5,rotation:0}});
        footings.push({id,objectId:id,nodeId,centerM:position,lengthM:1,widthM:1,subgradeModulusNPerM3:K,source});
        continue;
      }
      member('column',node(i-1,x,y),nodeId,levels[i-1]);
      if(x)member('beam',node(i,x-1,y),nodeId,levels[i-1]);
      if(y&&(!singleYLine||x===0))member('beam',node(i,x,y-1),nodeId,levels[i-1]);
      nodes.push({id:pt(x,y),xM:2*x,yM:2*y,fixed:[false,false,false],supportSource:source});
      connections.push({surfaceNodeId:pt(x,y),frameNodeId:nodeId,source});
      if(x&&y)elements.push({id:'Q'+x+'_'+y,pressurePa:1000,source,
        nodeIds:[pt(x-1,y-1),pt(x,y-1),pt(x,y),pt(x-1,y)]});
      // Each adjacent 2x2 m Q4 contributes 1 kN at this corner. Superpose
      // nodal forces to give P per column per level. The top wall has nu=0
      // and half-area t*L/2 = A per end, so it carries P per side in parallel.
      const area=(x===0||x===nx-1?1:2)*(y===0||y===ny-1?1:2);
      const wallForce=y===0&&x<=1?(i===floors?-P:i===floors-1?P:0):0;
      nodalLoads.push({nodeId,forces:[0,0,1000*area-P+wallForce],moments:[0,0,0]});
    }
    if(!i)continue;
    const id='SLAB'+i;
    authored.slabs.push({id,name:id,category:'slab',levelId:levels[i-1].id,
      profile:[[0,0],[2*(nx-1),0],[2*(nx-1),2*(ny-1)],[0,2*(ny-1)]],thickness:.1,z:H-.05});
    plates.push({id,objectId:id,elevationM:H*i,elevationSource:source,connections,
      model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,
        shearCorrection:5/6,foundationModulusNPerM3:0,nodes,elements,
        sources:{geometry:source,material:source,foundation:source,shearCorrection:source}}});
  }
  const wall={id:'W',objectId:'TOPWALL',connections:[],model:{format:'tensorarchitect-rectangular-wall-membrane',
    schemaVersion:1,axis:'+X',originM:[0,0,(floors-1)*H],lengthM:2,heightM:H,subdivisionsU:1,subdivisionsV:1,
    EPa:E,nu:0,thicknessM:.1,sources:{geometry:source,material:source,mesh:source},nodes:[]}};
  for(const z of [0,1])for(const x of [0,1]){
    const id='W'+x+':'+z;
    wall.model.nodes.push({id,fixed:[false,false],force:[0,0],supportSource:source,loadSource:source});
    wall.connections.push({surfaceNodeId:id,frameNodeId:node(floors-1+z,x,0),source});
  }
  const workspace=createDesignProduction({project}),objectIds=[...spans.keys()];
  const preview=await previewStructuralWorkflow(workspace,{objectIds});
  assert.equal(preview.canApply,true);
  for(const assignment of preview.geometryDraft.memberAssignments){
    const span=spans.get(assignment.objectId);
    for(const side of ['from','to'])joints.get(span[side]).endpointIds.push(assignment[side]);
  }
  const auditInput={expectedPreviewSHA256:preview.previewSHA256,expectedProjectSHA256:preview.project.sha256,
    toleranceM:1e-8,groups:[...joints.values()],supports,expectedBeams};
  const audit=await verifyAndAuditFloorConnectivity(preview,auditInput,preview.project.sha256);
  assert.deepEqual(audit.issues,[]);
  const expectedAuditSHA256=await hashJSON(audit);
  const conditions={expectedAuditSHA256,zeroPrescribedSource:source,
    memberProperties:objectIds.map(objectId=>({objectId,materialId:'M',sectionId:'S',source})),
    frame:{id:'GRID',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source},
      materials:[{id:'M',E,G:12.5e9,density:2500,source}],sections:[{id:'S',A,Iy:.4*.25**3/12,Iz:.25*.4**3/12,J:.0012,source}]},
    cases:[{id:'G',source,loadCase:{id:'G',source,nodalLoads},plates,walls:[wall],footings}],
    combinations:[{id:'Base',source,factors:[{caseId:'G',factor:1}]}]};
  const geometrySources={plateSources:plates.map(p=>({plateId:p.id,source})),wallSources:[{wallId:wall.id,source}],
    footingSources:footings.map(f=>({footingId:f.id,referencePlane:'top',source}))};
  return {workspace,packet:{review:{objectIds,auditInput,expectedAuditSHA256},conditions,geometrySources}};
}

function addEccentricCase(packet,nx,ny,floors){
  // A roof corner load exercises bending, shear and torsion that vanish
  // in the uniform axial patch. Use a separate, explicitly load-only case.
  const gx=structuredClone(packet.conditions.cases[0]);
  gx.id=gx.loadCase.id='GX';
  gx.loadCase.nodalLoads=[{nodeId:'N'+floors+'_'+(nx-1)+'_'+(ny-1),forces:[225,-180,-700],moments:[63,-72,80]}];
  for(const p of gx.plates)for(const e of p.model.elements)e.pressurePa=0;
  packet.conditions.cases.push(gx);
  packet.conditions.combinations[0].factors.push({caseId:'GX',factor:0});
  packet.conditions.combinations.push({id:'Eccentric',source,factors:[{caseId:'G',factor:1},{caseId:'GX',factor:1}]});
}

function splitWall(packet){
  const wall=packet.conditions.cases[0].walls[0];
  wall.model.subdivisionsU=2;
  for(const v of wall.connections)v.surfaceNodeId=v.surfaceNodeId.replace('W1:','W2:');
  for(const v of wall.model.nodes)v.id=v.id.replace('W1:','W2:');
  for(const z of [0,1])wall.model.nodes.push({...wall.model.nodes[0],id:'W1:'+z});
}

const skyline='skyline-v1';
function capture(label,workspace,packet,files){
  const out=process.env.TA_SKYLINE_GRID_CAPTURE;
  if(!out)return;
  for(const [name,body] of [['skyline',files['review.json']],['project',JSON.stringify(workspace.project)],['packet',JSON.stringify(packet)]])
    writeFileSync(join(out,name+'-'+label+'.json'),body,{flag:'wx'});
}

function checkSkyline(results,freeDofs){
  assert.deepEqual(results.map(c=>c.id),['Base','Eccentric']);
  for(const {request,result} of results){
    assert.equal(request.model.staticSolver,skyline);
    const e=result.execution;
    assert.equal(e.staticSolver.method,skyline);
    assert.equal(e.staticSolver.freeDofs,freeDofs);
    assert.equal(e.freeDofs,freeDofs);
    assert.ok(e.staticSolver.profileEntries>0 && e.staticSolver.profileEntries<freeDofs*(freeDofs+1)/2);
    for(const key of ['freeBackwardError','forceResidual','momentResidual','energyResidual'])
      assert.ok(e[key]>=0 && e[key]<=1e-8,key);
  }
}

// Compare every DOF and simultaneous end action against the original dense
// path on identical records. Never combine unlike physical units in a norm.
function compareDense(earlier,current){
  for(const [i,{id,request,result}] of current.entries()){
    const old=earlier[i];
    const {staticSolver,...model}=request.model;
    assert.equal(old.id,id);
    assert.equal(staticSolver,skyline);
    assert.equal(old.result.execution.staticSolver,undefined);
    assert.deepEqual(model,old.request.model);
    assert.notEqual(request.expectedModelSHA256,old.request.expectedModelSHA256);
    for(const [group,field] of [['frameNodes','displacement'],['frameNodes','reaction'],['frameMembers','localEndForces']]){
      const ref=old.result[group],actual=result[group];
      assert.deepEqual(actual.map(r=>r.id),ref.map(r=>r.id));
      const a=actual.flatMap(r=>r[field]),b=ref.flatMap(r=>r[field]);
      assert.equal(a.length,b.length);
      for(const offset of [0,3]){
        let delta=0,scale=0;
        for(let j=offset;j<b.length;j+=6)for(let k=j;k<j+3;k++){
          delta=Math.max(delta,Math.abs(a[k]-b[k]));
          scale=Math.max(scale,Math.abs(b[k]));
        }
        const limit=id==='Base'&&offset ? (field==='displacement'?1e-12:1e-6) : 1e-8*scale;
        assert.ok(delta<=limit,id+' '+field+' '+offset+': '+delta+' > '+limit);
      }
    }
  }
}

// The 256-node layout has a single transverse beam line at x=0 on each
// storey. All elevated grid points remain attached to the plate and column.
// This explicit framing stays within the unchanged 400-member contract.
for(const [nx,ny,floors,singleYLine=false] of [[5,4,4],[6,3,5],[6,4,4],[4,4,10],[8,8,3,true]]){
  const n=nx*ny,count=n*(floors+1),members=(singleYLine?2*n-1:3*n-nx-ny)*floors;
  test('whole building: '+count+' frame nodes, explicit Q4/wall/footings and closed-form axial solution',async()=>{
    const {workspace,packet}=await grid(nx,ny,floors,singleYLine);
    addEccentricCase(packet,nx,ny,floors);
    if(count>108)packet.conditions.staticSolver=skyline;
    const {report,files}=await runWholeBuildingStatic(workspace,packet);
    const results=JSON.parse(files['review.json']).coupled.combinations.results,solved=results[0];
    const frame=solved.request.model.frame,c=report.cases[0];
    assert.equal(frame.nodes.length,count);
    assert.equal(frame.members.length,members);
    assert.equal(frame.loadCases[0].nodalLoads.length,n*floors);
    assert.throws(()=>normalizeFrame3D(frame),/nodes/);
    assert.equal(report.status,'whole-static-candidate');
    assert.equal(report.coverage.analysisObjects,members+n+floors+1);
    assert.equal(report.coverage.unrepresentedLiveObjects,0);
    assert.equal(c.storeyCuts.length,floors);
    assert.ok(c.storeyCuts.every(v=>v.status==='balanced'));
    assert.equal(c.columnResponses.length,n*floors);
    assert.equal(c.footingReactions.length,n);
    near(c.reactionZN,n*floors*P);
    const eccentric=report.cases[1];
    assert.equal(eccentric.id,'Eccentric');
    near(eccentric.reactionZN,n*floors*P+700);
    assert.ok(eccentric.columnResponses.some(v=>v.horizontalDriftRatio>1e-7));
    assert.ok(eccentric.storeyCuts.every(v=>v.status==='balanced'));
    assert.ok(eccentric.relativeForceError<=1e-8&&eccentric.relativeMomentError<=1e-8);
    for(const f of c.footingReactions)near(f.verticalN,floors*P);
    for(const v of c.columnResponses){
      const j=Number(v.upperNodeId.slice(1).split('_')[0]);
      near(v.shorteningM,(floors+1-j)*P*H/(E*A));
      assert.ok(v.horizontalDriftRatio<1e-12);
    }
    for(const v of solved.result.frameNodes){
      const j=v.position[2]/H;
      near(v.displacement[2],-floors*P/K-j*(2*floors+1-j)*P*H/(2*E*A));
    }
    assert.equal(report.readyForConstruction,false);
    assert.equal(report.engineeringApproved,false);
    assert.equal(report.wholeBuildingVerified,false);
    const out=process.env.TA_COUPLED_GRID_CAPTURE;
    if(out && count<=108)writeFileSync(join(out,count+'.json'),files['review.json'],{flag:'wx'});
    if(count===108){
      packet.conditions.staticSolver='unknown';
      await assert.rejects(()=>runWholeBuildingStatic(workspace,packet),/Unsupported coupled static solver/);
      packet.conditions.staticSolver=skyline;
      const trial=await runWholeBuildingStatic(workspace,packet);
      const {combinationRequest,combinations}=JSON.parse(trial.files['review.json']).coupled;
      const alternative=combinations.results;
      checkSkyline(alternative,6*count-3*n);
      compareDense(results,alternative);
      // Keep the edited primitive's hash valid so this tests the same-solver
      // rule itself, independently of the ordinary stale-model check.
      const second=combinationRequest.cases[1].request;
      delete second.model.staticSolver;
      second.expectedModelSHA256=await hashJSON(second.model);
      await assert.rejects(()=>runReviewedFloorCoupled(workspace,packet.review,combinationRequest,
        packet.geometrySources),/same static solver/);
      capture(count,workspace,packet,trial.files);
    }else if(count>108){
      checkSkyline(results,6*count-3*n);
      assert.equal(report.memberReview.endRows,4*members);
      assert.equal(report.memberReview.controlRows,24*members);
      capture(count,workspace,packet,files);
      if(count===256){
        for(const options of [{legacyV1:true},{legacyV2:true}])
          await assert.rejects(()=>runWholeBuildingStatic(workspace,packet,options),/requires a v3/);
        const {bytes,receipt,review}=await checkSkylineDelivery(workspace.project,packet);
        assert.equal(receipt.wholeBuilding.reportSHA256,await hashJSON(report));
        assert.deepEqual(receipt.wholeBuilding.staticSolver,report.staticSolver);
        const dir=process.env.TA_SKYLINE_GRID_CAPTURE;
        if(dir){
          writeFileSync(join(dir,'256-stage.zip'),bytes,{flag:'wx'});
          writeFileSync(join(dir,'256-receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
          writeFileSync(join(dir,'256-review.json'),JSON.stringify(review,null,2),{flag:'wx'});
        }
      }
    }
  });
}

test('whole building: reject a continuous oversized frame and 652 coupled DOFs including wall-only nodes',async()=>{
  const a=await grid(6,4,4);
  await assert.rejects(()=>runWholeBuildingStatic(a.workspace,a.packet),/node capacity|nodes/);
  const {workspace,packet}=await grid(6,3,5);
  splitWall(packet);
  await assert.rejects(()=>runWholeBuildingStatic(workspace,packet),/DOF limit/);
});

test('whole building skyline: explicit wall-only DOFs are solved and counted against the limit',async()=>{
  const {workspace,packet}=await grid(6,3,5);
  splitWall(packet);
  addEccentricCase(packet,6,3,5);
  packet.conditions.staticSolver=skyline;
  const {report,files}=await runWholeBuildingStatic(workspace,packet);
  const results=JSON.parse(files['review.json']).coupled.combinations.results;
  checkSkyline(results,652-18*3);
  assert.equal(report.status,'whole-static-candidate');
  assert.equal(report.readyForConstruction,false);
  assert.equal(report.engineeringApproved,false);
  assert.equal(report.wholeBuildingVerified,false);
  for(const {result} of results){
    const wall=result.surfaces.find(s=>s.type==='wall');
    const interior=wall.nodes.filter(n=>n.id.startsWith('W1:'));
    assert.equal(interior.length,2);
    assert.deepEqual(interior.flatMap(n=>n.globalDofIndices).sort((a,b)=>a-b),[648,649,650,651]);
    for(const n of interior)assert.ok(n.localResidual.every(v=>Math.abs(v)<1e-6));
  }
  capture(652,workspace,packet,files);
  const oversized=await grid(8,8,3,true);
  splitWall(oversized.packet);
  oversized.packet.conditions.staticSolver=skyline;
  await assert.rejects(()=>runWholeBuildingStatic(oversized.workspace,oversized.packet),/DOF limit/);
});

// WP-010: pinpoint missing explicit joint conditions without creating restraints.
for(const [floors,span] of [[2,3],[3,5]])test('prepared building node-condition gap locators '+floors+' storeys',async()=>{
 const {normalizeBuildingProject}=await import('../../dist/core/building-project.js');
 const {runPreparedBimBuilding,preparedBimBuildingGapCSV}=await import('../../dist/core/structural/bim-building-model-input.js');
 const src='Public synthetic frame condition coverage';
 const p=createBimProject({id:'PUBLIC-CONDITION-GRID',floorCount:floors});p.walls=[];p.spaces=[];p.openings=[];p.bim.elements=[];p.bim.assignments=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);Object.assign(p.buildings[0],{x:0,y:0});p.levels.forEach((l,i)=>Object.assign(l,{elevation:3*i,height:3.1,slabThickness:.1}));
 const memberAssignments=[],nodeConditions=[],nodalLoads=[],pts=[[0,0],[span,0],[span,span],[0,span]];
 function member(id,cat,level,a,b,from,to,localY){p.bim.elements.push({id,name:id,category:cat,levelId:level.id,geometry:{kind:'segment',start:a,end:b,section:'rectangle',width:.4,height:.25,wallThickness:0}});memberAssignments.push({id,objectId:id,from,to,orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S',localY});}
 for(let i=0;i<=floors;i++)for(let j=0;j<4;j++){const id='N'+i+'-'+j;nodeConditions.push({id,restraints:Array(6).fill(i===0),supportSource:src});if(i===floors)nodalLoads.push({nodeId:id,forces:[0,0,-1000],moments:[0,0,0]});if(!i)continue;const level=p.levels[i-1],a=[...pts[j],0],b=[...pts[j],3];member('C'+i+'-'+j,'column',level,a,b,'N'+(i-1)+'-'+j,id,[1,0,0]);member('B'+i+'-'+j,'beam',level,b,[...pts[(j+1)%4],3],id,'N'+i+'-'+((j+1)%4),[0,0,1]);}
 const plates=[];for(let i=1;i<=floors;i++){const id='SLAB'+i;p.bim.elements.push({id,name:id,category:'slab',levelId:p.levels[i-1].id,geometry:{kind:'extrusion',profile:pts,holes:[],z:2.95,height:.1}});const ids=['N0:0','N1:0','N1:1','N0:1'];plates.push({id,objectId:id,source:src,connections:ids.map((surfaceNodeId,j)=>({surfaceNodeId,frameNodeId:'N'+i+'-'+j,source:src})),parameters:{gridX:[0,1],gridY:[0,1],EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions:ids.map(id=>({id,fixed:[false,false,false],supportSource:src})),cellLoads:[{id:'E0:0',pressurePa:1000,source:src}]}});}
 const level=p.levels[0];p.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'A',name:'A',buildingId:p.buildings[0].id,x:0,y:0},{id:'B',name:'B',buildingId:p.buildings[0].id,x:span,y:0}],walls:[{id:'WALL',name:'Wall',levelId:level.id,startNodeId:'A',endNodeId:'B',thickness:.1,heightMode:'fixed',height:3,kind:'internal'}],openings:[],rooms:[],slabs:[],constraints:[]};
 const wallNodes=['W0:0','W1:0','W0:1','W1:1'],walls=[{id:'W',objectId:'WALL',source:src,connections:wallNodes.map((surfaceNodeId,j)=>({surfaceNodeId,frameNodeId:'N'+(j<2?0:1)+'-'+(j%2),source:src})),parameters:{subdivisionsU:1,subdivisionsV:1,EPa:30e9,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes:wallNodes.map((id,j)=>({id,fixed:[j<2,j<2],force:[0,0],supportSource:src,loadSource:src})),openingSources:[]}}];
 const project=normalizeBuildingProject(p),input={project,expectedProjectSHA256:await hashJSON(project),partialScopeSource:src,frame:{modelId:'F',basis:{source:src},memberAssignments,nodeConditions,materials:[{id:'M',E:30e9,G:12.5e9,density:2500,source:src}],sections:[{id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'G',source:src,nodalLoads}]},plates,walls,footings:[]};
 const original=structuredClone(input),baseline=await runPreparedBimBuilding(input);
 assert.equal(baseline.status,'candidate-solved',JSON.stringify(baseline.gaps));
 const load=4000+floors*span*span*1000,reaction=baseline.result.result.frameNodes.reduce((a,n)=>a+n.reaction[2],0);
 assert.ok(Math.abs(reaction-load)<1e-7*load);
 const bad=structuredClone(input);bad.frame.nodeConditions=bad.frame.nodeConditions.filter(n=>n.id!=='N1-0');bad.frame.nodeConditions.push({id:'UNKNOWN',restraints:Array(6).fill(false),supportSource:src});
 const result=await runPreparedBimBuilding(bad);assert.equal(result.status,'blocked');assert.equal(result.result,null);assert.equal(result.staticRequest,null);
 const gaps=result.gaps.filter(g=>g.category==='frame-node-condition');
 assert.deepEqual(gaps.filter(g=>g.objectId!==null).map(g=>g.objectId).sort(),['B1-0','B1-3','C1-0','C2-0']);
 assert.ok(gaps.filter(g=>g.objectId!==null).every(g=>g.message.includes('N1-0')));assert.equal(gaps.length,5);assert.ok(gaps.some(g=>g.objectId===null&&g.message.includes('UNKNOWN')));
 const table=preparedBimBuildingGapCSV(result);assert.ok(table.includes('N1-0')&&table.includes('UNKNOWN')&&table.includes('B1-3'));
 // Surface-link diagnostics are emitted by the actual coupled assembly, without inferring a tie.
 const cases=[
  [v=>v.plates[0].connections.splice(0,1),'SLAB1','N0:0','N1-0',/Coincident frame node not explicitly linked/],
  [v=>v.plates[0].connections[0].frameNodeId='N1-1','SLAB1','N0:0','N1-1',/Invalid or duplicate surface link/],
  [v=>v.walls[0].connections[2].frameNodeId='UNKNOWN','WALL','W0:1','UNKNOWN',/Invalid or duplicate surface link/],
  [v=>v.walls[0].parameters.nodes[2].fixed[0]=true,'WALL','W0:1','N1-0',/Inconsistent shared supports/],
  [v=>v.plates[0].connections.splice(0),'SLAB1',null,null,/Explicit surface frame connections required/]
 ];
 for(const [edit,objectId,surfaceNode,frameNode,reason] of cases){
  const bad=structuredClone(input);edit(bad);const blocked=await runPreparedBimBuilding(bad);
  assert.equal(blocked.status,'blocked',JSON.stringify(blocked.gaps));assert.equal(blocked.result,null);
  const generic=blocked.gaps.find(g=>g.category==='coupled-solve');assert.match(generic.message,reason);
  const locators=blocked.gaps.filter(g=>g.category==='surface-connection');
  const locator=locators.find(g=>g.objectId===objectId);assert.ok(locator,JSON.stringify(blocked.gaps));
  if(surfaceNode)assert.ok(locator.message.includes(surfaceNode));if(frameNode)assert.ok(locator.message.includes(frameNode));
  if(frameNode==='N1-0')assert.deepEqual(locators.filter(g=>g.objectId!==objectId).map(g=>g.objectId).sort(),['B1-0','B1-3','C1-0','C2-0']);
  assert.ok(preparedBimBuildingGapCSV(blocked).includes(objectId));
 }
 const edited=structuredClone(input);edited.project.revision++;await assert.rejects(()=>runPreparedBimBuilding(edited),/Stale/);
 edited.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(edited.project));edited.plates[0].parameters.cellLoads[0].pressurePa+=1000;
 const revised=await runPreparedBimBuilding(edited);assert.equal(revised.status,'candidate-solved');const revisedReaction=revised.result.result.frameNodes.reduce((a,n)=>a+n.reaction[2],0);assert.ok(Math.abs(revisedReaction-load-span*span*1000)<1e-7*load);assert.deepEqual(input,original);assert.equal(revised.engineeringApproved,false);
 const shifted=structuredClone(input);shifted.project.bim.elements.find(o=>o.id==='B1-0').geometry.start[0]+=.15;shifted.project.revision++;
 await assert.rejects(()=>runPreparedBimBuilding(shifted),/Stale/);
 shifted.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(shifted.project));const conflict=await runPreparedBimBuilding(shifted);
 assert.equal(conflict.status,'blocked');assert.equal(conflict.result,null);assert.equal(conflict.staticRequest,null);
 const topologyGaps=conflict.gaps.filter(g=>g.category==='frame-node-topology');assert.deepEqual(topologyGaps.map(g=>g.objectId).sort(),['B1-0','B1-3','C1-0','C2-0']);
 assert.ok(topologyGaps.every(g=>g.message.includes('N1-0')));assert.ok(preparedBimBuildingGapCSV(conflict).includes('B1-3'));assert.deepEqual(input,original);
 console.log('node-condition gap locator',JSON.stringify({floors,span,mapped:baseline.prepared.length,reaction,revisedReaction,gaps}));
});

for(const [floors,span] of [[2,3],[3,6]])test('prepared building hosted window revision '+floors+' storeys',async()=>{
 const {normalizeBuildingProject}=await import('../../dist/core/building-project.js');
 const {runPreparedBimBuilding,preparedBimBuildingGapCSV}=await import('../../dist/core/structural/bim-building-model-input.js');
 const {runBimBuildingCalculationReport}=await import('../../dist/core/structural/bim-building-calculation-report.js');
 const src='Public synthetic explicit conditions';
 const p=createBimProject({id:'PUBLIC-OPENING-GRID',floorCount:floors});p.walls=[];p.spaces=[];p.openings=[];p.bim.elements=[];p.bim.assignments=[];p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);Object.assign(p.buildings[0],{x:0,y:0});p.levels.forEach((l,i)=>Object.assign(l,{elevation:3*i,height:3.1,slabThickness:.1}));
 const memberAssignments=[],nodeConditions=[],nodalLoads=[],pts=[[0,0],[span,0],[span,span],[0,span]];
 function member(id,cat,level,a,b,from,to,localY){p.bim.elements.push({id,name:id,category:cat,levelId:level.id,geometry:{kind:'segment',start:a,end:b,section:'rectangle',width:.4,height:.25,wallThickness:0}});memberAssignments.push({id,objectId:id,from,to,orientation:'forward',connectionSource:src,materialId:'M',sectionId:'S',localY});}
 for(let i=0;i<=floors;i++)for(let j=0;j<4;j++){const id='N'+i+'-'+j;nodeConditions.push({id,restraints:Array(6).fill(i===0),supportSource:src});if(i===floors)nodalLoads.push({nodeId:id,forces:[1000,0,-1000],moments:[0,0,0]});if(!i)continue;const level=p.levels[i-1],a=[...pts[j],0],b=[...pts[j],3];member('C'+i+'-'+j,'column',level,a,b,'N'+(i-1)+'-'+j,id,[1,0,0]);member('B'+i+'-'+j,'beam',level,b,[...pts[(j+1)%4],3],id,'N'+i+'-'+((j+1)%4),[0,0,1]);}
 const plates=[];for(let i=1;i<=floors;i++){const id='SLAB'+i;p.bim.elements.push({id,name:id,category:'slab',levelId:p.levels[i-1].id,geometry:{kind:'extrusion',profile:pts,holes:[],z:2.95,height:.1}});const ids=['N0:0','N1:0','N1:1','N0:1'];plates.push({id,objectId:id,source:src,connections:ids.map((surfaceNodeId,j)=>({surfaceNodeId,frameNodeId:'N'+i+'-'+j,source:src})),parameters:{gridX:[0,1],gridY:[0,1],EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,sources:{geometry:src,material:src,foundation:src,shearCorrection:src},nodeConditions:ids.map(id=>({id,fixed:[false,false,false],supportSource:src})),cellLoads:[{id:'E0:0',pressurePa:1000,source:src}]}});}
 const level=p.levels[0];p.bim.authoring={schemaVersion:1,grids:[],nodes:[{id:'A',name:'A',buildingId:p.buildings[0].id,x:0,y:0},{id:'B',name:'B',buildingId:p.buildings[0].id,x:span,y:0}],walls:[{id:'WALL',name:'Wall',levelId:level.id,startNodeId:'A',endNodeId:'B',thickness:.1,heightMode:'fixed',height:3,kind:'internal'}],openings:[{id:'WIN',name:'Window',wallId:'WALL',kind:'window',anchor:'start',offset:span/6,width:span/6,height:1,sill:1}],rooms:[],slabs:[],constraints:[]};
 const corners=['W0:0','W6:0','W0:3','W6:3'],nodes=[];for(let j=0;j<=3;j++)for(let i=0;i<=6;i++){const fixed=j===0&&(i===0||i===6);nodes.push({id:'W'+i+':'+j,fixed:[fixed,fixed],force:[0,0],supportSource:src,loadSource:src});}
 const walls=[{id:'W',objectId:'WALL',source:src,connections:corners.map((surfaceNodeId,j)=>({surfaceNodeId,frameNodeId:'N'+(j<2?0:1)+'-'+(j%2),source:src})),parameters:{subdivisionsU:6,subdivisionsV:3,EPa:30e9,nu:.2,sources:{geometry:src,material:src,mesh:src},nodes,openingSources:[{objectId:'WIN',source:src}]}}];
 const project=normalizeBuildingProject(p),input={project,expectedProjectSHA256:await hashJSON(project),partialScopeSource:src,frame:{modelId:'F',basis:{source:src},memberAssignments,nodeConditions,materials:[{id:'M',E:30e9,G:12.5e9,density:2500,source:src}],sections:[{id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src}],loadCases:[{id:'G',source:src,nodalLoads}]},plates,walls,footings:[]};
 const original=structuredClone(input),before=await runPreparedBimBuilding(input);
 assert.equal(before.status,'candidate-solved',JSON.stringify(before.gaps));
 const row=r=>r.prepared.find(v=>v.objectId==='WALL');
 assert.deepEqual(row(before).openingObjectIds,['WIN']);
 const edited=structuredClone(input);edited.project.revision++;edited.project.bim.authoring.openings[0].width=span/3;
 await assert.rejects(()=>runPreparedBimBuilding(edited),/Stale/);await assert.rejects(()=>runBimBuildingCalculationReport(edited),/Stale/);edited.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(edited.project));
 const after=await runPreparedBimBuilding(edited);assert.equal(after.status,'candidate-solved',JSON.stringify(after.gaps));assert.deepEqual(row(after).openingObjectIds,['WIN']);
 const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7*Math.max(1,Math.abs(b)),a+' != '+b);
 near(row(before).areaM2,3*span-span/6);near(row(after).areaM2,3*span-span/3);near(row(before).volumeM3-row(after).volumeM3,span/60);
 assert.notEqual(row(before).modelSHA256,row(after).modelSHA256);assert.deepEqual(before.prepared.filter(x=>x.category==='slab'),after.prepared.filter(x=>x.category==='slab'));
 const solved=r=>r.result.result;const ux=r=>solved(r).frameNodes.find(x=>x.id==='N'+floors+'-0').displacement[0];
 for(const r of [before,after]){near(solved(r).frameNodes.reduce((s,n)=>s+n.reaction[0],0),-4000);near(solved(r).frameNodes.reduce((s,n)=>s+n.reaction[2],0),4000+floors*span*span*1000);assert.ok(solved(r).execution.forceResidual<1e-8);assert.ok(solved(r).execution.momentResidual<1e-8);assert.equal(r.engineeringApproved,false);}
 assert.ok(ux(after)>ux(before));
 const off=structuredClone(edited);off.project.revision++;off.project.bim.authoring.openings[0].width+=.1;off.expectedProjectSHA256=await hashJSON(normalizeBuildingProject(off.project));
 const missing=structuredClone(edited);missing.walls[0].parameters.openingSources=[];
 const extra=structuredClone(edited);extra.walls[0].parameters.openingSources.push({objectId:'UNKNOWN',source:src});
 for(const [v,key] of [[off,'WIN'],[missing,'WIN'],[extra,'UNKNOWN']]){const blocked=await runPreparedBimBuilding(v);assert.equal(blocked.status,'blocked');assert.equal(blocked.result,null);assert.equal(blocked.staticRequest,null);assert.ok(blocked.gaps.some(g=>g.category==='wall-opening'&&g.objectId===key&&g.message.includes('WALL')),JSON.stringify(blocked.gaps));assert.ok(preparedBimBuildingGapCSV(blocked).includes(key));}
 const packages=await Promise.all([input,edited].map(runBimBuildingCalculationReport));
 const expected=['B1-0','B1-1','B1-3','C1-0','C1-1','C2-0','C2-1'];
 for(const [i,pkg] of packages.entries()){
  const r=pkg.report,o=r.openingFrameActions[0],actual=solved([before,after][i]);
  assert.equal(r.openingFrameActions.length,1);assert.equal(o.openingObjectId,'WIN');assert.equal(o.hostWallObjectId,'WALL');assert.equal(o.lintelVerified,false);assert.equal(o.physicalConnectionVerified,false);
  assert.deepEqual(o.members.map(m=>m.id).sort(),expected);assert.equal(r.projectSHA256,[before,after][i].projectSHA256);assert.equal(r.modelSHA256,actual.modelSHA256);
  for(const m of o.members){const {incidentFrameNodeIds,...values}=m;assert.deepEqual(values,JSON.parse(JSON.stringify(actual.frameMembers.find(a=>a.id===m.id))));assert.ok(incidentFrameNodeIds.length);}
  assert.equal(pkg.files['opening-frame-actions.csv'].trim().split('\n').length,expected.length+1);assert.ok(pkg.files['opening-frame-actions.csv'].includes(r.modelSHA256));
 }
 assert.notEqual(packages[0].report.openingFrameActions[0].wallObjectSHA256,packages[1].report.openingFrameActions[0].wallObjectSHA256);
 // Compare the entire solved frame, not only members incident to the opening.
 // Separate force and moment magnitudes: N and N m are not interchangeable.
 const [beforeReport,afterReport]=packages.map(p=>p.report);
 const incident=new Set(beforeReport.openingFrameActions[0].members.map(m=>m.id));
 const afterById=new Map(afterReport.analysisResult.frameMembers.map(m=>[m.id,m]));
 const summarize=members=>{
  let maxForceDeltaN=0,maxMomentDeltaNm=0,changed=0;
  for(const m of members){const v=afterById.get(m.id);assert.ok(v);assert.deepEqual(v.localAxes,m.localAxes);assert.equal(v.from,m.from);assert.equal(v.to,m.to);
   const d=m.localEndForces.map((f,j)=>Math.abs(f-v.localEndForces[j]));
   const df=Math.max(...d.filter((_,j)=>j%6<3)),dm=Math.max(...d.filter((_,j)=>j%6>=3));
   maxForceDeltaN=Math.max(maxForceDeltaN,df);maxMomentDeltaNm=Math.max(maxMomentDeltaNm,dm);
   if(df>1e-6||dm>1e-6)changed++;
  }
  return {count:members.length,changed,maxForceDeltaN,maxMomentDeltaNm};
 };
 assert.equal(afterById.size,beforeReport.analysisResult.frameMembers.length);
 const direct=summarize(beforeReport.analysisResult.frameMembers.filter(m=>incident.has(m.id))),other=summarize(beforeReport.analysisResult.frameMembers.filter(m=>!incident.has(m.id)));
 assert.equal(direct.count,7);assert.equal(other.count,8*floors-7);
 assert.ok(direct.changed>0&&other.changed>0);assert.ok(other.maxForceDeltaN>1e-6&&other.maxMomentDeltaNm>1e-6);
 console.log('global opening revision actions',JSON.stringify({floors,span,direct,other}));
 // Reuse the existing BIM-combination and RC reference interfaces on the entire frame.
 // The separate trial uses a compatible, explicitly declared gross rectangular section.
 const {runPreparedBimBuildingCombinations}=await import('../../dist/core/structural/bim-building-load-combinations.js');
 const {buildBimCombinationRcReference,verifyBimCombinationRcReference}=await import('../../dist/core/structural-detailing/rc-bim-combination-reference.js');
 const section={widthMm:400,depthMm:250,source:src,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0035,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.05,source:src},patches:[[-160,-90],[-160,90],[160,-90],[160,90]].map(([xMm,yMm],i)=>({id:'bar'+i,xMm,yMm,widthMm:12,depthMm:12,source:src}))};
 // Independent midpoint integration of concrete minus displaced concrete plus steel.
 function independentSection(strain){
  const r=[0,0,0],c=t=>t<=0?0:t>=section.concrete.peakStrain?section.concrete.strengthMPa:section.concrete.strengthMPa*(2*t/section.concrete.peakStrain-(t/section.concrete.peakStrain)**2),st=t=>Math.max(-section.steel.yieldMPa,Math.min(section.steel.yieldMPa,section.steel.modulusMPa*t));
  const add=(cx,cy,b,h,stress,n)=>{const dx=b/n,dy=h/n;for(let i=0;i<n;i++)for(let j=0;j<n;j++){const x=cx-b/2+(i+.5)*dx,y=cy-h/2+(j+.5)*dy,f=stress(strain.center+strain.gradientXPerMm*x+strain.gradientYPerMm*y)*dx*dy;r[0]+=f;r[1]+=f*y;r[2]+=f*x;}};
  add(0,0,section.widthMm,section.depthMm,c,192);for(const p of section.patches)add(p.xMm,p.yMm,p.widthMm,p.depthMm,t=>st(t)-c(t),32);return [r[0]/1000,r[1]/1e6,r[2]/1e6];
 }
 async function replayOpening(v){
  const g=structuredClone(v);Object.assign(g.frame.sections[0],{A:.1,Iy:.4*.25**3/12,Iz:.25*.4**3/12});
  const combinationInput={expectedProjectSHA256:g.expectedProjectSHA256,cases:[{id:'G',source:src,input:g}],combinations:[{id:'G-reference',source:src,factors:[{caseId:'G',factor:1}]}]};
  const c=await runPreparedBimBuildingCombinations(combinationInput);assert.equal(c.report.status,'candidate-combinations-solved',JSON.stringify(c.report.gaps));
  near(c.report.independentWrenchAudits[0].reactionForceN[0],-4000);near(c.report.independentWrenchAudits[0].reactionForceN[2],4000+floors*span*span*1000);
  const request={project:g.project,combinationReport:c.report,expectedReportSHA256:c.reportSHA256,members:g.frame.memberAssignments.map(m=>({memberId:m.id,objectId:m.objectId,sectionId:m.sectionId,materialId:m.materialId,sectionAxes:{x:'+y',y:'+z'},basis:src,section:structuredClone(section)}))};
  const out=await buildBimCombinationRcReference(request),r=out.report;
  assert.equal(r.replay.members.length,8*floors);assert.equal(r.replay.unproven.length,0);assert.equal(r.quantityRelease,false);assert.equal(r.engineeringApproved,false);
  assert.ok(r.coverage.every(v=>v.status==='discrete-equilibrium-witnesses'&&v.actionCount===2));
  const actions=c.report.combinations.results[0].result.frameMembers;let maxIndependent=0;
  for(const m of r.replay.members){const f=actions.find(a=>a.id===m.memberId).localEndForces;for(const [i,a] of m.actions.entries()){const e=f.slice(6*i,6*i+6),sign=i?-1:1;assert.deepEqual(a.frameActionsSI,{N:-sign*e[0],Vy:sign*e[1],Vz:sign*e[2],T:-sign*e[3],My:-sign*e[4],Mz:-sign*e[5]});assert.ok(a.sectionalCheck.maxScaledResidual<=1e-8);const v=independentSection(a.sectionalCheck.witness.strain),d=[a.demand.axialKN,a.demand.momentXKNm,a.demand.momentYKNm];maxIndependent=Math.max(maxIndependent,...v.map((x,j)=>Math.abs(x-d[j])/Math.max(1,Math.abs(d[j]))));}}
  assert.ok(maxIndependent<.002);return {request,out,maxIndependent};
 }
 const oldRc=await replayOpening(input),newRc=await replayOpening(edited);
 await assert.rejects(()=>buildBimCombinationRcReference({...oldRc.request,project:edited.project}),/Stale/);
 const oldById=new Map(oldRc.out.report.replay.members.map(m=>[m.memberId,m]));
 const changedRc=newRc.out.report.replay.members.filter(m=>!incident.has(m.memberId)&&m.actions.some((a,i)=>['axialKN','momentXKNm','momentYKNm'].some(k=>Math.abs(a.demand[k]-oldById.get(m.memberId).actions[i].demand[k])>1e-9)));
 assert.ok(changedRc.length>0);assert.notEqual(oldRc.out.reportSHA256,newRc.out.reportSHA256);
 const partial=await buildBimCombinationRcReference({...newRc.request,members:newRc.request.members.slice(1)});
 assert.equal(partial.report.coverage.filter(v=>v.status==='missing-explicit-section-mapping').length,1);assert.deepEqual(partial.report.replay.members,newRc.out.report.replay.members.slice(1));
 const saved=JSON.parse(JSON.stringify(newRc.out));
 const receipt=await verifyBimCombinationRcReference(newRc.request,saved,newRc.out.reportSHA256);
 assert.equal(receipt.projectSHA256,newRc.out.report.projectSHA256);assert.equal(receipt.sourceRevision,edited.project.revision);assert.equal(receipt.fileCount,3);assert.equal(receipt.quantityRelease,false);assert.equal(receipt.engineeringApproved,false);
 await assert.rejects(()=>verifyBimCombinationRcReference(newRc.request,oldRc.out,oldRc.out.reportSHA256),/Stale/);
 const mixed=structuredClone(saved);mixed.files['rc-end-actions.csv']=oldRc.out.files['rc-end-actions.csv'];await assert.rejects(()=>verifyBimCombinationRcReference(newRc.request,mixed,saved.reportSHA256),/file mismatch/);
 const omitted=structuredClone(saved);delete omitted.files['rc-member-coverage.csv'];await assert.rejects(()=>verifyBimCombinationRcReference(newRc.request,omitted,saved.reportSHA256),/file mismatch/);
 const tampered=structuredClone(saved);tampered.report.quantityRelease=true;tampered.reportSHA256=await hashJSON(tampered.report);await assert.rejects(()=>verifyBimCombinationRcReference(newRc.request,tampered,tampered.reportSHA256),/Stale/);
 const partialReceipt=await verifyBimCombinationRcReference({...newRc.request,members:newRc.request.members.slice(1)},partial,partial.reportSHA256);assert.equal(partialReceipt.status,'partial-reference');assert.equal(partialReceipt.quantityRelease,false);
 assert.deepEqual(saved,newRc.out);
 console.log('RC reference saved package acceptance',JSON.stringify({floors,span,receipt,partialReceipt,rejected:4}));
 console.log('opening whole-frame RC reference',JSON.stringify({floors,span,members:newRc.out.report.replay.members.length,stations:2*newRc.out.report.replay.members.length,changedNonincident:changedRc.length,maxIndependent:Math.max(oldRc.maxIndependent,newRc.maxIndependent),missing:1,oldReference:oldRc.out.reportSHA256,newReference:newRc.out.reportSHA256}));
 // Whole-building nominal hoop reference uses explicitly declared synthetic inputs only.
 const {buildBimRcHoopReference,verifyBimRcHoopReference}=await import('../../dist/core/structural-detailing/rc-bim-hoop-reference.js');
 async function hoopOpening(rc){
  const hoopMembers=rc.out.report.replay.members.map(m=>({memberId:m.memberId,objectId:m.objectId,sectionSHA256:m.sectionSHA256,geometry:{diameterMm:8,coverMm:20,innerRadiusMm:12,densityKgM3:7850,surfaceChordToleranceMm:.1,radialSides:32,geometrySource:src,densitySource:src},steel:{yieldMPa:400,effectiveStressMPa:200,source:src},truss:{leverArmXmm:180,leverArmYmm:320,cotTheta:1,source:src},stations:{endCoverUm:20000,minimumClearGapUm:20000,firstCenterUm:30000,lastCenterUm:Math.round(m.lengthM*1e6)-30000,source:src},candidates:[100,200,300].map(x=>({id:'P'+x,maximumPitchUm:x*1000,source:src}))}));
  const request={referenceRequest:rc.request,reference:rc.out,expectedReferenceSHA256:rc.out.reportSHA256,hoopMembers},out=await buildBimRcHoopReference(request);
  assert.equal(out.report.coverage.length,8*floors);assert.equal(out.report.status,'conditional-nominal-reference',JSON.stringify(out.report.coverage));assert.equal(out.report.quantityRelease,false);
  let rings=0,mass=0;
  for(const h of out.report.hoops.members){assert.equal(h.status,'conditional-nominal-candidate');const g=h.ring,d=g.diameterMm,r=g.innerRadiusMm+d/2,w=g.outerWidthMm-d,b=g.outerHeightMm-d;
   const length=2*(w+b-4*r)+2*Math.PI*r,expected=length*Math.PI*d*d/4*g.densityKgM3/1e9;
   near(g.nominalMassKg,expected);near(h.totalNominalMassKg,h.rings.length*expected);rings+=h.rings.length;mass+=h.totalNominalMassKg;
  }
  return {request,out,rings,mass};
 }
 const oldHoop=await hoopOpening(oldRc),newHoop=await hoopOpening(newRc);
 const hoopSaved=JSON.parse(JSON.stringify(newHoop.out));const hoopReceipt=await verifyBimRcHoopReference(newHoop.request,hoopSaved,hoopSaved.reportSHA256);assert.equal(hoopReceipt.fileCount,3);assert.equal(hoopReceipt.sourceRevision,edited.project.revision);assert.equal(hoopReceipt.quantityRelease,false);
 await assert.rejects(()=>verifyBimRcHoopReference(newHoop.request,oldHoop.out,oldHoop.out.reportSHA256),/Stale/);
 const hoopMixed=structuredClone(hoopSaved);hoopMixed.files['hoop-candidates.csv']=oldHoop.out.files['hoop-candidates.csv'];await assert.rejects(()=>verifyBimRcHoopReference(newHoop.request,hoopMixed,hoopSaved.reportSHA256),/file mismatch/);
 const hoopMissing=structuredClone(hoopSaved);delete hoopMissing.files['hoop-coverage.csv'];await assert.rejects(()=>verifyBimRcHoopReference(newHoop.request,hoopMissing,hoopSaved.reportSHA256),/file mismatch/);
 const hoopPartialRequest={...newHoop.request,hoopMembers:newHoop.request.hoopMembers.slice(1)},hoopPartial=await buildBimRcHoopReference(hoopPartialRequest);
 assert.equal(hoopPartial.report.status,'partial-hoop-reference');assert.equal(hoopPartial.report.coverage.filter(v=>v.status==='missing-explicit-hoop-mapping'&&v.nominalHoopMassKg===null).length,1);
 const hoopPartialReceipt=await verifyBimRcHoopReference(hoopPartialRequest,hoopPartial,hoopPartial.reportSHA256);assert.equal(hoopPartialReceipt.quantityRelease,false);assert.deepEqual(hoopSaved,newHoop.out);
 console.log('whole-building nominal hoop revision',JSON.stringify({floors,span,beforeRings:oldHoop.rings,afterRings:newHoop.rings,beforeMassKg:oldHoop.mass,afterMassKg:newHoop.mass,receipt:hoopReceipt,partial:hoopPartialReceipt}));
 for(const v of [off,missing,extra]){const q=await runBimBuildingCalculationReport(v);assert.equal(q.report.status,'blocked');assert.equal(q.report.openingFrameActions,undefined);assert.equal(q.files['opening-frame-actions.csv'],undefined);}
 assert.deepEqual(input,original);console.log(JSON.stringify({floors,span,incidentMembers:expected,direct,other,beforeModel:packages[0].report.modelSHA256,afterModel:packages[1].report.modelSHA256}));
});
