/** New review-only multilevel CAD source index; never authors geometry or quantities. */
const bad=m=>{throw new RangeError(m)};
const obj=(v,n)=>{if(!v||typeof v!=='object'||Array.isArray(v))bad(n+' object required')};
const list=(v,n,max=10000)=>{if(!Array.isArray(v)||v.length>max)bad(n+' bounded array required');return v};
const text=(v,n)=>{if(typeof v!=='string'||!v.trim()||v.length>160)bad(n+' invalid');return v};
const num=(v,n)=>{if(typeof v!=='number'||!Number.isFinite(v))bad(n+' invalid');return v};
const index=(a,n)=>{const m=new Map();for(const x of list(a,n)){const id=text(x.id,n+' id');if(m.has(id))bad('duplicate '+n+' '+id);m.set(id,x)}return m};
const point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>typeof v==='number'&&Number.isFinite(v));
const area=p=>Math.abs(p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-b[0]*a[1]},0))/2;
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
function onSegment(p,a,b){return Math.abs(cross(a,b,p))<=1e-9&&p[0]>=Math.min(a[0],b[0])-1e-9&&p[0]<=Math.max(a[0],b[0])+1e-9&&p[1]>=Math.min(a[1],b[1])-1e-9&&p[1]<=Math.max(a[1],b[1])+1e-9}
function intersects(a,b,c,d){const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);return (x>1e-9&&y< -1e-9||x< -1e-9&&y>1e-9)&&(z>1e-9&&w< -1e-9||z< -1e-9&&w>1e-9)||onSegment(c,a,b)||onSegment(d,a,b)||onSegment(a,c,d)||onSegment(b,c,d)}
function validateBoundary(b){obj(b,'boundary');const v=list(b.vertices,'vertices',512),issues=[];if(b.closed!==true||v.length<4||!v.every(point)||JSON.stringify(v[0])!==JSON.stringify(v.at(-1)))issues.push('not-explicitly-closed');if(issues.length)return {valid:false,issues,poly:[],area:null};const p=v.slice(0,-1);if(new Set(p.map(q=>q.join(','))).size<3)issues.push('fewer-than-three-distinct-vertices');for(let i=0;i<p.length;i++){const a=p[i],b=p[(i+1)%p.length];if(Math.hypot(a[0]-b[0],a[1]-b[1])<=1e-9)issues.push('zero-length-edge')}for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++){if(j===i+1||i===0&&j===p.length-1)continue;if(intersects(p[i],p[(i+1)%p.length],p[j],p[(j+1)%p.length]))issues.push('self-intersecting-boundary')}const a=area(p);if(!(a>1e-9))issues.push('zero-area-boundary');return {valid:issues.length===0,issues:[...new Set(issues)],poly:p,area:issues.length?null:a}}
function contains(p,poly){let hit=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const a=poly[i],b=poly[j],crossing=(p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]),dot=(p[0]-a[0])*(p[0]-b[0])+(p[1]-a[1])*(p[1]-b[1]);if(Math.abs(crossing)<1e-9&&dot<=1e-9)return true;if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])hit=!hit}return hit}
const name=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
export function indexMultilevelCADEvidence(input,{areaToleranceM2=.01}={}){
 obj(input,'input');if(!Number.isFinite(areaToleranceM2)||areaToleranceM2<0||areaToleranceM2>1)bad('area tolerance invalid');
 const levels=index(input.levels,'levels'),rooms=index(input.rooms,'rooms'),labels=index(input.labels,'labels'),entities=index(input.entities,'entities');
 for(const l of levels.values()){text(l.frameId,'frame');num(l.elevationM,'elevation')}
 for(const e of entities.values()){const l=levels.get(text(e.levelId,'entity level'));if(!l||l.frameId!==e.frameId)bad('entity level/frame mismatch '+e.id);if(!['wall','column','door','window','dimension','other'].includes(e.kind))bad('unsupported entity kind')}
 const prepared=[];
 for(const r of rooms.values()){const l=levels.get(text(r.levelId,'room level'));if(!l||l.frameId!==r.frameId)bad('room level/frame mismatch '+r.id);const boundary=validateBoundary(r.boundary);for(const id of list(r.sourceEntityIds??[],'room refs')){const e=entities.get(text(id,'entity ref'));if(!e||e.levelId!==r.levelId||e.frameId!==r.frameId)bad('room source entity not on explicit level '+r.id)}prepared.push({r,...boundary})}
 const names=new Map();for(const r of rooms.values()){const k=r.levelId+'|'+name(text(r.name,'room name'));names.set(k,[...(names.get(k)||[]),r.id])}
 const labelNames=new Map();for(const a of labels.values()){const k=a.levelId+'|'+a.frameId+'|'+name(text(a.text,'label text'));labelNames.set(k,[...(labelNames.get(k)||[]),a.id])}
 const rows=[];
 for(const a of labels.values()){const l=levels.get(text(a.levelId,'label level'));if(!l||l.frameId!==a.frameId)bad('label level/frame mismatch '+a.id);if(!point(a.point))bad('invalid label point '+a.id);const refs=list(a.sourceEntityIds??[],'label refs');for(const id of refs){const e=entities.get(text(id,'label ref'));if(!e)bad('missing label source entity '+id);if(e.levelId!==a.levelId||e.frameId!==a.frameId)bad('label source entity not on explicit level '+a.id)}
 const inside=prepared.filter(x=>x.valid&&x.r.frameId===a.frameId&&contains(a.point,x.poly)),same=inside.filter(x=>x.r.levelId===a.levelId),other=inside.filter(x=>x.r.levelId!==a.levelId),c=[];
 if(other.length)c.push({code:'wrong-level-spatial-overlap',roomIds:other.map(x=>x.r.id).sort()});
 if(same.length!==1)c.push({code:same.length?'ambiguous-room-containment':'no-room-containment',roomIds:same.map(x=>x.r.id).sort()});
 const chosen=same.length===1?same[0]:null;
 if(chosen){const k=chosen.r.levelId+'|'+name(chosen.r.name);if((names.get(k)||[]).length>1)c.push({code:'duplicate-room-name',roomIds:[...names.get(k)].sort()});const stated=num(a.areaM2,'annotation area');if(stated<=0||Math.abs(stated-chosen.area)>areaToleranceM2)c.push({code:'area-disagreement',roomId:chosen.r.id,statedAreaM2:stated,boundaryAreaM2:chosen.area,deltaM2:stated-chosen.area})}
 const duplicates=labelNames.get(a.levelId+'|'+a.frameId+'|'+name(a.text))||[];if(duplicates.length>1)c.push({code:'duplicate-area-label-text',labelIds:[...duplicates].sort()});
 rows.push({labelId:a.id,text:a.text,levelId:a.levelId,frameId:a.frameId,point:[...a.point],sourceEntityIds:[...refs].sort(),candidateRoomId:chosen?.r.id??null,roomSourceEntityIds:chosen?[...(chosen.r.sourceEntityIds??[])].sort():[],status:c.length?'isolated-conflict':'reviewable-source-match',conflicts:c})}
 const roomRows=prepared.map(x=>({roomId:x.r.id,levelId:x.r.levelId,frameId:x.r.frameId,closed:x.r.boundary?.closed===true&&x.r.boundary?.vertices?.length>=4,boundaryValid:x.valid,boundaryIssues:x.issues,boundaryAreaM2:x.area,sourceEntityIds:[...(x.r.sourceEntityIds??[])].sort(),duplicateName:(names.get(x.r.levelId+'|'+name(x.r.name))||[]).length>1}));
 return {schemaVersion:1,units:'m',areaToleranceM2,rooms:roomRows,labels:rows,summary:{roomCount:roomRows.length,labelCount:rows.length,reviewable:rows.filter(x=>x.status==='reviewable-source-match').length,isolated:rows.filter(x=>x.status==='isolated-conflict').length},engineeringApproved:false,quantityEligible:false,scope:'Source index only: no topology reconstruction, room authoring, boundary repair, quantity approval or engineering acceptance.'}
}