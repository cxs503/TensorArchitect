import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectPortFace} from '../../dist/core/hvac/equipment-port-fit.js';

const box={kind:'box',x:0,y:0,z:0,width:1,depth:1,height:1,rotation:0};
const rectangularDuct={kind:'segment',fromM:[0,.5,.5],toM:[-1,.5,.5],section:'rectangle',width:.32,height:.22,wallThickness:.01};
const rectangle={section:'rectangle',widthM:.3,heightM:.2,normalM:[-1,0,0],widthAxisM:[0,1,0],ductWidthAxisM:[0,1,0],source:'public synthetic port-frame fixture v1'};
const rect=()=>inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',rectangle);

test('rectangular clear opening: independent area and face-edge reference',()=>{
 const r=rect();
 assert.equal(r.status,'clear-opening-fit');
 assert.deepEqual(r.issues,[]);
 assert.ok(Math.abs(r.openingAreaM2-.06)<1e-12);
 assert.ok(Math.abs(r.ductAreaM2-.06)<1e-12);
 assert.ok(Math.abs(r.minFaceEdgeClearanceM-.35)<1e-12);
 assert.ok(Math.abs(r.normalDot-1)<1e-12);
});

test('reversed face normal and endpoint displacement are rejected independently',()=>{
 const reversed=inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',{...rectangle,normalM:[1,0,0]});
 assert.equal(reversed.status,'requires-correction');
 assert.ok(reversed.issues.includes('opening-face-mismatch'));
 assert.ok(reversed.issues.includes('duct-normal-mismatch'));
 const shifted=inspectPortFace(box,[0,0,0],[0,.5,.5],{...rectangularDuct,fromM:[.01,.5,.5]},rectangularDuct,'from',rectangle);
 assert.ok(shifted.issues.includes('endpoint-gap'));
});

test('rectangular roll and clear-section mismatch remain explicit',()=>{
 // A non-orthogonal frame cannot fit merely by exchanging width and height.
 const rolled=inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',{...rectangle,ductWidthAxisM:[0,Math.SQRT1_2,Math.SQRT1_2]});
 assert.equal(rolled.status,'requires-correction');
 assert.ok(rolled.issues.includes('rectangle-roll-mismatch'));
 // A quarter-turn is geometrically admissible only when the rectangular dimensions swap.
 const quarter={...rectangle,ductWidthAxisM:[0,0,1]};
 const wrong=inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',quarter);
 assert.equal(wrong.status,'requires-correction');
 assert.ok(wrong.issues.includes('clear-section-mismatch'));
 const swapped=inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',{...quarter,widthM:.2,heightM:.3});
 assert.equal(swapped.status,'clear-opening-fit');
 assert.deepEqual(swapped.issues,[]);
 assert.ok(Math.abs(swapped.openingAreaM2-.06)<1e-12);
 assert.ok(Math.abs(swapped.ductAreaM2-.06)<1e-12);
 assert.ok(Math.abs(swapped.minFaceEdgeClearanceM-.35)<1e-12);
 const undersized=inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',{...rectangle,widthM:.28});
 assert.ok(undersized.issues.includes('clear-section-mismatch'));
});

test('circular opening matches the net circular duct section',()=>{
 const duct={kind:'segment',fromM:[0,.5,.5],toM:[-1,.5,.5],section:'circle',diameter:.22,wallThickness:.01};
 const r=inspectPortFace(box,[0,0,0],[0,.5,.5],duct,duct,'from',{section:'circle',diameterM:.2,normalM:[-1,0,0],source:'public synthetic circular port-frame fixture v1'});
 assert.equal(r.status,'clear-opening-fit');
 assert.ok(Math.abs(r.openingAreaM2-Math.PI*.01)<1e-12);
 assert.ok(Math.abs(r.ductAreaM2-Math.PI*.01)<1e-12);
});

test('zero normals and non-finite geometry fail closed',()=>{
 assert.throws(()=>inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',{...rectangle,normalM:[0,0,0]}),RangeError);
 assert.throws(()=>inspectPortFace(box,[0,0,0],[0,.5,.5],rectangularDuct,rectangularDuct,'from',{...rectangle,widthM:NaN}),RangeError);
});
