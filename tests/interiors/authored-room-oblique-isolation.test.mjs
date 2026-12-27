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
 const sha=await hashJSON(remote),edited=applyAuthoringCommands(remote,[{op:'update',collection:'openings',id:'WIN',changes:{width:width+delta}}],{expectedRevision:remote.revision});assert.equal(await hashJSON(remote),sha);
 const updatedOptions=await options(edited),after=await measureAuthoredCombinedRoomFinishBudget(edited,updatedOptions),area=(r,role)=>r.quantities.find(x=>x.role===role).areaM2;
 near(area(after,'floor'),W*D);near(area(after,'wall')-area(before,'wall'),-H*delta);near(area(after,'reveal')-area(before,'reveal'),.2*delta);near(after.knownSubtotal-before.knownSubtotal,delta*(-H*10+.2*30));
 await assert.rejects(measureAuthoredCombinedRoomFinishBudget(edited,o),/stale source/);
 const missing=structuredClone(updatedOptions);missing.floor.rate=null;const partial=await measureAuthoredCombinedRoomFinishBudget(edited,missing);assert.equal(partial.selectedScopeTotal,null);near(after.knownSubtotal-partial.knownSubtotal,W*D*40);
 for(const coords of [[[W+.05,D/2],[W+1,D/2+1]],[[W-1,D/2],[W+1,D/2+1]]]){const bad=withWall(coords);await assert.rejects(reviewAuthoredRoomFinishBoundary(bad,await pin(bad)),/nonorthogonal wall.*OBLIQUE/);}
 assert.equal(after.engineeringApproved,false);assert.equal(after.wholeProjectBudget,null);
 console.log(JSON.stringify({name,excluded:after.measurementReceipt.excludedSeparatedObliqueWallIds,netAreaM2:W*D,costDelta:after.knownSubtotal-before.knownSubtotal,missingRateIsolated:true,nearRejections:2}));
});
