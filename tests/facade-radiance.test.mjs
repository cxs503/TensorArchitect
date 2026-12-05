import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {evaluateScene} from '../dist/core/facade-solver.js';

// Committed measurements from an ACTUAL external-engine execution. This suite does
// not claim to start Radiance in CI; rerun reference-facade-radiance.py to renew them.
const root=new URL('../',import.meta.url);
const reference=JSON.parse(readFileSync(new URL('../docs/facade-radiance-validation.json',import.meta.url),'utf8'));

test('v0.2 archived Radiance evidence is executed, versioned and bound to the current solver sources',()=>{
  assert.equal(reference.status,'executed');assert.equal(reference.passed,true);
  assert.equal(reference.pyradianceVersion,'1.3.1');assert.match(reference.radianceVersion,/RADIANCE/);
  assert.equal(reference.cases.length,4);
  for(const [path,expected] of Object.entries(reference.sourceSha256)){
    const actual=createHash('sha256').update(readFileSync(new URL(path,root))).digest('hex');
    assert.equal(actual,expected,`${path}: the independent-engine record is stale; rerun the actual reference script`);
  }
  assert.equal(reference.cases.reduce((n,c)=>n+c.randomRays.count,0),12000);
  assert.equal(reference.cases.reduce((n,c)=>n+c.randomRays.mismatches,0),0);
});

test('v0.2 current instantaneous direct solver agrees with recorded Radiance -I measurements in four scenes',()=>{
  for(const fixture of reference.cases){
    const result=evaluateScene(fixture.scene,{quality:'fine'});
    for(const [i,w] of result.windows.entries()){
      const measured=fixture.instantIrradiance.windows[i];assert.equal(w.id,measured.id);
      const actual=result.scene.scenario.dni*result.sun.local.n*w.instantSunlitFraction;
      assert.ok(Math.abs(actual-measured.radianceWm2)<=reference.tolerances.instantIrradianceAbsoluteWm2,`${fixture.id}/${w.id}: direct irradiance mismatch`);
    }
  }
});

test('v0.2 current fine integration agrees with denser, separately sampled Radiance solar/sky references',()=>{
  const fixture=reference.cases.find(c=>c.id==='default'),result=evaluateScene(fixture.scene,{quality:'fine'});
  for(const [i,w] of result.windows.entries()){
    const measured=fixture.denseReference.windows[i];assert.equal(w.id,measured.id);
    assert.ok(Math.abs(w.incidentKWhM2-measured.incidentKWhM2)/measured.incidentKWhM2<=reference.tolerances.denseIncidentRelative);
    assert.ok(Math.abs(w.skyView-measured.skyView)<=reference.tolerances.denseSkyAbsolute);
  }
});
