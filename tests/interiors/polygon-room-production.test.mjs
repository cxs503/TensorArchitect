import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runProductionTool} from '../../dist/core/production-tools.js';
import {createDesignProduction,createProductionTask,createProductionDelivery} from '../../dist/core/design-production.js';
import {readBCFArchive} from '../../dist/core/bim-exchange.js';
const source='independent synthetic finish production fixture',quote=value=>({value,source,region:'synthetic',date:'2026-12-28'});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`),add=(collection,value)=>({op:'add',collection,value});
const face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,exclusions:[],rate:quote(value)});
for(const c of [{name:'office',levels:2,ring:[[2,2],[8,2],[8,5],[5,5],[5,8],[2,8]],width:.8,perimeter:24,area:27},{name:'storage',levels:3,ring:[[2,2],[12,2],[12,8],[7,8],[2,4]],width:1.4,perimeter:23+Math.sqrt(41),area:50}])test('polygon room finish production and reissue: '+c.name,async()=>{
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
  const original=JSON.stringify(p);
  async function input(project){
    const common={expectedRevision:project.revision,expectedProjectSHA256:await hashJSON(project),currency:'CNY'};
    return {project,horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:'R',floor:face(.05,80),ceiling:face(2.8,100),requiredClearHeightM:2.5,clearHeightSource:source}]},wallFinish:{...common,spaceId:'R',bottomM:.05,topM:2.8,edges}};
  }
  async function deliver(project,req){const w=createDesignProduction({project}),t=createProductionTask('interiors.finishes',{taskId:'finish-room',project});t.spaceIds=['R'];t.input={...req,project:null};w.tasks.push(t);const packet=await createProductionDelivery(w);const execution=packet.report.tasks[0];assert.equal(execution.status,'calculated',JSON.stringify(execution.error));const files=await readBCFArchive(packet.bytes);assert.ok(files.has('tasks/finish-room/tables/polygon-wall-quantities.csv'));assert.ok(files.has('tasks/finish-room/tables/polygon-combined-budget.csv'));assert.ok(files.has('tasks/finish-room/calculation-book.html'));for(const s of packet.sheets.filter(s=>s.taskId==='finish-room')){assert.ok(files.has(s.dxf));assert.ok(files.has(s.svg));}return execution.result;}
  const req=await input(p),r=await deliver(p,req);
  const expected=w=>c.area*180+50*(c.perimeter*2.65-w)+100*c.perimeter*.1+200*.06*(2+2*w);
  close(r.results.selectedScopeTotal,c.area*180);close(r.results.combinedFinishBudget.total,expected(c.width));
  assert.equal(r.results.wallFinish.edges.length,c.ring.length);assert.equal(r.diagrams.filter(d=>d.id.startsWith('polygon-wall-')).length,c.ring.length);
  for(const d of r.diagrams.filter(d=>d.id.startsWith('polygon-wall-')))assert.ok(d.lines.length>0&&d.dimensions.length===2);
  assert.equal(r.engineeringApproved,false);
  const layer=(id,thicknessM)=>({id,materialId:id,thicknessM,wasteFraction:0,source,rate:{valuePerM3:1000,source,region:'synthetic',date:'2026-12-28'}});
  const withMaterial=await runProductionTool('interiors.finishes',{...req,materialLayers:{floor:[layer('floor-mat',.02)],ceiling:[layer('ceiling-mat',.03)]}});
  close(withMaterial.results.materialTakeoff.selectedMaterialTotal,c.area*50);
  close(withMaterial.results.combinedFinishBudget.total,r.results.combinedFinishBudget.total);
  const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'F',changes:{width:c.width+.2}}],{expectedRevision:p.revision});
  const dir=mkdtempSync(join(tmpdir(),'ta-room-production-'));let saved;try{const f=join(dir,'model.json');writeFileSync(f,JSON.stringify(changed));saved=JSON.parse(readFileSync(f,'utf8'));}finally{rmSync(dir,{recursive:true,force:true});}
  const nextReq=await input(saved),next=await deliver(saved,nextReq);close(next.results.combinedFinishBudget.total,expected(c.width+.2));close(next.results.combinedFinishBudget.total-r.results.combinedFinishBudget.total,-5.2);
  assert.deepEqual(next.results.rooms,r.results.rooms.map(room=>({...room,measurementReceipt:{...room.measurementReceipt,sourceProjectSHA256:next.results.projectSHA256}})));
  for(let i=1;i<r.results.wallFinish.edges.length;i++)assert.deepEqual(next.results.wallFinish.edges[i].quantities,r.results.wallFinish.edges[i].quantities);
  for(const patch of [{expectedRevision:p.revision},{currency:'USD'},{spaceId:'OTHER'},{bottomM:0},{edges:edges.slice(1)}])await assert.rejects(runProductionTool('interiors.finishes',{...nextReq,wallFinish:{...nextReq.wallFinish,...patch}}));
  const missing=await runProductionTool('interiors.finishes',{...nextReq,wallFinish:{...nextReq.wallFinish,edges:edges.map((e,i)=>i===1?{...e,rates:{...e.rates,wall:null}}:e)}});
  assert.equal(missing.results.combinedFinishBudget.total,null);close(missing.results.combinedFinishBudget.knownSubtotal,next.results.combinedFinishBudget.total-next.results.wallFinish.edges[1].quantities[0].amount);
  assert.equal(JSON.stringify(p),original);console.log(JSON.stringify({case:c.name,edges:c.ring.length,area:c.area,old:r.results.combinedFinishBudget.total,next:next.results.combinedFinishBudget.total,missing:missing.results.combinedFinishBudget.knownSubtotal}));
});
