/** WP-012: explicit clear-opening fit diagnostic for existing six shared-tree connector paths.
 * Uses supplied rectangular frame evidence; does not infer fabricated manufacturer ports. */
import {normalizeBuildingProject} from '../building-project.js';
import {checkJSON,plain,id,rows,text,hashJSON,csv} from '../production-data.js';
import {buildSharedTreeEquipmentInterfaces} from './air-loop-equipment-interface.js';
export function inspectPortFace(box,origin,point,segment,duct,side,spec){
 const V=(v)=>{if(!Array.isArray(v)||v.length!==3||v.some(x=>!Number.isFinite(x)))throw new TypeError('finite 3D vector required');return v;};
 const sub=(a,b)=>a.map((x,i)=>x-b[i]),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],unit=v=>{V(v);const n=Math.hypot(...v);if(!(n>1e-12))throw new RangeError('zero direction');return v.map(x=>x/n);};
 const dim=v=>{if(!Number.isFinite(v)||v<=0)throw new RangeError('positive opening dimension required');return v;};
 const eps=.002,angle=1e-6,dimTol=.001,issues=[];
 if(!['from','to'].includes(side)||box.kind!=='box'||duct.kind!=='segment')throw new TypeError('box and directed segment required');
 if(typeof spec.source!=='string'||!spec.source.trim())throw new TypeError('explicit port and frame source required');
 const size=[box.width,box.depth,box.height].map(dim),rot=box.rotation*Math.PI/180;if(!Number.isFinite(rot))throw new TypeError('finite box rotation required');
 const axes=[[Math.cos(rot),Math.sin(rot),0],[-Math.sin(rot),Math.cos(rot),0],[0,0,1]],local=axes.map(a=>dot(a,sub(sub(V(point),V(origin)),V([box.x,box.y,box.z]))));
 const n=unit(spec.normalM),out=unit(side==='from'?sub(V(segment.toM),V(segment.fromM)):sub(V(segment.fromM),V(segment.toM)));
 const candidates=axes.flatMap((a,i)=>[[-1,0],[1,size[i]]].filter(([sign,value])=>Math.abs(local[i]-value)<=eps&&dot(a,n)*sign>=1-angle).map(([sign])=>({i,sign})));
 if(candidates.length!==1||local.some((v,i)=>v< -eps||v>size[i]+eps))issues.push('opening-face-mismatch');
 if(dot(n,out)<1-angle)issues.push('duct-normal-mismatch');
 const end=side==='from'?segment.fromM:segment.toM;if(Math.hypot(...sub(point,end))>eps)issues.push('endpoint-gap');
 const w=dim(duct.wallThickness),shape=spec.section;
 let openingAreaM2,ductAreaM2,extents;
 if(shape==='rectangle'){
  const a=dim(spec.widthM),b=dim(spec.heightM),u=unit(spec.widthAxisM),du=unit(spec.ductWidthAxisM),v=unit(cross(n,u));
  if(Math.abs(dot(u,n))>angle||Math.abs(dot(du,out))>angle)issues.push('invalid-section-frame');
  openingAreaM2=a*b;
  extents=axes.map(e=>Math.abs(dot(e,u))*a/2+Math.abs(dot(e,v))*b/2);
  if(duct.section==='rectangle'){
   const dw=dim(duct.width-2*w),dh=dim(duct.height-2*w);ductAreaM2=dw*dh;
   const align=Math.abs(dot(u,du));
   if(align>=1-angle){if(Math.abs(a-dw)>dimTol||Math.abs(b-dh)>dimTol)issues.push('clear-section-mismatch');}
   else if(align<=angle){if(Math.abs(a-dh)>dimTol||Math.abs(b-dw)>dimTol)issues.push('clear-section-mismatch');}
   else issues.push('rectangle-roll-mismatch');
  }else if(duct.section==='circle'){ductAreaM2=Math.PI*dim(duct.diameter-2*w)**2/4;issues.push('section-shape-mismatch');}
  else throw new TypeError('unsupported duct section');
 }else if(shape==='circle'){
  const a=dim(spec.diameterM);openingAreaM2=Math.PI*a*a/4;extents=axes.map(e=>a/2*Math.sqrt(Math.max(0,1-dot(e,n)**2)));
  if(duct.section==='circle'){const d=dim(duct.diameter-2*w);ductAreaM2=Math.PI*d*d/4;if(Math.abs(a-d)>dimTol)issues.push('clear-section-mismatch');}
  else if(duct.section==='rectangle'){ductAreaM2=dim(duct.width-2*w)*dim(duct.height-2*w);issues.push('section-shape-mismatch');}
  else throw new TypeError('unsupported duct section');
 }else throw new TypeError('unsupported port section');
 let minFaceEdgeClearanceM=null;
 if(candidates.length===1){const k=candidates[0].i;minFaceEdgeClearanceM=Math.min(...local.flatMap((x,i)=>i===k?[]:[x-extents[i],size[i]-x-extents[i]]));if(minFaceEdgeClearanceM< -eps)issues.push('opening-outside-face');}
 return {status:issues.length?'requires-correction':'clear-opening-fit',issues,openingAreaM2,ductAreaM2,minFaceEdgeClearanceM,normalDot:dot(n,out)};
}

/** Compare only individually fitted clear apertures on the same actual equipment face.
 * SAT for rectangles, centre distance for circles, nearest rectangle point for mixed shapes. */
function rejectOverlappingOpenings(output,given,interfaces,objects){
 const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),unit=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);},sub=(a,b)=>a.map((v,i)=>v-b[i]),eps=1e-9;
 const ports=[];
 for(const row of output){
  if(row.status!=='clear-opening-fit')continue;
  const spec=given.get(row.interfaceId+':'+row.side).opening,box=objects.get(row.objectId).geometry,rot=box.rotation*Math.PI/180;
  const axes=[[Math.cos(rot),Math.sin(rot),0],[-Math.sin(rot),Math.cos(rot),0],[0,0,1]],n=unit(spec.normalM),i=axes.findIndex(a=>Math.abs(dot(a,n))>=1-1e-6),sign=Math.sign(dot(axes[i],n));
  const basis=axes.filter((_,k)=>k!==i),point=interfaces.find(c=>c.id===row.interfaceId)[row.side].pointM,center=basis.map(a=>dot(a,point));
  const port={row,face:i+':'+sign,center};
  if(spec.section==='circle')port.radius=spec.diameterM/2;
  else{const u=unit(basis.map(a=>dot(a,spec.widthAxisM)));port.axes=[u,[-u[1],u[0]]];port.half=[spec.widthM/2,spec.heightM/2];}
  ports.push(port);
 }
 const overlap=(a,b)=>{
  const d=sub(b.center,a.center);
  if(a.radius!==undefined&&b.radius!==undefined)return Math.hypot(...d)<a.radius+b.radius-eps;
  if(a.radius!==undefined||b.radius!==undefined){const c=a.radius!==undefined?a:b,r=c===a?b:a,q=sub(c.center,r.center);return Math.hypot(...r.axes.map((u,i)=>Math.max(0,Math.abs(dot(q,u))-r.half[i])))<c.radius-eps;}
  const extent=(r,u)=>r.axes.reduce((sum,v,i)=>sum+Math.abs(dot(v,u))*r.half[i],0);
  return [...a.axes,...b.axes].every(u=>Math.abs(dot(d,u))<extent(a,u)+extent(b,u)-eps);
 };
 for(let i=0;i<ports.length;i++)for(let j=i+1;j<ports.length;j++){
  const a=ports[i],b=ports[j];if(a.row.objectId!==b.row.objectId||a.face!==b.face||!overlap(a,b))continue;
  for(const p of [a,b]){p.row.status='requires-correction';if(!p.row.issues.includes('overlapping-equipment-opening'))p.row.issues.push('overlapping-equipment-opening');}
 }
}

export async function buildSharedTreePortFit(raw){
 checkJSON(raw);raw=structuredClone(raw);plain(raw,['interfaceInput','interfaceInputSHA256','ports'],'port fit input');
 const input=raw.interfaceInput;
 if(await hashJSON(input)!==raw.interfaceInputSHA256)throw new RangeError('stale port fit interface input');
 const result=await buildSharedTreeEquipmentInterfaces(input),p=normalizeBuildingProject(input.loopInput.project);
 const by=new Map(p.bim.elements.map(e=>[e.id,e])),eq=new Map(result.geometry.equipment.map(e=>[e.objectId,e])),given=new Map();
 for(const e of rows(raw.ports,'port records',12)){
  plain(e,['interfaceId','side','objectContextSHA256','ductContextSHA256','opening'],'port record');
  const key=id(e.interfaceId)+':'+e.side;
  if(!['from','to'].includes(e.side)||given.has(key)||!result.geometry.interfaces.some(x=>x.id===e.interfaceId))throw new RangeError('unknown or duplicate port record');
  given.set(key,e);
 }
 const output=[];
 for(const c of result.geometry.interfaces)for(const side of ['from','to']){
  const objectId=side==='from'?c.fromObjectId:c.toObjectId,key=c.id+':'+side,r=given.get(key),s=side==='from'?c.segments[0]:c.segments.at(-1);
  const row={interfaceId:c.id,side,objectId,ductObjectId:s?.objectId??null,status:'blocked-missing-port',issues:[],openingAreaM2:null,ductAreaM2:null,minFaceEdgeClearanceM:null,normalDot:null,source:null};
  if(c.geometryStatus!=='centerline-connected'||!s){output.push({...row,status:'blocked-centerline',issues:['centerline-not-connected']});continue;}
  if(!r){output.push({...row,issues:['explicit-port-opening-missing']});continue;}
  if(r.objectContextSHA256!==eq.get(objectId).objectContextSHA256||r.ductContextSHA256!==s.contextSHA256){output.push({...row,status:'blocked-stale-port',issues:['port-context-mismatch']});continue;}
  try{
   const e=by.get(objectId),l=p.levels.find(v=>v.id===e.levelId),b=p.buildings.find(v=>v.id===l.buildingId),spec=r.opening;
   plain(spec,['section','widthM','heightM','diameterM','normalM','widthAxisM','ductWidthAxisM','source'],'opening');
   const source=text(spec.source,'opening and frame source');
   output.push({...row,...inspectPortFace(e.geometry,[b.x,b.y,l.elevation],c[side].pointM,s,by.get(s.objectId).geometry,side,spec),source});
  }catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;output.push({...row,status:'blocked-invalid-port',issues:[e.message]});}
 }
 rejectOverlappingOpenings(output,given,result.geometry.interfaces,by);
 const fitCount=output.filter(r=>r.status==='clear-opening-fit').length;
 return {schema:'tensorarchitect.shared-tree-port-fit/1',association:{...result.association,portFitInputSHA256:await hashJSON(raw)},rows:output,coverage:{expectedPorts:12,fitCount,blocked:output.filter(r=>r.status.startsWith('blocked-')).length,requiresCorrection:output.filter(r=>r.status==='requires-correction').length},engineeringApproved:false,readyForConstruction:false,limitations:['Clear aperture fit and same-face overlap only; explicit frame evidence, no flange, external envelope, other collisions, leakage or installed equipment approval.']};
}
export async function buildSharedTreePortFitSchedule(raw,receipt){
 checkJSON(receipt);receipt=structuredClone(receipt);const current=await buildSharedTreePortFit(raw);
 if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered port fit receipt');
 const keys=['interfaceId','side','objectId','ductObjectId','status','openingAreaM2','ductAreaM2','minFaceEdgeClearanceM','normalDot','source'];
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 return {rowCount:current.rows.length,csv:csv([['projectSHA256','portFitInputSHA256',...keys,'issues'],...current.rows.map(r=>[current.association.projectSHA256,current.association.portFitInputSHA256,...keys.map(k=>safe(r[k])),r.issues.join('; ')])]),readyForConstruction:false};
}
