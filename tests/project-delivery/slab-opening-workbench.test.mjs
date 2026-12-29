import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject,normalizeBuildingProject} from '../../dist/core/building-project.js';
import {emptyBimData} from '../../dist/core/bim-schema.js';
import {hashJSON,sha256,utf8} from '../../dist/core/production-data.js';
import {prepareSlabOpeningCandidate} from '../../dist/core/mep-layout/slab-opening-candidate.js';
import {checkSlabPenetrations} from '../../dist/core/mep-layout/slab-penetration.js';
import {calculateConstructionBudget,normalizeConstructionBudget} from '../../dist/core/construction-cost.js';
import {createProductionTask,createDesignProduction,createProductionDelivery} from '../../dist/core/design-production.js';
import {createProductionController,rebindCurrentProductionModel,prepareSlabStageForm,previewSlabStageForm,previewSlabStageBatchForm,removeSlabStageBatchPair} from '../../dist/design-production-ui.js';
import {captureProductionBaseline} from '../../dist/core/project-delivery/production-baseline.js';
import {receiveStageDelivery} from '../../dist/core/project-delivery/stage-receipt.js';
const src='Explicit synthetic numerical and price basis; not engineering approval',time='2026-12-28T00:00:00Z',rect=(x,y,w,d)=>[[x,y],[x+w,y],[x+w,y+d],[x,y+d]],near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),String(a)+' != '+String(b));
function mesh(g){
 const ranges=g.holes.map(h=>[Math.min(...h.map(p=>p[0])),Math.max(...h.map(p=>p[0])),Math.min(...h.map(p=>p[1])),Math.max(...h.map(p=>p[1]))]);
 const uniqueCoords=a=>[...new Set(a.map(x=>Math.round(x*1e12)/1e12))].sort((a,b)=>a-b);
 const xs=uniqueCoords([0,Math.max(...g.profile.map(p=>p[0])),...ranges.flatMap(r=>r.slice(0,2))]),ys=uniqueCoords([0,Math.max(...g.profile.map(p=>p[1])),...ranges.flatMap(r=>r.slice(2))]);
 const subdivide=a=>a.flatMap((x,i)=>i===a.length-1?[x]:Array.from({length:Math.ceil((a[i+1]-x)/1)},(_,j)=>x+(a[i+1]-x)*j/Math.ceil((a[i+1]-x)/1)));
 const X=subdivide(xs),Y=subdivide(ys),nodes=[],elements=[],id=(i,j)=>'n-'+i+'-'+j;
 for(let j=0;j<Y.length;j++)for(let i=0;i<X.length;i++)nodes.push({id:id(i,j),xM:X[i],yM:Y[j],fixed:[false,false,false],supportSource:src});
 for(let j=0;j<Y.length-1;j++)for(let i=0;i<X.length-1;i++){
 const x=(X[i]+X[i+1])/2,y=(Y[j]+Y[j+1])/2;if(ranges.some(([a,b,c,d])=>x>a&&x<b&&y>c&&y<d))continue;
 elements.push({id:'e-'+i+'-'+j,nodeIds:[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)],pressurePa:1000,source:src});}
 const used=new Set(elements.flatMap(e=>e.nodeIds));return {format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:g.height,EPa:30e9,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:2e7,nodes:nodes.filter(n=>used.has(n.id)),elements,sources:{geometry:src,material:src,foundation:src,shearCorrection:src}};
}
const taskInput=async p=>({project:p,objectId:'slab',expectedProjectSHA256:await hashJSON(p),geometrySource:src,model:mesh(p.bim.elements.find(e=>e.id==='slab').geometry)});
const record=async(p,revision)=>({id:'building-doc',project:p,revision,sha256:await sha256(JSON.stringify(p)),bytes:utf8.encode(JSON.stringify(p)).length});
const budgetInput={currency:'CNY',scope:'Selected slab and independent pipe material only',scopeDeclaredComplete:false,measurementMode:'raw',items:[['concrete','slab','structure','netVolume','m3',600],['pipe','other','plumbing','length','m',50]].map(([id,oid,discipline,quantitySource,unit,unitRate])=>({id,name:id,objectIds:[oid],discipline,quantitySource,unit,unitRate,currency:'CNY',kind:'material',factor:1,priceSource:src,priceDate:'2026-12-28',measurementBasis:src,scopeCode:id}))};
for(const [name,floors,d,hole,shift] of [['residential',2,.08,.20,.10],['office',3,.12,.26,.15]])test('slab opening workbench '+name,async()=>{
 const raw=createBuildingProject({floorCount:floors});raw.id=name+'-slab-workbench';raw.schemaVersion=2;raw.bim=emptyBimData();const base={levelId:raw.levels[0].id,typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 raw.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:src});
 for(const [id,x] of [['changed',1],['other',2.5]])raw.bim.elements.push({...base,id,name:id,category:'pipe',systemId:'water',geometry:{kind:'segment',start:[x,1,0],end:[x,1,3],section:'circle',diameter:d,wallThickness:.004}});
 raw.bim.elements.push({...base,id:'slab',name:'Slab',category:'slab',systemId:null,geometry:{kind:'extrusion',profile:rect(0,0,4,2),holes:[rect(1-hole/2,1-hole/2,hole,hole),rect(2.5-hole/2,1-hole/2,hole,hole)],z:1,height:.2}});
 const p=normalizeBuildingProject(raw),pin=await hashJSON(p),crossings=['changed','other'].map(pipeId=>({pipeId,slabId:'slab',geometrySource:src,insulationM:.02,insulationSource:src,radialAllowanceM:.01,allowanceSource:src}));
 const initialCheck=await checkSlabPenetrations({project:p,expectedProjectSHA256:pin,crossings});assert.equal(initialCheck.scopeClear,true);
 const w=createDesignProduction({project:p}),t=createProductionTask('structure.plate.bim-mesh',{taskId:'plate',project:p});t.input=await taskInput(p);t.objectIds=['slab'];w.tasks=[t,createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];
 const c=createProductionController();c.load(w);const run=async()=> (await c.run({createdAt:time})).report,at=(r,id)=>r.tasks.find(t=>t.id===id),review=(r,id,tag,decision='accepted')=>({id:tag+'-'+id,taskId:id,role:'checker',reviewer:'synthetic test record',date:time,decision,resultSHA256:at(r,id).resultSHA256,note:src});
 const old=await run();assert.equal(at(old,'plate').status,'calculated',JSON.stringify(at(old,'plate').error));
 const oldArea=8-2*hole**2;near(at(old,'plate').result.results.association.areaM2,oldArea);near(at(old,'plate').result.results.analysis.execution.appliedForceN,1000*oldArea);
 c.edit(w=>w.reviews.push(review(old,'plate','old'),review(old,'pump','old')));
 const first=await run();assert.ok(first.reviews.every(r=>r.status==='current-record'&&!r.professionalSignoff));
 const oldBudget=calculateConstructionBudget(p,budgetInput),oldBudgetContext=normalizeConstructionBudget(budgetInput,p);
 const changed=structuredClone(p);changed.revision++;changed.bim.elements.find(e=>e.id==='changed').geometry.end[0]+=shift;const moved=normalizeBuildingProject(changed),movedPin=await hashJSON(moved),b=moved.buildings[0];
 const edit={pipeId:'changed',slabId:'slab',holeIndex:0,minWorldM:[b.x+1-hole/2,b.y+1-hole/2],maxWorldM:[b.x+1+hole/2+.1,b.y+1+hole/2],source:src};
 const proposal=await prepareSlabOpeningCandidate({project:moved,expectedProjectSHA256:movedPin,crossings,edit});assert.equal(proposal.affected[0].after,'clear-for-declared-crossing');assert.equal(proposal.affected[1].requiresReview,true);assert.equal(await hashJSON(p),pin);
 const q=proposal.candidate,rec=await record(q,2),args={readSelection:()=>({projectId:'workbench-'+name,buildingDocumentId:rec.id}),loadProjectModel:async()=>structuredClone(rec)};
 const preview=await rebindCurrentProductionModel(c,{...args,previewOnly:true});assert.ok(preview.impact.changes.some(v=>v.id==='slab'));assert.ok(preview.impact.tasks.find(v=>v.id==='plate').changedRefs.includes('slab'));
 await rebindCurrentProductionModel(c,{...args,taskIds:['plate'],reviewedPreview:preview});const blocked=await run();assert.equal(at(blocked,'plate').status,'blocked');assert.equal(blocked.reviews.find(r=>r.taskId==='plate').status,'stale-record');assert.equal(blocked.reviews.find(r=>r.taskId==='pump').status,'current-record');
 const oldMeshInput={...await taskInput(p),project:q,expectedProjectSHA256:await hashJSON(q)};c.edit(w=>{w.tasks.find(t=>t.id==='plate').input=oldMeshInput});const wrongMesh=await run();assert.equal(at(wrongMesh,'plate').status,'blocked');
 const newInput=await taskInput(q);c.edit(w=>{w.tasks.find(t=>t.id==='plate').input=newInput});const revised=await run();assert.equal(at(revised,'plate').status,'calculated',JSON.stringify(at(revised,'plate').error));const area=oldArea-hole*.1;
 near(at(revised,'plate').result.results.association.areaM2,area);near(at(revised,'plate').result.results.analysis.execution.appliedForceN,1000*area);assert.ok(at(revised,'plate').result.results.analysis.nodes.every(n=>Math.abs(n.deflectionM-1000/2e7)<1e-12));
 assert.equal(at(revised,'pump').resultSHA256,at(old,'pump').resultSHA256);assert.notEqual(at(revised,'plate').resultSHA256,at(old,'plate').resultSHA256);
 const newBudget=calculateConstructionBudget(q,budgetInput);near(newBudget.knownCost-oldBudget.knownCost,600*proposal.quantity.deltaNetVolume);assert.equal(newBudget.rows[1].cost,oldBudget.rows[1].cost);assert.equal(newBudget.totalCost,null);const repriced=calculateConstructionBudget(q,oldBudgetContext);near(repriced.knownCost,newBudget.knownCost);assert.equal(repriced.projectRevision,q.revision);const manual=normalizeConstructionBudget({...budgetInput,items:[{...budgetInput.items[0],quantitySource:'manual',quantity:oldBudget.rows[0].baseQuantity}]},p);assert.equal(calculateConstructionBudget(q,manual).rows[0].status,'stale');
 c.edit(w=>w.reviews.push(review(revised,'plate','new','changes-requested')));const submitted=await run();assert.equal(submitted.reviews.filter(r=>r.status==='stale-record').length,1);assert.ok(submitted.reviews.some(r=>r.status==='current-record'&&r.decision==='changes-requested'));assert.ok(submitted.reviews.every(r=>!r.professionalSignoff));
 const reopened=createProductionController();reopened.restore(JSON.parse(JSON.stringify(c.session())));const replay=(await reopened.run({createdAt:time})).report;assert.deepEqual(replay.reviews,submitted.reviews);
 const workspace=reopened.state().workspace,platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'workbench-'+name,name,stage:'design',revision:2,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:rec.id,scope:'local'}]},saved={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision:2,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:reopened.session()},serialized=JSON.stringify(saved),productionRecord={...saved,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
 const baseline=await captureProductionBaseline({workspace,platformProject,buildingRecord:rec,productionRecord});const archive=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline});const receipt=await receiveStageDelivery(archive.bytes,{expectedSHA256:archive.zipSHA256});assert.equal(receipt.engineeringApproved,false);assert.deepEqual(receipt.reviews,submitted.reviews);assert.ok(archive.files.some(f=>f.name==='tasks/plate/tables/plate-boundary.csv'));
 const awaitedOldSlabHash=await hashJSON(p.bim.elements.find(e=>e.id==='slab'));
 const slabRequest={expectedWorkspaceSHA256:await hashJSON(workspace),expectedProjectSHA256:await hashJSON(q),crossings,currency:'CNY',rates:[{objectId:'slab',objectSHA256:await hashJSON(q.bim.elements.find(e=>e.id==='slab')),unitRate:600,priceSource:src,priceDate:'2026-12-28'}]};
 const fields={...crossings[0],insulationM:String(crossings[0].insulationM),radialAllowanceM:String(crossings[0].radialAllowanceM),currency:'CNY',unitRate:'600',priceSource:src,priceDate:'2026-12-28'};
 const form=await prepareSlabStageForm(reopened.state(),fields);assert.deepEqual(form,{...slabRequest,crossings:[crossings[0]]});
 const noPrice=await prepareSlabStageForm(reopened.state(),{...fields,unitRate:'',priceSource:'',priceDate:''});assert.deepEqual(noPrice.rates,[]);
 for(const patch of [{insulationM:''},{allowanceSource:''},{slabId:'foreign'},{priceDate:'2026-02-31'},{unitRate:''}])await assert.rejects(()=>prepareSlabStageForm(reopened.state(),{...fields,...patch}));
 await assert.rejects(()=>prepareSlabStageForm({...reopened.state(),report:{...replay,workspaceSHA256:'stale'}},fields),/过期/);
 const viaForm=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,slabCrossingStage:form});const formReceipt=await receiveStageDelivery(viaForm.bytes,{expectedSHA256:viaForm.zipSHA256});assert.equal(formReceipt.slabCrossingStage.hostCount,1);near(formReceipt.slabCrossingStage.knownCost,600*area*.2);assert.equal(formReceipt.engineeringApproved,false);
 const second={...fields,pipeId:'other'};
 const batch=await previewSlabStageBatchForm(reopened.state(),[fields,second]);assert.deepEqual(batch.request,slabRequest);assert.equal(batch.preflight.checks.length,2);assert.equal(batch.request.rates.length,1);
 const noSecondPrice=await previewSlabStageBatchForm(reopened.state(),[fields,{...second,unitRate:'',priceSource:'',priceDate:''}]);assert.deepEqual(noSecondPrice.request,slabRequest);
 const unpriced=await previewSlabStageBatchForm(reopened.state(),[... [fields,second].map(f=>({...f,unitRate:'',priceSource:'',priceDate:''}))]);assert.deepEqual(unpriced.request.rates,[]);
 for(const invalid of [[fields,fields],[fields,{...second,currency:'USD'}],[fields,{...second,unitRate:'601'}],[fields,{...second,insulationSource:''}],[],Array(201).fill(fields)])await assert.rejects(()=>previewSlabStageBatchForm(reopened.state(),invalid));
 await assert.rejects(()=>previewSlabStageBatchForm({...reopened.state(),report:{...replay,workspaceSHA256:'stale'}},[fields,second]),/过期/);
 const combined=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,slabCrossingStage:batch.request});
 const received=await receiveStageDelivery(combined.bytes,{expectedSHA256:combined.zipSHA256});assert.equal(received.slabCrossingStage.reconstructed,true);assert.equal(received.slabCrossingStage.fileCount,11);assert.equal(received.slabCrossingStage.hostCount,1);near(received.slabCrossingStage.knownCost,600*area*.2);assert.equal(received.slabCrossingStage.totalCost,null);assert.deepEqual(received.reviews,submitted.reviews);
 const {addSlabCrossingStage}=await import('../../dist/core/project-delivery/slab-crossing-stage.js');const replayFiles=new Map();const missing=structuredClone(slabRequest);missing.rates=[];delete missing.crossings[0].insulationSource;const partial=await addSlabCrossingStage(workspace,replay,missing,(n,c)=>replayFiles.set(n,c));assert.equal(partial.blockedCount,1);assert.equal(partial.hostCount,1);assert.equal(JSON.parse(replayFiles.get('slab-crossing-stage/budget.json')).rows[0].cost,null);assert.equal(partial.totalCost,null);
 await assert.rejects(()=>addSlabCrossingStage(workspace,replay,{...slabRequest,expectedProjectSHA256:pin},()=>{}),/stale model/);await assert.rejects(()=>addSlabCrossingStage(workspace,replay,{...slabRequest,rates:[{...slabRequest.rates[0],objectSHA256:awaitedOldSlabHash}]},()=>{}),/stale/);
 console.log(JSON.stringify({name,slabStageMembers:received.slabCrossingStage.fileCount,combinedMembers:received.memberCount,selectedSlabCost:received.slabCrossingStage.knownCost,blocked:partial.blockedCount}));
 console.log(JSON.stringify({name,areaBefore:oldArea,areaAfter:area,forceBefore:1000*oldArea,forceAfter:1000*area,budgetDelta:newBudget.knownCost-oldBudget.knownCost,archiveMembers:receipt.memberCount,staleReview:1}));
});

// Fast preflight regression uses actual saved production state and geometry kernel.
for(const [name,floors,width,d,hole] of [['residential',2,4,.08,.20],['office',3,6,.12,.26]])test('selected slab preflight '+name,async()=>{
 const raw=createBuildingProject({floorCount:floors});raw.id=name+'-preflight';raw.schemaVersion=2;raw.bim=emptyBimData();
 const base={levelId:raw.levels[0].id,typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 raw.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:src});
 raw.bim.elements.push({...base,id:'pipe',name:'Pipe',category:'pipe',systemId:'water',geometry:{kind:'segment',start:[1,1,0],end:[1,1,3],section:'circle',diameter:d,wallThickness:.004}}, {...base,id:'slab',name:'Slab',category:'slab',systemId:null,geometry:{kind:'extrusion',profile:rect(0,0,width,2),holes:[rect(1-hole/2,1-hole/2,hole,hole)],z:1,height:.2}});
 const p=normalizeBuildingProject(raw),w=createDesignProduction({project:p});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];
 const c=createProductionController();c.load(w);const old=(await c.run({createdAt:time})).report;
 const fields={pipeId:'pipe',slabId:'slab',geometrySource:src,insulationM:'0.02',insulationSource:src,radialAllowanceM:'0.01',allowanceSource:src,currency:'CNY',unitRate:'',priceSource:'',priceDate:''};
 const a=await previewSlabStageForm(c.state(),fields);assert.equal(a.preflight.scopeClear,true);near(a.preflight.checks[0].bestInstallationMarginM,hole/2-d/2-.03);assert.equal(a.preflight.engineeringApproved,false);assert.deepEqual(a.request,await prepareSlabStageForm(c.state(),fields));
 const b=await previewSlabStageForm(c.state(),{...fields,radialAllowanceM:'0.10'});assert.equal(b.preflight.scopeClear,false);assert.equal(b.preflight.checks[0].status,'installation-allowance-insufficient');near(b.preflight.checks[0].bestInstallationMarginM,hole/2-d/2-.12);assert.equal(b.preflight.readyForConstruction,false);assert.deepEqual(b.request.rates,[]);
 c.edit(w=>{w.project.bim.elements.find(e=>e.id==='pipe').geometry.end[0]+=0.1;w.project.revision++;});await assert.rejects(()=>previewSlabStageForm(c.state(),fields));
 const revised=(await c.run({createdAt:time})).report;assert.equal(revised.tasks[0].resultSHA256,old.tasks[0].resultSHA256);
 const after=await previewSlabStageForm(c.state(),fields);assert.notEqual(after.request.expectedProjectSHA256,a.request.expectedProjectSHA256);assert.notEqual(after.request.expectedWorkspaceSHA256,a.request.expectedWorkspaceSHA256);
 assert.equal(await hashJSON(p),a.request.expectedProjectSHA256);console.log(JSON.stringify({name,clearanceM:a.preflight.checks[0].bestInstallationMarginM,blockedMarginM:b.preflight.checks[0].bestInstallationMarginM,afterMarginM:after.preflight.checks[0].bestInstallationMarginM,pumpUnchanged:true}));
});

// Two distinct geometric scopes, not complete occupancy or engineering designs.
for(const [name,floors,width,depth,holes,thickness,rate] of [
 ['residential',2,4,3,[.24,.30],[.18,.22],525],
 ['office',3,6,4,[.30,.36],[.24,.28],680]
])test('remove selected crossing from multi-host stage '+name,async()=>{
 const raw=createBuildingProject({name:'Synthetic '+name,floorCount:floors});raw.id=name+'-multi-host';raw.schemaVersion=2;raw.bim=emptyBimData();raw.brief.use=name;raw.spaces=[];raw.walls=[];raw.openings=[];raw.program=[];
 const base={typeId:null,materialId:null,phase:'new',locked:false,description:src,classification:null,properties:[]};
 raw.bim.systems.push({id:'water',name:'Water',discipline:'plumbing',description:src});
 const L0=raw.levels[0],L1=raw.levels[1];
 for(const [i,l] of [L0,L1].entries())raw.bim.elements.push({...base,levelId:l.id,id:'slab-'+i,name:'Host '+i,category:'slab',systemId:null,geometry:{kind:'extrusion',profile:rect(0,0,width,depth),holes:[rect(1-holes[i]/2,1-holes[i]/2,holes[i],holes[i])],z:1,height:thickness[i]}});
 raw.bim.elements.push({...base,levelId:L0.id,id:'riser',name:'Riser',category:'pipe',systemId:'water',geometry:{kind:'segment',start:[1,1,0],end:[1,1,L1.elevation+2],section:'circle',diameter:.12,wallThickness:.004}});
 const p=normalizeBuildingProject(raw),originalPin=await hashJSON(p),w=createDesignProduction({project:p});w.tasks=[createProductionTask('plumbing.pump-input-power',{taskId:'pump',example:true})];
 const c=createProductionController();c.load(w);const initial=(await c.run({createdAt:time})).report;
 const fields=['slab-0','slab-1'].map((slabId,i)=>({pipeId:'riser',slabId,geometrySource:src,insulationM:'0.02',insulationSource:src,radialAllowanceM:'0.01',allowanceSource:src,currency:'CNY',unitRate:i?'':String(rate),priceSource:i?'':src,priceDate:i?'':'2026-12-28'}));
 const batch=await previewSlabStageBatchForm(c.state(),fields);assert.equal(batch.preflight.scopeClear,true);assert.equal(batch.request.rates.length,1);assert.equal(batch.preflight.checks.length,2);
 for(const [i,check] of batch.preflight.checks.entries())near(check.bestInstallationMarginM,holes[i]/2-.09);
 const workspace=c.state().workspace, rec=await record(p,1),platformProject={format:'tensorarchitect-platform-project',schemaVersion:1,id:'workbench-'+name,name,stage:'design',revision:1,createdAt:time,updatedAt:time,aliases:[{kind:'building',id:rec.id,scope:'local'}]},saved={format:'tensorarchitect-platform-workspace',schemaVersion:1,projectId:platformProject.id,kind:'production',revision:1,createdAt:time,updatedAt:time,source:{page:'design-production'},migrationKey:null,payload:c.session()},serialized=JSON.stringify(saved),productionRecord={...saved,sha256:await sha256(serialized),bytes:utf8.encode(serialized).length};
 const baseline=await captureProductionBaseline({workspace,platformProject,buildingRecord:rec,productionRecord});
 const issue=async request=>{const archive=await createProductionDelivery(workspace,{createdAt:time,projectBaseline:baseline,slabCrossingStage:request});const receipt=await receiveStageDelivery(archive.bytes,{expectedSHA256:archive.zipSHA256});assert.equal(receipt.engineeringApproved,false);return receipt;};
 const before=await issue(batch.request);assert.equal(before.slabCrossingStage.hostCount,2);near(before.slabCrossingStage.knownCost,(width*depth-holes[0]**2)*thickness[0]*rate);assert.equal(before.slabCrossingStage.totalCost,null);
 const removed=await removeSlabStageBatchPair(c.state(),fields,'riser','slab-0');assert.deepEqual(removed.entries,[fields[1]]);assert.deepEqual(removed.request.rates,[]);assert.equal(removed.request.crossings.length,1);assert.deepEqual(removed.preflight.checks,[batch.preflight.checks[1]]);
 const after=await issue(removed.request);assert.equal(after.slabCrossingStage.hostCount,1);assert.equal(after.slabCrossingStage.crossingCount,1);assert.equal(after.slabCrossingStage.knownCost,0);assert.equal(after.slabCrossingStage.totalCost,null);
 const keepPriced=await removeSlabStageBatchPair(c.state(),fields,'riser','slab-1');assert.deepEqual(keepPriced.request.rates,batch.request.rates);
 const empty=await removeSlabStageBatchPair(c.state(),removed.entries,'riser','slab-1');assert.equal(empty.request,undefined);assert.deepEqual(empty.entries,[]);
 await assert.rejects(()=>removeSlabStageBatchPair(c.state(),fields,'riser','foreign'));await assert.rejects(()=>removeSlabStageBatchPair(c.state(),[fields[0],...fields],'riser','slab-0'));
 await assert.rejects(()=>removeSlabStageBatchPair({...c.state(),report:{...initial,workspaceSHA256:'old'}},removed.entries,'riser','slab-1'));
 assert.equal(await hashJSON(p),originalPin);assert.equal(c.state().report.tasks[0].resultSHA256,initial.tasks[0].resultSHA256);assert.equal(fields.length,2);
 console.log(JSON.stringify({name,hostCountBefore:2,hostCountAfter:1,budgetBefore:before.slabCrossingStage.knownCost,budgetAfter:after.slabCrossingStage.knownCost,unpricedTotal:after.slabCrossingStage.totalCost,margins:batch.preflight.checks.map(x=>x.bestInstallationMarginM),beforeFiles:before.memberCount,afterFiles:after.memberCount}));
});
