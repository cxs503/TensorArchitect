import test from 'node:test';
import assert from 'node:assert/strict';
import {createBimProject,createBimDemoProject,applyBimCommands,listBimObjects} from '../dist/core/bim-model.js';
import {normalizeBuildingProject,wallLength} from '../dist/core/building-project.js';
import {deriveStairGeometry} from '../dist/core/building-stairs.js';
import {geometryClashes,geometrySection,elementGeometry} from '../dist/core/bim-geometry.js';

const near=(a,b,tol=1e-7)=>assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`);

test('BIM physical coordination uses the actual hosted wall opening, not its full bounding box',()=>{
  const p=createBimProject(),opening=p.openings.find(o=>o.kind==='door'),wall=p.walls.find(w=>w.id===opening.wallId),length=wallLength(wall),u=[(wall.x2-wall.x1)/length,(wall.y2-wall.y1)/length],n=[-u[1],u[0]],center=[wall.x1+u[0]*(opening.offset+opening.width/2),wall.y1+u[1]*(opening.offset+opening.width/2)],z=opening.sill+opening.height/2;
  const geometry={kind:'segment',start:[center[0]-n[0],center[1]-n[1],z],end:[center[0]+n[0],center[1]+n[1],z],section:'circle',diameter:.1,wallThickness:.005};
  const next=applyBimCommands(p,[{op:'add',collection:'elements',value:{id:'PIPE-OPENING',name:'穿洞校验',category:'pipe',levelId:wall.levelId,geometry}}]),objects=listBimObjects(next),host=objects.find(o=>o.id===wall.id),pipe=objects.find(o=>o.id==='PIPE-OPENING');
  assert.ok(host.parts.length>1);assert.equal(geometryClashes([host,pipe],{tolerance:.0001}).clashes.length,0);
  const above=structuredClone(geometry);above.start[2]=above.end[2]=opening.sill+opening.height+.2;const blocked={id:'BLOCKED',...elementGeometry({levelId:wall.levelId,geometry:above},p)};
  assert.equal(geometryClashes([host,blocked],{tolerance:.0001}).clashes[0]?.kind,'hard');
});

test('BIM slab staircase void is physically empty and its section cancels partial cell interfaces',()=>{
  const p=createBimDemoProject(),stairs=deriveStairGeometry(p),hole=stairs.openings[0],slab=listBimObjects(p).find(o=>o.id===hole.slabId),level=p.levels.find(l=>l.id===hole.levelId),building=p.buildings.find(b=>b.id===level.buildingId);
  assert.ok(hole&&slab.parts.length>1);const centerZ=hole.z-level.elevation+hole.thickness/2;
  const voidProbe={id:'VOID-PROBE',...elementGeometry({levelId:level.id,geometry:{kind:'box',x:hole.x+.1,y:hole.y+.1,z:centerZ-.025,width:.05,depth:.05,height:.05}},p)};
  assert.equal(geometryClashes([slab,voidProbe],{tolerance:0}).clashes.length,0);
  const solidProbe={id:'SOLID-PROBE',...elementGeometry({levelId:level.id,geometry:{kind:'box',x:building.width/2,y:building.depth/2,z:centerZ-.025,width:.05,depth:.05,height:.05}},p)};
  assert.equal(geometryClashes([slab,solidProbe],{tolerance:0}).clashes[0]?.kind,'hard');
  const cut=geometrySection([slab],{axis:'z',position:hole.z+hole.thickness/2})[0],length=cut.segments.reduce((s,[a,b])=>s+Math.hypot(...a.map((v,i)=>v-b[i])),0),allHoles=stairs.openings.filter(h=>h.slabId===slab.id);
  near(length,2*(building.width+building.depth)+allHoles.reduce((s,h)=>s+2*(h.width+h.depth),0));assert.equal(cut.segments.length,4+4*allHoles.length);
});

test('BIM wall quantity subtracts the union of overlapping explicit openings and cancels partition surfaces',()=>{
  const p=createBimProject(),wall=p.walls.find(w=>w.kind==='external'&&wallLength(w)>8);p.openings=p.openings.filter(o=>o.wallId!==wall.id);
  for(const [id,offset] of [['UNION-A',1],['UNION-B',2]])p.openings.push({id,name:id,wallId:wall.id,kind:'window',offset,width:2,height:1,sill:1,locked:false});
  const normalized=normalizeBuildingProject(p),object=listBimObjects(normalized).find(o=>o.id===wall.id),length=wallLength(wall),gross=length*wall.height*wall.thickness;
  near(object.quantities.grossVolume,gross);near(object.quantities.netVolume,gross-3*wall.thickness);near(object.quantities.area,length*wall.height-3);
  const external=2*(length*wall.height+length*wall.thickness+wall.height*wall.thickness)-2*3+2*(3+1)*wall.thickness;near(object.quantities.surfaceArea,external);
});

test('BIM demo produces actual cross-discipline beam/duct intersections and bounded complete checks',()=>{
  const p=createBimDemoProject(),objects=listBimObjects(p),beam=objects.find(o=>o.category==='beam'),duct=objects.find(o=>o.category==='duct'&&o.levelId===beam.levelId),r=geometryClashes([beam,duct],{tolerance:.001});
  assert.equal(r.clashes.length,1);assert.equal(r.clashes[0].kind,'hard');assert.equal(r.truncated,false);assert.ok(r.partPairs>0);
  const all=geometryClashes(objects.filter(o=>o.parts.length),{tolerance:.001,clearance:0,maxPairs:250000,maxResults:2000});assert.equal(all.truncated,false);assert.ok(all.clashes.some(c=>[c.aId,c.bId].includes(beam.id)&&[c.aId,c.bId].includes(duct.id)));assert.ok(all.testedPairs<5000);
});
