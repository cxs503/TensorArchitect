import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {measureCombinedRoomFinishBudget as measure} from '../../dist/core/cost/combined-room-finish-budget.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`);
const quote=value=>({value,source:'synthetic quote',region:'synthetic',date:'2026-12-11'});
const wall=(id,x1,y1,x2,y2)=>({id,x1,y1,x2,y2,levelId:'L',thickness:.2,height:3});
function fixture(W=6,V=4,D=4,ox=100,oy=200,reverse=false){
 const x=2+W,Y=3+D,X=x+.2+V;
 const p={format:'tensorarchitect-building',schemaVersion:1,units:'m',id:'P',revision:4,buildings:[{id:'B',x:ox,y:oy,width:40,depth:40}],levels:[{id:'L',buildingId:'B',elevation:7,height:3.5}],spaces:[{id:'A',levelId:'L',x:2,y:3,width:W,depth:D},{id:'B2',levelId:'L',x:x+.2,y:3,width:V,depth:D}],walls:[wall('AS',2,2.9,x,2.9),wall('AN',x,Y+.1,2,Y+.1),wall('AW',1.9,Y,1.9,3),reverse?wall('M',x+.1,Y,x+.1,3):wall('M',x+.1,3,x+.1,Y),wall('BS',x+.2,2.9,X,2.9),wall('BN',X,Y+.1,x+.2,Y+.1),wall('BE',X+.1,3,X+.1,Y)],openings:[{id:'door',wallId:'M',kind:'door',offset:reverse?D-2:1,width:1,height:2,sill:0}],bim:{assignments:[]}};
 const face=(offsetM,value)=>({offsetM,elevationSource:'synthetic level',exclusions:[],measurementSource:'synthetic area',finishSource:'synthetic finish',rate:quote(value)});
 const selection=(wallId,side='left')=>({wallId,side,measurementSource:'synthetic wall',rates:{wall:quote(10),skirting:quote(20),reveal:quote(30)},revealDetails:wallId==='M'?[{openingId:'door',source:'synthetic reveal',depthM:{start:.1,end:.1,head:.1,sill:0}}]:[]});
 const room=(spaceId,ids,side)=>({spaceId,floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.4,clearHeightSource:'synthetic target',walls:{selectionSource:'synthetic review',skirtingHeightM:.1,selections:ids.map(id=>selection(id,id==='M'?side:'left'))}});
 const options={expectedRevision:4,currency:'CNY',selections:[room('A',['AS','AN','AW','M'],reverse?'right':'left'),room('B2',['BS','BN','BE','M'],reverse?'left':'right')]};
 return {p,options};
}
const run=async ({p,options})=>measure(p,{...options,expectedProjectSHA256:await hashJSON(p)});
function area(v){const a=v[1].map((x,i)=>x-v[0][i]),b=v[3].map((x,i)=>x-v[0][i]);return Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]);}
test('48 two-room independent area and price references, opposite shared wall sides and translated/reversed geometry',async()=>{
 let maxArea=0,maxPrice=0,maxPatch=0;
 for(let i=0;i<48;i++){const W=6+i*.025,V=4+i*.01,D=4+i*.02,f=fixture(W,V,D,100+i*190,200+i*90,i%2===1),before=JSON.stringify(f),r=await run(f);const P=2*(W+V+2*D),horizontal=(W+V)*D,sk=(P-2)*.1,wall=P*2.5-4-sk;
  for(const [actual,expected] of r.quantities.map((q,j)=>[q.areaM2,[horizontal,horizontal,wall,sk,1][j]])){close(actual,expected);maxArea=Math.max(maxArea,Math.abs(actual-expected));}
  const total=90*horizontal+10*wall+20*sk+30;close(r.selectedScopeTotal,total);maxPrice=Math.max(maxPrice,Math.abs(r.selectedScopeTotal-total));
  for(const room of r.rooms)for(const detail of room.wall.details)for(const patch of detail.patches){const e=Math.abs(area(patch.vertices)-patch.areaM2);close(e,0);maxPatch=Math.max(maxPatch,e);}
  assert.equal(r.wholeProjectBudget,null);assert.equal(r.readyForConstruction,false);assert.equal(JSON.stringify(f),before);
 }
 console.log(JSON.stringify({cases:48,maxAreaM2:maxArea,maxPriceCNY:maxPrice,maxPatchM2:maxPatch}));
});
test('shared reveal positive overlap rejected; zero overlap and explicit disjoint allocations accepted',async()=>{
 const f=fixture();const a=f.options.selections[0].walls.selections.at(-1).revealDetails[0].depthM,b=f.options.selections[1].walls.selections.at(-1).revealDetails[0].depthM;
 a.start=.11;await assert.rejects(run(f),/duplicate opening reveal/);a.start=.06;b.start=.14;const r=await run(f);close(r.quantities[4].areaM2,1);b.end=.11;await assert.rejects(run(f),/duplicate opening reveal/);
});
test('horizontal exclusions, missing rates, lower ceiling and actual JSON save/reopen with stale digest rejection',async()=>{
 const f=fixture(),dir=mkdtempSync(join(tmpdir(),'combined-room-'));try{const file=join(dir,'project.json'),opts=join(dir,'options.json');f.options.selections[0].floor.exclusions=[{id:'H',x:1,y:1,width:1,depth:1,source:'synthetic'}];f.options.selections[0].ceiling.rate=null;writeFileSync(file,JSON.stringify(f.p));writeFileSync(opts,JSON.stringify({...f.options,expectedProjectSHA256:await hashJSON(f.p)}));const old=JSON.parse(readFileSync(opts));const a=await measure(JSON.parse(readFileSync(file)),old);close(a.knownSubtotal,4524-40-24*50);assert.equal(a.selectedScopeTotal,null);assert.equal(a.unpriced.length,1);assert.equal(a.unpriced[0].role,'ceiling');f.p.openings[0].width=1.5;writeFileSync(file,JSON.stringify(f.p));f.p=JSON.parse(readFileSync(file));await assert.rejects(measure(f.p,old),/stale/);f.options.selections[0].ceiling.offsetM=2.3;const b=await run(f);close(b.rooms[0].wall.grossFaceM2-a.rooms[0].wall.grossFaceM2,-4);close(b.rooms[0].wall.openingDeductionM2-a.rooms[0].wall.openingDeductionM2,1);assert.equal(b.rooms[0].horizontal.heightStatus,'below-target');assert.notEqual(a.projectSHA256,b.projectSHA256);assert.notEqual(a.optionsSHA256,b.optionsSHA256);}finally{rmSync(dir,{recursive:true,force:true});}
});
test('reject invalid selection, overlapping rooms, missing side, unsupported fields, level mismatch, and stale revision',async()=>{
 const mutations=[f=>f.options.selections.push(f.options.selections[0]),f=>f.p.spaces[1].x=7,f=>f.options.selections[0].walls.selections.pop(),f=>f.options.selections[0].walls.bottomM=0,f=>f.options.selections[0].floor.rate={value:2},f=>f.options.selections[0].ceiling.offsetM=3.2,f=>{f.p.levels.push({...f.p.levels[0],id:'L2',elevation:11});f.p.spaces[1].levelId='L2';},f=>f.options.expectedRevision=3,f=>f.options.selections=[]];for(const mutate of mutations){const f=fixture();mutate(f);await assert.rejects(run(f));}
});
