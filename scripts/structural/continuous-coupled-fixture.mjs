/** Fixed public synthetic continuous 3-storey fixture. Not general BIM admission. */
import {readFileSync,writeFileSync} from 'node:fs';
import {hashJSON} from '../../dist/core/production-data.js';
const src='Public synthetic continuous grid; not engineering approval', E=30e9;
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const nodeId=(x,y,z)=>`N${x}_${y}_${z}`;
export async function fixture(caseId){
 need(['G','GX'].includes(caseId),'unknown explicit case');
 const nodes=[],members=[],plates=[],walls=[],footings=[],objects=[],links=[];
 const material={id:'M',E,G:12.5e9,source:src,density:2500},section={id:'S',A:.16,Iy:.0021333333333333334,Iz:.0021333333333333334,J:.0036,source:src};
 const add=(id,kind)=>{objects.push({id,kind,source:src});return id;};
 const member=(id,from,to,localY)=>members.push({id,objectId:add('OBJ'+id,'member'),from,to,materialId:'M',sectionId:'S',localY});
 const link=(component,surfaceNodeId,frameNodeId)=>{links.push({component,surfaceNodeId,frameNodeId,state:'confirmed-synthetic',source:src});return {surfaceNodeId,frameNodeId,source:src};};
 for(let z=0;z<4;z++)for(let y=0;y<4;y++)for(let x=0;x<4;x++){
  const id=nodeId(x,y,z);nodes.push({id,position:[3*x,3*y,3*z],restraints:Array(6).fill(z===0)});
  if(z)member('C'+id,nodeId(x,y,z-1),id,[1,0,0]);
  if(z&&x)member('X'+id,nodeId(x-1,y,z),id,[0,0,1]);
  if(z&&y)member('Y'+id,nodeId(x,y-1,z),id,[0,0,1]);
  if(!z)footings.push({id:'F'+id,objectId:add('BASE'+id,'footing'),nodeId:id,centerM:[3*x,3*y,0],lengthM:2,widthM:2,subgradeModulusNPerM3:40e6,source:src});
 }
 for(let z=1;z<4;z++){
  const id='P'+z,pn=[],pe=[],connections=[];
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){const s=`P${x}_${y}`;pn.push({id:s,xM:3*x,yM:3*y,fixed:[false,false,false],supportSource:src});connections.push(link(id,s,nodeId(x,y,z)));}
  for(let y=0;y<3;y++)for(let x=0;x<3;x++)if(x!==1||y!==1)pe.push({id:`Q${x}_${y}`,nodeIds:[`P${x}_${y}`,`P${x+1}_${y}`,`P${x+1}_${y+1}`,`P${x}_${y+1}`],pressurePa:2000,source:src});
  plates.push({id,objectId:add('SLAB'+z,'plate'),model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.15,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes:pn,elements:pe,sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},elevationM:3*z,elevationSource:src,connections});
 }
 for(const axis of ['+X','+Y']){
  const id=axis==='+X'?'WX':'WY',wn=[],connections=[];
  for(let z=0;z<4;z++)for(let i=0;i<4;i++){const s=`W${i}:${z}`;wn.push({id:s,fixed:[z===0,z===0],force:[0,0],supportSource:src,loadSource:src});connections.push(link(id,s,axis==='+X'?nodeId(i,0,z):nodeId(0,i,z)));}
  walls.push({id,objectId:add('WALL'+id,'wall'),model:{format:'tensorarchitect-rectangular-wall-membrane',schemaVersion:1,axis,originM:[0,0,0],lengthM:9,heightM:9,subdivisionsU:3,subdivisionsV:3,EPa:E,nu:.2,thicknessM:.15,sources:{geometry:src,material:src,mesh:src},nodes:wn},connections});
 }
 const manifest={format:'TA-public-continuous-scope/1',sourceRevision:1,objects,links,projectionCandidates:[{from:'N0_0_1',to:'N0_0_2',state:'projection-only',connection:false}],cases:['G','GX'],openingCells:plates.map(p=>({id:p.id,omitted:'Q1_1',areaM2:9})),nodes:nodes.map(n=>({id:n.id,position:n.position,restraints:n.restraints})),members,materials:[material],sections:[section],plateGeometry:plates,wallGeometry:walls,footingGeometry:footings};
 const sourceModelSHA256=await hashJSON(manifest),sourceRevision=1;
 const nodalLoads=nodes.filter(n=>!n.restraints[0]).map(n=>({nodeId:n.id,forces:[caseId==='GX'&&n.id==='N3_3_3'?1000:0,0,-10000],moments:[0,0,0]}));
 const frame={id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[material],sections:[section],loadCases:[{id:caseId,source:src,nodalLoads}],sourceModelHash:sourceModelSHA256,sourceRevision};
 const model={frame,plates,walls,footings};
 const request={format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceModelSHA256:sourceModelSHA256,expectedSourceRevision:sourceRevision,expectedModelSHA256:await hashJSON(model)};
 const outer={blocks:[{id:'B0',request}],bridges:[],sourceModelSHA256,sourceRevision,caseId};
 return {manifest,request:{format:'TA-offline-coupled-blocks/1',model:outer,expectedSHA256:await hashJSON(outer)}};
}
/** Reconstruct the fixed authoritative scope independently of incoming request; rehashing a reduced request cannot authorize it. */
export async function admit(bundle){
 const expected=await fixture(bundle.request?.model?.caseId);
 need(await hashJSON(bundle.manifest)===await hashJSON(expected.manifest),'scope/connection manifest mismatch');
 need(await hashJSON(bundle.request)===await hashJSON(expected.request),'missing object, changed condition, wrong connection or stale request');
 return bundle.request;
}
if(process.argv[1]?.endsWith('continuous-coupled-fixture.mjs')){
 const [mode,arg,out]=process.argv.slice(2);
 if(mode==='generate')writeFileSync(out,JSON.stringify(await fixture(arg)));
 else if(mode==='admit')writeFileSync(out,JSON.stringify(await admit(JSON.parse(readFileSync(arg)))));
 else throw Error('generate CASE bundle.json or admit bundle.json request.json');
}
