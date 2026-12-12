/** Editable, source-bound ceiling coordination plans. Modelspace only, no construction approval. */
import {checkJSON,clone,plain,hashJSON,sha256} from '../production-data.js';
import {measureRoomHorizontalFinishes} from '../interiors/room-horizontal-finishes.js';
import {checkCeilingOpeningEquipment} from './ceiling-opening-equipment.js';
import {exportProductionSheetDXF} from '../production-drawings.js';

const mm=p=>[p[0]*1000,p[1]*1000];
const num=v=>String(Number((v*1000).toFixed(3)));
const tag=(prefix,n)=>prefix+String(n+1).padStart(3,'0');
const key=(space,opening)=>JSON.stringify([space,opening]);

export async function createCeilingPlanDXF(raw){
  checkJSON(raw);const request=clone(raw);
  plain(request,['coordinationInput','expectedCoordinationSHA256'],'ceiling plan request');
  const input=request.coordinationInput,review=await checkCeilingOpeningEquipment(input),coordinationSHA256=await hashJSON(review);
  if(request.expectedCoordinationSHA256!==coordinationSHA256)throw new RangeError('stale or unbound ceiling coordination report');
  const finish=await measureRoomHorizontalFinishes(input.project,input.finishOptions);
  const checks=new Map(review.checks.map(c=>[key(c.spaceId,c.openingId),c]));
  const levels=new Map();for(const r of finish.rooms){if(!levels.has(r.levelId))levels.set(r.levelId,[]);levels.get(r.levelId).push(r);}
  const files=[],plans=[];
  for(const [levelId,rooms] of levels){
    const sheet={primitives:[]},groups=[],notes=[];let xmax=-Infinity,ymax=-Infinity;
    const line=(a,b,layer)=>{sheet.primitives.push({type:'line',a:mm(a),b:mm(b),layer});xmax=Math.max(xmax,a[0],b[0]);ymax=Math.max(ymax,a[1],b[1]);};
    const label=(value,at,size=100,layer='TEXT')=>sheet.primitives.push({type:'text',value,at:mm(at),size,layer});
    const outline=(vertices,layer,refs)=>{const first=sheet.primitives.length+1;vertices.forEach((p,i)=>line(p,vertices[(i+1)%vertices.length],layer));groups.push({...refs,layer:'TA_'+layer,firstEntityOrdinal:first,entityCount:vertices.length,verticesM:vertices});};
    const marker=(name,v,w,d)=>label(name,[v[0]+Math.min(w*.05,.05),v[1]+Math.min(d*.05,.05)],Math.min(80,w*80,d*80));
    let holeIndex=0;
    for(const [i,r] of rooms.entries()){
      const ceiling=r.ceiling,roomTag=tag('R',i),v=ceiling.outerVertices;
      outline(v,'GEOMETRY',{kind:'room',spaceId:r.spaceId,tag:roomTag});
      marker(roomTag,v[0],v[1][0]-v[0][0],v[3][1]-v[0][1]);
      notes.push(roomTag+' SPACE '+r.spaceId+'  CEILING Z='+num(ceiling.elevationM)+' mm  NET AREA='+ceiling.netAreaM2.toFixed(3)+' m2  '+r.heightStatus);
      for(const h of ceiling.exclusions){
        const t=tag('O',holeIndex++),c=checks.get(key(r.spaceId,h.id)),status=c?.status??'unmatched-opening';
        outline(h.vertices,'TABLE',{kind:'opening',spaceId:r.spaceId,openingId:h.id,tag:t,status});
        marker(t,h.vertices[0],h.width,h.depth);
        notes.push(t+' '+roomTag+' OPENING '+h.id+'  '+num(h.width)+' x '+num(h.depth)+' mm  '+status);
        if(c){
          outline(c.equipmentWorldFootprint,'SYSTEM',{kind:'equipment',spaceId:r.spaceId,openingId:h.id,equipmentId:c.equipmentId,systemId:c.systemId,tag:t,status});
          const g=c.edgeGapsM;notes.push('  '+t+' EQUIPMENT '+c.equipmentId+' SYSTEM '+c.systemId+'  GAP L/R/B/T '+[g.left,g.right,g.bottom,g.top].map(num).join('/')+' mm  REQUIRED '+num(c.requiredEdgeGapM)+' mm');
          notes.push('  '+t+' BELOW/ABOVE CEILING '+num(c.belowPlaneM)+'/'+num(c.abovePlaneM)+' mm');
        }
      }
    }
    const summary=['CEILING COORDINATION - REVIEW ONLY','LEVEL '+levelId+'  PROJECT '+review.projectId+'  REV '+review.projectRevision,'MODELSPACE 1:1 mm; world XY projection, CAD Z=0; elevation in notes/manifest','GEOMETRY: room / TABLE: opening / SYSTEM: equipment outer envelope','Dimensions in notes are rounded display values, not associative dimensions',...notes];
    summary.forEach((s,i)=>label(s,[xmax+.5,ymax-i*.24],100,'NOTE'));
    const name='ceiling-plan-'+String(plans.length+1).padStart(3,'0')+'.dxf',content=exportProductionSheetDXF(sheet),digest=await sha256(content);
    files.push({name,mime:'application/dxf',content,sha256:digest});
    plans.push({name,sha256:digest,levelId,groups,entityCount:sheet.primitives.length,coordinateBasis:'world XY in mm; DXF Z=0; original plane Z in verticesM'});
  }
  return {files,manifest:{projectId:review.projectId,projectRevision:review.projectRevision,projectSHA256:review.projectSHA256,inputsSHA256:review.inputsSHA256,coordinationSHA256,units:'mm',plans,unmatchedOpenings:review.unmatchedOpenings,unselectedBaseSpaces:review.unselectedBaseSpaces,scopeClear:review.scopeClear,engineeringApproved:false,readyForConstruction:false,scope:'Selected zero-thickness rectangular ceiling plans and explicit mechanical envelope projections. Not installation sections, associative dimensions, physical construction details, native DWG, printed sheets or professional approval.'}};
}
