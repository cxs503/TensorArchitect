import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {sha256} from '../../dist/core/production-data.js';
import {buildLinkedGeometryBudget} from './linked-geometry-budget.mjs';
const date='2026-12-28T00:00:00Z',digest=p=>sha256(JSON.stringify(p));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
for(const [name,width,depth,win,length] of [['residential',28,18,1.2,4],['office',32,20,1.8,7]])test(name,async()=>{
  const p=createBimProject({id:name,name,width,depth,floorCount:1});p.brief.use=name;p.program=[];p.spaces=[];p.walls=[];p.openings=[];
  const levelId=p.levels[0].id;
  p.spaces.push({id:'R',name:'Room',kind:name,levelId,programId:null,x:.2,y:.2,width:width-.4,depth:depth-.4,locked:false});
  p.walls.push({id:'W',name:'Wall',levelId,x1:.1,y1:.1,x2:width-.1,y2:.1,thickness:.2,height:3,kind:'external',locked:false});
  p.openings.push({id:'V',name:'Window',wallId:'W',kind:'window',offset:.5,width:win,height:1.2,sill:1,locked:false});
  p.bim.systems.push({id:'P',name:'Water',discipline:'plumbing',description:'synthetic'});
  p.bim.elements.push({id:'PIPE',name:'Pipe',category:'pipe',levelId,typeId:null,materialId:null,systemId:'P',phase:'new',locked:false,description:'synthetic',classification:null,properties:[],geometry:{kind:'segment',start:[.5,1,2],end:[.5+length,1,2],section:'circle',diameter:.08,wallThickness:.004}},{id:'COL',name:'Column',category:'column',levelId,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:'synthetic',classification:null,properties:[],geometry:{kind:'box',x:1,y:2,z:0,width:.3,depth:.3,height:3,rotation:0}});
  const a=normalizeBuildingProject(p),original=JSON.stringify(a),modified=structuredClone(a);modified.openings[0].width-=.2;modified.bim.elements.find(e=>e.id==='PIPE').geometry.end[0]-=.5;modified.revision++;const b=normalizeBuildingProject(modified);
  const item=(id,objectId,discipline,quantitySource,unit,unitRate)=>({id,name:id,objectIds:[objectId],discipline,quantitySource,unit,unitRate,currency:'CNY',kind:'material',factor:1,priceSource:'synthetic rate only',priceDate:'2026-12-28',measurementBasis:'native per-object geometry',scopeCode:id});
  const context={budget:{currency:'CNY',scope:'selected synthetic lines only',scopeDeclaredComplete:false,measurementMode:'raw',items:[item('window','V','architecture','area','m2',100),item('wall','W','architecture','netVolume','m3',200),item('pipe','PIPE','plumbing','length','m',50),item('column','COL','structure','netVolume','m3',300),item('unknown','PIPE','plumbing','netVolume','m3',null)]}};
  const opts={beforeSHA256:await digest(a),afterSHA256:await digest(b),context,createdAt:date},out=await buildLinkedGeometryBudget(a,b,opts),r=out.comparison.rows;
  near(r[0].beforeQuantity,win*1.2);near(r[0].delta,-24);near(r[1].delta,9.6);near(r[2].beforeQuantity,length);near(r[2].delta,-25);near(r[3].delta,0);assert.equal(r[4].delta,null);near(out.comparison.knownSubtotalDelta,-39.4);assert.equal(out.comparison.comparableSelectedDelta,null);
  for(const pack of [out.initial,out.revised]){assert.equal(pack.report.budget.totalCost,null);assert.equal(pack.report.engineeringApproved,false);assert.equal(await sha256(pack.bytes),pack.zipSHA256);for(const f of ['model.ifc','budget.csv','quantities.csv','object-schedule.csv'])assert.ok(pack.manifest.files.some(x=>x.name===f));assert.ok(pack.manifest.files.some(x=>x.name.endsWith('.dxf')));}
  assert.equal(out.revised.report.association.status,'stale');assert.equal(JSON.stringify(a),original);
  await assert.rejects(buildLinkedGeometryBudget(a,b,{...opts,afterSHA256:opts.beforeSHA256}),/SHA256 mismatch/);
  const foreign=structuredClone(context);foreign.budget.items[0].objectIds=['foreign'];await assert.rejects(buildLinkedGeometryBudget(a,b,{...opts,context:foreign}),/Foreign/);
  console.log(JSON.stringify({name,before:out.initial.report.budget.knownCost,after:out.revised.report.budget.knownCost,delta:out.comparison.knownSubtotalDelta,files:[out.initial.files.length,out.revised.files.length],rows:r}));
});
