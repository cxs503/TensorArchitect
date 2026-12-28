/** Attach current selected slab crossings and geometric host quantities to a frozen stage. */
import {checkJSON,plain,rows,id,text,finite,hashJSON,json} from '../production-data.js';
import {createSlabPenetrationDrawing} from '../mep-layout/slab-penetration-drawing.js';
import {calculateConstructionBudget} from '../construction-cost.js';
const need=(ok,message)=>{if(!ok)throw new RangeError('Slab crossing stage: '+message);};
export async function addSlabCrossingStage(workspace,report,request,add){
 checkJSON(request);plain(request,['expectedWorkspaceSHA256','expectedProjectSHA256','crossings','currency','rates'],'slab crossing request');
 const project=workspace.project;
 need(project&&await hashJSON(workspace)===request.expectedWorkspaceSHA256&&report.workspaceSHA256===request.expectedWorkspaceSHA256,'stale workspace');
 const projectSHA256=await hashJSON(project);need(projectSHA256===request.expectedProjectSHA256,'stale model');
 const drawings=await createSlabPenetrationDrawing({project,expectedProjectSHA256:projectSHA256,crossings:request.crossings});
 const hosts=new Map();for(const entry of drawings.manifest.entries){if(entry.objectSHA256)hosts.set(entry.slabId,entry.objectSHA256.slab);}
 const rates=new Map();for(const rate of rows(request.rates,'slab rates',200)){
  plain(rate,['objectId','objectSHA256','unitRate','priceSource','priceDate'],'slab rate');const key=id(rate.objectId);
  need(hosts.has(key)&&hosts.get(key)===rate.objectSHA256&&!rates.has(key),'foreign, stale or duplicate slab rate');
  finite(rate.unitRate,'rate per cubic metre',0,1e12);text(rate.priceSource,'rate source');need(typeof rate.priceDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(rate.priceDate),'explicit rate date required');rates.set(key,rate);
 }
 const currency=text(request.currency,'currency',3);
 const budget=calculateConstructionBudget(project,{currency,scope:'Selected host slab raw net geometry only; excludes cutting, firestop, reinforcement and finishes',scopeDeclaredComplete:false,measurementMode:'raw',items:[...hosts].map(([key],i)=>({id:'crossing-slab-'+i,name:key,objectIds:[key],discipline:'structure',quantitySource:'netVolume',unit:'m3',unitRate:rates.get(key)?.unitRate??null,currency,kind:'material',factor:1,priceSource:rates.get(key)?.priceSource??'',priceDate:rates.get(key)?.priceDate??null,measurementBasis:'Native host slab net volume; not approved quantities',scopeCode:'selected-crossing-host'}))});
 const index={format:'tensorarchitect-slab-crossing-stage/1',projectSHA256,sourceRevision:project.revision,workspaceSHA256:report.workspaceSHA256,requestSHA256:await hashJSON(request),drawingManifestSHA256:drawings.manifestSHA256,crossingCount:drawings.manifest.entries.length,blockedCount:drawings.manifest.entries.filter(e=>e.status==='blocked').length,hostCount:hosts.size,currency,knownCost:hosts.size?budget.knownCost:null,totalCost:null,engineeringApproved:false,readyForConstruction:false};
 const prefix='slab-crossing-stage/';add(prefix+'request.json',json(request));add(prefix+'index.json',json(index));add(prefix+'drawing-manifest.json',json(drawings.manifest));add(prefix+'budget.json',json(budget));
 for(const f of drawings.files)add(prefix+f.name,f.content,f.mime);
 return index;
}
