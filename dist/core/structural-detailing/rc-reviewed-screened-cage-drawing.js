/** Editable reference centreline drawings, not fabrication or construction approval. */
import {buildReviewedCoupledScreenedCage} from './rc-reviewed-coupled-hoop-screen.js';
import {exportProductionSheetDXF} from '../production-drawings.js';
import {sha256,csv} from '../production-data.js';
export function renderScreenedCageReference(g,c,label){
 const fail=m=>{throw new RangeError(m);},near=(a,b)=>Math.abs(a-b)<=1e-5;
 if(g?.units!=='mm'||g.engineeringApproved!==false||g.readyForConstruction!==false||c?.status!=='nominal-cage-geometry-candidate'||c.hostId!==g.hostId||c.engineeringApproved!==false||c.readyForConstruction!==false||!g.solids?.length||!c.rings?.length)fail('Expected matching nominal cage');
 if(typeof label!=='string'||!/^[A-Za-z0-9 .:_-]{1,350}$/.test(label))fail('Invalid binding label');
 const project=p=>{if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite))fail('Invalid world point');return ['x','y','z'].map(k=>p.reduce((s,v,i)=>s+(v-g.originMm[i])*g.axes[k][i],0));};
 const section=[],elevation=[],line=(t,a,b)=>t.push({type:'line',a,b,layer:'GEOMETRY'}),note=(t,value,at,size=8)=>t.push({type:'text',value,at,size,layer:'NOTE'});
 const w=g.widthMm/2,h=g.heightMm/2,L=g.lengthMm;
 const box=(t,x,y,X,Y)=>{const p=[[x,y],[X,y],[X,Y],[x,Y]];p.forEach((a,i)=>line(t,a,p[(i+1)%4]));};
 box(section,-w,-h,w,h);box(elevation,0,-h,L,h);
 note(section,'REFERENCE ONLY - NOT FOR CONSTRUCTION',[-w,h+45]);note(section,'LOCAL SECTION - HOOP CENTRELINE 1:1 mm',[-w,h+30]);note(section,label,[-w,h+15],5);
 note(elevation,'REFERENCE ONLY - NOT FOR CONSTRUCTION',[0,h+45]);note(elevation,'LOCAL ELEVATION - BAR AND HOOP CENTRELINES 1:1 mm',[0,h+30]);note(elevation,label,[0,h+15],5);
 for(const b of g.solids){
  const a=project(b.startMm),z=project(b.endMm);
  if(!near(a[0],b.xMm)||!near(z[0],b.xMm)||!near(a[1],b.yMm)||!near(z[1],b.yMm)||!near(z[2]-a[2],b.lengthMm))fail('Bar projection mismatch');
  section.push({type:'circle',center:[b.xMm,b.yMm],radius:b.diameterMm/2,layer:'GEOMETRY'});line(elevation,[a[2],a[1]],[z[2],z[1]]);
 }
 const stations=c.layout.stationsUm;if(stations.length!==c.rings.length||c.schedule.length!==c.rings.length)fail('Ring coverage mismatch');
 let first;
 for(const [i,r] of c.rings.entries()){
  const points=r.centerlineMm.map(project);
  if(points.length<4||!near(r.stationMm,stations[i]/1000)||r.stationMm<0||r.stationMm>L||(i&&r.stationMm<=c.rings[i-1].stationMm)||points.some(p=>!near(p[2],r.stationMm)))fail('Ring station mismatch');
  const xy=points.map(p=>p.slice(0,2));
  if(!first){first=xy;xy.forEach((a,j)=>line(section,a,xy[(j+1)%xy.length]));}
  else if(first.length!==xy.length||xy.some((p,j)=>!near(p[0],first[j][0])||!near(p[1],first[j][1])))fail('Nonuniform hoop geometry');
  const row=c.schedule[i];if(row.id!==r.id||row.stationMm!==r.stationMm||row.diameterMm!==r.diameterMm||row.nominalLengthMm!==r.nominalLengthMm||row.nominalMassKg!==r.nominalMassKg)fail('Ring schedule mismatch');
  line(elevation,[r.stationMm,Math.min(...xy.map(p=>p[1]))],[r.stationMm,Math.max(...xy.map(p=>p[1]))]);
 }
 return {sectionDxf:exportProductionSheetDXF({primitives:section}),elevationDxf:exportProductionSheetDXF({primitives:elevation})};
}
export async function buildReviewedScreenedCageDrawings(reviewed,current,input){
 const q=await buildReviewedCoupledScreenedCage(reviewed,current,input);
 const common={format:'tensorarchitect-reviewed-screened-cage-drawings',schemaVersion:1,candidate:q,engineeringApproved:false,regulatoryComplianceChecked:false,readyForConstruction:false};
 if(q.status!=='conditional-screened-cage-candidate')return {...common,status:q.status,files:[]};
 const c=q.cage,d=renderScreenedCageReference(q.longitudinal.geometry,c,'BINDING SHA256 '+q.bindingSHA256);
 const schedule=csv([['id','kind','stationMm','diameterMm','nominalLengthMm','nominalMassKg','bindingSHA256'],...q.longitudinal.schedule.map(b=>[b.barId,'straight','',b.diameterMm,b.lengthMm,b.nominalMassKg,q.bindingSHA256]),...c.schedule.map(b=>[b.id,'ideal-ring',b.stationMm,b.diameterMm,b.nominalLengthMm,b.nominalMassKg,q.bindingSHA256])]);
 const data=[['section.dxf',d.sectionDxf],['elevation.dxf',d.elevationDxf],['cage-schedule.csv',schedule],['binding.json',JSON.stringify({binding:q.binding,bindingSHA256:q.bindingSHA256},null,2)+'\n']];
 return {...common,status:'editable-screened-cage-reference',bindingSHA256:q.bindingSHA256,files:await Promise.all(data.map(async([name,content])=>({name,content,sha256:await sha256(content)}))),limitations:['Centreline views only; no hooks, anchorage, IFC, fabrication or construction acceptance.']};
}
