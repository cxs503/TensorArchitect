import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256,utf8} from '../../dist/core/production-data.js';
import {currentFinishBatch,operateCurrentFinishArchive} from '../../dist/core/project-delivery/current-finish-archive.js';
import {createDesignProduction,createProductionTask} from '../../dist/core/design-production.js';
import {createProductionController} from '../../dist/design-production-ui.js';
const source='synthetic independent shared finish',q=value=>({value,source,region:'synthetic',date:'2026-12-28'});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`),add=(collection,value)=>({op:'add',collection,value});
const face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:q(value)});
for(const c of [{name:'office',levels:3,w:5,h:6,win:.9},{name:'warehouse',levels:4,w:8,h:9,win:1.7}])test('current saved finish archive '+c.name,async()=>{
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
    selections.push(edges);cmd.push(add('rooms',{id:'R'+r,levelId:L,kind:'other',name:c.name,profile:ring,holes:[]}));
  }
  cmd.push(add('openings',{id:'F',wallId:'S',kind:'window',anchor:'start',offset:1.3,width:c.win,height:1,sill:1}));
  p=applyAuthoringCommands(normalizeBuildingProject(p),cmd);
  async function request(project){const common={expectedRevision:project.revision,expectedProjectSHA256:await hashJSON(project),currency:'CNY'};return {project,...common,rooms:selections.map((edges,i)=>({horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:'R'+i,floor:face(.05,80),ceiling:face(2.8,100),requiredClearHeightM:2.5,clearHeightSource:source}]},wallFinish:{...common,spaceId:'R'+i,bottomM:.05,topM:2.8,edges}}))};}
  const expected=width=>2*(w*h*180+50*(2*(w+h)*2.65-width)+100*2*(w+h)*.1+200*.1*(2+2*width));
  async function fixture(project,missing=false){
    const req=await request(project);if(missing)req.rooms[0].wallFinish.edges[0].rates.wall=null;
    const workspace=createDesignProduction({project});workspace.tasks=req.rooms.map((r,i)=>({...createProductionTask('interiors.finishes',{taskId:'finish-'+i,project}),spaceIds:[r.wallFinish.spaceId],input:{project:null,...r},basis:{status:'provisional',source}}));
    const controller=createProductionController();controller.load(workspace);
    const now='2026-12-28T00:00:00.000Z',platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'platform-'+c.name,name:c.name,stage:'design',revision:1,createdAt:now,updatedAt:now,aliases:[{kind:'building',id:'doc-'+c.name,scope:'local'}]};
    const raw=JSON.stringify(project),buildingRecord={id:'doc-'+c.name,revision:1,project,sha256:await sha256(raw),bytes:utf8.encode(raw).length};
    const snapshot={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision:1,createdAt:now,updatedAt:now,source:{page:'design-production'},migrationKey:null,payload:controller.session()};
    const b=JSON.stringify(snapshot),productionRecord={...snapshot,sha256:await sha256(b),bytes:utf8.encode(b).length};
    const records={platformProject,selectedBuildingId:buildingRecord.id,buildingRecord,productionRecord,intake:null};
    const readCurrent=async()=>structuredClone(records),taskIds=['finish-0','finish-1'];
    return {controller,records,readCurrent,taskIds,run:opts=>operateCurrentFinishArchive(controller,{taskIds,readCurrent,...opts})};
  }
  const f=await fixture(p),original=await hashJSON(f.controller.session()),a=await f.run();close(a.manifest.selectedTotal,expected(c.win));
  const {bytes,...issue}=a,receipt=await f.run({receive:{bytes,sha256:a.archiveSHA256,issue}});assert.equal(receipt.verifiedFileCount,a.manifest.files.length+1);assert.equal(receipt.engineeringApproved,false);
  assert.equal(await hashJSON(f.controller.session()),original);
  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.win+.2}}],{expectedRevision:p.revision});
  const g=await fixture(changed),b=await g.run();close(b.manifest.selectedTotal-a.manifest.selectedTotal,-4);
  await assert.rejects(g.run({receive:{bytes,sha256:a.archiveSHA256,issue}}),/发布记录/);
  const missing=await (await fixture(changed,true)).run();assert.equal(missing.manifest.selectedTotal,null);assert.ok(missing.manifest.knownSubtotal<b.manifest.selectedTotal);
  await assert.rejects(f.run({taskIds:['finish-0','finish-0']}),/唯一/);
  await assert.rejects(f.run({receive:{bytes,sha256:a.archiveSHA256,issue:{...issue,baseline:{...issue.baseline,project:{...issue.baseline.project,id:'foreign'}}}}}),/发布记录/);
  const stale=f.controller.state().workspace;stale.tasks[0].input.horizontalFinish.expectedRevision++;await assert.rejects(currentFinishBatch(stale,f.taskIds),/模型已变化/);
  let reads=0;await assert.rejects(f.run({readCurrent:async()=>{const r=await f.readCurrent();if(++reads===2)r.platformProject.revision++;return r;}}),/已变化/);
  await assert.rejects(f.run({receive:{bytes,sha256:'0'.repeat(64),issue}}),/发布记录/);
  console.log(JSON.stringify({case:c.name,before:a.manifest.selectedTotal,after:b.manifest.selectedTotal,missing:missing.manifest.knownSubtotal,verifiedFiles:receipt.verifiedFileCount}));
});
