/** Cross-level source geometry audit; no structural design or solver approval. */
export function buildCrossLevelTransfer(levels, objects, projectSHA256, packet=null) {
  // Geometry witnesses are not physical connections. All lengths are global metres.
  const fail=m=>{throw new RangeError(m)};
  const list=(v,label,max=10000)=>{if(!Array.isArray(v)||v.length>max)fail(label);return v};
  const str=(v,label)=>{if(typeof v!=='string'||!v.trim()||v.length>4000)fail(label);return v};
  const num=(v,label)=>{if(typeof v!=='number'||!Number.isFinite(v))fail(label);return v};
  const fields=(v,allowed)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!allowed.includes(k)))fail('Unknown or invalid witness fields');return v};
  const tol=1e-8, live=objects.filter(o=>o.phase!=='demolished'), map=new Map(live.map(o=>[o.objectId,o])), lm=new Map(levels.map(l=>[l.id,l]));
  if(map.size!==live.length||lm.size!==levels.length)fail('Duplicate current identity');
  const rect=o=>{const b=o?.boundsM;if(!b||!Array.isArray(b.min)||!Array.isArray(b.max)||b.min.length!==3||b.max.length!==3||[...b.min,...b.max].some(v=>!Number.isFinite(v))||b.min.some((v,i)=>v>b.max[i]))return null;return [b.min[0],b.max[0],b.min[1],b.max[1]]};
  const clip=(a,b)=>{const c=[Math.max(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.min(a[3],b[3])];return c[1]>c[0]&&c[3]>c[2]?c:null};
  const area=a=>(a[1]-a[0])*(a[3]-a[2]);
  const unionIntervals=xs=>{const out=[];for(const [a,b] of xs.slice().sort((x,y)=>x[0]-y[0]||x[1]-y[1])){const last=out[out.length-1];if(last&&a<=last[1])last[1]=Math.max(last[1],b);else out.push([a,b])}return out};
  const unionArea=rs=>{const xs=[...new Set(rs.flatMap(q=>q.slice(0,2)))].sort((a,b)=>a-b);let total=0;for(let i=1;i<xs.length;i++){const a=xs[i-1],b=xs[i];total+=(b-a)*unionIntervals(rs.filter(q=>q[0]<b&&q[1]>a).map(q=>q.slice(2))).reduce((s,q)=>s+q[1]-q[0],0)}return total};
  const within=(a,b)=>a[0]>=b[0]-tol&&a[1]<=b[1]+tol&&a[2]>=b[2]-tol&&a[3]<=b[3]+tol;
  const axisMatch=(a,b)=>{const x=a.axis,y=b.axis;if(!x||!y)return null;
    const dx=x.end[0]-x.start[0],dy=x.end[1]-x.start[1],ex=y.end[0]-y.start[0],ey=y.end[1]-y.start[1];
    if(Math.hypot(dx,dy)<=tol&&Math.hypot(ex,ey)<=tol)return Math.hypot(x.start[0]-y.start[0],x.start[1]-y.start[1])<=tol;
    if(Math.hypot(dx,dy)<=tol||Math.hypot(ex,ey)<=tol)return null;
    const len=Math.hypot(dx,dy),ux=dx/len,uy=dy/len;
    if(Math.abs(ux*ey-uy*ex)>tol||Math.abs(ux*(y.start[1]-x.start[1])-uy*(y.start[0]-x.start[0]))>tol)return false;
    const p=(y.start[0]-x.start[0])*ux+(y.start[1]-x.start[1])*uy,q=p+ex*ux+ey*uy;return Math.min(len,Math.max(p,q))>=Math.max(0,Math.min(p,q))-tol;
  };
  // Simple closed straight-edged rings only. Triangulation gives disjoint
  // convex pieces, so clipping a concavity cannot bridge an exterior gap.
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const eq=(a,b)=>a[0]===b[0]&&a[1]===b[1];
  const closedRingPieces=(ring,maxVertices=17)=>{
    list(ring,'Closed solid fill ring',maxVertices);
    for(const v of ring){if(!Array.isArray(v)||v.length!==2)fail('2D solid fill vertex required');v.forEach(x=>num(x,'Solid fill coordinate'));}
    if(ring.length<4||!eq(ring[0],ring.at(-1)))fail('Explicit closed fill ring required');
    const vs=ring.slice(0,-1),n=vs.length;
    if(vs.some((a,i)=>vs.some((b,j)=>i!==j&&eq(a,b))))fail('Repeated fill vertex');
    const orient=(a,b,c)=>{const v=cross(a,b,c);if(!Number.isFinite(v))fail('Nonfinite fill orientation');return Math.sign(v)};
    const on=(a,b,c)=>c[0]>=Math.min(a[0],b[0])&&c[0]<=Math.max(a[0],b[0])&&c[1]>=Math.min(a[1],b[1])&&c[1]<=Math.max(a[1],b[1]);
    for(let i=0;i<n;i++){
      if(!orient(vs[(i+n-1)%n],vs[i],vs[(i+1)%n]))fail('Degenerate fill corner');
      for(let j=i+1;j<n;j++){
        if(j===i+1||i===0&&j===n-1)continue;
        const a=vs[i],b=vs[(i+1)%n],c=vs[j],d=vs[(j+1)%n];
        const p=orient(a,b,c),q=orient(a,b,d),r=orient(c,d,a),s=orient(c,d,b);
        if(p*q<0&&r*s<0||!p&&on(a,b,c)||!q&&on(a,b,d)||!r&&on(c,d,a)||!s&&on(c,d,b))fail('Self-intersecting fill ring');
      }
    }
    const twice=vs.slice(1,-1).reduce((sum,v,i)=>sum+cross(vs[0],v,vs[i+2]),0),sign=Math.sign(twice);
    if(!sign||!Number.isFinite(twice))fail('Degenerate solid fill');
    if(vs.every((v,i)=>sign*orient(vs[(i+n-1)%n],v,vs[(i+1)%n])>0))return [ring];
    const work=vs.slice(),pieces=[];
    while(work.length>3){
      let found=false;
      for(let i=0;i<work.length;i++){
        const a=work[(i+work.length-1)%work.length],b=work[i],c=work[(i+1)%work.length];
        if(sign*orient(a,b,c)<=0)continue;
        if(work.some(v=>v!==a&&v!==b&&v!==c&&sign*orient(a,b,v)>=0&&sign*orient(b,c,v)>=0&&sign*orient(c,a,v)>=0))continue;
        pieces.push([a,b,c,a]);work.splice(i,1);found=true;break;
      }
      if(!found)fail('Cannot triangulate simple fill ring');
    }
    if(sign*orient(...work)<=0)fail('Degenerate final fill triangle');
    pieces.push([...work,work[0]]);
    const sum=pieces.reduce((s,p)=>s+Math.abs(cross(p[0],p[1],p[2])),0);
    if(!Number.isFinite(sum)||Math.abs(sum-Math.abs(twice))>1e-10*Math.abs(twice))fail('Fill triangulation area mismatch');
    return pieces;
  };
  const sameRing=(a,b)=>{
    if(a.length!==b.length)return false;
    const x=a.slice(0,-1),y=b.slice(0,-1),n=x.length;
    return y.some((v,i)=>eq(v,x[0])&&[1,-1].some(step=>x.every((p,j)=>eq(p,y[(i+step*j+n)%n]))));
  };
  const walls=new Map(), footprints=new Map(), transfers=new Map(), used=new Set();
  const ordered=new Map();
  for(const l of levels){const v=ordered.get(l.buildingId)??[];v.push(l);ordered.set(l.buildingId,v)}
  const previous=new Map();for(const v of ordered.values()){v.sort((a,b)=>a.elevation-b.elevation);for(let i=1;i<v.length;i++)if(v[i].elevation>v[i-1].elevation&&v.filter(l=>l.elevation===v[i].elevation).length===1&&v.filter(l=>l.elevation===v[i-1].elevation).length===1)previous.set(v[i].id,v[i-1])}
  if(packet!==null){
    fields(packet,['projectSHA256','wallPairs','footprints','transfers','unmappedWallFaces','diagnosticUpperIds']);
    if(packet.projectSHA256!==projectSHA256)fail('Stale cross-level evidence');
    for(const p of list(packet.wallPairs??[],'Wall pairs',1000)){
      fields(p,['objectId','dependencySHA256','axis','sideA','sideB']);
      const o=map.get(p.objectId),b=rect(o);
      if(!o||o.category!=='wall'||!b||!o.dependencySHA256||o.dependencySHA256!==p.dependencySHA256||walls.has(p.objectId)||!['X','Y'].includes(p.axis))fail('Invalid or stale wall pair');
      const parse=(side)=>{
        const ss=list(side,'Face fragments',128);if(!ss.length)fail('Missing wall face');
        const offsets=[],intervals=[],fragments=[];
        for(const f of ss){
          fields(f,['id','source','startM','endM']);const id=str(f.id,'Fragment ID');if(used.has(id))fail('Duplicate source fragment');used.add(id);
          const a=list(f.startM,'Start',2),c=list(f.endM,'End',2);if(a.length!==2||c.length!==2)fail('2D face required');[...a,...c].forEach(v=>num(v,'Face coordinate'));
          const i=p.axis==='X'?0:1,j=1-i;
          if(Math.abs(a[j]-c[j])>tol||Math.abs(a[i]-c[i])<=tol||!within([Math.min(a[0],c[0]),Math.max(a[0],c[0]),Math.min(a[1],c[1]),Math.max(a[1],c[1])],b))fail('Noncollinear or outside current wall bounds');
          offsets.push(a[j],c[j]);intervals.push([Math.min(a[i],c[i]),Math.max(a[i],c[i])]);fragments.push({...f,source:str(f.source,'Face source')});
        }
        if(Math.max(...offsets)-Math.min(...offsets)>tol)fail('Noncollinear fragments on one face');
        return {offset:offsets[0],intervals:unionIntervals(intervals),fragments};
      };
      const a=parse(p.sideA),c=parse(p.sideB),lo=Math.min(a.offset,c.offset),hi=Math.max(a.offset,c.offset);
      if(hi-lo<=tol)fail('Coincident wall faces');
      const common=[];for(const x of a.intervals)for(const y of c.intervals){const l=Math.max(x[0],y[0]),h=Math.min(x[1],y[1]);if(h>l)common.push([l,h])}
      const strips=unionIntervals(common).map(([l,h])=>p.axis==='X'?[l,h,lo,hi]:[lo,hi,l,h]);
      walls.set(o.objectId,{objectId:o.objectId,dependencySHA256:p.dependencySHA256,axis:p.axis,faceA:a,faceB:c,pairedStripsM:strips,pairedAreaM2:unionArea(strips),geometryOnly:true});
    }
    for(const p of list(packet.footprints??[],'Footprints',1000)){
      fields(p,['objectId','dependencySHA256','source','rectanglesM']);
      const o=map.get(p.objectId),b=rect(o);
      if(!b||!o.dependencySHA256||o.dependencySHA256!==p.dependencySHA256||footprints.has(p.objectId))fail('Invalid or stale footprint');
      const rs=list(p.rectanglesM,'Rectangles',128);
      if(!rs.length)fail('Empty footprint');
      for(const q of rs){if(!Array.isArray(q)||q.length!==4||q.some(v=>typeof v!=='number'||!Number.isFinite(v))||q[1]<=q[0]||q[3]<=q[2]||!within(q,b))fail('Invalid footprint rectangle')}
      footprints.set(p.objectId,{rectanglesM:rs,source:str(p.source,'Footprint source')});
    }
    for(const p of list(packet.transfers??[],'Transfer declarations',10000)){
      fields(p,['upperId','lowerId','upperDependencySHA256','lowerDependencySHA256','status','sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource']);
      const a=map.get(p.upperId),b=map.get(p.lowerId),key=JSON.stringify([p.upperId,p.lowerId]);
      if(!a||!b||!['column','beam','wall','slab','roof'].includes(a.category)||!['column','beam','wall','slab','foundation'].includes(b.category)||!a.dependencySHA256||!b.dependencySHA256||a.dependencySHA256!==p.upperDependencySHA256||b.dependencySHA256!==p.lowerDependencySHA256||previous.get(a.levelId)?.id!==b.levelId||transfers.has(key)||!['provisional','confirmed'].includes(p.status))fail('Invalid or stale transfer declaration');
      const names=['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'];
      const missing=names.filter(k=>p[k]===undefined||p[k]===null);
      for(const k of names)if(!missing.includes(k))str(p[k],k);
      if(p.status==='confirmed'&&missing.length)fail('Confirmed transfer requires complete evidence');
      transfers.set(key,{...p,missing});
    }
  }
  const byLevel=new Map();for(const o of live){const a=byLevel.get(o.levelId)??[];a.push(o);byLevel.set(o.levelId,a)}
  // Source-only geometry is independently versioned. The manifest describes
  // the supplied source/frame; it is not a claim that original bytes were read.
  const sourcePairs=[], sourceFrames=new Map(), mappingProposals=[], sourceFills=new Map(), sourceEnvelopes=new Map();
  const sourcePacket=packet?.unmappedWallFaces;
  if(sourcePacket!==undefined){
    fields(sourcePacket,['projectSHA256','frames','pairs','mappingReviews','solidFills','buildingEnvelopes','multiStoreyProjectionUpperIds']);
    if(sourcePacket.projectSHA256!==projectSHA256)fail('Stale unmapped wall project');
    const digest=(x)=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
    for(const f of list(sourcePacket.frames,'Source frames',64)){
      fields(f,['id','levelId','elevationM','sourceSHA256','frameSHA256','units','coordinates']);
      const id=str(f.id,'Source frame ID'),l=lm.get(f.levelId);
      if(sourceFrames.has(id)||!l||num(f.elevationM,'Source level elevation')!==l.elevation||
         !digest(f.sourceSHA256)||!digest(f.frameSHA256)||f.units!=='m'||f.coordinates!=='global-XY')fail('Invalid source frame');
      sourceFrames.set(id,{...f});
    }
    // A declared exterior outline is not a slab, foundation, or connection.
    for(const e of list(sourcePacket.buildingEnvelopes??[],'Building envelopes',64)){
      fields(e,['id','frameId','sourceSHA256','frameSHA256','nativeEntityId','validationSHA256','ringM','localToGlobal','translationUncertaintyM','circularSegment','registration']);
      const id=str(e.id,'Envelope ID'),frame=sourceFrames.get(e.frameId);
      if(sourceEnvelopes.has(id)||!frame||e.sourceSHA256!==frame.sourceSHA256||
         e.frameSHA256!==frame.frameSHA256||!digest(e.validationSHA256))fail('Invalid or stale building envelope');
      str(e.nativeEntityId,'Envelope native entity ID');
      const uncertainty=e.translationUncertaintyM;
      if(uncertainty!==null&&num(uncertainty,'Envelope translation uncertainty')<0)fail('Negative envelope uncertainty');
      let piecesM=null, localRing=e.ringM, curve=null, registrationConfirmed=false;
      // Supported native curve subset: a minor or semicircular arc closed by
      // one chord. The inscribed polygon is a subset of the exact segment.
      // The sum of circular cap areas bounds any clipped-area deficit.
      if(e.circularSegment!==undefined){
        if(e.ringM!==null)fail('Mixed straight and curved envelope geometry');
        const a=fields(e.circularSegment,['arcEdgeId','chordEdgeId','centerM','radiusM','startRad','sweepRad','segments','maxSagittaM']);
        const arcEdgeId=str(a.arcEdgeId,'Native arc edge ID'),chordEdgeId=str(a.chordEdgeId,'Native chord edge ID');
        if(arcEdgeId===chordEdgeId)fail('Duplicate native envelope edge');
        const center=list(a.centerM,'Arc center',2);
        if(center.length!==2)fail('2D arc center required');
        center.forEach(x=>num(x,'Arc center coordinate'));
        const radius=num(a.radiusM,'Arc radius'),start=num(a.startRad,'Arc start'),sweep=num(a.sweepRad,'Arc sweep'),n=num(a.segments,'Arc tessellation count'),limit=num(a.maxSagittaM,'Arc sagitta limit');
        if(radius<=0||Math.abs(start)>2*Math.PI||Math.abs(sweep)<1e-4||Math.abs(sweep)>Math.PI||!Number.isInteger(n)||n<2||n>64||limit<=0)fail('Unsupported circular segment');
        const step=Math.abs(sweep)/n,sagitta=2*radius*Math.sin(step/4)**2;
        // Stable cap formula: theta-sin(theta) via series near zero.
        const x=step, deficit=x<.01?x**3*(1/6-x*x/120+x**4/5040):x-Math.sin(x);
        const capAreaM2=n*radius*radius*deficit/2;
        if(!Number.isFinite(sagitta)||!Number.isFinite(capAreaM2)||sagitta>limit||capAreaM2<=0)fail('Arc tessellation exceeds error limit');
        localRing=Array.from({length:n+1},(_,i)=>[center[0]+radius*Math.cos(start+sweep*i/n),center[1]+radius*Math.sin(start+sweep*i/n)]);
        localRing.push(localRing[0]);
        closedRingPieces(localRing,66);
        curve={arcEdgeId,chordEdgeId,radiusM:radius,segments:n,sweepRad:sweep,sagittaM:sagitta,capAreaM2,method:'inscribed-circular-segment'};
        if(e.registration!==undefined&&e.registration!==null){
          const g=fields(e.registration,['sourceSHA256','frameSHA256','validationSHA256','status','source']);
          if(g.sourceSHA256!==e.sourceSHA256||g.frameSHA256!==e.frameSHA256||!digest(g.validationSHA256)||g.status!=='confirmed')fail('Invalid or stale curved envelope registration');
          str(g.source,'Curved envelope registration source');registrationConfirmed=true;
        }
      }else{
        if(e.registration!==undefined)fail('Unexpected curved envelope registration');
        if(localRing!==null)closedRingPieces(localRing);
      }
      if(e.localToGlobal!==null){
        const tr=fields(e.localToGlobal,['cos','sin','translationM','source']);
        const c=num(tr.cos,'Envelope rotation cosine'),q=num(tr.sin,'Envelope rotation sine');
        if(Math.abs(c*c+q*q-1)>1e-12)fail('Nonrigid envelope transform');
        const v=list(tr.translationM,'Envelope translation',2);
        if(v.length!==2)fail('2D envelope translation required');
        v.forEach(x=>num(x,'Envelope translation coordinate'));str(tr.source,'Envelope transform source');
        if(localRing!==null&&(!curve||registrationConfirmed))piecesM=closedRingPieces(localRing.map(([x,y])=>[c*x-q*y+v[0],q*x+c*y+v[1]]),curve?66:17);
      }
      sourceEnvelopes.set(id,{...e,levelId:frame.levelId,elevationM:frame.elevationM,piecesM,curve,registrationConfirmed});
    }
    const ids=new Set();
    for(const p of list(sourcePacket.pairs,'Source pairs',64)){
      fields(p,['id','frameId','sourceSHA256','frameSHA256','axis','sideA','sideB']);
      const id=str(p.id,'Source pair ID'),f=sourceFrames.get(p.frameId);
      if(ids.has(id)||!f||p.sourceSHA256!==f.sourceSHA256||p.frameSHA256!==f.frameSHA256||!['X','Y'].includes(p.axis))fail('Invalid or stale source pair');
      ids.add(id);
      const fragmentIds=new Set(),i=p.axis==='X'?0:1,j=1-i;
      const parse=side=>{
        const ss=list(side,'Source face fragments',32),offsets=[],intervals=[];
        if(!ss.length)fail('Missing source face');
        for(const s of ss){
          fields(s,['id','source','startM','endM']);
          const sid=str(s.id,'Source fragment ID');str(s.source,'Source fragment reference');
          if(fragmentIds.has(sid))fail('Duplicate fragment within source pair');fragmentIds.add(sid);
          const a=list(s.startM,'Start',2),b=list(s.endM,'End',2);
          if(a.length!==2||b.length!==2)fail('2D source face required');
          [...a,...b].forEach(v=>num(v,'Source coordinate'));
          if(Math.abs(a[j]-b[j])>tol||Math.abs(a[i]-b[i])<=tol)fail('Non-axis source face');
          offsets.push(a[j],b[j]);intervals.push([Math.min(a[i],b[i]),Math.max(a[i],b[i])]);
        }
        if(Math.max(...offsets)-Math.min(...offsets)>tol)fail('Noncollinear source fragments');
        return {offset:offsets[0],intervals:unionIntervals(intervals),fragments:ss};
      };
      const a=parse(p.sideA),b=parse(p.sideB),lo=Math.min(a.offset,b.offset),hi=Math.max(a.offset,b.offset);
      if(hi-lo<=tol)fail('Coincident source faces');
      const common=[];for(const x of a.intervals)for(const y of b.intervals){
        const l=Math.max(x[0],y[0]),h=Math.min(x[1],y[1]);if(h>l)common.push([l,h]);
      }
      const strips=unionIntervals(common).map(([l,h])=>p.axis==='X'?[l,h,lo,hi]:[lo,hi,l,h]);
      if(!strips.length)fail('No common source face interval');
      sourcePairs.push({id,frameId:f.id,levelId:f.levelId,sourceSHA256:f.sourceSHA256,frameSHA256:f.frameSHA256,axis:p.axis,faceA:a,faceB:b,fragmentIds:[...fragmentIds],pairedStripsM:strips,pairedAreaM2:unionArea(strips),competingPairIds:[],geometryOnly:true,physicalTransferVerified:false,solverEligible:false});
    }
    // Competing interpretations stay distinct; never choose a wall from proximity.
    for(let i=0;i<sourcePairs.length;i++)for(let j=i+1;j<sourcePairs.length;j++){
      const a=sourcePairs[i],b=sourcePairs[j];if(a.levelId!==b.levelId)continue;
      if((a.sourceSHA256===b.sourceSHA256&&a.fragmentIds.some(x=>b.fragmentIds.includes(x)))||
         a.pairedStripsM.some(x=>b.pairedStripsM.some(y=>clip(x,y)))){
        a.competingPairIds.push(b.id);b.competingPairIds.push(a.id);
      }
    }
    // Full source-pair coverage, independent of any one upper object's projection.
    // A reviewed mapping declaration records provenance only; no object creation,
    // structural role, section height, material, load or physical tie is inferred.
    const reviews=new Map(), reviewedTargets=new Set();
    for(const v of list(sourcePacket.mappingReviews??[],'Mapping reviews',64)){
      fields(v,['pairId','witnessKey','targetObjectId','targetDependencySHA256','reviewSource']);
      if(reviews.has(v.pairId)||reviewedTargets.has(v.targetObjectId))fail('Duplicate mapping review or target');
      str(v.reviewSource,'Mapping review source');
      reviews.set(v.pairId,v);reviewedTargets.add(v.targetObjectId);
    }
    let mappingChecks=0;
    for(const p of sourcePairs){
      const f=sourceFrames.get(p.frameId);
      // Exact serialized normalized geometry witness, not a cryptographic source digest.
      const witnessKey=JSON.stringify([f,p.axis,p.faceA.fragments,p.faceB.fragments]);
      const candidates=[];let incomplete=false;
      for(const w of byLevel.get(p.levelId)??[]){
        if(w.category!=='wall')continue;
        if(++mappingChecks>250000){incomplete=true;break}
        const b=rect(w);if(!b){incomplete=true;continue}
        const bboxParts=p.pairedStripsM.map(q=>clip(q,b)).filter(Boolean);
        if(!bboxParts.length)continue;
        const witness=walls.get(w.objectId),parts=[];
        if(witness?.axis===p.axis)for(const a of p.pairedStripsM)for(const b of witness.pairedStripsM){
          if(++mappingChecks>250000||parts.length>=4096){incomplete=true;continue}
          const c=clip(a,b);if(c)parts.push(c);
        }
        const covered=parts.length?unionArea(parts):0;
        candidates.push({objectId:w.objectId,dependencySHA256:w.dependencySHA256??null,
          boundsOverlapM2:unionArea(bboxParts),fullPairFaceOverlapM2:witness?.axis===p.axis?covered:null,
          fullPairCovered:parts.length>0&&Math.abs(covered-p.pairedAreaM2)<=tol*p.pairedAreaM2});
      }
      if(incomplete)for(const c of candidates){c.boundsOverlapM2=null;c.fullPairFaceOverlapM2=null;c.fullPairCovered=false}
      const full=candidates.filter(c=>c.fullPairCovered),v=reviews.get(p.id);
      if(v){
        const c=full.find(c=>c.objectId===v.targetObjectId);
        if(incomplete||p.competingPairIds.length||full.length!==1||!c||!c.dependencySHA256||
           c.dependencySHA256!==v.targetDependencySHA256||v.witnessKey!==witnessKey)fail('Stale, ambiguous or incomplete source wall mapping review');
        reviews.delete(p.id);
      }
      mappingProposals.push({pairId:p.id,levelId:p.levelId,elevationM:f.elevationM,sourceFrame:{...f},witnessKey,
        axis:p.axis,pairedStripsM:p.pairedStripsM,pairedAreaM2:p.pairedAreaM2,
        competingPairIds:p.competingPairIds,candidates,coverageIncomplete:incomplete,
        status:incomplete?'coverage-incomplete':p.competingPairIds.length||full.length>1?'ambiguous':
          v?'review-declared':full.length===1?'review-required':candidates.length?'partial-or-bounds-only':'missing-wall-object',
        reviewDeclaration:v?{...v}:null,sectionHeightM:null,structuralRole:null,material:null,
        missing:['structural-role','section-height','material','physical-connection','load-and-support-source'],
        objectMappingConfirmed:false,physicalTransferVerified:false,solverEligible:false});
    }
    if(reviews.size)fail('Mapping review references unknown source pair');
    // Native solid fills are a separate, explicitly supplied evidence channel.
    // Digest syntax and binding are checked here; raw native bytes are NOT replayed here.
    const fillIds=new Set(), entityIds=new Set();
    for(const f of list(sourcePacket.solidFills??[],'Source solid fills',64)){
      fields(f,['id','pairId','frameId','sourceSHA256','frameSHA256','pairWitnessKey','nativeEntityId','validationSHA256','ringM','geometryKind','memberOutline']);
      const id=str(f.id,'Fill ID'),entity=str(f.nativeEntityId,'Native fill entity ID');
      const paired=f.pairId!==undefined&&f.pairId!==null;
      const p=paired?sourcePairs.find(p=>p.id===f.pairId):null;
      const proposal=paired?mappingProposals.find(p=>p.pairId===f.pairId):null;
      const frame=sourceFrames.get(f.frameId);
      const entityKey=JSON.stringify([f.sourceSHA256,entity]);
      if(fillIds.has(id)||entityIds.has(entityKey)||!frame||
         f.sourceSHA256!==frame.sourceSHA256||f.frameSHA256!==frame.frameSHA256||
         (paired?(!p||p.frameId!==frame.id||f.pairWitnessKey!==proposal?.witnessKey):
           f.pairWitnessKey!==undefined&&f.pairWitnessKey!==null)||
         !digest(f.validationSHA256))fail('Duplicate, invalid or stale solid fill');
      const kind=f.geometryKind??'linear-single-loop';
      if(!['linear-single-loop','curved','multi-loop'].includes(kind))fail('Unknown fill geometry kind');
      const supported=kind==='linear-single-loop';
      if(!supported&&(f.ringM!==undefined||f.memberOutline!==undefined))fail('Unsupported fill may not supply a proxy outline or ring');
      const piecesM=supported?closedRingPieces(f.ringM):[];
      let outlineCorrelation=null;
      if(f.memberOutline!==undefined){
        const o=fields(f.memberOutline,['objectId','dependencySHA256','nativeEntityId','sourceSHA256','frameSHA256','validationSHA256','reviewSource','ringM']);
        const member=map.get(o.objectId),bounds=rect(member),eid=str(o.nativeEntityId,'Outline native entity ID');
        if(!member||!bounds||!['column','wall'].includes(member.category)||member.levelId!==frame.levelId||
          !member.dependencySHA256||member.dependencySHA256!==o.dependencySHA256||o.sourceSHA256!==f.sourceSHA256||o.frameSHA256!==f.frameSHA256||
          !digest(o.validationSHA256)||eid===entity||!str(o.reviewSource,'Outline review source'))fail('Invalid or stale member outline');
        closedRingPieces(o.ringM);
        if(!o.ringM.every(v=>within([v[0],v[0],v[1],v[1]],bounds))||!sameRing(f.ringM,o.ringM))fail('Outline not correlated to fill and current member');
        outlineCorrelation={...o,geometryOnly:true,nativeValidationReplay:false,objectMappingConfirmed:false};
      }
      fillIds.add(id);entityIds.add(entityKey);
      sourceFills.set(id,{...f,pairId:paired?p.id:null,geometryKind:kind,piecesM,outlineCorrelation,levelId:frame.levelId,geometryOnly:true,nativeValidationReplay:false,physicalTransferVerified:false,solverEligible:false});
    }
  }
  // Convex ring / axis-aligned rectangle clipping, followed by an exact-in-
  // piecewise-linear arithmetic vertical sweep. Split at vertices AND edge
  // crossings so the union slice length is linear between breakpoints.
  const polyArea=vs=>{if(vs.length<3)return 0;const a=vs[0];let twice=0;for(let i=1;i+1<vs.length;i++)twice+=(vs[i][0]-a[0])*(vs[i+1][1]-a[1])-(vs[i][1]-a[1])*(vs[i+1][0]-a[0]);return Math.abs(twice)/2};
  const clipPolygon=(ring,r)=>{
    let vs=ring.slice(0,-1);
    for(const [axis,bound,sign] of [[0,r[0],1],[0,r[1],-1],[1,r[2],1],[1,r[3],-1]]){
      const out=[];for(let i=0;i<vs.length;i++){
        const a=vs[i],b=vs[(i+1)%vs.length],ia=sign*(a[axis]-bound)>=0,ib=sign*(b[axis]-bound)>=0;
        if(ia)out.push(a);
        if(ia!==ib){const t=(bound-a[axis])/(b[axis]-a[axis]),v=[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];v[axis]=bound;out.push(v);}
      }vs=out;
    }return polyArea(vs)>0?vs:null;
  };
  let fillBudget=250000, envelopeBudget=250000;
  const polyUnion=polys=>{
    if(!polys.length)return 0;
    const edges=[],xs=new Set();
    for(let k=0;k<polys.length;k++){const vs=polys[k];for(let i=0;i<vs.length;i++){
      let a=vs[i],b=vs[(i+1)%vs.length];xs.add(a[0]);
      if(a[0]===b[0])continue;if(a[0]>b[0])[a,b]=[b,a];
      edges.push({k,a,b});
    }}
    if(edges.length>512||edges.length*edges.length>fillBudget)return null;
    fillBudget-=edges.length*edges.length;
    const y=(e,x)=>e.a[1]+(x-e.a[0])/(e.b[0]-e.a[0])*(e.b[1]-e.a[1]);
    for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
      const a=edges[i],b=edges[j],lo=Math.max(a.a[0],b.a[0]),hi=Math.min(a.b[0],b.b[0]);
      if(!(hi>lo))continue;
      const d=y(a,lo)-y(b,lo),f=y(a,hi)-y(b,hi);
      if((d<0&&f>0)||(d>0&&f<0))xs.add(lo+(hi-lo)*d/(d-f));
    }
    const cuts=[...xs].sort((a,b)=>a-b);let total=0;
    if(cuts.length*edges.length>fillBudget)return null;fillBudget-=cuts.length*edges.length;
    for(let i=1;i<cuts.length;i++){
      const lo=cuts[i-1],hi=cuts[i],mid=lo+(hi-lo)/2;if(!(mid>lo&&mid<hi))continue;
      const spans=new Map();
      for(const e of edges)if(e.a[0]<mid&&mid<e.b[0]){
        const v=y(e,mid),s=spans.get(e.k);spans.set(e.k,s?[Math.min(s[0],v),Math.max(s[1],v)]:[v,v]);
      }
      total+=(hi-lo)*unionIntervals([...spans.values()]).reduce((a,s)=>a+s[1]-s[0],0);
    }
    return Number.isFinite(total)?total:null;
  };
  // Exact coordinate identity only, independent of vertex order and winding.
  // Do not snap near-coincident sources or discard their native provenance.
  const ringKey=ring=>{
    const v=ring.slice(0,-1);
    let first=0;
    for(let i=1;i<v.length;i++)if(v[i][0]<v[first][0]||v[i][0]===v[first][0]&&v[i][1]<v[first][1])first=i;
    const ordered=step=>JSON.stringify(v.map((_,i)=>v[(first+step*i+v.length)%v.length]));
    const a=ordered(1),b=ordered(-1);return a<b?a:b;
  };
  const coincidentGroups=(items,key,provenance)=>{
    const groups=new Map();
    for(const item of items){const k=key(item);if(k===null)continue;const g=groups.get(k)??[];g.push(provenance(item));groups.set(k,g);}
    return [...groups.values()].filter(g=>g.length>1);
  };
  const nearZeroAreaM2=1e-8; // Numerical reporting threshold only, not a structural tolerance.
  const overlapClass=a=>a===null?'unknown':a===0?'computed-zero':a<=nearZeroAreaM2?'numerical-near-zero':'positive-above-reporting-threshold';
  const fillRow=(lowerLevel,upperRects)=>{
    const pairs=sourcePairs.filter(p=>p.levelId===lowerLevel?.id);
    const fills=[...sourceFills.values()].filter(f=>f.levelId===lowerLevel?.id),checks=[],pieces=[],unsupported=[];
    const missing=pairs.filter(p=>!fills.some(f=>f.pairId===p.id)).map(p=>p.id);
    const independent=fills.filter(f=>f.pairId===null).map(f=>f.id);
    const unsupportedFills=[];
    // Coverage of supplied evidence never establishes completeness of native source.
    // Preserve the legacy paired-only projected result for existing consumers.
    let incomplete=false;
    const projectedByRing=new Map();
    for(const f of fills){
      if(f.geometryKind!=='linear-single-loop'){
        if(f.pairId!==null&&!unsupported.includes(f.pairId))unsupported.push(f.pairId);
        unsupportedFills.push(f.id);
        checks.push({pairId:f.pairId,fillId:f.id,nativeEntityId:f.nativeEntityId,sourceSHA256:f.sourceSHA256,frameSHA256:f.frameSHA256,
          validationSHA256:f.validationSHA256,geometryKind:f.geometryKind,evidenceStatus:'unsupported',intersectionM2:null,clippedPolygonsM:null,
          outlineCorrelation:null,nativeValidationReplay:false,physicalTransferVerified:false,solverEligible:false});
        continue;
      }
      const key=ringKey(f.ringM),prior=projectedByRing.get(key);
      let parts,a;
      if(prior){({parts,a}=prior);}
      else{
        parts=[];
        for(const u of upperRects)for(const ring of f.piecesM){
          if(--fillBudget<0||pieces.length+parts.length>=128){incomplete=true;break;}
          const q=clipPolygon(ring,u);if(q)parts.push(q);
        }
        a=upperRects.length&&!incomplete?polyUnion(parts):null;
        if(a===null&&upperRects.length)incomplete=true;
        projectedByRing.set(key,{parts,a});
        pieces.push(...parts);
      }
      checks.push({pairId:f.pairId,fillId:f.id,nativeEntityId:f.nativeEntityId,sourceSHA256:f.sourceSHA256,frameSHA256:f.frameSHA256,
        validationSHA256:f.validationSHA256,geometryKind:f.geometryKind,evidenceStatus:a===null?'unavailable':a===0?'checked-disjoint':f.outlineCorrelation?'outline-correlated':'fill-only',outlineCorrelation:f.outlineCorrelation,intersectionM2:a,clippedPolygonsM:a===null?null:parts,nativeValidationReplay:false,physicalTransferVerified:false,solverEligible:false});
    }
    const supportedCount=checks.length-unsupportedFills.length;
    let known=supportedCount&&upperRects.length&&!incomplete?polyUnion(pieces):null;
    if(known===null&&supportedCount&&upperRects.length)incomplete=true;
    if(incomplete){known=null;for(const c of checks){c.intersectionM2=null;c.clippedPolygonsM=null;if(c.evidenceStatus!=='unsupported')c.evidenceStatus='unavailable';}}
    const suppliedComplete=!!checks.length&&!!upperRects.length&&!incomplete&&!unsupportedFills.length;
    return {sourceSolidFillChecks:checks,sourceSolidFillMissingPairIds:missing,sourceSolidFillKnownUnionM2:known,
      sourceSolidFillIndependentIds:independent,sourceSolidFillUnsupportedIds:unsupportedFills,
      sourceSolidFillFullSourceCoverageKnown:false,
      sourceSolidFillSuppliedStatus:!checks.length?'not-supplied':!suppliedComplete?'incomplete':
        known===0?'supplied-subset-disjoint':'supplied-subset-overlap',
      sourceSolidFillUnsupportedPairIds:unsupported,
      sourceSolidFillProjectedUnionM2:missing.length||unsupportedFills.length||independent.length?null:known,
      sourceSolidFillCoverageIncomplete:incomplete||!!missing.length||!!unsupportedFills.length||!!independent.length||(!upperRects.length&&!!(pairs.length||fills.length)),
      sourceSolidFillStatus:!pairs.length&&!fills.length?'no-source-pairs':!checks.length?'no-source-fills':!upperRects.length?'upper-footprint-unavailable':
        incomplete?'coverage-incomplete':unsupportedFills.length?'unsupported-source-fills':missing.length||independent.length?'partial-source-fills':known===0?'no-positive-area-overlap':'overlap-geometry-only'};
  };
  let sourceChecks=0;
  const sourceRow=(lowerLevel,upperRects,below,upper)=>{
    const candidates=[],unique=[],projectionChecks=[],projectedParts=[];let incomplete=!upperRects.length&&sourcePairs.some(p=>p.levelId===lowerLevel?.id),unresolved=false;
    for(const p of sourcePairs){
      if(p.levelId!==lowerLevel?.id)continue;
      const parts=[];
      for(const s of p.pairedStripsM)for(const u of upperRects){
        if(++sourceChecks>250000||parts.length>=2048){incomplete=true;continue}
        const c=clip(s,u);if(c)parts.push(c);
      }
      // Union all source-pair projections (including competing interpretations)
      // separately from the legacy unmapped-only union. Never sum pair areas.
      if(projectedParts.length+parts.length>4096)incomplete=true;else projectedParts.push(...parts);
      projectionChecks.push({pairId:p.id,levelId:p.levelId,sourceFrameId:p.frameId,
        sourceSHA256:p.sourceSHA256,frameSHA256:p.frameSHA256,axis:p.axis,
        pairedStripsM:p.pairedStripsM,clippedRectanglesM:upperRects.length?parts:null,
        competingPairIds:p.competingPairIds,
        status:!upperRects.length?'upper-footprint-unavailable':parts.length?'overlap-geometry-only':'no-positive-area-overlap',
        intersectionM2:upperRects.length?unionArea(parts):null,physicalTransferVerified:false,solverEligible:false});
      if(!parts.length)continue;
      const ids=[],mappedParts=[];
      for(const w of below){
        if(w.category!=='wall')continue;
        const b=rect(w);
        if(!b){incomplete=true;continue}
        let overlaps=false;
        for(const c of parts){
          if(++sourceChecks>250000){incomplete=true;break}
          if(clip(c,b))overlaps=true;
        }
        if(!overlaps)continue;
        ids.push(w.objectId);
        for(const s of walls.get(w.objectId)?.pairedStripsM??[])for(const c of parts){
          if(++sourceChecks>250000||mappedParts.length>=4096){incomplete=true;continue}
          const r=clip(s,c);if(r)mappedParts.push(r);
        }
      }
      const total=unionArea(parts),mapped=unionArea(mappedParts);
      const covered=mappedParts.length>0&&Math.abs(total-mapped)<=tol*total;
      const status=p.competingPairIds.length?'ambiguous-source-pairs':covered?'covered-by-current-wall-face-geometry':ids.length?'possible-current-wall-mapping':'missing-current-wall-object';
      if(status==='missing-current-wall-object'){
        if(unique.length+parts.length>4096)incomplete=true;else unique.push(...parts);
      }else if(status!=='covered-by-current-wall-face-geometry')unresolved=true;
      candidates.push({pairId:p.id,levelId:p.levelId,sourceFrameId:p.frameId,intersectionM2:total,overlappingCurrentWallIds:ids,mappedFaceOverlapM2:mapped,competingPairIds:p.competingPairIds,status,objectMappingConfirmed:false,physicalTransferVerified:false,solverEligible:false});
    }
    if(incomplete)for(const c of candidates){c.intersectionM2=null;c.mappedFaceOverlapM2=null;c.status='coverage-incomplete';}
    // Keep source plane datum, projected coverage and model bounds evidence separate.
    // Source-only wall strips have no confirmed top, role, contact or mapping.
    for(const c of candidates){
      const frame=sourceFrames.get(c.sourceFrameId);
      Object.assign(c,{sourceSHA256:frame.sourceSHA256,frameSHA256:frame.frameSHA256,
        sourceLevelDatumM:frame.elevationM,
        upperBottomToSourceDatumM:rect(upper)?upper.boundsM.min[2]-frame.elevationM:null,
        sourceWallTopM:null,sourceWallZGapM:null,sourceWallVerticalRelation:'unknown',
        sourceStructuralRole:'unconfirmed',sourcePhysicalConnectivity:'unverified',
        projectedUncoveredM2:c.intersectionM2===null||c.mappedFaceOverlapM2===null?null:Math.max(0,c.intersectionM2-c.mappedFaceOverlapM2),
        currentWallChecks:c.overlappingCurrentWallIds.map(id=>{
          const w=map.get(id),zGapM=rect(upper)&&rect(w)?upper.boundsM.min[2]-w.boundsM.max[2]:null;
          const declaration=transfers.get(JSON.stringify([upper.objectId,id]))??null;
          return {objectId:id,dependencySHA256:w.dependencySHA256??null,analysisId:w.analysisId??null,sourceExcluded:w.sourceExcluded===true,
            zGapM,verticalRelation:zGapM===null?'unknown':Math.abs(zGapM)<=tol?'touching-bounds':zGapM>0?'gap-or-offset':'overlapping-height',
            transferDeclarationStatus:declaration?.status??'not-supplied',
            structuralRoleSource:declaration?.structuralRoleSource??null,connectionSource:declaration?.connectionSource??null,
            loadSupportSource:declaration?.loadSupportSource??null,
            missingPhysicalSources:declaration?.missing??['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'],
            physicalTransferVerified:false,solverEligible:false};
        })});
    }
    // Never present a zero-overlap conclusion from a truncated comparison.
    if(incomplete&&upperRects.length)for(const c of projectionChecks){c.status='coverage-incomplete';c.intersectionM2=null;c.clippedRectanglesM=null;}
    const projectionUnionM2=!incomplete&&upperRects.length&&projectionChecks.length?unionArea(projectedParts):null;
    const projectionAmbiguous=projectionChecks.some(c=>c.competingPairIds.length>0&&c.intersectionM2>0);
    const projectionStatus=!projectionChecks.length?'no-source-pairs':!upperRects.length?'upper-footprint-unavailable':
      incomplete?'coverage-incomplete':projectionUnionM2===0?'no-positive-area-overlap':
      projectionAmbiguous?'ambiguous-geometry-only':'overlap-geometry-only';
    return {sourceWallProjectionChecks:projectionChecks,
      sourceWallProjectedUnionM2:projectionUnionM2,sourceWallProjectionStatus:projectionStatus,
      sourceWallProjectionAmbiguous:incomplete?null:projectionAmbiguous,
      sourceWallCandidates:candidates,sourceOnlyUnionM2:!incomplete&&!unresolved&&upperRects.length&&candidates.length?unionArea(unique):null,sourceWallCoverageIncomplete:incomplete,sourceWallMappingUnresolved:incomplete||candidates.some(c=>!c.objectMappingConfirmed)};
  };
  // Foundations can be authored on the lowest occupied storey instead of a
  // separate level. Audit these separately from adjacent-level transfers.
  // A bounding-box overlap is not a verified contact, bearing or support.
  const lowestUnique=new Set();
  for(const v of ordered.values())if(v.length&&v.filter(l=>l.elevation===v[0].elevation).length===1)lowestUnique.add(v[0].id);
  let foundationComparisons=0;
  const foundationAudit=(upper,b)=>{
    if(!lowestUnique.has(upper.levelId)||!['column','wall','beam','slab'].includes(upper.category))return null;
    const foundations=(byLevel.get(upper.levelId)??[]).filter(o=>o.category==='foundation');
    const rows=[];let omitted=0;
    for(const f of foundations){
      if(++foundationComparisons>250000){omitted++;continue;}
      const d=rect(f),known=!!(b&&d),q=known?clip(b,d):null;
      const zGapM=known?upper.boundsM.min[2]-f.boundsM.max[2]:null;
      rows.push({foundationId:f.objectId,foundationDependencySHA256:f.dependencySHA256??null,
        boundsOverlapM2:known?(q?area(q):0):null,zGapM,
        geometryStatus:!known?'bounds-unavailable':!q?'no-positive-area-overlap':
          Math.abs(zGapM)<=tol?'overlap-touching-bounds':zGapM>0?'overlap-gap-or-offset':'overlap-overlapping-height',
        physicalTransferVerified:false,solverEligible:false});
    }
    const missingGeometryIds=rows.filter(r=>r.boundsOverlapM2===null).map(r=>r.foundationId);
    return {basis:'same-lowest-level-bounding-box-only',foundationCount:foundations.length,rows,omitted,
      missingGeometryIds,coverageIncomplete:omitted>0||missingGeometryIds.length>0,
      status:!foundations.length?'no-same-level-foundation':omitted||missingGeometryIds.length?'geometry-incomplete':
        rows.some(r=>r.boundsOverlapM2>0)?'overlap-geometry-only':'no-positive-area-overlap',
      missing:['explicit-foundation-connection','load-support-and-geotechnical-source'],
      physicalTransferVerified:false,solverEligible:false};
  };
  // Narrow only the projection rows. All source and lower-object validation above
  // still sees the complete supplied inventory, even outside the requested scope.
  const eligibleUpper=live.filter(o=>['column','beam','wall','slab','roof'].includes(o.category));
  const eligibleIds=new Set(eligibleUpper.map(o=>o.objectId));
  const explicitScope=packet!==null&&Object.hasOwn(packet,'diagnosticUpperIds');
  const requested=new Set();
  if(explicitScope){
    const ids=list(packet.diagnosticUpperIds,'Diagnostic upper IDs');
    if(!ids.length)fail('Diagnostic upper selection cannot be empty');
    for(const id of ids){
      str(id,'Diagnostic upper ID');
      if(!eligibleIds.has(id)||requested.has(id))fail('Unknown, ineligible or duplicate diagnostic upper ID '+id);
      requested.add(id);
    }
  }else for(const id of eligibleIds)requested.add(id);
  const omittedUpperIds=[...eligibleIds].filter(id=>!requested.has(id));
  const diagnosticScope={mode:explicitScope?'explicit-upper-selection':'all-live-eligible-upper-objects',
    eligibleUpperIds:[...eligibleIds],requestedUpperIds:[...requested],omittedUpperIds,
    allEligibleUpperObjectsRequested:omittedUpperIds.length===0,
    suppliedWitnessInventory:{wallPairObjectIds:[...walls.keys()],footprintObjectIds:[...footprints.keys()],
      transferDeclarations:[...transfers.values()].map(p=>({upperId:p.upperId,lowerId:p.lowerId})),
      sourceFrameIds:[...sourceFrames.keys()],sourcePairIds:sourcePairs.map(p=>p.id),sourceSolidFillIds:[...sourceFills.keys()],...(sourcePacket?.buildingEnvelopes!==undefined?{sourceEnvelopeIds:[...sourceEnvelopes.keys()]}:{}),
      nativeSourceCensusVerified:false}};
  const result=[];let comparisons=0,omitted=0,stripChecks=0,supportProjectionChecks=0;
  for(const upper of eligibleUpper.filter(o=>requested.has(o.objectId))){
    const level=lm.get(upper.levelId),lowerLevel=previous.get(upper.levelId);
    if(!level)fail('Unknown level');
    const below=lowerLevel?(byLevel.get(lowerLevel.id)??[]):[],b=rect(upper),fp=footprints.get(upper.objectId);
    const upperRects=fp?.rectanglesM??(b&&area(b)>0?[b]:[]), intersections=[],candidates=[];
    let incomplete=false;const unavailableLowerGeometryIds=[];
    for(const lower of below){
      if(!['column','beam','wall','slab','foundation'].includes(lower.category))continue;
      const declaration=transfers.get(JSON.stringify([upper.objectId,lower.objectId]))??null;
      if(++comparisons>250000&&!declaration){omitted++;incomplete=true;continue}
      const d=rect(lower),boundsKnown=!!(b&&d),overlap=boundsKnown?clip(b,d):null,axisAligned=axisMatch(upper,lower);
      if(!boundsKnown)unavailableLowerGeometryIds.push(lower.objectId);
      if(boundsKnown&&!overlap&&!axisAligned&&!declaration)continue;
      const zGapM=b&&d?upper.boundsM.min[2]-lower.boundsM.max[2]:null;
      const witness=walls.get(lower.objectId),parts=[];
      if(witness){for(const s of witness.pairedStripsM)for(const u of upperRects){if(++stripChecks>250000){incomplete=true;continue}const c=clip(s,u);if(c){if(parts.length>=2048||intersections.length+parts.length>=4096){incomplete=true;continue}parts.push(c)}}}
      intersections.push(...parts);
      candidates.push({lowerId:lower.objectId,category:lower.category,axisAligned,boundsOverlapM2:boundsKnown?(overlap?area(overlap):0):null,
        boundsGeometryStatus:!boundsKnown?'bounds-unavailable':overlap?'overlap-geometry-only':'no-positive-area-overlap',zGapM,
        verticalRelation:zGapM===null?'unknown':Math.abs(zGapM)<=tol?'touching-bounds':zGapM>0?'gap-or-offset':'overlapping-height',
        relation:lower.category==='wall'?'wall-below-candidate':(['beam','slab'].includes(lower.category)?'transfer-member-candidate':'section-below-candidate'),
        pairedFaceIntersectionM2:witness&&upperRects.length&&!incomplete?unionArea(parts):null,pairedFaceWitnessId:witness?.objectId??null,transferDeclaration:declaration,
        physicalTransferVerified:false,solverEligible:false});
    }
    const wallCandidates=candidates.filter(c=>c.category==='wall'),missingFaces=wallCandidates.filter(c=>!c.pairedFaceWitnessId).map(c=>c.lowerId);
    const witnessed=wallCandidates.length-missingFaces.length;
    const sameLevelFoundationReview=foundationAudit(upper,b);
    const boundsCoverageIncomplete=unavailableLowerGeometryIds.length>0;
    const row={upperId:upper.objectId,upperDependencySHA256:upper.dependencySHA256,upperLevelId:upper.levelId,lowerLevelId:lowerLevel?.id??null,
      levelBelowElevationM:lowerLevel?.elevation??null,levelGapM:lowerLevel?level.elevation-lowerLevel.elevation-lowerLevel.height:null,
      upperFootprintBasis:fp?'source-rectangles':upperRects.length?'bounding-box-only':'unavailable',upperFootprintSource:fp?.source??null,
      lowerBeamCount:below.filter(o=>o.category==='beam').length,lowerExplicitSlabCount:below.filter(o=>o.category==='slab'&&o.source!=='base').length,
      candidateCount:candidates.length,candidates,wallCandidateCount:wallCandidates.length,pairedWallWitnessCount:witnessed,unwitnessedWallIds:missingFaces,
      witnessedUnionM2:!incomplete&&witnessed&&upperRects.length?unionArea(intersections):null,
      unionPairedFaceIntersectionM2:!incomplete&&!boundsCoverageIncomplete&&witnessed&&!missingFaces.length&&upperRects.length?unionArea(intersections):null,
      unavailableLowerGeometryIds,boundsCoverageIncomplete,
      ...(sameLevelFoundationReview?{sameLevelFoundationReview}:{}),
      coverageIncomplete:incomplete||boundsCoverageIncomplete||!!sameLevelFoundationReview?.coverageIncomplete,missing:!lowerLevel?['no-unambiguous-lower-level']:!candidates.length?['no-cross-level-candidate','support-and-load-source']:['physical-connection-and-load-review'],
      ...(sourcePacket!==undefined?sourceRow(lowerLevel,upperRects,below,upper):{}),
      ...(sourcePacket?.solidFills!==undefined?fillRow(lowerLevel,upperRects):{}),
      physicalTransferVerified:false,solverEligible:false};
    // Diagnose continuity against the supplied live inventory, not an assumed
    // column layout. A lower wall can be geometrically coincident without
    // supplying a column or an approved load path.
    if(upper.category==='column'){
      const columns=below.filter(o=>o.category==='column');
      const columnRows=candidates.filter(c=>c.category==='column');
      const columnGeometryUnknown=columns.length>0&&(incomplete||!b||columnRows.some(c=>c.boundsOverlapM2===null));
      const geometricColumnIds=columnRows.filter(c=>c.axisAligned===true||c.boundsOverlapM2>0).map(c=>c.lowerId);
      // Keep native object projections separate from source-only wall strips.
      // A bounding rectangle or declared footprint is not a bearing surface.
      const nativeSupportProjections={};
      for(const category of ['wall','beam','slab']){
        const inventory=below.filter(o=>o.category===category&&!(category==='slab'&&o.source==='base'));
        const parts=[],checks=[];let truncated=false;
        for(const o of inventory){
          const bounds=rect(o),footprint=footprints.get(o.objectId),candidate=candidates.find(c=>c.lowerId===o.objectId);
          const lowerRects=footprint?.rectanglesM??(bounds&&area(bounds)>0?[bounds]:[]);
          const pieces=[];let limited=false;
          for(const l of lowerRects)for(const u of upperRects){
            if(++supportProjectionChecks>250000||pieces.length>=2048||parts.length+pieces.length>=4096){limited=true;break;}
            const c=clip(l,u);if(c)pieces.push(c);
          }
          if(limited)truncated=true;
          const intersectionM2=upperRects.length&&lowerRects.length&&!limited?unionArea(pieces):null;
          if(intersectionM2!==null)parts.push(...pieces);
          const declaration=candidate?.transferDeclaration??null;
          checks.push({objectId:o.objectId,dependencySHA256:o.dependencySHA256??null,
            geometryBasis:footprint?'source-rectangles':lowerRects.length?'bounding-box-only':'unavailable',
            footprintSource:footprint?.source??null,analysisId:o.analysisId??null,
            intersectionM2,status:intersectionM2===null?'unknown':intersectionM2>0?'overlap-geometry-only':'checked-disjoint',
            zGapM:b&&bounds?upper.boundsM.min[2]-o.boundsM.max[2]:null,
            missingPhysicalSources:declaration?.missing??['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'],
            transferDeclarationStatus:declaration?.status??'not-supplied',physicalTransferVerified:false,solverEligible:false});
        }
        const unknownIds=checks.filter(c=>c.intersectionM2===null).map(c=>c.objectId);
        nativeSupportProjections[category]={inventoryCount:inventory.length,checks,unknownIds,
          projectedUnionM2:inventory.length&&upperRects.length&&!unknownIds.length&&!truncated?unionArea(parts):null,
          coverageIncomplete:truncated||unknownIds.length>0,physicalTransferVerified:false,solverEligible:false};
      }
      const sourceWallChecks=(row.sourceWallProjectionChecks??[]).map(c=>{
        const mapping=(row.sourceWallCandidates??[]).find(m=>m.pairId===c.pairId);
        return {...c,mappingStatus:mapping?.status??(c.intersectionM2===0?'checked-disjoint':'mapping-unresolved'),
          overlappingCurrentWallIds:mapping?.overlappingCurrentWallIds??[],
          mappedFaceOverlapM2:mapping?.mappedFaceOverlapM2??null,sourceWallCandidate:mapping??null,
          missingPhysicalSources:['sectionHeightSource','structuralRoleSource','materialSource','connectionSource','loadSupportSource'],
          physicalTransferVerified:false,solverEligible:false};
      });
      const unrepresentedWallPairIds=sourceWallChecks.filter(c=>c.mappingStatus==='missing-current-wall-object').map(c=>c.pairId);
      const uncertainWallPairIds=sourceWallChecks.filter(c=>!['missing-current-wall-object','checked-disjoint','covered-by-current-wall-face-geometry'].includes(c.mappingStatus)).map(c=>c.pairId);
      // Eroded/dilated upper rectangles bound intersection for uniform
      // translation in [-u,u] on each global axis. Not rotation/scale uncertainty.
      const envelopeChecks=[];
      for(const e of sourceEnvelopes.values()){
        if(e.levelId!==lowerLevel?.id)continue;
        const project=(rects)=>{
          if(!e.piecesM||!upperRects.length)return null;
          const pieces=[];
          for(const p of e.piecesM)for(const r of rects){
            if(--envelopeBudget<0||pieces.length>=128)return null;
            const c=clipPolygon(p,r);if(c)pieces.push(c);
          }
          // Reuse the exact piecewise-linear union with a separate budget.
          const saved=fillBudget;fillBudget=envelopeBudget;
          try{return polyUnion(pieces);}finally{envelopeBudget=fillBudget;fillBudget=saved;}
        };
        const nominalM2=project(upperRects),u=e.translationUncertaintyM;
        let lowerM2=null,upperM2=null;
        if(nominalM2!==null&&u!==null){
          if(u===0){lowerM2=nominalM2;upperM2=nominalM2;}
          else{
            const adjusted=k=>upperRects.map(r=>[r[0]-k*u,r[1]+k*u,r[2]-k*u,r[3]+k*u])
              .filter(r=>r.every(Number.isFinite)&&r[1]>r[0]&&r[3]>r[2]);
            const expanded=adjusted(1);
            if(expanded.length===upperRects.length){
              lowerM2=project(adjusted(-1));upperM2=project(expanded);
              if(lowerM2!==null)lowerM2=Math.min(lowerM2,nominalM2);
              if(upperM2!==null)upperM2=Math.max(upperM2,nominalM2);
            }
          }
        }
        // Registration and translation uncertainty are separate from arc
        // polygonization. An inscribed nominal area is NOT the exact curved area.
        if(e.curve&&upperM2!==null)upperM2=Math.min(unionArea(upperRects),upperM2+e.curve.capAreaM2);
        envelopeChecks.push({id:e.id,levelId:e.levelId,elevationM:e.elevationM,frameId:e.frameId,
          sourceSHA256:e.sourceSHA256,frameSHA256:e.frameSHA256,nativeEntityId:e.nativeEntityId,
          validationSHA256:e.validationSHA256,localToGlobal:e.localToGlobal,translationUncertaintyM:u,
          ...(e.curve?{curvedGeometry:{...e.curve,registrationConfirmed:e.registrationConfirmed,registration:e.registration??null,nominalIsInscribedApproximation:true}}:{}),
          nominalM2,lowerM2,upperM2,
          nominalStatus:nominalM2===null?'unknown':nominalM2>0?'overlap-geometry-only':e.curve?'inscribed-projection-disjoint':'checked-disjoint',
          uncertaintyStatus:lowerM2===null||upperM2===null?'unknown':upperM2===0?'bounded-disjoint':lowerM2>0?'bounded-positive-overlap':'edge-uncertain',
          sourceOnly:true,nativeValidationReplay:false,physicalTransferVerified:false,solverEligible:false});
      }
      const buildingEnvelopeProjection={checks:envelopeChecks,status:!lowerLevel?'lower-level-unresolved':!envelopeChecks.length?'no-source-envelope':
        envelopeChecks.some(e=>e.nominalM2===null||e.lowerM2===null||e.upperM2===null)?'coverage-incomplete':'source-geometry-reviewed',
        physicalTransferVerified:false,solverEligible:false};
      row.coverageIncomplete ||= Object.values(nativeSupportProjections).some(v=>v.coverageIncomplete);
      row.columnContinuationReview={
        lowerSupportEvidence:{nativeSupportProjections,sourceWallChecks,...(sourcePacket?.buildingEnvelopes!==undefined?{buildingEnvelopeProjection}:{}),
          sourceOnlyProjectedUnionM2:row.sourceOnlyUnionM2??null,
          unrepresentedWallPairIds,unrepresentedWallPairCount:unrepresentedWallPairIds.length,uncertainWallPairIds,
          nativeSourceCensusVerified:false,physicalTransferVerified:false,solverEligible:false},
        lowerLevelResolved:!!lowerLevel,
        lowerColumnInventoryStatus:!lowerLevel?'lower-level-unresolved':columns.length?'live-lower-columns-present':'no-live-lower-column',
        lowerColumnIds:columns.map(o=>o.objectId),
        lowerColumnAnalysisMappings:columns.map(o=>({objectId:o.objectId,status:!Object.hasOwn(o,'analysisId')?'not-reported':o.analysisId==null?'unmapped':'mapped',analysisId:o.analysisId??null})),
        geometricColumnCandidateIds:geometricColumnIds,
        columnGeometryStatus:!lowerLevel?'lower-level-unresolved':!columns.length?'no-live-lower-column':columnGeometryUnknown?'coverage-incomplete':geometricColumnIds.length?'axis-or-overlap-candidate':'checked-no-axis-or-overlap-candidate',
        mappedWallFaceEvidence:wallCandidates.map(c=>({objectId:c.lowerId,pairedFaceWitnessId:c.pairedFaceWitnessId,intersectionM2:c.pairedFaceIntersectionM2})),
        mappedWallFaceUnionM2:row.unionPairedFaceIntersectionM2,
        sourceWallProjectionStatus:row.sourceWallProjectionStatus??'no-source-packet',
        sourceWallProjectedUnionM2:row.sourceWallProjectedUnionM2??null,
        sourceOnlyWallPairIds:(row.sourceWallCandidates??[]).filter(c=>c.status==='missing-current-wall-object').map(c=>c.pairId),
        transferDeclarations:candidates.filter(c=>c.transferDeclaration).map(c=>({lowerId:c.lowerId,category:c.category,status:c.transferDeclaration.status,missing:c.transferDeclaration.missing})),
        expectedLowerColumnVerified:false,physicalTransferVerified:false,solverEligible:false};
    }
    result.push(row);
  }
  // Opt-in source-only diagnostic. Project the same reference footprint at
  // each ordered lower plane; no inferred load path or skipped ambiguous level.
  // Run after legacy rows with independent bounded diagnostic budgets.
  if(sourcePacket?.multiStoreyProjectionUpperIds!==undefined){
    const ids=list(sourcePacket.multiStoreyProjectionUpperIds,'Multi-storey projection upper IDs',64);
    if(!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!requested.has(id)))fail('Invalid multi-storey projection selection');
    sourceChecks=0;fillBudget=250000;
    let inventoryBudget=250000;
    for(const id of ids){
      const upper=map.get(id),row=result.find(q=>q.upperId===id),level=lm.get(upper.levelId),b=rect(upper),fp=footprints.get(id);
      const upperRects=fp?.rectanglesM??(b&&area(b)>0?[b]:[]);
      const lowerRows=[];let cursor=level;
      while(previous.has(cursor.id)){
        const lower=previous.get(cursor.id),below=byLevel.get(lower.id)??[];
        const source=sourceRow(lower,upperRects,below,upper),fill=fillRow(lower,upperRects);
        const objects=below.filter(o=>['column','beam','wall','slab','foundation'].includes(o.category)&&!(o.category==='slab'&&o.source==='base'));
        const checks=[];let truncated=false;
        for(const o of objects){
          if(--inventoryBudget<0){truncated=true;break;}
          const bounds=rect(o),pieces=[];
          for(const u of upperRects){
            if(--inventoryBudget<0){truncated=true;break;}
            const p=bounds&&clip(bounds,u);if(p)pieces.push(p);
          }
          const intersectionM2=!truncated&&bounds&&upperRects.length?unionArea(pieces):null;
          checks.push({objectId:o.objectId,category:o.category,dependencySHA256:o.dependencySHA256??null,analysisId:o.analysisId??null,
            boundsIntersectionM2:intersectionM2,status:intersectionM2===null?'unknown':intersectionM2>0?'overlap-geometry-only':'checked-disjoint'});
          if(truncated)break;
        }
        const unknown=truncated||checks.some(c=>c.boundsIntersectionM2===null);
        const inventoryStatus=!objects.length?'no-live-member':unknown?'coverage-incomplete':
          checks.some(c=>c.boundsIntersectionM2>0)?'geometry-candidate-present':'checked-disjoint';
        const frames=[...sourceFrames.values()].filter(f=>f.levelId===lower.id);
        const levelFills=[...sourceFills.values()].filter(f=>f.levelId===lower.id&&f.geometryKind==='linear-single-loop');
        const levelPairs=sourcePairs.filter(p=>p.levelId===lower.id&&p.pairedStripsM.length);
        const duplicateFillGroups=coincidentGroups(levelFills,f=>ringKey(f.ringM),f=>({fillId:f.id,frameId:f.frameId,nativeEntityId:f.nativeEntityId,pairId:f.pairId,sourceSHA256:f.sourceSHA256,frameSHA256:f.frameSHA256,validationSHA256:f.validationSHA256}));
        const duplicatePairGroups=coincidentGroups(levelPairs,p=>JSON.stringify([...new Set(p.pairedStripsM.map(r=>JSON.stringify(r)))].sort()),p=>({pairId:p.id,frameId:p.frameId,sourceSHA256:p.sourceSHA256,frameSHA256:p.frameSHA256}));
        const coverageGaps=[];
        if(!frames.length)coverageGaps.push('no-source-frame');
        if(!source.sourceWallProjectionChecks.length)coverageGaps.push('no-paired-face-evidence');
        if(!fill.sourceSolidFillChecks.length)coverageGaps.push('no-native-fill-evidence');
        if(source.sourceWallCoverageIncomplete||fill.sourceSolidFillCoverageIncomplete||fill.sourceSolidFillSuppliedStatus==='incomplete')coverageGaps.push('source-subset-incomplete');
        if(!objects.length)coverageGaps.push('no-live-member');
        else if(unknown)coverageGaps.push('member-geometry-incomplete');
        else if(!checks.some(c=>overlapClass(c.boundsIntersectionM2)==='positive-above-reporting-threshold'))coverageGaps.push('no-member-overlap-above-reporting-threshold');
        lowerRows.push({levelId:lower.id,elevationM:lower.elevation,relativeDepthM:level.elevation-lower.elevation,
          sourceCoverageReview:{coverageGaps,nativeCensusStatus:'unverified',duplicateFillGroups,duplicatePairGroups,
            nearZeroAreaM2,pairedFaceUnionClass:overlapClass(source.sourceWallProjectedUnionM2),nativeFillUnionClass:overlapClass(fill.sourceSolidFillKnownUnionM2),
            fillOverlapClasses:fill.sourceSolidFillChecks.map(c=>({fillId:c.fillId,status:overlapClass(c.intersectionM2)})),
            pairedFaceOverlapClasses:source.sourceWallProjectionChecks.map(c=>({pairId:c.pairId,status:overlapClass(c.intersectionM2)})),
            memberOverlapClasses:checks.map(c=>({objectId:c.objectId,status:overlapClass(c.boundsIntersectionM2)})),
            numericalClassificationOnly:true,physicalTransferVerified:false,solverEligible:false},
          adjacentToUpper:lowerRows.length===0,sourceFrames:[...sourceFrames.values()].filter(f=>f.levelId===lower.id),
          pairedFaceKnownUnionM2:source.sourceWallProjectedUnionM2,pairedFaceStatus:source.sourceWallProjectionStatus,
          pairedFaceChecks:source.sourceWallProjectionChecks,sourceWallCandidates:source.sourceWallCandidates,unmatchedPairIds:source.sourceWallCandidates.filter(c=>c.status==='missing-current-wall-object').map(c=>c.pairId),
          nativeFillKnownUnionM2:fill.sourceSolidFillKnownUnionM2,nativeFillSuppliedStatus:fill.sourceSolidFillSuppliedStatus,
          independentNativeFillIds:fill.sourceSolidFillIndependentIds,missingFillPairIds:fill.sourceSolidFillMissingPairIds,
          unsupportedFillIds:fill.sourceSolidFillUnsupportedIds,nativeFillChecks:fill.sourceSolidFillChecks,
          liveMemberInventoryCount:objects.length,liveMemberChecks:checks,liveMemberInventoryStatus:inventoryStatus,
          completeNativeSourceCoverageM2:null,nativeSourceCensusVerified:false,physicalTransferVerified:false,solverEligible:false});
        cursor=lower;
      }
      const unvisited=(ordered.get(level.buildingId)??[]).filter(l=>l.elevation<level.elevation&&!lowerRows.some(q=>q.levelId===l.id));
      const ambiguous=(ordered.get(level.buildingId)??[]).filter(l=>l.elevation===level.elevation).length!==1;
      row.sourceOnlyMultiStoreyProjection={upperId:id,upperDependencySHA256:upper.dependencySHA256??null,
        upperFootprintBasis:row.upperFootprintBasis,upperFootprintSource:row.upperFootprintSource,upperReferenceAreaM2:upperRects.length?unionArea(upperRects):null,
        levels:lowerRows,unvisitedLowerLevelIds:unvisited.map(l=>l.id),levelChainStatus:ambiguous||unvisited.length?'ambiguous-level-order':lowerRows.length?'ordered-lower-levels-reviewed':'no-lower-level',
        coverageReview:{status:ambiguous||unvisited.length||lowerRows.some(q=>q.sourceCoverageReview.coverageGaps.length)?'known-gaps':'native-census-unverified',
          gapLevelIds:lowerRows.filter(q=>q.sourceCoverageReview.coverageGaps.length).map(q=>q.levelId),
          unvisitedLowerLevelIds:unvisited.map(l=>l.id),nativeCensusVerified:false,physicalTransferVerified:false,solverEligible:false},
        completeNativeSourceCoverageM2:null,nativeSourceCensusVerified:false,physicalTransferVerified:false,solverEligible:false};
    }
  }
  return {format:'tensorarchitect-cross-level-transfer-review',schemaVersion:1,projectSHA256,units:'m, m2; global XY, +Z',
    diagnosticScope,rows:result,wallFaceWitnesses:[...walls.values()],...(sourcePacket!==undefined?{sourceWallFaceWitnesses:sourcePairs,sourceFrameManifest:[...sourceFrames.values()],sourceWallMappingProposals:mappingProposals,...(sourcePacket.solidFills!==undefined?{sourceSolidFillWitnesses:[...sourceFills.values()]}:{})}:{}),omittedComparisons:omitted,coverageIncomplete:omittedUpperIds.length>0||result.some(x=>x.coverageIncomplete||x.sourceWallCoverageIncomplete||x.sourceSolidFillCoverageIncomplete)||mappingProposals.some(x=>x.coverageIncomplete),
    scope:'adjacent strictly ordered levels; separate same-lowest-level foundation bounds audit; rectangular paired-face XY witnesses; optional supplied simple straight-edged closed fill rings; independent declared outline correlation only; native validation not replayed; bounds and declared sources are not physical load transfer',wholeBuildingVerified:false};
}
