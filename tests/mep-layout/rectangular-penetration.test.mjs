import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hashJSON} from '../../dist/core/production-data.js';
import {createBimProject,applyBimCommands} from '../../dist/core/bim-model.js';
import {elementGeometry} from '../../dist/core/bim-geometry.js';
import {fullRectangularSlabSweep as sweep,checkRectangularPenetrations as check} from '../../dist/core/mep-layout/rectangular-penetration.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<=1e-8,`${a} != ${b}`);
const ring=(x,y,X,Y)=>[[x,y],[X,y],[X,Y],[x,Y]];
function fixture(){return {project:{format:'tensorarchitect-building',schemaVersion:2,units:'m',id:'P',revision:2,buildings:[{id:'B',x:10,y:20}],levels:[{id:'L',buildingId:'B',elevation:4}],bim:{systems:[{id:'AIR',discipline:'mechanical'},{id:'POWER',discipline:'electrical'}],elements:[{id:'D',levelId:'L',phase:'new',category:'duct',systemId:'AIR',geometry:{kind:'segment',section:'rectangle',start:[2,2,-2],end:[2,2,2],width:.4,height:.2,wallThickness:.01}},{id:'S',levelId:'L',phase:'existing',category:'slab',geometry:{kind:'extrusion',profile:ring(0,0,5,5),holes:[ring(1.6,1.7,2.4,2.3)],z:0,height:.3}}]}},crossings:[{segmentId:'D',slabId:'S',geometrySource:'synthetic explicit geometry',wrappingM:.025,wrappingSource:'fixture wrapping',allowanceM:.025,allowanceSource:'fixture allowance'}]};}
const run=async input=>check({...input,expectedProjectSHA256:await hashJSON(input.project)});
// Independent reference: build 8 vertices with explicit closed-form transverse
// axes, then intersect all 12 finite prism edges with a horizontal plane.
function reference(a,b,z,w,h){const [dx,dy,dz]=b.map((q,i)=>q-a[i]),L=Math.hypot(dx,dy,dz),[l,m,n]=[dx/L,dy/L,dz/L];let X,Y;
  if(Math.abs(n)>.99){const t=Math.hypot(l,n);X=[n/t,0,-l/t];Y=[-m*l/t,t,-m*n/t];}else{const t=Math.hypot(l,m);X=[-m/t,l/t,0];Y=[-n*l/t,-n*m/t,t];}
  const vs=[a,b].flatMap(p=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j])=>p.map((q,k)=>q+i*w/2*X[k]+j*h/2*Y[k])));
  const edges=[[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
  return edges.flatMap(([i,j])=>{const p=vs[i],q=vs[j];if((p[2]-z)*(q[2]-z)>=0)return [];const t=(z-p[2])/(q[2]-p[2]);return [p.map((v,k)=>v+t*(q[k]-v))];});}
test('vertical and oblique exact widths and section axes',()=>{const v=sweep([0,0,-2],[0,0,2],0,.3,.4,.2);near(v.sweptXY.max[0]-v.sweptXY.min[0],.4);near(v.sweptXY.max[1]-v.sweptXY.min[1],.2);const o=sweep([-1,0,-2],[1,0,2],0,.3,.4,.2);near(o.sweptXY.max[0]-o.sweptXY.min[0],.15+.2*Math.sqrt(1.25));near(o.sweptXY.max[1]-o.sweptXY.min[1],.4);});
test('120 finite prism clipping references, orientation switch and reversed endpoints',()=>{let seed=14321;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);for(let i=0;i<120;i++){const a=[10,20,-5],angle=rand()*2*Math.PI,s=i<4?[.141,.143,.145,.147][i]:rand()*3,b=[10+10*s*Math.cos(angle),20+10*s*Math.sin(angle),5];if(i%2)[a[0],a[1],a[2],b[0],b[1],b[2]]=[...b,...a];const w=.1+rand(),h=.1+rand(),r=sweep(a,b,-.2,.4,w,h),all=[];for(const z of [-.2,0,.4]){const p=reference(a,b,z,w,h);assert.equal(p.length,4);all.push(...p);if(z!==0){const actual=z<0?r.bottomCornersM:r.topCornersM;for(const q of p)assert.ok(actual.some(v=>Math.hypot(...q.map((x,k)=>x-v[k]))<=1e-8));}}for(let k=0;k<2;k++){near(r.sweptXY.min[k],Math.min(...all.map(p=>p[k])));near(r.sweptXY.max[k],Math.max(...all.map(p=>p[k])));}}});
test('world coordinates, distinct wrapping and allowance, candidate corners',async()=>{const r=await run(fixture()),c=r.checks[0];assert.equal(c.status,'clear-for-declared-crossing');near(c.candidateOpening.widthM,.5);near(c.candidateOpening.depthM,.3);near(c.candidateOpening.minM[0],11.75);near(c.candidateOpening.minM[1],21.85);near(c.candidateOpening.topCornersM[0][2],4.3);assert.equal(r.engineeringApproved,false);assert.equal(r.readyForConstruction,false);assert.equal(r.scopeClear,true);});
test('actual opening states, distinct holes and explicit tray system',async()=>{for(const [x,status] of [[.19,'bare-not-contained'],[.2,'bare-boundary-review'],[.21,'wrapping-not-contained'],[.225,'wrapping-boundary-review'],[.24,'allowance-insufficient'],[.25,'allowance-boundary-review'],[.26,'clear-for-declared-crossing']]){const f=fixture();f.project.bim.elements[1].geometry.holes=[ring(2-x,1.5,2+x,2.5),ring(.3,.3,.8,.8)];assert.equal((await run(f)).checks[0].status,status);}const f=fixture();f.project.bim.elements[0].category='cabletray';f.project.bim.elements[0].systemId='POWER';f.project.bim.elements[1].geometry.holes=[];assert.equal((await run(f)).checks[0].status,'no-modeled-opening');});
test('finite endcaps, nearly horizontal, invalid dimensions and actual edge reject',async()=>{assert.throws(()=>sweep([0,0,-.05],[1,0,1],0,.3,.4,.5),/endcaps/);assert.throws(()=>sweep([0,0,0],[10,0,.001],0,.3,.4,.2),/near-horizontal/);assert.throws(()=>sweep([0,0,-1],[0,0,1],0,.3,0,.2));const f=fixture();f.project.bim.elements[0].geometry.start[0]=.1;f.project.bim.elements[0].geometry.end[0]=.1;await assert.rejects(run(f),/outer-edge/);});
test('invalid system, missing sources, nonrectangular or overlapping holes reject',async()=>{for(const mutate of [f=>f.project.bim.elements[0].systemId='POWER',f=>delete f.crossings[0].wrappingSource,f=>f.project.bim.elements[1].geometry.holes=[[[1,1],[2,1],[2.3,2],[1,2]]],f=>f.project.bim.elements[1].geometry.holes.push(ring(2,2,3,3)),f=>f.crossings.push(structuredClone(f.crossings[0])),f=>f.crossings[0].allowanceM=-1,f=>f.project.bim.elements[0].phase='demolished']){const f=fixture();mutate(f);await assert.rejects(run(f));}});
test('actual JSON edit/save/reopen rejects old digest, then recalculates changed geometry',async()=>{const f=fixture(),old=await hashJSON(f.project),dir=await mkdtemp(join(tmpdir(),'rect-penetration-'));try{const file=join(dir,'project.json');await writeFile(file,JSON.stringify(f.project));const p=JSON.parse(await readFile(file,'utf8'));p.bim.elements[0].geometry.width=.8;await writeFile(file,JSON.stringify(p));f.project=JSON.parse(await readFile(file,'utf8'));await assert.rejects(check({...f,expectedProjectSHA256:old}),/stale/);const r=await run(f);assert.equal(r.checks[0].status,'bare-boundary-review');assert.notEqual(r.projectSHA256,old);}finally{await rm(dir,{recursive:true,force:true});}});

// Cut the original four longitudinal edges of the actual hollow BIM mesh.
// The outer vertices precede the inner ring on each end face.
function meshSection(mesh, z) {
  const endOffset = mesh.vertices.length / 2;
  return mesh.vertices.slice(0, 4).map((a, i) => {
    const b = mesh.vertices[endOffset + i];
    const t = (z - a[2]) / (b[2] - a[2]);
    assert.ok(t > 0 && t < 1);
    return a.map((value, k) => value + t * (b[k] - value));
  });
}

function locatedCrossing(x, elevation, endX, reverse) {
  const raw = createBimProject({id:'P', floorCount:2});
  raw.buildings[0].x = x;
  raw.buildings[0].y = 12;
  raw.site.width = x + raw.buildings[0].width + 10;
  for (const level of raw.levels) level.elevation += elevation;
  const [ductLevel, slabLevel] = raw.levels;
  const endpoints = [[2,2,-1], [endX,2,2]];
  if (reverse) endpoints.reverse();
  const project = applyBimCommands(raw, [
    {op:'add', collection:'systems', value:{id:'AIR', name:'Air', discipline:'mechanical'}},
    {op:'add', collection:'elements', value:{
      id:'D', name:'Duct', category:'duct', levelId:ductLevel.id, systemId:'AIR',
      geometry:{kind:'segment', section:'rectangle', start:endpoints[0], end:endpoints[1],
        width:0.8, height:0.2, wallThickness:0.01}
    }},
    {op:'add', collection:'elements', value:{
      id:'S', name:'Slab', category:'slab', levelId:slabLevel.id,
      geometry:{kind:'extrusion', profile:ring(0,0,5,5), holes:[ring(1.7,1.86,2.63,2.14)],
        z:ductLevel.elevation - slabLevel.elevation, height:0.3}
    }}
  ]);
  return {project, crossings:[{
    segmentId:'D', slabId:'S', geometrySource:'synthetic modeled objects',
    wrappingM:0, wrappingSource:'no wrapping in fixture',
    allowanceM:0, allowanceSource:'bare fit only'
  }]};
}

test('actual BIM mesh and opening status stay aligned at the section-axis threshold under building translation', async () => {
  const boundaryX = 2.4274768478686624;
  for (const [endX, expected] of [
    [boundaryX, 'bare-not-contained'],
    [boundaryX - 1e-10, 'clear-for-declared-crossing'],
    [boundaryX + 1e-10, 'bare-not-contained']
  ]) {
    for (const [x, elevation] of [[0,0], [22,0], [100,4.1]]) {
      for (const reverse of [false, true]) {
        const input = locatedCrossing(x, elevation, endX, reverse);
        const {project} = input;
        const mesh = elementGeometry(project.bim.elements.find(e => e.id === 'D'), project);
        const slab = project.bim.elements.find(e => e.id === 'S');
        const slabMesh = elementGeometry(slab, project);
        const [check] = (await run(input)).checks;
        const all = [];
        for (const [z, section] of [[slabMesh.bounds.min[2], check.bare.bottomCornersM],
                                    [slabMesh.bounds.max[2], check.bare.topCornersM]]) {
          const cut = meshSection(mesh, z);
          all.push(...cut);
          for (const p of cut)
            assert.ok(section.some(q => Math.hypot(...q.map((v, k) => p[k] - v)) <= 1e-8),
              'section corner differs from the actual BIM mesh for x=' + x + ', endX=' + endX);
        }
        for (const k of [0, 1]) {
          near(check.candidateOpening.minM[k], Math.min(...all.map(p => p[k])));
          near(check.candidateOpening.maxM[k], Math.max(...all.map(p => p[k])));
        }
        assert.equal(check.status, expected);
      }
    }
  }
});
