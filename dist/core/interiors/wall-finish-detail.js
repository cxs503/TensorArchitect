/** One selected side of a normalized base-project wall. Coordinates follow buildingMesh:
 * building XY offset, level elevation, directed wall u and left normal v, metres.
 * No frame recess, material, price, regulatory deduction or corner joint is inferred.
 * The integration caller must normalize the current project and verify its full digest.
 */
const EPS=1e-9, EDGES=['start','end','head','sill'], ROLES=['wall','skirting','reveal'];
const fail=m=>{throw new RangeError(m);};
const str=(x,n)=>typeof x==='string'&&x.trim()&&x.length<=500?x:fail(n+' required');
const num=(x,n,min,max)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max?x:fail(n+' invalid');
function unique(items,label){if(!Array.isArray(items)||items.length>1200)fail(label+' invalid');const m=new Map();for(const x of items){const id=str(x?.id,label+' id');if(m.has(id))fail(label+' duplicate '+id);m.set(id,x);}return m;}
function pick(map,id,label){const x=map.get(id);if(!x)fail(label+' not found: '+id);return x;}
function exact(x,keys,label){if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).some(k=>!keys.includes(k)))fail(label+' invalid fields');}
function rate(r){if(r===null)return null;exact(r,['value','source','region','date'],'rate');const date=str(r.date,'price date');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)fail('price date invalid');return {value:num(r.value,'unit price',0,1e9),source:str(r.source,'price source'),region:str(r.region,'price region'),date};}

/** Verify candidate reveal surfaces against explicit original base-wall inputs.
 * Coordinates in m. Authored callers use the projected base view before world
 * transformation. Output alone is not an independent source or approval. */
export function verifyWallRevealSource(project,options,patches){
  const need=ok=>{if(!ok)fail('reveal source replay mismatch');};
  const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=1e-8;
  need(project?.units==='m'&&project.revision===options.expectedRevision&&Array.isArray(patches));
  const wall=pick(unique(project.walls,'walls'),options.wallId,'base wall');
  const level=pick(unique(project.levels,'levels'),wall.levelId,'level');
  const building=pick(unique(project.buildings,'buildings'),level.buildingId,'building');
  const dx=wall.x2-wall.x1,dy=wall.y2-wall.y1,L=Math.hypot(dx,dy),T=wall.thickness,H=wall.height;
  const side=options.side,sign=side==='left'?1:-1;
  need(['left','right'].includes(side)&&L>0&&Number.isFinite(L)&&T>0&&Number.isFinite(T)&&H>0&&Number.isFinite(H));
  const bottom=options.bottomM,top=options.topM;
  need(Number.isFinite(bottom)&&Number.isFinite(top)&&bottom>=0&&top<=H&&top>bottom);
  const u=[dx/L,dy/L],face=sign*T/2;
  const world=(x,z,v)=>[building.x+wall.x1+x*u[0]-v*u[1],building.y+wall.y1+x*u[1]+v*u[0],level.elevation+z];
  const opens=[...unique(project.openings,'openings').values()].filter(o=>o.wallId===wall.id).sort((a,b)=>a.id.localeCompare(b.id));
  need(Array.isArray(options.revealDetails)&&options.revealDetails.length===opens.length);
  const details=unique(options.revealDetails.map(d=>({...d,id:d?.openingId})),'reveal details');
  const actual=patches.filter(p=>p?.role==='reveal'),used=new Set(),edges=[];
  for(const o of opens){
    const detail=pick(details,o.id,'opening detail'),source=str(detail.source,'reveal source');
    const a=o.offset,b=a+o.width,c=o.sill,d=c+o.height;
    need([a,b,c,d].every(Number.isFinite)&&a>=0&&b<=L&&c>=0&&d<=H&&b>a&&d>c);
    for(const edge of EDGES){
      const depth=num(detail.depthM?.[edge],'reveal depth '+edge,0,T);
      const vertical=edge==='start'||edge==='end',position=vertical?(edge==='start'?a:b):(edge==='head'?d:c);
      const lo=vertical?Math.max(bottom,c):a,hi=vertical?Math.min(top,d):b;
      if(depth>0)need(vertical?position>EPS&&position<L-EPS:position>EPS&&position<H-EPS&&position>bottom&&position<top);
      const length=vertical?Math.max(0,hi-lo):position>bottom&&position<top?hi-lo:0;
      const area=depth*length,rows=actual.filter(p=>p.openingId===o.id&&p.edge===edge);
      need(rows.length===(area>0?1:0));
      if(area>0){
        const patch=rows[0],inner=face-sign*depth;
        const expected=vertical?[[position,lo,face],[position,lo,inner],[position,hi,inner],[position,hi,face]]:
          [[lo,position,face],[hi,position,face],[hi,position,inner],[lo,position,inner]];
        need(patch.wallId===wall.id&&patch.source===source&&near(patch.areaM2,area)&&Array.isArray(patch.vertices)&&patch.vertices.length===4&&
          expected.every((v,i)=>Array.isArray(patch.vertices[i])&&patch.vertices[i].length===3&&world(...v).every((x,j)=>near(x,patch.vertices[i][j]))));
        used.add(patch);
      }
      edges.push({openingId:o.id,edge,source,declaredDepthM:depth,axis:vertical?'z':'u',spanM:length>0?[lo,hi]:null,
        edgeLengthM:length,areaM2:area,state:depth===0?'explicit-zero':area>0?'measured-candidate':'outside-band'});
    }
  }
  need(used.size===actual.length);
  return {sourceProjectKey:str(options.sourceProjectKey,'current project key'),projectRevision:project.revision,wallId:wall.id,levelId:level.id,side,units:'m',
    bandM:[bottom,top],edges,candidateOnly:true,quantityEligible:false,engineeringApproved:false};
}

export function measureWallFinishDetail(project,options){
  if(project?.format!=='tensorarchitect-building'||![1,2].includes(project.schemaVersion)||project.units!=='m')fail('normalized metric base project required');
  exact(options,['wallId','side','expectedRevision','sourceProjectKey','bottomM','topM','skirtingHeightM','revealDetails','measurementSource','currency','rates'],'options');
  const revision=num(project.revision,'revision',0,Number.MAX_SAFE_INTEGER);if(!Number.isInteger(revision)||revision!==options.expectedRevision)fail('stale project revision');
  const projectId=str(project.id,'project id'),sourceProjectKey=str(options.sourceProjectKey,'current project key'),source=str(options.measurementSource,'measurement source');
  const wall=pick(unique(project.walls,'walls'),options.wallId,'base wall'),level=pick(unique(project.levels,'levels'),wall.levelId,'level'),building=pick(unique(project.buildings,'buildings'),level.buildingId,'building');
  const phase=id=>project.bim?.assignments?.find(a=>a.objectId===id)?.phase;
  if(phase(wall.id)==='demolished')fail('demolished host unsupported');
  const side=options.side;if(!['left','right'].includes(side))fail('explicit directed side required');const sign=side==='left'?1:-1;
  const x1=num(wall.x1,'x1',0,1000),y1=num(wall.y1,'y1',0,1000),x2=num(wall.x2,'x2',0,1000),y2=num(wall.y2,'y2',0,1000),dx=x2-x1,dy=y2-y1,L=Math.hypot(dx,dy),H=num(wall.height,'wall height',.2,20),T=num(wall.thickness,'wall thickness',.05,1.5);
  if(L<.05||((dx===0)===(dy===0)))fail('nonzero axis-aligned base wall required');
  const ox=num(building.x,'building x',0,10000)+x1,oy=num(building.y,'building y',0,10000)+y1,oz=num(level.elevation,'elevation',-100,500),ux=dx/L,uy=dy/L;
  const bottom=num(options.bottomM,'finish bottom',0,H),top=num(options.topM,'finish top',bottom,H),sk=num(options.skirtingHeightM,'skirting height',0,top-bottom);if(top-bottom<EPS)fail('empty finish band');
  const opens=[...unique(project.openings,'openings').values()].filter(o=>o.wallId===wall.id).map(o=>{
    if(!['door','window'].includes(o.kind)||phase(o.id)==='demolished')fail('unsupported opening phase or kind: '+o.id);
    const a=num(o.offset,'opening offset',0,L),b=a+num(o.width,'opening width',.2,20),c=num(o.sill,'opening sill',0,H),d=c+num(o.height,'opening height',.2,20);
    if(b>L||d>H||(o.kind==='door'&&c!==0))fail('opening outside host: '+o.id);return {id:o.id,kind:o.kind,a,b,c,d};
  }).sort((a,b)=>a.id.localeCompare(b.id));
  if(opens.length>100)fail('opening work limit exceeded');
  for(let i=0;i<opens.length;i++)for(let j=i+1;j<opens.length;j++){const a=opens[i],b=opens[j];if(Math.min(a.b,b.b)-Math.max(a.a,b.a)>=-EPS&&Math.min(a.d,b.d)-Math.max(a.c,b.c)>=-EPS)fail('touching or overlapping openings: '+a.id+', '+b.id);}
  if(!Array.isArray(options.revealDetails)||options.revealDetails.length!==opens.length)fail('every host opening needs explicit reveal details');
  const details=unique(options.revealDetails.map(d=>({...d,id:d?.openingId})),'reveal details');
  const patches=[], v=sign*T/2;
  const world=(u,z,n)=>[ox+u*ux-n*uy,oy+u*uy+n*ux,oz+z];
  function patch(role,local,area,openingId=null,edge=null,detailSource=source){if(area<=0)return;patches.push({role,wallId:wall.id,openingId,edge,areaM2:area,source:detailSource,vertices:local.map(p=>world(...p))});}
  const sorted=x=>[...new Set(x)].sort((a,b)=>a-b),cut=Math.min(top,bottom+sk);
  const us=sorted([0,L,...opens.flatMap(o=>[o.a,o.b])]),zs=sorted([bottom,cut,top,...opens.flatMap(o=>[o.c,o.d]).filter(z=>z>bottom&&z<top)]);
  let deduction=0,skirtingLength=0,partialSkirting=false;
  for(let i=0;i<us.length-1;i++){
    const a=us[i],b=us[i+1],mid=(a+b)/2;let skirtingSolid=0;
    for(let j=0;j<zs.length-1;j++){
      const c=zs[j],d=zs[j+1],z=(c+d)/2,area=(b-a)*(d-c);
      if(opens.some(o=>mid>o.a&&mid<o.b&&z>o.c&&z<o.d)){deduction+=area;continue;}
      const role=d<=cut?'skirting':'wall';if(role==='skirting')skirtingSolid+=d-c;
      patch(role,[[a,c,v],[b,c,v],[b,d,v],[a,d,v]],area);
    }
    if(sk>0){if(Math.abs(skirtingSolid-sk)<=EPS)skirtingLength+=b-a;else if(skirtingSolid>EPS)partialSkirting=true;}
  }
  for(const o of opens){const detail=pick(details,o.id,'opening detail');exact(detail,['id','openingId','depthM','source'],'reveal detail');exact(detail.depthM,EDGES,'reveal depths');const basis=str(detail.source,'reveal source');
    for(const edge of EDGES){const depth=num(detail.depthM[edge],'reveal depth '+edge,0,T);if(!depth)continue;
      const end=v-sign*depth;
      if(edge==='start'||edge==='end'){
        const u=edge==='start'?o.a:o.b;if(u<=EPS||u>=L-EPS)fail('positive reveal at absent wall end: '+o.id);
        const a=Math.max(bottom,o.c),b=Math.min(top,o.d);if(b>a)patch('reveal',[[u,a,v],[u,a,end],[u,b,end],[u,b,v]],(b-a)*depth,o.id,edge,basis);
      }else{
        const z=edge==='head'?o.d:o.c;if(z<=EPS||z>=H-EPS)fail('positive reveal at absent wall top/bottom: '+o.id);
        // Horizontal reveals at the selected band boundary are not allocated to either adjacent finish automatically.
        if(z>bottom&&z<top)patch('reveal',[[o.a,z,v],[o.b,z,v],[o.b,z,end],[o.a,z,end]],(o.b-o.a)*depth,o.id,edge,basis);
        else fail('positive horizontal reveal outside open finish band: '+o.id);
      }
    }
  }
  const rates=options.rates;exact(rates,ROLES,'rates');if(!['CNY','USD','EUR','JPY','HKD','GBP'].includes(options.currency))fail('explicit currency required');
  const quantities=ROLES.map(role=>{const areaM2=patches.filter(p=>p.role===role).reduce((n,p)=>n+p.areaM2,0),quote=rate(rates[role]);return {role,wallId:wall.id,unit:'m2',areaM2,rate:quote,amount:areaM2===0?0:quote===null?null:areaM2*quote.value};});
  const gross=L*(top-bottom),net=quantities[0].areaM2+quantities[1].areaM2;if(Math.abs(gross-deduction-net)>Math.max(1e-9,gross*1e-12))fail('face area not conserved');
  const unknown=quantities.filter(q=>q.amount===null).map(q=>q.role),knownSubtotal=quantities.reduce((n,q)=>n+(q.amount??0),0);
  const revealSourceReceipt=verifyWallRevealSource(project,options,patches);
  return {revealSourceReceipt,projectId,projectRevision:revision,sourceProjectKey,wallId:wall.id,levelId:level.id,side,units:'m',measurementSource:source,openingIds:opens.map(o=>o.id),grossFaceM2:gross,openingDeductionM2:deduction,netFaceM2:net,skirtingFullHeightLengthM:partialSkirting?null:skirtingLength,partialSkirting,patches,quantities,budget:{currency:options.currency,knownSubtotal,total:unknown.length?null:knownSubtotal,unknownRoles:unknown,scope:'selected side only; excludes tax, joints and other trades'},scope:'base-wall substrate surfaces; not installed finish thickness, room visibility, opposite-side coordination or approval'};
}

// Version-bound native authored wall side, including non-axis-aligned hosts.
// The existing kernel measures in the host's longitudinal/normal frame.
import {checkJSON,hashJSON,plain} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {authoringWallFrame,authoringWallDimensions,authoringOpeningDimensions} from '../bim-authoring.js';
export async function measureAuthoredWallFinishDetail(input,options){
  checkJSON(input);checkJSON(options);
  plain(options,['wallId','side','expectedRevision','expectedProjectSHA256','bottomM','topM','skirtingHeightM','revealDetails','measurementSource','currency','rates'],'authored wall finish options');
  input=structuredClone(input);options=structuredClone(options);
  const digest=await hashJSON(input);
  if(input.revision!==options.expectedRevision||digest!==options.expectedProjectSHA256)fail('stale source project digest or revision');
  const p=normalizeBuildingProject(input),a=p.bim?.authoring,w=a?.walls.find(w=>w.id===options.wallId);
  if(!w)fail('explicit authored wall required');
  const phase=o=>p.bim.assignments.find(v=>v.objectId===o.id)?.phase??o.phase;
  if(phase(w)==='demolished')fail('demolished host unsupported');
  const level=p.levels.find(l=>l.id===w.levelId),building=p.buildings.find(b=>b.id===level.buildingId);
  const f=authoringWallFrame(w,a),d=authoringWallDimensions(w,p);
  const openings=a.openings.filter(o=>o.wallId===w.id).map(o=>{
    if(phase(o)==='demolished')fail('demolished opening needs reconciliation: '+o.id);
    const q=authoringOpeningDimensions(o,w,p);
    return {id:o.id,wallId:w.id,kind:o.kind,offset:q.offset,width:q.width,height:q.height,sill:q.sill};
  });
  const view={format:p.format,schemaVersion:1,units:'m',id:p.id,revision:p.revision,
    buildings:[{id:building.id,x:0,y:0}],levels:[{id:level.id,buildingId:building.id,elevation:0}],
    walls:[{id:w.id,levelId:level.id,x1:0,y1:0,x2:f.length,y2:0,height:d.height,thickness:d.thickness}],openings};
  const {expectedProjectSHA256,...opts}=options;
  const result=measureWallFinishDetail(view,{...opts,sourceProjectKey:digest});
  const origin=[building.x+f.a[0],building.y+f.a[1],level.elevation];
  const world=([u,v,z])=>[origin[0]+u*f.ux-v*f.uy,origin[1]+u*f.uy+v*f.ux,origin[2]+z];
  return {...result,projectSHA256:digest,patches:result.patches.map(q=>({...q,vertices:q.vertices.map(world)})),
    measurementReceipt:{sourceProjectSHA256:digest,sourceWallId:w.id,sourceLevelId:level.id,originWorldM:origin,direction:[f.ux,f.uy],hostLengthM:f.length,hostThicknessM:d.thickness,hostHeightM:d.height,openingIds:openings.map(o=>o.id)},
    engineeringApproved:false,readyForConstruction:false,wholeProjectBudget:null,
    scope:'Explicit entire authored host side only; no room visibility, corner allocation, installed thickness, opposite-side coordination or approval.'};
}
