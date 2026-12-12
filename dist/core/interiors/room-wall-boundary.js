/** Axis-aligned base-space perimeter candidates against the actual base wall faces.
 * Not a finished-surface model, topology authoring, or construction approval. */
import {checkJSON,hashJSON,plain,rows,finite,id,text} from '../production-data.js';
const EPS=1e-8;
const fail=m=>{throw new RangeError(m);};
function index(list,label,max){const m=new Map();for(const v of rows(list,label,max)){const k=id(v.id,label);if(m.has(k))fail('duplicate '+label+' '+k);m.set(k,v);}return m;}
function pick(m,k,label){if(!m.has(k))fail('missing '+label+' '+k);return m.get(k);}
const coord=(x,n)=>finite(x,n,0,1000);
const pos=(x,n)=>finite(x,n,1e-6,1000);
export async function reviewRoomWallBoundary(project,options){
  checkJSON(project);checkJSON(options);plain(options,['expectedProjectSHA256','expectedRevision','spaceId','selectionSource'],'room boundary options');
  project=structuredClone(project);options=structuredClone(options);
  if(project.format!=='tensorarchitect-building'||![1,2].includes(project.schemaVersion)||project.units!=='m')fail('normalized metric base project required');
  const revision=finite(project.revision,'revision',0,Number.MAX_SAFE_INTEGER),projectSHA256=await hashJSON(project);
  if(!Number.isInteger(revision)||revision!==options.expectedRevision||projectSHA256!==options.expectedProjectSHA256)fail('stale project digest or revision');
  const source=text(options.selectionSource,'selection source'),spaces=index(project.spaces,'space',500),levels=index(project.levels,'level',100),buildings=index(project.buildings,'building',100),walls=index(project.walls,'wall',1200);
  const space=pick(spaces,options.spaceId,'space'),level=pick(levels,space.levelId,'level'),building=pick(buildings,level.buildingId,'building');
  const phase=k=>project.bim?.assignments?.find(a=>a.objectId===k)?.phase;
  if(phase(space.id)==='demolished')fail('demolished space');
  const x=coord(space.x,'space x'),y=coord(space.y,'space y'),X=x+pos(space.width,'space width'),Y=y+pos(space.depth,'space depth');
  if(X>pos(building.width,'building width')||Y>pos(building.depth,'building depth'))fail('space outside building');
  const ox=finite(building.x,'building x',0,10000),oy=finite(building.y,'building y',0,10000),z=finite(level.elevation,'level elevation',-100,500);
  const specs=[{edge:'south',axis:0,c:y,a:x,b:X,normal:1},{edge:'north',axis:0,c:Y,a:x,b:X,normal:-1},{edge:'west',axis:1,c:x,a:y,b:Y,normal:1},{edge:'east',axis:1,c:X,a:y,b:Y,normal:-1}];
  const issues=[],matches=new Map(specs.map(e=>[e.edge,[]]));
  const world=(e,t)=>e.axis===0?[ox+t,oy+e.c,z]:[ox+e.c,oy+t,z];
  for(const w of walls.values()){
    if(w.levelId!==level.id||phase(w.id)==='demolished')continue;
    const x1=coord(w.x1,'wall x1'),x2=coord(w.x2,'wall x2'),y1=coord(w.y1,'wall y1'),y2=coord(w.y2,'wall y2'),t=finite(w.thickness,'wall thickness',.05,1.5),height=finite(w.height,'wall height',.2,20);
    const dx=x2-x1,dy=y2-y1;
    if(Math.hypot(dx,dy)<.05)fail('degenerate wall '+w.id);
    if(dx!==0&&dy!==0){issues.push({code:'unsupported-diagonal-wall',wallId:w.id});continue;}
    const axis=dy===0?0:1,start=axis===0?x1:y1,end=axis===0?x2:y2,c=axis===0?y1:x1,lo=Math.min(start,end),hi=Math.max(start,end);
    const bounds=axis===0?[lo,c-t/2,hi,c+t/2]:[c-t/2,lo,c+t/2,hi];
    if(Math.min(X,bounds[2])-Math.max(x,bounds[0])>EPS&&Math.min(Y,bounds[3])-Math.max(y,bounds[1])>EPS)issues.push({code:'wall-intrudes-room',wallId:w.id});
    for(const e of specs){
      if(axis!==e.axis)continue;
      const face=c+e.normal*t/2,offset=face-e.c;
      if(Math.abs(offset)>EPS)continue;
      const a=Math.max(lo,e.a),b=Math.min(hi,e.b);
      if(b-a<=EPS)continue;
      const leftNormal=(axis===0?1:-1)*Math.sign(end-start);
      const side=leftNormal===e.normal?'left':'right';
      matches.get(e.edge).push({wallId:w.id,side,fromM:a-e.a,toM:b-e.a,hostFromM:Math.min(Math.abs(a-start),Math.abs(b-start)),hostToM:Math.max(Math.abs(a-start),Math.abs(b-start)),heightM:height,faceOffsetM:offset,worldEndpoints:[world(e,a),world(e,b)]});
    }
  }
  const edges=specs.map(e=>{
    const lengthM=e.b-e.a,segments=matches.get(e.edge).sort((a,b)=>a.fromM-b.fromM||a.toM-b.toM||a.wallId.localeCompare(b.wallId));
    const cuts=[...new Set([0,lengthM,...segments.flatMap(s=>[s.fromM,s.toM])])].sort((a,b)=>a-b),intervals=[];
    let uniqueM=0,gapM=0,overlapM=0;
    for(let i=1;i<cuts.length;i++){
      const a=cuts[i-1],b=cuts[i],mid=a+(b-a)/2,ids=segments.filter(s=>s.fromM<=mid&&s.toM>=mid).map(s=>s.wallId);
      const status=ids.length===0?'gap':ids.length===1?'single':'overlap';
      if(status==='gap')gapM+=b-a;else if(status==='single')uniqueM+=b-a;else overlapM+=b-a;
      intervals.push({fromM:a,toM:b,status,wallIds:ids});
    }
    if(Math.abs(uniqueM+gapM+overlapM-lengthM)>EPS)fail('perimeter length not conserved');
    if(gapM>EPS)issues.push({code:'uncovered-edge',edge:e.edge,lengthM:gapM});
    if(overlapM>EPS)issues.push({code:'overlapping-wall-coverage',edge:e.edge,lengthM:overlapM});
    return {edge:e.edge,lengthM,uniqueM,gapM,overlapM,segments,intervals,worldEndpoints:[world(e,e.a),world(e,e.b)]};
  });
  return {projectId:id(project.id,'project'),projectRevision:revision,projectSHA256,spaceId:space.id,levelId:level.id,buildingId:building.id,selectionSource:source,units:'m',toleranceM:EPS,edges,issues,perimeterM:2*(X-x+Y-y),geometricCoverageComplete:issues.length===0,engineeringApproved:false,readyForConstruction:false,scope:'Rectangular base space and same-level axis-aligned base wall substrate faces only. No freeform geometry, corner joints, vertical coverage, opening cuts, finish thickness, other authored objects, or engineering approval.'};
}
