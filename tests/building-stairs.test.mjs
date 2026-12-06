import test from 'node:test';
import assert from 'node:assert/strict';
import {createBuildingProject} from '../dist/core/building-project.js';
import {deriveStairGeometry,subtractRectangles,STAIR_DESIGN_BASIS} from '../dist/core/building-stairs.js';
import {stairFixture,multibuildingStairFixture} from './stair-fixtures.mjs';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);

test('default aligned stair spaces derive real uniform flights, mid-landings and unfilled floor openings without changing inputs',()=>{
  const p=createBuildingProject(),before=structuredClone(p),r=deriveStairGeometry(p);
  assert.equal(r.summary.modeledConnections,2);assert.equal(r.summary.flightCount,4);assert.equal(r.summary.landingCount,2);assert.equal(r.summary.openingCount,2);
  assert.equal(r.summary.geometryComplete,true);assert.equal(r.engineeringApproved,false);assert.match(r.assumptions.source,/not a statutory/);
  for(const s of r.stairs){assert.equal(s.kind,'half-turn');near(s.riserHeight*s.riserCount,s.rise);for(const f of s.flights){assert.equal(f.boxes.length,f.risers-1);for(const [i,b] of f.boxes.entries())near(b.z+b.height,f.startElevation+(i+1)*f.riserHeight);}assert.ok(s.minimumGeometricHeadroom>=STAIR_DESIGN_BASIS.minHeadroom);}
  assert.deepEqual(p,before);
});

test('opposite-side doors select a true straight flight in either horizontal orientation',()=>{
  for(const options of [{width:1.4,depth:9,sides:['south','north']},{width:9,depth:1.4,sides:['west','east']}]){
    const r=deriveStairGeometry(stairFixture(options));assert.equal(r.summary.modeledConnections,1,JSON.stringify(r.checks));const s=r.stairs[0];assert.equal(s.kind,'straight');assert.equal(s.flights.length,1);assert.equal(s.landings.length,0);near(s.flights[0].endElevation-s.flights[0].startElevation,s.rise);assert.ok(s.entryLandingDepth>=1.2);
  }
});

test('exact 4.2 metre rise uses 24 risers without floating-point over-allocation at the declared 0.175 limit',()=>{
  const r=deriveStairGeometry(stairFixture({height:4.2,width:2.6,depth:5.48}));assert.equal(r.stairs.length,1,JSON.stringify(r.checks));assert.equal(r.stairs[0].riserCount,24);near(r.stairs[0].riserHeight,.175);near(r.stairs[0].requiredDepth,5.48);
});

test('too-small stair envelopes return measured failures and do not fabricate steps or slab openings',()=>{
  const r=deriveStairGeometry(stairFixture({width:2,depth:4}));assert.equal(r.stairs.length,0);assert.equal(r.openings.length,0);assert.equal(r.summary.geometryComplete,false);assert.ok(r.checks.some(c=>c.code==='stair-fit'&&c.status==='fail'&&/需要/.test(c.message)));
});

test('missing upper core, discontinuous level, missing doorway and low door reject the corresponding connection',()=>{
  for(const [mutate,code] of [[p=>p.spaces[1].x+=.3,'stair-alignment'],[p=>p.levels[1].elevation+=.4,'stair-level-continuity'],[p=>p.openings.pop(),'stair-door-connection'],[p=>p.openings[0].height=1.7,'stair-headroom']]){
    const p=stairFixture();mutate(p);const r=deriveStairGeometry(p);assert.equal(r.stairs.length,0);assert.equal(r.openings.length,0);assert.ok(r.checks.some(c=>c.code===code&&c.status==='fail'),JSON.stringify(r.checks));
  }
});

test('actual overhead-solid intersections reject a reversing straight stair on successive storeys',()=>{
  const p=stairFixture({width:1.4,depth:9,sides:['south','north','south']}),r=deriveStairGeometry(p);
  assert.ok(r.checks.some(c=>c.code==='stair-headroom'&&c.status==='fail'&&/实际踏步/.test(c.message)),JSON.stringify(r.checks));
  assert.equal(r.stairs.some(s=>s.fromLevelId===p.levels[0].id),false);
  assert.equal(r.openings.some(s=>s.levelId===p.levels[0].id),false);
});

test('separate buildings retain their own level heights, door orientation and project elevations',()=>{
  const p=multibuildingStairFixture(),r=deriveStairGeometry(p);assert.equal(r.stairs.length,2,JSON.stringify(r.checks));assert.equal(new Set(r.stairs.map(s=>s.buildingId)).size,2);
  const other=r.stairs.find(s=>s.buildingId.startsWith('SECOND-'));near(other.rise,3.2);near(other.flights[0].startElevation,1.7);assert.equal(other.kind,'straight');
});

test('slab subtraction preserves area with overlapping holes and does not retain a covering cell',()=>{
  const holes=[{x:1,y:1,width:3,depth:2},{x:3,y:1,width:3,depth:2}],cells=subtractRectangles({x:0,y:0,width:10,depth:8},holes);
  near(cells.reduce((n,r)=>n+r.width*r.depth,0),70);
  for(const c of cells)for(const h of holes)assert.equal(Math.min(c.x+c.width,h.x+h.width)-Math.max(c.x,h.x)>1e-6&&Math.min(c.y+c.depth,h.y+h.depth)-Math.max(c.y,h.y)>1e-6,false);
});
