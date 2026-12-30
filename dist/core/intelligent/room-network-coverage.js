/** WP-014: declared weak-current network capacity linked to live room equipment. */
import {normalizeBuildingProject} from '../building-project.js';
import {authoringClearHeight} from '../bim-authoring.js';
import {runMepSystemDesignTool} from '../mep-system-design.js';
import {checkJSON,plain,id,text,rows,hashJSON,csv,clone} from '../production-data.js';

/** Conservative box footprint containment for a normalized native authored room.
 * All coordinates are level-local metres. Contact with any ring is unresolved;
 * this also rejects a hole wholly inside the endpoint footprint. */
export function authoredNetworkEndpointInside(geometry,room){
 const a=geometry,t=a.rotation*Math.PI/180,c=Math.cos(t),s=Math.sin(t);
 const local=p=>{const dx=p[0]-a.x,dy=p[1]-a.y;return [c*dx+s*dy,-s*dx+c*dy];};
 const rings=[room.profile,...room.holes].map(r=>r.map(local));
 const eps=1e-8; // conservative numerical contact margin in metres, not a design clearance
 const intersects=(p,q)=>{
  let lo=0,hi=1;
  for(let i=0;i<2;i++){
   const min=-eps,max=(i===0?a.width:a.depth)+eps,d=q[i]-p[i];
   if(d===0){if(p[i]<min||p[i]>max)return false;continue;}
   const u=(min-p[i])/d,v=(max-p[i])/d;
   lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
   if(lo>hi)return false;
  }
  return true;
 };
 if(rings.some(r=>r.some((p,i)=>intersects(p,r[(i+1)%r.length]))))return false;
 const x=a.width/2,y=a.depth/2;
 const contains=r=>{let inside=false;for(let i=0,j=r.length-1;i<r.length;j=i++){
  const p=r[i],q=r[j];
  if((p[1]>y)!==(q[1]>y)&&x<(q[0]-p[0])*(y-p[1])/(q[1]-p[1])+p[0])inside=!inside;
 }return inside;};
 return contains(rings[0])&&!rings.slice(1).some(contains);
}

export async function buildRoomNetworkCoverage(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','systemId','systemSource','roomServices','networkInput'],'room network input');
 const x=clone(raw),p=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(p);
 if(projectSHA256!==x.expectedProjectSHA256)throw new RangeError('stale project');
 const systemId=id(x.systemId),systemSource=text(x.systemSource,'dedicated weak-current system source');
 if(!p.bim?.systems.some(s=>s.id===systemId&&s.discipline==='electrical'))throw new RangeError('missing electrical system');
 const assignments=new Map(p.bim.assignments.map(a=>[a.objectId,a]));
 const active=o=>(assignments.get(o.id)?.phase??o.phase)!=='demolished';
 const equipment=new Map(p.bim.elements.filter(o=>active(o)&&o.category==='equipment'&&o.systemId===systemId).map(o=>[o.id,o]));
 const authored=(p.bim.authoring?.rooms??[]).filter(active),authoredIds=new Set(authored.map(s=>s.id));
 const spaces=new Map([...p.spaces.filter(active),...authored].map(s=>[s.id,s])),levels=new Map(p.levels.map(l=>[l.id,l]));
 const unsupportedSpaceIds=[];
 // The capacity kernel validates all topology and engineering input before mapping.
 const network=runMepSystemDesignTool('intelligent.network-capacity',x.networkInput);
 const canonical=v=>{if(id(v)!==v)throw new RangeError('noncanonical network object ID');return v;};
 const switches=new Map(x.networkInput.switches.map(s=>{if(s.parentSwitchId!==null)canonical(s.parentSwitchId);return [canonical(s.id),s];})),devices=new Map(x.networkInput.devices.map(d=>{canonical(d.switchId);return [canonical(d.id),d];}));
 // The kernel's internal virtual root must never be an explicit upstream equipment reference.
 for(const s of switches.values())if(s.parentSwitchId!==null&&!switches.has(s.parentSwitchId))throw new RangeError('unknown parent switch');
 const missingSwitchIds=[...switches.keys()].filter(k=>!equipment.has(k));
 const badSwitches=new Set(missingSwitchIds),declared=new Map(),used=new Set();
 for(const d of rows(x.roomServices,'room service declarations',1000)){
  plain(d,['spaceId','applicability','source','endpointIds'],'room service');const k=canonical(d.spaceId);
  if(!spaces.has(k)||declared.has(k)||!['required','not-applicable'].includes(d.applicability))throw new RangeError('invalid or duplicate room declaration');
  const endpoints=rows(d.endpointIds,'endpoint IDs',200);
  if(d.applicability==='not-applicable'&&endpoints.length)throw new RangeError('non-applicable room has endpoints');
  for(const v of endpoints){const e=canonical(v);if(!devices.has(e)||used.has(e))throw new RangeError('unknown or duplicate endpoint');used.add(e);}
  declared.set(k,d);
 }
 const inside=(o,s)=>{
  const a=o?.geometry;if(!o||o.levelId!==s.levelId||a.kind!=='box'||a.z<0||a.z+a.height>authoringClearHeight(p,s.levelId))return false;
  if(authoredIds.has(s.id))return authoredNetworkEndpointInside(a,s);
  const t=a.rotation*Math.PI/180,c=Math.cos(t),v=Math.sin(t);
  return [[0,0],[a.width,0],[a.width,a.depth],[0,a.depth]].every(([u,w])=>{const px=a.x+c*u-v*w,py=a.y+v*u+c*w;return px>=s.x&&px<=s.x+s.width&&py>=s.y&&py<=s.y+s.depth;});
 };
 const livePath=key=>{for(let k=key;k!==null;k=switches.get(k).parentSwitchId)if(badSwitches.has(k))return false;return true;};
 const roomRows=[];
 for(const s of spaces.values()){
  const d=declared.get(s.id),l=levels.get(s.levelId),base={spaceId:s.id,levelId:l.id,buildingId:l.buildingId,spaceSource:authoredIds.has(s.id)?'native-authoring':'native-layout',applicability:d?.applicability??'unknown',source:d?.source??null,endpointIds:d?.endpointIds??[],status:'blocked',issue:null,portCount:null,poeAllocatedW:null,upstreamMbps:null};
  try{
   if(!d)throw new RangeError('missing applicability');text(d.source,'room source');
   if(d.applicability==='not-applicable'){roomRows.push({...base,status:'declared-not-applicable'});continue;}
   if(!d.endpointIds.length)throw new RangeError('missing required endpoint');
   const ds=d.endpointIds.map(k=>{const dev=devices.get(k);if(!inside(equipment.get(k),s))throw new RangeError('endpoint missing or outside declared room');if(!livePath(dev.switchId))throw new RangeError('missing live upstream switch');return dev;});
   roomRows.push({...base,status:'mapped-given-inputs',portCount:ds.reduce((a,v)=>a+v.portCount,0),poeAllocatedW:ds.reduce((a,v)=>a+v.poweredPortCount*v.poeAllocationPerPortW,0),upstreamMbps:ds.reduce((a,v)=>a+v.upstreamBandwidthMbps,0)});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;roomRows.push({...base,issue:e.message});}
 }
 const unassignedEndpointIds=[...devices.keys()].filter(k=>!used.has(k)),unmappedLiveEquipmentIds=[...equipment.keys()].filter(k=>!devices.has(k)&&!switches.has(k));
 const coverage={totalRooms:roomRows.length+unsupportedSpaceIds.length,requiredRooms:roomRows.filter(r=>r.applicability==='required').length,mappedRooms:roomRows.filter(r=>r.status==='mapped-given-inputs').length,notApplicableRooms:roomRows.filter(r=>r.status==='declared-not-applicable').length,blockedRooms:roomRows.filter(r=>r.status==='blocked').length+unsupportedSpaceIds.length,unsupportedSpaceIds,missingSwitchIds,unassignedEndpointIds,unmappedLiveEquipmentIds};
 const complete=coverage.requiredRooms>0&&!coverage.blockedRooms&&!missingSwitchIds.length&&!unassignedEndpointIds.length&&!unmappedLiveEquipmentIds.length;
 const association={projectId:p.id,projectSHA256,inputSHA256:await hashJSON(x),systemId,systemSource};
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256','spaceId','levelId','status','source','endpointIds','portCount','poeAllocatedW','upstreamMbps','issue','spaceSource'],...roomRows.map(r=>[projectSHA256,association.inputSHA256,r.spaceId,r.levelId,r.status,safe(r.source),r.endpointIds.join(';'),r.portCount,r.poeAllocatedW,r.upstreamMbps,safe(r.issue),r.spaceSource])]);
 return {schema:'tensorarchitect.room-network-coverage/1',association,roomRows,coverage,network,declaredCoverageComplete:complete,conditionalChecksPassed:complete&&network.status==='calculated',networkCalculationScope:complete?'mapped-declared-network':'declared-input-diagnostic-only',wholeBuildingNetworkVerified:false,engineeringApproved:false,readyForConstruction:false,files:[{name:'room-network-coverage.csv',mime:'text/csv',content}],limitations:['Dedicated declared electrical BIM system; rectangular base rooms and normalized authored polygon rooms with holes; box endpoints only. Authored boundary contact is blocked, not treated as installed clearance proof. Switch/device IDs must match live equipment IDs. No inferred room service requirements, actual cabling, port negotiation, RF coverage, redundancy or regulatory approval. Capacity result on incomplete mapping is a declared-input diagnostic, not installed capacity.']};
}
export async function verifyRoomNetworkCoverage(raw,receipt){checkJSON(receipt);const current=await buildRoomNetworkCoverage(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered room network receipt');return current;}
