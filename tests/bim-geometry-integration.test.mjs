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

test('horizontal beam bores retain local axes, exact analytic subtraction and stable void relationships',async()=>{
  const {createBimProject,applyBimCommands,listBimObjects}=await import('../dist/core/bim-model.js');
  const {elementGeometry,normalizeBimGeometry}=await import('../dist/core/bim-geometry.js');
  const {parseBimGeometryForm}=await import('../dist/bim-ui.js');
  const {exportBIMIFC}=await import('../dist/core/bim-exchange.js');
  const {measureBimQuantities}=await import('../dist/core/bim-measurement.js');
  const {createStructuralAnalysisFromElements}=await import('../dist/core/bim-structural.js');
  const p=createBimProject();p.spaces=[];p.walls=[];p.openings=[];p.levels=p.levels.slice(0,1);p.bim.suppressedDerivedIds=['slab-L01'];
  const form={geometryKind:'segment',sx:3,sy:5,sz:2,ex:3,ey:1,ez:2,section:'rectangle',segmentWidth:0.2,segmentHeight:0.6,wallThickness:0,transverseBores:'R1, 1.3, 0.04, 0.15\nR2, 3, -0.1, 0.12'};
  const g=normalizeBimGeometry(parseBimGeometryForm(form)),bore=g.transverseBores[0];
  const make=(id,geometry,category='beam')=>({op:'add',collection:'elements',value:{id,name:id,category,levelId:p.levels[0].id,geometry}});
  const m=applyBimCommands(p,[make('PERFORATED',g)]),[member]=listBimObjects(m);
  const gross=4*.2*.6,area=Math.PI*(.075**2+.06**2);
  assert.ok(Math.abs(member.quantities.netVolume-(gross-area*.2))<1e-10);
  assert.ok(Math.abs(member.quantities.surfaceArea-(2*(4*.2+4*.6+.2*.6)-2*area+Math.PI*(.15+.12)*.2))<1e-9);
  const mesh=elementGeometry(m.bim.elements[0],m);
  for(const b of g.transverseBores){
    const cx=m.buildings[0].x+3,cy=m.buildings[0].y+5-b.station,cz=2+b.offsetZ;
    for(const sign of [-1,1])assert.ok(mesh.vertices.some(([x,y,z])=>Math.abs(x-cx-sign*.1)<1e-9&&Math.abs(y-cy)<1e-9&&Math.abs(z-cz-b.diameter/2)<1e-9));
  }
  const measured=measureBimQuantities(m).rows[0];assert.equal(measured.status,'measured');assert.equal(measured.measuredNetVolume,member.quantities.netVolume);
  assert.equal((exportBIMIFC(m).match(/=IFCRELVOIDSELEMENT\(/gi)||[]).length,2);
  const unsupported=createStructuralAnalysisFromElements(m,{plane:'YZ',planeCoordinate:m.buildings[0].x+3,objectIds:['PERFORATED']});
  assert.equal(unsupported.model.members.length,0);assert.match(unsupported.diagnostics[0].reason,/横向开孔/);
  const {transverseBores:omitted,...intact}=g;
  const mixed=applyBimCommands(m,[make('INTACT',{...intact,start:[3,1,2],end:[3,-3,2]})]);
  const frame=createStructuralAnalysisFromElements(mixed,{plane:'YZ',planeCoordinate:m.buildings[0].x+3});
  assert.equal(frame.model.members.length,1);assert.deepEqual(frame.diagnostics.map(row=>row.objectId),['PERFORATED']);
  for(const changed of [{start:[3,5,3]},{wallThickness:.01},{transverseBores:[bore,bore]},{transverseBores:[{...bore,station:.01}]},{transverseBores:[bore,{...bore,id:'R3',station:bore.station+.14}]}])assert.throws(()=>normalizeBimGeometry({...g,...changed}));
  assert.throws(()=>applyBimCommands(p,[make('BAD',g,'column')]),/仅用于梁/);
  const later=applyBimCommands(m,[make('OVERLAP',{kind:'box',x:2.95,y:2,z:1.8,width:.1,depth:.5,height:.25})]);
  const overlap=measureBimQuantities(later,{objectPriority:['PERFORATED']});
  assert.equal(overlap.rows.find(r=>r.id==='OVERLAP').status,'blocked');
  const reversed=measureBimQuantities(later,{objectPriority:['OVERLAP']});
  assert.equal(reversed.rows.find(r=>r.id==='PERFORATED').measuredNetVolume,null);
});
