import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {measureAuthoredPolygonRoomWalls as measure} from '../../dist/core/interiors/polygon-wall-finish.js';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
const source='independent synthetic room-wall fixture',quote=value=>({value,source,region:'synthetic',date:'2026-12-28'});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`),add=(collection,value)=>({op:'add',collection,value});
for(const c of [{name:'office',levels:2,ring:[[2,2],[8,2],[8,5],[5,5],[5,8],[2,8]],width:.8,perimeter:24},{name:'storage',levels:3,ring:[[2,2],[12,2],[12,8],[7,8],[2,4]],width:1.4,perimeter:23+Math.sqrt(41)}])test('complete reviewed outer wall faces: '+c.name,async()=>{
  let p=createBimProject({id:'P-'+c.name,name:c.name,width:30,depth:30,floorCount:c.levels});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();
  const B=p.buildings[0].id,L=p.levels.at(-1).id,commands=[],edges=[];
  for(let i=0;i<c.ring.length;i++){
    const a=c.ring[i],b=c.ring[(i+1)%c.ring.length],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy),u=[dx/len,dy/len],n=[-u[1],u[0]];
    const wallId='W'+i,point=(q,t)=>({x:q[0]+t*u[0]-.1*n[0],y:q[1]+t*u[1]-.1*n[1]});
    commands.push(add('nodes',{id:'A'+i,buildingId:B,...point(a,-.3)}),add('nodes',{id:'B'+i,buildingId:B,...point(b,.3)}),add('walls',{id:wallId,levelId:L,startNodeId:'A'+i,endNodeId:'B'+i,heightMode:'fixed',height:3,thickness:.2,kind:'external'}));
    edges.push({edgeIndex:i,wallId,side:'left',skirtingHeightM:.1,revealDetails:i===0?[{openingId:'F',depthM:{start:.06,end:.06,head:.06,sill:.06},source}]:[],measurementSource:source,rates:{wall:quote(50),skirting:quote(100),reveal:quote(200)}});
  }
  commands.push(add('openings',{id:'F',wallId:'W0',kind:'window',anchor:'start',offset:1.3,width:c.width,height:1,sill:1}),add('rooms',{id:'R',levelId:L,kind:c.name,profile:c.ring,holes:[]}));
  p=applyAuthoringCommands(normalizeBuildingProject(p),commands);
  const original=JSON.stringify(p),opts={spaceId:'R',expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),bottomM:0,topM:2.8,currency:'CNY',edges};
  const expected=w=>50*(c.perimeter*2.7-w)+100*c.perimeter*.1+200*.06*(2+2*w);
  const r=await measure(p,opts);assert.equal(r.measuredEdgeCount,c.ring.length);assert.equal(r.quantities.length,3*c.ring.length);
  close(r.grossFaceM2,c.perimeter*2.8);close(r.netFaceM2,c.perimeter*2.8-c.width);close(r.budget.total,expected(c.width));
  assert.equal(r.wholeProjectBudget,null);assert.equal(r.readyForConstruction,false);
  for(const e of r.edges)for(const patch of e.patches){const [a,b,,d]=patch.vertices,x=b.map((v,i)=>v-a[i]),y=d.map((v,i)=>v-a[i]);close(Math.hypot(x[1]*y[2]-x[2]*y[1],x[2]*y[0]-x[0]*y[2],x[0]*y[1]-x[1]*y[0]),patch.areaM2);}
  await assert.rejects(measure(p,{...opts,edges:edges.slice(1)}),/every outer/);
  await assert.rejects(measure(p,{...opts,edges:[edges[0],...edges.slice(0,-1)]}),/duplicate/);
  await assert.rejects(measure(p,{...opts,edges:edges.map((e,i)=>i===0?{...e,revealDetails:[]}:e)}),/explicit reveal/);
  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.width+.2}}],{expectedRevision:p.revision});
  const dir=mkdtempSync(join(tmpdir(),'ta-room-wall-'));let saved;try{const f=join(dir,'model.json');writeFileSync(f,JSON.stringify(changed));saved=JSON.parse(readFileSync(f,'utf8'));}finally{rmSync(dir,{recursive:true,force:true});}
  await assert.rejects(measure(saved,opts),/stale/);
  const nextOpts={...opts,expectedRevision:saved.revision,expectedProjectSHA256:await hashJSON(saved)},next=await measure(saved,{...nextOpts,edges:[...edges].reverse()});
  close(next.budget.total,expected(c.width+.2));close(next.budget.total-r.budget.total,-5.2);
  for(let i=1;i<r.edges.length;i++){assert.deepEqual(next.edges[i].quantities,r.edges[i].quantities);assert.deepEqual(next.edges[i].patches,r.edges[i].patches);}
  const missing=await measure(saved,{...nextOpts,edges:edges.map((e,i)=>i===1?{...e,rates:{...e.rates,wall:null}}:e)});
  assert.equal(missing.budget.total,null);assert.deepEqual(missing.budget.unknownItems,[{edgeIndex:1,wallId:'W1',side:'left',role:'wall'}]);close(missing.budget.knownSubtotal,next.budget.total-next.edges[1].quantities[0].amount);
  const hole=applyAuthoringCommands(saved,[{op:'update',collection:'rooms',id:'R',changes:{holes:[[[3,3],[3.4,3],[3.4,3.4],[3,3.4]]]}}]);
  await assert.rejects(measure(hole,{...nextOpts,expectedRevision:hole.revision,expectedProjectSHA256:await hashJSON(hole)}),/inner room boundary/);
  assert.equal(JSON.stringify(p),original);console.log(JSON.stringify({case:c.name,edgeCount:r.measuredEdgeCount,perimeter:c.perimeter,gross:r.grossFaceM2,net:r.netFaceM2,old:r.budget.total,next:next.budget.total,delta:next.budget.total-r.budget.total,missingSubtotal:missing.budget.knownSubtotal}));
});

import './polygon-room-production.test.mjs';
