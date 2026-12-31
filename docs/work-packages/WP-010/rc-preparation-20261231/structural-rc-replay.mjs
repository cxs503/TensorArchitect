import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createBimProject} from './ta899/core/bim-model.js';
import {normalizeBuildingProject} from './ta899/core/building-project.js';
import {emptyAuthoringData} from './ta899/core/bim-authoring.js';
import {hashJSON} from './ta899/core/production-data.js';
import {solveMultiSurfaceLoadCombinations as oldSolve} from './ta899/core/structural/multi-surface-load-combinations.js';
import {solveMultiSurfaceCombinationStability as oldStability} from './ta899/core/structural/coupled-frame-stability.js';
import {prepareSurfaceFootingNativePreview as oldPreview} from './ta899/core/structural-detailing/surface-footing-native-preview.js';
import {prepareSurfaceFootingNativePreview as newPreview} from './ta899-rc/core/structural-detailing/surface-footing-native-preview.js';
const src='Independent synthetic native surface benchmark';
async function fixture(storeys,L,B,H,axis){
 const p=createBimProject({id:'SYN-'+storeys,name:'Synthetic structure',floorCount:storeys,width:28,depth:18});p.spaces=[];p.walls=[];p.openings=[];p.program=[];p.brief.use=axis==='+X'?'office':'residential';p.revision=1;
 p.levels.forEach((l,i)=>{l.elevation=i*H;l.height=H+.25;l.slabThickness=.15;});
 p.bim.materials=[{id:'STEEL',name:'Synthetic steel',density:7850,color:'#aaaaaa',unitCost:1000,carbonFactor:1,description:src}];p.bim.authoring=emptyAuthoringData();
 const a=p.bim.authoring,b=p.buildings[0],x=2,y=2,xy=[[x,y],[x+L,y],[x+L,y+B],[x,y+B]].map(q=>[b.x+q[0],b.y+q[1]]),edge=axis==='+X'?1:3;
 a.nodes.push({id:'WA',buildingId:b.id,x,y},{id:'WB',buildingId:b.id,x:x+(axis==='+X'?L:0),y:y+(axis==='+Y'?B:0)});
 for(let j=1;j<=storeys;j++){
  a.walls.push({id:'WALL'+j,levelId:p.levels[j-1].id,startNodeId:'WA',endNodeId:'WB',thickness:.2,heightMode:'fixed',height:H,kind:'internal'});
  p.bim.elements.push({id:'SLAB'+j,name:'Slab '+j,category:'slab',levelId:p.levels[j-1].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x,y,z:H-.075,width:L,depth:B,height:.15,rotation:0}});
 }
 for(let i=0;i<4;i++)p.bim.elements.push({id:'BASE'+i,name:'Foundation '+i,category:'foundation',levelId:p.levels[0].id,typeId:null,materialId:null,systemId:null,phase:'new',locked:false,description:src,classification:null,properties:[],geometry:{kind:'box',x:xy[i][0]-b.x-.75,y:xy[i][1]-b.y-.75,z:-.4,width:1.5,depth:1.5,height:.4,rotation:0}});
 const project=normalizeBuildingProject(p),sha=await hashJSON(project),rev=project.revision,nodes=[],members=[],plates=[],walls=[],footings=[],nodalLoads=[],E=30e9;
 for(let j=0;j<=storeys;j++)for(let i=0;i<4;i++)nodes.push({id:'N'+j+'_'+i,position:[...xy[i],H*j],restraints:Array(6).fill(j===0)});
 for(let j=1;j<=storeys;j++){
  for(let i=0;i<4;i++){const id='C'+j+'_'+i;members.push({id,objectId:'OBJ'+id,from:'N'+(j-1)+'_'+i,to:'N'+j+'_'+i,materialId:'M',sectionId:'S',localY:[1,0,0]});nodalLoads.push({nodeId:'N'+j+'_'+i,forces:[0,0,-4000],moments:[0,0,0]});}
  plates.push({id:'P'+j,objectId:'SLAB'+j,elevationM:H*j,elevationSource:src,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:xy.map(([xM,yM],i)=>({id:'P'+i,xM,yM,fixed:[false,false,false],supportSource:src})),elements:[{id:'Q',nodeIds:['P0','P1','P2','P3'],pressurePa:1000,source:src}],sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},connections:xy.map((_,i)=>({surfaceNodeId:'P'+i,frameNodeId:'N'+j+'_'+i,source:src}))});
  walls.push({id:'W'+j,objectId:'WALL'+j,model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[...xy[0],H*(j-1)],lengthM:axis==='+X'?L:B,heightM:H,subdivisionsU:1,subdivisionsV:1,EPa:E,nu:0,thicknessM:.2,sources:{geometry:src,material:src,mesh:src},nodes:[0,1,2,3].map(i=>({id:'W'+(i%2)+':'+Math.floor(i/2),fixed:[j===1&&i<2,j===1&&i<2],force:[0,0],supportSource:src,loadSource:src}))},connections:[[0,0],[0,1],[1,0],[1,1]].map(([h,i])=>({surfaceNodeId:'W'+i+':'+h,frameNodeId:'N'+(j-1+h)+'_'+(i?edge:0),source:src}))});
 }
 for(let i=0;i<4;i++){footings.push({id:'F'+i,objectId:'BASE'+i,nodeId:'N0_'+i,centerM:[...xy[i],0],lengthM:1.5,widthM:1.5,subgradeModulusNPerM3:1e9,source:src});nodalLoads.push({nodeId:'N0_'+i,forces:[0,0,-18000],moments:[0,0,0]});}
 const frame={id:'F',sourceModelHash:sha,sourceRevision:rev,units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[{id:'M',E,G:12.5e9,source:src}],sections:[{id:'S',A:.4*.4,Iy:.4**4/12,Iz:.4**4/12,J:.0036,source:src}],loadCases:[{id:'L',source:src,nodalLoads}]};
 const model={frame,plates,walls,footings},request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceRevision:rev,expectedSourceModelSHA256:sha,expectedModelSHA256:await hashJSON(model)};
 const combinationRequest={format:'tensorarchitect-multi-surface-load-combinations',schemaVersion:1,cases:[{id:'G',source:src,request}],combinations:[{id:'G1',source:src,factors:[{caseId:'G',factor:1}]},{id:'G2',source:src,factors:[{caseId:'G',factor:1.5}]}]};
 return await bind(project,combinationRequest);
}
async function bind(project,combinationRequest,changedThickness=.4){
 const sha=await hashJSON(project);for(const c of combinationRequest.cases){const r=c.request;r.expectedSourceRevision=r.model.frame.sourceRevision=project.revision;r.expectedSourceModelSHA256=r.model.frame.sourceModelHash=sha;r.expectedModelSHA256=await hashJSON(r.model);}
 const combination=await oldSolve(combinationRequest),combinationSHA256=await hashJSON(combination),feet=combination.results[0].request.model.footings;
 const assignments=feet.map((f,i)=>({footingId:f.id,objectId:f.objectId,supportMemberId:'C1_'+i,faceOffsetsM:[-.2,.2,-.2,.2],source:src,combinationSHA256}));
 const trials=feet.map(f=>({footingId:f.id,objectId:f.objectId,combinationSHA256,source:src,topElevationM:0,thicknessMm:f.id==='F0'?changedThickness*1000:400,coverMm:40,interlayerGapMm:10,densityKgM3:7850,axes:{X:{count:8,diameterMm:16},Y:{count:8,diameterMm:16}},concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:src}}));
 const ledgers=combination.results.flatMap(c=>feet.map(f=>({footingId:f.id,objectId:f.objectId,caseId:c.id,caseModelSHA256:c.result.modelSHA256,combinationSHA256,thicknessM:f.id==='F0'?changedThickness:.4,unitWeightNPerM3:20000,selfWeightFactor:c.id==='G1'?1:1.5,otherUniformDownPa:0,shearOffsetsM:[-.4,.4,-.4,.4],punchingBoundsM:[-1,1,-1,1].map(v=>v*(.2+(f.id==='F0'?changedThickness:.4)-.074)),source:src})));
 const conditions=ledgers.map(l=>({footingId:l.footingId,objectId:l.objectId,caseId:l.caseId,caseModelSHA256:l.caseModelSHA256,combinationSHA256,ftDesignPa:1.4e6,fyDesignPa:360e6,shearWidthXM:1.5,shearWidthYM:1.5,loadBasis:'reviewed-basic-combination',source:src}));
 for(const c of combination.results){const m=c.request.model,expected=-m.frame.loadCases[0].nodalLoads.reduce((sum,l)=>sum+l.forces[2],0)+m.plates.length*1000*(c.id==='G1'?1:1.5)*Math.abs((m.plates[0].model.nodes[1].xM-m.plates[0].model.nodes[0].xM)*(m.plates[0].model.nodes[3].yM-m.plates[0].model.nodes[0].yM));const actual=c.result.footings.reduce((sum,f)=>sum+f.centerReaction[0],0);assert.ok(Math.abs(expected-actual)<1e-7*Math.max(expected,1));console.log('BALANCE',JSON.stringify({case:c.id,revision:project.revision,errorN:Math.abs(expected-actual)}));}
 return {project,expectedProjectSHA256:sha,combinationRequest,expectedCombinationSHA256:combinationSHA256,assignments,ledgers,trials,conditions};
}
async function request(f){
 const stabilityRequest={format:'tensorarchitect-multi-surface-combination-stability',schemaVersion:1,maxLoadFactor:100,combinationRequest:f.combinationRequest};
 const stability=await oldStability(stabilityRequest),model=f.combinationRequest.cases[0].request.model,candidates=[{id:'D8',diameterMm:8,maximumPitchMm:200,source:src}];
 const slab={leverArmMm:60,effectiveSteelStressMPa:300,minimumAreaMm2PerM:200,coverMm:16,clearGapMm:5,maximumPitchMm:250,densityKgM3:7850,geometrySource:src,steelSource:src,ruleSource:src};
 const wall={effectiveStressMPa:300,yieldMPa:400,minimumUAreaMm2PerM:200,minimumVAreaMm2PerM:200,coverMm:20,minimumGapMm:10,maximumPitchMm:250,densityKgM3:7850,steelSource:src,detailSource:src,modelSource:src,midplaneSource:src,densitySource:src};
 const slabDesigns=model.plates.map(v=>({surfaceId:v.id,objectId:v.objectId,design:slab,candidates})),wallDesigns=model.walls.map(v=>({surfaceId:v.id,objectId:v.objectId,design:wall,candidates}));
 const hostSelections=[...slabDesigns.map(v=>({objectId:v.objectId,kind:'slab'})),...wallDesigns.map(v=>({objectId:v.objectId,kind:'wall'}))].map(v=>({...v,materialId:'STEEL',source:src}));
 return {surfaceRequest:{project:f.project,expectedProjectSHA256:f.expectedProjectSHA256,designRequest:{format:'tensorarchitect-multi-surface-design-reference',schemaVersion:1,stabilityRequest,expectedStabilitySHA256:await hashJSON(stability),bearing:null,members:[],slabDesigns,wallDesigns},hostSelections},footingRequest:f,footingMaterialSelections:f.trials.map(t=>({objectId:t.objectId,materialId:'STEEL',source:src,expectedCombinationSHA256:f.expectedCombinationSHA256}))};
}
import {prepareRcBiaxialCircularBars} from './ta899/core/structural-detailing/rc-biaxial-circular-bars.js';
import {evaluateRcBiaxialStrain as oldStrain} from './ta899/core/structural-detailing/rc-biaxial-strain.js';
import {evaluateRcBiaxialStrain as newStrain,prepareRcBiaxialCircularEvaluator} from './ta899-rc/core/structural-detailing/rc-biaxial-strain.js';
import {solveRcBiaxialDemand as oldDemand} from './ta899/core/structural-detailing/rc-biaxial-demand.js';
import {solveRcBiaxialDemand as newDemand} from './ta899-rc/core/structural-detailing/rc-biaxial-demand.js';
const oldtim=[],newtim=[];
for(const [widthMm,depthMm,d] of [[400,500,20],[1000,400,16]]){
 const circularBars=[[-1,-1],[1,-1],[-1,1],[1,1]].map(([x,y],i)=>({id:'B'+i,xMm:x*(widthMm/2-50),depthMm:depthMm/2+y*(depthMm/2-50),diameterMm:d}));
 const section={widthMm,depthMm,patches:prepareRcBiaxialCircularBars(widthMm,depthMm,circularBars,src).patches,concrete:{strengthMPa:30,peakStrain:.002,ultimateStrain:.0033,source:src},steel:{yieldMPa:400,modulusMPa:200000,ultimateStrain:.02,source:src},source:src};
 const prepared=prepareRcBiaxialCircularEvaluator(section,circularBars);
 const demands=[];
 for(const [center,gradientXPerMm,gradientYPerMm] of [[0,0,0],[.0004,2e-6,-3e-6],[-.0003,1.5e-6,2e-6],[-1e-9,1e-11,-1e-11],[.001,1e-6,1e-6]]){
  const strain={center,gradientXPerMm,gradientYPerMm,source:src},input={format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,circularBars,strain},a=oldStrain(input);
  assert.deepEqual(newStrain(input),a);assert.deepEqual(prepared(strain),a);
  demands.push({format:'tensorarchitect-rc-biaxial-demand',schemaVersion:1,memberId:'M',objectId:'O',sourceResultSHA256:'1'.repeat(64),section,circularBars,demand:{axialKN:a.axialKN,momentXKNm:a.momentXKNm,momentYKNm:a.momentYKNm,source:src}});
 }
 demands.push({...demands[0],demand:{axialKN:1e8,momentXKNm:1e8,momentYKNm:1e8,source:src}});
 const witness=[];for(const input of demands){const hash=await hashJSON(input),a=await oldDemand(input),b=await newDemand(input);assert.deepEqual(a,b);assert.equal(await hashJSON(input),hash);witness.push({converged:b.converged,evaluations:b.evaluations,residual:b.maxScaledResidual});}
 const zero={center:0,gradientXPerMm:0,gradientYPerMm:0,source:src},oldZero=prepared(zero);const mutable=structuredClone(section),mutableBars=structuredClone(circularBars),owned=prepareRcBiaxialCircularEvaluator(mutable,mutableBars);mutable.concrete.strengthMPa=2;mutableBars[0].diameterMm=80;assert.deepEqual(owned(zero),oldZero);
 for(const strain of [{...zero,center:.1},{...zero,gradientXPerMm:.01},{...zero,center:NaN}]){assert.throws(()=>prepared(strain));assert.throws(()=>oldStrain({format:'tensorarchitect-rc-biaxial-strain',schemaVersion:1,section,circularBars,strain}));}
 for(const bad of [circularBars.map((x,i)=>i===1?{...x,xMm:circularBars[0].xMm,depthMm:circularBars[0].depthMm}:x),circularBars.map((x,i)=>i===0?{...x,xMm:widthMm/2}:x),circularBars.map((x,i)=>i===0?{...x,diameterMm:30}:x)]){assert.throws(()=>prepareRcBiaxialCircularEvaluator(section,bad));await assert.rejects(()=>oldDemand({...demands[0],circularBars:bad}));await assert.rejects(()=>newDemand({...demands[0],circularBars:bad}));}
 console.log('RC',JSON.stringify({widthMm,depthMm,witness,allDeepEqual:true,invalidGeometryRejected:3,invalidStrainRejected:3,mutationIsolated:true}));
}
for(const args of [[2,4,3,3.2,'+X'],[4,3,5,3.5,'+Y']]){
 const f=await fixture(...args),q=f.combinationRequest,input=await request(f),hash=await hashJSON(input);const a=await oldPreview(input),b=await newPreview(input);assert.deepEqual(b,a);assert.equal(await hashJSON(input),hash);
 const before=[],after=[];for(let i=0;i<4;i++)for(const old of i%2===0?[true,false]:[false,true]){const t=performance.now();const c=await (old?oldPreview:newPreview)(input);const ms=performance.now()-t;assert.deepEqual(c,a);(old?before:after).push(ms);}
 const p=structuredClone(f.project);p.revision++;const base=p.bim.elements.find(e=>e.id==='BASE0');base.geometry.height=.45;base.geometry.z=-.45;const cr=structuredClone(q);cr.cases[0].request.model.frame.loadCases[0].nodalLoads.find(l=>l.nodeId==='N0_0').forces[2]=-20250;const next=await request(await bind(normalizeBuildingProject(p),cr,.45));const c=await newPreview(next);assert.deepEqual(c,await oldPreview(next));await assert.rejects(()=>newPreview({...next,surfaceRequest:input.surfaceRequest}),/Mixed BIM source/);
 const geom=(r,id)=>r.footing.elements.filter(e=>e.properties.some(p=>p.name==='HostId'&&p.value===id)).map(e=>e.geometry);assert.notDeepEqual(geom(b,'BASE0'),geom(c,'BASE0'));for(const id of ['BASE1','BASE2','BASE3'])assert.deepEqual(geom(b,id),geom(c,id));
 const missing=structuredClone(input);missing.footingMaterialSelections.shift();const partial=await newPreview(missing);assert.deepEqual(partial,await oldPreview(missing));assert.equal(partial.elements.length,b.elements.length-16);
 const median=x=>{x=[...x].sort((a,b)=>a-b);return (x[1]+x[2])/2};console.log('RESULT',JSON.stringify({storeys:args[0],bars:b.elements.length,coverage:b.coverage.map(r=>({objectId:r.objectId,status:r.status})),unmappedFrame:b.unmappedAnalysisObjects.filter(r=>r.kind==='frame-member').length,beforeMs:before,afterMs:after,beforeMedianMs:median(before),afterMedianMs:median(after),fullOutputSHA256:await hashJSON(b),changedSHA256:await hashJSON(c),allDeepEqual:true,staleRejected:true,missingIsolated:true}));
}
