import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createBimProject} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {hashJSON} from '../../dist/core/production-data.js';
import {reviewAuthoredRoomFinishBoundary as review} from '../../dist/core/interiors/authored-room-finish-bridge.js';
import {measureAuthoredMultilevelFinish as measure} from '../../dist/core/interiors/authored-multilevel-finish.js';
import {buildFinishHorizontalDrawings} from '../../dist/core/interiors/finish-horizontal-drawings.js';
import {buildFinishWallElevations,buildFinishRevealDevelopments} from '../../dist/core/interiors/finish-wall-elevations.js';
import {deliverAuthoredFinishes,receiveAuthoredFinishes} from '../../dist/core/interiors/authored-finish-delivery.js';
import {buildFinishMaterialSchedule,buildFinishWallMaterialSections} from '../../dist/core/interiors/finish-material-schedule.js';
const source='independent synthetic geometry and rates',rate=value=>({value,source,region:'synthetic',date:'2026-12-31'}),face=(offsetM,value)=>({offsetM,elevationSource:source,measurementSource:source,finishSource:source,rate:rate(value),exclusions:[]}),near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const c of [{use:'residential',w:3.6,v:4.4,d:4.2,t:.2,delta:.2},{use:'office',w:5.4,v:6.2,d:5.2,t:.24,delta:.4}]){
 let p=createBimProject({id:'SYNTHETIC-'+c.use,floorCount:2,width:28,depth:18,name:'Synthetic '+c.use});
 Object.assign(p,{spaces:[],walls:[],openings:[],program:[],designRuns:[],versions:[],brief:{use:c.use,intent:source,location:'synthetic'},provenance:{kind:'validation-example',reference:source,note:'selected room pairs',geometryReviewed:false}});
 const a=p.bim.authoring={schemaVersion:1,grids:[],nodes:[],walls:[],openings:[],rooms:[],slabs:[],constraints:[]},t=c.t/2,x=[1,1+c.w+c.t,1+c.w+c.v+2*c.t],y=[1,1+c.d+c.t];
 for(const [i,l] of p.levels.entries()){
  const pre='L'+i+'-',n=(j,k)=>pre+'N'+j+k,w=j=>pre+'W'+j;
  for(let j=0;j<3;j++)for(let k=0;k<2;k++)a.nodes.push({id:n(j,k),buildingId:l.buildingId,x:x[j],y:y[k]});
  for(const [j,b,e] of [[0,[0,0],[1,0]],[1,[1,0],[2,0]],[2,[2,0],[2,1]],[3,[2,1],[1,1]],[4,[1,1],[0,1]],[5,[0,1],[0,0]],[6,[1,0],[1,1]]])a.walls.push({id:w(j),levelId:l.id,startNodeId:n(...b),endNodeId:n(...e),thickness:c.t,kind:j===6?'internal':'external'});
  a.openings.push({id:pre+'D',wallId:w(6),kind:'door',offset:1,width:.9,height:2.1,sill:0},{id:pre+'WIN',wallId:w(0),kind:'window',offset:1,width:1,height:1,sill:.9});
  for(let j=0;j<2;j++)a.rooms.push({id:pre+'R'+j,levelId:l.id,kind:c.use,profile:[[x[j]+t,y[0]+t],[x[j+1]-t,y[0]+t],[x[j+1]-t,y[1]-t],[x[j]+t,y[1]-t]],holes:[]});
 }
 p=normalizeBuildingProject(p);const original=JSON.stringify(p);
 async function run(model){
  const digest=await hashJSON(model),pairs=[];
  for(const [i,l] of model.levels.entries()){
   const pre='L'+i+'-',rooms=[];
   for(let j=0;j<2;j++){
    const o={expectedProjectSHA256:digest,expectedRevision:model.revision,spaceId:pre+'R'+j,selectionSource:source},b=await review(model,o);
    rooms.push({...o,currency:'CNY',floor:face(0,40),ceiling:face(2.6,50),requiredClearHeightM:2.45,clearHeightSource:source,skirtingHeightM:.1,selections:b.edges.flatMap(e=>e.segments.map(s=>({wallId:s.wallId,side:s.side,measurementSource:source,rates:{wall:rate(10),skirting:rate(20),reveal:rate(30)},revealDetails:model.bim.authoring.openings.filter(o=>o.wallId===s.wallId).map(o=>({openingId:o.id,depthM:{start:t,end:t,head:t,sill:o.kind==='window'?t:0},source}))})))});
   }
   pairs.push({openingId:pre+'D',rooms});
  }
  const result=await measure(model,{expectedProjectSHA256:digest,expectedRevision:model.revision,pairs});
  const schedule={...result,sourceBindingsSHA256:await hashJSON(model.bim.authoring),rows:result.lines.map((r,index)=>({...r,index,wallId:r.wallId??null,side:r.side??null,edge:r.edge??null,priceStatus:r.rate===null?'unpriced':'quoted',sourceObjectIds:[r.spaceId,...(r.wallId?[r.wallId,...model.bim.authoring.openings.filter(o=>o.wallId===r.wallId).map(o=>o.id)]:[])]}))};
  const h=buildFinishHorizontalDrawings(result,schedule),w=buildFinishWallElevations(result,schedule),r=buildFinishRevealDevelopments(result,schedule);
  return {options:{expectedProjectSHA256:digest,expectedRevision:model.revision,pairs},schedule,horizontalDrawings:h.index,wallElevations:w.index,revealDevelopments:r.index,files:[...h.files,...w.files,...r.files]};
 }
 const before=await run(p),next=structuredClone(p);next.bim.authoring.openings.find(o=>o.id==='L1-WIN').width+=c.delta;next.revision++;
 const revised=normalizeBuildingProject(next),after=await run(revised);
 const binding=['projectId','projectRevision','projectSHA256','optionsSHA256','sourceBindingsSHA256'];
 const inputs=q=>{
  const rows=['L0-W0','L1-W0'].map(id=>q.schedule.rows.find(r=>r.wallId===id&&r.role==='wall'));
  const spec={schema:'reviewed-finish-material-input/v1',...Object.fromEntries(binding.map(k=>[k,q.schedule[k]])),entries:rows.map(r=>({scheduleRowIndex:r.index,status:'confirmed',source,layers:[{materialId:'base',description:'synthetic base',source,thicknessMm:12},{materialId:'finish',description:'synthetic finish',source,thicknessMm:3.5}]}))};
  // Old window right edge: offset + width - half wall thickness.
  // A vertical cut halfway into the newly widened interval becomes unsupported.
  const sM=2-t+c.delta/2;
  const requests=rows.map((r,i)=>({id:'cut-'+i,scheduleRowIndex:r.index,source,sM,zFromM:1.1,zToM:1.6}));
  return {spec,requests};
 };
 const one=inputs(before),two=inputs(after),oldMat=buildFinishMaterialSchedule(before,one.spec).index,newMat=buildFinishMaterialSchedule(after,two.spec).index;
 const old=buildFinishWallMaterialSections(before,oldMat,one.requests),current=buildFinishWallMaterialSections(after,newMat,two.requests);
 assert.equal(old.index.sections.length,2);assert.equal(current.index.sections.length,1);assert.equal(current.index.blocked.length,1);assert.equal(current.index.blocked[0].id,'cut-1');assert.equal(current.index.blocked[0].reason,'cut-not-inside-single-measured-rectangular-patch');
 assert.deepEqual(old.index.sections[0],current.index.sections[0]);
 assert.deepEqual(old.files[0],current.files[0]);
 for(const r of old.index.sections){near(r.lengthMm,500);near(r.totalThicknessMm,15.5);near(r.worldEndpointsM[1][2]-r.worldEndpointsM[0][2],.5);assert.deepEqual(r.layers.map(l=>[l.fromMm,l.toMm]),[[0,12],[12,15.5]]);}
 near(after.schedule.knownSubtotal-before.schedule.knownSubtotal,-10*c.delta+30*2*t*c.delta);
 assert.throws(()=>buildFinishWallMaterialSections(after,oldMat,two.requests),/revision mismatch/);
 assert.throws(()=>buildFinishWallMaterialSections(after,newMat,[two.requests[0],two.requests[0]]),/duplicate wall section request/);
 const missing=structuredClone(two.spec);missing.entries[0].layers[0].thicknessMm=null;
 assert.equal(buildFinishWallMaterialSections(after,buildFinishMaterialSchedule(after,missing).index,two.requests).index.blocked[0].reason,'missing-layer-thickness');
 const proposed=structuredClone(two.spec);proposed.entries[0].status='proposed';
 assert.equal(buildFinishWallMaterialSections(after,buildFinishMaterialSchedule(after,proposed).index,two.requests).index.blocked[0].reason,'material-not-confirmed');
 const crossRequests=q=>q.requests.map(r=>({...r,zFromM:.7}));
 const oldInput={specification:one.spec,wallSections:crossRequests(one)},newInput={specification:two.spec,wallSections:crossRequests(two)};
 const fullOld=await deliverAuthoredFinishes(p,before.options,oldInput),fullNew=await deliverAuthoredFinishes(revised,after.options,newInput);
 const crossOld=fullOld.materialDelivery.wallSections,crossNew=fullNew.materialDelivery.wallSections;
 assert.equal(crossOld.sections.length,2);assert.equal(crossOld.blocked.length,0);
 assert.equal(crossNew.sections.length,1);assert.equal(crossNew.blocked.length,1);assert.equal(crossNew.blocked[0].id,'cut-1');
 assert.equal(crossNew.blocked[0].reason,'cut-not-covered-by-contiguous-measured-rectangular-patches');
 assert.deepEqual(crossOld.sections[0],crossNew.sections[0]);
 const file=(delivery,name)=>delivery.files.find(f=>f.name===name).content;
 assert.equal(file(fullOld,crossOld.sections[0].name),file(fullNew,crossNew.sections[0].name));
 assert.deepEqual(await receiveAuthoredFinishes(p,before.options,fullOld.files,oldInput),fullOld.receipt);
 assert.deepEqual(await receiveAuthoredFinishes(revised,after.options,fullNew.files,newInput),fullNew.receipt);
 await assert.rejects(()=>receiveAuthoredFinishes(revised,after.options,fullOld.files,newInput),/Finish (file set|replay) mismatch/);
 assert.equal(fullNew.receipt.wholeProjectBudget,null);assert.equal(fullNew.receipt.engineeringApproved,false);
 assert.throws(()=>buildFinishWallMaterialSections(before,oldMat,[{...one.requests[0],scheduleRowIndex:-1}]),/measured wall row/);
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'wall-section-'));
 try{
  const manifest=[];
  for(const [batch,delivery,index,expected] of [['old',before,old.index,500],['new',after,current.index,500],['cross-old',fullOld,crossOld,900],['cross-new',fullNew,crossNew,900]]){
   const output=batch==='old'?old:batch==='new'?current:delivery;
   for(const [i,section] of index.sections.entries()){
    const name=batch+'-'+i+'.dxf',sourceName=batch+'-'+i+'-source.dxf';
    const elevation=delivery.wallElevations.faces.find(f=>f.name===section.sourceDrawing);
    assert.ok(elevation);
    if(batch.startsWith('cross')){
     assert.equal(section.patchFirstEntityOrdinal,null);assert.equal(section.substratePatchAreaM2,null);
     assert.equal(section.patchCoverage.length,2);
     for(const [j,range] of [[0,[.7,.9]],[1,[.9,1.6]]])for(let k=0;k<2;k++)near(section.patchCoverage[j].zRangeM[k],range[k]);
    }else{assert.equal(section.patchCoverage.length,1);assert.equal(section.patchFirstEntityOrdinal,section.patchCoverage[0].firstEntityOrdinal);}
    fs.writeFileSync(path.join(temp,name),file(output,section.name));fs.writeFileSync(path.join(temp,sourceName),file(delivery,section.sourceDrawing));
    manifest.push({name,sourceName,section,expected});
   }
  }
  fs.writeFileSync(path.join(temp,'manifest.json'),JSON.stringify(manifest));
  execFileSync(process.env.PYTHON || 'python3',['-c',String.raw`import ezdxf,sys,json,math
from pathlib import Path
p=Path(sys.argv[1]); items=json.loads((p/'manifest.json').read_text()); dims=0; refs=0
for item in items:
 d=ezdxf.readfile(p/item['name']); assert d.units==4 and not d.audit().errors
 m=list(d.modelspace()); ls=list(d.modelspace().query('LINE[layer=="TA_GEOMETRY"]')); assert len(ls)==8
 pts=[v for l in ls for v in (l.dxf.start,l.dxf.end)]; assert abs(max(v.x for v in pts)-item['expected'])<1e-6 and abs(max(v.y for v in pts)-15.5)<1e-6
 sec=item['section']; expected=[item['expected'],12,3.5,15.5]
 for a,n in zip(sec['dimensions'],expected,strict=True):
  start=a['firstEntityOrdinal']-1; x,y,z,label=m[start:start+4]; assert [q.dxftype() for q in (x,y,z,label)]==['LINE','LINE','LINE','TEXT']; assert abs(z.dxf.start.distance(z.dxf.end)-n)<1e-6 and label.dxf.text==a['label']; dims+=1
 source=ezdxf.readfile(p/item['sourceName']); assert source.units==4 and not source.audit().errors; entities=list(source.modelspace()); prev=sec['zFromM']
 for coverage in sec['patchCoverage']:
  i=coverage['firstEntityOrdinal']-1; edges=entities[i:i+4]; assert len(edges)==4 and all(e.dxftype()=='LINE' and e.dxf.layer=='TA_GEOMETRY' for e in edges)
  points=[v for e in edges for v in (e.dxf.start,e.dxf.end)]; lo=min(v.x for v in points)/1000; hi=max(v.x for v in points)/1000; bottom=min(v.y for v in points)/1000; top=max(v.y for v in points)/1000
  assert lo<sec['sM']<hi; assert abs((hi-lo)*(top-bottom)-coverage['patchAreaM2'])<1e-7; a,b=coverage['zRangeM']; assert abs(a-max(bottom,sec['zFromM']))<1e-7 and abs(b-min(top,sec['zToM']))<1e-7 and abs(prev-a)<1e-7; prev=b; refs+=1
 assert abs(prev-sec['zToM'])<1e-7
 ls[0].dxf.start=(1,0,0); out=p/('edit-'+item['name']); d.saveas(out); e=ezdxf.readfile(out); assert e.units==4 and not e.audit().errors and list(e.modelspace().query('LINE[layer=="TA_GEOMETRY"]'))[0].dxf.start.x==1
 assert len(list(e.modelspace()))==len(m)
print('native CAD:',len(items),'edit/reopen;',dims,'dimensions;',refs,'source patches')`,temp],{stdio:'inherit'});
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
 assert.equal(JSON.stringify(p),original);
 console.log(JSON.stringify({use:c.use,rooms:4,rows:before.schedule.rows.length,beforeSections:old.index.sections.length,afterSections:current.index.sections.length,blocked:current.index.blocked.length,dxfReadEditReopen:6,sourcePatchRefs:9,fullReceipts:2,crossSections:[crossOld.sections.length,crossNew.sections.length],budgetDelta:after.schedule.knownSubtotal-before.schedule.knownSubtotal,negative:6}));
}
