// Public synthetic junction replay only. Geometry candidate, not approval or production writeback.
// node scripts/structural-detailing/replay-surface-bar-junction.mjs original.ifc trial.json candidate.ifc
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {importBIMIFC,exportBIMIFC} from '../../dist/core/bim-exchange.js';
import {applyBimCommands,bimQuantities,compareBimProjects} from '../../dist/core/bim-model.js';
const sha=x=>createHash('sha256').update(x).digest('hex');
const sourceSHA='290c11a5925a858b5225f17d3a2116a5e4a96e14dce4eb68e8f9199ed1a05bad';
const near=(a,b)=>assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<1e-8,`mismatch ${a} ${b}`);
const vec=v=>assert.ok(Array.isArray(v)&&v.length===3&&v.every(Number.isFinite));
export function replay(raw,trial){
 assert.equal(sha(raw),sourceSHA,'only the declared public synthetic input');
 assert.equal(trial.original.sha256,sourceSHA);assert.equal(trial.trial.sha256,sourceSHA);
 const read=importBIMIFC(raw.toString('utf8'));assert.equal(read.validation.status,'passed');
 const p=read.project, bars=p.bim.elements.filter(e=>e.category==='rebar');assert.equal(bars.length,98);
 const byId=new Map(bars.map(e=>[e.id,e])), moves=Object.entries(trial.trial.shifts);assert.ok(moves.length&&moves.length<=bars.length);
 const commands=moves.map(([id,m])=>{
  const e=byId.get(id);assert.ok(e&&e.geometry.kind==='segment'&&e.geometry.section==='circle'&&!e.locked);
  const host=e.properties.find(x=>x.set==='TA_Reinforcement'&&x.name==='HostId')?.value;
  assert.equal(host,m.host);const l=p.levels.find(x=>x.id===e.levelId),b=p.buildings.find(x=>x.id===l.buildingId),origin=[b.x,b.y,l.elevation];
  const layer=e.properties.find(x=>x.set==='TA_Reinforcement'&&x.name==='Layer')?.value;
  assert.ok(layer);const axis=host==='SLAB'?(layer.endsWith('X')?1:layer.endsWith('Y')?0:-1):host==='WALL'?(layer.endsWith('U')?2:layer.endsWith('V')?0:-1):-1;
  assert.ok(axis>=0,`unsupported layer ${layer}`);
  for(const v of [m.old_start_m,m.old_end_m,m.new_start_m,m.new_end_m,m.delta_m])vec(v);
  assert.ok(Math.abs(m.delta_m[axis])<=.03+1e-8&&Math.abs(m.delta_m[axis])>1e-8);
  for(let i=0;i<3;i++){
   if(i!==axis)near(m.delta_m[i],0);
   near(e.geometry.start[i]+origin[i],m.old_start_m[i]);near(e.geometry.end[i]+origin[i],m.old_end_m[i]);
   near(m.new_start_m[i]-m.old_start_m[i],m.delta_m[i]);near(m.new_end_m[i]-m.old_end_m[i],m.delta_m[i]);
  }
  return {op:'update',collection:'elements',id,changes:{geometry:{...e.geometry,start:e.geometry.start.map((v,i)=>v+m.delta_m[i]),end:e.geometry.end.map((v,i)=>v+m.delta_m[i])}}};
 });
 const q=applyBimCommands(p,commands,{expectedRevision:p.revision});assert.equal(q.revision,p.revision+1);assert.equal(q.provenance.geometryReviewed,false);
 const diff=compareBimProjects(p,q);assert.equal(diff.summary.added,0);assert.equal(diff.summary.removed,0);assert.deepEqual(diff.modified.map(x=>x.id).sort(),commands.map(x=>x.id).sort());
 const ids=bars.map(e=>e.id),old=bimQuantities(p,{objectIds:ids}),next=bimQuantities(q,{objectIds:ids});
 for(const k of ['length','netVolume','knownMass'])near(old.totals[k],next.totals[k]);
 const output=exportBIMIFC(q,{createdAt:'2026-12-13T00:00:00Z'}),back=importBIMIFC(output);assert.equal(back.validation.status,'passed');assert.deepEqual(back.project,q);
 return {output,report:{sourceSHA256:sha(raw),outputSHA256:sha(output),sourceRevision:p.revision,candidateRevision:q.revision,modified:diff.summary.modified,bars:ids.length,quantities:next.totals,ifcEntities:back.validation.entities,engineeringApproved:false,geometryOnlyCandidate:true,independentGeometryCheckRequired:true}};
}
if(process.argv.length===5){
 const raw=fs.readFileSync(process.argv[2]),trial=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
 // Negative inputs must reject, before exporting a candidate.
 for(const mutate of [t=>Object.values(t.trial.shifts)[0].old_start_m[0]+=.01,t=>Object.values(t.trial.shifts)[0].delta_m[0]+=.01,t=>Object.values(t.trial.shifts)[0].host='WRONG']){const t=structuredClone(trial);mutate(t);assert.throws(()=>replay(raw,t));}
 assert.throws(()=>replay(Buffer.concat([raw,Buffer.from(' ')]),trial));
 const {output,report}=replay(raw,trial);fs.writeFileSync(process.argv[4],output,{flag:'wx'});console.log(JSON.stringify({...report,negativeCases:4},null,2));
}
