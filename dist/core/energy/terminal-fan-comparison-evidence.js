import {checkJSON,plain,text,hashJSON,csv,sha256,utf8,json,validateFileNames} from '../production-data.js';
import {optimizeHourlyTerminalFanModes} from './terminal-fan-mode-optimization.js';

/** This records the actual comparator and delivered service; does not certify
 * supplied schedules, outdoor-air delivery, operating patterns or actual savings. */
export async function compareTerminalFanSchedules(input){
 checkJSON(input);input=structuredClone(input);plain(input,['fanInput','baselineScheduleName','baselineScheduleSource','scenarioSource'],'风机时序比较');
 const {fanInput}=input,baselineScheduleName=text(input.baselineScheduleName,'基准运行表名称',250),baselineScheduleSource=text(input.baselineScheduleSource,'基准运行表来源',1500),scenarioSource=text(input.scenarioSource,'公共场景范围',1500);
 const result=optimizeHourlyTerminalFanModes(fanInput),modeFlows=new Map(result.modeResults.map(m=>[m.modeId,m.flows]));
 const rows=result.rows.map(r=>({hourIndex:r.hourIndex,demandSource:r.demandSource,required:r.requiredFlowsM3S,
  baseline:{mode:r.baselineModeId,status:r.baselineStatus,delivered:modeFlows.get(r.baselineModeId)??null,kWh:r.baselineEnergyKWh},
  candidate:{mode:r.modeId,status:r.status,delivered:r.deliveredFlowsM3S,kWh:r.energyKWh}}));
 function side(k){
  const n=result.terminalOrder.length,known=Array(n).fill(0),required=Array(n).fill(0),unmet=Array(n).fill(0),unknown=Array(n).fill(0);
  for(const row of rows)for(let i=0;i<n;i++){
   required[i]+=row.required[i]*3600;
   const q=row[k].delivered?.[i];if(q==null){unknown[i]++;continue;}
   known[i]+=q*3600;if(q<row.required[i])unmet[i]++;
  }
  return {unmetOrUnverifiedHours:rows.filter(row=>row[k].status!=='met').length,
   terminals:result.terminalOrder.map((id,i)=>({id,requiredVolumeM3:required[i],deliveredVolumeM3:unknown[i]?null:known[i],knownDeliveredVolumeM3:known[i],unmetKnownHours:unmet[i],unverifiedHours:unknown[i]}))};
 }
 const baseline={name:baselineScheduleName,source:baselineScheduleSource,scheduleSHA256:await hashJSON(fanInput.hours.map(h=>[h.hourIndex,h.modeId])),energyKWh:result.baselineAnnualEnergyKWh,...side('baseline')};
 const candidate={energyKWh:result.annualEnergyKWh,...side('candidate')};
 const identicalModeledTerminalDelivery=result.comparable&&rows.every(r=>r.required.every((_,i)=>Math.abs(r.baseline.delivered[i]-r.candidate.delivered[i])<=1e-10));
 const demandSHA256=await hashJSON({terminalOrder:result.terminalOrder,hours:fanInput.hours.map(h=>[h.hourIndex,h.requiredFlowsM3S,h.demandSource])});
 const systemInputSHA256=await hashJSON(Object.fromEntries(Object.entries(fanInput).filter(([k])=>k!=='hours')));
 const rowCSV=csv([['hour_UTC','terminal','required_m3_s','baseline_delivered_m3_s','candidate_delivered_m3_s','baseline_mode','candidate_mode','baseline_status','candidate_status','demand_source'],
  ...rows.flatMap(r=>result.terminalOrder.map((id,i)=>[r.hourIndex,id,r.required[i],r.baseline.delivered?.[i]??'',r.candidate.delivered?.[i]??'',r.baseline.mode,r.candidate.mode,r.baseline.status,r.candidate.status,r.demandSource]))]);
 const energyCSV=csv([['hour_UTC','baseline_mode','baseline_kWh','baseline_status','candidate_mode','candidate_kWh','candidate_status'],
  ...rows.map(r=>[r.hourIndex,r.baseline.mode,r.baseline.kWh??'',r.baseline.status,r.candidate.mode,r.candidate.kWh??'',r.candidate.status])]);
 return {format:'tensorarchitect-fan-comparison-evidence',schemaVersion:1,scope:'modeled fan electricity under matching minimum supply requests; not ventilation or thermal-service equivalence',
  scenarioSource,yearUTC:result.yearUTC,systemInputSHA256,demandSHA256,baseline,candidate,
  comparableOnMinimumRequestedSupply:result.comparable,identicalModeledTerminalDelivery,broaderServiceEquivalenceEstablished:false,
  modeledDifferenceKWh:result.savingsKWh,modeledDifferenceFraction:result.savingsFraction,readyForConstruction:false,engineeringApproved:false,
  rows,rowCSV,energyCSV};
}

/** Editable yearly reports with a replay receiver. Same bytes are a technical
 * receiving check, not evidence of field operation or CAD acceptance. */
export async function buildTerminalFanReviewPackage(input){
 const report=await compareTerminalFanSchedules(input);
 const {rows,rowCSV,energyCSV,...summary}=report;
 const files=[{name:'terminal-hourly.csv',content:rowCSV},{name:'fan-hourly.csv',content:energyCSV},{name:'summary.json',content:json({...summary,hourCount:rows.length})}];
 const manifest={format:'tensorarchitect-terminal-fan-review-package',schemaVersion:1,yearUTC:report.yearUTC,engineeringApproved:false,files:await Promise.all(files.map(async f=>({name:f.name,bytes:utf8.encode(f.content).length,sha256:await sha256(f.content)})))};
 files.push({name:'manifest.json',content:json(manifest)});
 checkJSON(files);return {manifest,files};
}
export async function verifyTerminalFanReviewPackage({input,files}){
 checkJSON(files);if(!Array.isArray(files))throw new TypeError('files array required');
 for(const f of files){plain(f,['name','content'],'received file');if(typeof f.name!=='string'||typeof f.content!=='string')throw new TypeError('received text file required');}
 validateFileNames(files);
 const received=new Map(files.map(f=>[f.name,f.content])),expected=await buildTerminalFanReviewPackage(input);
 if(received.size!==expected.files.length||expected.files.some(f=>received.get(f.name)!==f.content))throw new Error('annual fan review package differs from exact replay');
 return {status:'verified-exact-replay',yearUTC:expected.manifest.yearUTC,fileCount:received.size,engineeringApproved:false};
}
