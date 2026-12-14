import test from 'node:test';
import assert from 'node:assert/strict';
import {createAuthoringDemoProject} from '../../dist/core/bim-authoring-commands.js';
import {browserSHA256} from '../../dist/core/browser-ids.js';
import {wallStripInputTemplate,measureWallStripResistance} from '../../dist/core/structural-detailing/wall-strip-resistance.js';

async function prepare() {
  const p=createAuthoringDemoProject(),id=p.bim.authoring.walls[0].id,raw=new Uint8Array([1,2,3]);
  const spec=wallStripInputTemplate(p,id),source='Synthetic declared material and layer assumptions';
  spec.sourceSHA256=await browserSHA256(raw);
  spec.basis=source;
  Object.assign(spec.section,{widthMm:500,source,concrete:{strengthMPa:25,peakStrain:.002,ultimateStrain:.003,source},
    steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.025,source},
    layers:[20,spec.section.depthMm-20].map((centerMm,i)=>({id:'B'+i,areaMm2:125,thicknessMm:10,centerMm,source}))});
  return {p,id,raw,spec};
}
test('native wall template and measured source bind resistance without a design demand',async()=>{
  const {p,id,raw,spec}=await prepare();
  spec.referenceAxialKN.push(1e8);
  const r=await measureWallStripResistance(p,id,spec,raw);
  assert.equal(r.cuts[1].bounds,null);
  assert.ok(r.cuts[0].bounds.maxMomentKNm>0);
  assert.ok(Math.abs(r.cuts[0].bounds.maxMomentKNm+r.cuts[0].bounds.minMomentKNm)<1e-8);
  assert.equal(r.inputSHA256.length,64);
  assert.equal(r.designDemandChecked,false);
  assert.equal(r.engineeringApproved,false);
});
test('changed wall, model revision, source or physical section cannot reuse a result',async()=>{
  const {p,id,raw,spec}=await prepare();
  for(const edit of [s=>s.revision++,s=>s.projectKey='other',s=>s.wallId='other',s=>s.sourceSHA256='a'.repeat(64),
    s=>s.section.depthMm++,s=>s.section.widthMm=100000,s=>s.referenceAxialKN=[]]){
    const copy=structuredClone(spec);edit(copy);
    await assert.rejects(()=>measureWallStripResistance(p,id,copy,raw));
  }
});
