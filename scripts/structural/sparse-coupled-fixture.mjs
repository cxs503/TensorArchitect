/** Fully synthetic two-storey coupled module fixture, repeated with explicit bridge members.
 * node scripts/structural/sparse-coupled-fixture.mjs 7 G request.json
 * G and GX use the same structure; GX adds [80,0,-500] N at B0/R0.
 * No real material, load, support or code approval is inferred. */
import {writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {hashJSON} from '../../dist/core/production-data.js';
const src='Public synthetic numerical test, not a project condition',bridgeSource='Public synthetic assembly fixture; not project conditions',E=30e9;
const sourceModelSHA256=createHash('sha256').update('public synthetic sparse coupled fixture v1').digest('hex'),sourceRevision=1;
const material={id:'M',E,G:12.5e9,source:src,density:2500},section={id:'S',A:.1,Iy:.002,Iz:.002,J:.004,source:src};
export async function fixture(count,caseId){
 if(!Number.isInteger(count)||count<1||count>32||!['G','GX'].includes(caseId))throw Error('fixture count/case');
 const blocks=[],bridges=[];
 for(let i=0;i<count;i++){
  const prefix='B'+i+'-',x0=10+4*i,y0=20,xy=[[x0,y0],[x0+2,y0],[x0+2,y0+2],[x0,y0+2]],nodes=[],members=[];
  const node=(id,position,fixed)=>({id,position,restraints:Array(6).fill(fixed)}),member=(id,from,to,localY)=>({id,from,to,materialId:'M',sectionId:'S',localY,objectId:prefix+'OBJ'+id});
  for(let j=0;j<4;j++){nodes.push(node('B'+j,[...xy[j],0],true),node('T'+j,[...xy[j],3],false));members.push(member('C'+j,'B'+j,'T'+j,[1,0,0]));}
  for(let j=0;j<4;j++){nodes.push(node('R'+j,[...xy[j],6],false));members.push(member('C'+j+'R','T'+j,'R'+j,[1,0,0]));}
  for(const level of ['T','R'])for(let j=0;j<4;j++)members.push(member('BEAM'+level+j,level+j,level+((j+1)%4),[0,0,1]));
  const nodalLoads=['T0','T1','R0','R1'].map(nodeId=>({nodeId,forces:caseId==='GX'&&i===0&&nodeId==='R0'?[80,0,-1500]:[0,0,-1000],moments:[0,0,0]}));
  const frame={id:'F',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:src},nodes,members,materials:[material],sections:[section],loadCases:[{id:caseId,source:src,nodalLoads}],sourceModelHash:sourceModelSHA256,sourceRevision};
  const plateNode=(id,xM,yM)=>({id,xM,yM,fixed:[false,false,false],supportSource:src}),quad=(id,nodeIds)=>({id,nodeIds,pressurePa:1000,source:src}),link=(surfaceNodeId,frameNodeId)=>({surfaceNodeId,frameNodeId,source:src});
  const plate=(j,nodes,elements,links)=>({id:'P'+j,objectId:prefix+'SLAB'+j,model:{format:'tensorarchitect-mesh-mindlin-plate',schemaVersion:1,thicknessM:.1,EPa:E,nu:.2,shearCorrection:5/6,foundationModulusNPerM3:0,nodes,elements,sources:{geometry:src,material:src,foundation:src,shearCorrection:src}},elevationM:3*(j+1),elevationSource:src,connections:links});
  const pn=[],pe=[],grid=[0,.5,1.5,2];for(let y=0;y<4;y++)for(let x=0;x<4;x++)pn.push(plateNode('N'+x+':'+y,x0+grid[x],y0+grid[y]));
  for(let y=0;y<3;y++)for(let x=0;x<3;x++)if(x!==1||y!==1)pe.push(quad('E'+x+':'+y,['N'+x+':'+y,'N'+(x+1)+':'+y,'N'+(x+1)+':'+(y+1),'N'+x+':'+(y+1)]));
  const plates=[plate(0,xy.map(([x,y],j)=>plateNode('P'+j,x,y)),[quad('Q',['P0','P1','P2','P3'])],xy.map((_,j)=>link('P'+j,'T'+j))),plate(1,pn,pe,['N0:0','N3:0','N3:3','N0:3'].map((n,j)=>link(n,'R'+j)))];
  const walls=[0,1].map(j=>{const nx=j?1:4,ny=j?1:3,wn=[];for(let y=0;y<=ny;y++)for(let x=0;x<=nx;x++){const fixed=!j&&y===0&&(x===0||x===nx);wn.push({id:'W'+x+':'+y,fixed:[fixed,fixed],force:[0,0],supportSource:src,loadSource:src});}
   const model={format:j?'tensorarchitect-rectangular-wall-membrane':'tensorarchitect-grid-opening-wall-membrane',schemaVersion:1,axis:'+X',originM:[x0,y0,j*3],lengthM:2,heightM:3,subdivisionsU:nx,subdivisionsV:ny,EPa:E,nu:0,thicknessM:.1,sources:{geometry:src,material:src,mesh:src},nodes:wn};if(!j)model.openings=[{i0:1,i1:3,j0:1,j1:2,source:src}];
   return {id:'W'+j,objectId:prefix+'WALL'+j,model,connections:[link('W0:0',j?'T0':'B0'),link('W'+nx+':0',j?'T1':'B1'),link('W0:'+ny,j?'R0':'T0'),link('W'+nx+':'+ny,j?'R1':'T1')]};});
  const footings=xy.map(([x,y],j)=>({id:'F'+j,objectId:prefix+'BASE'+j,nodeId:'B'+j,centerM:[x,y,0],lengthM:1,widthM:1,subgradeModulusNPerM3:j<2?40e6:20e6,source:src}));
  const model={frame,plates,walls,footings};blocks.push({id:'B'+i,request:{format:'tensorarchitect-multi-surface-frame',schemaVersion:1,model,expectedSourceModelSHA256:sourceModelSHA256,expectedSourceRevision:sourceRevision,expectedModelSHA256:await hashJSON(model)}});
  if(i>0)for(const [a,b] of [['T1','T0'],['T2','T3'],['R1','R0'],['R2','R3']]){const id='L'+i+a;bridges.push({id,objectId:'OBJ'+id,from:'B'+(i-1)+'/'+a,to:'B'+i+'/'+b,material,section,localY:[0,0,1],source:bridgeSource});}
 }
 const model={blocks,bridges,sourceModelSHA256,sourceRevision,caseId};return {format:'TA-offline-coupled-blocks/1',model,expectedSHA256:await hashJSON(model)};
}
if(process.argv[1]?.endsWith('sparse-coupled-fixture.mjs'))writeFileSync(process.argv[4],JSON.stringify(await fixture(Number(process.argv[2]),process.argv[3])));
