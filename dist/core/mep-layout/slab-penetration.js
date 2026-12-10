/** Geometry-only coordination of an explicit straight circular pipe crossing a
 * rectangular horizontal extruded slab through its actual rectangular holes.
 * SI metres. No automatic opening creation, structural design or approval. */
import {checkJSON,clone,plain,id,text,rows,unique,finite,hashJSON} from '../production-data.js';
const EPS=1e-8, LIMIT=1e4;
const vec=(p,n,label)=>{if(!Array.isArray(p)||p.length!==n)throw new TypeError(label+' dimension');return p.map(x=>finite(x,label,-LIMIT,LIMIT));};
const plus=(a,b)=>a.map((x,i)=>x+b[i]);
const live=e=>['new','existing'].includes(e.phase);
const lookup=(items,label,max)=>{const a=rows(items,label,max);unique(a.map(e=>id(e?.id,label)),label);return new Map(a.map(e=>[e.id,e]));};
const pick=(m,k,label)=>{id(k,label);if(!m.has(k))throw new RangeError(label+' not found: '+k);return m.get(k);};
function rect(r,label){
  if(!Array.isArray(r)||r.length!==4)throw new RangeError(label+' requires four rectangular corners');
  const p=r.map(v=>vec(v,2,label)),lo=[0,1].map(i=>Math.min(...p.map(v=>v[i]))),hi=[0,1].map(i=>Math.max(...p.map(v=>v[i])));
  if(hi.some((x,i)=>x-lo[i]<=EPS))throw new RangeError(label+' degenerate rectangle');
  const keys=new Set();for(let i=0;i<4;i++){const v=p[i],w=p[(i+1)%4];if(v.some((x,j)=>x!==lo[j]&&x!==hi[j])||(v[0]===w[0])===(v[1]===w[1]))throw new RangeError(label+' non-axis-aligned rectangle');keys.add(JSON.stringify(v));}
  if(keys.size!==4)throw new RangeError(label+' duplicate corner');return {min:lo,max:hi};
}
const margin=(container,envelope)=>Math.min(...container.min.map((x,i)=>envelope.min[i]-x),...container.max.map((x,i)=>x-envelope.max[i]));
function footprint(c0,c1,half){return {min:c0.map((x,i)=>Math.min(x,c1[i])-half[i]),max:c0.map((x,i)=>Math.max(x,c1[i])+half[i])};}
function corners(b,z){const [x,y]=b.min,[X,Y]=b.max;return [[x,y,z],[X,y,z],[X,Y,z],[x,Y,z]];}
/** For a flat-ended finite cylinder, full horizontal elliptical sections exist
 * between the end centres inset by r*sqrt(1-u_z²). At each z the ellipse's
 * horizontal coordinate extrema are r*hypot(1,dx/dz), r*hypot(1,dy/dz).
 * The centre moves linearly in z, so both slab faces bound the entire sweep.
 * Reject nearly horizontal, partial/endcap and outer-edge crossings rather than
 * extrapolating or making a false clearance claim. */
export function fullCylinderSlabSweep(start,end,z0,z1,radius){
  let a=vec(start,3,'start'),b=vec(end,3,'end');z0=finite(z0,'bottom',-LIMIT,LIMIT);z1=finite(z1,'top',-LIMIT,LIMIT);radius=finite(radius,'radius',1e-6,100);
  if(z1-z0<=EPS)throw new RangeError('invalid slab thickness');if(a[2]>b[2])[a,b]=[b,a];
  const d=b.map((x,i)=>x-a[i]),length=Math.hypot(...d),dz=d[2];if(length<=EPS||dz/length<1e-3)throw new RangeError('near-horizontal or degenerate pipe');
  const endInset=radius*Math.hypot(d[0],d[1])/length;
  if(z0-a[2]<=endInset+EPS||b[2]-z1<=endInset+EPS)throw new RangeError('full slab crossing with endcaps clear required');
  const slope=d.slice(0,2).map(x=>x/dz),at=z=>a.slice(0,2).map((x,i)=>x+slope[i]*(z-a[2]));
  const bottom=at(z0),top=at(z1),half=slope.map(x=>radius*Math.hypot(1,x));
  return {radiusM:radius,axisAtBottomM:[...bottom,z0],axisAtTopM:[...top,z1],halfWidthsM:half,endInsetM:endInset,bottomXY:footprint(bottom,bottom,half),topXY:footprint(top,top,half),sweptXY:footprint(bottom,top,half)};
}
const shiftRect=(r,origin)=>({min:plus(r.min,origin.slice(0,2)),max:plus(r.max,origin.slice(0,2))});
function classify(holes,bare,insulated,required){
  const options=holes.map((h,i)=>({holeIndex:i,actualHoleXY:h,bareMarginM:margin(h,bare.sweptXY),insulatedMarginM:margin(h,insulated.sweptXY),installationMarginM:margin(h,required.sweptXY)}));
  const best=[...options].sort((a,b)=>b.installationMarginM-a.installationMarginM||a.holeIndex-b.holeIndex)[0]??null;
  // The limiting side and closest hole can differ across radii; evaluate all holes.
  const max=k=>options.length?Math.max(...options.map(x=>x[k])):null;
  const bm=max('bareMarginM'),im=max('insulatedMarginM'),rm=max('installationMarginM');
  const status=!best?'no-modeled-opening':bm< -EPS?'bare-pipe-not-contained':bm<=EPS?'bare-boundary-review':im< -EPS?'insulation-not-contained':im<=EPS?'insulation-boundary-review':rm< -EPS?'installation-allowance-insufficient':rm<=EPS?'installation-boundary-review':'clear-for-declared-crossing';
  return {status,holes:options,bestInstallationHoleIndex:best?.holeIndex??null,bestInstallationMarginM:rm};
}
/** Caller must normalize full canonical project and verify provenance. Verify
 * the supplied independent digest against the exact project content here. */
export async function checkSlabPenetrations(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','crossings'],'penetration input');
  const p=input.project;if(p?.format!=='tensorarchitect-building'||p.schemaVersion!==2||p.units!=='m')throw new RangeError('normalized metric BIM project required');
  const projectId=id(p.id,'project ID'),projectRevision=finite(p.revision,'revision',0,Number.MAX_SAFE_INTEGER);if(!Number.isInteger(projectRevision))throw new RangeError('invalid revision');
  const projectSHA256=await hashJSON(p);if(projectSHA256!==input.expectedProjectSHA256)throw new RangeError('stale or mismatched project SHA256');
  const buildings=lookup(p.buildings,'building',20),levels=lookup(p.levels,'level',100),elements=lookup(p.bim?.elements,'BIM element',3600),systems=lookup(p.bim?.systems,'system',1000);
  const context=e=>{const l=pick(levels,e.levelId,'level'),b=pick(buildings,l.buildingId,'building');return {buildingId:b.id,origin:vec([b.x,b.y,l.elevation],3,'world origin')};};
  const specs=rows(input.crossings,'explicit crossings',200);if(!specs.length)throw new RangeError('select at least one crossing');unique(specs.map(s=>JSON.stringify([s?.pipeId,s?.slabId])),'crossings');
  const checks=specs.map(s=>{
    plain(s,['pipeId','slabId','geometrySource','insulationM','insulationSource','radialAllowanceM','allowanceSource'],'crossing');
    const pipe=pick(elements,s.pipeId,'pipe'),slab=pick(elements,s.slabId,'slab'),g=pipe.geometry,h=slab.geometry;
    if(!live(pipe)||pipe.category!=='pipe'||g?.kind!=='segment'||g.section!=='circle')throw new RangeError('only live explicit straight circular pipe');
    if(pick(systems,pipe.systemId,'system').discipline!=='plumbing')throw new RangeError('plumbing pipe system required');
    if(!live(slab)||slab.category!=='slab'||h?.kind!=='extrusion')throw new RangeError('only live explicit slab extrusion');
    const pc=context(pipe),sc=context(slab);if(pc.buildingId!==sc.buildingId)throw new RangeError('cross-building crossing unsupported');
    const geometrySource=text(s.geometrySource,'geometry source'),insulationSource=text(s.insulationSource,'insulation source'),allowanceSource=text(s.allowanceSource,'allowance source');
    const r=finite(g.diameter,'outer diameter',2e-6,100)/2,wall=finite(g.wallThickness,'wall thickness',0,100);if(wall>=r-EPS)throw new RangeError('invalid wall thickness');
    const insulation=finite(s.insulationM,'insulation',0,10),allowance=finite(s.radialAllowanceM,'radial allowance',0,10);
    const outer=shiftRect(rect(h.profile,'outer slab'),sc.origin),holes=rows(h.holes,'slab holes',32).map((q,i)=>shiftRect(rect(q,'hole '+i),sc.origin));
    for(let i=0;i<holes.length;i++){if(margin(outer,holes[i])<=EPS)throw new RangeError('hole touches or exceeds outer slab');for(let j=0;j<i;j++)if(holes[i].min.every((x,k)=>x<=holes[j].max[k]+EPS&&holes[i].max[k]>=holes[j].min[k]-EPS))throw new RangeError('touching or overlapping holes');}
    const z0=sc.origin[2]+finite(h.z,'slab z',-LIMIT,LIMIT),z1=z0+finite(h.height,'slab thickness',1e-6,100);
    const a=plus(vec(g.start,3,'local start'),pc.origin),b=plus(vec(g.end,3,'local end'),pc.origin);
    const bare=fullCylinderSlabSweep(a,b,z0,z1,r),insulated=fullCylinderSlabSweep(a,b,z0,z1,r+insulation),required=fullCylinderSlabSweep(a,b,z0,z1,r+insulation+allowance);
    if(margin(outer,required.sweptXY)<=EPS)throw new RangeError('crossing near or outside outer slab edge unsupported');
    const result=classify(holes,bare,insulated,required);
    return {pipeId:pipe.id,slabId:slab.id,systemId:pipe.systemId,buildingId:pc.buildingId,pipeLevelId:pipe.levelId,slabLevelId:slab.levelId,geometrySource,insulationSource,allowanceSource,insulationM:insulation,radialAllowanceM:allowance,slabBottomM:z0,slabTopM:z1,outerSlabXY:outer,bare,insulated,required,...result,
      candidateOpening:{minM:required.sweptXY.min,maxM:required.sweptXY.max,widthM:required.sweptXY.max[0]-required.sweptXY.min[0],depthM:required.sweptXY.max[1]-required.sweptXY.min[1],bottomCornersM:corners(required.sweptXY,z0),topCornersM:corners(required.sweptXY,z1),geometryOnly:true,structuralApproval:false}};
  });
  return {projectId,projectRevision,projectSHA256,inputsSHA256:await hashJSON(input),units:'m',toleranceM:EPS,checks,scopeClear:checks.every(c=>c.status==='clear-for-declared-crossing'),scope:'Explicit full straight circular pipe crossings of horizontal rectangular extrusions with rectangular through holes; outer edge, endcap, near-horizontal and arbitrary profile cases rejected. No automatic opening, firestop, structural or regulatory approval.',engineeringApproved:false,readyForConstruction:false};
}
