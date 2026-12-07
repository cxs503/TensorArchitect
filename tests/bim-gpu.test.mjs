import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareBimGpuGeometry,bimGpuProjection} from '../dist/bim-gpu-renderer.js';

const surface=(id,z=0,alpha=1)=>({id,kind:'bim',fill:'#80a0c0',alpha,points:[[0,0,z],[2,0,z],[2,2,z],[0,2,z]]});

test('GPU preparation preserves semantic IDs, separates alpha and rebases survey coordinates before Float32 conversion',()=>{
  const a=surface('opaque',3),b=surface('glass',4,.5);for(const f of[a,b])for(const p of f.points){p[0]+=1e9;p[1]+=2e9;}
  const g=prepareBimGpuGeometry([b,a,surface('invisible',8,0)]);
  assert.equal(g.triangles,4);assert.equal(g.opaqueVertices,6);assert.equal(g.transparentVertices,6);assert.deepEqual(g.objects.map(o=>o.id),['glass','opaque']);
  assert.deepEqual(g.bounds,{min:[1e9,2e9,3],max:[1e9+2,2e9+2,4]});assert.deepEqual([...g.data.slice(0,3)],[-1,-1,-.5]);assert.equal(g.data[6],1);assert.equal(g.data[66],.5);
  assert.equal(g.uploadBytes,g.data.byteLength+g.lines.byteLength);
});

test('GPU budget rejects the complete input rather than silently omitting geometry',()=>{
  assert.throws(()=>prepareBimGpuGeometry([surface('one'),surface('two')],{maxTriangles:3}),/budget exceeded/);
  assert.throws(()=>prepareBimGpuGeometry([{...surface('one'),points:[[0,0,0],[NaN,0,0],[1,1,0]]}]),/finite/);
  assert.throws(()=>prepareBimGpuGeometry([{...surface('one'),alpha:NaN}]),/finite/);
  const noEdges=prepareBimGpuGeometry([surface('one')],{outlineTriangleLimit:1});assert.equal(noEdges.lines.length,0);assert.equal(noEdges.triangles,2);
});

test('orthographic matrix and screen projection agree for corners, rotation and pan without transforming every model face',()=>{
  const bounds={min:[1e9,2e9,-5],max:[1e9+30,2e9+20,12]};
  for(const yaw of[-1,.3,2])for(const pitch of[.25,Math.PI/2]){
    const options={width:1200,height:800,yaw,pitch,zoom:.7,pan:{x:10,y:-4},pixelScale:1.5},p=bimGpuProjection(bounds,options),m=p.matrix;
    for(const x of[bounds.min[0],bounds.max[0]])for(const y of[bounds.min[1],bounds.max[1]])for(const z of[bounds.min[2],bounds.max[2]]){
      const q=[x,y,z],v=q.map((n,i)=>n-p.origin[i]),s=p.projectPoint(q),glX=m[0]*v[0]+m[4]*v[1]+m[8]*v[2]+m[12],glY=m[1]*v[0]+m[5]*v[1]+m[9]*v[2]+m[13],glZ=m[2]*v[0]+m[6]*v[1]+m[10]*v[2];
      assert.ok(Math.abs((glX+1)*600-s.x)<.0001);assert.ok(Math.abs((1-glY)*400-s.y)<.0001);assert.ok(Math.abs(glZ)<1);assert.ok(s.x>0&&s.x<1200&&s.y>0&&s.y<800);
    }
  }
  assert.throws(()=>bimGpuProjection(bounds,{width:800,height:600,yaw:NaN}),/camera invalid/);
});
