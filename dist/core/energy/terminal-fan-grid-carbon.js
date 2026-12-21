import {checkJSON,plain,text,id,hashJSON,csv,json,sha256,utf8,validateFileNames} from '../production-data.js';
import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
import {accountHourlyTerminalFanDuty} from './hourly-terminal-fan-duty.js';
import {optimizeHourlyTerminalFanModes} from './terminal-fan-mode-optimization.js';

function alignFanLedger(a,yearUTC){
 const start=Date.UTC(yearUTC,0,1),end=Date.UTC(yearUTC+1,0,1),stamp=i=>new Date(start+i*3600000).toISOString();
 if(a.period.start!==stamp(0)||a.period.end!==new Date(end).toISOString())throw new TypeError('exact UTC fan calendar year required');
 const byHour=new Map();
 for(const s of a.steps){
  const i=(Date.parse(s.start)-start)/3600000;
  if(!Number.isInteger(i)||s.start!==stamp(i)||s.end!==stamp(i+1))throw new TypeError('exact UTC hourly ledger intervals required');
  if(s.electricLoadsKW.fans!==0)throw new TypeError('base fan electricity slot must be zero; no double counting');
  byHour.set(i,s);
 }
 return {stamp,byHour,hours:(end-start)/3600000};
}

/** One explicitly exclusive fan electricity boundary. Not a general whole-building
 * equal-service comparison, BIM association, or a verified carbon inventory. */
export async function accountTerminalFanGridCarbon(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['basis','boundarySource','selection','accounting','fanInput'],'fan electricity ledger');
 if(input.basis!=='base-ledger-excludes-target-fan-all-energy-uses')throw new TypeError('exclusive fan boundary required');
 const boundarySource=text(input.boundarySource,'fan boundary source');
 if(!['scheduled','optimized'].includes(input.selection))throw new TypeError('explicit selection required');
 const a=normalizeOperationalEnergyInput(input.accounting),f=input.selection==='scheduled'?accountHourlyTerminalFanDuty(input.fanInput):optimizeHourlyTerminalFanModes(input.fanInput);
 const {stamp,byHour}=alignFanLedger(a,f.yearUTC);
 const steps=[],rows=f.rows.map((h,i)=>{
  const s=byHour.get(i),fanKWh=h.energyKWh,accounted=!!s&&fanKWh!==null;
  if(accounted)steps.push({...s,electricLoadsKW:{...s.electricLoadsKW,fans:fanKWh}});
  return {hourIndex:i,startUTC:stamp(i),modeId:h.modeId,fanStatus:h.status,fanKWh,baseIntervalId:s?.id??null,accounted,reason:accounted?null:!s?'missing-base-hour':'unknown-fan-duty'};
 });
 const ledger=steps.length?calculateOperationalEnergy({...a,steps}):null;
 const ledgerRows=new Map((ledger?.results.steps??[]).map(s=>[s.id,s]));
 for(const r of rows){const s=r.accounted?ledgerRows.get(r.baseIntervalId):null;r.gridImportKWh=s?.gridImportKWh??null;r.operationalKgCO2e=s?.operationalKgCO2e??null;}
 const complete=steps.length===rows.length,serviceComplete=rows.every(r=>r.fanStatus==='met');
 const summary={format:'tensorarchitect-terminal-fan-grid-carbon',schemaVersion:1,inputSHA256:await hashJSON(input),fanId:f.fanId,yearUTC:f.yearUTC,selection:input.selection,boundarySource,
  declaredHours:rows.length,accountedHours:steps.length,missingBaseHours:rows.filter(r=>r.baseIntervalId===null).length,unknownFanHours:rows.filter(r=>r.fanKWh===null).length,unmetOrUnverifiedFanHours:rows.filter(r=>r.fanStatus!=='met').length,
  complete,serviceComplete,coveredTotals:ledger?.results.totals??null,annualTotals:complete?ledger.results.totals:null,annualServiceQualified:complete&&serviceComplete,annualBuildingEnergyVerified:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Base fan slot must be zero; exclusion from other categories and equipment COP is a declared source boundary, not independently verified.','Known unmet fan energy is retained; unknown fan energy or missing base hour excludes that entire interval from aggregate totals.','No cross-mode equal-service comparison, annualization, export carbon credit or real-building approval.']};
 return {summary,rows,ledger};
}

export async function buildTerminalFanCarbonPackage(input){
 const {summary,rows}=await accountTerminalFanGridCarbon(input);
 const files=[{name:'hourly-carbon.csv',content:csv([['hour_utc','mode','fan_status','fan_kWh','base_interval','accounted','reason','grid_import_kWh','operational_kgCO2e','inputSHA256'],...rows.map(r=>[r.startUTC,r.modeId,r.fanStatus,r.fanKWh,r.baseIntervalId,r.accounted,r.reason,r.gridImportKWh,r.operationalKgCO2e,summary.inputSHA256])])},{name:'summary.json',content:json(summary)}];
 const manifest={format:'tensorarchitect-terminal-fan-carbon-package',schemaVersion:1,inputSHA256:summary.inputSHA256,files:await Promise.all(files.map(async f=>({name:f.name,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false};
 files.push({name:'manifest.json',content:json(manifest)});return {manifest,files};
}
export async function verifyTerminalFanCarbonPackage({input,files}){
 checkJSON(files);if(!Array.isArray(files))throw new TypeError('files array required');
 for(const f of files){plain(f,['name','content'],'received file');if(typeof f.name!=='string'||typeof f.content!=='string')throw new TypeError('received text file required');}
 validateFileNames(files);const got=new Map(files.map(f=>[f.name,f.content])),expected=await buildTerminalFanCarbonPackage(input);
 if(got.size!==expected.files.length||expected.files.some(f=>got.get(f.name)!==f.content))throw new Error('fan carbon package differs from exact replay');
 return {status:'verified-exact-replay',inputSHA256:expected.manifest.inputSHA256,fileCount:got.size,engineeringApproved:false};
}

/** Independent fan trees, one exclusive aggregate electricity boundary.
 * Equipment associations are supplied, not checked against actual BIM geometry. */
export async function accountTerminalFanFleetGridCarbon(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['basis','boundarySource','accounting','fans'],'fan fleet ledger');
 if(input.basis!=='base-ledger-excludes-all-target-fans-all-energy-uses')throw new TypeError('exclusive fleet boundary required');
 const boundarySource=text(input.boundarySource,'fleet boundary source');
 if(!Array.isArray(input.fans)||!input.fans.length)throw new TypeError('nonempty fan fleet required');
 const equipmentIds=new Set(),fanIds=new Set(),members=[];
 for(const m of input.fans){
  plain(m,['equipmentId','bindingSource','selection','fanInput'],'fan fleet member');
  const equipmentId=id(m.equipmentId,'equipment ID'),bindingSource=text(m.bindingSource,'equipment association source');
  if(equipmentIds.has(equipmentId))throw new TypeError('duplicate equipment ID');
  if(!['scheduled','optimized'].includes(m.selection))throw new TypeError('explicit selection required');
  const f=m.selection==='scheduled'?accountHourlyTerminalFanDuty(m.fanInput):optimizeHourlyTerminalFanModes(m.fanInput);
  if(fanIds.has(f.fanId))throw new TypeError('duplicate fan ID');
  equipmentIds.add(equipmentId);fanIds.add(f.fanId);members.push({equipmentId,bindingSource,selection:m.selection,f});
 }
 const yearUTC=members[0].f.yearUTC,a=normalizeOperationalEnergyInput(input.accounting),{stamp,byHour,hours}=alignFanLedger(a,yearUTC);
 if(members.some(m=>m.f.yearUTC!==yearUTC||m.f.rows.length!==hours))throw new TypeError('all fans must use the same complete UTC year');
 const steps=[],rows=Array.from({length:hours},(_,i)=>{
  const s=byHour.get(i),fans=members.map(m=>{const h=m.f.rows[i];return {equipmentId:m.equipmentId,fanId:m.f.fanId,modeId:h.modeId,status:h.status,kWh:h.energyKWh};});
  const unknown=fans.filter(f=>f.kWh===null).map(f=>f.equipmentId),knownFanKWh=unknown.length===fans.length?null:fans.reduce((sum,f)=>sum+(f.kWh??0),0);
  const fanKWh=unknown.length?null:knownFanKWh,accounted=!!s&&fanKWh!==null;
  if(accounted)steps.push({...s,electricLoadsKW:{...s.electricLoadsKW,fans:fanKWh}});
  return {hourIndex:i,startUTC:stamp(i),fans,knownFanKWh,fanKWh,unknownEquipmentIds:unknown,baseIntervalId:s?.id??null,accounted,reason:accounted?null:!s?'missing-base-hour':'unknown-fan-duty'};
 });
 const ledger=steps.length?calculateOperationalEnergy({...a,steps}):null;
 const ledgerRows=new Map((ledger?.results.steps??[]).map(s=>[s.id,s]));
 for(const r of rows){const s=r.accounted?ledgerRows.get(r.baseIntervalId):null;r.gridImportKWh=s?.gridImportKWh??null;r.operationalKgCO2e=s?.operationalKgCO2e??null;}
 const complete=steps.length===hours,serviceComplete=rows.every(r=>r.fans.every(f=>f.status==='met'));
 const summary={format:'tensorarchitect-terminal-fan-fleet-grid-carbon',schemaVersion:1,inputSHA256:await hashJSON(input),yearUTC,boundarySource,declaredHours:hours,accountedHours:steps.length,missingBaseHours:rows.filter(r=>r.baseIntervalId===null).length,unknownFanHours:rows.filter(r=>r.fanKWh===null).length,
  members:members.map((m,j)=>({equipmentId:m.equipmentId,fanId:m.f.fanId,bindingSource:m.bindingSource,selection:m.selection,knownHours:rows.filter(r=>r.fans[j].kWh!==null).length,knownKWh:rows.some(r=>r.fans[j].kWh!==null)?rows.reduce((s,r)=>s+(r.fans[j].kWh??0),0):null,unmetOrUnverifiedHours:rows.filter(r=>r.fans[j].status!=='met').length})),
  complete,serviceComplete,coveredTotals:ledger?.results.totals??null,annualTotals:complete?ledger.results.totals:null,annualServiceQualified:complete&&serviceComplete,annualBuildingEnergyVerified:false,engineeringApproved:false,readyForConstruction:false,
  limitations:['Independent fan trees only; physical equipment association and disjoint electricity boundary are declared, not verified against BIM or COP.','Unknown fan duty excludes the whole interval from building totals, but known member energy remains visible; known unmet duty is accounted.','No equal-service savings, annualization, or real-building approval.']};
 return {summary,rows,ledger};
}
export async function buildTerminalFanFleetCarbonPackage(input){
 const {summary,rows}=await accountTerminalFanFleetGridCarbon(input);
 const files=[{name:'hourly-carbon.csv',content:csv([['hour_utc','known_fan_kWh','all_fan_kWh','unknown_equipment','base_interval','accounted','reason','grid_import_kWh','operational_kgCO2e','inputSHA256'],...rows.map(r=>[r.startUTC,r.knownFanKWh,r.fanKWh,r.unknownEquipmentIds.join(';'),r.baseIntervalId,r.accounted,r.reason,r.gridImportKWh,r.operationalKgCO2e,summary.inputSHA256])])},{name:'hourly-fan-duty.csv',content:csv([['hour_utc','equipment_id','fan_id','mode','status','kWh','inputSHA256'],...rows.flatMap(r=>r.fans.map(f=>[r.startUTC,f.equipmentId,f.fanId,f.modeId,f.status,f.kWh,summary.inputSHA256]))])},{name:'summary.json',content:json(summary)}];
 const manifest={format:'tensorarchitect-terminal-fan-fleet-carbon-package',schemaVersion:1,inputSHA256:summary.inputSHA256,files:await Promise.all(files.map(async f=>({name:f.name,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false};
 files.push({name:'manifest.json',content:json(manifest)});return {manifest,files};
}
export async function verifyTerminalFanFleetCarbonPackage({input,files}){
 checkJSON(files);if(!Array.isArray(files))throw new TypeError('files array required');
 for(const f of files){plain(f,['name','content'],'received file');if(typeof f.name!=='string'||typeof f.content!=='string')throw new TypeError('received text file required');}
 validateFileNames(files);const got=new Map(files.map(f=>[f.name,f.content])),expected=await buildTerminalFanFleetCarbonPackage(input);
 if(got.size!==expected.files.length||expected.files.some(f=>got.get(f.name)!==f.content))throw new Error('fan fleet carbon package differs from exact replay');
 return {status:'verified-exact-replay',inputSHA256:expected.manifest.inputSHA256,fileCount:got.size,engineeringApproved:false};
}
