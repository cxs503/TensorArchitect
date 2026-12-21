/** Candidate host-wall review sheets from the actual finish takeoff.
 * Existing A3 production writer, metres in source diagrams, mm on paper.
 * Partition edges are computational cells, not specified joints or finishes.
 */
import {createProductionSheets,productionSheetFiles} from '../production-drawings.js';
const need=(v,m)=>{if(!v)throw new RangeError('Finish sheets: '+m);};
const one=(items,id)=>{const found=items.filter(x=>x.id===id);need(found.length===1,'missing or duplicate '+id);return found[0];};
const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
const eq=(a,b)=>Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(a),Math.abs(b));
const line=(a,b)=>({a,b});
function ring(p){return p.map((a,i)=>line(a,p[(i+1)%p.length]));}
function rect(u,z,w,h){return ring([[u,z],[u+w,z],[u+w,z+h],[u,z+h]]);}
function distinct(lines){
  const seen=new Set();return lines.filter(({a,b})=>{
    if(dist(a,b)<1e-9)return false;
    const key=[JSON.stringify(a),JSON.stringify(b)].sort().join('|');
    if(seen.has(key))return false;seen.add(key);return true;
  });
}
export function createWindowFinishSheets(revision,project,side,inputSHA256){
  need(['before','after'].includes(side)&&/^[0-9a-f]{64}$/.test(inputSHA256),'revision side or input digest');
  const row=revision[side],f=row.finish,a=project.bim.authoring;
  need(revision.candidateOnly===true&&revision.engineeringApproved===false&&revision.readyForConstruction===false&&
    project.id===revision.projectId&&f.projectId===project.id&&f.projectRevision===project.revision&&
    f.sourceProjectKey===row.projectSHA256&&f.wallId===revision.wallId&&f.levelId===revision.levelId,'foreign or approved result');
  const w=one(a.walls,revision.wallId),level=one(project.levels,revision.levelId),building=one(project.buildings,level.buildingId);
  const n0=one(a.nodes,w.startNodeId),n1=one(a.nodes,w.endNodeId),opening=one(a.openings,revision.openingId);
  need(w.levelId===level.id&&n0.buildingId===building.id&&n1.buildingId===building.id&&opening.wallId===w.id&&opening.kind==='window','host association');
  const L=dist([n0.x,n0.y],[n1.x,n1.y]),origin=[building.x+n0.x,building.y+n0.y,level.elevation],
    u=[(n1.x-n0.x)/L,(n1.y-n0.y)/L,0],normal=[-u[1],u[0],0],face=(f.side==='left'?1:-1)*w.thickness/2;
  need(L>0&&origin.every(Number.isFinite)&&['left','right'].includes(f.side)&&Number.isFinite(face)&&Number.isFinite(w.height),'invalid host frame');
  const projectPoint=p=>{
    need(Array.isArray(p)&&p.length===3&&p.every(Number.isFinite),'invalid world vertex');
    const d=p.map((v,i)=>v-origin[i]);return [d[0]*u[0]+d[1]*u[1],d[2],d[0]*normal[0]+d[1]*normal[1]];
  };
  const hosted=a.openings.filter(o=>o.wallId===w.id);
  const dims=[{a:[0,0],b:[L,0],offset:-.35},
    {a:[opening.offset,opening.sill],b:[opening.offset+opening.width,opening.sill],offset:opening.height+.18},
    {a:[opening.offset+opening.width,opening.sill],b:[opening.offset+opening.width,opening.sill+opening.height],offset:-.18}];
  if(opening.sill>1e-9)dims.push({a:[opening.offset,0],b:[opening.offset,opening.sill],offset:.18});
  const elevation=[...rect(0,0,L,w.height),...hosted.flatMap(o=>rect(o.offset,o.sill,o.width,o.height))],reveals=[];
  for(const [i,p] of f.patches.entries()){
    need(p.wallId===w.id&&['wall','skirting','reveal'].includes(p.role)&&Array.isArray(p.vertices)&&p.vertices.length===4,'invalid patch association');
    const q=p.vertices.map(projectPoint);
    if(p.role==='reveal'){
      if(p.openingId!==opening.id)continue;
      const x=dist(p.vertices[0],p.vertices[1]),y=dist(p.vertices[1],p.vertices[2]);
      need(x>0&&y>0&&eq(x*y,p.areaM2)&&eq(dist(p.vertices[2],p.vertices[3]),x)&&eq(dist(p.vertices[3],p.vertices[0]),y),'invalid reveal area');
      reveals.push({id:'reveal-'+p.edge+'-'+i,title:'Window reveal '+p.edge+' / unfolded surface',kind:'geometry',units:'m',
        lines:rect(0,0,x,y),dimensions:[{a:[0,0],b:[x,0],offset:-Math.min(.08,y/2)},{a:[x,0],b:[x,y],offset:-Math.min(.08,x/2)}],
        notes:['Candidate substrate surface; not installed thickness or a construction junction.','World vertices and opening identity in the sheet index.'],
        patchIndex:i,openingId:p.openingId,edge:p.edge,areaM2:p.areaM2,worldVerticesM:p.vertices});
    }else{
      need(q.every(v=>eq(v[2],face)&&v[0]>=-1e-7&&v[0]<=L+1e-7&&v[1]>=-1e-7&&v[1]<=w.height+1e-7),'face patch outside host plane');
      elevation.push(...ring(q.map(v=>v.slice(0,2))));
    }
  }
  const diagrams=[{id:'host-elevation',title:'Selected host wall / interior elevation',kind:'geometry',units:'m',lines:distinct(elevation),dimensions:dims,
    notes:['Review only. Partition edges are calculation cells, not finish joints.','Dimensions mm; local wall direction and level datum in sheet index.','No material, construction or metering approval.']},...reveals];
  const sheets=createProductionSheets({diagrams},{projectName:project.id,discipline:'Architecture / interiors',taskId:'window-finish-'+side,revision:project.revision,inputSHA256});
  need(sheets.length===diagrams.length,'sheet coverage mismatch');
  const index={format:'tensorarchitect-window-finish-sheets/1',side,projectId:project.id,projectRevision:project.revision,
    projectSHA256:row.projectSHA256,sourceSHA256:row.sourceSHA256,coordinationSHA256:row.coordinationSHA256,inputSHA256,
    levelId:revision.levelId,roomId:revision.roomId,wallId:w.id,openingId:opening.id,frameId:revision.frameId,
    worldFrame:{originM:origin,wallDirection:u,leftNormal:normal,faceOffsetM:face},sourceUnit:'m',paperUnit:'mm',
    sheets:sheets.map((s,i)=>({id:s.id,scaleLabel:s.scaleLabel,sourceReferences:s.sourceReferences,diagram:diagrams[i]})),
    candidateOnly:true,engineeringApproved:false,readyForConstruction:false,targetClientReceivingVerified:false};
  return {index,files:productionSheetFiles(sheets,'room-coordination/window-finish/'+side+'-sheets')};
}
