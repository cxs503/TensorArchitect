/** Aggregate disjoint, already verified finish groups. Not an admission or pricing engine. */
export function summarizeGroupedFinishRevision(groups){
  const require=(v,m)=>{if(!v)throw new RangeError(m);};
  const roles=['floor','ceiling','wall','skirting','reveal'];
  require(Array.isArray(groups)&&groups.length>0&&groups.length<=100,'Explicit bounded finish groups required');
  const currency=groups[0].currency,used=new Set(),roomIds=new Set();
  require(typeof currency==='string'&&currency.length>0,'Invalid finish currency');
  for(const g of groups){
    require(g.currency===currency,'Mixed finish group currencies');
    require(typeof g.levelId==='string'&&g.levelId.length>0&&Array.isArray(g.roomIds)&&g.roomIds.length===(g.kind==='joint'?2:1)&&['joint','room'].includes(g.kind),'Invalid finish group');
    require(Array.isArray(g.scopeObjectIds)&&g.scopeObjectIds.length>0&&g.roomIds.every(id=>g.scopeObjectIds.includes(id)),'Invalid group scope');
    for(const id of g.scopeObjectIds){require(typeof id==='string'&&id.length>0&&!used.has(id),'Duplicate finish object across groups');used.add(id);}
    for(const id of g.roomIds){require(!roomIds.has(id),'Duplicate finish room across groups');roomIds.add(id);}
    require(Array.isArray(g.quantities)&&g.quantities.length===roles.length&&roles.every(role=>g.quantities.filter(q=>q.role===role&&q.unit==='m2'&&Number.isFinite(q.before)&&q.before>=0&&Number.isFinite(q.after)&&q.after>=0).length===1),'Invalid grouped quantity roles');
    require([g.beforeTotal,g.afterTotal].every(n=>n===null||(Number.isFinite(n)&&n>=0)),'Invalid grouped amount');
  }
  function sum(rows){
    const quantities=roles.map(role=>{
      const q=rows.map(g=>g.quantities.find(q=>q.role===role));
      const before=q.reduce((n,x)=>n+x.before,0),after=q.reduce((n,x)=>n+x.after,0);
      require(Number.isFinite(before)&&Number.isFinite(after),'Nonfinite grouped quantity');
      return {role,unit:'m2',before,after,delta:after-before};
    });
    const total=key=>{if(rows.some(g=>g[key]===null))return null;const n=rows.reduce((v,g)=>v+g[key],0);require(Number.isFinite(n),'Nonfinite grouped amount');return n;};
    const before=total('beforeTotal'),after=total('afterTotal');
    return {quantities,selectedScopeBefore:before,selectedScopeAfter:after,selectedScopePriceDelta:before===null||after===null?null:after-before};
  }
  const levels=[...new Set(groups.map(g=>g.levelId))].map(levelId=>{const rows=groups.filter(g=>g.levelId===levelId);return {levelId,roomIds:rows.flatMap(g=>g.roomIds),...sum(rows)};});
  return {currency,selectedRoomCount:roomIds.size,scopeObjectIds:[...used],levels,...sum(groups),coverageDenominator:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false};
}

/** Every admitted physical shared object in a selected group must retain all
 * of its room witnesses. A one-sided independent budget is not joint coverage. */
export function assertGroupedSourceClosure(mapping,roomIds,scopeObjectIds){
  const selected=new Set(roomIds),byId=new Map(mapping.map(m=>[m.objectId,m]));
  for(const id of scopeObjectIds){
    const row=byId.get(id);
    if(!row)throw new RangeError('Grouped finish object lacks source mapping');
    const witnesses=row.reviewBindings??[];
    if(witnesses.some(w=>!selected.has(w.roomId)))
      throw new RangeError('Shared finish source requires all witnessed rooms in one group');
  }
}
