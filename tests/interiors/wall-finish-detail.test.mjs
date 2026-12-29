import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {measureWallFinishDetail as measure} from '../../dist/core/interiors/wall-finish-detail.js';
const source='public synthetic fixture',close=(a,b)=>assert.ok(Math.abs(a-b)<=1e-9,`${a} != ${b}`);
const quote=value=>({value,source,region:'synthetic region',date:'2026-12-10'});
function fixture(){return {format:'tensorarchitect-building',schemaVersion:1,units:'m',id:'P',revision:4,buildings:[{id:'B',x:12,y:30}],levels:[{id:'L',buildingId:'B',elevation:7}],walls:[{id:'W',levelId:'L',x1:2,y1:3,x2:8,y2:3,height:3,thickness:.2}],openings:[{id:'D',wallId:'W',kind:'door',offset:1,width:1,sill:0,height:2},{id:'F',wallId:'W',kind:'window',offset:3,width:2,sill:1,height:1}]};}
const detail=(openingId,depthM)=>({openingId,depthM,source});
function config(){return {wallId:'W',side:'left',expectedRevision:4,sourceProjectKey:'synthetic-current-key',bottomM:0,topM:2.8,skirtingHeightM:.1,measurementSource:source,revealDetails:[detail('D',{start:.08,end:.08,head:.08,sill:0}),detail('F',{start:.06,end:.06,head:.06,sill:.06})],currency:'CNY',rates:{wall:quote(50),skirting:quote(100),reveal:null}};}
const row=(r,role)=>r.quantities.find(q=>q.role===role);
function checkGeometry(r){for(const p of r.patches){const [a,b,c,d]=p.vertices,sub=(x,y)=>x.map((v,i)=>v-y[i]),u=sub(b,a),v=sub(d,a),cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];close(Math.hypot(...cross),p.areaM2);c.forEach((x,i)=>close(x,b[i]+d[i]-a[i]));}}
test('hand-calculated one-sided finish: no skirting/face double count; returns and world polygons',()=>{const p=fixture(),before=JSON.stringify(p),r=measure(p,config());close(r.grossFaceM2,16.8);close(r.openingDeductionM2,4);close(r.netFaceM2,12.8);close(row(r,'wall').areaM2,12.3);close(row(r,'skirting').areaM2,.5);close(r.skirtingFullHeightLengthM,5);close(row(r,'reveal').areaM2,5*.08+6*.06);close(r.budget.knownSubtotal,665);assert.equal(r.budget.total,null);assert.deepEqual(r.budget.unknownRoles,['reveal']);assert.equal(JSON.stringify(p),before);checkGeometry(r);const jamb=r.patches.find(p=>p.openingId==='D'&&p.edge==='start');assert.deepEqual(jamb.vertices[0],[15,33.1,7]);close(jamb.vertices[1][1],33.02);assert.equal(r.projectRevision,4);assert.equal(r.sourceProjectKey,'synthetic-current-key');});
test('reversed directed wall, right side and world offsets; fully explicit pricing',()=>{const p=fixture();p.walls[0].x1=8;p.walls[0].x2=2;p.openings[0].offset=4;p.openings[1].offset=1;const o=config();o.side='right';o.rates.reveal=quote(200);const r=measure(p,o);close(r.budget.total,817);close(row(r,'reveal').areaM2,.76);const jamb=r.patches.find(p=>p.openingId==='D'&&p.edge==='start');assert.deepEqual(jamb.vertices[0],[16,33.1,7]);close(jamb.vertices[1][1],33.02);checkGeometry(r);});
test('clipped band and jambs; partial-height skirting length deliberately unknown',()=>{const p=fixture(),o=config();p.openings[1].sill=.05;p.openings[1].height=1;o.skirtingHeightM=.1;const r=measure(p,o);close(row(r,'skirting').areaM2,.4);assert.equal(r.partialSkirting,true);assert.equal(r.skirtingFullHeightLengthM,null);checkGeometry(r);o.bottomM=.5;o.topM=1.5;o.skirtingHeightM=0;o.revealDetails[0].depthM.head=0;o.revealDetails[1].depthM.sill=0;const clipped=measure(p,o);close(clipped.openingDeductionM2,1+2*.55);close(row(clipped,'reveal').areaM2,2*.08+2*.55*.06+2*.06);checkGeometry(clipped);});
test('actual JSON edit, save, reopen; stale revision fails; changed geometry and quantities',()=>{const dir=mkdtempSync(join(tmpdir(),'ta-finish-'));try{const path=join(dir,'project.json'),p=fixture(),o=config();writeFileSync(path,JSON.stringify(p));const old=measure(JSON.parse(readFileSync(path,'utf8')),o);p.revision=5;p.openings[0].width=1.5;writeFileSync(path,JSON.stringify(p));const saved=JSON.parse(readFileSync(path,'utf8'));assert.throws(()=>measure(saved,o),/stale/);const next=measure(saved,{...o,expectedRevision:5,sourceProjectKey:'synthetic-edited-key'});close(old.netFaceM2-next.netFaceM2,1);close(next.skirtingFullHeightLengthM,4.5);close(row(next,'reveal').areaM2-row(old,'reveal').areaM2,.04);checkGeometry(next);}finally{rmSync(dir,{recursive:true,force:true});}});
test('reject missing or duplicated reveal, impossible depth, door threshold, and boundary return',()=>{for(const mutate of [o=>o.revealDetails.pop(),o=>o.revealDetails[1]=o.revealDetails[0],o=>delete o.revealDetails[0].depthM.end,o=>o.revealDetails[0].depthM.start=.201,o=>o.revealDetails[0].depthM.sill=.01,o=>o.revealDetails[0].depthM.head=NaN,o=>o.topM=2]){const o=config();mutate(o);assert.throws(()=>measure(fixture(),o));}const p=fixture();p.openings[0].offset=0;assert.throws(()=>measure(p,config()),/absent wall end/);});
test('reject overlapping/touching openings, unhandled units and geometry, invalid quote or demolished host',()=>{for(const mutate of [p=>p.openings[1].offset=1.5,p=>p.openings[1].offset=2,p=>p.openings[1].width=9,p=>p.walls[0].y2=4,p=>p.units='mm',p=>{p.schemaVersion=2;p.bim={assignments:[{objectId:'W',phase:'demolished'}]};}]){const p=fixture();mutate(p);assert.throws(()=>measure(p,config()));}for(const mutate of [o=>delete o.rates.wall,o=>delete o.rates.wall.region,o=>o.rates.wall.date='2026-02-30',o=>o.rates.wall.value=-1,o=>o.currency='']){const o=config();mutate(o);assert.throws(()=>measure(fixture(),o));}});
test('independent inclusion formula for deterministic varied windows and face bands',()=>{for(let i=1;i<=30;i++){const p=fixture(),o=config();p.openings[1].sill=.2+i*.02;p.openings[1].height=.6+i*.01;o.topM=2.3+i*.01;o.bottomM=.1;o.skirtingHeightM=.05;o.revealDetails[0].depthM.head=0;o.revealDetails[1].depthM.head=0;o.revealDetails[1].depthM.sill=0;const r=measure(p,o),expected=6*(o.topM-o.bottomM)-(2-o.bottomM)-2*p.openings[1].height;close(r.netFaceM2,expected);checkGeometry(r);}});

import {measureAuthoredWallFinishDetail as authored} from '../../dist/core/interiors/wall-finish-detail.js';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
for(const c of [{name:'office',dx:3,dy:4,L:5,levels:2,side:'left',W:1},{name:'storage',dx:-5,dy:12,L:13,levels:3,side:'right',W:2}])test('authored diagonal wall: '+c.name,async()=>{
  let p=createBimProject({id:'P-'+c.name,name:c.name,width:30,depth:30,floorCount:c.levels});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();
  const B=p.buildings[0].id,L=p.levels.at(-1).id;
  const add=(collection,value)=>({op:'add',collection,value});
  p=applyAuthoringCommands(normalizeBuildingProject(p),[
    add('nodes',{id:'A',buildingId:B,x:10,y:5}),add('nodes',{id:'B',buildingId:B,x:10+c.dx,y:5+c.dy}),
    add('nodes',{id:'C',buildingId:B,x:20,y:5}),add('nodes',{id:'D',buildingId:B,x:20,y:9}),
    add('walls',{id:'W',levelId:L,startNodeId:'A',endNodeId:'B',heightMode:'fixed',height:3,thickness:.2,kind:'external'}),
    add('walls',{id:'U',levelId:L,startNodeId:'C',endNodeId:'D',heightMode:'fixed',height:3,thickness:.2,kind:'external'}),
    add('openings',{id:'F',wallId:'W',kind:'window',anchor:'end',offset:1,width:c.W,height:1,sill:1})]);
  const before=JSON.stringify(p),opts={...config(),side:c.side,wallId:'W',expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),revealDetails:[detail('F',{start:.06,end:.06,head:.06,sill:.06})]};delete opts.sourceProjectKey;opts.rates.reveal=quote(200);
  const r=await authored(p,opts),independent=await authored(p,{...opts,wallId:'U',revealDetails:[]});
  const expected=w=>50*(c.L*2.8-w-c.L*.1)+100*c.L*.1+200*.06*(2+2*w);
  close(r.grossFaceM2,c.L*2.8);close(r.netFaceM2,c.L*2.8-c.W);close(r.skirtingFullHeightLengthM,c.L);close(r.budget.total,expected(c.W));checkGeometry(r);
  const sign=c.side==='left'?1:-1,origin=[p.buildings[0].x+10,p.buildings[0].y+5,p.levels.at(-1).elevation],jamb=r.patches.find(q=>q.edge==='start'),s=c.L-1-c.W;
  const want=[origin[0]+s*c.dx/c.L-sign*.1*c.dy/c.L,origin[1]+s*c.dy/c.L+sign*.1*c.dx/c.L,origin[2]+1];jamb.vertices[0].forEach((v,i)=>close(v,want[i]));
  const dir=mkdtempSync(join(tmpdir(),'ta-authored-wall-'));try{const path=join(dir,'model.json');const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.W+.4}}],{expectedRevision:p.revision});writeFileSync(path,JSON.stringify(changed));const saved=JSON.parse(readFileSync(path,'utf8'));await assert.rejects(authored(saved,opts),/stale/);const nextOpts={...opts,expectedRevision:saved.revision,expectedProjectSHA256:await hashJSON(saved)},next=await authored(saved,nextOpts);close(next.budget.total,expected(c.W+.4));close(next.budget.total-r.budget.total,-10.4);checkGeometry(next);const unchanged=await authored(saved,{...nextOpts,wallId:'U',revealDetails:[]});assert.deepEqual(unchanged.quantities,independent.quantities);assert.deepEqual(unchanged.patches,independent.patches);const unknown=await authored(saved,{...nextOpts,rates:{...nextOpts.rates,reveal:null}});assert.equal(unknown.budget.total,null);assert.deepEqual(unknown.budget.unknownRoles,['reveal']);await assert.rejects(authored(saved,{...nextOpts,revealDetails:[]}),/explicit reveal/);await assert.rejects(authored(saved,{...nextOpts,wallId:'missing'}),/authored wall/);const demolished=applyAuthoringCommands(saved,[{op:'update',collection:'openings',id:'F',changes:{phase:'demolished'}}]);await assert.rejects(authored(demolished,{...nextOpts,expectedRevision:demolished.revision,expectedProjectSHA256:await hashJSON(demolished)}),/demolished opening/);assert.equal(JSON.stringify(p),before);console.log(JSON.stringify({case:c.name,hostM:c.L,oldBudget:r.budget.total,newBudget:next.budget.total,delta:next.budget.total-r.budget.total,unknownSubtotal:unknown.budget.knownSubtotal}));}finally{rmSync(dir,{recursive:true,force:true});}
});
import './polygon-wall-finish.test.mjs';
import './window-host-cut.test.mjs';

import {verifyWallRevealSource} from '../../dist/core/interiors/wall-finish-detail.js';

function revealSourceRegression(measure,verify,assert){
  const clone=x=>JSON.parse(JSON.stringify(x)),report=[];
  const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8);
  for(const c of [{id:'residential',L:6,H:3,T:.26,w:1.4,h:1.1,depth:.045,side:'left'},{id:'office',L:9,H:4,T:.32,w:2.2,h:1.7,depth:.065,side:'right'}]){
    const p={format:'tensorarchitect-building',schemaVersion:1,units:'m',id:c.id,revision:1,buildings:[{id:'B',x:12,y:30}],levels:[{id:'L',buildingId:'B',elevation:7}],walls:[{id:'W',levelId:'L',x1:2,y1:3,x2:2+c.L,y2:3,height:c.H,thickness:c.T}],openings:[{id:'F',wallId:'W',kind:'window',offset:2,width:c.w,sill:.8,height:c.h},{id:'D',wallId:'W',kind:'door',offset:.2,width:.8,sill:0,height:2.1}]};
    const source='independent synthetic installation source',o={wallId:'W',side:c.side,expectedRevision:1,sourceProjectKey:'test-1',bottomM:.2,topM:c.H,skirtingHeightM:.05,measurementSource:source,currency:'CNY',rates:{wall:null,skirting:null,reveal:null},revealDetails:[{openingId:'F',source,depthM:{start:c.depth,end:c.depth,head:c.depth,sill:0}},{openingId:'D',source,depthM:{start:.02,end:.02,head:.02,sill:0}}]};
    const original=JSON.stringify(p),r=measure(p,o);
    const receipt=r.revealSourceReceipt;assert.ok(receipt&&receipt.edges.length===8&&receipt.candidateOnly&&!receipt.quantityEligible);
    near(receipt.edges.find(e=>e.openingId==='F'&&e.edge==='head').areaM2,c.w*c.depth);
    near(receipt.edges.find(e=>e.openingId==='D'&&e.edge==='start').edgeLengthM,1.9);
    assert.ok(receipt.edges.find(e=>e.openingId==='F'&&e.edge==='sill').state==='explicit-zero');
    near(receipt.edges.reduce((s,e)=>s+e.areaM2,0),r.quantities.find(q=>q.role==='reveal').areaM2);
    const mutate=[rows=>{let q=rows.find(p=>p.openingId==='F'&&p.edge==='head');q.vertices[2][1]-=(c.side==='left'?1:-1)*.02;q.vertices[3][1]-=(c.side==='left'?1:-1)*.02;q.areaM2+=c.w*.02;},
      rows=>{rows.find(p=>p.openingId==='F'&&p.edge==='head').source='unrelated nonempty';},
      rows=>{rows.splice(rows.findIndex(p=>p.openingId==='F'&&p.edge==='head'),1);},
      rows=>{rows.push(clone(rows.find(p=>p.openingId==='F'&&p.edge==='head')));},
      rows=>{rows.find(p=>p.openingId==='D'&&p.edge==='start').vertices[0][2]+=.01;},
      rows=>{rows.find(p=>p.openingId==='F'&&p.edge==='head').openingId='foreign';}];
    for(const f of mutate){const rows=clone(r.patches);f(rows);assert.throws(()=>verify(p,o,rows));}
    const missing=clone(o);delete missing.revealDetails[0].depthM.head;assert.throws(()=>verify(p,missing,r.patches));
    const revised=clone(p);revised.revision=2;revised.openings[0].width+=.3;const nextOpts={...o,expectedRevision:2,sourceProjectKey:'test-2'},after=measure(revised,nextOpts);
    assert.throws(()=>verify(revised,nextOpts,r.patches));
    near(after.revealSourceReceipt.edges.find(e=>e.openingId==='F'&&e.edge==='head').areaM2-receipt.edges.find(e=>e.openingId==='F'&&e.edge==='head').areaM2,.3*c.depth);
    assert.ok(JSON.stringify(after.revealSourceReceipt.edges.filter(e=>e.openingId==='D'))===JSON.stringify(receipt.edges.filter(e=>e.openingId==='D')));
    assert.ok(JSON.stringify(p)===original);assert.ok(after.budget.total===null);
    report.push({case:c.id,edgeRows:8,negative:8,beforeHeadM2:c.w*c.depth,afterHeadM2:(c.w+.3)*c.depth});
  }
  return report;
}

test('explicit reveal source replay across independent sizes and revisions',()=>{revealSourceRegression(measure,verifyWallRevealSource,assert);});


function reverseClippedRevealRegression(measure,verify){
  const clone=x=>JSON.parse(JSON.stringify(x)),check=(v,m)=>{if(!v)throw Error(m);};
  const near=(a,b)=>check(Math.abs(a-b)<1e-8,`${a} != ${b}`),results=[];
  for(const c of [{id:'residential',end:[2,2],start:[2,8],H:3,T:.26,side:'left',bottom:.4,top:2.6,w:1.4,sill:.2,h:1.4,head:.045,sd:0,rate:40},{id:'office',end:[3,4],start:[12,4],H:4,T:.32,side:'right',bottom:.7,top:3,w:2.2,sill:1.1,h:2.1,head:0,sd:.065,rate:65}]){
    const p={format:'tensorarchitect-building',schemaVersion:1,units:'m',id:c.id,revision:1,buildings:[{id:'B',x:12,y:30}],levels:[{id:'L',buildingId:'B',elevation:7}],walls:[{id:'W',levelId:'L',x1:c.start[0],y1:c.start[1],x2:c.end[0],y2:c.end[1],height:c.H,thickness:c.T}],openings:[{id:'F',wallId:'W',kind:'window',offset:2,width:c.w,sill:c.sill,height:c.h},{id:'D',wallId:'W',kind:'door',offset:.3,width:.8,sill:0,height:2.1}]};
    const o={wallId:'W',side:c.side,expectedRevision:1,sourceProjectKey:'synthetic-v1',bottomM:c.bottom,topM:c.top,skirtingHeightM:.05,revealDetails:[{openingId:'F',source:'synthetic F',depthM:{start:.03,end:.04,head:c.head,sill:c.sd}},{openingId:'D',source:'synthetic D',depthM:{start:.02,end:.02,head:.02,sill:0}}],measurementSource:'synthetic',currency:'CNY',rates:{wall:null,skirting:null,reveal:{value:c.rate,source:'synthetic unit rate',region:'test',date:'2026-12-29'}}};
    const orig=JSON.stringify(p),before=measure(p,o),q=r=>r.quantities.find(x=>x.role==='reveal');
    const span=Math.min(c.top,c.sill+c.h)-Math.max(c.bottom,c.sill),doorSpan=2.1-c.bottom,expected=span*.07+c.w*(c.head+c.sd)+doorSpan*.04+.8*.02;
    near(q(before).areaM2,expected);near(q(before).amount,expected*c.rate);
    const afterP=clone(p);afterP.revision=2;afterP.openings[0].width+=.25;
    const next={...o,expectedRevision:2,sourceProjectKey:'synthetic-v2'},after=measure(afterP,next),delta=.25*(c.head+c.sd);
    near(q(after).areaM2-q(before).areaM2,delta);near(q(after).amount-q(before).amount,delta*c.rate);
    check(JSON.stringify(p)===orig,'original mutated');
    check(before.budget.total===null&&after.budget.total===null,'unknown prices coerced');
    check(JSON.stringify(before.revealSourceReceipt.edges.filter(e=>e.openingId==='D'))===JSON.stringify(after.revealSourceReceipt.edges.filter(e=>e.openingId==='D')),'door affected');
    let rejected=0;
    for(const attempt of [()=>verify(afterP,next,before.patches),()=>{const a=clone(after.patches);a.find(x=>x.openingId==='F'&&x.role==='reveal').areaM2+=.01;return verify(afterP,next,a);},()=>{const a=clone(next);delete a.revealDetails[0].depthM.start;return verify(afterP,a,after.patches);}]){try{attempt();}catch{rejected++;}}
    check(rejected===3,'rejection failure');
    results.push({case:c.id,beforeArea:q(before).areaM2,afterArea:q(after).areaM2,deltaAmount:delta*c.rate,rejected});
  }
  return results;
}

test('reversed hosts: clipped reveal quantities, explicit prices and isolated window change',()=>{reverseClippedRevealRegression(measure,verifyWallRevealSource);});
