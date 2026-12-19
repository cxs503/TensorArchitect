/** WP-014: explicitly bind conditional fire-pump running demand to current BIM radial feeder. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,hashJSON,sha256,utf8,validateFileNames,csv,id,text} from '../production-data.js';
import {buildFirePumpSystemDrawings} from './fire-pump-system-drawings.js';
import {buildRadialLoadRouteDelivery} from './radial-load-route-delivery.js';
import {createProductionSheets,exportProductionSheetDXF} from '../production-drawings.js';
const safe=v=>typeof v==='string'&&/^\s*[=+@-]/.test(v)?"'"+v:v;
const table=(name,columns,rows)=>({name,mime:'text/csv',content:csv([columns,...rows.map(r=>columns.map(k=>safe(r[k])))])});
export async function buildFirePumpRadialReview(raw){
 checkJSON(raw);plain(raw,['pumpInput','radialInput','bindings'],'pump radial review');
 const input=structuredClone(raw),base=input.radialInput,project=normalizeBuildingProject(base.routeInput.project);
 const projectSHA256=await hashJSON(project);
 if(projectSHA256!==base.routeInput.expectedProjectSHA256)throw new RangeError('stale project digest');
 const declared=buildFirePumpSystemDrawings(input.pumpInput),sceneIds=new Set(declared.review.rows.map(r=>r.id));
 if(!Array.isArray(input.bindings)||input.bindings.length>sceneIds.size)throw new TypeError('bounded scene bindings required');
 const bindings=new Map();
 for(const b of input.bindings){plain(b,['sceneId','outputId','nodeId','objectId','source'],'pump binding');
  for(const k of ['sceneId','outputId','nodeId','objectId'])id(b[k]);text(b.source,'pump binding source');
  if(!sceneIds.has(b.sceneId)||bindings.has(b.sceneId))throw new RangeError('unknown or duplicate scene binding');bindings.set(b.sceneId,b);
 }
 const files=declared.files.map(f=>({...f,name:'declared/'+f.name})),rows=[];
 for(const [i,r] of declared.review.rows.entries()){
  const b=bindings.get(r.id),row={sceneId:r.id,outputId:r.mapping?.outputId??null,nodeId:b?.nodeId??null,objectId:b?.objectId??null,bindingSource:b?.source??null,commandStatus:r.command?.status??'unknown',declaredStatus:r.status,peakRunningW:r.peakRunningW,runningEnergyWh:r.runningEnergyWh,powerFactor:null,reactivePowerVar:null,lineVoltageV:null,branchCurrentA:null,feederLossW:null,radialChecksPassed:null,radialInputSHA256:null,status:'blocked',reason:null};
  const fail=reason=>{row.reason=reason;if(r.status==='fail')row.status='fail';};
  if(!b||b.outputId!==r.mapping?.outputId)fail('missing or inconsistent control-output binding');
  else if(!r.electrical||!Number.isFinite(r.peakRunningW))fail('verified conditional running demand unavailable');
  else {
   const scenario=structuredClone(base),node=scenario.normalInput.nodes.find(n=>n.id===b.nodeId),assoc=scenario.routeInput.nodes.find(n=>n.nodeId===b.nodeId);
   const slot=r.electrical.input.circuits.find(c=>c.id===r.mapping.circuitId)?.loads.find(l=>l.id===r.mapping.loadId);
   if(!node||assoc?.objectId!==b.objectId||node.realPowerW!==0||node.reactivePowerVar!==0||!slot||!(slot.powerFactor>0&&slot.powerFactor<=1))fail('explicit object-bound zero PQ slot and running PF required');
   else {
    row.powerFactor=slot.powerFactor;node.realPowerW=r.peakRunningW;node.reactivePowerVar=r.peakRunningW*Math.tan(Math.acos(slot.powerFactor));row.reactivePowerVar=node.reactivePowerVar;
    let result;
    try{result=await buildRadialLoadRouteDelivery(scenario);}catch(e){fail('radial input rejected: '+String(e.message));}
    if(result){const rr=result.results,load=rr.loadRows.find(n=>n.nodeId===b.nodeId),branch=rr.branchRows.find(v=>v.toObjectId===b.objectId);
     if(load?.objectId!==b.objectId||rr.association.projectSHA256!==projectSHA256||!branch)throw new Error('radial result association mismatch');
     Object.assign(row,{lineVoltageV:load.lineVoltageV,branchCurrentA:branch.lineCurrentA,feederLossW:rr.sourceRow.realLossW,radialChecksPassed:rr.allDeclaredChecksPassed,radialInputSHA256:rr.association.inputSHA256,reason:!rr.allDeclaredChecksPassed?'one or more radial load/protection/thermal checks not demonstrated':null,status:r.status==='fail'||!rr.allDeclaredChecksPassed?'fail':r.status==='pass-given-inputs'?'requires-review':r.status});
     const prefix='scene-'+(i+1)+'/';
     for(const t of result.tables)files.push(table(prefix+t.id+'.csv',t.columns.map(c=>c.key),t.rows));
     const sheets=createProductionSheets(result,{projectName:project.name,discipline:'electrical',taskId:'fire-pump-radial-'+(i+1),revision:1,inputSHA256:rr.association.inputSHA256});
     for(const [j,s] of sheets.entries())if(s.sourceReferences.some(v=>v.diagramId?.startsWith('radial-route-')))files.push({name:prefix+'route-'+(j+1)+'.dxf',mime:'application/dxf',content:exportProductionSheetDXF(s)});
    }
   }
  }
  rows.push(row);
 }
 files.push(table('pump-radial-scenes.csv',Object.keys(rows[0]),rows));
 validateFileNames(files);checkJSON(files);
 const manifest={schema:'tensorarchitect.fire-pump-radial-review/1',projectSHA256,inputSHA256:await hashJSON(input),rows,coverage:{declared:rows.length,radialCalculated:rows.filter(r=>r.lineVoltageV!==null).length},fileIndex:await Promise.all(files.map(async f=>({name:f.name,mime:f.mime,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false,readyForConstruction:false,feedbackVerified:false,limitations:['Explicit scene output-to-equipment declarations only, not verified installed wiring or fire strategy.','Conditional running demand even when command fails; independent alternate scenes, no summed demand or motor starting.','Declared pump duty and original alarm/electrical diagrams remain separate from model-bound radial review; no hydraulic pump geometry binding or power-limited hydraulic feedback.','Carrier centerlines and conditional protection checks are not actual cable installation or professional acceptance.']};
 files.push({name:'pump-radial-manifest.json',mime:'application/json',content:JSON.stringify(manifest,null,2)+'\n'});checkJSON(files);return {...manifest,files};
}
export async function verifyFirePumpRadialReview(raw){
 checkJSON(raw);plain(raw,['input','files'],'pump radial receiving');const x=structuredClone(raw);
 if(!Array.isArray(x.files))throw new TypeError('receiving files required');validateFileNames(x.files);
 for(const f of x.files){plain(f,['name','mime','content'],'receiving file');if(typeof f.content!=='string'||typeof f.mime!=='string')throw new TypeError('invalid receiving file');}
 const r=await buildFirePumpRadialReview(x.input),actual=new Map(x.files.map(f=>[f.name,f]));
 if(x.files.length!==r.files.length||r.files.some(f=>actual.get(f.name)?.mime!==f.mime||actual.get(f.name)?.content!==f.content))throw new RangeError('pump radial receiving file mismatch');
 return {projectSHA256:r.projectSHA256,inputSHA256:r.inputSHA256,fileCount:r.files.length,byteCount:r.files.reduce((n,f)=>n+utf8.encode(f.content).length,0),byteIdentityVerified:true,engineeringApproved:false,readyForConstruction:false};
}
