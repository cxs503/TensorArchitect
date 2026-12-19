import {checkJSON,plain,text,hashJSON,csv,json,sha256,utf8,validateFileNames} from '../production-data.js';
import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
import {accountHourlyTerminalFanDuty} from './hourly-terminal-fan-duty.js';
import {optimizeHourlyTerminalFanModes} from './terminal-fan-mode-optimization.js';

/** One explicitly exclusive fan electricity boundary. Not a general whole-building
 * equal-service comparison, BIM association, or a verified carbon inventory. */
export async function accountTerminalFanGridCarbon(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['basis','boundarySource','selection','accounting','fanInput'],'fan electricity ledger');
 if(input.basis!=='base-ledger-excludes-target-fan-all-energy-uses')throw new TypeError('exclusive fan boundary required');
 const boundarySource=text(input.boundarySource,'fan boundary source');
 if(!['scheduled','optimized'].includes(input.selection))throw new TypeError('explicit selection required');
 const a=normalizeOperationalEnergyInput(input.accounting),f=input.selection==='scheduled'?accountHourlyTerminalFanDuty(input.fanInput):optimizeHourlyTerminalFanModes(input.fanInput);
 const start=Date.UTC(f.yearUTC,0,1),end=Date.UTC(f.yearUTC+1,0,1),stamp=i=>new Date(start+i*3600000).toISOString();
 if(a.period.start!==stamp(0)||a.period.end!==new Date(end).toISOString())throw new TypeError('exact UTC fan calendar year required');
 const byHour=new Map();
 for(const s of a.steps){
  const i=(Date.parse(s.start)-start)/3600000;
  if(!Number.isInteger(i)||s.start!==stamp(i)||s.end!==stamp(i+1))throw new TypeError('exact UTC hourly ledger intervals required');
  if(s.electricLoadsKW.fans!==0)throw new TypeError('base fan electricity slot must be zero; no double counting');
  byHour.set(i,s);
 }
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
 const files=[{name:'hourly-carbon.csv',content:csv([['hour_utc','mode','fan_status','fan_kWh','base_interval','accounted','reason','grid_import_kWh','operational_kgCO2e'],...rows.map(r=>[r.startUTC,r.modeId,r.fanStatus,r.fanKWh,r.baseIntervalId,r.accounted,r.reason,r.gridImportKWh,r.operationalKgCO2e])])},{name:'summary.json',content:json(summary)}];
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
