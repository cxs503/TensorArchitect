/** WP-014: sourced room electrical load associations and conditional distribution checks. */
import {normalizeBuildingProject} from '../building-project.js';
import {authoringClearHeight} from '../bim-authoring.js';
import {authoredNetworkEndpointInside} from '../intelligent/room-network-coverage.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
import {checkJSON,plain,id,text,rows,hashJSON,clone} from '../production-data.js';

export async function buildRoomPowerCoverage(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','systemId','systemSource','roomServices','distributionInput','backgroundLoads'],'room power input');
 const x=clone(raw),p=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(p);
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project');
 const canonical=v=>{if(id(v)!==v)throw new RangeError('noncanonical power ID');return v;};
 const systemId=canonical(x.systemId),systemSource=text(x.systemSource,'power system source');
 if(!p.bim.systems.some(s=>s.id===systemId&&s.discipline==='electrical'))throw new RangeError('missing electrical system');
 const assignments=new Map(p.bim.assignments.map(a=>[a.objectId,a]));
 const active=o=>(assignments.get(o.id)?.phase??o.phase)!=='demolished';
 const authored=(p.bim.authoring?.rooms??[]).filter(active),authoredIds=new Set(authored.map(s=>s.id));
 const inventory=[...p.spaces.filter(active),...authored],spaces=new Map(inventory.map(s=>[s.id,s])),levels=new Map(p.levels.map(l=>[l.id,l]));
 if(spaces.size!==inventory.length)throw new RangeError('duplicate room identity');
 const equipment=new Map(p.bim.elements.filter(o=>active(o)&&o.category==='equipment'&&o.systemId===systemId).map(o=>[o.id,o]));
 const distribution=runMepSystemDesignTool('electrical.distribution-tree',x.distributionInput);
 const loads=new Map();
 for(const c of x.distributionInput.circuits){canonical(c.id);for(const l of c.loads){const k=canonical(l.id);if(loads.has(k))throw new RangeError('duplicate load ID');loads.set(k,{c,l});}}
 const used=new Set(),usedEquipment=new Set(),declared=new Map();
 for(const b of rows(x.backgroundLoads,'background loads',1000)){
  plain(b,['loadId','source'],'background load');const k=canonical(b.loadId);text(b.source,'background load source');
  if(!loads.has(k)||used.has(k))throw new RangeError('unknown or duplicate load');used.add(k);
 }
 for(const d of rows(x.roomServices,'room power services',1000)){
  plain(d,['spaceId','applicability','source','bindings'],'room power service');
  const k=canonical(d.spaceId);
  if(!spaces.has(k)||declared.has(k)||!['required','not-applicable'].includes(d.applicability))throw new RangeError('invalid or duplicate room declaration');
  const bindings=rows(d.bindings,'room load bindings',200);
  if(d.applicability==='not-applicable'&&bindings.length)throw new RangeError('non-applicable room has loads');
  for(const b of bindings){
   plain(b,['loadId','equipmentId','source'],'room load binding');const l=canonical(b.loadId),e=canonical(b.equipmentId);
   if(!loads.has(l)||used.has(l)||usedEquipment.has(e))throw new RangeError('unknown or duplicate load/equipment binding');
   used.add(l);usedEquipment.add(e);
  }
  declared.set(k,d);
 }
 const inside=(o,s)=>{
  const a=o?.geometry;if(!o||o.levelId!==s.levelId||a.kind!=='box'||a.z<0||a.z+a.height>authoringClearHeight(p,s.levelId))return false;
  if(authoredIds.has(s.id))return authoredNetworkEndpointInside(a,s);
  const t=a.rotation*Math.PI/180,c=Math.cos(t),v=Math.sin(t);
  return [[0,0],[a.width,0],[a.width,a.depth],[0,a.depth]].every(([u,w])=>{const px=a.x+c*u-v*w,py=a.y+v*u+c*w;return px>=s.x&&px<=s.x+s.width&&py>=s.y&&py<=s.y+s.depth;});
 };
 const roomRows=[];
 for(const s of inventory){
  const d=declared.get(s.id),l=levels.get(s.levelId),base={spaceId:s.id,levelId:s.levelId,buildingId:l.buildingId,source:d?.source??null,bindings:d?.bindings??[],status:'blocked',issue:null,realPowerW:null,circuitIds:[]};
  try{
   if(!d)throw new RangeError('missing power applicability');text(d.source,'room power source');
   if(d.applicability==='not-applicable'){roomRows.push({...base,status:'declared-not-applicable'});continue;}
   if(!d.bindings.length)throw new RangeError('missing room load binding');
   const slots=d.bindings.map(b=>{text(b.source,'equipment load binding source');if(!inside(equipment.get(b.equipmentId),s))throw new RangeError('electrical equipment missing or outside room');return loads.get(b.loadId);});
   roomRows.push({...base,status:'mapped-given-inputs',realPowerW:slots.reduce((a,v)=>a+v.l.installedRealPowerW*v.l.coincidentFactor,0),circuitIds:[...new Set(slots.map(v=>v.c.id))]});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;roomRows.push({...base,issue:e.message});}
 }
 const unassignedLoadIds=[...loads.keys()].filter(k=>!used.has(k));
 const unmappedEquipmentIds=[...equipment.keys()].filter(k=>!usedEquipment.has(k));
 const coverage={totalRooms:roomRows.length,mappedRooms:roomRows.filter(r=>r.status==='mapped-given-inputs').length,notApplicableRooms:roomRows.filter(r=>r.status==='declared-not-applicable').length,blockedRooms:roomRows.filter(r=>r.status==='blocked').length,unassignedLoadIds,unmappedEquipmentIds};
 const complete=coverage.mappedRooms>0&&!coverage.blockedRooms&&!unassignedLoadIds.length&&!unmappedEquipmentIds.length;
 const association={projectId:p.id,projectSHA256,inputSHA256:await hashJSON(x),systemId,systemSource};
 return {schema:'tensorarchitect.room-power-coverage/1',association,roomRows,coverage,distribution,declaredCoverageComplete:complete,conditionalChecksPassed:complete&&distribution.status==='calculated',calculationScope:complete?'mapped-declared-power':'declared-input-diagnostic-only',wholeBuildingElectricalVerified:false,engineeringApproved:false,readyForConstruction:false,limitations:['Declared balanced distribution scenario only. Explicit background loads are not independently proven disjoint or installed. Equipment box containment is not wiring, clearance or installation proof. Distribution status and room mapping are distinct; supplied protection parameters do not establish fault or selectivity approval. No assumed combination with other MEP conditions.']};
}
