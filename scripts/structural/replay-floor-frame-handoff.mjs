/** Reproduce the fixed public isolated frame outputs, not the full BIM wrapper.
 * The aaaa... source digest is a synthetic placeholder, not a verified BIM digest.
 * Do not replace receipts automatically when an engine or runtime changes.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runFrame3DLoadCombinations,exportFrame3DCalculationHTML} from '../../dist/core/structural-frame3d.js';
const base=new URL('../../docs/work-packages/WP-010/floor-frame-handoff-20261215/',import.meta.url);
const read=name=>readFileSync(new URL(name,base),'utf8');
for(const [suffix,height] of [['3m',3],['3p2m',3.2]]){
 const model=JSON.parse(read('model-'+suffix+'.json'));
 const result=runFrame3DLoadCombinations(model),c=result.combinations[0];
 assert.equal(result.status,'calculated');
 assert.equal(result.engineeringApproved,false);
 assert.equal(result.readyForConstruction,false);
 const reaction=c.nodes.reduce((s,n)=>s+n.reactionForces[2],0);
 const expected=-18500*4*height/(200e9*.15);
 assert.ok(Math.abs(reaction-37000)<1e-6);
 assert.ok(Math.abs(c.nodes.find(n=>n.id==='N40').displacement[2]-expected)<1e-12);
 for(const k of ['relativeForce','relativeMoment','relativeGlobalForce','relativeGlobalMoment'])assert.ok(c.residuals[k]<=1e-8);
 assert.equal(JSON.stringify(result)+'\n',read('calculation-'+suffix+'.json'),'Fixed raw output changed; inspect engine/runtime');
 assert.equal(exportFrame3DCalculationHTML(model),read('calculation-'+suffix+'.html'),'Fixed HTML output changed; inspect engine/runtime');
 console.log(JSON.stringify({suffix,reaction,expected,rawAndHtmlExact:true}));
}
