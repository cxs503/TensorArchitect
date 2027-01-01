/** Selected measured floor and ceiling substrates in world XY; no invented material or service detail. */
import {exportProductionSheetDXF} from '../production-drawings.js';
const need=(ok,m)=>{if(!ok)throw new RangeError(m);};
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(b));
// Translate first to avoid cancellation at large world coordinates.
function area(vertices){
  need(Array.isArray(vertices)&&vertices.length>=3&&vertices.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)),'Invalid measured horizontal vertices');
  const [x,y,z]=vertices[0];let s=0;
  for(let i=0;i<vertices.length;i++){const a=vertices[i],b=vertices[(i+1)%vertices.length];need(Math.abs(a[2]-z)<=1e-7,'Nonhorizontal measured patch');s+=(a[0]-x)*(b[1]-y)-(b[0]-x)*(a[1]-y);}
  return Math.abs(s)/2;
}
export function buildFinishHorizontalDrawings(result,schedule){
  need(result.projectId===schedule.projectId&&result.projectRevision===schedule.projectRevision&&result.projectSHA256===schedule.projectSHA256&&result.optionsSHA256===schedule.optionsSHA256,'Horizontal drawing revision mismatch');
  const levels=new Map(),seen=new Set(),files=[],plans=[];
  for(const pair of result.results)for(const measurement of pair.measurements){
    need(measurement.rooms.length===1,'Expected single measured room');
    const h=measurement.rooms[0].horizontal;
    need(h.levelId===pair.levelId&&!seen.has(h.spaceId),'Duplicate or wrong-level measured room');seen.add(h.spaceId);
    const rooms=levels.get(h.levelId)??[];rooms.push(h);levels.set(h.levelId,rooms);
  }
  need(seen.size===schedule.selectedRooms.length&&schedule.selectedRooms.every(id=>seen.has(id)),'Measured room coverage mismatch');
  for(const [levelId,rooms] of levels)for(const role of ['floor','ceiling']){
    const primitives=[],groups=[],roomRows=[],dimensions=[];
    const outline=(vertices,layer,refs)=>{
      const firstEntityOrdinal=primitives.length+1;
      vertices.forEach((p,i)=>primitives.push({type:'line',layer,a:p.slice(0,2).map(v=>v*1000),b:vertices[(i+1)%vertices.length].slice(0,2).map(v=>v*1000)}));
      groups.push({...refs,layer:'TA_'+layer,firstEntityOrdinal,verticesM:vertices.map(p=>p.slice())});
    };
    for(const h of rooms){
      const surface=h[role],matches=schedule.rows.filter(r=>r.levelId===levelId&&r.spaceId===h.spaceId&&r.role===role);
      need(matches.length===1&&matches[0].unit==='m2'&&near(matches[0].areaM2,surface.netAreaM2),'Measured schedule area mismatch');
      const row=matches[0],refs={spaceId:h.spaceId,scheduleRowIndex:row.index};
      const gross=area(surface.outerVertices),deduction=surface.exclusions.reduce((n,q)=>n+area(q.vertices),0),net=surface.patches.reduce((n,q)=>n+area(q.vertices),0),z=surface.outerVertices[0][2];
      need(near(gross,surface.grossAreaM2)&&near(deduction,surface.deductionM2)&&near(net,surface.netAreaM2)&&near(gross-deduction,net),'Horizontal geometry area mismatch');
      const add=(vertices,layer,kind,extra={})=>{need(vertices.every(p=>Math.abs(p[2]-z)<=1e-7),'Horizontal plane mismatch');outline(vertices,layer,{...refs,kind,...extra});};
      add(surface.outerVertices,'GEOMETRY','room');
      for(const q of surface.exclusions)add(q.vertices,'TABLE','exclusion',{exclusionId:q.id});
      for(const [i,q] of surface.patches.entries())add(q.vertices,'FRAME','net-patch',{patchIndex:i});
      roomRows.push({...refs,worldElevationM:z,grossAreaM2:gross,deductionM2:deduction,netAreaM2:net,finishSource:row.finishSource??null,priceStatus:row.priceStatus,amount:row.amount});
    }
    // Keep geometry entity ordinals stable. Dimensions are additive native
    // LINE/TEXT entities, not associative CAD dimensions or a print layout.
    for(const group of groups.filter(g=>g.kind==='room')){
      const vertices=group.verticesM,[ox,oy]=vertices[0];
      const signed=vertices.reduce((sum,a,i)=>{const b=vertices[(i+1)%vertices.length];return sum+(a[0]-ox)*(b[1]-oy)-(b[0]-ox)*(a[1]-oy);},0);
      need(Number.isFinite(signed)&&signed!==0,'Invalid dimension boundary winding');
      for(const [edgeIndex,a] of vertices.entries()){
        const b=vertices[(edgeIndex+1)%vertices.length],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
        need(Number.isFinite(length)&&length>1e-9,'Degenerate measured dimension edge');
        const normal=[-dy/length*Math.sign(signed),dx/length*Math.sign(signed)],inset=Math.min(.12,length/4),size=Math.min(35,length*1000/12);
        const mm=v=>v.slice(0,2).map(x=>x*1000),offset=v=>v.slice(0,2).map((x,i)=>(x+normal[i]*inset)*1000);
        const da=offset(a),db=offset(b),firstEntityOrdinal=primitives.length+1;
        for(const [start,end] of [[mm(a),da],[mm(b),db],[da,db]])primitives.push({type:'line',layer:'TABLE',a:start,b:end});
        const lengthMm=length*1000,label=String(Number(lengthMm.toFixed(3)));
        primitives.push({type:'text',layer:'TABLE',value:label,at:da.map((x,i)=>(x+db[i])/2+normal[i]*size),size});
        dimensions.push({spaceId:group.spaceId,scheduleRowIndex:group.scheduleRowIndex,edgeIndex,endpointsWorldM:[a.slice(),b.slice()],lengthMm,firstEntityOrdinal,entityCount:4,layer:'TA_TABLE',annotationKind:'editable-line-text',layoutReviewRequired:true});
      }
    }
    const xmax=Math.max(...groups.flatMap(g=>g.verticesM.map(p=>p[0]))),ymax=Math.max(...groups.flatMap(g=>g.verticesM.map(p=>p[1])));
    const notes=[role.toUpperCase()+' SUBSTRATE - REVIEW ONLY','LEVEL '+levelId+' REV '+schedule.projectRevision,'WORLD XY 1:1 mm; dimensions mm; layout review required; elevations in index',...roomRows.map(q=>q.spaceId+' NET '+q.netAreaM2.toFixed(3)+' m2 Z '+q.worldElevationM.toFixed(3)+' m')];
    notes.forEach((value,i)=>primitives.push({type:'text',layer:'NOTE',value,at:[(xmax+.5)*1000,(ymax-i*.2)*1000],size:80}));
    const name='finish-'+role+'-'+String(plans.length+1).padStart(3,'0')+'.dxf';
    files.push({name,content:exportProductionSheetDXF({primitives})});plans.push({name,levelId,role,rooms:roomRows,groups,dimensions,entityCount:primitives.length});
  }
  const index={schema:'reviewed-finish-horizontal-drawings/v1',projectId:schedule.projectId,projectRevision:schedule.projectRevision,projectSHA256:schedule.projectSHA256,optionsSHA256:schedule.optionsSHA256,sourceBindingsSHA256:schedule.sourceBindingsSHA256,worldUnits:'m',drawingUnits:'mm',plans,engineeringApproved:false,readyForConstruction:false,scope:'Measured selected horizontal substrates with outer boundary dimensions as editable line/text; dimension layout requires review; no associative DIMENSION, tile pattern, material specification, ceiling terminal layout, construction details, print or whole-building coverage inferred.'};
  return {index,files:[...files,{name:'finish-horizontal-drawings.json',content:JSON.stringify(index,null,2)+'\n'}]};
}

/** Expected index is reconstructed from independently supplied reviewed inputs. */
export function verifyFinishHorizontalFileSet(index,expectedFiles,issuedFiles){
  need(index.schema==='reviewed-finish-horizontal-drawings/v1'&&Array.isArray(index.plans),'Horizontal drawing index required');
  const names=new Set(['finish-horizontal-drawings.json','finish-schedule.json','finish-schedule.csv']);
  for(const plan of index.plans){
    need(typeof plan.name==='string'&&/^finish-(floor|ceiling)-[0-9]+\.dxf$/.test(plan.name)&&!names.has(plan.name),'Invalid or duplicate horizontal plan name');
    names.add(plan.name);
  }
  const collect=files=>{
    need(Array.isArray(files),'Horizontal drawing file array required');
    const map=new Map();
    for(const f of files){
      need(f&&typeof f.name==='string'&&typeof f.content==='string'&&!map.has(f.name),'Invalid or duplicate horizontal drawing file');
      map.set(f.name,f.content);
    }
    return map;
  };
  const expected=collect(expectedFiles.filter(f=>names.has(f.name))),received=collect(issuedFiles);
  need(received.size===names.size,'Horizontal drawing file set mismatch');
  for(const name of names){
    need(expected.has(name)&&received.has(name),'Required horizontal drawing file missing: '+name);
    need(expected.get(name)===received.get(name),'Horizontal drawing file replay mismatch: '+name);
  }
  return [...names].sort();
}
