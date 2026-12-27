import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
const [root,out]=process.argv.slice(2);
assert.ok(root&&out,'usage: node replay-window-edit.mjs <dist> <new-output-dir>');
mkdirSync(out); // exclusive directory: never overwrite prior evidence
const put=(name,content)=>writeFileSync(join(out,name),content,{flag:'wx'});
const load=n=>import(pathToFileURL(join(root,'core',n+'.js')).href);
const {createBimProject}=await load('bim-model'),{emptyAuthoringData}=await load('bim-authoring'),{normalizeBuildingProject}=await load('building-project'),{hashJSON,sha256}=await load('production-data'),{reviewAuthoredRoomFinishBoundary,measureAuthoredCombinedRoomFinishBudget}=await load('interiors/authored-room-finish-bridge'),{applyAuthoringCommands}=await load('bim-authoring-commands'),{exportBIMIFC,importBIMIFC}=await load('bim-exchange');
const {exportBimDrawingDXF}=await load('bim-drawings');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`),source='explicit synthetic input';
for(const [name,floors,W,D,H,initial,delta] of [['office',1,4,5,1.2,1.0,.3],['storage',3,6,4,1.5,1.4,.4]]){
 let p=createBimProject({id:'SYN-WINDOW-'+name,name,floorCount:floors,width:40,depth:28});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.bim.authoring=emptyAuthoringData();p.bim.suppressedDerivedIds=p.levels.map(l=>'slab-'+l.id);p.bim.elements=[];
 const a=p.bim.authoring,l=p.levels.at(-1),b=p.buildings[0],meta={typeId:null,materialId:null,phase:'new',locked:false};
 a.nodes=[[.9,.9],[1.1+W,.9],[1.1+W,1.1+D],[.9,1.1+D]].map(([x,y],i)=>({id:'N'+i,name:'N'+i,buildingId:b.id,x,y,gridXId:null,gridYId:null,locked:false}));
 a.walls=a.nodes.map((n,i)=>({...meta,id:'W'+i,name:'W'+i,levelId:l.id,startNodeId:n.id,endNodeId:a.nodes[(i+1)%4].id,thickness:.2,heightMode:'fixed',height:3,kind:'external'}));
 a.rooms=[{...meta,id:'R',name:'R',levelId:l.id,kind:name,profile:[[1,1],[1+W,1],[1+W,1+D],[1,1+D]],holes:[]}];
 a.openings=[{...meta,id:'WIN',name:'WIN',wallId:'W0',kind:'window',anchor:'start',offset:1,width:initial,height:H,sill:.8}];p=normalizeBuildingProject(p);
 const rate=value=>({value,source,region:'synthetic',date:'2026-12-27'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]});
 async function options(p){const o={expectedProjectSHA256:await hashJSON(p),expectedRevision:p.revision,spaceId:'R',selectionSource:source},r=await reviewAuthoredRoomFinishBoundary(p,o);return {...o,currency:'CNY',floor:face(0,40),ceiling:face(2.5,50),requiredClearHeightM:2.4,clearHeightSource:source,skirtingHeightM:.1,selections:r.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:s.wallId==='W0'?[{openingId:'WIN',depthM:{start:.1,end:.1,head:.1,sill:.1},source}]:[]})))};}
 const orig=await hashJSON(p),o=await options(p),before=await measureAuthoredCombinedRoomFinishBudget(p,o);
 const changed=applyAuthoringCommands(p,[{op:'update',collection:'openings',id:'WIN',changes:{width:initial+delta}}],{expectedRevision:p.revision});assert.equal(await hashJSON(p),orig);
 const originalIFC=exportBIMIFC(p,{createdAt:'2026-12-27T00:00:00Z'}),originalReopen=importBIMIFC(originalIFC);assert.equal(originalReopen.validation.status,'passed');assert.equal(await hashJSON(originalReopen.project),orig);
 const ifc=exportBIMIFC(changed,{createdAt:'2026-12-27T00:00:00Z'}),reopen=importBIMIFC(ifc);assert.equal(reopen.validation.status,'passed',JSON.stringify(reopen.diagnostics));assert.equal(await hashJSON(reopen.project),await hashJSON(changed));
 const q=await options(reopen.project),after=await measureAuthoredCombinedRoomFinishBudget(reopen.project,q);await assert.rejects(measureAuthoredCombinedRoomFinishBudget(reopen.project,o),/stale source/);
 const area=(r,role)=>r.quantities.find(x=>x.role===role).areaM2;
 near(area(before,'floor'),W*D);near(area(after,'floor'),W*D);near(area(after,'ceiling'),area(before,'ceiling'));near(area(after,'wall')-area(before,'wall'),-H*delta);near(area(after,'skirting'),area(before,'skirting'));near(area(after,'reveal')-area(before,'reveal'),.2*delta);near(after.knownSubtotal-before.knownSubtotal,delta*(-H*10+.2*30));
 const missing=structuredClone(q);missing.floor.rate=null;const partial=await measureAuthoredCombinedRoomFinishBudget(reopen.project,missing);assert.equal(partial.selectedScopeTotal,null);near(after.knownSubtotal-partial.knownSubtotal,W*D*40);assert.equal(partial.engineeringApproved,false);
 for(const [side,model,ifcBytes,budget] of [['before',originalReopen.project,originalIFC,before],['after',reopen.project,ifc,after]]){
  const files={};
  for(const kind of ['plan','elevation']){
   const filename=name+'-'+side+'-'+kind+'.dxf',drawing=exportBimDrawingDXF(model,{kind,levelId:l.id,axis:'y',cutHeight:1.2,scale:50,objectIds:['WIN','W0','R']});
   put(filename,drawing);files[filename]=await sha256(drawing);
  }
  files[name+'-'+side+'.ifc']=await sha256(ifcBytes);files[name+'-'+side+'-budget.json']=await sha256(JSON.stringify(budget,null,2));
  put(name+'-'+side+'-drawing-evidence.json',JSON.stringify({projectId:model.id,revision:model.revision,projectSHA256:await hashJSON(model),levelId:l.id,objectId:'WIN',unit:'mm',files},null,2));
 }
 put(name+'-before.ifc',originalIFC);put(name+'-after.ifc',ifc);put(name+'-before-budget.json',JSON.stringify(before,null,2));put(name+'-after-budget.json',JSON.stringify(after,null,2));put(name+'-missing-price.json',JSON.stringify(partial,null,2));
 console.log(JSON.stringify({name,revision:[p.revision,changed.revision],floorM2:W*D,openingAreaDeltaM2:H*delta,wallDeltaM2:area(after,'wall')-area(before,'wall'),revealDeltaM2:area(after,'reveal')-area(before,'reveal'),costDelta:after.knownSubtotal-before.knownSubtotal,missingFloorKnownSubtotal:partial.knownSubtotal,oldInputRejected:true,nativeIFC:true}));
}
