import assert from 'node:assert/strict';
import {createBimProject,listBimObjects} from '../../dist/core/bim-model.js';
import {normalizeBuildingProject} from '../../dist/core/building-project.js';
import {sha256} from '../../dist/core/production-data.js';
import {buildLinkedGeometryBudget} from './linked-geometry-budget.mjs';
const source='Independent synthetic geometry and rates; not approval',createdAt='2026-12-31T00:00:00Z';
const near=(a,b)=>assert.ok(Number.isFinite(a)&&Math.abs(a-b)<1e-7,`${a} != ${b}`);
for(const f of [{kind:'residential',floors:1,width:16,depth:12,beam:4,pipe:3,delta:.5},{kind:'office',floors:3,width:24,depth:18,beam:7,pipe:8,delta:1.2}]){
  const p=createBimProject({id:'synthetic-disciplines-'+f.kind,name:'Synthetic '+f.kind,floorCount:f.floors});
  p.brief.use=f.kind;p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.buildings[0].width=f.width;p.buildings[0].depth=f.depth;
  p.bim.elements=[];
  const segment=(id,level,category,start,end,section)=>({id,name:id,category,levelId:level.id,phase:'new',geometry:{kind:'segment',start,end,...section}});
  for(const [i,l] of p.levels.entries()){
    p.bim.elements.push(segment('beam-'+i,l,'beam',[1,1,2.6],[1+f.beam,1,2.6],{section:'rectangle',width:.3,height:.4,wallThickness:0}));
    p.bim.elements.push(segment('pipe-'+i,l,'pipe',[1,3,2.4],[1+f.pipe,3,2.4],{section:'circle',diameter:.1,wallThickness:.005}));
    p.bim.elements.push(segment('duct-'+i,l,'duct',[1,5,2.2],[5,5,2.2],{section:'rectangle',width:.3,height:.2,wallThickness:.003}));
  }
  const a=normalizeBuildingProject(p),original=JSON.stringify(a),b=structuredClone(a);
  b.bim.elements.find(e=>e.id==='beam-0').geometry.end[0]+=f.delta;
  b.bim.elements.find(e=>e.id==='pipe-0').geometry.end[0]+=2*f.delta;
  b.revision++;
  const q=normalizeBuildingProject(b),oldObjects=listBimObjects(a),newObjects=listBimObjects(q);
  const row=(id,discipline,quantitySource,unit,unitRate)=>({id,name:id,objectIds:[id],discipline,quantitySource,unit,unitRate,currency:'CNY',kind:'material',factor:1,priceSource:source,priceDate:'2026-12-31',measurementBasis:source,scopeCode:id});
  const items=a.bim.elements.map(e=>e.category==='beam'?row(e.id,'structure','netVolume','m3',500):e.category==='pipe'?row(e.id,'plumbing','length','m',80):row(e.id,'hvac','length','m',null));
  const context={budget:{currency:'CNY',scope:'Selected explicit structural and MEP geometry only',scopeDeclaredComplete:false,measurementMode:'raw',items}};
  const args={beforeSHA256:await sha256(JSON.stringify(a)),afterSHA256:await sha256(JSON.stringify(q)),context,createdAt};
  const out=await buildLinkedGeometryBudget(a,q,args),c=out.comparison,d=id=>c.byDiscipline.find(x=>x.discipline===id);
  near(d('structure').beforeKnownSubtotal,f.floors*f.beam*.3*.4*500);
  near(d('structure').knownSubtotalDelta,f.delta*.3*.4*500);
  near(d('plumbing').beforeKnownSubtotal,f.floors*f.pipe*80);
  near(d('plumbing').knownSubtotalDelta,2*f.delta*80);
  assert.equal(d('hvac').comparableSelectedDelta,null);assert.equal(d('hvac').incompleteRowIds.length,f.floors);
  assert.equal(d('electrical').beforeKnownSubtotal,null);assert.equal(d('electrical').coverageStatus,'not-configured');
  assert.equal(c.comparableSelectedDelta,null);assert.equal(c.wholeProjectBudget,null);
  for(const r of c.rows.filter(r=>!['beam-0','pipe-0'].includes(r.id))){assert.equal(r.beforeQuantity,r.afterQuantity);assert.equal(r.beforeCost,r.afterCost);}
  for(const e of a.bim.elements){const x=oldObjects.find(o=>o.id===e.id),y=newObjects.find(o=>o.id===e.id);if(!['beam-0','pipe-0'].includes(e.id))assert.deepEqual(x.quantities,y.quantities);}
  assert.equal(JSON.stringify(a),original);
  await assert.rejects(buildLinkedGeometryBudget(a,q,{...args,afterSHA256:args.beforeSHA256}),/Current model SHA256 mismatch/);
  console.log(JSON.stringify({kind:f.kind,levels:f.floors,selectedObjects:items.length,structureDelta:d('structure').knownSubtotalDelta,plumbingDelta:d('plumbing').knownSubtotalDelta,missingHVAC:d('hvac').incompleteRowIds.length,unchanged:c.rows.length-2,archives:[out.initial.files.length,out.revised.files.length]}));
}
