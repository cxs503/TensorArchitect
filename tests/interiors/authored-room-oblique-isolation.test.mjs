import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {reviewAuthoredRoomFinishBoundary,measureAuthoredCombinedRoomFinishBudget} from '../../dist/core/interiors/authored-room-finish-bridge.js';
const source='explicit synthetic condition',near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
for(const [name,floors,W,D,angle,H,width,delta] of [['office',1,4,5,0,1.2,1,.3],['storage',3,6,4,Math.PI/6,1.5,1.4,.4]])test(`selected ${name} finish excludes only separated oblique wall`,async()=>{
 const p=createBimProject({id:'SYN-OBLIQUE-'+name,name,floorCount:floors,width:40,depth:40});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.elements=[];
 const a=p.bim.authoring,l=p.levels.at(-1),b=p.buildings[0],meta={typeId:null,materialId:null,phase:'new',locked:false},xy=(x,y)=>[10+x*Math.cos(angle)-y*Math.sin(angle),10+x*Math.sin(angle)+y*Math.cos(angle)];
 const node=(id,x,y)=>{const [X,Y]=xy(x,y);return {id,name:id,buildingId:b.id,x:X,y:Y,gridXId:null,gridYId:null,locked:false};};
 a.nodes=[[-.1,-.1],[W+.1,-.1],[W+.1,D+.1],[-.1,D+.1]].map(([x,y],i)=>node('N'+i,x,y));
 const wall=(id,startNodeId,endNodeId)=>({...meta,id,name:id,levelId:l.id,startNodeId,endNodeId,thickness:.2,heightMode:'fixed',height:3,kind:'external'});
 a.walls=a.nodes.map((n,i)=>wall('W'+i,n.id,a.nodes[(i+1)%4].id));
 a.rooms=[{...meta,id:'R',name:'R',levelId:l.id,kind:name,profile:[[0,0],[W,0],[W,D],[0,D]].map(q=>xy(...q)),holes:[]}];
 a.openings=[{...meta,id:'WIN',name:'WIN',wallId:'W0',kind:'window',anchor:'start',offset:1,width,height:H,sill:.8}];
 const base=normalizeBuildingProject(p);
 const withWall=(q)=>{const m=structuredClone(base);m.bim.authoring.nodes.push(node('A',...q[0]),node('B',...q[1]));m.bim.authoring.walls.push(wall('OBLIQUE','A','B'));return normalizeBuildingProject(m);};
 const remote=withWall([[W+3,D+2],[W+5,D+4]]);
 const rate=value=>({value,source,region:'synthetic',date:'2026-12-27'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
 const pin=async m=>({expectedProjectSHA256:await hashJSON(m),expectedRevision:m.revision,spaceId:'R',selectionSource:source});
 async function options(m){const o=await pin(m),r=await reviewAuthoredRoomFinishBoundary(m,o);assert.equal(r.geometricCoverageComplete,true);return {...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.4,clearHeightSource:source,skirtingHeightM:.1,selections:r.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='W0'?[{openingId:'WIN',depthM:{start:.1,end:.1,head:.1,sill:.1},source}]:[]})))};}
 const before=await measureAuthoredCombinedRoomFinishBudget(base,await options(base));
 const o=await options(remote),unchanged=await measureAuthoredCombinedRoomFinishBudget(remote,o);
 assert.deepEqual(unchanged.measurementReceipt.excludedSeparatedObliqueWallIds,['OBLIQUE']);
 assert.deepEqual(before.quantities,unchanged.quantities);near(before.knownSubtotal,unchanged.knownSubtotal);
 // Both centerline AABBs overlap the room; only the first segment is
 // separated from the conservatively expanded room rectangle.
 const corner=withWall([[W-1,D+2],[W+2,D-1]]);
 const cornerBudget=await measureAuthoredCombinedRoomFinishBudget(corner,await options(corner));
 assert.deepEqual(cornerBudget.measurementReceipt.excludedSeparatedObliqueWallIds,['OBLIQUE']);
 assert.deepEqual(cornerBudget.quantities,before.quantities);near(cornerBudget.knownSubtotal,before.knownSubtotal);
 // A separate rotated room near the corner has overlapping local AABBs.
 // Its profile must not block measurement of R; a touching or intruding
 // candidate with the same topology still requires reconciliation.
 const withOtherRoom=shift=>{const m=structuredClone(base);m.bim.authoring.rooms.push({...meta,id:'OTHER',name:'OTHER',levelId:l.id,kind:name,profile:[[W-1,D+2],[W+2,D-1],[W+3,D],[W,D+3]].map(([x,y])=>xy(x+shift,y+shift)),holes:[]});return normalizeBuildingProject(m);};
 const separateRoom=withOtherRoom(0),otherBudget=await measureAuthoredCombinedRoomFinishBudget(separateRoom,await options(separateRoom));
 assert.deepEqual(otherBudget.quantities,before.quantities);near(otherBudget.knownSubtotal,before.knownSubtotal);assert.ok(otherBudget.unselectedAuthoredRooms.includes('OTHER'));
 for(const shift of [-.5,-1]){const conflicting=withOtherRoom(shift);await assert.rejects(measureAuthoredCombinedRoomFinishBudget(conflicting,await options(conflicting)),/potential authored room overlap.*OTHER/);}
 const tangent=withWall([[W-1,D+1.4],[W+1.4,D-1]]);
 await assert.rejects(reviewAuthoredRoomFinishBoundary(tangent,await pin(tangent)),/nonorthogonal wall.*OBLIQUE/);
 const sha=await hashJSON(remote),edited=applyAuthoringCommands(remote,[{op:'update',collection:'openings',id:'WIN',changes:{width:width+delta}}],{expectedRevision:remote.revision});assert.equal(await hashJSON(remote),sha);
 const updatedOptions=await options(edited),after=await measureAuthoredCombinedRoomFinishBudget(edited,updatedOptions),area=(r,role)=>r.quantities.find(x=>x.role===role).areaM2;
 near(area(after,'floor'),W*D);near(area(after,'wall')-area(before,'wall'),-H*delta);near(area(after,'reveal')-area(before,'reveal'),.2*delta);near(after.knownSubtotal-before.knownSubtotal,delta*(-H*10+.2*30));
 await assert.rejects(measureAuthoredCombinedRoomFinishBudget(edited,o),/stale source/);
 const missing=structuredClone(updatedOptions);missing.floor.rate=null;const partial=await measureAuthoredCombinedRoomFinishBudget(edited,missing);assert.equal(partial.selectedScopeTotal,null);near(after.knownSubtotal-partial.knownSubtotal,W*D*40);
 for(const coords of [[[W+.05,D/2],[W+1,D/2+1]],[[W-1,D/2],[W+1,D/2+1]]]){const bad=withWall(coords);await assert.rejects(reviewAuthoredRoomFinishBoundary(bad,await pin(bad)),/nonorthogonal wall.*OBLIQUE/);}
 assert.equal(after.engineeringApproved,false);assert.equal(after.wholeProjectBudget,null);
 console.log(JSON.stringify({name,excluded:after.measurementReceipt.excludedSeparatedObliqueWallIds,netAreaM2:W*D,costDelta:after.knownSubtotal-before.knownSubtotal,missingRateIsolated:true,nearRejections:2}));
});

// Paired-room production consumer: two independent buildings, all selected levels.
// An isolated nonorthogonal wall must not invalidate unrelated selected rooms.
import {measureAuthoredMultilevelFinish} from '../../dist/core/interiors/authored-multilevel-finish.js';
for(const [use,count,W,D,angle,delta] of [['office',2,4,5,0,.2],['storage',3,5,6,Math.PI/9,.3]])test(`multilevel ${use} separated wall and isolated door edit`,async()=>{
 const p=createBimProject({id:'SYN-PAIR-'+use,name:use,floorCount:count,width:40,depth:40});
 p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.elements=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);
 const a=p.bim.authoring,b=p.buildings[0],meta={typeId:null,materialId:null,phase:'new',locked:false},T=.2,H=2.1,width=1.2;
 const xy=(x,y)=>[10+x*Math.cos(angle)-y*Math.sin(angle),10+x*Math.sin(angle)+y*Math.cos(angle)];
 function addWall(l,id,s,t,kind='external'){
  const node=(q,n)=>{const [x,y]=xy(...q);return {id:id+n,name:id+n,buildingId:b.id,x,y,gridXId:null,gridYId:null,locked:false};};
  const n0=node(s,'-A'),n1=node(t,'-B');a.nodes.push(n0,n1);a.walls.push({...meta,id,name:id,levelId:l.id,startNodeId:n0.id,endNodeId:n1.id,thickness:T,heightMode:'fixed',height:3,kind});
 }
 for(const l of p.levels){const k=l.id+'-';
  addWall(l,k+'W0',[0,-T/2],[W,-T/2]);addWall(l,k+'S',[W+T/2,0],[W+T/2,D],'internal');addWall(l,k+'W2',[W,D+T/2],[0,D+T/2]);addWall(l,k+'W3',[-T/2,D],[-T/2,0]);
  addWall(l,k+'V0',[W+T,-T/2],[2*W+T,-T/2]);addWall(l,k+'V1',[2*W+1.5*T,0],[2*W+1.5*T,D]);addWall(l,k+'V2',[2*W+T,D+T/2],[W+T,D+T/2]);
  for(const [i,x] of [[0,0],[1,W+T]])a.rooms.push({...meta,id:k+'R'+i,name:k+'R'+i,levelId:l.id,kind:use,profile:[[x,0],[x+W,0],[x+W,D],[x,D]].map(q=>xy(...q)),holes:[]});
  a.openings.push({...meta,id:k+'DOOR',name:k+'DOOR',wallId:k+'S',kind:'door',anchor:'start',offset:1,width,height:H,sill:0});
 }
 const last=p.levels.at(-1),lastKey=last.id+'-';
 const baseline=normalizeBuildingProject(p);
 addWall(last,lastKey+'OBLIQUE',[2*W+T+3,D+2],[2*W+T+5,D+4]);
 const remote=normalizeBuildingProject(p),rate=value=>({value,source,region:'synthetic',date:'2026-12-27'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
 const options=async m=>{const sha=await hashJSON(m),pairs=[];for(const l of m.levels){const k=l.id+'-',rooms=[];for(const i of [0,1]){
  const pin={expectedProjectSHA256:sha,expectedRevision:m.revision,spaceId:k+'R'+i,selectionSource:source},r=await reviewAuthoredRoomFinishBoundary(m,pin);assert.equal(r.geometricCoverageComplete,true);
  rooms.push({...pin,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.4,clearHeightSource:source,skirtingHeightM:.1,selections:r.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId===k+'S'?[{openingId:k+'DOOR',depthM:{start:.1,end:.1,head:.1,sill:0},source}]:[]})))});
 }pairs.push({openingId:k+'DOOR',rooms});}return {expectedProjectSHA256:sha,expectedRevision:m.revision,pairs};};
 const ref=await measureAuthoredMultilevelFinish(baseline,await options(baseline)),o=await options(remote),before=await measureAuthoredMultilevelFinish(remote,o);
 const perimeter=4*(W+D),sk= (perimeter-2*width)*.1,expected=2*W*D*90+(perimeter*2.5-2*H*width-sk)*10+sk*20+T*(2*H+width)*30;
 near(before.selectedScopeTotal,count*expected);near(before.selectedScopeTotal,ref.selectedScopeTotal);assert.deepEqual(before.lines,ref.lines);
 assert.deepEqual(before.results.at(-1).measurements.map(r=>r.measurementReceipt.excludedSeparatedObliqueWallIds),[[lastKey+'OBLIQUE'],[lastKey+'OBLIQUE']]);
 const pin=await hashJSON(remote),edited=applyAuthoringCommands(remote,[{op:'update',collection:'openings',id:lastKey+'DOOR',changes:{width:width+delta}}],{expectedRevision:remote.revision});assert.equal(await hashJSON(remote),pin);
 await assert.rejects(measureAuthoredMultilevelFinish(edited,o),/stale project/);
 const next=await options(edited),after=await measureAuthoredMultilevelFinish(edited,next),change=delta*(-2*H*10-2*.1*(20-10)+T*30);
 near(after.selectedScopeTotal-before.selectedScopeTotal,change);assert.deepEqual(after.lines.filter(x=>x.levelId!==last.id),before.lines.filter(x=>x.levelId!==last.id));
 const missing=structuredClone(next);missing.pairs.at(-1).rooms[0].ceiling.rate=null;const partial=await measureAuthoredMultilevelFinish(edited,missing);assert.equal(partial.selectedScopeTotal,null);near(after.knownSubtotal-partial.knownSubtotal,W*D*50);
 assert.deepEqual(partial.lines.filter(x=>x.levelId!==last.id),after.lines.filter(x=>x.levelId!==last.id));
 assert.equal(after.wholeProjectBudget,null);assert.equal(after.engineeringApproved,false);
 console.log(JSON.stringify({use,count,W,D,angle,baseline:before.selectedScopeTotal,after:after.selectedScopeTotal,change,missing:partial.knownSubtotal,rooms:after.selectedRooms.length,lines:after.lines.length}));
});
