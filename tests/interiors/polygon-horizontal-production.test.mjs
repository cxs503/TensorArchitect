import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createBimProject} from '../../dist/core/bim-model.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {createDesignProduction,createProductionTask,runDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {readBCFArchive} from '../../dist/core/bim-exchange.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {emptyHorizontalFinishInput} from '../../dist/core/interiors/horizontal-finish-production.js';
const source='independent public synthetic basis';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const price=value=>({value,source,region:'synthetic',date:'2026-12-27'});
const layer=(id,thicknessM,wasteFraction,valuePerM3)=>({id,materialId:id,thicknessM,wasteFraction,source,rate:{valuePerM3,source,region:'synthetic',date:'2026-12-27'}});
function model(kind){
  const office=kind==='office',p=createBimProject({id:'SYN-PROD-'+kind,name:kind,floorCount:office?2:3,width:32,depth:24});
  p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.elements=[];p.bim.assignments=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);
  const a=p.bim.authoring,l=p.levels[0],meta={typeId:null,materialId:null,phase:'new',locked:false};
  const room=(id,levelId,profile,holes=[],boundary=[])=>({...meta,id,name:id,levelId,kind,profile,holes,boundary});
  a.rooms.push(room('S',p.levels.at(-1).id,[[2,2],[5,2],[5,5],[2,5]]));
  if(office)a.rooms.push(room('R',l.id,[[2,2],[10,2],[10,6],[7,6],[7,8],[2,8]],[[[3,3],[4,3],[4,4],[3,4]]]));
  else {
    a.nodes=[[2,2],[12,2],[2,9.5]].map(([x,y],i)=>({id:'N'+i,name:'N'+i,buildingId:p.buildings[0].id,x,y,gridXId:null,gridYId:null,locked:false}));
    a.walls=a.nodes.map((n,i)=>({...meta,id:'W'+i,name:'W'+i,levelId:l.id,startNodeId:n.id,endNodeId:a.nodes[(i+1)%3].id,thickness:.2,heightMode:'fixed',height:3,kind:'external'}));
    a.rooms.push(room('R',l.id,[],[[[3.5,3.5],[4.5,3.5],[3.5,4.5]]],a.walls.map(w=>({wallId:w.id,reverse:false}))));
  }
  return normalizeBuildingProject(p);
}
async function workspace(p,kind){
  const w=createDesignProduction({project:p});
  for(const id of ['R','S']){
    const t=createProductionTask('interiors.finishes',{taskId:'finish-'+id,project:p});t.spaceIds=[id];
    t.input=emptyHorizontalFinishInput(p,await hashJSON(p),id);
    t.input.horizontalFinish.currency='CNY';t.input.horizontalFinish.geometryMode='authored-polygon';
    const face=(offsetM,value,exclusions)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:price(value),exclusions});
    const cut=id==='S'?[]:[{id:'cut',x:kind==='office'?3:.3,y:kind==='office'?1:.3,width:kind==='office'?1.5:.5,depth:kind==='office'?1:.5,source}];
    t.input.horizontalFinish.selections=[{spaceId:id,floor:face(.08,80,cut),ceiling:face(2.8,100,[]),requiredClearHeightM:2.6,clearHeightSource:source}];
    t.input.materialLayers={floor:[layer('tile',.02,.1,1000)],ceiling:[layer('board',.025,.2,800)]};w.tasks.push(t);
  }
  return w;
}
function validate(result,gross,voidM2,cutM2){
  const {results:r,tables,diagrams}=result,netF=gross-voidM2-cutM2,netC=gross-voidM2;
  assert.equal(r.geometryMode,'authored-polygon');assert.equal(r.wholeProjectBudget,null);assert.equal(r.engineeringApproved,false);
  near(r.selectedScopeTotal,netF*80+netC*100);
  near(tables[0].rows[0].grossM2,gross);near(tables[0].rows[0].modelHoleM2,voidM2);near(tables[0].rows[0].selectedExclusionM2,cutM2);
  const material=r.materialTakeoff;assert.equal(material.geometryMode,'authored-polygon');assert.equal(material.projectSHA256,r.projectSHA256);
  near(material.lines[0].areaM2,netF);near(material.lines[0].installedVolumeM3,netF*.02);near(material.lines[0].procurementVolumeM3,netF*.02*1.1);
  near(material.lines[1].areaM2,netC);near(material.selectedMaterialTotal,netF*.02*1.1*1000+netC*.025*1.2*800);assert.equal(material.wholeProjectBudget,null);
  const room=r.rooms[0];
  for(const [i,side] of ['floor','ceiling'].entries()){
    const f=room[side],rings=[f.outerVertices,...f.modelHoles.map(h=>h.vertices),...f.exclusions.map(h=>h.vertices)];
    assert.deepEqual(diagrams[i].lines,rings.flatMap(ring=>ring.map((p,j)=>({a:p.slice(0,2),b:ring[(j+1)%ring.length].slice(0,2)}))));
  }
  assert.ok(diagrams[2].lines.every(l=>l.b[0]>l.a[0]));assert.match(diagrams[2].notes[0],/非实体剖面/);
}
for(const kind of ['office','storage'])test(`polygon production and material handoff: ${kind}`,async()=>{
  const office=kind==='office',p=model(kind),w=await workspace(p,kind),snapshot=JSON.stringify(p),gross=office?42:34.56,voidM2=office?1:.5,cutM2=office?1.5:.25;
  const packet=await createProductionDelivery(w),a=packet.report.tasks[0],s=packet.report.tasks[1];
  assert.equal(a.status,'calculated',a.error?.message);assert.equal(s.status,'calculated',s.error?.message);validate(a.result,gross,voidM2,cutM2);
  const archive=await readBCFArchive(packet.bytes);
  for(const file of ['calculation-book.html','tables/horizontal-finish-quantities.csv','tables/horizontal-finish-materials.csv'])assert.ok(archive.has('tasks/finish-R/'+file),file);
  const sheets=packet.sheets.filter(v=>v.taskId==='finish-R');assert.ok(sheets.length>=3);for(const sheet of sheets){assert.ok(archive.has(sheet.dxf));assert.ok(archive.has(sheet.svg));}
  const legacy=structuredClone(w);delete legacy.tasks[0].input.horizontalFinish.geometryMode;assert.equal((await runDesignProduction(legacy)).tasks[0].status,'blocked');
  const wrong=structuredClone(w);wrong.tasks[0].input.horizontalFinish.geometryMode='unknown';assert.match((await runDesignProduction(wrong)).tasks[0].error.message,/unsupported finish geometry mode/);
  const edits=office?[{op:'update',collection:'rooms',id:'R',changes:{profile:[[2,2],[10,2],[10,6],[7,6],[7,9],[2,9]]}}]:[{op:'update',collection:'nodes',id:'N1',changes:{x:14}}];
  const edited=applyAuthoringCommands(p,edits,{expectedRevision:p.revision});assert.equal(JSON.stringify(p),snapshot);
  const dir=mkdtempSync(join(tmpdir(),'ta-polygon-prod-'));try{
    const file=join(dir,'model.json');writeFileSync(file,JSON.stringify(edited));const reopened=normalizeBuildingProject(JSON.parse(readFileSync(file,'utf8')));
    w.project=reopened;assert.equal((await runDesignProduction(w)).tasks[0].status,'stale');
    for(const t of w.tasks)t.projectKey=buildingProjectKey(reopened);
    assert.match((await runDesignProduction(w)).tasks[0].error.message,/stale/);
    for(const t of w.tasks){t.input.horizontalFinish.expectedRevision=reopened.revision;t.input.horizontalFinish.expectedProjectSHA256=await hashJSON(reopened);}
    const next=await runDesignProduction(w),b=next.tasks[0],independent=next.tasks[1],radius=(12+7.5-Math.hypot(12,7.5))/2,newGross=office?47:12*7.5/2*((radius-.1)/radius)**2;
    assert.equal(b.status,'calculated',b.error?.message);validate(b.result,newGross,voidM2,cutM2);assert.notEqual(b.resultSHA256,a.resultSHA256);
    assert.deepEqual(independent.result.results.lines,s.result.results.lines);assert.deepEqual(independent.result.results.materialTakeoff.lines,s.result.results.materialTakeoff.lines);
    const partial=structuredClone(w);partial.tasks[0].input.horizontalFinish.selections[0].floor.rate=null;partial.tasks[0].input.materialLayers.floor[0].wasteFraction=null;
    const pending=(await runDesignProduction(partial)).tasks[0];assert.equal(pending.result.results.selectedScopeTotal,null);assert.equal(pending.result.results.materialTakeoff.selectedMaterialTotal,null);near(pending.result.results.materialTakeoff.lines[0].installedVolumeM3,(newGross-voidM2-cutM2)*.02);
    const bad=structuredClone(w);bad.tasks[0].input.materialLayers.ceiling[0].thicknessM=1;assert.match((await runDesignProduction(bad)).tasks[0].error.message,/layer build-up outside/);
    const mismatch=structuredClone(w);mismatch.tasks[0].input.horizontalFinish.selections[0].spaceId='S';assert.equal((await runDesignProduction(mismatch)).tasks[0].status,'blocked');
    console.log(JSON.stringify({kind,gross,newGross,areaCost:a.result.results.selectedScopeTotal,revisedAreaCost:b.result.results.selectedScopeTotal,materialCost:a.result.results.materialTakeoff.selectedMaterialTotal,revisedMaterialCost:b.result.results.materialTakeoff.selectedMaterialTotal,sheets:sheets.length,independentUnchanged:true}));
  }finally{rmSync(dir,{recursive:true,force:true});}
});
