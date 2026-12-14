import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {hashJSON} from '../../dist/core/production-data.js';
import {applyBimCommands} from '../../dist/core/bim-model.js';
import {reviewAuthoredRoomFinishBoundary as review,measureAuthoredCombinedRoomFinishBudget as measure} from '../../dist/core/interiors/authored-room-finish-bridge.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const source='public synthetic reviewed test';
const rate=value=>({value,source,region:'synthetic',date:'2026-12-12'});
const hole=(id,x,y,width,depth)=>({id,x,y,width,depth,source});
const face=(offsetM,value,exclusions)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions});
async function setup(p,spaceId='R0',top=2.5){
 const o={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId,selectionSource:source};const b=await review(p,o);
 return {...o,currency:'CNY',floor:face(0,40,[hole('F',.5,.5,2,1)]),ceiling:face(top,50,[hole('C',2,2,1,1)]),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'SHARED-D',depthM:{start:.08,end:.08,head:.08,sill:0},source}]:[]})))};
}
const evidence=[];
for(const name of ['orthogonal','rotated']){
 const original=JSON.parse(fs.readFileSync(new URL(`./fixtures/authored-room-finish/${name}.json`,import.meta.url),'utf8'));
 const typ=original.bim.types.find(t=>t.id==='DOOR');const edited=applyBimCommands(original,[{op:'update',collection:'types',id:'DOOR',changes:{parameters:{...typ.parameters,width:1.3}}}],{expectedRevision:original.revision});
 for(const p of [original,edited])for(const spaceId of ['R0','R1'])for(const top of [2.5,2.4])test(`${name} rev${p.revision} ${spaceId} top ${top}`,async()=>{
  const o=await setup(p,spaceId,top),before=JSON.stringify(p),r=await measure(p,o),q=r.rooms[0],w=p.bim.types.find(t=>t.id==='DOOR').parameters.width;
  const sk=(16-w)*.1,wall=16*top-2.1*w-sk,reveal=.08*(4.2+w),total=14*40+15*50+wall*10+sk*20+reveal*30;
  for(const [a,b] of r.quantities.map((q,i)=>[q.areaM2,[14,15,wall,sk,reveal][i]]))near(a,b);
  near(r.selectedScopeTotal,total);near(q.horizontal.clearHeightM,top);near(q.wall.grossFaceM2,16*top);near(q.wall.openingDeductionM2,2.1*w);
  assert.equal(r.heightAndPriceGatedSelectedScopeTotal===null,top<2.45);assert.equal(r.heightStatus,top>2.45?'above-target':'below-target');
  assert.equal(r.projectSHA256,o.expectedProjectSHA256);assert.equal(q.wall.projectSHA256,r.projectSHA256);assert.equal(r.optionsSHA256,await hashJSON(o));assert.equal(r.engineeringApproved,false);assert.equal(r.wholeProjectBudget,null);assert.equal(JSON.stringify(p),before);assert.equal(r.unselectedAuthoredRooms.length,1);
  evidence.push({name,p,options:o,result:r});
 });
 test(`${name} invalid geometry, missing rates, stale input and snapshot`,async()=>{
  const p=structuredClone(original),o=await setup(p),expected=await measure(p,o);
  const missing=structuredClone(o);missing.ceiling.rate=null;const m=await measure(p,missing);assert.equal(m.selectedScopeTotal,null);assert.equal(m.heightAndPriceGatedSelectedScopeTotal,null);near(m.knownSubtotal,expected.knownSubtotal-750);
  const eq=structuredClone(o);eq.requiredClearHeightM=2.5;const e=await measure(p,eq);assert.equal(e.heightStatus,'boundary-review');assert.equal(e.heightAndPriceGatedSelectedScopeTotal,null);
  const high=structuredClone(o);high.ceiling.offsetM=3.5;await assert.rejects(measure(p,high),/above authored clear height/);
  const invalid=structuredClone(o);invalid.floor.exclusions=[hole('edge',0,1,1,1)];await assert.rejects(measure(p,invalid),/strictly inside/);
  const overlap=structuredClone(p);overlap.bim.authoring.rooms.find(r=>r.id==='R1').profile=structuredClone(overlap.bim.authoring.rooms.find(r=>r.id==='R0').profile);await assert.rejects(measure(overlap,{...o,expectedProjectSHA256:await hashJSON(overlap)}),/potential authored room overlap/);
  const pending=measure(p,o);p.bim.types.find(t=>t.id==='DOOR').parameters.width=1.3;o.floor.rate.value=0;assert.deepEqual(await pending,expected);await assert.rejects(measure(p,o),/stale/);
 });
}
test.after(()=>{if(process.env.FINISH_EVIDENCE)fs.writeFileSync(process.env.FINISH_EVIDENCE,JSON.stringify(evidence,null,2));});
