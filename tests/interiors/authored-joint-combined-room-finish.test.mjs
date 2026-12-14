import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {hashJSON} from '../../dist/core/production-data.js';
import {applyBimCommands} from '../../dist/core/bim-model.js';
import {reviewAuthoredRoomFinishBoundary as review,measureAuthoredJointCombinedRoomFinishBudget as measure} from '../../dist/core/interiors/authored-room-finish-bridge.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const source='public synthetic selected surfaces and rates';
const rate=value=>({value,source,region:'synthetic',date:'2026-12-13'});
const face=(offsetM,value,exclusions)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions});
const hole=(id,x,y,width,depth)=>({id,x,y,width,depth,source});
async function setup(p,depths=[.1,.1],tops=[2.5,2.5]){
 const rooms=[];
 for(const [i,spaceId] of ['R0','R1'].entries()){
  const o={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId,selectionSource:source};
  const b=await review(p,o),depth=depths[i];
  rooms.push({...o,currency:'CNY',floor:face(0,40,[hole('F',.5,.5,2,1)]),ceiling:face(tops[i],50,[hole('C',2,2,1,1)]),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='SHARED'?[{openingId:'SHARED-D',depthM:{start:depth,end:depth,head:depth,sill:0},source}]:[]})))});
 }
 return {openingId:'SHARED-D',rooms};
}
const evidence=[];
for(const name of ['orthogonal','rotated']){
 const orig=JSON.parse(fs.readFileSync(new URL(`./fixtures/authored-room-finish/${name}.json`,import.meta.url),'utf8'));
 const typ=orig.bim.types.find(t=>t.id==='DOOR');const edited=applyBimCommands(orig,[{op:'update',collection:'types',id:'DOOR',changes:{parameters:{...typ.parameters,width:1.3}}}],{expectedRevision:orig.revision});
 for(const p of [orig,edited]){
  const w=p.bim.types.find(t=>t.id==='DOOR').parameters.width;
  for(const [depths,tops] of [[[.08,.08],[2.5,2.5]],[[.1,.1],[2.5,2.5]],[[.12,.12],[2.5,2.5]],[[.08,.12],[2.5,2.5]],[[.1,.1],[2.5,2.4]]])test(`${name} rev${p.revision} depth ${depths} top ${tops}`,async()=>{
   const o=await setup(p,depths,tops),before=JSON.stringify(p),r=await measure(p,o),L=4.2+w;
   const sk=2*(16-w)*.1,wall=16*(tops[0]+tops[1])-2*2.1*w-sk,reveal=(depths[0]+depths[1])*L;
   const qty=[28,30,wall,sk,reveal],total=28*40+30*50+wall*10+sk*20+reveal*30;
   r.quantities.forEach((q,i)=>near(q.areaM2,qty[i]));near(r.knownSubtotal,total);
   near(r.sharedDoor.stats.reduce((v,s)=>v+s.unassignedM2,0),Math.max(0,.2-depths[0]-depths[1])*L);
   near(r.sharedDoor.stats.reduce((v,s)=>v+s.overlapM2,0),Math.max(0,depths[0]+depths[1]-.2)*L);
   const closed=Math.abs(depths[0]+depths[1]-.2)<1e-8,height=tops.every(x=>x>2.45);
   assert.equal(r.coverageComplete,closed);assert.equal(r.heightComplete,height);assert.equal(r.priceComplete,true);
   if(closed&&height)near(r.coordinatedSelectedScopeTotal,total);else assert.equal(r.coordinatedSelectedScopeTotal,null);
   assert.equal(r.lines.length,r.measurements.reduce((v,m)=>v+m.lines.length,0));assert.equal(r.projectSHA256,await hashJSON(p));assert.equal(r.optionsSHA256,await hashJSON(o));assert.equal(r.wholeProjectBudget,null);assert.equal(r.engineeringApproved,false);assert.equal(JSON.stringify(p),before);
   evidence.push({name,p,options:o,depths,tops,result:r});
  });
  for(const variant of ['missing-ceiling','missing-wall','zero-quantity-unquoted','explicit-zero-and-asymmetric-rates','height-equal','height-boundary-band','height-above-band'])test(`${name} rev${p.revision} receipt ${variant}`,async()=>{
   const o=await setup(p),base=await measure(p,o),room=o.rooms[0],wall=room.selections.find(s=>s.wallId==='R0-W0');let expected=base.knownSubtotal,missing=0,height=true;
   if(variant==='missing-ceiling'){room.ceiling.rate=null;expected-=750;missing=1;}
   if(variant==='missing-wall'){wall.rates.wall=null;expected-=96;missing=1;}
   if(variant==='zero-quantity-unquoted'){wall.rates.reveal=null;}
   if(variant==='explicit-zero-and-asymmetric-rates'){o.rooms[1].floor.rate=rate(0);o.rooms[1].selections.find(s=>s.wallId==='SHARED').rates.reveal=rate(45);expected-=560;expected+=.1*(4.2+w)*15;}
   if(variant==='height-equal'){room.requiredClearHeightM=2.5;height=false;}
   if(variant==='height-boundary-band'){room.requiredClearHeightM=2.5-.5e-9;height=false;}
   if(variant==='height-above-band'){room.requiredClearHeightM=2.5-2e-9;}
   const r=await measure(p,o);near(r.knownSubtotal,expected);assert.equal(r.unpriced.length,missing);assert.equal(r.priceComplete,missing===0);assert.equal(r.heightComplete,height);assert.equal(r.coverageComplete,true);
   if(height&&!missing)near(r.coordinatedSelectedScopeTotal,expected);else assert.equal(r.coordinatedSelectedScopeTotal,null);
   if(variant==='zero-quantity-unquoted'){const row=r.lines.find(l=>l.spaceId==='R0'&&l.wallId==='R0-W0'&&l.role==='reveal');assert.equal(row.areaM2,0);assert.equal(row.rate,null);assert.equal(row.amount,0);}
   evidence.push({name: name+'-'+variant,p,options:o,depths:[.1,.1],tops:[2.5,2.5],result:r,variant});
  });
  test(`${name} rev${p.revision} price/height/identity/snapshot`,async()=>{
   const o=await setup(p),base=await measure(p,o),missing=structuredClone(o);missing.rooms[0].ceiling.rate=null;const a=await measure(p,missing);assert.equal(a.priceComplete,false);assert.equal(a.coordinatedSelectedScopeTotal,null);near(a.knownSubtotal,base.knownSubtotal-750);
   const eq=structuredClone(o);eq.rooms[0].requiredClearHeightM=2.5;assert.equal((await measure(p,eq)).coordinatedSelectedScopeTotal,null);
   const stale=structuredClone(o);stale.rooms[1].expectedRevision=-1;await assert.rejects(measure(p,stale),/stale/);
   const dup=structuredClone(o);dup.rooms[1]=dup.rooms[0];await assert.rejects(measure(p,dup),/distinct/);
   const currency=structuredClone(o);currency.rooms[1].currency='USD';await assert.rejects(measure(p,currency),/currency/);
   await assert.rejects(measure(p,{...o,openingId:'absent'}),/shared door/);
   const pp=structuredClone(p),oo=structuredClone(o),pending=measure(pp,oo);pp.bim.types.find(t=>t.id==='DOOR').parameters.width=1.4;oo.rooms[1].floor.rate.value=0;assert.deepEqual(await pending,base);
  });
 }
}
test.after(()=>{if(process.env.FINISH_EVIDENCE)fs.writeFileSync(process.env.FINISH_EVIDENCE,JSON.stringify(evidence,null,2));});
