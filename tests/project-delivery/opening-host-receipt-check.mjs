import assert from 'node:assert/strict';

// Independent rectangular union calculation on the delivered native model and quantity table.
// This is a regression oracle for the generated rectangular-host fixtures, not a production approval gate.
export function checkOpeningHostReceipt(model, quantities) {
  const rows=new Map(quantities.rows.map(row=>[row.id,row]));
  assert.equal(rows.size,quantities.rows.length,'duplicate quantity IDs');
  const walls=new Map(model.walls.map(w=>[w.id,w]));
  const grouped=new Map();
  const close=(actual,expected,id)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=1e-7,`${id}: ${actual} != ${expected}`);
  for(const o of model.openings){
    const wall=walls.get(o.wallId),row=rows.get(o.id);
    assert.ok(wall&&row,`missing opening/host ${o.id}`);
    close(row.area,o.width*o.height,o.id);
    const list=grouped.get(wall.id)??[];list.push(o);grouped.set(wall.id,list);
  }
  for(const [id,openings] of grouped){
    const w=walls.get(id),length=Math.hypot(w.x2-w.x1,w.y2-w.y1),row=rows.get(id);
    assert.ok(row,`missing host quantity ${id}`);
    const rects=openings.map(o=>[Math.max(0,o.offset),Math.min(length,o.offset+o.width),Math.max(0,o.sill),Math.min(w.height,o.sill+o.height)]);
    const xs=[...new Set(rects.flatMap(r=>r.slice(0,2)))].sort((a,b)=>a-b);
    let cut=0;
    for(let i=1;i<xs.length;i++){
      const lo=xs[i-1],hi=xs[i],intervals=rects.filter(r=>r[0]<=lo&&r[1]>=hi&&r[3]>r[2]).map(r=>r.slice(2)).sort((a,b)=>a[0]-b[0]);
      let covered=0,end=-Infinity;
      for(const [a,b] of intervals){covered+=Math.max(0,b-Math.max(a,end));end=Math.max(end,b);}
      cut+=(hi-lo)*covered;
    }
    close(row.area,length*w.height-cut,id);
    close(row.netVolume,(length*w.height-cut)*w.thickness,id);
  }
  return {openings:model.openings.length,hosts:grouped.size};
}
