/** Explicit vertical cylindrical suspension candidates from equipment top to slab soffit.
 * Geometry and nominal quantities only; not a structural/anchor design. */
import {checkJSON,clone,plain,rows,unique,id,text,finite,hashJSON,sha256} from '../production-data.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
const EPS=1e-8,LIMIT=10000;
const live=e=>['new','existing'].includes(e?.phase);
const vec=(v,n,label)=>{if(!Array.isArray(v)||v.length!==n)throw new TypeError(label+' dimensions');return v.map(x=>finite(x,label,-LIMIT,LIMIT));};
const index=(a,label,max)=>{a=rows(a,label,max);unique(a.map(e=>id(e?.id,label)),label);return new Map(a.map(e=>[e.id,e]));};
const add=(a,b)=>a.map((x,i)=>x+b[i]);
function rect(profile,label){
  if(!Array.isArray(profile)||profile.length!==4)throw new RangeError(label+' requires four corners');
  const points=profile.map(p=>vec(p,2,label)),min=[0,1].map(i=>Math.min(...points.map(p=>p[i]))),max=[0,1].map(i=>Math.max(...points.map(p=>p[i])));
  if(max.some((x,i)=>x-min[i]<=EPS))throw new RangeError(label+' degenerate');
  unique(points.map(p=>JSON.stringify(p)),label);
  for(let i=0;i<4;i++){const p=points[i],q=points[(i+1)%4];if(p.some((x,j)=>x!==min[j]&&x!==max[j])||(p[0]===q[0])===(p[1]===q[1]))throw new RangeError(label+' must be an ordered axis-aligned rectangle');}
  return {min,max};
}
const shifted=(r,o)=>({min:add(r.min,o),max:add(r.max,o)});
const edge=(p,r)=>Math.min(...r.min.map((x,i)=>p[i]-x),...r.max.map((x,i)=>x-p[i]));
const distance=(p,r)=>Math.hypot(...p.map((x,i)=>Math.max(r.min[i]-x,x-r.max[i],0)));
const corners=r=>[[r.min[0],r.min[1]],[r.max[0],r.min[1]],r.max,[r.min[0],r.max[1]]];
const status=(margin,required)=>margin < -EPS?'geometry-conflict':margin<=EPS?'boundary-review':margin-required<=EPS?'clearance-review':'clear-for-declared-geometry';
const bounds=p=>({min:[0,1].map(i=>Math.min(...p.map(v=>v[i]))),max:[0,1].map(i=>Math.max(...p.map(v=>v[i])))});
const mm=p=>p.map(x=>x*1000),num=x=>String(Number((x*1000).toFixed(3)));
export async function createEquipmentSuspensionGeometry(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','equipmentId','slabId','geometrySource','requiredClearanceM','clearanceSource','rods'],'suspension input');
  const p=input.project;if(p?.format!=='tensorarchitect-building'||p.schemaVersion!==2||p.units!=='m')throw new RangeError('normalized metric BIM required');
  const projectId=id(p.id,'project ID'),projectRevision=finite(p.revision,'revision',0,Number.MAX_SAFE_INTEGER);if(!Number.isInteger(projectRevision))throw new RangeError('invalid revision');
  const projectSHA256=await hashJSON(p);if(projectSHA256!==input.expectedProjectSHA256)throw new RangeError('stale project SHA256');
  const buildings=index(p.buildings,'buildings',100),levels=index(p.levels,'levels',100),elements=index(p.bim?.elements,'elements',3600),systems=index(p.bim?.systems,'systems',1000);
  const e=elements.get(id(input.equipmentId,'equipment ID')),s=elements.get(id(input.slabId,'slab ID')),g=e?.geometry,h=s?.geometry;
  if(!live(e)||e.category!=='equipment'||g?.kind!=='box'||systems.get(e.systemId)?.discipline!=='mechanical'||!live(s)||s.category!=='slab'||h?.kind!=='extrusion')throw new RangeError('live mechanical box and slab extrusion required');
  const el=levels.get(e.levelId),sl=levels.get(s.levelId),b=buildings.get(el?.buildingId);if(!el||!sl||!b||sl.buildingId!==el.buildingId)throw new RangeError('same building with explicit levels required');
  const o=vec([b.x,b.y],2,'building origin'),elevation=finite(el.elevation,'equipment level elevation',-LIMIT,LIMIT),slabElevation=finite(sl.elevation,'slab level elevation',-LIMIT,LIMIT);
  const [x,y,z]=vec([g.x,g.y,g.z],3,'equipment origin'),[w,d,height]=['width','depth','height'].map(k=>finite(g[k],'equipment '+k,1e-6,100));
  const angle=finite(g.rotation,'rotation',-360,360);if(angle%90!==0)throw new RangeError('exact cardinal equipment rotation required');
  const q=((angle/90)%4+4)%4,world=(u,v)=>add(add(o,[x,y]),[[u,v],[-v,u],[-u,-v],[v,-u]][q]);
  const equipmentXY=bounds([[0,0],[w,0],[w,d],[0,d]].map(([u,v])=>world(u,v))),equipmentBottomM=elevation+z,equipmentTopM=equipmentBottomM+height;
  const slabBottomM=slabElevation+finite(h.z,'slab z',-LIMIT,LIMIT),slabTopM=slabBottomM+finite(h.height,'slab thickness',1e-6,100),lengthM=slabBottomM-equipmentTopM;
  if(lengthM<=EPS)throw new RangeError('slab soffit must be strictly above equipment top');
  const slabXY=shifted(rect(h.profile,'slab outer'),o),holes=rows(h.holes,'slab holes',32).map((v,i)=>shifted(rect(v,'hole '+i),o));
  for(let i=0;i<holes.length;i++){const a=holes[i];if(corners(a).some(p=>edge(p,slabXY)<=EPS))throw new RangeError('hole must be strictly inside slab');for(let j=0;j<i;j++){const b=holes[j];if(a.min.every((x,k)=>x<=b.max[k]+EPS&&a.max[k]>=b.min[k]-EPS))throw new RangeError('touching or overlapping slab holes');}}
  const geometrySource=text(input.geometrySource,'geometry source'),clearanceSource=text(input.clearanceSource,'clearance source'),requiredClearanceM=finite(input.requiredClearanceM,'declared clearance',0,10),specs=rows(input.rods,'rods',32);
  if(!specs.length)throw new RangeError('explicit suspension rods required');unique(specs.map(r=>id(r?.id,'rod ID')),'rod IDs');
  const rods=specs.map(r=>{
    plain(r,['id','topFaceLocalXYM','diameterM','source'],'rod');const uv=vec(r.topFaceLocalXYM,2,'top face attachment'),diameterM=finite(r.diameterM,'nominal diameter',2e-6,1),radius=diameterM/2,source=text(r.source,'rod source'),xy=world(...uv);
    const equipmentMarginM=Math.min(uv[0],w-uv[0],uv[1],d-uv[1])-radius,slabEdgeMarginM=edge(xy,slabXY)-radius,holeMarginsM=holes.map(a=>distance(xy,a)-radius);
    const minimumMarginM=Math.min(equipmentMarginM,slabEdgeMarginM,...holeMarginsM);
    return {id:r.id,source,diameterM,topFaceLocalXYM:uv,startWorldM:[...xy,equipmentTopM],endWorldM:[...xy,slabBottomM],lengthM,nominalCylinderVolumeM3:Math.PI*radius*radius*lengthM,equipmentMarginM,slabEdgeMarginM,holeMarginsM,minimumMarginM,status:status(minimumMarginM,requiredClearanceM)};
  });
  const pairs=[];for(let i=0;i<rods.length;i++)for(let j=0;j<i;j++){const a=rods[i],b=rods[j],distanceM=Math.hypot(a.startWorldM[0]-b.startWorldM[0],a.startWorldM[1]-b.startWorldM[1]);if(distanceM<=EPS)throw new RangeError('duplicate rod centre');const marginM=distanceM-(a.diameterM+b.diameterM)/2;pairs.push({rodIds:[b.id,a.id],marginM,status:status(marginM,requiredClearanceM)});}
  const scopeClear=rods.every(r=>r.status==='clear-for-declared-geometry')&&pairs.every(r=>r.status==='clear-for-declared-geometry');
  const files=[],views=[];
  for(const view of ['XY','XZ','YZ']){
    const sheet={primitives:[]},rodEntities=[],line=(a,b,layer)=>sheet.primitives.push({type:'line',a:mm(a),b:mm(b),layer}),outline=(r,layer)=>{const v=corners(r);v.forEach((p,i)=>line(p,v[(i+1)%4],layer));};
    let xmax,ymax;
    if(view==='XY'){outline(slabXY,'FRAME');holes.forEach(h=>outline(h,'TABLE'));outline(equipmentXY,'GEOMETRY');xmax=Math.max(slabXY.max[0],equipmentXY.max[0],...rods.map(r=>r.startWorldM[0]+r.diameterM/2));ymax=Math.max(slabXY.max[1],equipmentXY.max[1]);for(const r of rods){const firstEntityOrdinal=sheet.primitives.length+1;sheet.primitives.push({type:'circle',center:mm(r.startWorldM.slice(0,2)),radius:r.diameterM*500,layer:'SYSTEM'});rodEntities.push({rodId:r.id,firstEntityOrdinal,entityCount:1});}}
    else{const i=view==='XZ'?0:1;outline({min:[equipmentXY.min[i],equipmentBottomM],max:[equipmentXY.max[i],equipmentTopM]},'GEOMETRY');line([slabXY.min[i],slabBottomM],[slabXY.max[i],slabBottomM],'FRAME');xmax=Math.max(slabXY.max[i],equipmentXY.max[i],...rods.map(r=>r.startWorldM[i]+r.diameterM/2));ymax=slabBottomM;for(const r of rods){const firstEntityOrdinal=sheet.primitives.length+1,v=r.startWorldM[i],a=r.diameterM/2;outline({min:[v-a,equipmentTopM],max:[v+a,slabBottomM]},'SYSTEM');rodEntities.push({rodId:r.id,firstEntityOrdinal,entityCount:4});}}
    const notes=['SUSPENSION GEOMETRY - REVIEW ONLY',view+' world coordinates, 1:1 mm; projected envelopes, not a connection detail','PROJECT '+projectId+' REV '+projectRevision+' EQUIPMENT '+e.id+' SLAB '+s.id,'Slab soffit '+num(slabBottomM)+' mm; declared clearance '+num(requiredClearanceM)+' mm; '+(scopeClear?'selected geometry clear':'review required'),...rods.map(r=>r.id+' diameter '+num(r.diameterM)+' length '+num(r.lengthM)+' margin '+num(r.minimumMarginM)+' mm '+r.status),...pairs.map(r=>r.rodIds.join('/')+' gap '+num(r.marginM)+' mm '+r.status)];
    notes.forEach((value,i)=>sheet.primitives.push({type:'text',value,at:mm([xmax+.5,ymax-i*.22]),size:100,layer:'NOTE'}));
    const name='suspension-'+view.toLowerCase()+'.dxf',content=exportProductionSheetDXF(sheet),digest=await sha256(content);files.push({name,mime:'application/dxf',content,sha256:digest});views.push({name,view,sha256:digest,rodEntities,entityCount:sheet.primitives.length,coordinateBasis:'world '+view+' projected into CAD XY in mm; CAD Z=0'});
  }
  return {projectId,projectRevision,projectSHA256,inputsSHA256:await hashJSON(input),buildingId:b.id,equipmentId:e.id,slabId:s.id,equipmentLevelId:el.id,slabLevelId:sl.id,geometrySource,clearanceSource,requiredClearanceM,units:'m',toleranceM:EPS,equipmentXY,equipmentBottomM,equipmentTopM,slabXY,slabBottomM,slabTopM,holes,rods,pairs,totalNominalLengthM:rods.reduce((a,r)=>a+r.lengthM,0),totalNominalCylinderVolumeM3:rods.reduce((a,r)=>a+r.nominalCylinderVolumeM3,0),scopeClear,engineeringApproved:false,readyForConstruction:false,files,views,scope:'Selected nominal vertical rods between equipment top and rectangular slab soffit; projected DXFs and solid-cylinder quantities exclude embedment, fasteners, connections, support load capacity, code compliance, obstacle/service interference and whole-model coverage. No installation or structural approval.'};
}
