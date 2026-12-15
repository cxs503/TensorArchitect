/** Companion drawings for authored space profiles. All coordinates stored in
 * primitives are world metres, including the register outside the plan. */
const clean = value => String(value).replace(/[\r\n\t]/g, ' ');
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// The incenter of a floor triangle is inside the actual triangulation, even
// for concave spaces or shafts. Bounding-box centers can fall in a void.
function labelAnchor(room, elevation, rings) {
  let best;
  for (const {points} of room.faces) {
    if (points.length !== 3 || !points.every(p => Math.abs(p[2] - elevation) < 1e-6)) continue;
    const [a, b, c] = points;
    const weights = [distance(b, c), distance(c, a), distance(a, b)];
    const sum = weights[0] + weights[1] + weights[2];
    const radius = Math.abs((b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0])) / sum;
    if (!(radius > 0) || (best && best.radius >= radius)) continue;
    const point = [0, 1].map(i => points.reduce((v,p,j) => v + weights[j]*p[i], 0) / sum);
    best = {point, radius};
  }
  if (!best) throw new Error('房间缺少可定位的底面三角形 ' + room.id);
  // A long wall may be subdivided into many short faces. Look for a more
  // legible position against the actual outline, ignoring mesh diagonals.
  const {min,max} = room.bounds;
  for (let u = 0; u < 9; u++) for (let v = 0; v < 9; v++) {
    const x = min[0] + (max[0]-min[0])*(u+0.5)/9;
    const y = min[1] + (max[1]-min[1])*(v+0.5)/9;
    let inside = false, radius = Infinity;
    for (const ring of rings) for (let i=0, j=ring.length-1; i<ring.length; j=i++) {
      const [ax,ay] = ring[j], [bx,by] = ring[i], dx=bx-ax, dy=by-ay;
      if ((ay>y)!==(by>y) && x < ax+(y-ay)*dx/dy) inside = !inside;
      const t = Math.max(0, Math.min(1, ((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy || 1)));
      radius = Math.min(radius, Math.hypot(x-ax-t*dx,y-ay-t*dy));
    }
    const score = radius/(1 + 0.001*((u-4)**2+(v-4)**2));
    if (inside && score > best.radius) best = {point:[x,y],radius:score};
  }
  return best;
}

function wrap(value, width) {
  const lines = [''];
  let used = 0;
  for (const c of clean(value)) {
    const units = /[A-Za-z0-9_.: -]/.test(c) ? 0.75 : 1.05;
    if (used + units > width) { lines.push(''); used = 0; }
    lines[lines.length - 1] += c;
    used += units;
  }
  return lines;
}

function paginate(rooms) {
  const pages = [[]];
  let used = 0;
  for (const [index, room] of rooms.entries()) {
    const name = wrap(room.name, 34), id = wrap(room.id, 42);
    const height = 1.5 + name.length * 3.6 + id.length * 2.9;
    if (used + height > 208) { pages.push([]); used = 0; }
    pages.at(-1).push({room, number: index + 1, name, id, y: 46 + used, height});
    used += height;
  }
  return pages;
}

function placeNumber(anchor, placed) {
  for (let radius = 0; radius <= 60; radius++) {
    const count = Math.max(1, radius * 8);
    for (let k = 0; k < count; k++) {
      const angle = 2 * Math.PI * k / count;
      const x = anchor[0] + radius * 2 * Math.cos(angle);
      const y = anchor[1] + radius * 2 * Math.sin(angle);
      if (x < 18 || x > 247 || y < 47 || y > 250) continue;
      // A 2.65 mm figure plus 1.85 mm clearance. Avoid nudging a centered
      // label onto the wall of a narrow space just to pad its line height.
      if (placed.every(p => Math.abs(p[0]-x) > 8 || Math.abs(p[1]-y) > 4.5)) {
        placed.push([x,y]);
        return [x,y];
      }
    }
  }
  throw new RangeError('房间编号无法排布');
}

export function roomKeyPlans(project, objects, preferredScale, projectKey) {
  const plans = [];
  for (const level of project.levels) {
    const rooms = objects.filter(o => o.source === 'authoring' && o.category === 'space' &&
      o.levelId === level.id && o.phase !== 'demolished')
      .sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    if (!rooms.length) continue;
    const building = project.buildings.find(b => b.id === level.buildingId);
    const min = [building.x, building.y], max = [min[0]+building.width, min[1]+building.depth];
    for (const room of rooms) for (const i of [0,1]) {
      min[i] = Math.min(min[i], room.bounds.min[i]);
      max[i] = Math.max(max[i], room.bounds.max[i]);
    }
    const needed = Math.max(preferredScale, (max[0]-min[0])*1000/222, (max[1]-min[1])*1000/189);
    const scale = [preferredScale,20,25,50,75,100,125,150,200,250,300,400,500,750,1000,2000,5000,10000,20000,50000,100000,250000,500000,1000000]
      .find(n => n >= needed);
    if (!scale) throw new RangeError('房间索引超出 A3 范围');
    const factor = 1000 / scale;
    const origin = [132 - (max[0]-min[0])*factor/2, 149 - (max[1]-min[1])*factor/2];
    const paper = ([x,y]) => [origin[0]+(x-min[0])*factor, origin[1]+(max[1]-y)*factor];
    const world = ([x,y]) => [min[0]+(x-origin[0])/factor, max[1]-(y-origin[1])/factor];
    const pages = paginate(rooms);
    for (const [page, entries] of pages.entries()) {
      const primitives = [], rows = [], placed = [];
      const addText = (props, role, value, xy, paperHeight, anchor='start') =>
        primitives.push({...props, type:'text', layer:'TA_TEXT', role, text:clean(value),
          points:[world(xy)], paperHeight, anchor});
      const common = {objectId:level.id, levelId:level.id, category:'level'};
      addText(common, 'register-heading', '序号', [265,42], 2.5);
      addText(common, 'register-heading', '房间名称 / 模型编号', [280,42], 2.5);
      addText(common, 'register-heading', '净轮廓 m²', [381,42], 2.5);
      for (const {room,number,name,id,y,height} of entries) {
        const props = {objectId:room.id, levelId:level.id, category:'space', numberOnSheet:number};
        const rings = [room.profile,...room.holes].map(ring =>
          ring.map(([x,y]) => [x+building.x,y+building.y]));
        const net = room.quantities.area;
        if (!(Number.isFinite(net) && net > 0)) throw new RangeError('房间面积无效 ' + room.id);
        for (const [ringIndex, xy] of rings.entries()) {
          xy.forEach((p,i) => primitives.push({...props,type:'line',layer:'TA_SPACE',
            role:ringIndex ? 'room-hole' : 'room-outline',ringIndex,points:[p,xy[(i+1)%xy.length]]}));
        }
        const mark = String(number).padStart(2,'0');
        const anchor = labelAnchor(room, level.elevation, rings).point;
        const xy = placeNumber(paper(anchor), placed);
        const start = paper(anchor), length = distance(start,xy);
        if (length > 0.01) {
          // Stop the leader before it runs through the number.
          const gap = Math.min(length/2, 1 + mark.length*0.87);
          const end = xy.map((v,i) => v + (start[i]-v)*gap/length);
          primitives.push({...props,type:'line',layer:'TA_DIM',role:'label-leader',
            points:[anchor,world(end)]});
        }
        addText(props,'room-key',mark,[xy[0],xy[1]+1],2.65,'middle');
        addText(props,'register-key',mark,[266,y+3.4],2.6);
        name.forEach((s,k) => addText(props,'room-name',s,[280,y+3.4+k*3.6],2.6));
        id.forEach((s,k) => addText(props,'room-id',s,[280,y+3+3.6*name.length+k*2.9],2.05));
        addText(props,'room-area',net.toFixed(3),[381,y+3.4],2.45);
        primitives.push({...props,type:'line',layer:'TA_DIM',role:'register-rule',
          points:[world([263,y+height]),world([405,y+height])]});
        rows.push({number,objectId:room.id,name:room.name,areaM2:net,holes:room.holes.length,anchorM:anchor});
      }
      if (primitives.length > 50000) throw new RangeError('房间索引图元过多');
      const title = '房间索引 · '+clean(level.name)+' · '+(page+1)+'/'+pages.length;
      plans.push({id:'BIM-rooms-'+level.id+'-'+(page+1),projectId:project.id,revision:project.revision,
        projectName:project.name,title,subtitle:'模型轮廓扣除内孔 · 仅供复核，禁止用于计价及施工',
        view:{kind:'room-plan',levelId:level.id,buildingId:building.id,preferredScale},
        layout:{scale,preferredScale,scaleAdjusted:scale!==preferredScale,factor,origin},
        bounds:{min,max}, objects:rows.map(r=>r.objectId),primitives,
        register:{projectKey,levelId:level.id,revision:project.revision,projection:'room-profile-xy',rows,
          quantityEligible:false,engineeringApproved:false,readyForConstruction:false}});
    }
  }
  return plans;
}

export function roomPlanSVG(plan, escape) {
  const {factor,origin,scale} = plan.layout;
  const xy = ([x,y]) => [origin[0]+(x-plan.bounds.min[0])*factor, origin[1]+(plan.bounds.max[1]-y)*factor];
  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297" role="img" data-kind="room-plan" data-scale="'+scale+'" data-units="mm" data-project-key="'+escape(plan.register.projectKey)+'">',
    '<title>'+escape(plan.title)+'</title><rect width="420" height="297" fill="white"/>',
    '<g font-family="Noto Sans CJK SC, Microsoft YaHei, sans-serif" fill="#17394a">',
    '<rect x="11" y="11" width="398" height="275" stroke="#294759" stroke-width=".3" fill="none"/>',
    '<path d="M11 33H409M11 259H409M257 33V259" fill="none" stroke="#294759" stroke-width=".3"/>',
    '<text x="17" y="25" font-size="4.5" font-weight="bold">'+escape(plan.title)+'</text>',
    '<text x="17" y="42" font-size="2.6">本页房间轮廓　/　项目 XY 坐标　/　编号仅用于本层本版</text>',
    '<text x="17" y="270" font-size="3.2">'+escape(plan.subtitle)+'</text>',
    '<text x="17" y="280" font-size="2.5">'+escape(plan.id)+'　·　REV '+plan.revision+'　·　'+escape(plan.register.projectKey)+'</text>',
    '<text x="402" y="274" font-size="4" text-anchor="end">A3　 1:'+scale+'</text>'
  ];
  for (const e of plan.primitives) {
    const attrs = ' data-object-id="'+escape(e.objectId)+'" data-level-id="'+escape(e.levelId)+
      '" data-role="'+e.role+'" data-layer="'+e.layer+'" data-register-number="'+(e.numberOnSheet??'')+'"';
    const [x,y] = xy(e.points[0]);
    if (e.type==='line') {
      const [u,v]=xy(e.points[1]);
      const rule = e.role==='register-rule';
      parts.push('<line'+attrs+' x1="'+x+'" y1="'+y+'" x2="'+u+'" y2="'+v+
        '" stroke="'+(rule?'#a8b9c0':e.role==='room-hole'?'#a55116':'#24615c')+
        '" stroke-width="'+(rule?0.12:0.28)+'"/>');
    } else {
      const color = e.role==='room-id'?'#536b7c':e.role.endsWith('key')?'#006d62':'#17394a';
      parts.push('<text'+attrs+' x="'+x+'" y="'+y+'" font-size="'+e.paperHeight+
        '" text-anchor="'+e.anchor+'" fill="'+color+'">'+escape(e.text)+'</text>');
    }
  }
  return parts.join('')+'</g></svg>\n';
}
