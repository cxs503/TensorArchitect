/** Offline block assembly adapter; existing per-block gates unchanged. No local solution is used. */
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {assembleMultiSurfaceFrameSystem} from '../../dist/core/structural/multi-surface-frame.js';
import {assembleFrame3DSystem} from '../../dist/core/structural-frame3d.js';
import {hashJSON} from '../../dist/core/production-data.js';
const need=(ok,m)=>{if(!ok)throw Error(m);}, arr=a=>Array.from(a), mat=a=>a.map(arr), hash=b=>createHash('sha256').update(b).digest('hex');
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(s);
export async function assemble(raw){
 const {model,expectedSHA256}=raw; need(raw.format==='TA-offline-coupled-blocks/1'&&await hashJSON(model)===expectedSHA256,'stale input');
 const {blocks,bridges,sourceModelSHA256,sourceRevision,caseId}=model;
 need(Array.isArray(blocks)&&blocks.length>=1&&blocks.length<=32&&Array.isArray(bridges)&&bridges.length<=128&&validId(caseId),'block budget or case');
 const dofs=[],fixed=[],F=[],entries=[],members=[],feet=[],surfaces=[],nodes=[],owners=new Map(),ids=new Set(),boxes=[],graph=new Map();
 const claim=id=>{need(!ids.has(id),'duplicate global object '+id);ids.add(id);return id;};
 const put=(K,map)=>{for(let i=0;i<K.length;i++)for(let j=0;j<K.length;j++)if(K[i][j]!==0)entries.push([map[i],map[j],K[i][j]]);};
 const member=(e,offset,id,objectId,from,to,map)=>({id,objectId,from,to,materialId:e.member.materialId,sectionId:e.member.sectionId,dofs:map??e.dofs.map(i=>i+offset),T:mat(e.T),k:mat(e.k),axes:mat(e.axes),length:Math.hypot(...nodes.find(n=>n.id===to).position.map((x,i)=>x-nodes.find(n=>n.id===from).position[i]))});
 for(const b of blocks){
  need(validId(b.id)&&!graph.has(b.id),'duplicate block');graph.set(b.id,new Set());
  const a=await assembleMultiSurfaceFrameSystem(b.request),o=dofs.length,prefix=x=>b.id+'/'+x;
  need(a.p.expectedSourceModelSHA256===sourceModelSHA256&&a.p.expectedSourceRevision===sourceRevision&&a.f.model.loadCases[0].id===caseId,'block source or case mismatch');
  const xyz=[...a.dofs.map(d=>d.pos),...a.feet.flatMap(f=>[[f.c[0]-f.L/2,f.c[1]-f.B/2,f.c[2]],[f.c[0]+f.L/2,f.c[1]+f.B/2,f.c[2]]])];
  const box=[0,1].map(i=>[Math.min(...xyz.map(p=>p[i])),Math.max(...xyz.map(p=>p[i]))]);
  // This first adapter admits only horizontally disjoint modules; all inter-module transfers are explicit beams.
  need(boxes.every(q=>box.some((v,i)=>v[0]>q[i][1]+1e-8||q[i][0]>v[1]+1e-8)),'overlapping or touching module footprints');boxes.push(box);
  dofs.push(...a.dofs.map(d=>({...d,block:b.id})));fixed.push(...a.fixed);F.push(...a.F);put(a.S,Array.from({length:a.nd},(_,i)=>o+i));
  a.fn.forEach((n,i)=>{const id=prefix(n.id);nodes.push({id,position:n.position,dofs:Array.from({length:6},(_,j)=>o+6*i+j)});owners.set(id,{n,block:b.id});});
  a.f.prepared.forEach(e=>members.push(member(e,o,prefix(e.member.id),claim(prefix(e.member.objectId)),prefix(e.member.from),prefix(e.member.to))));
  a.feet.forEach(f=>feet.push({id:prefix(f.id),objectId:claim(prefix(f.objectId)),nodeId:prefix(f.nodeId),d:f.d.map(i=>o+i),H:f.H,D:f.D,L:f.L,B:f.B,k:f.k,center:f.c}));
  for(const v of a.parts){const {a:s,dim,sign}=v;const signs=v.map.map((_,i)=>v.links.has(Math.floor(i/dim))?sign[i%dim]:1);
   surfaces.push({id:prefix(v.id),objectId:claim(prefix(v.objectId)),type:v.type,dim,map:v.map.map(i=>i+o),signs,K:mat(s.K),F:arr(s.F),nodes:s.nodes.map((n,i)=>({id:n.id,position:v.pos[i]})),elements:s.elements.map(e=>{if(v.type==='wall')return {id:e.id,nodeIds:e.nodeIds,dof:e.dof,B:e.B,D:e.D};const {B,g,w}=s.matrix(e,0,0);return {id:e.id,nodeIds:e.ids.map(i=>s.nodes[i].id),dof:e.dof,B:mat(B),Db:mat(s.Db),g:mat(g),w:arr(w),S:s.S};})});}
 }
 const pairs=new Set(),bridgeIds=new Set();for(const b of bridges){
  need(validId(b.id)&&validId(b.objectId)&&typeof b.source==='string'&&b.source.trim(),'bridge identity/source');
  need(!bridgeIds.has(b.id),'duplicate bridge ID');bridgeIds.add(b.id);const a=owners.get(b.from),c=owners.get(b.to);need(a&&c&&a.block!==c.block,'invalid inter-block connection');
  const pair=[b.from,b.to].sort().join('|');need(!pairs.has(pair),'duplicate bridge endpoints');pairs.add(pair);graph.get(a.block).add(c.block);graph.get(c.block).add(a.block);
  // Element stiffness extraction only. Temporary restraints permit the old element assembler to factor its tiny system; never copied to global boundary.
  const m={id:'bridge',units:{length:'m',force:'N',stress:'Pa',mass:'kg',rotation:'rad'},basis:{source:b.source},nodes:[{id:'I',position:a.n.position,restraints:[true,true,true,true,true,true]},{id:'J',position:c.n.position,restraints:[false,false,false,false,false,false]}],materials:[b.material],sections:[b.section],members:[{id:b.id,objectId:b.objectId,from:'I',to:'J',materialId:b.material.id,sectionId:b.section.id,localY:b.localY}],loadCases:[{id:caseId,source:b.source,nodalLoads:[]}],sourceModelHash:sourceModelSHA256,sourceRevision};
  const e=assembleFrame3DSystem(m).prepared[0],map=[...nodes.find(n=>n.id===b.from).dofs,...nodes.find(n=>n.id===b.to).dofs];put(e.global,map);members.push(member(e,0,'bridge/'+b.id,claim('bridge/'+b.objectId),b.from,b.to,map));
 }
 const reached=new Set([blocks[0].id]);for(const id of reached)for(const j of graph.get(id))reached.add(j);need(reached.size===blocks.length,'disconnected module graph');
 need(dofs.length<=12000&&entries.length<=2000000,'global assembly budget');
 return {format:'TA-offline-coupled-assembly/1',inputSHA256:expectedSHA256,sourceModelSHA256,sourceRevision,caseId,dofs,fixed,F,entries,nodes,members,feet,surfaces,engineeringApproved:false,readyForConstruction:false};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){const bytes=readFileSync(process.argv[2]);const a=await assemble(JSON.parse(bytes));a.requestByteSHA256=hash(bytes);writeFileSync(process.argv[3],JSON.stringify(a));}
