import test from 'node:test';
import assert from 'node:assert/strict';
import {createIntegratedBimProject} from '../dist/core/bim-integrated-example.js';
import {listBimObjects,bimQuantities,runBimChecks} from '../dist/core/bim-model.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';

test('integrated fixture assigns real stair flights and landing slabs and preserves unknown material prices',()=>{
  const p=createIntegratedBimProject(),objects=listBimObjects(p),q=bimQuantities(p),checks=runBimChecks(p);assert.equal(objects.length,106);assert.equal(checks.summary.missingMaterials,0);assert.equal(q.totals.unknownMassCount,0);assert.equal(q.totals.physicalCount,98);assert.ok(q.totals.unpricedCount>0);assert.ok(q.totals.unknownCarbonCount>0);
  const landings=objects.filter(o=>o.id.endsWith('-landing'));assert.equal(landings.length,2);for(const o of landings){assert.equal(o.category,'slab');assert.equal(o.materialId,'AM-CONCRETE');assert.ok(Math.abs(o.quantities.netVolume-.54)<1e-9);const row=q.rows.find(r=>r.id===o.id);assert.ok(Math.abs(row.mass-1296)<1e-6);}
  for(const o of objects.filter(o=>o.id.startsWith('CORE-')&&o.category==='door'))assert.equal(o.materialId,'AM-FRAME');
});

test('integrated fixture has actual referenced stair floor holes and actual declared structural / service members',()=>{
  const p=createIntegratedBimProject(),stairs=deriveStairGeometry(p);assert.equal(stairs.summary.geometryComplete,true);assert.deepEqual(stairs.openings.map(o=>o.slabId),['A0-S','A1-S']);assert.equal(stairs.summary.flightCount,4);assert.equal(p.bim.engineering.mep.edges[0].objectId,p.bim.elements.find(e=>e.category==='pipe').id);assert.equal(p.bim.engineering.structure.members[0].objectId,p.bim.elements.find(e=>e.category==='beam').id);
});
