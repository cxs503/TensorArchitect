import assert from 'node:assert/strict';

// Independent oracle for the selected, complete straight-pipe tree profile
// subset of the joint delivery regression. Not a general CAD parser or approval.
export function checkPipeProfileReceipt(model, request, members) {
  const raw = request.raw;
  assert.equal(model.units, 'm');
  assert.deepEqual(raw.project, model);
  const nodes = new Map(raw.topology.nodes.map(n => [n.nodeId, n]));
  const elements = new Map(model.bim.elements.map(e => [e.id, e]));
  const levels = new Map(model.levels.map(e => [e.id, e]));
  const buildings = new Map(model.buildings.map(e => [e.id, e]));
  const edges = raw.topology.pipes;
  const downstream = new Map(edges.map(e => [e.from, e]));
  assert.equal(downstream.size, edges.length, 'not a single-outlet forest');
  assert.equal(new Set(edges.map(e => e.objectId)).size, edges.length);
  const near = (a,b) => assert.ok(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 1e-5, `${a} != ${b}`);
  const same = (a,b) => { assert.equal(a.length,b.length); a.forEach((v,i)=>near(v,b[i])); };
  const endpoint = (edge, which) => {
    const e = elements.get(edge.objectId), g = e.geometry, l = levels.get(e.levelId), b = buildings.get(l.buildingId);
    assert.equal(g.kind,'segment'); assert.equal(e.category,'pipe');
    const forward = edge.direction === 'start-to-end';
    assert.ok(forward || edge.direction === 'end-to-start');
    const v = g[(which === 'from') === forward ? 'start':'end'];
    const world = [v[0]+b.x,v[1]+b.y,v[2]+l.elevation];
    assert.equal(nodes.get(edge[which]).buildingId,b.id);
    same(world,nodes.get(edge[which]).positionM);
    return world;
  };
  const route = edge => {
    let e=edge, station=0; const seen=new Set();
    while(e){
      assert.ok(!seen.has(e.objectId),'cycle'); seen.add(e.objectId);
      const a=endpoint(e,'from'),b=endpoint(e,'to');
      station+=Math.hypot(a[0]-b[0],a[1]-b[1]);
      if(nodes.get(e.to).kind==='outlet'){assert.ok(!downstream.has(e.to));return {outlet:e.to,station};}
      e=downstream.get(e.to); assert.ok(e,'missing downstream pipe');
    }
    assert.fail('no outlet');
  };
  const expected=new Map();
  for(const e of edges){
    const a=endpoint(e,'from'),b=endpoint(e,'to'), r=route(e), length=Math.hypot(a[0]-b[0],a[1]-b[1]);
    assert.ok(length>0);
    if(!expected.has(r.outlet)) expected.set(r.outlet,[]);
    expected.get(r.outlet).push({id:e.objectId,start:[1000*r.station,1000*a[2],0],end:[1000*(r.station-length),1000*b[2],0]});
  }
  const get = data => new TextDecoder('utf-8',{fatal:true}).decode(data);
  const parse = data => {
    const lines=get(data).trimEnd().split(/\r?\n/); assert.equal(lines.length%2,0);
    const pairs=[]; for(let i=0;i<lines.length;i+=2) pairs.push([Number(lines[i].trim()),lines[i+1].trim()]);
    const units=pairs.findIndex(([c,v])=>c===9&&v==='$INSUNITS');assert.ok(units>=0);assert.deepEqual(pairs[units+1],[70,'4']);
    const start=pairs.findIndex(([c,v],i)=>c===0&&v==='SECTION'&&pairs[i+1]?.[0]===2&&pairs[i+1]?.[1]==='ENTITIES');assert.ok(start>=0);
    const records=[];let item;for(const [c,v] of pairs.slice(start+2)){if(c===0){if(v==='ENDSEC')break;item={kind:v,fields:new Map()};records.push(item);}else if(item){assert.ok(!item.fields.has(c));item.fields.set(c,v);}}
    return records;
  };
  const profiles=[...members].filter(([n])=>/^mapped-pipe-stage\/profiles\/[^/]+\.dxf$/.test(n));
  assert.equal(profiles.length,expected.size*raw.conditions.length);
  const seen=new Set();let lineCount=0;
  for(const [name,data] of profiles){
    const records=parse(data),text=records.filter(e=>e.kind==='TEXT').map(e=>e.fields.get(1));
    const outlets=[...expected.keys()].filter(id=>text.some(t=>t.startsWith(`OUTLET ${id} CL Z=`)));
    const conditions=raw.conditions.filter(c=>text.includes(`Condition ${c.conditionId}; unplotted 0; see pipe CSV; review only`));
    assert.equal(outlets.length,1,name);assert.equal(conditions.length,1,name);
    const outlet=outlets[0], key=JSON.stringify([conditions[0].conditionId,outlet]);assert.ok(!seen.has(key));seen.add(key);
    assert.ok(text.includes(`Project ${raw.expectedProjectSHA256}`));
    const circle=records.filter(e=>e.kind==='CIRCLE');assert.equal(circle.length,1);
    const coords=(e,cs)=>cs.map(c=>{assert.ok(e.fields.has(c));return Number(e.fields.get(c));});
    same(coords(circle[0],[10,20,30]),[0,1000*nodes.get(outlet).positionM[2],0]);
    const lines=records.filter(e=>e.kind==='LINE');assert.equal(lines.length,expected.get(outlet).length);
    const unmatched=new Set(lines);
    for(const row of expected.get(outlet)){
      const label=records.filter(e=>e.kind==='TEXT'&&e.fields.get(8)==='TA_SYSTEM'&&e.fields.get(1).startsWith(row.id+' '));assert.equal(label.length,1);
      same(coords(label[0],[10,20,30]),row.start);
      const candidates=[...unmatched].filter(e=>e.fields.get(8)==='TA_SYSTEM'&&[10,20,30].every((c,i)=>Math.abs(Number(e.fields.get(c))-row.start[i])<=1e-5));assert.equal(candidates.length,1);
      const e=candidates[0];same(coords(e,[10,20,30]),row.start);same(coords(e,[11,21,31]),row.end);unmatched.delete(e);lineCount++;
    }
    assert.equal(unmatched.size,0);
  }
  return {profiles:profiles.length,lines:lineCount};
}
