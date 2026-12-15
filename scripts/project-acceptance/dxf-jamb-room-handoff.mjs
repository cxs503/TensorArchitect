/** Local handoff. Never trusts an externally generated geometry response.
 * Run with SOURCE PROJECT SELECTION SELECTION_SHA256 NEW_DIRECTORY [UNIT_EVIDENCE].
 */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import {applyAuthoringCommands} from '../../dist/core/bim-authoring-commands.js';
import {applyBimCommands,bimQuantities,listBimObjects} from '../../dist/core/bim-model.js';
import {serializeBuildingProject,parseBuildingProject} from '../../dist/core/building-io.js';
import {exportBimDrawingDXF,exportBimDrawingSVG} from '../../dist/core/bim-drawings.js';
import {exportBIMIFC} from '../../dist/core/bim-exchange.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = obj => JSON.stringify(obj,null,2)+'\n';
const [source,project,selection,expected,out,units,...extra]=process.argv.slice(2);
if(!out || extra.length || !/^[a-f0-9]{64}$/.test(expected)) {
  throw new Error('Expected SOURCE PROJECT SELECTION SELECTION_SHA256 NEW_DIRECTORY [UNIT_EVIDENCE]');
}
const reviewer=fileURLToPath(new URL('./dxf-jamb-room-review.py',import.meta.url));
const args=[reviewer,source,project,selection,expected];
if(units)args.push(units);
const review=JSON.parse(execFileSync(process.env.PYTHON || 'python',args,{encoding:'utf8',timeout:120000}));
const input=await fs.readFile(project);
const s=review.selection, original=parseBuildingProject(input.toString('utf8'));
assert.equal(sha(input),s.projectSHA256);
assert.equal(review.selectionSHA256,expected);
assert.equal(review.kind,'paired-jamb-review/1');
assert.equal(original.revision,s.revision);
assert.equal(original.id,s.projectId);
assert.ok(!original.provenance?.geometryReviewed,'Use a pending project copy only');
const id=s.roomId;
const before=listBimObjects(original);
assert.ok(!before.some(e=>e.id===id),'Duplicate room ID');
const room={id,name:review.roomName+' · 待审',levelId:s.levelId,kind:'other',
  profile:review.profileM,holes:[],locked:false,phase:'new'};
const first=applyAuthoringCommands(original,[{op:'add',collection:'rooms',value:room}],
  {expectedRevision:s.revision});
const ledger=json(review);
const props={EvidenceLedgerSHA256:sha(ledger),SourceDXFSHA256:s.sourceSHA256,
  SourceIDs:[s.areaHandle,s.exponentHandle,s.nameHandle,s.symbol,...s.jambs].join('; '),
  Status:'Review-only paired-jamb footprint. Door is a geometric witness, not a hosted component.',
  ActualPhysicalHeight:'unknown',ActualMaterial:'unknown',SourceAnnotatedAreaM2:review.annotatedAreaM2,
  SolverEligible:false,QuantityEligible:false,EngineeringApproved:false};
const properties=Object.entries(props).map(([name,value])=>({
  set:'TA_SourceCandidate',name,type:typeof value==='string'?'text':typeof value,value,
  unit:name.endsWith('M2')?'m2':''
}));
const assignment={objectId:id,typeId:null,materialId:null,systemId:null,phase:'new',classification:null,properties};
const model=applyBimCommands(first,[{op:'add',collection:'assignments',value:assignment}],
  {expectedRevision:s.revision+1});
const serialized=serializeBuildingProject(model), reopened=parseBuildingProject(serialized);
assert.deepEqual(reopened,model);
assert.equal(model.id,original.id);
assert.equal(model.revision,s.revision+2);
assert.deepEqual(model.bim.federation,original.bim.federation);
const after=new Map(listBimObjects(reopened).map(o=>[o.id,o]));
assert.equal(after.size,before.length+1);
for(const old of before)assert.deepEqual(after.get(old.id),old,'Pre-existing BIM object changed: '+old.id);
const added=after.get(id);
assert.equal(added.levelId,s.levelId);
assert.equal(added.category,'space');
assert.ok(Math.abs(added.quantities.area-review.areaM2)<1e-8);
const previous=bimQuantities(original), quantities=bimQuantities(reopened);
assert.equal(quantities.rows.find(row=>row.id===id).quantityEligible,false);
for(const k of ['physicalCount','netVolume','knownMass','knownCost','knownCarbon','unpricedCount']){
  assert.deepEqual(quantities.totals[k],previous.totals[k]);
}
const view={kind:'plan',levelId:s.levelId,objectIds:[id],scale:50};
const files={'pending.tensorarchitect.json':serialized,'boundary-review.json':ledger,
  'room-review.dxf':exportBimDrawingDXF(reopened,view),'room-review.svg':exportBimDrawingSVG(reopened,view),
  'model-review.ifc':exportBIMIFC(reopened)};
const receipt={projectId:model.id,baseRevision:s.revision,revision:model.revision,roomId:id,
  objectCount:after.size,unchangedObjects:before.length,areaM2:review.areaM2,sourceSHA256:s.sourceSHA256,
  baseModelSHA256:s.projectSHA256,selectionSHA256:expected,unitState:review.unitState,
  quantityEligible:false,solverEligible:false,engineeringApproved:false,readyForConstruction:false,
  limitation:'Review footprint only. No wall or door is authored. Project tasks need separate rebinding and recalculation.',
  files:Object.entries(files).map(([name,bytes])=>({name,bytes:Buffer.byteLength(bytes),sha256:sha(bytes)}))};
await fs.mkdir(out);
for(const [name,bytes] of Object.entries({...files,'receipt.json':json(receipt)})){
  await fs.writeFile(path.join(out,name),bytes,{flag:'wx'});
}
console.log(json(receipt));
