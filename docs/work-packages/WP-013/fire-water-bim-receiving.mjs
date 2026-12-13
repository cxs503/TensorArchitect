// WP-013 independent receiving aid; reuses existing hydraulic and drawing engines.
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {normalizeBuildingProject} from '../../../dist/core/building-project.js';
import {checkJSON,hashJSON,sha256,csv} from '../../../dist/core/production-data.js';
import {runFireWaterScenarios} from '../../../dist/core/fire/fire-water-scenarios.js';
import {createProductionSheets,productionSheetFiles} from '../../../dist/core/production-drawings.js';
const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
const map=(a)=>{const m=new Map(a.map(v=>[v.id,v]));need(m.size===a.length,'duplicate id');return m;};
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const table=(id,title,keys,rows)=>({id,title,columns:keys.map(([key,unit])=>({key,label:key,unit:unit??''})),rows});
export async function buildFireWaterReceiving(raw){
 checkJSON(raw);const p=normalizeBuildingProject(raw.model),modelSHA256=await hashJSON(p),inputSHA256=await hashJSON(raw);need(modelSHA256===raw.expectedModelSHA256,'stale model');
 const sys=p.bim.systems.find(s=>s.id===raw.systemId);need(sys?.discipline==='plumbing','plumbing system required');
 const levels=map(p.levels),buildings=map(p.buildings),objects=map(p.bim.elements.filter(o=>o.systemId===sys.id&&o.phase!=='demolished')),nodes=map(raw.nodes);map(raw.links);const used=new Set();
 const ctx=id=>{const o=objects.get(id);need(o,'missing active object '+id);const l=levels.get(o.levelId),b=buildings.get(l.buildingId);return {o,l,b,origin:[b.x,b.y,l.elevation]};};
 const world=(a,origin)=>a.map((v,i)=>v+origin[i]);
 const hydraulicNodes=raw.nodes.map(n=>{const {o,origin}=ctx(n.id),g=o.geometry;need(o.category==='equipment'&&g.kind==='box'&&g.rotation===0&&Array.isArray(n.pointM)&&n.pointM.length===3&&n.pointM.every(Number.isFinite),'axis-aligned equipment node required');
 const lo=world([g.x,g.y,g.z],origin),hi=world([g.x+g.width,g.y+g.depth,g.z+g.height],origin);need(n.pointM.every((v,i)=>v>=lo[i]-1e-8&&v<=hi[i]+1e-8),'node point outside equipment');need(typeof n.pointSource==='string'&&n.pointSource.trim(),'node point source required');used.add(n.id);const {pointM,pointSource,...h}=n;return {...h,elevationM:pointM[2]};});
 const geometry=[];
 const hydraulicLinks=raw.links.map(q=>{const {o,l,b,origin}=ctx(q.id),g=o.geometry;need(o.category==='pipe'&&g.kind==='segment'&&g.section==='circle'&&g.wallThickness>0,'hollow circular pipe required');
 const a=world(g.start,origin),z=world(g.end,origin),f=nodes.get(q.from),t=nodes.get(q.to);need(f&&t&&distance(a,f.pointM)<=1e-8&&distance(z,t.pointM)<=1e-8,'pipe endpoint mismatch '+q.id);need(!used.has(q.id),'object reused');used.add(q.id);
 const lengthM=distance(a,z),diameterM=g.diameter-2*g.wallThickness;geometry.push({objectId:q.id,levelId:l.id,buildingId:b.id,from:q.from,to:q.to,startM:a,endM:z,lengthM,outerDiameterM:g.diameter,wallThicknessM:g.wallThickness,innerDiameterM:diameterM,source:q.source});return {...q,kind:'pipe',lengthM,diameterM};});
 const uncoveredObjectIds=[...objects.keys()].filter(k=>!used.has(k)),network={basis:raw.basis,fluid:raw.fluid,solver:raw.solver,nodes:hydraulicNodes,links:hydraulicLinks};
 const calculation=runFireWaterScenarios({network,supply:raw.supply,outlets:raw.outlets,scenarios:raw.scenarios}),resultSHA256=await hashJSON(calculation),version={modelSHA256,inputSHA256,resultSHA256};
 const scenarios=calculation.results.map(r=>({scenarioId:r.scenario.id,durationS:r.scenario.durationS,actualFlowM3S:r.actualSupplyM3S,requiredFlowM3S:r.requiredSupplyM3S,requiredVolumeM3:r.requiredVolumeM3,availableVolumeM3:calculation.supply.availableUsableVolumeM3,status:r.status,source:r.scenario.source,...version}));
 const outlets=calculation.results.flatMap(r=>r.outletChecks.map(o=>({scenarioId:r.scenario.id,outletId:o.outletId,objectId:o.nodeId,flowM3S:r.hydraulic.results.converged?o.flowM3S:null,pressurePa:r.hydraulic.results.converged?o.pressurePa:null,flowStatus:o.flowCheck?.status??'unresolved',pressureStatus:o.pressureCheck?.status??'unresolved',...version})));
 const pipes=calculation.results.flatMap(r=>r.hydraulic.results.links.map(q=>({scenarioId:r.scenario.id,objectId:q.id,flowM3S:r.hydraulic.results.converged?q.flowM3S:null,velocityMS:r.hydraulic.results.converged?q.velocityMS:null,headLossM:r.hydraulic.results.converged?q.computedHeadLossM:null,status:r.status,...version})));
 const quantities=geometry.map(g=>({...g,startM:JSON.stringify(g.startM),endM:JSON.stringify(g.endM),...version}));
 const tables=[table('scenarios','Fire water scenario budget',[['scenarioId'],['durationS','s'],['actualFlowM3S','m3/s'],['requiredFlowM3S','m3/s'],['requiredVolumeM3','m3'],['availableVolumeM3','m3'],['status']],scenarios),table('outlets','Outlet checks',[['scenarioId'],['outletId'],['objectId'],['flowM3S','m3/s'],['pressurePa','Pa'],['flowStatus'],['pressureStatus']],outlets),table('pipe-duty','Pipe duty',[['scenarioId'],['objectId'],['flowM3S','m3/s'],['velocityMS','m/s'],['headLossM','m'],['status']],pipes),table('pipe-quantities','Pipe quantity (geometry only)',[['objectId'],['levelId'],['lengthM','m'],['outerDiameterM','m'],['wallThicknessM','m'],['innerDiameterM','m'],['from'],['to']],quantities)];
 const diagrams=calculation.results.flatMap(r=>r.hydraulic.diagrams.map(d=>({...d,id:d.id+'-'+r.scenario.id,title:d.title+' / '+r.scenario.id+' / '+r.status})));
 for(const [id,i,j] of [['plan',0,1],['elevation',0,2]])diagrams.push({id:'fire-'+id,title:'Fire '+id+' centerlines / candidate only',kind:'geometry',units:'m',lines:geometry.map(g=>({a:[g.startM[i],g.startM[j]],b:[g.endM[i],g.endM[j]]})).filter(l=>distance(l.a,l.b)>1e-8),notes:['Not installation or construction approval; physical ports and penetrations unverified.']});
 const status=calculation.status==='fail'?'fail':uncoveredObjectIds.length||calculation.status!=='pass-given-inputs'?'requires-review':'pass-given-inputs';
 return {model:p,network,calculation,geometry,tables,diagrams,receipt:{...version,status,declaredSystemId:sys.id,coverage:{activeObjects:objects.size,mappedObjects:used.size,uncoveredObjectIds,untestedOutletIds:calculation.untestedOutletIds,realProjectDenominator:null},limitations:['Fixed-head supply only; no actual tank/pump selection, valve states, transient or fire strategy approval.','Box-bound points and pipe centerlines are candidates, not verified ports, fittings, penetrations or clearance.','Geometry quantity excludes fittings, hangers, insulation and prices.'],engineeringApproved:false,readyForConstruction:false}};
}
export async function writeFireWaterReceiving(raw,dir){
 const r=await buildFireWaterReceiving(raw),files=new Map();const add=(n,v)=>files.set(n,typeof v==='string'?v:JSON.stringify(v,null,2)+'\n');
 add('source-bim.json',r.model);add('input.json',raw);add('hydraulic-input.json',r.network);add('calculation.json',r.calculation);add('geometry.json',r.geometry);
 for(const t of r.tables){const keys=Object.keys(t.rows[0]??{});add(t.id+'.csv',csv([keys,...t.rows.map(v=>keys.map(k=>v[k]))]));}
 const sheets=createProductionSheets(r,{projectName:'PUBLIC SYNTHETIC fire water',discipline:'plumbing',taskId:'fire-water-reference',revision:r.model.revision||1,inputSHA256:r.receipt.inputSHA256});for(const f of productionSheetFiles(sheets))add(f.name.split('/').at(-1),f.content);
 r.receipt.files=await Promise.all([...files].map(async([name,value])=>({name,sha256:await sha256(value)})));await mkdir(dir);for(const [name,value] of files)await writeFile(join(dir,name),value,{flag:'wx'});await writeFile(join(dir,'receipt.json'),JSON.stringify(r.receipt,null,2)+'\n',{flag:'wx'});return r;
}
