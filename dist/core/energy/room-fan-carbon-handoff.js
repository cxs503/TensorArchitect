/** WP-012: replay current BIM room/fan duty into the existing operational ledger. */
import {checkJSON,plain,text,hashJSON,csv,json,sha256,utf8,validateFileNames} from '../production-data.js';
import {normalizeOperationalEnergyInput,calculateOperationalEnergy} from '../operational-energy.js';
import {verifyRoomConditionAnnualFanAccount} from '../hvac/room-condition-fan-handoff.js';

export async function accountRoomFanGridCarbon(raw){
 checkJSON(raw);const input=structuredClone(raw);
 plain(input,['basis','boundarySource','expectedProjectSHA256','annualInput','annualReceipt','accounting'],'room fan carbon');
 if(input.basis!=='base-ledger-excludes-current-room-fan-all-energy-uses')throw new TypeError('exclusive fan boundary required');
 const boundarySource=text(input.boundarySource,'energy boundary source');
 const f=await verifyRoomConditionAnnualFanAccount(input.annualInput,input.annualReceipt);
 if(f.association.projectSHA256!==input.expectedProjectSHA256)throw new RangeError('energy ledger project revision differs from room fan model');
 const a=normalizeOperationalEnergyInput(input.accounting);
 const start=Date.UTC(f.yearUTC,0,1),end=Date.UTC(f.yearUTC+1,0,1),stamp=i=>new Date(start+i*3600000).toISOString();
 if(a.period.start!==stamp(0)||a.period.end!==new Date(end).toISOString())throw new RangeError('exact UTC calendar year required');
 const base=new Map();
 for(const s of a.steps){
  const i=(Date.parse(s.start)-start)/3600000;
  if(!Number.isInteger(i)||s.start!==stamp(i)||s.end!==stamp(i+1))throw new RangeError('exact hourly ledger intervals required');
  if(s.electricLoadsKW.fans!==0)throw new RangeError('base fan slot must be zero; no double counting');
  base.set(i,s);
 }
 const steps=[],rows=f.hourly.map((h,i)=>{
  const s=base.get(i),accounted=!!s&&h.fanKWh!==null;
  if(accounted)steps.push({...s,electricLoadsKW:{...s.electricLoadsKW,fans:h.fanKWh}});
  return {...h,baseIntervalId:s?.id??null,accounted,ledgerReason:accounted?null:!s?'missing-base-hour':'unknown-fan-duty'};
 });
 const ledger=steps.length?calculateOperationalEnergy({...a,steps}):null;
 const byId=new Map((ledger?.results.steps??[]).map(s=>[s.id,s]));
 for(const r of rows){const s=r.accounted?byId.get(r.baseIntervalId):null;r.gridImportKWh=s?.gridImportKWh??null;r.operationalKgCO2e=s?.operationalKgCO2e??null;}
 const complete=steps.length===rows.length,serviceComplete=f.coverage.unmetHours===0&&f.coverage.unknownHours===0;
 const summary={schema:'tensorarchitect.room-fan-grid-carbon/1',association:{...f.association,inputSHA256:await hashJSON(input)},boundarySource,yearUTC:f.yearUTC,fanCoverage:f.coverage,knownFanKWh:f.knownKWh,annualFanKWh:f.annualKWh,accountedHours:steps.length,missingBaseHours:rows.filter(r=>r.baseIntervalId===null).length,complete,serviceComplete,coveredTotals:ledger?.results.totals??null,annualTotals:complete?ledger.results.totals:null,annualFanServiceQualified:complete&&serviceComplete,annualBuildingEnergyVerified:false,engineeringApproved:false,readyForConstruction:false,
 limitations:['One complete current BIM fan/system; other energy uses and exclusion of the fan from COP and other categories are explicitly declared, not independently verified.','Hourly steady room conditions, not dynamic thermal simulation. Known unmet electricity retained; unknown intervals not zero or annualized. No export carbon credit or engineering approval.']};
 return {summary,rows,ledger};
}
export async function buildRoomFanCarbonPackage(input){
 const {summary,rows}=await accountRoomFanGridCarbon(input),a=summary.association;
 const files=[{name:'hourly-room-fan-carbon.csv',content:csv([['projectSHA256','annualInputSHA256','fanObjectId','hourUTC','conditionId','status','reason','fanKWh','baseInterval','accounted','ledgerReason','gridImportKWh','operationalKgCO2e','inputSHA256'],...rows.map(r=>[a.projectSHA256,a.annualInputSHA256,a.fanObjectId,r.startUTC,r.conditionId,r.status,r.reason,r.fanKWh,r.baseIntervalId,r.accounted,r.ledgerReason,r.gridImportKWh,r.operationalKgCO2e,a.inputSHA256])])},{name:'summary.json',content:json(summary)}];
 const manifest={schema:'tensorarchitect.room-fan-carbon-package/1',association:a,files:await Promise.all(files.map(async f=>({name:f.name,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)}))),engineeringApproved:false};
 files.push({name:'manifest.json',content:json(manifest)});return {manifest,files};
}
export async function verifyRoomFanCarbonPackage({input,files}){
 checkJSON(files);files=structuredClone(files);
 if(!Array.isArray(files))throw new TypeError('files array required');
 for(const f of files){plain(f,['name','content'],'received file');if(typeof f.name!=='string'||typeof f.content!=='string')throw new TypeError('received text file required');}
 validateFileNames(files);const got=new Map(files.map(f=>[f.name,f.content])),expected=await buildRoomFanCarbonPackage(input);
 if(got.size!==expected.files.length||expected.files.some(f=>got.get(f.name)!==f.content))throw new RangeError('room fan carbon package differs from exact replay');
 return {status:'verified-exact-replay',association:expected.manifest.association,fileCount:got.size,engineeringApproved:false};
}
