/** Measured wall substrate elevations; one selected room-facing interval per DXF. */
import {exportProductionSheetDXF} from '../production-drawings.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(b));
const point=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
export function buildFinishWallElevations(result,schedule){
  need(['projectId','projectRevision','projectSHA256','optionsSHA256'].every(k=>result[k]===schedule[k]),'Wall elevation revision mismatch');
  const faces=[],files=[],used=new Set(),seen=new Set();
  for(const pair of result.results)for(const measurement of pair.measurements){
    need(measurement.rooms.length===1,'Expected single measured room');
    const w=measurement.rooms[0].wall;
    need(w.levelId===pair.levelId&&!seen.has(w.spaceId),'Duplicate or wrong-level wall room');seen.add(w.spaceId);
    for(const d of w.details){
      const ends=d.worldEndpoints;
      need(Array.isArray(ends)&&ends.length===2&&ends.every(point),'Invalid wall endpoints');
      const [origin,end]=ends,dx=end[0]-origin[0],dy=end[1]-origin[1],length=Math.hypot(dx,dy);
      need(length>0&&Math.abs(end[2]-origin[2])<=1e-7&&near(length,d.hostToM-d.hostFromM),'Invalid wall face interval');
      const u=[dx/length,dy/length],refs={levelId:w.levelId,spaceId:w.spaceId,wallId:d.wallId,side:d.side,edge:d.edge};
      const roleRow=role=>{
        const rows=schedule.rows.filter(r=>r.levelId===refs.levelId&&r.spaceId===refs.spaceId&&r.wallId===refs.wallId&&r.side===refs.side&&r.edge===refs.edge&&r.role===role);
        need(rows.length===1&&rows[0].unit==='m2'&&!used.has(rows[0].index),'Missing or duplicate wall elevation schedule row');
        used.add(rows[0].index);return rows[0];
      };
      const rows=['wall','skirting','reveal'].map(roleRow),primitives=[],patches=[],sums={wall:0,skirting:0};
      for(const p of d.patches){
        if(p.role==='reveal')continue;
        need(Object.hasOwn(sums,p.role)&&p.wallId===d.wallId&&Array.isArray(p.vertices)&&p.vertices.length>=3&&p.vertices.every(point),'Invalid wall patch');
        const local=p.vertices.map(v=>{
          const x=v[0]-origin[0],y=v[1]-origin[1],s=x*u[0]+y*u[1];
          need(Math.abs(-x*u[1]+y*u[0])<=1e-7&&s>=-1e-7&&s<=length+1e-7,'Patch outside measured face plane');
          return [s,v[2]-origin[2]];
        });
        const [x,y]=local[0],area=Math.abs(local.reduce((n,a,i)=>{const b=local[(i+1)%local.length];return n+(a[0]-x)*(b[1]-y)-(b[0]-x)*(a[1]-y);},0))/2;
        need(area>0&&near(area,p.areaM2),'Wall patch area mismatch');sums[p.role]+=area;
        const firstEntityOrdinal=primitives.length+1,layer=p.role==='wall'?'GEOMETRY':'TABLE';
        local.forEach((a,i)=>primitives.push({type:'line',layer,a:a.map(v=>v*1000),b:local[(i+1)%local.length].map(v=>v*1000)}));
        patches.push({role:p.role,scheduleRowIndex:rows.find(r=>r.role===p.role).index,firstEntityOrdinal,layer:'TA_'+layer,areaM2:area,worldVerticesM:p.vertices.map(v=>v.slice()),localVerticesM:local,source:p.source});
      }
      const deduction=d.openings.reduce((n,o)=>n+o.areaM2,0);
      need(near(deduction,d.openingDeductionM2)&&near(sums.wall+sums.skirting,d.netFaceM2)&&near(d.grossFaceM2-deduction,d.netFaceM2),'Wall elevation area mismatch');
      for(const row of rows){
        const measured=row.role==='reveal'?d.patches.filter(p=>p.role==='reveal').reduce((n,p)=>n+p.areaM2,0):sums[row.role];
        need(near(row.areaM2,measured),'Wall elevation schedule area mismatch');
      }
      const band=d.finishBandM;
      need(Array.isArray(band)&&band.length===2&&band.every(Number.isFinite)&&band[1]>band[0]&&near((band[1]-band[0])*length,d.grossFaceM2),'Invalid measured finish band');
      const dimensions=[],openingIds=new Set();let heightLane=-.25;
      // Separate dimension lanes outside the face. Labels are millimetres, not installed frame sizes.
      const dimension=(opening,axis,a,b,lane)=>{
        const lengthM=Math.hypot(b[0]-a[0],b[1]-a[1]);
        const p=axis==='width'?[a[0],lane]:[lane,a[1]],q=axis==='width'?[b[0],lane]:[lane,b[1]];
        const firstEntityOrdinal=primitives.length+1;
        for(const [v,w] of [[a,p],[b,q],[p,q]])primitives.push({type:'line',layer:'SYSTEM',a:v.map(x=>x*1000),b:w.map(x=>x*1000)});
        const label=opening.openingId+' '+axis.toUpperCase()+' '+Number((lengthM*1000).toFixed(3))+' mm';
        primitives.push({type:'text',layer:'SYSTEM',value:label,at:axis==='width'?[p[0]*1000,lane*1000+30]:[lane*1000-80*label.length,((p[1]+q[1])/2)*1000],size:60});
        dimensions.push({openingId:opening.openingId,axis,scheduleRowIndex:rows[0].index,localEndpointsM:[a,b],lengthM,firstEntityOrdinal,entityCount:4,label});
        return label;
      };
      for(const o of d.openings){
        need(typeof o.openingId==='string'&&!openingIds.has(o.openingId),'Invalid or duplicate wall opening');openingIds.add(o.openingId);
        if(o.areaM2===0){need(o.localBoundsM===null,'Unexpected outside-band opening bounds');continue;}
        need(rows[0].sourceObjectIds.includes(o.openingId),'Unbound wall opening');
        const bounds=o.localBoundsM;
        need(bounds&&[bounds.s,bounds.z].every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&v[1]>v[0]),'Missing measured opening bounds');
        const [a,b]=bounds.s,[c,e]=bounds.z;
        need(a>=-1e-7&&b<=length+1e-7&&c>=band[0]-1e-7&&e<=band[1]+1e-7&&near((b-a)*(e-c),o.areaM2),'Opening bounds mismatch');
        const slot=dimensions.length/2;
        dimension(o,'width',[a,e],[b,e],band[1]+.25*(slot+1));
        const heightLabel=dimension(o,'height',[a,c],[a,e],heightLane);
        heightLane-=.25+.08*heightLabel.length;
      }
      const notes=['MEASURED WALL SUBSTRATE - REVIEW ONLY',refs.levelId+' / '+refs.spaceId+' / '+refs.wallId+' / '+refs.side,'LOCAL S,Z 1:1 mm; world transform in index','NET '+d.netFaceM2.toFixed(3)+' m2 / OPENING '+deduction.toFixed(3)+' m2','REVEAL DEVELOPMENT NOT DRAWN'];
      notes.forEach((value,i)=>primitives.push({type:'text',layer:'NOTE',value,at:[(length+.2)*1000,-i*150],size:80}));
      const name='finish-wall-elevation-'+String(faces.length+1).padStart(3,'0')+'.dxf';
      files.push({name,content:exportProductionSheetDXF({primitives})});
      faces.push({...refs,name,originWorldM:origin.slice(),axisWorldXY:u,lengthM:length,grossFaceM2:d.grossFaceM2,openingDeductionM2:deduction,netFaceM2:d.netFaceM2,openings:d.openings.map(o=>({...o})),rows:rows.map(r=>({index:r.index,role:r.role,areaM2:r.areaM2,sourceObjectIds:r.sourceObjectIds,measurementSource:r.measurementSource,priceStatus:r.priceStatus,amount:r.amount,drawn:r.role!=='reveal'})),patches,dimensions,entityCount:primitives.length});
    }
  }
  need(seen.size===schedule.selectedRooms.length&&schedule.selectedRooms.every(id=>seen.has(id)),'Wall elevation room coverage mismatch');
  need(schedule.rows.filter(r=>['wall','skirting','reveal'].includes(r.role)).every(r=>used.has(r.index)),'Unmapped wall schedule row');
  const index={schema:'reviewed-finish-wall-elevations/v1',projectId:schedule.projectId,projectRevision:schedule.projectRevision,projectSHA256:schedule.projectSHA256,optionsSHA256:schedule.optionsSHA256,sourceBindingsSHA256:schedule.sourceBindingsSHA256,worldUnits:'m',drawingUnits:'mm',faces,engineeringApproved:false,readyForConstruction:false,scope:'Selected measured wall and skirting substrates only; opening deductions and clipped opening dimensions indexed, reveal development not drawn; no material specification, installed thickness, detail, print or whole-building coverage inferred.'};
  return {index,files:[...files,{name:'finish-wall-elevations.json',content:JSON.stringify(index,null,2)+'\n'}]};
}

/** Develop the already allocated reveal substrate patches, without inferring
 * frame depth, finishes or construction details. One local sheet per patch. */
export function buildFinishRevealDevelopments(result,schedule){
  need(['projectId','projectRevision','projectSHA256','optionsSHA256'].every(k=>result[k]===schedule[k]),'Reveal development revision mismatch');
  const files=[],patches=[],used=new Set(),seen=new Set();
  const dot=(a,b)=>a.reduce((n,v,i)=>n+v*b[i],0);
  for(const pair of result.results)for(const measurement of pair.measurements){
    need(measurement.rooms.length===1,'Expected single measured room');
    const w=measurement.rooms[0].wall;
    need(w.levelId===pair.levelId&&!seen.has(w.spaceId),'Duplicate or wrong-level reveal room');seen.add(w.spaceId);
    for(const d of w.details){
      const refs={levelId:w.levelId,spaceId:w.spaceId,wallId:d.wallId,side:d.side,edge:d.edge};
      const rows=schedule.rows.filter(r=>r.role==='reveal'&&Object.keys(refs).every(k=>r[k]===refs[k]));
      need(rows.length===1&&rows[0].unit==='m2'&&!used.has(rows[0].index),'Missing or duplicate reveal schedule row');
      const row=rows[0];used.add(row.index);
      const ends=d.worldEndpoints;
      need(Array.isArray(ends)&&ends.length===2&&ends.every(point),'Invalid reveal wall endpoints');
      const dx=ends[1][0]-ends[0][0],dy=ends[1][1]-ends[0][1],length=Math.hypot(dx,dy);
      need(length>0&&near(length,d.hostToM-d.hostFromM)&&Math.abs(ends[0][2]-ends[1][2])<=1e-7,'Invalid reveal wall interval');
      const u=[dx/length,dy/length,0],n=[-u[1],u[0],0],z=[0,0,1];
      let sum=0;
      for(const p of d.patches.filter(p=>p.role==='reveal')){
        const vertical=['start','end'].includes(p.edge);
        need((vertical||['head','sill'].includes(p.edge))&&p.wallId===d.wallId&&typeof p.openingId==='string'&&d.openings.some(o=>o.openingId===p.openingId)&&row.sourceObjectIds.includes(p.openingId),'Unbound reveal opening or edge');
        need(Array.isArray(p.vertices)&&p.vertices.length>=3&&p.vertices.every(point),'Invalid reveal patch vertices');
        const origin=p.vertices[0].slice(),a=vertical?n:u,b=vertical?z:n,normal=vertical?u:z;
        const local=p.vertices.map(v=>{
          const q=v.map((x,i)=>x-origin[i]);
          need(Math.abs(dot(q,normal))<=1e-7,'Non-planar reveal patch');
          return [dot(q,a),dot(q,b)];
        });
        const area=Math.abs(local.reduce((s,v,i)=>{const next=local[(i+1)%local.length];return s+v[0]*next[1]-next[0]*v[1];},0))/2;
        need(area>0&&near(area,p.areaM2),'Reveal patch area mismatch');sum+=area;
        const primitives=local.map((v,i)=>({type:'line',layer:'GEOMETRY',a:v.map(x=>x*1000),b:local[(i+1)%local.length].map(x=>x*1000)}));
        ['MEASURED REVEAL SUBSTRATE - REVIEW ONLY',refs.levelId+' / '+refs.spaceId+' / '+refs.wallId,p.openingId+' / '+p.edge,'LOCAL A,B 1:1 mm; world transform in index','AREA '+area.toFixed(3)+' m2; NO INSTALLED DETAIL'].forEach((value,i)=>primitives.push({type:'text',layer:'NOTE',value,at:[(Math.max(...local.map(v=>v[0]))+.2)*1000,-i*150],size:80}));
        const name='finish-reveal-development-'+String(patches.length+1).padStart(3,'0')+'.dxf';
        files.push({name,content:exportProductionSheetDXF({primitives})});
        patches.push({...refs,name,openingId:p.openingId,openingEdge:p.edge,areaM2:area,scheduleRowIndex:row.index,sourceObjectIds:row.sourceObjectIds,priceStatus:row.priceStatus,source:p.source,originWorldM:origin,axisAWorld:a,axisBWorld:b,worldVerticesM:p.vertices.map(v=>v.slice()),localVerticesM:local});
      }
      need(near(sum,row.areaM2),'Reveal development schedule area mismatch');
    }
  }
  need(seen.size===schedule.selectedRooms.length&&schedule.selectedRooms.every(id=>seen.has(id)),'Reveal development room coverage mismatch');
  need(schedule.rows.filter(r=>r.role==='reveal').every(r=>used.has(r.index)),'Unmapped reveal schedule row');
  const index={schema:'reviewed-finish-reveal-developments/v1',projectId:schedule.projectId,projectRevision:schedule.projectRevision,projectSHA256:schedule.projectSHA256,optionsSHA256:schedule.optionsSHA256,sourceBindingsSHA256:schedule.sourceBindingsSHA256,worldUnits:'m',drawingUnits:'mm',patches,engineeringApproved:false,readyForConstruction:false,scope:'Explicitly allocated measured reveal substrate patches only; no frame, installed finish, detail, print or whole-building coverage inferred.'};
  return {index,files:[...files,{name:'finish-reveal-developments.json',content:JSON.stringify(index,null,2)+'\n'}]};
}
