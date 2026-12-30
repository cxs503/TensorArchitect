import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {checkRectangularZoneClearances} from '../../dist/core/mep-layout/rectangular-zone-clearance.js';
import {buildCeilingMaintenanceViews} from '../../dist/core/mep-layout/ceiling-maintenance-views.js';
import {exportBIMIFC,importBIMIFC} from '../../dist/core/bim-exchange.js';
assert.equal(process.argv.length,3,'usage: node scripts/project-acceptance/replay-maintenance-revision.mjs NEW_OUTPUT_DIRECTORY');
const out=path.resolve(process.argv[2]),source='independent public synthetic input';
fs.mkdirSync(out);
const close=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,`${x} != ${y}`);
const summary=[];
for(const c of [{id:'compact',width:24,depth:20,len:3,ductWidth:.3,h:.2,origin:[8,6]}, {id:'office',width:28,depth:18,len:6,ductWidth:.5,h:.3,origin:[12,12]}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.id,floorCount:2,width:c.width,depth:c.depth,name:'Synthetic '+c.id});
 p.buildings[0].x=c.origin[0];p.buildings[0].y=c.origin[1];
 p.bim.systems.push({id:'AIR',name:'Synthetic duct',discipline:'mechanical',description:source});
 const elems=(id,category,levelId,geometry,systemId=null)=>({id,name:id,category,levelId,typeId:null,materialId:null,systemId,phase:'new',locked:false,description:source,classification:null,properties:[],geometry});
 const specs=[];
 for(const [i,l] of p.levels.entries()){
  const mid=2+c.len/2,z=2.8;
  p.bim.elements.push(elems('EQ-'+i,'equipment',l.id,{kind:'box',x:mid-.15,y:2.85,z:1.9,width:.3,depth:.3,height:.2,rotation:0}));
  p.bim.elements.push(elems('DUCT-'+i,'duct',l.id,{kind:'segment',section:'rectangle',start:[2,3,z],end:[2+c.len,3,z],width:c.ductWidth,height:c.h,wallThickness:.005},'AIR'));
  specs.push({segmentId:'DUCT-'+i,geometrySource:source,wrappingM:.02,wrappingSource:source,zone:{id:'ZONE-'+i,kind:'maintenance',hostId:'EQ-'+i,levelId:l.id,minLocalM:[mid-.15,2.85,2.1],maxLocalM:[mid+.15,3.15,2.4],requiredClearanceM:.03,source}});
 }
 p=normalizeBuildingProject(p);const original=JSON.stringify(p),baseSHA=await hashJSON(p),caseDir=out+'/'+c.id;fs.mkdirSync(caseDir,{recursive:true});
 async function run(label,project){
   const digest=await hashJSON(project),raw={project,expectedProjectSHA256:digest,checks:specs};
   const result=await checkRectangularZoneClearances(raw);
   const ifc=exportBIMIFC(project);assert.deepEqual(importBIMIFC(ifc).project,project);fs.writeFileSync(caseDir+'/'+label+'.ifc',ifc);
   const all=[];
   for(const check of result.checks){
    // Direct projection API, not a workbench locator/receipt. Use actual kernel output.
    const projected=buildCeilingMaintenanceViews({...result,checks:[check],location:{objectId:check.zone.hostId},maintenanceInputsSHA256:result.inputsSHA256,completeAccessVerified:false});
    for(const f of projected.files){const name=label+'-'+check.segmentId+'-'+f.name;fs.writeFileSync(caseDir+'/'+name,f.content);all.push({name,sha256:await sha256(f.content)});}
   }
   fs.writeFileSync(caseDir+'/'+label+'.json',JSON.stringify({project,checks:result.checks,modelSHA256:digest,files:all},null,2));return {result,all};
 }
 const before=await run('before',p);assert.ok(before.result.checks.every(x=>x.status==='clear-for-declared-envelope'));
 const edit=structuredClone(p),route=edit.bim.elements.find(e=>e.id==='DUCT-1');route.geometry.start[2]=route.geometry.end[2]=2.4+c.h/2;edit.revision++;const next=normalizeBuildingProject(edit);
 await assert.rejects(checkRectangularZoneClearances({project:next,expectedProjectSHA256:baseSHA,checks:specs}),/stale project digest/);
 const contact=await run('contact',next);assert.equal(contact.result.checks[1].status,'bare-boundary-review');close(contact.result.checks[1].bareRelation.maxSignedProjectionGapM,0);
 const overlap=structuredClone(next),g=overlap.bim.elements.find(e=>e.id==='DUCT-1').geometry;g.start[2]-=.05;g.end[2]-=.05;overlap.revision++;const after=await run('overlap',normalizeBuildingProject(overlap));assert.equal(after.result.checks[1].status,'bare-envelope-conflict');close(after.result.checks[1].bareRelation.maxSignedProjectionGapM,-.05);
 for(const v of [contact,after]){assert.deepEqual(v.result.checks[0],before.result.checks[0]);assert.deepEqual(v.all.filter(x=>x.name.includes('DUCT-0')).map(x=>x.sha256),before.all.filter(x=>x.name.includes('DUCT-0')).map(x=>x.sha256));}
 assert.equal(JSON.stringify(p),original);
 const missing=structuredClone(specs);delete missing[1].zone.source;await assert.rejects(checkRectangularZoneClearances({project:p,expectedProjectSHA256:baseSHA,checks:missing}));
 summary.push({case:c.id,width:c.width,depth:c.depth,length:c.len,states:[before,contact,after].map(v=>v.result.checks[1].status),gaps:[before,contact,after].map(v=>v.result.checks[1].bareRelation.maxSignedProjectionGapM),unchangedLevelDXF:3,originalUnchanged:true,staleRejected:true,missingRejected:true,ifcRoundTrips:3,dxf:18});
}
console.log(JSON.stringify(summary,null,2));
