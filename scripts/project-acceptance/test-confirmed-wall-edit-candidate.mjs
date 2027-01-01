// Replay actual retained CAD edit receipts with their exact synthetic source projects.
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createBuildingProject,normalizeBuildingProject,buildingProjectKey} from '../../dist/core/building-project.js';
import {bimQuantities} from '../../dist/core/bim-model.js';
import {prepareConfirmedWallEdit,sha256} from './confirmed-wall-edit-candidate.mjs';
const [input,records,output]=process.argv.slice(2);
assert.ok(input&&records&&output);await mkdir(output);
for(const line of (await readFile(records,'utf8')).trim().split('\n')){
  const r=JSON.parse(line),[kind,version]=r.variant.split('-');
  assert.ok(['residential','office'].includes(kind)&&['before','after'].includes(version));
  const draft=createBuildingProject({name:'Synthetic '+kind,floorCount:kind==='residential'?1:2,width:kind==='residential'?28:36,depth:kind==='residential'?18:24});
  if(kind==='residential'){draft.brief.use=kind;for(const room of draft.spaces)if(room.kind==='office'){room.kind=kind;room.name='居住空间 '+room.id;}for(const item of draft.program)if(item.kind==='office'){item.kind=kind;item.name='居住空间';}}
  if(version==='after'){draft.openings.find(o=>o.kind==='window').width*=.8;draft.revision++;}
  const p=normalizeBuildingProject(draft), original=JSON.stringify(p), c=r.changes.find(x=>x.disposition==='model-object-review-required'), wall=p.walls.find(w=>w.id===c.identity.objectId);
  const bytes=Buffer.from(line), trusted={modelKey:buildingProjectKey(p),receiptSHA256:sha256(bytes),sourceSHA256:sha256(await readFile(join(input,r.variant,'source.dxf'))),editedSHA256:sha256(await readFile(join(input,r.variant+'-edited.dxf')))};
  const decision={handle:c.handle,objectId:wall.id,levelId:wall.levelId,units:'m',oldThickness:wall.thickness,newThickness:wall.thickness-.05,reviewReference:'synthetic-test-review',reason:'Explicit synthetic dimension; not inferred from projection'};
  const out=prepareConfirmedWallEdit(p,bytes,trusted,decision), q=out.candidate;
  assert.equal(JSON.stringify(p),original);assert.equal(q.revision,p.revision+1);
  for(const key of ['buildings','levels','spaces','openings','program'])assert.deepEqual(q[key],p[key]);
  assert.deepEqual(q.walls.filter(w=>w.id!==wall.id),p.walls.filter(w=>w.id!==wall.id));
  assert.deepEqual(q.walls.find(w=>w.id===wall.id),{...wall,thickness:decision.newThickness});
  const old=bimQuantities(p), before=out.receipt.beforeQuantity, after=out.receipt.afterQuantity;
  const length=Math.hypot(wall.x2-wall.x1,wall.y2-wall.y1), voidArea=p.openings.filter(o=>o.wallId===wall.id).reduce((s,o)=>s+o.width*o.height,0);
  const net=thickness=>(length*wall.height-voidArea)*thickness;
  assert.ok(Math.abs(before.netVolume-net(wall.thickness))<1e-8 && Math.abs(after.netVolume-net(decision.newThickness))<1e-8);
  assert.ok(Math.abs(after.grossVolume-length*wall.height*decision.newThickness)<1e-8);assert.equal(after.cost,null);
  const untouched=old.rows.filter(x=>x.id!==wall.id);
  assert.deepEqual(out.quantities.rows.filter(x=>x.id!==wall.id),untouched);
  const sheet=out.drawings.sheets.find(s=>s.id===r.sheetId);assert.notEqual(sha256(out.drawings.files.find(f=>f.name===sheet.dxf).content),trusted.sourceSHA256);
  const run=(t=trusted,d=decision,model=p,b=bytes)=>prepareConfirmedWallEdit(model,b,t,d);
  const rejects=[()=>run({...trusted,modelKey:'old'}),()=>run({...trusted,receiptSHA256:'0'.repeat(64)}),()=>run({...trusted,editedSHA256:'0'.repeat(64)}),()=>run({...trusted,sourceSHA256:'0'.repeat(64)}),()=>run(trusted,{...decision,reviewReference:''}),()=>run(trusted,{...decision,units:'mm'}),()=>run(trusted,{...decision,oldThickness:0}),()=>run(trusted,{...decision,objectId:'other'}),()=>run(trusted,{...decision,newThickness:NaN}),()=>run({...trusted,modelKey:buildingProjectKey(q)},decision,q)];
  for(const reject of rejects)assert.throws(reject);
  const dir=join(output,r.variant);await mkdir(dir);await writeFile(join(dir,'candidate.json'),JSON.stringify(q));await writeFile(join(dir,'quantities.json'),JSON.stringify(out.quantities));await writeFile(join(dir,'receipt.json'),JSON.stringify(out.receipt));for(const f of out.drawings.files)await writeFile(join(dir,f.name),f.content);
  console.log(JSON.stringify({variant:r.variant,wall:wall.id,oldNet:before.netVolume,newNet:after.netVolume,unrelatedQuantityRows:untouched.length,sourceRevision:p.revision,candidateRevision:q.revision,sheets:out.drawings.sheets.length,files:out.drawings.files.length,negativeChecks:rejects.length,cost:after.cost}));
}
