import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {measureRoomWallFinishBudget as measure} from '../../dist/core/cost/room-wall-finish-budget.js';
const close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`);
const wall=(id,x1,y1,x2,y2)=>({id,x1,y1,x2,y2,levelId:'L',thickness:.2,height:3});
const quote=value=>({value,source:'synthetic quote',region:'synthetic',date:'2026-12-11'});
const fixture=(W=6,D=4,reverse=false,ox=100,oy=200)=>({format:'tensorarchitect-building',schemaVersion:1,units:'m',id:'P',revision:4,buildings:[{id:'B',x:ox,y:oy,width:40,depth:40}],levels:[{id:'L',buildingId:'B',elevation:7,height:3.5}],spaces:[{id:'R',levelId:'L',x:2,y:3,width:W,depth:D}],walls:[reverse?wall('S',3+W,2.9,1,2.9):wall('S',1,2.9,3+W,2.9),wall('N',2+W,3+D+.1,2,3+D+.1),wall('W',1.9,3+D,1.9,3),wall('E',2+W+.1,3,2+W+.1,3+D)],openings:[{id:'door',wallId:'S',kind:'door',offset:reverse?W-.4:1.4,width:1,height:2,sill:0},{id:'win',wallId:'S',kind:'window',offset:reverse?.7:W+.1,width:1.2,height:1,sill:1}],bim:{assignments:[]}});
const opts=async (p,reverse=false)=>({expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId:'R',selectionSource:'synthetic room review',currency:'CNY',bottomM:0,topM:2.5,skirtingHeightM:.1,selections:p.walls.map(w=>({wallId:w.id,side:w.id==='S'&&reverse?'right':'left',measurementSource:'explicit synthetic finishes',rates:{wall:quote(10),skirting:quote(20),reveal:quote(30)},revealDetails:w.id==='S'?p.openings.map(o=>({openingId:o.id,depthM:{start:.1,end:.1,head:.1,sill:o.kind==='door'?0:.1},source:'synthetic reveal'})):[]}))});
// Cross product of independent 3D patch edges, not the reported area or interval formula.
function polygonArea(v){const a=v[1].map((x,i)=>x-v[0][i]),b=v[3].map((x,i)=>x-v[0][i]);return Math.hypot(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]);}
test('40 independent analytic translated forward/reverse rooms, partial host/window, patch geometry and prices',async()=>{
 let maxAreaError=0,maxPatchError=0,maxPriceError=0;
 for(let i=0;i<40;i++){const W=6+i*.025,D=4+i*.01,reverse=i%2===1,p=fixture(W,D,reverse,100+i*200,200+i*100),o=await opts(p,reverse),before=JSON.stringify(p),r=await measure(p,o),P=2*(W+D);
  // Door wholly within room (1*2); window projects 0.9m into room; one jamb outside room.
  const deduction=2+.9,skirting=(P-1)*.1,wallArea=P*2.5-deduction-skirting,reveal=(2*2+1)*.1+(1+2*.9)*.1;
  for(const [actual,expected] of [[r.grossFaceM2,P*2.5],[r.openingDeductionM2,deduction],[r.netFaceM2,P*2.5-deduction],[r.quantities[0].areaM2,wallArea],[r.quantities[1].areaM2,skirting],[r.quantities[2].areaM2,reveal]]){close(actual,expected);maxAreaError=Math.max(maxAreaError,Math.abs(actual-expected));}
  const cost=10*wallArea+20*skirting+30*reveal;close(r.selectedRoomWallScopeTotal,cost);maxPriceError=Math.max(maxPriceError,Math.abs(r.selectedRoomWallScopeTotal-cost));
  for(const d of r.details)for(const patch of d.patches){const err=Math.abs(polygonArea(patch.vertices)-patch.areaM2);close(err,0);maxPatchError=Math.max(maxPatchError,err);}
  assert.equal(r.details.length,4);assert.equal(r.wholeProjectBudget,null);assert.equal(r.engineeringApproved,false);assert.equal(JSON.stringify(p),before);
 }
 console.log(JSON.stringify({analyticCases:40,maxAreaErrorM2:maxAreaError,maxPatchAreaErrorM2:maxPatchError,maxPriceErrorCNY:maxPriceError}));
});
test('unknown price retained; edit/save/reopen and same-revision stale digest rejection',async()=>{const dir=mkdtempSync(join(tmpdir(),'room-wall-finish-'));try{const p=fixture(),o=await opts(p),f=join(dir,'project.json');o.selections[0].rates.wall=null;writeFileSync(f,JSON.stringify(p));const a=await measure(JSON.parse(readFileSync(f,'utf8')),o);assert.equal(a.selectedRoomWallScopeTotal,null);assert.equal(a.unpriced.length,1);assert.ok(a.knownSubtotal>0);p.openings[0].width=1.5;writeFileSync(f,JSON.stringify(p));const q=JSON.parse(readFileSync(f,'utf8'));await assert.rejects(measure(q,o),/stale/);const b=await measure(q,await opts(q));close(b.openingDeductionM2-a.openingDeductionM2,1);close(b.netFaceM2-a.netFaceM2,-1);assert.notEqual(a.projectSHA256,b.projectSHA256);}finally{rmSync(dir,{recursive:true,force:true});}});
test('reject missing or duplicate side, unselected side, incomplete coverage, ambiguous endpoint reveal, bad height and missing detail',async()=>{
 const cases=[(p,o)=>o.selections.pop(),(p,o)=>o.selections.push(o.selections[0]),(p,o)=>o.selections[0].side='right',(p,o)=>p.walls.pop(),(p,o)=>p.walls.push({...p.walls[1],id:'duplicate'}),(p,o)=>p.openings[0].offset=1,(p,o)=>o.topM=4,(p,o)=>o.selections[0].revealDetails.pop(),(p,o)=>o.selections.push({...o.selections[0],wallId:'other'}),(p,o)=>o.selections[0].rates.wall={value:1},(p,o)=>p.units='mm'];
 for(const mutate of cases){const p=fixture(),o=await opts(p);mutate(p,o);o.expectedProjectSHA256=await hashJSON(p);await assert.rejects(measure(p,o));}
});
test('split room edge and nonzero vertical band do not double-count or price exterior substrate',async()=>{
 const p=fixture();p.walls[1].x2=5;p.walls.push(wall('N2',5,7.1,2,7.1));const o=await opts(p);o.bottomM=.5;o.topM=2.5;o.skirtingHeightM=0;
 const r=await measure(p,o);assert.equal(r.details.length,5);close(r.grossFaceM2,40);close(r.openingDeductionM2,1.5+.9);close(r.netFaceM2,37.6);close(r.quantities[1].areaM2,0);close(r.quantities[2].areaM2,.4+.28);close(r.selectedRoomWallScopeTotal,37.6*10+.68*30);
 const n=r.details.filter(d=>d.edge==='north');close(n[0].grossFaceM2+n[1].grossFaceM2,12);
});

import './combined-room-finish-budget.test.mjs';
