/** WP-014: sampled direct lighting and declared connected power, not a lighting design approval. */
import {normalizeBuildingProject} from '../building-project.js';
import {authoringClearHeight} from '../bim-authoring.js';
import {checkJSON,plain,id,text,rows,finite,hashJSON,csv,clone} from '../production-data.js';
import {calculateDirectIlluminance} from './direct-illuminance.js';

export async function buildRoomDirectLighting(raw){
 checkJSON(raw);plain(raw,['project','expectedProjectSHA256','systemId','systemSource','roomServices'],'lighting input');
 const x=clone(raw),p=normalizeBuildingProject(x.project),projectSHA256=await hashJSON(p);
 if(x.expectedProjectSHA256!==projectSHA256)throw new RangeError('stale project');
 const systemId=id(x.systemId),systemSource=text(x.systemSource,'dedicated lighting system source');
 if(!p.bim?.systems.some(s=>s.id===systemId&&s.discipline==='electrical'))throw new RangeError('missing electrical lighting system');
 const assignments=new Map(p.bim.assignments.map(a=>[a.objectId,a]));
 const active=o=>(assignments.get(o.id)?.phase??o.phase)!=='demolished';
 const objects=new Map(p.bim.elements.filter(o=>o.category==='equipment'&&active(o)&&o.systemId===systemId).map(o=>[o.id,o]));
 const spaces=new Map(p.spaces.filter(active).map(s=>[s.id,s]));
 const unsupportedSpaceIds=(p.bim.authoring?.rooms??[]).filter(active).map(s=>s.id);
 const levels=new Map(p.levels.map(l=>[l.id,l])),buildings=new Map(p.buildings.map(b=>[b.id,b]));
 const declared=new Map(),used=new Set();
 for(const d of rows(x.roomServices,'room service declarations',500)){
  plain(d,['spaceId','applicability','source','grid','limits','fixtures'],'room lighting service');const k=id(d.spaceId);
  if(!spaces.has(k)||declared.has(k)||!['required','not-applicable'].includes(d.applicability))throw new RangeError('invalid or duplicate room declaration');
  const fs=rows(d.fixtures,'fixtures',200);
  if(d.applicability==='not-applicable'&&(fs.length||d.grid!==null||d.limits!==null))throw new RangeError('non-applicable room has design input');
  for(const f of fs){plain(f,['objectId','opticalBasis','source','axis','maintenanceFactor','minimumDistanceM','photometry','connectedPowerW','powerSource'],'fixture');const k=id(f.objectId);if(used.has(k))throw new RangeError('duplicate lighting object');used.add(k);}
  declared.set(k,d);
 }
 let totalPairs=0;const roomRows=[];
 for(const s of spaces.values()){
  const d=declared.get(s.id),l=levels.get(s.levelId),b=buildings.get(l.buildingId),base={spaceId:s.id,levelId:l.id,buildingId:b.id,applicability:d?.applicability??'unknown',source:d?.source??null,fixtureIds:d?.fixtures.map(f=>f.objectId)??[],status:'blocked',issue:null,connectedPowerW:null,result:null};
  try{
   if(!d)throw new RangeError('missing applicability');text(d.source,'room source');
   if(d.applicability==='not-applicable'){roomRows.push({...base,status:'declared-not-applicable'});continue;}
   if(!d.fixtures.length)throw new RangeError('missing fixtures');
   const g=plain(d.grid,['columns','rows','heightM','source'],'sampling grid'),nx=finite(g.columns,'grid columns',1,100),ny=finite(g.rows,'grid rows',1,100),h=finite(g.heightM,'workplane height',0,authoringClearHeight(p,l.id));
   if(!Number.isInteger(nx)||!Number.isInteger(ny)||nx*ny>1000)throw new RangeError('invalid grid size');
   totalPairs+=nx*ny*d.fixtures.length;if(totalPairs>200000)throw new RangeError('lighting sample pair budget exceeded');
   const points=Array.from({length:nx*ny},(_,i)=>({id:'P'+i,positionM:[b.x+s.x+(i%nx+.5)*s.width/nx,b.y+s.y+(Math.floor(i/nx)+.5)*s.depth/ny,l.elevation+h],areaWeightM2:s.width*s.depth/(nx*ny)}));
   let power=0;
   const luminaires=d.fixtures.map(f=>{
    const o=objects.get(f.objectId),a=o?.geometry;
    if(!o||o.levelId!==l.id||a.kind!=='box'||f.opticalBasis!=='box-lower-face-center')throw new RangeError('missing or unsupported live fixture mapping');
    const t=a.rotation*Math.PI/180,c=Math.cos(t),v=Math.sin(t),corners=[[0,0],[a.width,0],[a.width,a.depth],[0,a.depth]].map(([u,w])=>[a.x+c*u-v*w,a.y+v*u+c*w]);
    if(corners.some(([u,w])=>u<=s.x||u>=s.x+s.width||w<=s.y||w>=s.y+s.depth)||a.z<=h||a.z+a.height>authoringClearHeight(p,l.id))throw new RangeError('fixture outside room or above clear height');
    power+=finite(f.connectedPowerW,'connected power W',0,1e9);text(f.powerSource,'power source');
    return {id:o.id,positionM:[b.x+a.x+(c*a.width-v*a.depth)/2,b.y+a.y+(v*a.width+c*a.depth)/2,l.elevation+a.z],axis:f.axis,maintenanceFactor:f.maintenanceFactor,minimumDistanceM:f.minimumDistanceM,photometry:f.photometry,source:f.source};
   });
   const result=calculateDirectIlluminance({plane:{normal:[0,0,1],points,source:text(g.source,'grid source')},luminaires,limits:d.limits});
   roomRows.push({...base,connectedPowerW:power,result,status:result.status==='pass-given-inputs'?'checked-given-inputs':result.status==='fail'?'failed-limits':'blocked',issue:result.status==='not-covered'?'photometry not covered':null});
  }catch(e){if(!(e instanceof RangeError||e instanceof TypeError))throw e;roomRows.push({...base,issue:e.message});}
 }
 const unassignedFixtureIds=[...objects.keys()].filter(k=>!used.has(k));
 const coverage={totalRooms:roomRows.length+unsupportedSpaceIds.length,requiredRooms:roomRows.filter(r=>r.applicability==='required').length,checkedRooms:roomRows.filter(r=>r.status==='checked-given-inputs').length,notApplicableRooms:roomRows.filter(r=>r.status==='declared-not-applicable').length,blockedRooms:roomRows.filter(r=>r.status==='blocked'||r.status==='failed-limits').length+unsupportedSpaceIds.length,unsupportedSpaceIds,unassignedFixtureIds};
 const knownConnectedPowerW=roomRows.reduce((sum,r)=>sum+(r.connectedPowerW??0),0),association={projectId:p.id,projectSHA256,inputSHA256:await hashJSON(x),systemId,systemSource};
 const complete=coverage.requiredRooms>0&&coverage.blockedRooms===0&&!unassignedFixtureIds.length;
 const safe=v=>typeof v==='string'&&/^[\s]*[=+@-]|^[\t\r\n]/.test(v)?"'"+v:v;
 const content=csv([['projectSHA256','inputSHA256','spaceId','levelId','status','source','fixtureIds','meanLux','minimumLux','uniformity','connectedPowerW','issue'],...roomRows.map(r=>[projectSHA256,association.inputSHA256,r.spaceId,r.levelId,r.status,safe(r.source),r.fixtureIds.join(';'),r.result?.meanLux,r.result?.minimumLux,r.result?.uniformity,r.connectedPowerW,safe(r.issue)])]);
 return {schema:'tensorarchitect.room-direct-lighting/1',association,coverage,roomRows,knownConnectedPowerW,declaredCoverageComplete:complete,wholeBuildingLightingVerified:false,engineeringApproved:false,readyForConstruction:false,files:[{name:'room-direct-lighting.csv',mime:'text/csv',content}],limitations:['Declared dedicated system and rectangular base rooms only; authored profiles blocked. Horizontal sampled direct light, no reflection, daylight, obstruction or regulatory checks. Connected power is a known subset, not demand, circuit or energy calculation.']};
}
export async function verifyRoomDirectLighting(raw,receipt){checkJSON(receipt);const current=await buildRoomDirectLighting(raw);if(await hashJSON(current)!==await hashJSON(receipt))throw new RangeError('stale or altered lighting receipt');return current;}
