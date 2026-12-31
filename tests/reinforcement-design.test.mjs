import test from 'node:test';
import assert from 'node:assert/strict';
import {detailStraightReinforcement,listReinforcementDesignTools} from '../dist/core/reinforcement-design.js';
import {listBimObjects,bimQuantities,applyBimCommands} from '../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../dist/core/building-project.js';
import {exportBIMIFC,importBIMIFC} from '../dist/core/bim-exchange.js';
import {createProductionSheets,exportProductionSheetDXF,exportProductionSheetSVG} from '../dist/core/production-drawings.js';
import {createDesignProduction,createProductionTask,createProductionDelivery} from '../dist/core/design-production.js';
const example=()=>listReinforcementDesignTools()[0].inputExample;
const close=(a,b,t=1e-9)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`${a} versus ${b}`);
test('recomputed reinforcement produces native solid bars, lengths and physical quantities without mutating its source',async()=>{
 const input=example(),before=structuredClone(input),r=await detailStraightReinforcement(input),p=r.results.generatedProject;
 assert.deepEqual(input,before);assert.equal(r.status,'calculated');assert.equal(p.revision,input.project.revision+1);assert.equal(r.results.completeMemberDetailing,false);
 const bars=listBimObjects(p).filter(o=>o.category==='rebar');assert.equal(bars.length,4);
 for(const b of bars){assert.equal(b.ifcClass,'IfcReinforcingBar');close(b.quantities.length,21.37);close(b.quantities.netVolume,Math.PI*.01**2*21.37);assert.equal(b.properties.find(p=>p.name==='HostId').value,input.hostId);}
 const quantities=bimQuantities(p,{objectIds:bars.map(b=>b.id)});close(quantities.totals.netVolume,4*Math.PI*.01**2*21.37);close(quantities.totals.knownMass,4*Math.PI*.01**2*21.37*7850);
});
test('failed flexure never emits physical bars and does retain its actual failed candidate result',async()=>{
 const input=example();input.calculation.momentDesignKNm=10000;const r=await detailStraightReinforcement(input);
 assert.equal(r.status,'requires-correction');assert.equal(r.results.generatedProject,null);assert.deepEqual(r.results.bars,[]);assert.equal(r.results.calculation.selected.passed,false);assert.ok(r.issues.some(i=>i.severity==='error'));
});
test('large bars cannot protrude through a shallow host even when flexural equilibrium passes',async()=>{
 const input=example(),host=input.project.bim.elements.find(e=>e.id===input.hostId);
 host.geometry.width=1;host.geometry.height=.1;
 Object.assign(input.calculation.section,{widthMm:1000,heightMm:100,coverMm:0,stirrupDiameterMm:0,minClearSpacingMm:0,minClearToDiameterFactor:0});
 Object.assign(input.calculation.material,{fcDesignMPa:1000,fyDesignMPa:1,rhoMin:0});
 input.calculation.momentDesignKNm=0;input.calculation.bars.provided={diameterMm:180,count:2};
 const r=await detailStraightReinforcement(input);assert.equal(r.results.calculation.selected.layoutFits,false);assert.equal(r.status,'requires-correction');assert.equal(r.results.generatedProject,null);assert.deepEqual(r.results.bars,[]);
});
test('host identity, geometry, locks, steel material and explicit end cover are checked',async()=>{
 for(const [change,error] of [
  [i=>i.calculation.objectId='different',/同一宿主/],
  [i=>i.calculation.section.widthMm+=1,/截面尺寸/],
  [i=>i.layout.materialId='missing-steel',/材料/],
  [i=>i.project.bim.elements.find(e=>e.id===i.hostId).locked=true,/锁定/],
  [i=>i.layout.startOffsetM=.001,/保护层/],
  [i=>i.layout.startOffsetM=100,/范围/],
  [i=>i.project.bim.elements.find(e=>e.id===i.hostId).geometry.wallThickness=.01,/矩形实心/],
 ]){const input=example();change(input);await assert.rejects(()=>detailStraightReinforcement(input),error);}
});
test('a second generation cannot silently overwrite stable bar IDs',async()=>{
 const input=example(),r=await detailStraightReinforcement(input);input.project=r.results.generatedProject;
 await assert.rejects(()=>detailStraightReinforcement(input),/已存在/);
});
test('unknown material density stays unknown and upper-face bars keep the explicit host frame',async()=>{
 const input=example();input.calculation.tensionFace='top';input.project.bim.materials.find(m=>m.id==='MAT-STEEL').density=null;
 const r=await detailStraightReinforcement(input);assert.equal(r.results.totalMassKg,null);assert.ok(r.results.bars.every(b=>b.massKg===null));
 close(r.results.bars[0].yMm,407);close(r.results.bars[0].start[2],3.307);close(r.results.bars[0].start[0],13.315);
});
test('native IFC roundtrip keeps exact bar entities and checks actual IFC geometry against saved input',async()=>{
 const r=await detailStraightReinforcement(example()),ifc=exportBIMIFC(r.results.generatedProject,{createdAt:'2026-12-08T00:00:00Z'});
 assert.equal((ifc.match(/=IFCREINFORCINGBAR\(/g)??[]).length,4);assert.equal((ifc.match(/=IFCRELASSIGNSTOPRODUCT\(/g)??[]).length,4);
 const imported=importBIMIFC(ifc);assert.deepEqual(imported.project??imported,r.results.generatedProject);
 // This changes an actual bar occurrence attribute, not its embedded JSON.
 const altered=ifc.replace(/(=IFCREINFORCINGBAR\([^;]*?),0\.02,/, '$1,0.03,');assert.notEqual(altered,ifc);assert.equal(importBIMIFC(altered).validation.status,'rejected');assert.equal(importBIMIFC(altered).project,null);
});
test('reinforcement category rejects non-circular and hollow geometry',async()=>{
 const r=await detailStraightReinforcement(example()),p=structuredClone(r.results.generatedProject),bar=p.bim.elements.find(e=>e.category==='rebar');
 bar.geometry.wallThickness=.001;assert.throws(()=>normalizeBuildingProject(p),/钢筋实体/);
});
test('editing cannot orphan a reinforcement host, and explicit joint removal is atomic',async()=>{
 const input=example(),r=await detailStraightReinforcement(input),p=r.results.generatedProject,bars=p.bim.elements.filter(e=>e.category==='rebar');
 assert.throws(()=>applyBimCommands(p,[{op:'remove',collection:'elements',id:input.hostId}]),/钢筋宿主引用无效/);
 assert.equal(p.bim.elements.filter(e=>e.category==='rebar').length,4);
 for(const value of [bars[0].id,'missing-host']){const changed=structuredClone(p);changed.bim.elements.find(e=>e.id===bars[0].id).properties.find(p=>p.name==='HostId').value=value;assert.throws(()=>normalizeBuildingProject(changed),/钢筋宿主引用无效/);}
 const removed=applyBimCommands(p,[input.hostId,...bars.map(b=>b.id)].map(id=>({op:'remove',collection:'elements',id})));
 assert.ok(!removed.bim.elements.some(e=>e.id===input.hostId||e.category==='rebar'));assert.ok(exportBIMIFC(removed));
});
test('section sheet preserves analytic circles and computed metric dimension values in SVG and DXF',async()=>{
 const r=await detailStraightReinforcement(example()),sheets=createProductionSheets(r,{projectName:'Synthetic',discipline:'structure',taskId:'bars',revision:1,inputSHA256:r.results.calculationSHA256}),section=sheets.find(s=>s.title.includes('截面定位'));
 assert.equal(section.scaleLabel,'1:5');assert.equal(section.primitives.filter(p=>p.type==='circle').length,4);section.primitives.filter(p=>p.type==='circle').forEach(c=>close(c.radius,2));
 const svg=exportProductionSheetSVG(section),dxf=exportProductionSheetDXF(section);assert.equal((svg.match(/<circle /g)??[]).length,4);assert.equal((dxf.match(/\nCIRCLE\n/g)??[]).length,4);
 assert.ok(section.primitives.some(p=>p.value==='350'));assert.ok(section.primitives.some(p=>p.value==='450'));assert.deepEqual(section.sourceReferences[0].dimensions.map(d=>d.lengthMm),[350,450]);
});
test('production package includes generated editable model and actual reinforcing IFC on the same task result',async()=>{
 const input=example(),w=createDesignProduction({project:input.project}),t=createProductionTask('structure.rc.detailing.straight',{taskId:'rebar',project:input.project,example:true});w.tasks=[t];
 const p=await createProductionDelivery(w,{createdAt:'2026-12-08T00:00:00Z'}),model=p.files.find(f=>f.name==='tasks/rebar/generated-model.tensorarchitect-building.json'),ifc=p.files.find(f=>f.name==='tasks/rebar/generated-model.ifc');
 assert.ok(model&&ifc);assert.equal(JSON.parse(model.content).bim.elements.filter(e=>e.category==='rebar').length,4);assert.match(ifc.content,/IFCREINFORCINGBAR\(/);assert.equal(p.manifest.readyForConstruction,false);
});

import './structural-detailing/rc-uniaxial-interaction.test.mjs';
import './structural-detailing/rc-biaxial-strain.test.mjs';
import './structural-detailing/rc-wall-membrane-bar-schedule.test.mjs';

import './structural-detailing/rc-slab-bending-bar-schedule.test.mjs';
import './structural-detailing/wall-strip-resistance.test.mjs';
import './structural-detailing/rc-biaxial-production.test.mjs';

import './structural-detailing/bim-footing-screened-reference.test.mjs';
