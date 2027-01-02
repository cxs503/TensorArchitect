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

/** Diagnostic partial pricing of the existing disjoint, replayed finish groups.
 * A joint group with unresolved physical allocation is excluded from aggregation;
 * missing-price lines are retained even in that group. No price is inferred. */
export function summarizeGroupedFinishPriceReview(groups){
  const require=(v,m)=>{if(!v)throw new RangeError(m);};
  const close=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8+1e-10*Math.max(Math.abs(a),Math.abs(b));
  const stage=(items,key)=>{
    const included=[],excludedGroups=[],unpricedRows=[],blockedGroups=[];
    for(const g of items){
      const s=g[key],coverageComplete=g.kind==='room'||s.coverageComplete===true;
      require(s.levelId===g.levelId&&Array.isArray(s.lines)&&s.lines.every(l=>l.levelId===g.levelId&&g.roomIds.includes(l.spaceId)&&['floor','ceiling','wall','skirting','reveal'].includes(l.role)&&l.unit==='m2'&&Number.isFinite(l.areaM2)&&l.areaM2>=0&&(l.amount===null||(Number.isFinite(l.amount)&&l.amount>=0))),'Invalid grouped price review line');
      const subtotal=s.lines.reduce((n,l)=>n+(l.amount??0),0),missing=s.lines.filter(l=>l.amount===null);
      require(close(subtotal,s.knownSubtotal),'Grouped price review subtotal mismatch');
      const scope={kind:g.kind,levelId:g.levelId,roomIds:g.roomIds};
      if(coverageComplete)included.push(subtotal);else excludedGroups.push(scope);
      unpricedRows.push(...missing.map(l=>({...l,groupKind:g.kind,groupRoomIds:g.roomIds,coverageComplete})));
      const heightComplete=g.kind==='room'?s.heightStatus==='above-target':s.heightComplete===true;
      const eligibleTotal=g.kind==='room'?s.heightAndPriceGatedSelectedScopeTotal:s.coordinatedSelectedScopeTotal;
      if(eligibleTotal===null)blockedGroups.push({...scope,coverageComplete,heightComplete,missingPriceCount:missing.length});
    }
    const knownSubtotalCoverageCompleteGroups=included.length?included.reduce((a,b)=>a+b,0):null;
    require(knownSubtotalCoverageCompleteGroups===null||Number.isFinite(knownSubtotalCoverageCompleteGroups),'Nonfinite grouped known subtotal');
    return {knownSubtotalCoverageCompleteGroups,coverageCompleteGroupCount:included.length,excludedGroups,unpricedRows,blockedGroups};
  };
  // A partial known-subtotal change is not a fully priced room/role change.
  // Retain the measured scope and show both price coverage states explicitly.
  const compareRows=items=>{
    const roles=['floor','ceiling','wall','skirting','reveal'];
    const rows=items.flatMap(g=>g.roomIds.flatMap(spaceId=>roles.flatMap(role=>{
      const sides=['previous','current'].map(key=>{
        const s=g[key],coverageComplete=g.kind==='room'||s.coverageComplete===true;
        const lines=s.lines.filter(l=>l.spaceId===spaceId&&l.role===role);
        const missing=lines.filter(l=>l.amount===null);
        const areaM2=lines.reduce((n,l)=>n+l.areaM2,0),unpricedAreaM2=missing.reduce((n,l)=>n+l.areaM2,0);
        const known=lines.reduce((n,l)=>n+(l.amount??0),0);
        require([areaM2,unpricedAreaM2,known].every(Number.isFinite),'Nonfinite room role price review');
        return {lineCount:lines.length,unpricedLineCount:missing.length,areaM2,unpricedAreaM2,
          knownSubtotal:coverageComplete&&lines.length?known:null,
          status:!coverageComplete?'excluded-coverage':!lines.length?'absent':missing.length?'missing-price':'priced'};
      });
      const [before,after]=sides;
      if(!before.lineCount&&!after.lineCount)return [];
      const fullyPricedDelta=before.status==='priced'&&after.status==='priced'?after.knownSubtotal-before.knownSubtotal:null;
      return [{levelId:g.levelId,spaceId,role,unit:'m2',before,after,fullyPricedDelta}];
    })));
    const comparable=rows.filter(r=>r.fullyPricedDelta!==null);
    const fullyPricedRowsDelta=comparable.length?comparable.reduce((n,r)=>n+r.fullyPricedDelta,0):null;
    require(fullyPricedRowsDelta===null||Number.isFinite(fullyPricedRowsDelta),'Nonfinite fully priced row delta');
    return {rows,fullyPricedRowsDelta,fullyPricedRowCount:comparable.length,excludedRowCount:rows.length-comparable.length,
      scope:'Room/role rows priced and coverage-complete in both revisions only; not a whole-budget or pure price change.'};
  };
  // Native source identity is more specific than room/role totals. Never
  // match a replaced wall by its edge index or an equal amount. These are
  // diagnostic selected area lines, not global cross-discipline deduplication.
  const compareObjects=items=>{
    const byKey=new Map(),unboundRows=[];
    const nonempty=x=>typeof x==='string'&&x.trim().length>0;
    for(const g of items)for(const key of ['previous','current']){
      const s=g[key],coverageComplete=g.kind==='room'||s.coverageComplete===true;
      for(const l of s.lines){
        const horizontal=l.role==='floor'||l.role==='ceiling';
        const valid=nonempty(l.levelId)&&nonempty(l.spaceId)&&nonempty(l.measurementSource)&&
          (horizontal?l.wallId===undefined||l.wallId===null:nonempty(l.wallId)&&['left','right'].includes(l.side));
        if(!valid){unboundRows.push({revisionSide:key,coverageComplete,line:{...l},reason:'missing-or-inconsistent-native-measurement-identity'});continue;}
        const objectId=horizontal?l.spaceId:l.wallId,side=horizontal?null:l.side;
        const identity={levelId:l.levelId,spaceId:l.spaceId,role:l.role,objectId,side,unit:l.unit};
        const id=JSON.stringify(identity),entry=byKey.get(id)??{...identity,previous:[],current:[]};
        entry[key].push({coverageComplete,line:{...l}});byKey.set(id,entry);
      }
    }
    const state=entries=>{
      const lines=entries.map(e=>e.line);
      const status=!entries.length?'absent':entries.length!==1?'ambiguous-identity':
        !entries[0].coverageComplete?'excluded-coverage':lines[0].amount===null?'missing-price':'priced';
      return {status,lines,areaM2:entries.length===1?lines[0].areaM2:null,
        amount:status==='priced'?lines[0].amount:null};
    };
    const rows=[...byKey.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([,entry])=>{
      const {previous,current,...identity}=entry,before=state(previous),after=state(current);
      const fullyPricedDelta=before.status==='priced'&&after.status==='priced'?after.amount-before.amount:null;
      return {...identity,before,after,fullyPricedDelta};
    });
    const comparable=rows.filter(r=>r.fullyPricedDelta!==null);
    const fullyPricedObjectsDelta=comparable.length?comparable.reduce((n,r)=>n+r.fullyPricedDelta,0):null;
    require(fullyPricedObjectsDelta===null||Number.isFinite(fullyPricedObjectsDelta),'Nonfinite object price review delta');
    return {rows,unboundRows,fullyPricedObjectsDelta,fullyPricedObjectCount:comparable.length,
      excludedObjectCount:rows.length-comparable.length,scope:'Native selected room surface or wall-side role identity, coverage-complete priced on both sides only. No global dedup, construction approval or whole-project budget.'};
  };
  const pair=items=>{
    const before=stage(items,'previous'),after=stage(items,'current');
    const knownSubtotalDelta=before.excludedGroups.length||after.excludedGroups.length?null:after.knownSubtotalCoverageCompleteGroups-before.knownSubtotalCoverageCompleteGroups;
    require(knownSubtotalDelta===null||Number.isFinite(knownSubtotalDelta),'Nonfinite grouped known subtotal delta');
    return {before,after,knownSubtotalDelta,comparison:compareRows(items),objectComparison:compareObjects(items)};
  };
  return {...pair(groups),levels:[...new Set(groups.map(g=>g.levelId))].map(levelId=>({levelId,...pair(groups.filter(g=>g.levelId===levelId))})),scope:'Diagnostic known area-price subtotal of coverage-complete selected finish groups only; not a coordinated or whole-project budget.'};
}
