/** Export simultaneously occurring local member end actions, in SI. Internal solved combination data only; no design approval or independent receipt authentication. */
export function combinationMemberActionRows(combined,resultSHA256){
 const fail=message=>{throw new RangeError(message);};
 const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
 const label=x=>typeof x==='string'&&x.trim().length>0;
 if(!digest(resultSHA256)||!digest(combined?.sourceModelSHA256)||!Number.isInteger(combined.sourceRevision)||!Array.isArray(combined.results)||!combined.results.length)fail('Invalid combination action source');
 const table=[['projectSHA256','sourceRevision','combinationResultSHA256','combinationId','analysisModelSHA256','memberId','objectId','fromNodeId','toNodeId','localAxesJSON','Fx1N','Fy1N','Fz1N','Mx1Nm','My1Nm','Mz1Nm','Fx2N','Fy2N','Fz2N','Mx2Nm','My2Nm','Mz2Nm']];
 const topology=new Map(),caseIds=new Set();
 for(const [index,c] of combined.results.entries()){
  const r=c.result;
  if(!label(c.id)||caseIds.has(c.id)||r?.caseId!==c.id||r.sourceModelSHA256!==combined.sourceModelSHA256||r.sourceRevision!==combined.sourceRevision||!digest(r.modelSHA256)||r.modelSHA256!==c.request?.expectedModelSHA256||!Array.isArray(r.frameMembers))fail('Mixed or duplicate combination action source');
  caseIds.add(c.id);
  const seen=new Set();
  for(const m of r.frameMembers){
   if(![m.id,m.objectId,m.from,m.to].every(label)||seen.has(m.id)||m.localAxes==null||!Array.isArray(m.localEndForces)||m.localEndForces.length!==12||!m.localEndForces.every(Number.isFinite))fail('Invalid or duplicate member action vector');
   seen.add(m.id);
   const axes=JSON.stringify(m.localAxes),identity=JSON.stringify([m.objectId,m.from,m.to,axes]);
   if(index===0)topology.set(m.id,identity);
   else if(topology.get(m.id)!==identity)fail('Combination member topology mismatch');
   table.push([combined.sourceModelSHA256,combined.sourceRevision,resultSHA256,c.id,r.modelSHA256,m.id,m.objectId,m.from,m.to,axes,...m.localEndForces]);
  }
  if(seen.size!==topology.size)fail('Incomplete combination member coverage');
 }
 return table;
}
