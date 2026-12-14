import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review,measureAuthoredSharedDoorFinishBudget as joint} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {applyBimCommands} from '../../dist/core/bim-model.js';
const rate=value=>({value,source:'synthetic test rate',region:'synthetic',date:'2026-12-12'});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
async function setup(p,depths){const rooms=[];for(const [i,spaceId] of ['R0','R1'].entries()){const o={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId,selectionSource:'synthetic reviewed room'};const b=await review(p,o);const depth=depths[i];rooms.push({...o,currency:'CNY',bottomM:0,topM:2.5,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:'synthetic reviewed selection',rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'SHARED-D',depthM:{start:depth,end:depth,head:depth,sill:0},source:'synthetic explicitly selected depth'}]:[]})))});}return {openingId:'SHARED-D',rooms};}
const evidence=[];
for(const name of ['orthogonal','rotated']){
 const orig=JSON.parse(fs.readFileSync(new URL(`./fixtures/authored-room-finish/${name}.json`,import.meta.url),'utf8'));
 const typ=orig.bim.types.find(t=>t.id==='DOOR');
 const changed=applyBimCommands(orig,[{op:'update',collection:'types',id:'DOOR',changes:{parameters:{...typ.parameters,width:1.3}}}],{expectedRevision:orig.revision});
 for(const p of [orig,changed]){
  const width=p.bim.types.find(t=>t.id==='DOOR').parameters.width;
  for(const depths of [[.08,.08],[.1,.1],[.12,.12],[.08,.12]])test(`${name} rev${p.revision} depths ${depths}`,async()=>{
   const options=await setup(p,depths),r=await joint(p,options),L=4.2+width;
   near(r.stats.reduce((a,s)=>a+s.totalM2,0),.2*L);near(r.stats.reduce((a,s)=>a+s.unassignedM2,0),Math.max(0,.2-depths[0]-depths[1])*L);near(r.stats.reduce((a,s)=>a+s.overlapM2,0),Math.max(0,depths[0]+depths[1]-.2)*L);
   const complete=Math.abs(depths[0]+depths[1]-.2)<1e-8;assert.equal(r.coverageComplete,complete);assert.equal(r.coordinatedSelectedScopeTotal===null,!complete);near(r.selectedRoomSubtotal,2*((40-2.1*width-(16-width)*.1)*10+(16-width)*.1*20)+(depths[0]+depths[1])*L*30);
   assert.equal(r.engineeringApproved,false);assert.equal(r.wholeProjectBudget,null);assert.equal(r.projectSHA256,await hashJSON(p));evidence.push({name,p,depths,result:r});
  });
  test(`${name} rev${p.revision} unpriced/negative/snapshot`,async()=>{const options=await setup(p,[.1,.1]);const unknown=structuredClone(options);unknown.rooms[0].selections.find(s=>s.wallId==='SHARED').rates.reveal=null;const ur=await joint(p,unknown);assert.equal(ur.coverageComplete,true);assert.equal(ur.coordinatedSelectedScopeTotal,null);assert.equal(ur.selectedScopePriceComplete,false);
   const dup=structuredClone(options);dup.rooms[1]=dup.rooms[0];await assert.rejects(joint(p,dup),/distinct/);const stale=structuredClone(options);stale.rooms[1].expectedRevision=-1;await assert.rejects(joint(p,stale),/stale/);const currency=structuredClone(options);currency.rooms[1].currency='USD';await assert.rejects(joint(p,currency),/currency/);await assert.rejects(joint(p,{...options,openingId:'absent'}),/shared door/);
   const zero=structuredClone(options);zero.rooms[0].selections.find(s=>s.wallId==='SHARED').revealDetails[0].depthM.start=0;await assert.rejects(joint(p,zero),/three explicit/);
   const pp=structuredClone(p),oo=structuredClone(options),expected=await joint(pp,oo),pending=joint(pp,oo);pp.bim.types.find(t=>t.id==='DOOR').parameters.width=1.4;oo.rooms[1].selections.find(s=>s.wallId==='SHARED').revealDetails[0].depthM.head=.08;assert.deepEqual(await pending,expected);
  });
 }
}
test.after(()=>{if(process.env.FINISH_EVIDENCE)fs.writeFileSync(process.env.FINISH_EVIDENCE,JSON.stringify(evidence,null,2));});
