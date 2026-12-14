import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readDimensionReport} from '../../dist/core/project-tasks/dxf-dimension-review.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
const source=new TextEncoder().encode('source bytes for the binding test');
function fixture(change=()=>{}) {
  const request={format:'tensorarchitect-dxf-dimension-request',schemaVersion:1,dossierId:'D1',documentId:'drawing',
    sourceName:'floor.dxf',sourceBytes:source.length,sourceSHA256:hash(source),sourceRevision:4,toolSHA256:'a'.repeat(64)};
  const row={type:'DIMENSION',handle:'1A',layer:'0',kind:'linear',definitionPointsMetres:[[1,2,0],[4,6,0]],
    dimensionLinePointMetres:[1,7,0],angleDegrees:90,geometricLengthMetres:4,rawText:'9999',dimstyle:'Standard',
    displayScale:7,displayValueVerified:false,reviewRequired:true};
  const measurement={sourceSHA256:hash(source),sourceBytes:source.length,insunits:4,metresPerUnit:.001,
    engineeringApproved:false,intakeReady:false,candidateOnly:true,records:[row],omissions:[{type:'INSERT',handle:'AA',layer:'0',reason:'block contents not evaluated'}]};
  const packet={format:'tensorarchitect-dxf-dimension-readback',schemaVersion:1,request,reader:'ezdxf',measurement};
  change(packet);
  const report=new TextEncoder().encode(JSON.stringify(packet));
  const docs=[{id:'drawing',originalName:'floor.dxf',sha256:hash(source),bytes:source.length},{id:'report',originalName:'result.json',sha256:hash(report),bytes:report.length}];
  return {dossier:{id:'D1',sourceRevision:6,documents:docs},files:[{documentId:'drawing',bytes:source},{documentId:'report',bytes:report}]};
}

test('dimension readback retains drawing identity, geometric length, printed override and omissions after later intake saves',async()=>{
  const r=await readDimensionReport(fixture(),'drawing','report');
  assert.equal(r.measurement.records[0].geometricLengthMetres,4);
  assert.equal(r.measurement.records[0].rawText,'9999');assert.equal(r.measurement.omissions.length,1);
  assert.equal(r.request.sourceRevision,4);assert.equal(r.measurement.engineeringApproved,false);
});

test('dimension readback rejects a different owner, drawing, origin version, approval flag or inconsistent geometry',async()=>{
  const edits=[p=>p.request.dossierId='D2',p=>p.request.documentId='different',p=>p.request.sourceRevision=9,
    p=>p.measurement.sourceSHA256='0'.repeat(64),p=>p.measurement.metresPerUnit=1,
    p=>p.measurement.engineeringApproved=true,p=>p.measurement.records[0].displayValueVerified=true,
    p=>p.measurement.records[0].geometricLengthMetres=9.999,p=>p.measurement.records[0].kind='aligned',
    p=>p.measurement.records[0].definitionPointsMetres[0][2]=2,p=>p.measurement.omissions[0].handle='1a'];
  for(const edit of edits)await assert.rejects(readDimensionReport(fixture(edit),'drawing','report'));
  const changed=fixture();changed.files[0].bytes=source.slice();changed.files[0].bytes[0]^=1;
  await assert.rejects(readDimensionReport(changed,'drawing','report'),/原件字节/);
});
