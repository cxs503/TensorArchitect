import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runCoordinatedPolygonFinishProduction} from '../../dist/core/interiors/polygon-shared-finish.js';
const source='synthetic independent shared finish',q=value=>({value,source,region:'synthetic',date:'2026-12-28'});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`),add=(collection,value)=>({op:'add',collection,value});
const face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:q(value)});
for(const c of [{name:'office',levels:2,w:4,h:5,win:.8},{name:'storage',levels:3,w:6,h:8,win:1.4}])test('shared finishes '+c.name,async()=>{
  let p=createBimProject({id:'P-'+c.name,name:c.name,width:40,depth:40,floorCount:c.levels});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();
  const B=p.buildings[0].id,L=p.levels.at(-1).id,cmd=[],x=2,y=2,w=c.w,h=c.h,s=x+w+.2;
  const rings=[[[x,y],[x+w,y],[x+w,y+h],[x,y+h]],[[s,y],[s+w,y],[s+w,y+h],[s,y+h]]];
  const selections=[];
  function wall(id,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy),u=[dx/l,dy/l],n=[-u[1],u[0]],pt=(v,t)=>({x:v[0]+t*u[0]-.1*n[0],y:v[1]+t*u[1]-.1*n[1]});cmd.push(add('nodes',{id:id+'a',buildingId:B,...pt(a,id==='S'?-.3:0)}),add('nodes',{id:id+'b',buildingId:B,...pt(b,id==='S'?.3:0)}),add('walls',{id,levelId:L,startNodeId:id+'a',endNodeId:id+'b',heightMode:'fixed',height:3,thickness:.2,kind:'external'}));}
  for(let r=0;r<2;r++){
    const ring=rings[r],edges=[];
    for(let i=0;i<4;i++){
      const shared=(r===0&&i===1)||(r===1&&i===3),id=shared?'S':'W'+r+i;
      if(!(r===1&&shared))wall(id,ring[i],ring[(i+1)%4]);
      edges.push({edgeIndex:i,wallId:id,side:r===1&&shared?'right':'left',skirtingHeightM:.1,revealDetails:shared?[{openingId:'F',depthM:{start:.1,end:.1,head:.1,sill:.1},source}]:[],measurementSource:source,rates:{wall:q(50),skirting:q(100),reveal:q(200)}});
    }
    selections.push(edges);cmd.push(add('rooms',{id:'R'+r,levelId:L,kind:c.name,profile:ring,holes:[]}));
  }
  cmd.push(add('openings',{id:'F',wallId:'S',kind:'window',anchor:'start',offset:1.3,width:c.win,height:1,sill:1}));
  p=applyAuthoringCommands(normalizeBuildingProject(p),cmd);
  async function request(project){const common={expectedRevision:project.revision,expectedProjectSHA256:await hashJSON(project),currency:'CNY'};return {project,...common,rooms:selections.map((edges,i)=>({horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:'R'+i,floor:face(.05,80),ceiling:face(2.8,100),requiredClearHeightM:2.5,clearHeightSource:source}]},wallFinish:{...common,spaceId:'R'+i,bottomM:.05,topM:2.8,edges}}))};}
  const expected=width=>2*(w*h*180+50*(2*(w+h)*2.65-width)+100*2*(w+h)*.1+200*.1*(2+2*width));
  const before=await request(p),a=await runCoordinatedPolygonFinishProduction(before);close(a.total,expected(c.win));assert.equal(a.sharedWalls.length,1);close(a.sharedWalls[0].hostOverlapM,h);
  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.win+.2}}],{expectedRevision:p.revision});
  const after=await request(JSON.parse(JSON.stringify(changed))),b=await runCoordinatedPolygonFinishProduction(after);close(b.total,expected(c.win+.2));close(b.total-a.total,-4);
  for(let r=0;r<2;r++)for(let i=0;i<4;i++)if(selections[r][i].wallId!=='S')assert.deepEqual(a.rooms[r].result.results.wallFinish.edges[i].quantities,b.rooms[r].result.results.wallFinish.edges[i].quantities);
  const missing=structuredClone(after);missing.rooms[0].wallFinish.edges[0].rates.wall=null;const m=await runCoordinatedPolygonFinishProduction(missing);assert.equal(m.total,null);assert.ok(m.knownSubtotal<b.total);
  const conflict=structuredClone(after);conflict.rooms[1].wallFinish.edges[3].revealDetails[0].depthM.head=.11;await assert.rejects(runCoordinatedPolygonFinishProduction(conflict),/overlapping opposite-side opening reveals/);
  await assert.rejects(runCoordinatedPolygonFinishProduction({...after,rooms:[after.rooms[0],after.rooms[0]]}),/duplicate selected room/);
  await assert.rejects(runCoordinatedPolygonFinishProduction({...after,rooms:before.rooms}),/mismatch/);
  const dup=applyAuthoringCommands(p,[add('rooms',{id:'R2',levelId:L,kind:c.name,profile:rings[0],holes:[]})]);
  const d=await request(dup),duplicate=structuredClone(d.rooms[0]);duplicate.horizontalFinish.selections[0].spaceId='R2';duplicate.wallFinish.spaceId='R2';d.rooms.push(duplicate);
  await assert.rejects(runCoordinatedPolygonFinishProduction(d),/positive-area room overlap/);
  console.log(JSON.stringify({case:c.name,old:a.total,next:b.total,missing:m.knownSubtotal,shared:a.sharedWalls[0]}));
});

import './level-coverage.test.mjs';
