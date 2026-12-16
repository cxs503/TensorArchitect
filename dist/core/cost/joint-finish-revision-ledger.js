/** Reconcile existing joint measurement lines by room and role; never price a failed coordination scope. */
export function jointFinishRevisionLedger(previous,current,roomIds){
  const roles=['floor','ceiling','wall','skirting','reveal'];
  const require=(v,m)=>{if(!v)throw new RangeError(m);};
  const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8+1e-10*Math.max(Math.abs(a),Math.abs(b));
  require(Array.isArray(roomIds)&&roomIds.length===2&&roomIds.every(x=>typeof x==='string'&&x.length>0)&&new Set(roomIds).size===2,'Two distinct ledger rooms required');
  require(previous.levelId===current.levelId&&previous.currency===current.currency,'Ledger level or currency changed');
  function stage(s){
    require(Array.isArray(s.lines)&&Array.isArray(s.quantities),'Missing joint measurement lines');
    require(s.lines.every(l=>roomIds.includes(l.spaceId)&&l.levelId===s.levelId&&roles.includes(l.role)&&l.unit==='m2'&&Number.isFinite(l.areaM2)&&l.areaM2>=0&&(l.amount===null||(Number.isFinite(l.amount)&&l.amount>=0))),'Invalid joint ledger line');
    const rows=roomIds.flatMap(spaceId=>roles.map(role=>{
      const lines=s.lines.filter(l=>l.spaceId===spaceId&&l.role===role);
      return {spaceId,role,unit:'m2',areaM2:lines.reduce((v,l)=>v+l.areaM2,0),knownSubtotal:lines.reduce((v,l)=>v+(l.amount??0),0),unpricedLineCount:lines.filter(l=>l.amount===null).length};
    }));
    require(rows.every(r=>Number.isFinite(r.areaM2)&&Number.isFinite(r.knownSubtotal)),'Nonfinite joint ledger row');
    for(const role of roles){
      const q=s.quantities.filter(q=>q.role===role&&q.unit==='m2');
      require(q.length===1&&close(q[0].areaM2,rows.filter(r=>r.role===role).reduce((v,r)=>v+r.areaM2,0)),'Joint ledger quantity reconciliation failed');
    }
    const sum=rows.reduce((v,r)=>v+r.knownSubtotal,0);
    require(close(sum,s.knownSubtotal),'Joint ledger subtotal reconciliation failed');
    const ready=s.coverageComplete===true&&s.heightComplete===true&&s.priceComplete===true;
    require(ready?(rows.every(r=>r.unpricedLineCount===0)&&close(sum,s.coordinatedSelectedScopeTotal)):s.coordinatedSelectedScopeTotal===null,'Joint ledger eligibility mismatch');
    return {rows,ready,sum};
  }
  const a=stage(previous),b=stage(current);
  const rows=b.rows.map((r,i)=>{
    const p=a.rows[i],before=a.ready?p.knownSubtotal:null,after=b.ready?r.knownSubtotal:null;
    return {spaceId:r.spaceId,role:r.role,unit:r.unit,beforeAreaM2:p.areaM2,afterAreaM2:r.areaM2,deltaAreaM2:r.areaM2-p.areaM2,beforeKnownSubtotal:p.knownSubtotal,afterKnownSubtotal:r.knownSubtotal,beforeUnpricedLineCount:p.unpricedLineCount,afterUnpricedLineCount:r.unpricedLineCount,coordinatedBefore:before,coordinatedAfter:after,coordinatedDelta:before===null||after===null?null:after-before};
  });
  const delta=a.ready&&b.ready?b.sum-a.sum:null;
  if(delta!==null)require(close(delta,rows.reduce((v,r)=>v+r.coordinatedDelta,0)),'Joint ledger delta reconciliation failed');
  return {levelId:current.levelId,currency:current.currency,rows,beforeKnownSubtotal:a.sum,afterKnownSubtotal:b.sum,coordinatedBefore:a.ready?a.sum:null,coordinatedAfter:b.ready?b.sum:null,coordinatedDelta:delta,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
}
