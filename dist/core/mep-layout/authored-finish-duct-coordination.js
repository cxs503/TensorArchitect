/** Candidate coordination of selected native rectangular authored rooms and horizontal rectangular ducts/cable trays and circular plumbing pipes.
 * Uses the exact finish measurement frame and existing finite-prism SAT kernel; no store writes. */
import {checkJSON,hashJSON,plain,rows,unique,id,text,finite} from '../production-data.js';
import {measureAuthoredIndependentRoomPairs} from '../interiors/authored-multilevel-finish.js';
import {normalizeBuildingProject} from '../building-project.js';
import {rectangularZoneRelation} from './rectangular-zone-clearance.js';
import {segmentBoxDistance} from './pipe-clearance.js';
import {horizontalCylinderZoneRelation} from './horizontal-pipe-zone.js';
const disciplineFor=category=>category==='duct'?'mechanical':category==='cabletray'?'electrical':category==='pipe'?'plumbing':null;
const EPS=1e-8, require=(v,m)=>{if(!v)throw new RangeError(m);};
export async function coordinateAuthoredFinishDucts(raw){
 checkJSON(raw);const input=structuredClone(raw);plain(input,['project','finishOptions','routes'],'coordination input');
 const {project,finishOptions}=input;require(await hashJSON(normalizeBuildingProject(project))===await hashJSON(project),'canonical normalized project required');const finish=await measureAuthoredIndependentRoomPairs(project,finishOptions);
 const routes=rows(input.routes,'explicit routes',100);unique(routes.map(r=>id(r?.segmentId,'segment ID')),'route IDs');
 const elements=project.bim.elements, systems=new Map(project.bim.systems.map(s=>[s.id,s])), byId=new Map(elements.map(e=>[e.id,e]));
 const specs=new Map();for(const r of routes){plain(r,['segmentId','geometrySource','wrappingM','wrappingSource','requiredClearanceM','clearanceSource'],'route');const e=byId.get(r.segmentId);require(e&&['new','existing'].includes(e.phase)&&disciplineFor(e.category)&&finish.selectedLevels.includes(e.levelId),'explicit live duct, cable tray or pipe on selected level required');text(r.geometrySource,'geometry source');text(r.wrappingSource,'wrapping source');text(r.clearanceSource,'clearance source');finite(r.wrappingM,'wrapping',0,10);finite(r.requiredClearanceM,'clearance',0,10);specs.set(e.id,r);}
 const levels=[];for(const levelId of finish.selectedLevels){const fs=finish.results.filter(f=>f.levelId===levelId),knownFinishSubtotal=fs.reduce((n,f)=>n+f.knownSubtotal,0),finishOnlyTotal=fs.every(f=>f.coordinatedSelectedScopeTotal!==null)?knownFinishSubtotal:null;const l=project.levels.find(l=>l.id===levelId),b=project.buildings.find(b=>b.id===l.buildingId),live=elements.filter(e=>e.levelId===l.id&&['new','existing'].includes(e.phase)),services=live.filter(e=>disciplineFor(e.category)),uncovered=live.filter(e=>['duct','pipe','cabletray','equipment'].includes(e.category)&&(!specs.has(e.id)||!disciplineFor(e.category))).map(e=>e.id),rooms=[];
  for(const m of fs.flatMap(f=>f.measurements)){const h=m.rooms[0].horizontal,receipt=m.measurementReceipt,{u,v}=receipt.frame,origin=receipt.roomLocalOriginWorldM;
   const local=q=>{const dx=q[0]-origin[0],dy=q[1]-origin[1];return [dx*u[0]+dy*u[1],dx*v[0]+dy*v[1],q[2]-origin[2]];};
   const corners=h.floor.outerVertices.map(local),width=Math.max(...corners.map(q=>q[0])),depth=Math.max(...corners.map(q=>q[1]));
   const issues=[];if(h.floor.exclusions.length||h.ceiling.exclusions.length)issues.push('openings-require-coordination');if(h.floor.offsetM+h.requiredClearHeightM>l.height)issues.push('target-exceeds-level');if(!services.length)issues.push('no-declared-services');if(uncovered.length)issues.push('uncovered-services');
   const checks=[];for(const e of services){const s=specs.get(e.id),g=e.geometry;if(!s)continue;const circular=e.category==='pipe',sectionOK=circular?g?.section==='circle'&&g.diameter>0:g?.section==='rectangle'&&g.width>0&&g.height>0;const h=circular?g?.diameter:g?.height,least=circular?h:Math.min(g?.width,h);if(systems.get(e.systemId)?.discipline!==disciplineFor(e.category)||g?.kind!=='segment'||!sectionOK||Math.abs(g.start[2]-g.end[2])>EPS||g.wallThickness<0||2*g.wallThickness>=least||g.start[2]-h/2-s.wrappingM<0||g.start[2]+h/2+s.wrappingM>l.height){issues.push('unsupported-'+e.category+':'+e.id);continue;}
    const world=q=>[b.x+q[0],b.y+q[1],l.elevation+q[2]],a=local(world(g.start)),z=local(world(g.end));
    for(const [kind,top] of [['finished',h.ceiling.offsetM],['target',h.floor.offsetM+h.requiredClearHeightM]]){
     const lo=[0,0,h.floor.offsetM],hi=[width,depth,top],d=s.requiredClearanceM,w=s.wrappingM;
     const bare=circular?horizontalCylinderZoneRelation(a,z,g.diameter,lo,hi):rectangularZoneRelation(a,z,g.width,g.height,lo,hi),wrapped=circular?horizontalCylinderZoneRelation(a,z,g.diameter+2*w,lo,hi):rectangularZoneRelation(a,z,g.width+2*w,g.height+2*w,lo,hi);
     let clearance;if(circular){const witness=segmentBoxDistance(a,z,lo,hi),marginM=witness.distanceM-g.diameter/2-w-d;clearance={...witness,marginM,method:'conservative-capsule',maxSignedProjectionGapM:null,relation:marginM>EPS?'separated':marginM< -EPS?'overlap':'boundary-review'};}else clearance=rectangularZoneRelation(a,z,g.width+2*w,g.height+2*w,lo.map(x=>x-d),hi.map(x=>x+d));
     const status=bare.relation==='overlap'?'bare-envelope-conflict':bare.relation==='boundary-review'?'bare-boundary-review':wrapped.relation==='overlap'?'wrapping-envelope-conflict':wrapped.relation==='boundary-review'?'wrapping-boundary-review':clearance.relation==='separated'?'clear-for-declared-envelope':'clearance-review';
     checks.push({kind,segmentId:e.id,systemId:e.systemId,geometrySource:s.geometrySource,wrappingM:w,wrappingSource:s.wrappingSource,requiredClearanceM:d,clearanceSource:s.clearanceSource,localStartM:a,localEndM:z,zoneMinM:lo,zoneMaxM:hi,bare,wrapped,clearance,status});
    }
   }
   const scopeClear=!issues.length&&checks.length>0&&h.heightStatus==='above-target'&&checks.every(c=>c.status==='clear-for-declared-envelope');rooms.push({spaceId:h.spaceId,levelId:l.id,frame:receipt.frame,originWorldM:origin,finishOptionsSHA256:m.optionsSHA256,clearHeightM:h.clearHeightM,requiredClearHeightM:h.requiredClearHeightM,issues,checks,scopeClear});
  }
  const scopeClear=rooms.every(r=>r.scopeClear);levels.push({levelId:l.id,rooms,uncoveredServiceIds:uncovered,knownFinishSubtotal,finishOnlyTotal,coordinatedSelectedFinishTotal:scopeClear?finishOnlyTotal:null,scopeClear});
 }
 const knownSubtotal=finish.knownSubtotal;return {projectId:finish.projectId,projectRevision:finish.projectRevision,projectSHA256:finish.projectSHA256,finishOptionsSHA256:finish.optionsSHA256,inputsSHA256:await hashJSON(input),levels,knownSubtotal,coordinatedSelectedFinishTotal:levels.every(l=>l.coordinatedSelectedFinishTotal!==null)?knownSubtotal:null,unselectedAuthoredRooms:project.bim.authoring.rooms.filter(r=>!finish.selectedRooms.includes(r.id)).map(r=>r.id),coverageDenominator:null,wholeProjectBudget:null,engineeringApproved:false,readyForConstruction:false,scope:'Declared same-level horizontal native rectangular ducts/cable trays and circular plumbing pipes (flat-ended outer envelopes; pipe clearance uses conservative capsule) and selected authored rectangular finished room/target volumes; no fittings, ceiling openings, equipment, service-to-service checks, cross-level routes, installed finish or regulatory approval. Amounts are finish-only, exclude service cost.'};
}
