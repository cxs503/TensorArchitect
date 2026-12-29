import test from 'node:test';
import assert from 'node:assert/strict';
import {hashJSON} from '../../dist/core/production-data.js';
import {measureWallFinishDetail} from '../../dist/core/interiors/wall-finish-detail.js';
import {createWindowFinishSheets} from '../../dist/core/interiors/window-finish-sheets.js';
import {writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
for(const c of [{name:'residential',L:6,H:3,T:.2,offset:2,width:1,newWidth:1.5,sill:1,height:1.2,x:12.3,y:4.2,z:3.6,vertical:false},{name:'office',L:9,H:4,T:.32,offset:3,width:1.8,newWidth:2.4,sill:.8,height:2,x:27.1,y:18.2,z:8.4,vertical:true}])test(c.name+' rough host sections follow actual window revision',async()=>{
 const p={format:'tensorarchitect-building',schemaVersion:2,units:'m',id:c.name,revision:1,buildings:[{id:'B',x:c.x,y:c.y}],levels:[{id:'L',buildingId:'B',elevation:c.z}],walls:[{id:'W',levelId:'L',x1:0,y1:0,x2:c.vertical?0:c.L,y2:c.vertical?c.L:0,height:c.H,thickness:c.T}],openings:[{id:'F',wallId:'W',kind:'window',offset:c.offset,width:c.width,sill:c.sill,height:c.height},{id:'D',wallId:'W',kind:'door',offset:.2,width:.8,sill:0,height:2.9}],bim:{assignments:[],authoring:{nodes:[{id:'N0',buildingId:'B',x:0,y:0},{id:'N1',buildingId:'B',x:c.vertical?0:c.L,y:c.vertical?c.L:0}],walls:[{id:'W',levelId:'L',startNodeId:'N0',endNodeId:'N1',heightMode:'fixed',height:c.H,thickness:c.T}],openings:[]}}};
 p.openings.forEach(o=>o.anchor='start');p.bim.authoring.openings=structuredClone(p.openings);const before=JSON.stringify(p),revision={projectId:p.id,roomId:'R',wallId:'W',levelId:'L',openingId:'F',frameId:'candidate',candidateOnly:true,engineeringApproved:false,readyForConstruction:false};
 const out=[];
 for(const side of ['before','after']){
  const q=structuredClone(p);if(side==='after'){q.revision++;q.openings[0].width=c.newWidth;q.bim.authoring.openings[0].width=c.newWidth;}
  const digest=await hashJSON(q),f=measureWallFinishDetail(q,{wallId:'W',side:'left',expectedRevision:q.revision,sourceProjectKey:digest,bottomM:0,topM:c.H,skirtingHeightM:.1,revealDetails:[{openingId:'F',depthM:{start:.05,end:.05,head:.05,sill:.05},source:'synthetic'},{openingId:'D',depthM:{start:.05,end:.05,head:.05,sill:0},source:'synthetic'}],measurementSource:'synthetic',currency:'CNY',rates:{wall:null,skirting:null,reveal:null}});
  // Independent fixture receipt: bind the same explicit geometry used for measurement.
  const hostSheetSource={wallId:'W',levelId:'L',buildingId:'B',buildingXYM:[c.x,c.y],levelElevationM:c.z,
    startNode:{id:'N0',xyM:[0,0]},endNode:{id:'N1',xyM:[c.vertical?0:c.L,c.vertical?c.L:0]},heightM:c.H,thicknessM:c.T,
    openings:[{id:'F',kind:'window',offsetM:c.offset,widthM:side==='after'?c.newWidth:c.width,heightM:c.height,sillM:c.sill},
      {id:'D',kind:'door',offsetM:.2,widthM:.8,heightM:2.9,sillM:0}]};
  revision[side]={projectSHA256:digest,sourceSHA256:digest,coordinationSHA256:digest,finish:f,hostSheetSource};
  const missingSource=structuredClone(revision);delete missingSource[side].hostSheetSource;
  assert.throws(()=>createWindowFinishSheets(missingSource,q,side,digest),/stale host sheet geometry/);
  const changed=structuredClone(q);changed.openings[0].width+=.1;changed.bim.authoring.openings[0].width+=.1;
  assert.throws(()=>createWindowFinishSheets(revision,changed,side,digest),/stale host sheet geometry/);
  const result=createWindowFinishSheets(revision,q,side,digest),[plan,section]=result.index.sheets.slice(-2),w=q.openings[0].width;
  assert.equal(result.index.sheets.length,7);assert.equal(result.files.length,14);assert.equal(result.index.readyForConstruction,false);
  near(plan.diagram.cut.worldElevationM,c.z+c.sill+c.height/2);near(section.diagram.cut.fixedM,c.offset+w/2);
  const sum=a=>a.reduce((s,[lo,hi])=>s+hi-lo,0);
  near(sum(plan.diagram.cut.solidIntervalsM),c.L-w-.8);near(sum(section.diagram.cut.solidIntervalsM),c.H-c.height);
  near(plan.sourceReferences[0].dimensions[0].lengthMm,w*1000);near(section.sourceReferences[0].dimensions[0].lengthMm,c.height*1000);near(section.sourceReferences[0].dimensions[1].lengthMm,c.T*1000);
  const missingMode=structuredClone(q);delete missingMode.bim.authoring.walls[0].heightMode;assert.throws(()=>createWindowFinishSheets(revision,missingMode,side,digest),/fixed wall required/);
  const stale=structuredClone(q);stale.revision++;assert.throws(()=>createWindowFinishSheets(revision,stale,side,digest));
  const invalid=structuredClone(q);invalid.bim.authoring.openings[0].width=null;assert.throws(()=>createWindowFinishSheets(revision,invalid,side,digest));
  if(process.env.TA_CUT_DIR){const dir=join(process.env.TA_CUT_DIR,c.name,side);mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'index.json'),JSON.stringify(result.index));for(const f of result.files)writeFileSync(join(dir,f.name.split('/').at(-1)),f.content);}
  out.push({plan,section,net:f.netFaceM2});
 }
 near(out[1].net-out[0].net,-(c.newWidth-c.width)*c.height);assert.deepEqual(out[0].section.diagram.lines,out[1].section.diagram.lines);assert.equal(JSON.stringify(p),before);
});

import './window-anchor-replay.test.mjs';
