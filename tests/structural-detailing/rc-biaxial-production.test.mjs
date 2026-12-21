import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesignProduction,createProductionTask,runDesignProduction} from '../../dist/core/design-production.js';
import {listProductionTools,productionCalculationBook} from '../../dist/core/production-tools.js';

const id='structure.rc.biaxial-strain';
test('professional task preserves assumed strain, signed resultants, units and calculation-book scope',async()=>{
  const example=listProductionTools().find(d=>d.id===id);
  const workspace=createDesignProduction({name:'截面方案数值验证'});workspace.requiredDisciplines=['structure'];
  const t=createProductionTask(id,{example:true});t.input.strain={center:-.001,gradientXPerMm:0,gradientYPerMm:0,source:'验证用均匀拉伸场'};
  workspace.tasks.push(t);
  const {tasks:[r]}=await runDesignProduction(workspace);
  assert.equal(r.status,'calculated');assert.equal(example.outputUnits['results.momentYKNm'],'kN·m');
  const v=r.result.results;
  assert.ok(Math.abs(v.axialKN+80)<1e-9);assert.ok(Math.abs(v.momentXKNm+13.6)<1e-9);assert.ok(Math.abs(v.momentYKNm+4.8)<1e-9);
  assert.equal(r.result.diagrams[0].lines.length,8);assert.deepEqual(r.result.diagrams[0].lines[0].a,[-.15,-.25]);
  assert.equal(v.strain.source,t.input.strain.source);assert.equal(r.result.engineeringApproved,false);
  const book=productionCalculationBook(id,t.input,r.result,{taskId:t.id});assert.match(book,/局部截面响应/);
  t.input.strain.center=.1;const failed=await runDesignProduction(workspace);assert.notEqual(failed.tasks[0].status,'calculated');
});

// WP-010/011: execute the same-source whole-building review in the existing specialist chain.
import './multi-surface-design-reference.test.mjs';
