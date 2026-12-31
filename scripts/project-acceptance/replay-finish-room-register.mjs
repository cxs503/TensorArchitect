import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {createBimDrawingSet} from '../../dist/core/bim-drawings.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {measureAuthoredMultilevelFinish as measure} from '../../dist/core/interiors/authored-multilevel-finish.js';
import {buildFinishDrawingLinks as link} from '../../dist/core/interiors/finish-drawing-links.js';
const source='independent synthetic geometry and rates',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]}),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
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
 async function run(model){
  const digest=await hashJSON(model),pairs=[];
  for(const [i,l] of model.levels.entries()){
   const pre='L'+i+'-',rooms=[];
   for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:pre+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.6,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:model.bim.authoring.openings.filter(o=>o.wallId===s.wallId).map(o=>({openingId:o.id,depthM:{start:t,end:t,head:t,sill:o.kind==='window'?t:0},source}))})))});
   }
   pairs.push({openingId:pre+'D',rooms});
  }
  const result=await measure(model,{expectedProjectSHA256:digest,expectedRevision:model.revision,pairs});
  // Adapt actual measured rows to the existing finish schedule link contract.
  // Not a reviewed-CAD source admission: identities are from this authored model.
  const schedule={...result,sourceBindingsSHA256:await hashJSON(model.bim.authoring),rows:result.lines.map((r,index)=>({...r,index,sourceObjectIds:[r.spaceId,...(r.wallId?[r.wallId,...model.bim.authoring.openings.filter(o=>o.wallId===r.wallId).map(o=>o.id)]:[])]}))};
  const set=createBimDrawingSet(model,{allowEmptyViews:true}),file=set.files.find(f=>f.name==='BIM-drawings-index.json');
  const links=link(schedule,set.index,await sha256(file.content));
  return {schedule,set,links};
 }
 const before=await run(p),next=structuredClone(p);next.bim.authoring.openings.find(o=>o.id==='L1-WIN').width+=c.delta;next.revision++;
 const after=await run(normalizeBuildingProject(next));
 for(const q of [before,after]){
  assert.equal(q.links.rows.length,q.schedule.rows.length);
  for(const r of q.links.rows){
   const expected=r.spaceId.endsWith('R0')?c.w*c.d:c.v*c.d;
   assert.ok(r.roomRegister,'explicit model-linked room register required');
   near(r.roomRegister.modelNetProfileAreaM2,expected);
   assert.equal(r.roomRegister.number,r.spaceId.endsWith('R0')?1:2);
   assert.equal(r.roomRegister.levelId,r.levelId);
   assert.ok(q.set.files.some(f=>f.name===r.roomRegister.dxf));
   assert.ok(r.objects.find(o=>o.objectId===r.spaceId).views.some(v=>v.sheetId===r.roomRegister.sheetId));
  }
 }
 near(after.schedule.knownSubtotal-before.schedule.knownSubtotal,-10*c.delta+30*2*t*c.delta);
 assert.deepEqual(before.links.rows.map(r=>r.roomRegister),after.links.rows.map(r=>r.roomRegister));
 assert.deepEqual(before.schedule.rows.filter(r=>r.spaceId.startsWith('L0')),after.schedule.rows.filter(r=>r.spaceId.startsWith('L0')));
 assert.equal(JSON.stringify(p),original);
 const digest=await hashJSON(after.set.index);
 assert.throws(()=>link(after.schedule,before.set.index,digest),/revision mismatch/);
 const mutate=f=>{const index=structuredClone(after.set.index);f(index,index.sheets.find(s=>s.view.kind==='room-plan'));return index;};
 for(const [f,pattern] of [[(i,s)=>s.roomRegister.revision--,/revision or level/],[(i,s)=>s.roomRegister.rows[0].objectId='foreign',/Invalid room register row/],[(i,s)=>{s.roomRegister.rows.pop();},/coverage mismatch/],[(i,s)=>{i.sheets.push({...structuredClone(s),id:s.id+'-dup',svg:'dup.svg',dxf:'dup.dxf'});},/Ambiguous room register/],[(i,s)=>{i.sheets[0].dxf=s.dxf;},/Duplicate drawing file/]])assert.throws(()=>link(after.schedule,mutate(f),digest),pattern);
 const missing=mutate((i)=>{i.sheets=i.sheets.filter(s=>s.view.kind!=='room-plan');});
 assert.ok(link(after.schedule,missing,digest).rows.every(r=>r.roomRegister===null));
 console.log(JSON.stringify({use:c.use,rooms:4,rows:after.links.rows.length,roomIndexSheets:after.set.index.sheets.filter(s=>s.view.kind==='room-plan').length,delta:after.schedule.knownSubtotal-before.schedule.knownSubtotal,negative:6,missingRegisterExplicit:true}));
}
