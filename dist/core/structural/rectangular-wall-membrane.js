/** Bounded rectangular vertical wall membrane: regular conforming CST grid, explicit SI inputs. */
import {checkJSON,plain,text,finite,rows,unique} from '../production-data.js';
import {normalizePlaneStressCST} from '../structural-plane-stress.js';
const fail=m=>{throw new RangeError(m)};
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export function assembleRectangularWallMembrane(input){
 checkJSON(input);
 const opened=input.format==='tensorarchitect-grid-opening-wall-membrane';
 const p=plain(input,['format','schemaVersion','originM','axis','lengthM','heightM','subdivisionsU','subdivisionsV','EPa','nu','thicknessM','sources','nodes',...(opened?['openings']:[])],'wall');
 if((!opened&&p.format!=='tensorarchitect-rectangular-wall-membrane')||p.schemaVersion!==1)fail('Unsupported wall membrane format');
 if(!['+X','+Y'].includes(p.axis))fail('Wall axis must be +X or +Y; arbitrary orientation unsupported');
 const axis=p.axis==='+X'?0:1;
 if(!Array.isArray(p.originM)||p.originM.length!==3)fail('Explicit wall origin required');
 const origin=p.originM.map(v=>finite(v,'originM',-1e5,1e5)),L=finite(p.lengthM,'lengthM',.01,1000),H=finite(p.heightM,'heightM',.01,1000);
 const nx=finite(p.subdivisionsU,'subdivisionsU',1,30),ny=finite(p.subdivisionsV,'subdivisionsV',1,30);
 if(!Number.isInteger(nx)||!Number.isInteger(ny)||(nx+1)*(ny+1)>120||2*nx*ny>500)fail('Wall mesh exceeds integer grid/node/element bounds');
 const E=finite(p.EPa,'EPa',1e3,1e15),nu=finite(p.nu,'nu',-.49,.49),t=finite(p.thicknessM,'thicknessM',1e-5,100);
 if(t/Math.min(L,H)>.2)fail('Wall too thick for membrane idealization');
 const ss=plain(p.sources,['geometry','material','mesh'],'wall sources'),sources=Object.fromEntries(['geometry','material','mesh'].map(k=>[k,text(ss[k],k,4000)]));
 const openings=opened?rows(p.openings,'wall openings',32).map(o=>{
  plain(o,['i0','i1','j0','j1','source'],'wall opening');
  const i0=finite(o.i0,'i0',1,nx-1),i1=finite(o.i1,'i1',1,nx-1),j0=finite(o.j0,'j0',1,ny-1),j1=finite(o.j1,'j1',1,ny-1);
  if(![i0,i1,j0,j1].every(Number.isInteger)||i1<=i0||j1<=j0)fail('Opening must be a positive strictly interior grid rectangle');
  return {i0,i1,j0,j1,source:text(o.source,'opening source',4000)};
 }):[];
 if(opened&&!openings.length)fail('Explicit nonempty openings required');
 for(let i=0;i<openings.length;i++)for(let j=0;j<i;j++){const a=openings[i],b=openings[j];if(a.i0<=b.i1&&b.i0<=a.i1&&a.j0<=b.j1&&b.j0<=a.j1)fail('Opening rectangles must not overlap or touch');}
 const id=(i,j)=>'W'+i+':'+j,cells=[],used=new Set();
 for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)if(!openings.some(o=>i>=o.i0&&i<o.i1&&j>=o.j0&&j<o.j1)){
  const corners=[id(i,j),id(i+1,j),id(i+1,j+1),id(i,j+1)];cells.push(corners);corners.forEach(k=>used.add(k));
 }
 const count=used.size,given=rows(p.nodes,'wall nodes',count);
 if(given.length!==count)fail('Every wall grid node requires explicit conditions');
 unique(given.map(v=>v.id),'wall node ids');const byId=new Map(given.map(v=>[v.id,v]));
 const model={format:'tensorarchitect-plane-stress-cst',schemaVersion:1,id:'WALL',units:{length:'m',force:'N',stress:'Pa'},source:sources.geometry+'; '+sources.mesh,nodes:[],elements:[]};
 for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
  const key=id(i,j);if(!used.has(key))continue;const v=byId.get(key);if(!v)fail('Missing wall node '+key);
  plain(v,['id','fixed','force','supportSource','loadSource'],'wall node');
  model.nodes.push({id:key,xy:[L*i/nx,H*j/ny],fixed:v.fixed,force:v.force,supportSource:text(v.supportSource,'wall support source',4000),loadSource:text(v.loadSource,'wall load source',4000)});
 }
 for(const [a,b,c,d] of cells)for(const ns of [[a,b,c],[a,c,d]])model.elements.push({id:'T'+model.elements.length,nodes:ns,E,nu,thickness:t,source:sources.material});
 // Reuse retained CST input validation. Topology is conforming by construction.
 const m=normalizePlaneStressCST(model),nodes=m.nodes.map(v=>{const position=origin.slice();position[axis]+=v.xy[0];position[2]+=v.xy[1];return {...v,position}}),index=new Map(nodes.map((v,i)=>[v.id,i])),nd=2*nodes.length;
 const K=Array.from({length:nd},()=>new Float64Array(nd)),F=nodes.flatMap(n=>n.force),factor=E/(1-nu*nu),D=[[factor,nu*factor,0],[nu*factor,factor,0],[0,0,factor*(1-nu)/2]];
 const elements=m.elements.map(el=>{
  const ix=el.nodes.map(k=>index.get(k)),[[x1,y1],[x2,y2],[x3,y3]]=ix.map(i=>nodes[i].xy),det=(x2-x1)*(y3-y1)-(x3-x1)*(y2-y1),area=det/2;
  if(!(area>0))fail('Nonpositive generated wall triangle area');
  const b=[y2-y3,y3-y1,y1-y2].map(v=>v/det),c=[x3-x2,x1-x3,x2-x1].map(v=>v/det),B=[b.flatMap(v=>[v,0]),c.flatMap(v=>[0,v]),b.flatMap((v,i)=>[c[i],v])],dof=ix.flatMap(i=>[2*i,2*i+1]),DB=D.map(row=>Array.from({length:6},(_,j)=>dot(row,B.map(v=>v[j]))));
  for(let i=0;i<6;i++)for(let j=0;j<6;j++)K[dof[i]][dof[j]]+=area*t*dot(B.map(v=>v[i]),DB.map(v=>v[j]));
  return {id:el.id,nodeIds:el.nodes,areaM2:area,volumeM3:area*t,B,D,dof};
 });
 const openingAreaM2=openings.reduce((a,o)=>a+(o.i1-o.i0)*(o.j1-o.j0)*L/nx*H/ny,0),netAreaM2=L*H-openingAreaM2;
 if(Math.abs(elements.reduce((a,e)=>a+e.areaM2,0)-netAreaM2)>1e-10*netAreaM2)fail('Wall net area verification failed');
 return {K,F,nd,nodes,elements,axis,origin,sources,parameters:{lengthM:L,heightM:H,subdivisionsU:nx,subdivisionsV:ny,EPa:E,nu,thicknessM:t,...(opened?{openings,openingAreaM2,netAreaM2}:{})},referenceModel:m};
}
