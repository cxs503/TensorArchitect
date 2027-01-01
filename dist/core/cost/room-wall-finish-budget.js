/** Rectangular room substrate-face budget, using the actual reviewed finite host intervals.
 * No code deduction rules, installed finishes, joints, or whole-project approval. */
import {checkJSON,plain,rows,id,choice} from '../production-data.js';
import {reviewRoomWallBoundary} from '../interiors/room-wall-boundary.js';
import {measureWallFinishDetail} from '../interiors/wall-finish-detail.js';
const EPS=1e-8, ROLES=['wall','skirting','reveal'];
const fail=m=>{throw new RangeError(m);};
const key=(wallId,side)=>JSON.stringify([wallId,side]);
const sum=(xs,f)=>xs.reduce((a,x)=>a+f(x),0);
function clipPatch(p,axis,origin,direction,a,b){
  const us=p.vertices.map(v=>(v[axis]-origin)*direction),lo=Math.min(...us),hi=Math.max(...us);
  if(p.role==='reveal'&&['start','end'].includes(p.edge)){
    // A jamb at a room endpoint cannot be allocated to one room without a joint detail.
    if(Math.abs(lo-a)<=EPS||Math.abs(lo-b)<=EPS)fail('ambiguous reveal at room segment endpoint: '+p.openingId);
    return lo>a&&lo<b?structuredClone(p):null;
  }
  const l=Math.max(lo,a),h=Math.min(hi,b);
  if(h<=l)return null;
  // Existing patches are axis-aligned rectangles; clamping their longitudinal endpoints is exact.
  const vertices=p.vertices.map((v,i)=>{const q=[...v];q[axis]=origin+direction*Math.min(h,Math.max(l,us[i]));return q;});
  return {...p,areaM2:p.areaM2*(h-l)/(hi-lo),vertices};
}
export async function measureRoomWallFinishBudget(project,options){
  checkJSON(project);checkJSON(options);plain(options,['expectedProjectSHA256','expectedRevision','spaceId','selectionSource','currency','bottomM','topM','skirtingHeightM','selections'],'room finish options');
  project=structuredClone(project);options=structuredClone(options);
  const boundary=await reviewRoomWallBoundary(project,{expectedProjectSHA256:options.expectedProjectSHA256,expectedRevision:options.expectedRevision,spaceId:options.spaceId,selectionSource:options.selectionSource});
  if(!boundary.geometricCoverageComplete)fail('room boundary has unresolved coverage: '+boundary.issues.map(i=>i.code).join(', '));
  const selections=new Map();
  for(const s of rows(options.selections,'room wall sides',100)){
    plain(s,['wallId','side','revealDetails','measurementSource','rates'],'room wall side selection');
    const k=key(id(s.wallId,'wall'),choice(s.side,['left','right'],'side'));
    if(selections.has(k))fail('duplicate selected wall side');selections.set(k,s);
  }
  const segments=boundary.edges.flatMap(e=>e.segments.map(s=>({...s,edge:e.edge})));if(!segments.length||segments.length>100)fail('room segment resource limit');
  const details=[],used=new Set(),building=project.buildings.find(b=>b.id===boundary.buildingId);
  for(const s of segments){
    const k=key(s.wallId,s.side),selection=selections.get(k);if(!selection)fail('missing explicit room wall side: '+s.wallId);
    if(used.has(k))fail('repeated room wall side requires explicit joint allocation');used.add(k);
    const d=measureWallFinishDetail(project,{...selection,expectedRevision:options.expectedRevision,sourceProjectKey:boundary.projectSHA256,currency:options.currency,bottomM:options.bottomM,topM:options.topM,skirtingHeightM:options.skirtingHeightM});
    const w=project.walls.find(w=>w.id===s.wallId),axis=w.y1===w.y2?0:1,origin=axis===0?building.x+w.x1:building.y+w.y1,direction=Math.sign(axis===0?w.x2-w.x1:w.y2-w.y1),a=s.hostFromM,b=s.hostToM;
    const patches=d.patches.map(p=>clipPatch(p,axis,origin,direction,a,b)).filter(Boolean);
    const quantities=d.quantities.map(q=>{const areaM2=sum(patches.filter(p=>p.role===q.role),p=>p.areaM2);return {...q,areaM2,amount:areaM2===0?0:q.rate===null?null:areaM2*q.rate.value};});
    const grossFaceM2=(b-a)*(options.topM-options.bottomM),netFaceM2=sum(quantities.filter(q=>q.role!=='reveal'),q=>q.areaM2);
    const hostAtStart=(s.worldEndpoints[0][axis]-origin)*direction,hostAtEnd=(s.worldEndpoints[1][axis]-origin)*direction;
    const localS=x=>(x-hostAtStart)*Math.sign(hostAtEnd-hostAtStart);
    const openings=project.openings.filter(o=>o.wallId===s.wallId).map(o=>{
      const u0=Math.max(a,o.offset),u1=Math.min(b,o.offset+o.width),z0=Math.max(options.bottomM,o.sill),z1=Math.min(options.topM,o.sill+o.height);
      const areaM2=Math.max(0,u1-u0)*Math.max(0,z1-z0);
      return {openingId:o.id,areaM2,localBoundsM:areaM2>0?{s:[localS(u0),localS(u1)].sort((a,b)=>a-b),z:[z0,z1]}:null};
    });
    const openingDeductionM2=sum(openings,o=>o.areaM2);
    if(Math.abs(grossFaceM2-openingDeductionM2-netFaceM2)>EPS)fail('room face area not conserved: '+s.wallId);
    details.push({edge:s.edge,wallId:s.wallId,side:s.side,hostFromM:a,hostToM:b,finishBandM:[options.bottomM,options.topM],worldEndpoints:s.worldEndpoints,measurementSource:d.measurementSource,grossFaceM2,openingDeductionM2,netFaceM2,openings,patches,quantities});
  }
  if(used.size!==selections.size)fail('selected wall side outside reviewed room');
  const lines=details.flatMap(d=>d.quantities.map(q=>({...q,spaceId:boundary.spaceId,levelId:boundary.levelId,side:d.side,edge:d.edge,measurementSource:d.measurementSource})));
  const unpriced=lines.filter(q=>q.amount===null),knownSubtotal=sum(lines,q=>q.amount??0);
  return {projectId:boundary.projectId,projectRevision:boundary.projectRevision,projectSHA256:boundary.projectSHA256,spaceId:boundary.spaceId,levelId:boundary.levelId,units:'m',currency:options.currency,selectionSource:boundary.selectionSource,boundary,details,lines,quantities:ROLES.map(role=>({role,unit:'m2',areaM2:sum(lines.filter(q=>q.role===role),q=>q.areaM2)})),grossFaceM2:sum(details,d=>d.grossFaceM2),openingDeductionM2:sum(details,d=>d.openingDeductionM2),netFaceM2:sum(details,d=>d.netFaceM2),unpriced,knownSubtotal,selectedRoomWallScopeTotal:unpriced.length?null:knownSubtotal,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Selected rectangular room base-wall substrate intervals only. No installed finish thickness, corner or opening-endpoint allocation, other rooms, ceilings/floors, tax, other trades, regulatory measurement or approval.'};
}
