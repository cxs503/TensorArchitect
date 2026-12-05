import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DEFAULT_MODEL,normalizeModel,sunPosition,evaluate,daylightAtPoint,windowGeometry,windowSunlitFraction} from '../dist/core/physics.js';
import {facadeNormal,clipPolygon,polygonArea} from '../dist/core/geometry.js';
import {generateCandidates} from '../dist/core/optimizer.js';

const ref=JSON.parse(fs.readFileSync(new URL('./reference-physics.json',import.meta.url),'utf8'));
const close=(a,b,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,`${a} differs from ${b} by ${Math.abs(a-b)}, tolerance ${tol}`);
const relative=(a,b,tol)=>close(a,b,tol*Math.abs(b));
const noShade={N:0,E:0,S:0,W:0};

test('strict model validation rejects corrupt inputs without silently coercing or clamping',()=>{
  for(const data of [null,[],{width:'36'},{width:NaN},{width:Infinity},{width:7},{floors:2.5},
    {wwr:{W:0.8}},{fin:{E:-.1}},{locks:{wwr:'false'}},{month:2,day:30},{year:2025,month:2,day:29},
    {name:''},{roomDepth:12,width:8}]) assert.throws(()=>normalizeModel(data));
  assert.equal(normalizeModel({year:2024,month:2,day:29}).day,29);
  const a=normalizeModel(),b=normalizeModel();a.wwr.W=.2;
  assert.equal(b.wwr.W,DEFAULT_MODEL.wwr.W);
  assert.throws(()=>evaluate({}, {onlyFacade:'N'}));
});

test('window geometry exactly realizes WWR and clockwise building rotations',()=>{
  const m=normalizeModel();for(const f of ['N','E','S','W']){
    const w=windowGeometry(m,f);close(w.width*w.height/(w.bayWidth*m.floorHeight),m.wwr[f]);
  }
  const n=facadeNormal('N',90);close(n.x,1);close(n.z,0);
  close(evaluate(m).geometry.area,2592);
});

test('NOAA solar directions agree with independent USNO ephemeris at 48 seasonal/location samples',()=>{
  let maxError=0;
  for(const c of ref.solar){const a=sunPosition(c.input).direction,b=c.expected.direction;
    const cosine=Math.max(-1,Math.min(1,a.x*b.x+a.y*b.y+a.z*b.z));
    maxError=Math.max(maxError,Math.acos(cosine)*180/Math.PI);
    close(a.x*a.x+a.y*a.y+a.z*a.z,1,1e-12);
  }
  assert.ok(maxError<.8,`Maximum independent solar angular error ${maxError}° exceeded declared 0.8° fixture tolerance`);
});

test('solar time accounts for longitude/timezone and crosses east to west',()=>{
  const common={latitude:0,longitude:0,timezone:0,year:2026,month:3,day:21};
  const morning=sunPosition({...common,hour:9}),afternoon=sunPosition({...common,hour:15});
  assert.ok(morning.direction.x>0);assert.ok(afternoon.direction.x<0);
  const noon=sunPosition({...common,hour:12});
  const corrected=sunPosition({...common,hour:12-noon.equationOfTime/60});
  assert.ok(corrected.altitude>89);
  const shifted=sunPosition({...common,longitude:120,timezone:8,hour:12});
  close(shifted.altitude,noon.altitude,1e-10);close(shifted.azimuth,noon.azimuth,1e-10);
});

test('exact shadow clipping matches analytic normal-incidence overhang cases',()=>{
  const w={width:2,height:2,sill:.8};
  close(windowSunlitFraction(w,0,0,{x:0,y:1,z:1}),1);
  close(windowSunlitFraction(w,1,0,{x:0,y:1,z:1}),.5);
  close(windowSunlitFraction(w,2,0,{x:0,y:1,z:1}),0);
  close(windowSunlitFraction(w,1,0,{x:0,y:.5,z:1}),.75);
  close(windowSunlitFraction(w,0,2,{x:0,y:1,z:1}),1);
  close(windowSunlitFraction(w,0,0,{x:0,y:-1,z:1}),0);
  close(windowSunlitFraction(w,0,0,{x:0,y:1,z:-1}),0);
});

test('side-fin and overhang shadow union agrees with independent dense ray/plane visibility',()=>{
  const w={width:2,height:2,sill:.8},n=300;
  for(const d of [{x:.6,y:.8,z:1},{x:-.9,y:.4,z:1},{x:1.4,y:1.2,z:1}]){
    let visible=0;
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const x=-1+(i+.5)*2/n,y=.8+(j+.5)*2/n;
      let hit=false;
      const t=(2.8-y)/d.y;
      if(t*d.z<=.9 && Math.abs(x+t*d.x)<=1) hit=true;
      const tf=(Math.sign(d.x)-x)/d.x, yf=y+tf*d.y;
      if(tf*d.z<=.6 && yf>=.8 && yf<=2.8) hit=true;
      if(!hit)visible++;
    }
    close(windowSunlitFraction(w,.9,.6,d),visible/(n*n),.005);
  }
});

test('polygon intersection is invariant to winding and gives known rectangle intersection',()=>{
  const a=[[0,0],[2,0],[2,2],[0,2]],b=[[1,1],[3,1],[3,3],[1,3]];
  close(polygonArea(clipPolygon(a,b)),1);close(polygonArea(clipPolygon(a,[...b].reverse())),1);
});

test('unshaded overcast sky integral matches independent SciPy adaptive quadrature',()=>{
  close(daylightAtPoint(ref.sky.window,0,0,ref.sky.VT,ref.sky.point),ref.sky.unshaded,1e-6);
});

test('shaded direct sky contributions agree with independent 1600×1600 ray visibility references',()=>{
  for(const c of ref.sky.shaded){const actual=daylightAtPoint(ref.sky.window,c.overhang,c.fin,ref.sky.VT,ref.sky.point);
    close(actual,c.expected,.002);
  }
});

test('VT and SHGC act on independent radiometric/photometric quantities with linear limits',()=>{
  const a=evaluate({glassVT:.6,glassSHGC:.4}),b=evaluate({glassVT:.3,glassSHGC:.2});
  close(a.selected.daylight.mean,b.selected.daylight.mean*2,1e-10);
  close(a.selected.solar.transmittedKWhM2Facade,b.selected.solar.transmittedKWhM2Facade*2,1e-10);
  close(a.selected.solar.receivedKWhM2Glazing,b.selected.solar.receivedKWhM2Glazing,1e-10);
  close(evaluate({glassVT:0}).selected.daylight.mean,0);
  close(evaluate({glassSHGC:0}).selected.solar.transmittedKWhM2Facade,0);
});

test('unshaded and stronger-shade results conserve incident radiation and monotonic occlusion',()=>{
  const a=evaluate({overhang:noShade,fin:noShade}),b=evaluate({overhang:{N:1,E:1,S:1,W:1},fin:{N:.5,E:.5,S:.5,W:.5}});
  for(const f of ['N','E','S','W']){
    close(a.facades[f].solar.incidentKWhM2Glazing,a.facades[f].solar.receivedKWhM2Glazing,1e-12);
    assert.ok(b.facades[f].solar.receivedKWhM2Glazing<=a.facades[f].solar.receivedKWhM2Glazing+1e-12);
    assert.ok(b.facades[f].daylight.mean<a.facades[f].daylight.mean);
  }
});

test('irradiation denominator is fixed facade area and overcast sky has no compass preference',()=>{
  const m={wwr:{N:.4,E:.4,S:.4,W:.4},overhang:noShade,fin:noShade,width:36,depth:36};
  const a=evaluate(m),b=evaluate({...m,rotation:90});
  close(a.facades.N.daylight.mean,a.facades.E.daylight.mean);
  close(a.facades.N.daylight.mean,b.facades.N.daylight.mean);
  for(const f of ['N','E','S','W']) close(a.facades[f].solar.transmittedKWhM2Facade,a.facades[f].solar.transmittedKWhM2Glazing*.4);
  close(a.facades.N.solar.transmittedKWhM2Facade,b.facades.W.solar.transmittedKWhM2Facade,1e-10);
});

test('default numerical resolutions converge against independently tightened integration settings',()=>{
  const a=evaluate({}),b=evaluate({}, {daylightResolution:96,timeStepMinutes:1});
  relative(a.selected.daylight.mean,b.selected.daylight.mean,.001);
  relative(a.selected.solar.transmittedKWhM2Facade,b.selected.solar.transmittedKWhM2Facade,.001);
});

test('night-time instantaneous status is no incident sun, not a claimed shading benefit',()=>{
  const r=evaluate({hour:0});assert.ok(r.sun.altitude<0);
  for(const f of Object.values(r.facades)){assert.equal(f.sunFacing,false);close(f.instantShadeFraction,0);}
});

test('optimizer returns distinct fully recomputed feasible candidates, preserves other facades and locks',()=>{
  const input=normalizeModel(),out=generateCandidates(input);
  assert.equal(out.candidates.length,3);
  assert.equal(new Set(out.candidates.map(c=>JSON.stringify([c.model.wwr.W,c.model.overhang.W,c.model.fin.W]))).size,3);
  for(const c of out.candidates){
    assert.equal(c.feasible,true);assert.equal(c.evaluation.constraints.feasible,true);
    close(c.model.width,input.width);close(c.model.depth,input.depth);close(c.model.floors,input.floors);close(c.model.rotation,input.rotation);
    for(const f of ['N','E','S'])for(const k of ['wwr','overhang','fin'])close(c.model[k][f],input[k][f]);
    assert.ok(c.evaluation.selected.solar.transmittedKWhM2Facade<out.baseline.selected.solar.transmittedKWhM2Facade);
    const fine=evaluate(c.model,{daylightResolution:96});assert.ok(fine.selected.daylight.mean>=input.minDaylight);
    relative(c.evaluation.selected.daylight.mean,fine.selected.daylight.mean,.001);
  }
  const locked=generateCandidates({...input,locks:{...input.locks,wwr:true}});
  for(const c of locked.candidates)close(c.model.wwr.W,input.wwr.W);
});

test('optimizer reports infeasibility and all-locked empty search honestly',()=>{
  const impossible=generateCandidates({glassVT:0,minDaylight:1});
  assert.ok(impossible.candidates.length>0);
  for(const c of impossible.candidates){assert.equal(c.feasible,false);assert.equal(c.evaluation.constraints.feasible,false);}
  const allLocked=generateCandidates({locks:{area:true,rotation:true,wwr:true,overhang:true,fin:true}});
  assert.equal(allLocked.candidates.length,0);
  const conflicting=generateCandidates({maxProjection:0});
  for(const c of conflicting.candidates)assert.equal(c.feasible,false); // Unchanged other facades exceed the global limit.
});
