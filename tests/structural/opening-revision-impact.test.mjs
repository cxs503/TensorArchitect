import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject,applyBuildingCommands} from '../../dist/core/building-project.js';
import {enableBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewBuildingOpeningRevision} from '../../dist/core/structural/opening-revision-impact.js';
const side=async (project,roomLinks=[])=>({project,expectedProjectSHA256:await hashJSON(normalizeBuildingProject(project)),roomLinks});
const src='Independent synthetic association, not engineering approval';
for(const authored of [false,true])test('Opening revision preflight '+(authored?'three-storey authored room':'two-storey base room'),async()=>{
 let p=createBuildingProject({floorCount:authored?3:2,width:authored?32:28,depth:authored?20:18});
 let opening,roomId,hostId;
 if(authored){
  p=enableBimProject(p);p.bim.authoring=emptyAuthoringData();const a=p.bim.authoring,levelId=p.levels[2].id;
  a.nodes.push(...[[2,2],[8,2],[8,7],[2,7]].map(([x,y],i)=>({id:'SYN-N'+i,buildingId:'B01',x,y})));
  a.walls.push(...Array.from({length:4},(_,i)=>({id:'SYN-W'+i,levelId,startNodeId:'SYN-N'+i,endNodeId:'SYN-N'+((i+1)%4),thickness:.2})));
  a.openings.push({id:'SYN-WIN',wallId:'SYN-W0',kind:'window',offset:1,width:1.8,height:1.2,sill:.9});
  a.rooms.push({id:'SYN-ROOM',levelId,kind:'office',boundary:Array.from({length:4},(_,i)=>({wallId:'SYN-W'+i,reverse:false}))});
  p=normalizeBuildingProject(p);opening=p.bim.authoring.openings.find(o=>o.id==='SYN-WIN');roomId='SYN-ROOM';hostId=opening.wallId;
 }else{
  opening=p.openings.find(o=>o.kind==='window');hostId=opening.wallId;
  roomId=p.spaces.find(s=>s.levelId===p.walls.find(w=>w.id===hostId).levelId).id;
 }
 const q=authored?structuredClone(p):applyBuildingCommands(p,[{op:'update',collection:'openings',id:opening.id,changes:{width:opening.width-.2}}]);
 if(authored){q.revision++;q.bim.authoring.openings.find(o=>o.id===opening.id).width-=.2;}
 const before=await side(p),after=await side(normalizeBuildingProject(q));
 if(!authored)for(const s of [before,after])s.roomLinks=[{projectSHA256:s.expectedProjectSHA256,roomId,objectId:hostId,source:src,status:'provisional',role:'wall-review'}];
 const input={before,after},saved=structuredClone(input),out=await reviewBuildingOpeningRevision(input),r=out.result;
 assert.equal(r.openingChanges.length,1);const c=r.openingChanges[0];
 assert.equal(c.objectId,opening.id);assert.equal(c.change,'modified');
 assert.ok(Math.abs(c.areaDeltaM2+.2*opening.height)<1e-10);
 assert.equal(c.hosts[0].objectId,hostId);assert.notEqual(c.hosts[0].beforeDependencySHA256,c.hosts[0].afterDependencySHA256);
 assert.ok(r.changedLocalObjectIds.includes(hostId));assert.ok(r.unchangedLocalObjectIds.length>0);
 assert.equal(c.roomsAfter.length,1);assert.equal(c.roomsAfter[0].roomId,roomId);
 assert.equal(c.roomsAfter[0].explicitBoundary,authored);assert.equal(c.roomsAfter[0].loadTransferVerified,false);
 if(!authored){
  assert.equal(c.roomsAfter[0].declared[0].status,'provisional');
  const unlinked=await reviewBuildingOpeningRevision({before:{...before,roomLinks:[]},after:{...after,roomLinks:[]}});
  assert.deepEqual(unlinked.result.openingChanges[0].roomsAfter,[]);
  await assert.rejects(()=>reviewBuildingOpeningRevision({before,after:{...after,roomLinks:before.roomLinks}}),/Stale room link/);
 }
 assert.equal(r.priorCoupledResultsReusable,false);assert.equal(r.requiresCurrentWholeBuildingReplay,true);assert.equal(r.quantityRelease,false);
 assert.deepEqual(input,saved);assert.equal(out.resultSHA256,await hashJSON(r));assert.deepEqual(JSON.parse(out.files['opening-revision-impact.json']),r);
 assert.deepEqual(await reviewBuildingOpeningRevision(JSON.parse(JSON.stringify(input))),out);
 await assert.rejects(()=>reviewBuildingOpeningRevision({before,after:{...after,expectedProjectSHA256:before.expectedProjectSHA256}}),/Stale/);
 await assert.rejects(()=>reviewBuildingOpeningRevision({before,after:before}),/Foreign|non-increasing/);
 const foreign=structuredClone(after.project);foreign.id='OTHER-SYNTHETIC';await assert.rejects(async()=>reviewBuildingOpeningRevision({before,after:await side(foreign)}),/Foreign/);
 console.log('opening impact',JSON.stringify({floors:p.levels.length,areaDeltaM2:c.areaDeltaM2,changed:r.changedLocalObjectIds.length,unchanged:r.unchangedLocalObjectIds.length,explicitBoundary:authored,hash:out.resultSHA256}));
});
