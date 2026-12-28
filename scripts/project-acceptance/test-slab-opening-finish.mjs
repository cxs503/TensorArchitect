import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {runHorizontalFinishProduction} from '../../dist/core/interiors/horizontal-finish-production.js';
import {reviseSlabOpeningFinish} from '../../dist/core/interiors/slab-opening-finish.js';
const rect=(x,y,w,d)=>[[x,y],[x+w,y],[x+w,y+d],[x,y+d]];
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-8,String(x)+" != "+String(y));
const rate=value=>({value,source:'synthetic rate',region:'synthetic',date:'2026-12-28'});
for(const {name,floors,w,d,hole,extra,side,z,thickness,diameter,shift,faceRate} of [
 {name:'residence',floors:2,w:4,d:4,hole:.20,extra:.15,side:'floor',z:.8,thickness:.2,diameter:.08,shift:.2,faceRate:80},
 {name:'office',floors:3,w:6,d:5,hole:.26,extra:.20,side:'ceiling',z:2.5,thickness:.25,diameter:.12,shift:.15,faceRate:null}
])test(name,async()=>{
 const p=createBuildingProject({floorCount:floors});p.id=name;p.name='Synthetic '+name;p.schemaVersion=2;p.bim=emptyBimData();
 const levelId=p.levels[0].id;const base={levelId,typeId:null,materialId:null,phase:'new',locked:false,description:'synthetic',classification:null,properties:[]};
 p.spaces=[{...p.spaces[0],id:'target-room',name:'Target',kind:'other',programId:null,x:.5,y:.5,width:w,depth:d},{...p.spaces[0],id:'independent-room',name:'Independent',kind:'other',programId:null,x:9,y:.5,width:3,depth:3}];
 p.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:'synthetic'});
 p.bim.elements.push({...base,id:'pipe',name:'Pipe',category:'pipe',systemId:'water',geometry:{kind:'segment',start:[2,2,0],end:[2+shift,2,3.4],section:'circle',diameter,wallThickness:.004}},
 {...base,id:'slab',name:'Slab',category:'slab',systemId:null,geometry:{kind:'extrusion',profile:rect(0,0,8,6),holes:[rect(2-hole/2,2-hole/2,hole,hole)],z,height:thickness}});
 const project=normalizeBuildingProject(p),pin=await hashJSON(project),b=project.buildings[0];
 const opening={project,expectedProjectSHA256:pin,crossings:[{pipeId:'pipe',slabId:'slab',geometrySource:'synthetic',insulationM:.02,insulationSource:'explicit',radialAllowanceM:.01,allowanceSource:'explicit'}],edit:{pipeId:'pipe',slabId:'slab',holeIndex:0,minWorldM:[b.x+2-hole/2,b.y+2-hole/2],maxWorldM:[b.x+2+hole/2+extra,b.y+2+hole/2],source:'synthetic enlargement'}};
 const oldEx={id:'mapped-hole',x:1.5-hole/2,y:1.5-hole/2,width:hole,depth:hole,source:'synthetic old hole mapping'};
 const surface=(offsetM,exclusions,value)=>({offsetM,elevationSource:'explicit plane',measurementSource:'synthetic measurement',finishSource:'synthetic finish',exclusions,rate:value===null?null:rate(value)});
 const selection={spaceId:'target-room',floor:surface(side==='floor'?z+thickness:.1,side==='floor'?[oldEx]:[],side==='floor'?faceRate:60),ceiling:surface(side==='ceiling'?z:2.6,side==='ceiling'?[oldEx]:[],side==='ceiling'?faceRate:60),requiredClearHeightM:1.5,clearHeightSource:'synthetic target'};
 const layers={floor:[{id:'f',materialId:'finish-floor',thicknessM:.02,wasteFraction:.1,source:'explicit test layer',rate:{valuePerM3:1000,source:'synthetic',region:'synthetic',date:'2026-12-28'}}],ceiling:[{id:'c',materialId:'finish-ceiling',thicknessM:.015,wasteFraction:null,source:'explicit test layer',rate:null}]};
 const finish={horizontalFinish:{expectedProjectSHA256:pin,expectedRevision:project.revision,currency:'CNY',selections:[selection]},materialLayers:layers};
 const mapping={spaceId:'target-room',surface:side,exclusionId:'mapped-hole',taskId:'finish-review',source:'explicit candidate surface mapping'};
 const request={opening,finish,expectedFinishSHA256:await hashJSON(finish),mapping};
 const result=await reviseSlabOpeningFinish(request),delta=-hole*extra;near(result.delta.netAreaDelta,delta);near(result.delta.beforeNetArea,w*d-hole*hole);
 near(result.delta.materialDelta[0].installedVolumeDelta,delta*(side==='floor'?.02:.015));
 if(faceRate===null){assert.equal(result.delta.faceAmountDelta,null);assert.equal(result.after.results.selectedScopeTotal,null);assert.equal(result.delta.materialDelta[0].amountDelta,null);}else{near(result.delta.faceAmountDelta,delta*faceRate);near(result.delta.materialDelta[0].amountDelta,delta*.02*1.1*1000);}
 assert.equal(await hashJSON(project),pin);assert.equal(result.engineeringApproved,false);assert.equal(result.files.filter(f=>f.name.endsWith('.dxf')).length,10);assert.equal(result.files.length,20);
 const independent={...selection,spaceId:'independent-room',floor:surface(.1,[],60),ceiling:surface(2.6,[],60)};
 const read=(p,hash)=>runHorizontalFinishProduction({project:p,horizontalFinish:{...finish.horizontalFinish,expectedProjectSHA256:hash,expectedRevision:p.revision,selections:[independent]},materialLayers:layers});
 const a=await read(project,pin),c=await read(result.candidate,result.candidateSHA256);assert.deepEqual(a.results.rooms,c.results.rooms);assert.equal(a.results.knownSubtotal,c.results.knownSubtotal);
 await assert.rejects(reviseSlabOpeningFinish({...request,expectedFinishSHA256:'old'}),/pin/);
 await assert.rejects(reviseSlabOpeningFinish({...request,mapping:{...mapping,source:''}}),/source/);
 await assert.rejects(reviseSlabOpeningFinish({...request,mapping:{...mapping,surface:side==='floor'?'ceiling':'floor'}}),/coincide/);
 const bad=structuredClone(finish);bad.horizontalFinish.selections[0][side].exclusions[0].x+=.01;
 await assert.rejects(reviseSlabOpeningFinish({...request,finish:bad,expectedFinishSHA256:await hashJSON(bad)}),/match/);
 const cross=structuredClone(opening);cross.edit.maxWorldM[0]=b.x+.5+w+.1;
 await assert.rejects(reviseSlabOpeningFinish({...request,opening:cross}),/boundary/);
 await assert.rejects(reviseSlabOpeningFinish({...request,mapping:{...mapping,taskId:'invalid:sheet'}}),/路径/);
 const stale=structuredClone(finish);stale.horizontalFinish.expectedRevision++;
 await assert.rejects(reviseSlabOpeningFinish({...request,finish:stale,expectedFinishSHA256:await hashJSON(stale)}),/revision/);
 console.log(JSON.stringify({name,side,delta:result.delta,files:result.files.length}));
});
