/** Current selected slab crossings -> editable review drawings, not opening approval. */
import {checkJSON,clone,plain,rows,unique,hashJSON,sha256,csv} from '../production-data.js';
import {checkSlabPenetrations} from './slab-penetration.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
const need=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
const mm=p=>p.map(x=>x*1000);
const outline=r=>[[r.min[0],r.min[1]],[r.max[0],r.min[1]],[r.max[0],r.max[1]],[r.min[0],r.max[1]]];
const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
export async function createSlabPenetrationDrawing(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','crossings'],'penetration drawing');
  const p=input.project,projectSHA256=await hashJSON(p);
  need(p?.format==='tensorarchitect-building'&&p.schemaVersion===2&&p.units==='m'&&projectSHA256===input.expectedProjectSHA256,'Current normalized metric project pin required');
  const specs=rows(input.crossings,'crossings',200);need(specs.length,'Select crossings');unique(specs.map(s=>JSON.stringify([s?.pipeId??null,s?.slabId??null])),'crossings');
  const files=[],entries=[];const inputsSHA256=await hashJSON(input);
  for(const [i,s] of specs.entries()){
    const entry={pipeId:s?.pipeId??null,slabId:s?.slabId??null,status:'blocked',issue:null,views:[]};entries.push(entry);
    let c;try{const result=await checkSlabPenetrations({project:p,expectedProjectSHA256:projectSHA256,crossings:[s]});c=result.checks[0];}
    catch(e){if(!(e instanceof TypeError||e instanceof RangeError))throw e;entry.issue=e.message;continue;}
    entry.status=c.status;entry.checkSHA256=await hashJSON(c);entry.openingWidthM=c.candidateOpening.widthM;entry.openingDepthM=c.candidateOpening.depthM;entry.marginM=c.bestInstallationMarginM;
    entry.objectSHA256={pipe:await hashJSON(p.bim.elements.find(e=>e.id===c.pipeId)),slab:await hashJSON(p.bim.elements.find(e=>e.id===c.slabId))};
    for(const projection of ['XY','XZ','YZ']){
      const sheet={primitives:[]},groups=[];
      const lines=(kind,verticesM,layer,closed=true,extra={})=>{const firstEntityOrdinal=sheet.primitives.length+1;for(let j=0;j<verticesM.length-(closed?0:1);j++)sheet.primitives.push({type:'line',a:mm(verticesM[j]),b:mm(verticesM[(j+1)%verticesM.length]),layer});groups.push({kind,verticesM,layer:'TA_'+layer,firstEntityOrdinal,entityCount:sheet.primitives.length-firstEntityOrdinal+1,...extra});};
      if(projection==='XY'){
        lines('slab',outline(c.outerSlabXY),'GEOMETRY');
        for(const h of c.holes)lines('modeled-hole',outline(h.actualHoleXY),'TABLE',true,{holeIndex:h.holeIndex});
        for(const [kind,sweep,layer] of [['bare',c.bare,'GEOMETRY'],['insulated',c.insulated,'SYSTEM'],['required',c.required,'NOTE']])lines(kind,outline(sweep.sweptXY),layer);
        lines('axis',[c.bare.axisAtBottomM.slice(0,2),c.bare.axisAtTopM.slice(0,2)],'SYSTEM',false);
      }else{
        const k=projection==='XZ'?0:1,z0=c.slabBottomM,z1=c.slabTopM;
        const slabRect=r=>[[r.min[k],z0],[r.max[k],z0],[r.max[k],z1],[r.min[k],z1]];
        lines('slab-projection',slabRect(c.outerSlabXY),'GEOMETRY');
        for(const h of c.holes)lines('hole-projection',slabRect(h.actualHoleXY),'TABLE',true,{holeIndex:h.holeIndex});
        for(const [kind,sweep,layer] of [['bare',c.bare,'GEOMETRY'],['insulated',c.insulated,'SYSTEM'],['required',c.required,'NOTE']])lines(kind,[[sweep.bottomXY.min[k],z0],[sweep.bottomXY.max[k],z0],[sweep.topXY.max[k],z1],[sweep.topXY.min[k],z1]],layer);
        lines('axis',[[c.bare.axisAtBottomM[k],z0],[c.bare.axisAtTopM[k],z1]],'SYSTEM',false);
      }
      const points=groups.flatMap(g=>g.verticesM),right=Math.max(...points.map(v=>v[0])),top=Math.max(...points.map(v=>v[1]));
      const notes=['PENETRATION REVIEW ONLY - '+projection+' PROJECTION','PROJECT '+p.id+' REV '+p.revision,'PIPE '+c.pipeId+' SLAB '+c.slabId,'STATUS '+c.status,'REQUIRED PLAN '+(c.candidateOpening.widthM*1000).toFixed(3)+' x '+(c.candidateOpening.depthM*1000).toFixed(3)+' mm','MODELSPACE 1:1 mm; GEOMETRY=slab/bare, TABLE=modeled holes, SYSTEM=insulated/axis, NOTE=required','Not an opening design, cutting instruction or professional approval'];
      notes.forEach((value,j)=>sheet.primitives.push({type:'text',value,at:mm([right+.3,top-j*.18]),size:75,layer:'NOTE'}));
      const name='crossing-'+String(i+1).padStart(3,'0')+'-'+projection.toLowerCase()+'.dxf',content=exportProductionSheetDXF(sheet),digest=await sha256(content);
      files.push({name,mime:'application/dxf',content,sha256:digest});entry.views.push({name,sha256:digest,projection,groups,entityCount:sheet.primitives.length,coordinateBasis:'world '+projection+' projected to DXF XY in mm; DXF Z=0'});
    }
  }
  const manifest={projectId:p.id,projectRevision:p.revision,projectSHA256,inputsSHA256,units:'m',drawingUnits:'mm',entries,engineeringApproved:false,readyForConstruction:false,scope:'Explicit selected straight circular pipe slab crossings only. Projected hole and envelope outlines, not solid sections or construction details; blocked pairs have no drawings. No DWG, printing, target-client acceptance or complete crossing discovery.'};
  const table=csv([['pipeId','slabId','status','issue','requiredWidthM','requiredDepthM','installationMarginM','drawingNames'],...entries.map(e=>[e.pipeId,e.slabId,e.status,e.issue,e.openingWidthM,e.openingDepthM,e.marginM,e.views.map(v=>v.name).join(';')].map(safe))]);
  files.push({name:'penetration-schedule.csv',mime:'text/csv',content:table,sha256:await sha256(table)});
  return {manifest,manifestSHA256:await hashJSON(manifest),files};
}
