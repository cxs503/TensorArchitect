import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_SCENE,normalizeScene,sceneKey,toWorld,sceneSurfaces,alignBaseline} from '../dist/core/facade-scene.js';
import {evaluateScene,traceSceneRays} from '../dist/core/facade-solver.js';
import {searchScene} from '../dist/core/facade-search.js';

const clone=()=>structuredClone(DEFAULT_SCENE);
const near=(a,b,tolerance=1e-10)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b} (±${tolerance})`);
function oneWindow(){
  const s=clone();s.facade={...s.facade,width:6,height:8,azimuth:180};s.obstacles=[];
  s.windows=[{id:'W01',name:'解析窗',u:1,v:1,width:2,height:2,glassSHGC:.5,overhang:0,leftFin:0,rightFin:0,locked:false}];
  s.location={latitude:45,longitude:0,timezone:0};s.scenario={year:2026,month:3,day:21,startHour:11,endHour:13,stepMinutes:30,dni:700};return s;
}
function sampledLit(s,d,count=20){
  const w=s.windows[0],rays=[];
  for(let y=0;y<count;y++)for(let x=0;x<count;x++)rays.push({u:w.u+(x+.5)/count*w.width,v:w.v+(y+.5)/count*w.height,direction:d});
  return traceSceneRays(s,rays).filter(x=>!x.blocked).length/rays.length;
}
function area(points){
  const a=points[0],b=points[1],d=points.at(-1),u=[b.x-a.x,b.y-a.y,b.z-a.z],v=[d.x-a.x,d.y-a.y,d.z-a.z];
  return Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
}

test('v0.2 complete schema rejects missing geometry, coercion, nonfinite, dates, overlap and duplicate IDs',()=>{
  const mutations=[s=>delete s.windows[0].width,s=>s.windows[0].height='2',s=>s.location.latitude=NaN,s=>s.obstacles[0].depth=Infinity,
    s=>s.scenario.day=32,s=>{s.scenario.month=2;s.scenario.day=29;},s=>s.windows[1].id=s.windows[0].id,s=>s.obstacles[0].id=s.windows[0].id,
    s=>{s.windows[1].u=s.windows[0].u;s.windows[1].v=s.windows[0].v;},s=>s.windows[0].u=20,s=>s.obstacles[0].n=-1,s=>s.windows[0].locked=1,
    s=>s.constraints.catalogue=[],s=>s.provenance.inputSha256='not-a-hash'];
  for(const mutate of mutations){const s=clone();mutate(s);assert.throws(()=>normalizeScene(s));}
  const s=clone();s.scenario.year=2028;s.scenario.month=2;s.scenario.day=29;assert.equal(normalizeScene(s).scenario.day,29);
});

test('v0.2 normalization clones nested values, preserves source hashes and does not invent review',()=>{
  const s=clone();s.provenance.inputSha256='A'.repeat(64);s.provenance.inputFileName='windows.csv';
  const n=normalizeScene(s);n.windows[0].u=2;assert.notEqual(n.windows[0].u,s.windows[0].u);
  assert.equal(n.provenance.inputSha256,'a'.repeat(64));assert.equal(n.provenance.geometryReviewed,false);
  assert.equal(normalizeScene(DEFAULT_SCENE).windows.length,6);
});

test('v0.2 scene key ignores names/review/order but changes with every physical input and locks',()=>{
  const s=clone(),key=sceneKey(s);s.name='改名';s.facade.name='新名称';s.windows[0].name='new';s.provenance.geometryReviewed=true;s.revision++;
  s.windows.reverse();assert.equal(sceneKey(s),key);
  for(const mutate of [s=>s.windows[0].glassSHGC=.6,s=>s.obstacles[0].n=5,s=>s.scenario.dni=600,s=>s.windows[0].locked=true,s=>s.constraints.minSkyView=.4,s=>s.facade.origin.x=2]){
    const t=clone();mutate(t);assert.notEqual(sceneKey(t),key);
  }
});

test('v0.2 coordinate transform has prescribed handedness and world origin',()=>{
  const s=oneWindow();s.facade.azimuth=0;s.facade.origin={x:10,y:20,z:30};
  assert.deepEqual(toWorld(s,2,3,4),{x:8,y:23,z:34});
  s.facade.azimuth=90;const p=toWorld(s,2,3,4);near(p.x,14);near(p.y,23);near(p.z,32);
  s.facade.azimuth=225;const a=toWorld(s,1,0,0),b=toWorld(s,0,0,1),o=s.facade.origin;
  near((a.x-o.x)*(b.x-o.x)+(a.z-o.z)*(b.z-o.z),0);
});

test('v0.2 shared wall mesh preserves aperture area and exported glazing is not hidden behind a fake wall',()=>{
  const s=clone(),surfaces=sceneSurfaces(s),glazing=surfaces.filter(x=>x.kind==='glazing'),wall=surfaces.filter(x=>x.kind==='wall');
  const openingArea=s.windows.reduce((sum,w)=>sum+w.width*w.height,0);
  near(glazing.reduce((sum,p)=>sum+area(p.points),0),openingArea);
  near(wall.reduce((sum,p)=>sum+area(p.points),0),s.facade.width*s.facade.height-openingArea);
  assert.equal(new Set(surfaces.map(x=>x.id)).size,surfaces.length);
  const w=s.windows[0],rays=[{u:w.u+w.width/2,v:w.v+w.height/2,n:-1,direction:{u:0,v:0,n:1}},{u:.1,v:.1,n:-1,direction:{u:0,v:0,n:1}}];
  const hits=traceSceneRays({...s,obstacles:[]},rays);assert.equal(hits[0].blocked,false);assert.equal(hits[1].ownerId,s.facade.id);
});

test('v0.2 analytic frontal 45 degree overhang and side-fin shadows cover exactly half a 2m window',()=>{
  const s=oneWindow();near(sampledLit(s,{u:0,v:1,n:1}),1);
  s.windows[0].overhang=1;near(sampledLit(s,{u:0,v:1,n:1}),.5);
  s.windows[0].overhang=0;s.windows[0].rightFin=1;near(sampledLit(s,{u:1,v:0,n:1}),.5);
  near(sampledLit(s,{u:-1,v:0,n:1}),1);
});

test('v0.2 neighboring window shade occludes a lower window in the same full scene',()=>{
  const s=oneWindow();s.scenario.month=6;s.scenario.day=21;s.windows.push({...s.windows[0],id:'W02',name:'上层窗',v:4,overhang:0});
  const bare=evaluateScene(s);const ray={u:2,v:2,direction:{u:0,v:1,n:.5}};
  assert.equal(traceSceneRays(s,[ray])[0].blocked,false);s.windows[1].overhang=3;
  assert.equal(traceSceneRays(s,[ray])[0].ownerId,'W02');
  const shaded=evaluateScene(s);assert.ok(shaded.windows[0].skyView<bare.windows[0].skyView);
  assert.ok(shaded.windows[0].incidentKWhM2<bare.windows[0].incidentKWhM2);
});

test('v0.2 external box produces position-dependent solar and sky occlusion',()=>{
  const s=clone(),context=evaluateScene(s);s.obstacles=[];const clear=evaluateScene(s);
  assert.ok(context.windows[2].incidentKWhM2<clear.windows[2].incidentKWhM2);
  assert.ok(context.windows[2].skyView<context.windows[0].skyView);
  assert.ok(context.windows[2].skyView<context.windows[5].skyView);
  for(let i=0;i<s.windows.length;i++){assert.ok(context.windows[i].incidentKWhM2<=clear.windows[i].incidentKWhM2+1e-12);assert.ok(context.windows[i].skyView<=clear.windows[i].skyView+1e-12);}
});

test('v0.2 completely unshaded window has unit sky visibility and direct projection with zero blockage',()=>{
  const s=oneWindow(),r=evaluateScene(s),w=r.windows[0];near(w.skyView,1);near(w.incidentKWhM2,w.unshadedKWhM2);near(w.blockedFraction,0);
  near(w.heatGainKWhM2,w.incidentKWhM2*.5);near(r.summary.windowArea,4);near(r.summary.incidentKWh,w.incidentKWhM2*4);
  assert.ok(w.grid.every(p=>p.u>s.windows[0].u&&p.v>s.windows[0].v));near(w.grid.reduce((a,p)=>a+p.value,0)/w.grid.length,w.incidentKWhM2);
});

test('v0.2 DNI/SHGC scale linearly, aperture-energy sums conserve area, and geometry exposure is separate',()=>{
  const s=clone(),a=evaluateScene(s);s.scenario.dni/=2;const b=evaluateScene(s);s.windows.forEach(w=>w.glassSHGC=1);const c=evaluateScene(s);
  near(a.summary.incidentKWh/2,b.summary.incidentKWh);near(b.summary.incidentKWh,c.summary.heatGainKWh);
  near(a.summary.incidentKWh,a.windows.reduce((sum,w)=>sum+w.area*w.incidentKWhM2,0));
  for(let i=0;i<a.windows.length;i++){near(a.windows[i].skyView,b.windows[i].skyView);near(a.windows[i].exposureHours,b.windows[i].exposureHours);assert.ok(a.windows[i].incidentKWhM2<=a.windows[i].unshadedKWhM2+1e-12);}
});

test('v0.2 extending opaque shades cannot increase same-resolution solar or sky visibility',()=>{
  const s=clone(),a=evaluateScene(s);s.windows.forEach(w=>{w.overhang+=.6;w.leftFin+=.5;w.rightFin+=.5;});const b=evaluateScene(s);
  for(let i=0;i<a.windows.length;i++){assert.ok(b.windows[i].incidentKWhM2<=a.windows[i].incidentKWhM2+1e-12);assert.ok(b.windows[i].skyView<=a.windows[i].skyView+1e-12);}
});

test('v0.2 night, zero DNI, grazing rays and irregular last time step remain finite and explicit',()=>{
  const s=oneWindow();s.scenario.startHour=0;s.scenario.endHour=1;s.scenario.stepMinutes=17;
  const night=evaluateScene(s);near(night.summary.incidentKWh,0);near(night.windows[0].instantSunlitFraction,0);near(night.windows[0].skyView,1);
  assert.equal(night.diagnostics.settings.timeSamples,4);
  s.scenario={...s.scenario,startHour:11,endHour:13,dni:0};const zero=evaluateScene(s);near(zero.summary.incidentKWh,0);assert.ok(zero.windows[0].exposureHours>0);
  s.windows[0].overhang=1;assert.equal(traceSceneRays(s,[{u:2,v:2,direction:{u:0,v:1e-8,n:1}}])[0].blocked,false);
  assert.throws(()=>traceSceneRays(s,[{u:2,v:2,direction:{u:0,v:0,n:0}}]));assert.throws(()=>evaluateScene(s,{quality:'fictional'}));
});

test('v0.2 fine recomputation reports actual standard/fine differences for the declared example',()=>{
  const a=evaluateScene(DEFAULT_SCENE),b=evaluateScene(DEFAULT_SCENE,{quality:'fine'}),d=b.diagnostics.convergence;
  assert.equal(a.diagnostics.convergence.status,'not-run');assert.equal(d.status,'compared');
  near(d.meanIncidentDifferenceKWhM2,b.summary.meanIncidentKWhM2-a.summary.meanIncidentKWhM2);
  assert.ok(d.maxWindowSkyViewDifference<.02);assert.ok(d.maxWindowIncidentDifferenceKWhM2<.05);
  assert.equal(b.diagnostics.settings.timeStepMinutes,15);assert.equal(b.windows[0].grid.length,400);
});

test('v0.2 aligned baseline changes only matched shade dimensions and flags unmatched IDs',()=>{
  const b=clone(),c=clone();c.windows[0].width=2.4;c.windows[0].overhang=1.2;c.windows[0].glassSHGC=.3;c.scenario.month=1;c.obstacles[0].n=6;c.windows[1].id='WNEW';
  const {scene,missingIds}=alignBaseline(b,c);assert.deepEqual(missingIds,['WNEW']);near(scene.windows[0].overhang,.6);near(scene.windows[0].width,2.4);near(scene.windows[0].glassSHGC,.3);assert.equal(scene.scenario.month,1);near(scene.obstacles[0].n,6);
  const expected=normalizeScene(c);expected.windows[0].overhang=.6;assert.deepEqual(scene,expected);
});

test('v0.2 constrained search keeps IDs/apertures/material/context and respects target IDs and locks',()=>{
  const s=clone();s.windows[0].locked=true;const r=searchScene(s,{windowIds:['W01','W02','W03']});
  assert.ok(r.candidates.length>=1&&r.candidates.length<=3);assert.equal(new Set(r.candidates.map(x=>sceneKey(x.scene))).size,r.candidates.length);
  for(const c of r.candidates){
    assert.equal(c.feasible,c.result.constraints.feasible);assert.equal(c.result.sceneKey,sceneKey(c.scene));
    assert.deepEqual(c.scene.facade,s.facade);assert.deepEqual(c.scene.obstacles,s.obstacles);assert.deepEqual(c.scene.location,s.location);assert.deepEqual(c.scene.scenario,s.scenario);
    for(let i=0;i<s.windows.length;i++){
      const before={...s.windows[i]},after={...c.scene.windows[i]};for(const field of ['overhang','leftFin','rightFin']){delete before[field];delete after[field];}
      assert.deepEqual(after,before);if(![1,2].includes(i))assert.deepEqual(c.scene.windows[i],s.windows[i]);
    }
    for(const change of c.changes){assert.ok(['W02','W03'].includes(change.windowId));assert.ok(s.constraints.catalogue.includes(change.to));}
  }
});

test('v0.2 search reports no movable windows and does not call impossible finite search globally infeasible',()=>{
  const locked=clone();locked.windows.forEach(w=>w.locked=true);assert.equal(searchScene(locked).candidates.length,0);
  assert.equal(searchScene(DEFAULT_SCENE,{windowIds:[]}).candidates.length,0);assert.throws(()=>searchScene(DEFAULT_SCENE,{windowIds:['missing']}));
  const s=clone();s.windows[0].locked=true;s.windows[0].overhang=3;s.constraints.maxProjection=1;
  const r=searchScene(s,{windowIds:['W02']});assert.ok(r.candidates.length>0);assert.ok(r.candidates.every(c=>!c.feasible));assert.match(r.message,/不代表可行域不存在/);
});

test('v0.2 duplicate criterion winners merge labels; an incident runner-up cannot be called least incident',()=>{
  const s=clone();s.windows[0].locked=true;s.windows.forEach((w,i)=>{w.overhang=i===0?.6:i===2?1.8:2;});
  const r=searchScene(s),least=r.candidates.find(c=>c.criteria.includes('incident'));
  assert.ok(least);near(least.result.summary.incidentKWh,Math.min(...r.candidates.map(c=>c.result.summary.incidentKWh)));
  assert.ok(least.criteria.includes('movement'));assert.match(least.label,/最少改动.*直射入射最少/);
  assert.equal(r.candidates.length,2);assert.equal(new Set(r.candidates.map(c=>sceneKey(c.scene))).size,r.candidates.length);
});
