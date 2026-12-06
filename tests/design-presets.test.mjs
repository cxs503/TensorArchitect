import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {BUILDING_FAMILIES} from '../dist/core/building-types.js';
import {ARCHITECTURE_CASES} from '../dist/core/architecture-cases.js';
import {
  auditDesignPresets, validateDesignPresetRecord, RESEARCH_PRESET_EXPECTATIONS
} from '../scripts/validate-design-presets.mjs';

const report=auditDesignPresets({sourceRevision:'test-fixture-current-source'});
const defaultExpectation={mode:'type-default',expectedFailures:[],engineeringApproved:false};

test('release executes every type and every research conversion with complete checks and measured quality',()=>{
  assert.deepEqual(report.gate.errors,[]);
  assert.equal(report.gate.status,'passed');
  assert.deepEqual(report.types.map(item=>item.id).sort(),BUILDING_FAMILIES.flatMap(f=>f.types.map(t=>t.id)).sort());
  assert.deepEqual(report.cases.map(item=>item.id).sort(),ARCHITECTURE_CASES.map(item=>item.id).sort());
  assert.deepEqual(Object.keys(RESEARCH_PRESET_EXPECTATIONS).sort(),report.cases.map(item=>item.id).sort());
  assert.equal(report.summary.executed,report.types.length+report.cases.length);
  assert.equal(report.summary.typesWithProjectFailures,0);
  for(const item of [...report.types,...report.cases]){
    assert.equal(item.engineeringApproved,false);
    assert.equal(item.acceptance.engineeringApproved,false);
    assert.equal(item.metrics.geometryValid,true);
    assert.ok(item.projectChecks.length>0);
    assert.ok(item.projectCheckCounts.pending>0);
    assert.ok(item.typeRequirements.summary.pending>0);
    assert.ok(item.designQuality.programs.length>0);
    assert.ok(Number.isFinite(item.designQuality.averageAbsoluteRelativeDeviationPercent));
    assert.equal(item.designQuality.status,'pass');
    assert.equal(item.designQuality.acceptance.status,'pass');
    assert.match(item.projectSHA256,/^[a-f0-9]{64}$/);
  }
});

test('research negative fixtures retain their failed design checks without being labeled approved designs',()=>{
  const negatives=report.cases.filter(item=>item.projectCheckCounts.fail>0);
  assert.ok(negatives.length>0,'negative study fixtures are an intentional part of acceptance');
  for(const item of negatives){
    assert.equal(item.acceptance.status,'passed','only software fixture acceptance passed');
    assert.equal(item.acceptance.expectation.mode,'expected-design-failure');
    assert.equal(item.metrics.readyForCoordination,false);
    assert.equal(item.engineeringApproved,false);
    assert.match(item.acceptance.expectation.reason,/not a conforming design/);
    assert.equal(item.projectChecks.filter(check=>check.status==='fail').length,item.acceptance.expectation.expectedFailures.length);
  }
});

test('unexpected, disappeared and changed-identity research failures all block acceptance',()=>{
  const original=report.cases.find(item=>item.projectCheckCounts.fail>0);
  const expected=RESEARCH_PRESET_EXPECTATIONS[original.id];
  assert.deepEqual(validateDesignPresetRecord(original,expected),[]);
  const added=structuredClone(original);
  added.projectChecks.push({id:'unreviewed:',code:'unreviewed',source:'project-requirement',status:'fail'});
  assert.ok(validateDesignPresetRecord(added,expected).some(message=>message.includes('failure set differs')));
  const removed=structuredClone(original),index=removed.projectChecks.findIndex(check=>check.status==='fail');
  removed.projectChecks.splice(index,1);
  assert.ok(validateDesignPresetRecord(removed,expected).some(message=>message.includes('failure set differs')));
  const changed=structuredClone(original);
  changed.projectChecks.find(check=>check.status==='fail').id+='different-object';
  assert.ok(validateDesignPresetRecord(changed,expected).some(message=>message.includes('failure set differs')));
  assert.ok(validateDesignPresetRecord(original,null).some(message=>message.includes('missing explicit')));
});

test('geometry failures cannot be waived by adding them to a research expectation',()=>{
  const item=structuredClone(report.cases[0]);
  const failure={id:'wall-overlap:A,B',code:'wall-overlap',source:'geometry',status:'fail'};
  item.projectChecks.push(failure);
  item.metrics.geometryValid=false;
  const expectation={mode:'expected-design-failure',expectedFailures:[failure],engineeringApproved:false};
  assert.ok(validateDesignPresetRecord(item,expectation).some(message=>message.includes('geometry is invalid')));
});

test('missing professional pending states or fabricated approvals cannot turn defaults into accepted designs',()=>{
  const missing=structuredClone(report.types[0]);
  missing.projectChecks=missing.projectChecks.filter(check=>check.code!=='fire-review');
  assert.ok(validateDesignPresetRecord(missing,defaultExpectation).some(message=>message.includes('fire-review')));
  const approved=structuredClone(report.types[0]);approved.metrics.engineeringApproved=true;
  assert.ok(validateDesignPresetRecord(approved,defaultExpectation).some(message=>message.includes('never claim engineering approval')));
  const typeFailure=structuredClone(report.types[0]);
  typeFailure.typeRequirements.checks.push({id:'area.regression',status:'fail'});
  assert.ok(validateDesignPresetRecord(typeFailure,defaultExpectation).some(message=>message.includes('type requirements failed')));
  const qualityFailure=structuredClone(report.types[0]);
  qualityFailure.designQuality.status='fail';
  qualityFailure.designQuality.acceptance.status='fail';
  assert.ok(validateDesignPresetRecord(qualityFailure,defaultExpectation).some(message=>message.includes('target-area quality did not pass')));
});

test('current evidence binds to exact source bytes while retaining explicit execution identity',()=>{
  assert.equal(report.execution,'this-release');
  assert.equal(report.sourceRevision,'test-fixture-current-source');
  const root=path.resolve(import.meta.dirname,'..');
  for(const [file,expected] of Object.entries(report.sourceHashes))
    assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'),expected,file);
  assert.equal(report.engineeringApproved,false);
});
