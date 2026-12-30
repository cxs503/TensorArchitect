/** Orthographic review views of explicitly reserved boxes and selected native
 * segment centrelines; these are not projected service envelopes. */
import {exportProductionSheetDXF} from '../production-drawings.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
export function buildCeilingMaintenanceViews(report){
  need(report?.units==='m'&&report.completeAccessVerified===false&&report.engineeringApproved===false&&report.readyForConstruction===false&&Array.isArray(report.checks)&&report.checks.length>0,'Maintenance review report required');
  const valid=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
  const views=[],files=[];
  for(const [i,c] of report.checks.entries()){
    const lo=c.zoneWorldMinM,hi=c.zoneWorldMaxM,a=c.segmentWorldStartM,b=c.segmentWorldEndM;
    need([lo,hi,a,b].every(valid)&&hi.every((x,j)=>x>lo[j])&&typeof c.status==='string'&&c.zone.hostId===report.location.objectId,'Invalid maintenance view geometry or host');
    for(const [view,axes] of [['XY',[0,1]],['XZ',[0,2]],['YZ',[1,2]]]){
      const mm=p=>axes.map(j=>p[j]*1000),l=mm(lo),h=mm(hi),start=mm(a),end=mm(b);
      const corners=[l,[h[0],l[1]],h,[l[0],h[1]]],primitives=[];
      corners.forEach((p,j)=>primitives.push({type:'line',layer:'GEOMETRY',a:p,b:corners[(j+1)%4]}));
      const point=Math.hypot(start[0]-end[0],start[1]-end[1])<1e-6;
      if(point)primitives.push({type:'circle',layer:'SYSTEM',center:start,radius:10});
      else primitives.push({type:'line',layer:'SYSTEM',a:start,b:end});
      const x=Math.max(h[0],start[0],end[0])+100,y=Math.max(h[1],start[1],end[1]);
      const notes=['MAINTENANCE REVIEW ONLY - '+view+' WORLD 1:1 mm','RESERVED BOX '+c.zone.id+' / HOST '+c.zone.hostId,'SELECTED CENTRELINE '+c.segmentId+' / LEVEL '+c.segmentLevelId,'3D CHECK '+c.status,'NO PROJECTED ENVELOPE OR ACCESS CERTIFICATION',...(point?['POINT SYMBOL - 10 mm radius, NOT PHYSICAL SIZE']:[])];
      notes.forEach((value,j)=>primitives.push({type:'text',layer:'NOTE',at:[x,y-j*80],size:50,value}));
      const name='ceiling-maintenance-'+String(i+1).padStart(3,'0')+'-'+view.toLowerCase()+'.dxf';
      files.push({name,mime:'application/dxf',content:exportProductionSheetDXF({primitives})});
      views.push({name,view,axes,zoneId:c.zone.id,hostId:c.zone.hostId,zoneLevelId:c.zone.levelId,segmentId:c.segmentId,segmentLevelId:c.segmentLevelId,status:c.status,zoneMinMm:l,zoneMaxMm:h,centrelineStartMm:start,centrelineEndMm:end,projectedPoint:point,zoneWorldMinM:[...lo],zoneWorldMaxM:[...hi],segmentWorldStartM:[...a],segmentWorldEndM:[...b],entityCount:primitives.length});
    }
  }
  return {index:{schema:'ceiling-maintenance-views/v1',projectId:report.projectId,projectRevision:report.projectRevision,projectSHA256:report.projectSHA256,maintenanceInputsSHA256:report.maintenanceInputsSHA256,locatorSHA256:report.locatorSHA256,worldUnits:'m',drawingUnits:'mm',views,completeAccessVerified:false,engineeringApproved:false,readyForConstruction:false,scope:'Orthographic reserved-box and centreline views of the original 3D checks only; projection is not an interference decision or service envelope.'},files};
}
