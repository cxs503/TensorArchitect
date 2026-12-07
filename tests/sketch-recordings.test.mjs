/** Replays captured real provider responses. This test makes no live AI call. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleSketchRequest} from '../server/sketch-service.js';
import {createBuildingFromSketch,parseSketchDXF,sketchSHA256} from '../dist/core/sketch-intake.js';
import {listBimObjects} from '../dist/core/bim-model.js';
import {exportBIMIFC,importBIMIFC} from '../dist/core/bim-exchange.js';
import {exportBimDrawingDXF} from '../dist/core/bim-drawings.js';

const root=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,root));
const fixtures=JSON.parse(read('examples/sketch-intake/manifest.json')).cases;
const model='@cf/qwen/qwen3.8-27b';
async function replay(fixture,stage){
  const record=JSON.parse(read(`docs/validation/sketch-intake/qwen-${fixture.id}-${stage}.response.json`));
  const bytes=read('examples/sketch-intake/'+fixture.image),sha256=await sketchSHA256(bytes);
  assert.equal(sha256,fixture.imageSHA256);
  const request=new Request('https://test.local/api/sketch/recognize',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({image:{name:fixture.image,mime:'image/png',base64:bytes.toString('base64'),sha256}})});
  const response=await handleSketchRequest(request,{SKETCH_VISION_MODEL:model,AI:{run:async()=>record.result}});
  return {status:response.status,body:await response.json()};
}
const key=points=>points.map(p=>p.map(v=>Number(v.toFixed(6))).join(',')).sort().join('|');
const area=ring=>Math.abs(ring.reduce((s,p,i)=>{const q=ring[(i+1)%ring.length];return s+p[0]*q[1]-q[0]*p[1];},0)/2);

test('actual initial Qwen responses remain rejected for empty names despite correct geometry',async()=>{
  for(const fixture of fixtures){const out=await replay(fixture,'initial');assert.equal(out.status,422);assert.equal(out.body.error.code,'invalid_vision_candidate');assert.equal(out.body.candidate,undefined);}
});

test('recorded final Qwen geometry survives strict intake, explicit calibration, IFC and DXF readback',async()=>{
  for(const fixture of fixtures){
    const out=await replay(fixture,'final');assert.equal(out.status,200,JSON.stringify(out.body));
    const {candidate,run}=out.body;assert.equal(run.engineeringApproved,false);assert.equal(candidate.source.sha256,fixture.imageSHA256);assert.equal(candidate.walls.length,fixture.expectedWallCount);
    const expected=fixture.referencePixelVertices,edges=expected.map((p,i)=>key([p,expected[(i+1)%expected.length]])).sort();
    assert.deepEqual(candidate.walls.map(w=>key([w.start,w.end])).sort(),edges);assert.equal(area(candidate.outline),area(expected));
    assert.throws(()=>createBuildingFromSketch(candidate,{...fixture.confirmedFixtureOnlyInputs,calibration:fixture.calibration,geometryConfirmed:false}),/确认几何/);
    const project=createBuildingFromSketch(candidate,{name:fixture.id+' recorded vision validation',...fixture.confirmedFixtureOnlyInputs,calibration:fixture.calibration,geometryConfirmed:true});
    const slab=listBimObjects(project).find(o=>o.id==='sketch-slab');assert.ok(Math.abs(slab.quantities.area-fixture.referenceOutlineAreaM2)<1e-8);
    const restored=importBIMIFC(exportBIMIFC(project,{createdAt:'2026-12-07T00:00:00Z'}));assert.deepEqual(restored.project,project);
    const dxf=exportBimDrawingDXF(project),cad=parseSketchDXF(dxf,{name:fixture.id+'.dxf',sha256:await sketchSHA256(dxf)});
    assert.equal(cad.source.units,'mm');assert.ok(cad.walls.every(w=>!w.selected));
    const slabLines=cad.walls.filter(w=>w.layer==='TA_SLAB');
    // Existing coordination exporter is explicitly a wireframe projection:
    // its triangulated concave slab also exposes three internal diagonals.
    assert.equal(slabLines.length,fixture.id==='l-plan'?9:4);
    const maxY=Math.max(...expected.map(p=>p[1])),minX=Math.min(...expected.map(p=>p[0]));
    const mm=expected.map(([x,y])=>[(x-minX)*fixture.referenceMetresPerPixel*1000,(maxY-y)*fixture.referenceMetresPerPixel*1000]);
    const points=slabLines.flatMap(w=>[w.start,w.end]),origin=[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1]))];
    const relative=slabLines.map(w=>[w.start,w.end].map(p=>p.map((n,i)=>n-origin[i]))),edgesOut=new Set(relative.map(key)),vertices=new Set(mm.map(p=>key([p])));
    for(const [i,p]of mm.entries())assert.ok(edgesOut.has(key([p,mm[(i+1)%mm.length]])),'export preserves every real boundary edge');
    assert.ok(relative.flat().every(p=>vertices.has(key([p]))),'wireframe adds no footprint vertices');
  }
});
