import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {deliverAuthoredFinishes as deliver,receiveAuthoredFinishes as receive} from '../../dist/core/interiors/authored-finish-delivery.js';
const source='synthetic explicit design and rates',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
for(const c of [{use:'residential',w:3.6,v:4.4,d:4.2,t:.2,delta:.2},{use:'office',w:5.4,v:6.2,d:5.2,t:.24,delta:.4}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.use,floorCount:2,width:28,depth:18,name:'Synthetic '+c.use});
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[],designRuns:[],versions:[],brief:{use:c.use,intent:source,location:'synthetic'},provenance:{kind:'validation-example',reference:source,note:'selected room pairs',geometryReviewed:false}});
 const a=p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]},t=c.t/2,x=[1,1+c.w+c.t,1+c.w+c.v+2*c.t],y=[1,1+c.d+c.t];
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',n=(j,k)=>pre+'N'+j+k,w=j=>pre+'W'+j;
  for(let j=0;j<3;j++)for(let k=0;k<2;k++)a.nodes.push({id:n(j,k),buildingId:l.buildingId,x:x[j],y:y[k]});
  for(const [j,b,e] of [[0,[0,0],[1,0]],[1,[1,0],[2,0]],[2,[2,0],[2,1]],[3,[2,1],[1,1]],[4,[1,1],[0,1]],[5,[0,1],[0,0]],[6,[1,0],[1,1]]])a.walls.push({id:w(j),levelId:l.id,startNodeId:n(...b),endNodeId:n(...e),thickness:c.t,kind:j===6?'internal':'external'});
  a.openings.push({id:pre+'D',wallId:w(6),kind:'door',offset:1,width:.9,height:2.1,sill:0},{id:pre+'WIN',wallId:w(0),kind:'window',offset:1,width:1,height:1,sill:.9});
  for(let j=0;j<2;j++)a.rooms.push({id:pre+'R'+j,levelId:l.id,kind:c.use,profile:[[x[j]+t,y[0]+t],[x[j+1]-t,y[0]+t],[x[j+1]-t,y[1]-t],[x[j]+t,y[1]-t]],holes:[]});
 }
 p=normalizeBuildingProject(p);const original=JSON.stringify(p);
 async function options(model){
  const digest=await hashJSON(model),pairs=[];
  for(const [i,l] of model.levels.entries()){
   const pre='L'+i+'-',rooms=[];
   for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:pre+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.6,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:model.bim.authoring.openings.filter(o=>o.wallId===s.wallId).map(o=>({openingId:o.id,depthM:{start:t,end:t,head:t,sill:o.kind==='window'?t:0},source}))})))});
   }
   pairs.push({openingId:pre+'D',rooms});
  }
  return {expectedProjectSHA256:digest,expectedRevision:model.revision,pairs};
 }
 const o=await options(p),before=await deliver(p,o),next=structuredClone(p);next.bim.authoring.openings.find(o=>o.id==='L1-WIN').width+=c.delta;next.revision++;
 const q=normalizeBuildingProject(next),o2=await options(q),after=await deliver(q,o2);
 assert.equal(before.schedule.selectedRooms.length,4);assert.equal(before.schedule.unselectedRoomIds.length,0);
 assert.ok(before.drawingLinks.rows.every(r=>r.roomRegister));assert.equal(before.schedule.rows.length,56);
 assert.ok(Math.abs(after.schedule.knownSubtotal-before.schedule.knownSubtotal-(-10*c.delta+30*c.t*c.delta))<1e-7);
 assert.deepEqual(before.schedule.rows.filter(r=>r.spaceId.startsWith('L0')),after.schedule.rows.filter(r=>r.spaceId.startsWith('L0')));
 assert.deepEqual(await receive(q,o2,after.files),after.receipt);
 await assert.rejects(deliver(q,o),/stale/);await assert.rejects(receive(q,o2,before.files),/mismatch/);
 const bad=structuredClone(after.files);bad.find(f=>f.name.endsWith('.dxf')).content+='\n';await assert.rejects(receive(q,o2,bad),/replay mismatch/);
 const subset=await deliver(q,{...o2,pairs:[o2.pairs[0]]});assert.equal(subset.schedule.selectedRooms.length,2);assert.equal(subset.schedule.unselectedRoomIds.length,2);assert.equal(subset.schedule.wholeProjectBudget,null);
 assert.equal(JSON.stringify(p),original);
 console.log(JSON.stringify({use:c.use,rooms:4,rows:before.schedule.rows.length,files:after.files.length,delta:after.schedule.knownSubtotal-before.schedule.knownSubtotal,unselected:subset.schedule.unselectedRoomIds.length,negative:3}));
}
