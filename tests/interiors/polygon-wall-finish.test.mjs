import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {measureAuthoredPolygonWallEdge as measure} from '../../dist/core/interiors/polygon-wall-finish.js';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
const src='independent synthetic fixture',quote=value=>({value,source:src,region:'synthetic',date:'2026-12-28'}),close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const add=(collection,value)=>({op:'add',collection,value});
for(const c of [{name:'office',dx:3,dy:4,length:5,levels:2,width:.6,side:'left'},{name:'storage',dx:-5,dy:12,length:13,levels:3,width:1.2,side:'right'}])test('finite authored polygon wall edge: '+c.name,async()=>{
  let p=createBimProject({id:'P-'+c.name,name:c.name,width:30,depth:30,floorCount:c.levels});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();
  const B=p.buildings[0].id,L=p.levels.at(-1).id,u=[c.dx/c.length,c.dy/c.length],n=[-u[1],u[0]],sign=c.side==='left'?1:-1;
  const point=(s,v)=>[10+s*u[0]+v*n[0],5+s*u[1]+v*n[1]],from=1,to=c.length-1;
  const profile=[point(from,sign*.1),point(to,sign*.1),point(to-.5,sign*2)];
  p=applyAuthoringCommands(normalizeBuildingProject(p),[
    add('nodes',{id:'A',buildingId:B,x:10,y:5}),add('nodes',{id:'B',buildingId:B,x:10+c.dx,y:5+c.dy}),
    add('walls',{id:'W',levelId:L,startNodeId:'A',endNodeId:'B',heightMode:'fixed',height:3,thickness:.2,kind:'external'}),
    add('openings',{id:'F',wallId:'W',kind:'window',anchor:'start',offset:1.5,width:c.width,height:1,sill:1}),
    add('rooms',{id:'R',levelId:L,kind:c.name,profile,holes:[]})]);
  const before=JSON.stringify(p),ring=p.bim.authoring.rooms[0].profile,idx=ring.findIndex((v,i)=>Math.abs((v[0]-10)*n[0]+(v[1]-5)*n[1]-sign*.1)<1e-8&&Math.abs((ring[(i+1)%ring.length][0]-10)*n[0]+(ring[(i+1)%ring.length][1]-5)*n[1]-sign*.1)<1e-8);
  const opts={spaceId:'R',edgeIndex:idx,wallId:'W',side:c.side,expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),bottomM:0,topM:2.8,skirtingHeightM:.1,revealDetails:[{openingId:'F',depthM:{start:.06,end:.06,head:.06,sill:.06},source:src}],measurementSource:src,currency:'CNY',rates:{wall:quote(50),skirting:quote(100),reveal:quote(200)}};
  const expected=w=>50*((to-from)*2.7-w)+100*(to-from)*.1+200*.06*(2+2*w);
  const r=await measure(p,opts);close(r.hostFromM,from);close(r.hostToM,to);close(r.netFaceM2,(to-from)*2.8-c.width);close(r.budget.total,expected(c.width));
  for(const q of r.patches){const [a,b,,d]=q.vertices,x=b.map((v,i)=>v-a[i]),y=d.map((v,i)=>v-a[i]);close(Math.hypot(x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]),q.areaM2);}
  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.width+.2}}],{expectedRevision:p.revision});
  const dir=mkdtempSync(join(tmpdir(),'ta-edge-'));let saved;try{const file=join(dir,'model.json');writeFileSync(file,JSON.stringify(changed));saved=JSON.parse(readFileSync(file,'utf8'));}finally{rmSync(dir,{recursive:true,force:true});}
  await assert.rejects(measure(saved,opts),/stale/);
  const nextOpts={...opts,expectedRevision:saved.revision,expectedProjectSHA256:await hashJSON(saved)},next=await measure(saved,nextOpts);
  close(next.budget.total,expected(c.width+.2));close(next.budget.total-r.budget.total,-5.2);
  const missing=await measure(saved,{...nextOpts,rates:{...opts.rates,wall:null}});assert.equal(missing.budget.total,null);assert.deepEqual(missing.budget.unknownRoles,['wall']);
  await assert.rejects(measure(saved,{...nextOpts,side:c.side==='left'?'right':'left'}),/selected host/);
  await assert.rejects(measure(saved,{...nextOpts,edgeIndex:(idx+1)%ring.length}),/coverage/);
  const bad=applyAuthoringCommands(saved,[{op:'update',collection:'openings',id:'F',changes:{offset:.9}}]);
  await assert.rejects(measure(bad,{...nextOpts,expectedRevision:bad.revision,expectedProjectSHA256:await hashJSON(bad)}),/endpoint/);
  const outside=applyAuthoringCommands(saved,[add('openings',{id:'O',wallId:'W',kind:'window',anchor:'start',offset:.2,width:.4,height:1,sill:1})]);
  const outsideOpts={...nextOpts,expectedRevision:outside.revision,expectedProjectSHA256:await hashJSON(outside),revealDetails:[...opts.revealDetails,{...opts.revealDetails[0],openingId:'O'}]};
  const same=await measure(outside,outsideOpts);same.quantities.forEach((q,i)=>{const ref=next.quantities[i];close(q.areaM2,ref.areaM2);close(q.amount,ref.amount);assert.deepEqual(q.rate,ref.rate);});assert.deepEqual(same.openings,next.openings);
  const duplicate=applyAuthoringCommands(saved,[add('walls',{id:'V',levelId:L,startNodeId:'A',endNodeId:'B',heightMode:'fixed',height:3,thickness:.2,kind:'external'})]);
  await assert.rejects(measure(duplicate,{...nextOpts,expectedRevision:duplicate.revision,expectedProjectSHA256:await hashJSON(duplicate)}),/ambiguous/);
  assert.equal(JSON.stringify(p),before);console.log(JSON.stringify({case:c.name,edgeM:to-from,net:r.netFaceM2,old:r.budget.total,next:next.budget.total,delta:next.budget.total-r.budget.total}));
});

import './polygon-room-walls.test.mjs';
