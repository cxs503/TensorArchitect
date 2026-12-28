import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,sha256} from '../../dist/core/production-data.js';
import {reviseSlabOpeningFinish} from '../../dist/core/interiors/slab-opening-finish.js';
const rect=(x,y,w,d)=>[[x,y],[x+w,y],[x+w,y+d],[x,y+d]];
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const rate=value=>({value,source:'synthetic rate',region:'synthetic',date:'2026-12-29'});
const root=process.env.TA_RECEIPT_DIR??'/tmp/ta/out';
for(const c of [
 {name:'residence',floors:3,level:1,origin:[13.375,17.625],w:4.5,d:4,hole:.20,extra:.15,side:'floor',z:.8,thickness:.2,diameter:.08,shift:.2,faceRate:80},
 {name:'office',floors:4,level:2,origin:[19.125,11.375],w:6,d:5.5,hole:.26,extra:.20,side:'ceiling',z:2.5,thickness:.25,diameter:.12,shift:.15,faceRate:null}
])test('nonzero XY and elevated slab finish '+c.name,async()=>{
 const {name,floors,level,origin,w,d,hole,extra,side,z,thickness,diameter,shift,faceRate}=c;
 const p=createBuildingProject({floorCount:floors});p.id=name;p.name='合成工程 '+name;p.schemaVersion=2;p.bim=emptyBimData();[p.buildings[0].x,p.buildings[0].y]=origin;
 const levelId=p.levels[level].id,base={levelId,typeId:null,materialId:null,phase:'new',locked:false,description:'synthetic',classification:null,properties:[]};
 p.spaces=[{...p.spaces[0],levelId,id:'target-room',name:'Target',kind:'other',programId:null,x:.5,y:.5,width:w,depth:d},{...p.spaces[0],levelId,id:'independent-room',name:'Independent',kind:'other',programId:null,x:9,y:.5,width:3,depth:3}];
 p.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:'synthetic'});
 p.bim.elements.push({...base,id:'pipe',name:'Pipe',category:'pipe',systemId:'water',geometry:{kind:'segment',start:[2,2,0],end:[2+shift,2,3.4],section:'circle',diameter,wallThickness:.004}}, {...base,id:'slab',name:'Slab',category:'slab',systemId:null,geometry:{kind:'extrusion',profile:rect(0,0,8,6),holes:[rect(2-hole/2,2-hole/2,hole,hole)],z,height:thickness}});
 const project=normalizeBuildingProject(p),pin=await hashJSON(project),b=project.buildings[0];
 const opening={project,expectedProjectSHA256:pin,crossings:[{pipeId:'pipe',slabId:'slab',geometrySource:'synthetic',insulationM:.02,insulationSource:'explicit',radialAllowanceM:.01,allowanceSource:'explicit'}],edit:{pipeId:'pipe',slabId:'slab',holeIndex:0,minWorldM:[b.x+2-hole/2,b.y+2-hole/2],maxWorldM:[b.x+2+hole/2+extra,b.y+2+hole/2],source:'synthetic enlargement'}};
 const oldEx={id:'mapped-hole',x:1.5-hole/2,y:1.5-hole/2,width:hole,depth:hole,source:'synthetic old hole mapping'};
 const surface=(offsetM,exclusions,value)=>({offsetM,elevationSource:'explicit plane',measurementSource:'synthetic measurement',finishSource:'synthetic finish',exclusions,rate:value===null?null:rate(value)});
 const selection={spaceId:'target-room',floor:surface(side==='floor'?z+thickness:.1,side==='floor'?[oldEx]:[],side==='floor'?faceRate:60),ceiling:surface(side==='ceiling'?z:2.6,side==='ceiling'?[oldEx]:[],side==='ceiling'?faceRate:60),requiredClearHeightM:1.5,clearHeightSource:'synthetic target'};
 const layers={floor:[{id:'f',materialId:'finish-floor',thicknessM:.02,wasteFraction:.1,source:'explicit test layer',rate:{valuePerM3:1000,source:'synthetic',region:'synthetic',date:'2026-12-29'}}],ceiling:[{id:'c',materialId:'finish-ceiling',thicknessM:.015,wasteFraction:null,source:'explicit test layer',rate:null}]};
 const finish={horizontalFinish:{expectedProjectSHA256:pin,expectedRevision:project.revision,currency:'CNY',selections:[selection]},materialLayers:layers};
 const mapping={spaceId:'target-room',surface:side,exclusionId:'mapped-hole',taskId:'finish-review',source:'explicit candidate surface mapping'};
 const request={opening,finish,expectedFinishSHA256:await hashJSON(finish),mapping};
 const result=await reviseSlabOpeningFinish(request);near(result.delta.netAreaDelta,-hole*extra);near(result.delta.beforeNetArea,w*d-hole*hole);near(result.delta.afterNetArea,w*d-(hole+extra)*hole);assert.equal(await hashJSON(project),pin);
 assert.equal(result.files.length,20);assert.equal(result.engineeringApproved,false);
 const expectedZ=project.levels[level].elevation+z+(side==='floor'?thickness:0);near(result.before.results.rooms[0][side].elevationM,expectedZ);near(result.after.results.rooms[0][side].elevationM,expectedZ);
 for(const [key,r] of [['before',result.before],['after',result.after]]){
  const dir=`${root}/${name}/${key}`;await mkdir(dir,{recursive:true});
  for(const f of result.files.filter(f=>f.name.startsWith(key+'/'))){assert.equal(await sha256(f.content),f.sha256);await writeFile(`${root}/${name}/${f.name}`,f.content);}
  await writeFile(`${dir}/expected.json`,JSON.stringify({projectSHA256:key==='before'?pin:result.candidateSHA256,diagrams:r.diagrams,side,area:r.results.rooms[0][side].netAreaM2,expectedZ,expectedHole:key==='before'?[hole,hole]:[hole+extra,hole]}));
 }
 const stale=structuredClone(request);stale.finish.horizontalFinish.expectedRevision++;stale.expectedFinishSHA256=await hashJSON(stale.finish);await assert.rejects(reviseSlabOpeningFinish(stale),/revision/);
 const wrong=structuredClone(request);wrong.finish.horizontalFinish.selections[0][side].offsetM+=.05;wrong.expectedFinishSHA256=await hashJSON(wrong.finish);await assert.rejects(reviseSlabOpeningFinish(wrong),/coincide/);
 console.log(JSON.stringify({name,levelId,expectedZ,before:result.delta.beforeNetArea,after:result.delta.afterNetArea,delta:result.delta.netAreaDelta,files:result.files.length}));
});
