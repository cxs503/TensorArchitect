import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const archiveDir=process.argv[2];
if(archiveDir)await mkdir(archiveDir,{recursive:false});
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {emptyAuthoringData} from '../../dist/core/bim-authoring.js';
import {createDesignProduction,createProductionTask,normalizeDesignProduction,runDesignProduction} from '../../dist/core/design-production.js';
import {sha256,hashJSON,utf8} from '../../dist/core/production-data.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {createLinkedArchitectureSchedule} from './linked-architecture-schedule.mjs';
import {createLinkedStageBudgetRevision} from './linked-stage-budget-revision.mjs';
import {linkStageFinishCosts} from './linked-stage-finish-cost.mjs';
const source='Independent synthetic conditions, not approval',createdAt='2026-12-31T00:00:00Z',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
const near=(a,b)=>assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-7,`${a} != ${b}`);
const fixtures=[{kind:'residential',floors:1,width:16,depth:14,height:2.7,winWidth:1.2,winHeight:1,delta:.4,profiles:[[[1,1],[6,1],[6,5],[1,5]],[[8,1],[14,1],[14,6],[8,6]]]}, {kind:'office',floors:2,width:28,depth:20,height:3.1,winWidth:2,winHeight:1.4,delta:.5,profiles:[[[1,1],[10,1],[10,4],[6,4],[6,9],[1,9]],[[13,2],[24,2],[24,8],[13,8]]]}];
function fixture(f){
 const p=createBuildingProject({name:'Synthetic '+f.kind,floorCount:f.floors});
 Object.assign(p,{id:'synthetic-'+f.kind,spaces:[],walls:[],openings:[],program:[],schemaVersion:2,bim:emptyBimData()});p.brief.use=f.kind;p.buildings[0].width=f.width;p.buildings[0].depth=f.depth;
 const a=p.bim.authoring=emptyAuthoringData(),building=p.buildings[0];
 for(const [li,l] of p.levels.entries())for(const [i,profile] of f.profiles.entries()){
  const k='R'+li+'-'+i;
  const walls=profile.map(([x,y],j)=>{const [ex,ey]=profile[(j+1)%profile.length],dx=ex-x,dy=ey-y,len=Math.hypot(dx,dy),start={id:k+'S'+j,buildingId:building.id,x:x+.1*dy/len,y:y-.1*dx/len},stop={id:k+'E'+j,buildingId:building.id,x:ex+.1*dy/len,y:ey-.1*dx/len};a.nodes.push(start,stop);return {id:k+'W'+j,levelId:l.id,startNodeId:start.id,endNodeId:stop.id,kind:'external',heightMode:'fixed',height:f.height,thickness:.2};});
  a.walls.push(...walls);a.openings.push({id:k+'O',wallId:walls[0].id,kind:'window',offset:.5,width:f.winWidth,height:f.winHeight,sill:.8});a.rooms.push({id:k,kind:f.kind,levelId:l.id,profile,holes:[]});
 }
 for(const [li,l] of p.levels.entries()){
  const segment=(id,category,start,end,section)=>({id,name:id,category,levelId:l.id,phase:'new',geometry:{kind:'segment',start,end,...section}});
  p.bim.elements.push(segment('B'+li,'beam',[1,1,2.6],[5+li,1,2.6],{section:'rectangle',width:.3,height:.4,wallThickness:0}),segment('P'+li,'pipe',[1,3,2.3],[4+li,3,2.3],{section:'circle',diameter:.1,wallThickness:.005}),segment('D'+li,'duct',[1,5,2.1],[5+li,5,2.1],{section:'rectangle',width:.3,height:.2,wallThickness:.003}));
 }
 return normalizeBuildingProject(p);
}
async function makeWorkspace(p,f){
 const w=createDesignProduction({project:p}),common={expectedRevision:p.revision,expectedProjectSHA256:await hashJSON(p),currency:'CNY'};
 w.tasks.push(await createLinkedArchitectureSchedule(p,{expectedModelSHA256:await sha256(JSON.stringify(p)),taskId:'schedule',basis:{status:'provisional',source}}));
 for(const room of p.bim.authoring.rooms){const edges=p.bim.authoring.walls.filter(a=>a.id.startsWith(room.id+'W')).map((a,i)=>({edgeIndex:i,wallId:a.id,side:'left',skirtingHeightM:.1,measurementSource:source,rates:{wall:rate(50),skirting:rate(20),reveal:rate(30)},revealDetails:p.bim.authoring.openings.filter(o=>o.wallId===a.id).map(o=>({openingId:o.id,depthM:{start:.1,end:.1,head:.1,sill:.1},source}))}));
  const t=createProductionTask('interiors.finishes',{taskId:'finish-'+room.id,project:p});t.spaceIds=[room.id];t.input={project:null,horizontalFinish:{...common,geometryMode:'authored-polygon',selections:[{spaceId:room.id,floor:face(0,40),ceiling:face(f.height-.1,50),requiredClearHeightM:2.4,clearHeightSource:source}]},wallFinish:{...common,spaceId:room.id,bottomM:0,topM:f.height-.1,edges}};w.tasks.push(t);
 }
 return normalizeDesignProduction(w);
}
async function save(workspace){
 const p=workspace.project,revision=p.revision,platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:p.id,name:p.name,stage:'design',revision,createdAt,updatedAt:createdAt,aliases:[{kind:'building',id:'model',scope:'local'}]},modelText=JSON.stringify(p),buildingRecord={id:'model',project:p,revision,sha256:await sha256(modelText),bytes:utf8.encode(modelText).length};
 const record={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:p.id,kind:'production',revision,createdAt,updatedAt:createdAt,source:{page:'design-production'},migrationKey:null,payload:{format:'tensorarchitect-production-session',schemaVersion:1,workspace,editTexts:{},synthetic:true}},serialized=JSON.stringify(record),productionRecord={...record,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
 return {workspace,baseline:await captureProductionBaseline({workspace,platformProject,buildingRecord,productionRecord})};
}
for(const f of fixtures){
 const p=fixture(f),original=await hashJSON(p),q=structuredClone(p);q.bim.authoring.openings[0].width+=f.delta;q.revision++;
 const a=await makeWorkspace(p,f),b=await makeWorkspace(normalizeBuildingProject(q),f);
 const item=(id,objectId,unitRate)=>({id,name:id,objectIds:[objectId],discipline:'architecture',quantitySource:'area',unit:'m2',unitRate,currency:'CNY',kind:'material',factor:1,priceSource:source,priceDate:'2026-12-31',measurementBasis:source,scopeCode:id});
 const otherItems=p.bim.elements.map(e=>({...item(e.id,e.id,e.category==='beam'?500:e.category==='pipe'?80:null),discipline:e.category==='beam'?'structure':e.category==='pipe'?'plumbing':'hvac',quantitySource:e.category==='beam'?'netVolume':'length',unit:e.category==='beam'?'m3':'m'}));
 const context={budget:{currency:'CNY',scope:'Selected windows and native structure and MEP geometry; separate finish prices',scopeDeclaredComplete:false,measurementMode:'raw',items:[item('changed','R0-0O',100),item('unchanged','R0-1O',100),...otherItems]}};
 const out=await createLinkedStageBudgetRevision(await save(a),await save(b),{context,createdAt,scheduleTaskId:'schedule'}),A=out.link.before.finishCosts,B=out.link.after.finishCosts;
 assert.equal(A.rows.length,f.floors*f.profiles.length);assert.equal(B.rows.length,A.rows.length);assert.deepEqual(A.unrepresentedRoomIds,[]);assert.deepEqual(B.conflicts,[]);assert.equal(out.link.wholeProjectBudget,null);
 const expected=-50*f.delta*f.winHeight+30*.2*f.delta;near(out.link.finishComparison.selectedDelta,expected);near(out.link.comparison.knownSubtotalDelta,100*f.delta*f.winHeight);
 const G=out.link.before.geometryCosts,H=out.link.after.geometryCosts,byId=(rows,id)=>rows.find(r=>r.id===id);
 assert.equal(G.rows.length,2+3*f.floors);assert.equal(H.rows.length,G.rows.length);
 assert.match(G.budgetFileSHA256,/^[a-f0-9]{64}$/);assert.notEqual(G.budgetFileSHA256,H.budgetFileSHA256);
 for(let i=0;i<f.floors;i++){near(byId(G.rows,'B'+i).quantity,(4+i)*.3*.4);near(byId(G.rows,'B'+i).cost,(4+i)*.3*.4*500);near(byId(G.rows,'P'+i).cost,(3+i)*80);assert.equal(byId(G.rows,'D'+i).cost,null);}
 for(const row of G.rows.filter(r=>r.id!=='changed'))assert.deepEqual(byId(H.rows,row.id),row);
 assert.equal(out.link.comparison.byDiscipline.find(d=>d.discipline==='hvac').comparableSelectedDelta,null);
 assert.equal(out.link.comparison.byDiscipline.find(d=>d.discipline==='electrical').beforeKnownSubtotal,null);
 assert.equal(H.wholeProjectBudget,null);assert.equal(out.link.comparison.comparableSelectedDelta,null);
 await assert.rejects(createLinkedStageBudgetRevision(await save(a),{workspace:b,baseline:(await save(a)).baseline},{context,createdAt,scheduleTaskId:'schedule'}),/基线|不同|改变|版本/);
 for(const row of A.rows.filter(r=>r.spaceId!=='R0-0'))near(B.rows.find(r=>r.spaceId===row.spaceId).knownSubtotal,row.knownSubtotal);
 assert.equal(await hashJSON(p),original);assert.equal(out.linkSHA256,await hashJSON(out.link));
 await assert.rejects(linkStageFinishCosts(b,out.before.stage.report),/workspace mismatch/);
 const missing=structuredClone(b);missing.tasks.find(t=>t.id==='finish-R0-0').input.wallFinish.edges[0].rates.wall=null;
 const m=normalizeDesignProduction(missing),mr=await runDesignProduction(m,{createdAt}),M=await linkStageFinishCosts(m,mr);assert.equal(M.selectedTotal,null);assert.ok(M.knownSubtotal<B.knownSubtotal);assert.ok(M.rows.find(r=>r.spaceId==='R0-0').unpricedLines>0);
 for(const row of B.rows.filter(r=>r.spaceId!=='R0-0'))near(M.rows.find(r=>r.spaceId===row.spaceId).knownSubtotal,row.knownSubtotal);
 const dup=structuredClone(b),copy=structuredClone(dup.tasks.find(t=>t.id==='finish-R0-0'));copy.id='duplicate-room';dup.tasks.push(copy);const d=normalizeDesignProduction(dup),D=await linkStageFinishCosts(d,await runDesignProduction(d,{createdAt}));assert.equal(D.knownSubtotal,null);assert.equal(D.selectedTotal,null);assert.ok(D.conflicts.some(x=>x.reason==='duplicate-room'));
 if(archiveDir){for(const [revision,pair] of [['before',out.before],['after',out.after]]){
  assert.equal(pair.receipt.drawingRegister.reconstructed,true);
  const file=join(archiveDir,f.kind+'-'+revision+'.zip');
  await writeFile(file,pair.stage.bytes,{flag:'wx'});
  console.log(JSON.stringify({kind:f.kind,revision,archive:file,drawingRegister:pair.receipt.drawingRegister}));
 }}
 console.log(JSON.stringify({kind:f.kind,rooms:B.rows.length,quantityRows:B.rows.reduce((s,r)=>s+r.quantityRows,0),stageMembers:[out.before.stage.files.length,out.after.stage.files.length],constructionMembers:[out.link.before.constructionMembers,out.link.after.constructionMembers],finishDelta:out.link.finishComparison.selectedDelta,windowDelta:out.link.comparison.knownSubtotalDelta,missingPriceLines:M.rows.reduce((s,r)=>s+r.unpricedLines,0),duplicateConflicts:D.conflicts.length,geometryRows:H.rows.length,unchangedGeometryRows:H.rows.length-1,unpricedHVAC:f.floors}));
}
