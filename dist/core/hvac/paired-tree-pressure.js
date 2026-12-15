/** WP-012: two radial supply/return trees coupled by room dry-air mass. New implementation, not historical source recovery. */
export function solvePairedTreePressure(raw){
  const exact=(x,keys)=>{if(!x||![Object.prototype,null].includes(Object.getPrototypeOf(x))||Reflect.ownKeys(x).length!==keys.length||keys.some(k=>{const d=Object.getOwnPropertyDescriptor(x,k);return !d||!d.enumerable||!Object.hasOwn(d,'value');}))throw new TypeError('invalid record');};
  const num=(x,lo,hi)=>{if(typeof x!=='number'||!Number.isFinite(x)||x<lo||x>hi)throw new RangeError('outside numeric domain');return x;};
  const source=x=>{if(typeof x!=='string'||!x.trim()||x.length>2000)throw new TypeError('explicit source required');return x;};
  const id=x=>{if(typeof x!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(x))throw new TypeError('invalid id');return x;};
  const list=(x,max)=>{if(!Array.isArray(x)||Object.getPrototypeOf(x)!==Array.prototype||x.length<1||x.length>max||Reflect.ownKeys(x).length!==x.length+1)throw new TypeError('dense list required');return Array.from({length:x.length},(_,i)=>{const d=Object.getOwnPropertyDescriptor(x,String(i));if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw new TypeError('invalid list element');return d.value;});};
  exact(raw,['pressurePa','pressureSource','edges','rooms']);
  const pressurePa=num(raw.pressurePa,1e-3,20000),pressureSource=source(raw.pressureSource),edges=new Map(),rooms=[],roomIds=new Set(),parents=new Map(),leaves=new Set(),nonLeaves=new Set(),used=new Set();
  for(const e of list(raw.edges,600)){
    exact(e,['id','side','massK','minDryAirKgS','maxDryAirKgS','source']);
    const k=id(e.id);if(edges.has(k)||!['supply','return'].includes(e.side))throw new TypeError('duplicate edge or invalid side');
    const min=num(e.minDryAirKgS,0,1000);
    edges.set(k,{id:k,side:e.side,massK:num(e.massK,0,1e10),minDryAirKgS:min,maxDryAirKgS:num(e.maxDryAirKgS,min,1000),source:source(e.source),flow:0});
  }
  for(const x of list(raw.rooms,100)){
    exact(x,['spaceId','supplyPath','returnPath','minimumDryAirKgS','source']);
    const spaceId=id(x.spaceId);if(roomIds.has(spaceId))throw new TypeError('duplicate room');roomIds.add(spaceId);
    const paths={};
    for(const [side,key] of [['supply','supplyPath'],['return','returnPath']]){
      const path=list(x[key],100).map(id),seen=new Set();let parent=null;
      for(const k of path){
        const e=edges.get(k);if(!e||e.side!==side||seen.has(k))throw new TypeError('invalid or repeated path edge');
        if(parents.has(k)&&parents.get(k)!==parent)throw new TypeError('inconsistent tree parent');
        parents.set(k,parent);seen.add(k);used.add(k);if(parent!==null)nonLeaves.add(parent);parent=k;
      }
      if(leaves.has(parent))throw new TypeError('room terminal is not unique');leaves.add(parent);
      paths[side]=path.map(k=>edges.get(k));
    }
    const path=[...paths.supply,...paths.return];
    // A positive private terminal resistance on each side makes the forward
    // branch solution strictly convex; zero shared losses are allowed.
    if(paths.supply.at(-1).massK<=0||paths.return.at(-1).massK<=0)throw new RangeError('positive private terminal resistance required');
    rooms.push({spaceId,paths,path,minimumDryAirKgS:num(x.minimumDryAirKgS,0,1000),source:source(x.source),mass:0});
  }
  if(used.size!==edges.size||[...leaves].some(k=>nonLeaves.has(k)))throw new TypeError('unserved edge or terminal used as trunk');
  // Minimize sum(K_e * M_e^3 / 3) - pressure * sum(m_i) over m_i >= 0.
  // Each coordinate has a monotone quadratic derivative. Shared edges
  // carry the sum of current room masses, not a duplicated room flow.
  const rebuild=()=>{for(const e of edges.values())e.flow=0;for(const room of rooms)for(const e of room.path)e.flow+=room.mass;};
  const loss=path=>path.reduce((s,e)=>s+e.massK*e.flow*e.flow,0);
  const tol=1e-10*Math.max(1,pressurePa);let sweeps=0,kktResidualPa=Infinity;
  for(;sweeps<10000;){
    for(const room of rooms){
      let a=0,b=0,c=0;
      for(const e of room.path){const other=Math.max(0,e.flow-room.mass);a+=e.massK;b+=2*e.massK*other;c+=e.massK*other*other;}
      const target=pressurePa-c;
      const next=target<=0?0:2*target/(b+Math.sqrt(b*b+4*a*target));
      if(!Number.isFinite(next)||next>1000)throw new RangeError('flow outside model domain');
      for(const e of room.path)e.flow+=next-room.mass;
      room.mass=next;
    }
    rebuild();sweeps++;
    kktResidualPa=Math.max(...rooms.map(room=>{const delta=loss(room.path)-pressurePa;return room.mass>0?Math.abs(delta):Math.max(0,-delta);}));
    if(kktResidualPa<=tol)break;
  }
  const totalDryAirKgS=rooms.reduce((s,x)=>s+x.mass,0);
  const roomRows=rooms.map(x=>{const supplyLossPa=loss(x.paths.supply),returnLossPa=loss(x.paths.return);return {spaceId:x.spaceId,dryAirKgS:x.mass,supplyLossPa,returnLossPa,roomPressureAboveReturnRootPa:returnLossPa,pressureResidualPa:supplyLossPa+returnLossPa-pressurePa,minimumDryAirKgS:x.minimumDryAirKgS,servicePassed:x.mass>=x.minimumDryAirKgS,source:x.source};});
  const edgeRows=[...edges.values()].map(({flow,...e})=>({...e,dryAirKgS:flow,lossPa:e.massK*flow*flow,withinRange:flow>=e.minDryAirKgS&&flow<=e.maxDryAirKgS}));
  const maxPressureResidualPa=Math.max(...roomRows.map(x=>Math.abs(x.pressureResidualPa)));
  const massWeightedPressureResidual=pressurePa*totalDryAirKgS-edgeRows.reduce((s,e)=>s+e.lossPa*e.dryAirKgS,0);
  const positive=rooms.every(x=>x.mass>1e-12*Math.max(1,totalDryAirKgS));
  const converged=kktResidualPa<=tol;
  const conserved=converged&&positive&&maxPressureResidualPa<=tol&&Math.abs(massWeightedPressureResidual)<=1e-10*Math.max(1,pressurePa*totalDryAirKgS)&&totalDryAirKgS<=1000;
  const status=!converged?'numerical-failure':!positive?'unsupported-flow-direction':!conserved?'numerical-failure':edgeRows.every(x=>x.withinRange)&&roomRows.every(x=>x.servicePassed)?'pass-given-inputs':'requires-correction';
  return {model:'paired-radial-dry-air-pressure/1',pressurePa,pressureSource,status,conserved,sweeps,kktResidualPa,maxPressureResidualPa,massWeightedPressureResidual,totalDryAirKgS,equivalentMassK:conserved?pressurePa/totalDryAirKgS**2:null,roomRows,edgeRows,fanOperatingPointSolved:false,engineeringApproved:false,readyForConstruction:false,limitations:['Two explicit radial trees with positive forward room flows and quadratic dry-air mass coefficients at fixed air states. Both paths are listed root-to-room (return opposite physical flow). No reverse flow, wind/stack, fan curve, external mixing, connector geometry or thermal feedback. The mass-weighted pressure residual is not physical air power.']};
}
