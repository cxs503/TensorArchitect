/** Explicit finite reviewed DXF axes -> current native BIM and same-revision drawings. */
import {normalizeBuildingProject} from '../building-project.js';
import {applyAuthoringCommands} from '../bim-authoring-commands.js';
import {exportBIMIFC} from '../bim-exchange.js';
import {createBimDrawingSet} from '../bim-drawings.js';
import {exportBimScheduleCSV,exportBimQuantitiesCSV} from '../bim-model.js';
import {checkJSON,sha256,validateFileNames} from '../production-data.js';
const T=1e-8, assert=(ok,m)=>{if(!ok)throw new RangeError(m);};
const num=x=>typeof x==='number'&&Number.isFinite(x),near=(a,b)=>num(a)&&num(b)&&Math.abs(a-b)<=T;
const str=x=>typeof x==='string'&&x.trim().length>0&&x.length<=240;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/.test(x);
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fields=(o,s)=>assert(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(' ')===s.split(' ').sort().join(' '),'Unexpected grid admission fields');
const bind=async(bytes,want,label)=>assert(digest(want)&&await sha256(bytes)===want,label+' SHA256 mismatch');
export async function deliverReviewedGrids(projectText,decisionText,decisionSHA256,sourceBytes,reportText){
  await bind(decisionText,decisionSHA256,'Decision');
  const d=checkJSON(JSON.parse(decisionText)),p=normalizeBuildingProject(checkJSON(JSON.parse(projectText)));
  fields(d,'projectId projectRevision projectSHA256 sourceSHA256 reportSHA256 buildingId translation reference levels grids');
  await bind(projectText,d.projectSHA256,'Project');await bind(sourceBytes,d.sourceSHA256,'DXF');await bind(reportText,d.reportSHA256,'Report');
  const r=checkJSON(JSON.parse(reportText)),b=p.buildings.find(v=>v.id===d.buildingId);
  assert(p.bim&&b&&!b.locked&&p.id===d.projectId&&p.revision===d.projectRevision&&str(d.reference),'Current unlocked BIM building and explicit decision required');
  assert(Array.isArray(d.translation)&&d.translation.length===2&&d.translation.every(num),'Explicit source-local XY translation required');
  assert(r.sourceSHA256===d.sourceSHA256&&r.candidateOnly===true&&r.intakeReady===false&&r.engineeringApproved===false&&r.coordinateBasis==='source-local metric XY; evidence frame not applied'&&r.allSelectedGeometryConsistent===true&&digest(r.selectionSHA256)&&digest(r.axisReviewSHA256)&&r.axisSemanticReview?.sourceSHA256===r.sourceSHA256&&r.axisSemanticReview.selectionSHA256===r.selectionSHA256&&r.axisSemanticReview.unitEvidenceSHA256===r.unitEvidenceSHA256,'Source-bound finite axis review required');
  assert(Array.isArray(d.levels)&&d.levels.length>0&&d.levels.length<=100,'Explicit existing level decisions required');
  const ls=p.levels.filter(l=>l.buildingId===b.id),seenLevels=new Set();
  for(const l of d.levels){fields(l,'id elevation reference');const current=ls.find(v=>v.id===l.id);assert(current&&!current.locked&&!seenLevels.has(l.id)&&near(current.elevation,l.elevation)&&str(l.reference),'Level absent, locked, duplicated or elevation mismatch');seenLevels.add(l.id);}
  // Native grids are building-wide. All affected levels must be explicitly identified.
  assert(ls.length===seenLevels.size,'Every affected building level requires explicit elevation review');
  assert(!(p.bim.authoring?.grids??[]).some(g=>g.buildingId===b.id),'Existing grid reconciliation required');
  assert(Array.isArray(r.unselectedLineHandles)&&Array.isArray(r.unselectedDimensionHandles)&&Array.isArray(r.dimensionOmissions),'Review omissions missing');
  assert(Array.isArray(r.records)&&r.records.length>0&&Array.isArray(d.grids)&&d.grids.length>=2&&d.grids.length<=100,'Explicit reviewed grid axes required');
  const axes=new Map();
  for(const row of r.records){
    assert(row.geometryConsistent===true&&Array.isArray(row.axisHandles)&&row.axisHandles.length===2&&row.axisHandles[0]!==row.axisHandles[1]&&Array.isArray(row.checks)&&row.checks.length===2&&row.checks.every(c=>c.geometryConsistent===true)&&Array.isArray(row.dimensionHandles)&&row.dimensionHandles.length===2&&row.dimensionHandles[0]!==row.dimensionHandles[1]&&row.checks.every((c,i)=>c.dimension?.handle===row.dimensionHandles[i])&&near(row.twoDimensionDifferenceMetres,0)&&num(row.dimensionStationGapMetres)&&row.dimensionStationGapMetres>T,'Two distinct consistent dimension stations required');
    assert(Array.isArray(row.axisRoles)&&row.axisRoles.length===2&&Array.isArray(row.axisEndpointsMetres)&&row.axisEndpointsMetres.length===2,'Missing axis witnesses');
    const pair=[];
    for(const [i,h] of row.axisHandles.entries()){
      const role=row.axisRoles[i],points=row.axisEndpointsMetres[i];
      assert(typeof h==='string'&&/^[0-9A-F]{1,32}$/.test(h)&&role?.handle===h&&role.role==='finite-axis'&&str(role.reference)&&r.axisSemanticReview.axes?.some(a=>a.handle===h&&a.role===role.role&&a.reference===role.reference),'Explicit finite-axis semantic witness required; symbol stubs not supported');
      assert(Array.isArray(points)&&points.length===2&&points.every(q=>Array.isArray(q)&&q.length===3&&q.every(num)&&near(q[2],0)),'Invalid finite planar endpoints');
      const [a,z]=points,dx=Math.abs(a[0]-z[0]),dy=Math.abs(a[1]-z[1]);
      assert((dx<=T&&dy>T)||(dy<=T&&dx>T),'Rotated or degenerate axis unsupported');
      const axis=dx<=T?'x':'y',k=axis==='x'?0:1,position=(a[k]+z[k])/2+d.translation[k];
      assert(position>=0&&position<=(k===0?b.width:b.depth),'Grid position outside building extent');
      const v={handle:h,axis,position,sourceEndpointsMetres:points,role};const previous=axes.get(h);
      assert(!previous||JSON.stringify(previous)===JSON.stringify(v),'Inconsistent repeated axis witness');axes.set(h,v);pair.push(v);
    }
    assert(pair[0].axis===pair[1].axis&&near(Math.abs(pair[0].position-pair[1].position),row.spanMetres),'Axis spacing mismatch');
  }
  assert(axes.size===d.grids.length,'Every selected axis needs exactly one admission');
  const used=new Set(),ids=new Set(),commands=[],mapping=[];
  for(const g of d.grids){fields(g,'handle id name axis position reference');const v=axes.get(g.handle);
    assert(v&&!used.has(g.handle)&&id(g.id)&&!ids.has(g.id)&&str(g.name)&&str(g.reference)&&v.axis===g.axis&&near(v.position,g.position),'Grid decision conflicts with reviewed geometry');
    assert(!mapping.some(m=>m.axis===g.axis&&(near(m.position,g.position)||m.name===g.name)),'Duplicate axis coordinate or name');
    used.add(g.handle);ids.add(g.id);commands.push({op:'add',collection:'grids',value:{id:g.id,name:g.name,buildingId:b.id,axis:v.axis,position:v.position}});mapping.push({...v,id:g.id,name:g.name,reference:g.reference});
  }
  const model=applyAuthoringCommands(p,commands,{expectedRevision:p.revision}),drawings=createBimDrawingSet(model);
  for(const l of ls){const sheet=drawings.sheets.find(s=>s.view.kind==='plan'&&s.view.levelId===l.id);assert(sheet&&mapping.every(m=>sheet.objectIds.includes(m.id)),'Grid missing from affected plan');}
  const modelText=JSON.stringify(model,null,2)+'\n',files=[{name:'model.json',content:modelText},{name:'model.ifc',content:exportBIMIFC(model)},{name:'objects.csv',content:exportBimScheduleCSV(model)},{name:'quantities.csv',content:exportBimQuantitiesCSV(model)},...drawings.files];
  validateFileNames(files);
  const manifest={projectId:model.id,projectRevision:model.revision,baseProjectSHA256:d.projectSHA256,decisionSHA256,sourceSHA256:d.sourceSHA256,reportSHA256:d.reportSHA256,selectionSHA256:r.selectionSHA256,axisReviewSHA256:r.axisReviewSHA256,unitEvidenceSHA256:r.unitEvidenceSHA256,buildingId:b.id,translation:d.translation,reference:d.reference,levels:d.levels,mapping,unselectedLineHandles:r.unselectedLineHandles,unselectedDimensionHandles:r.unselectedDimensionHandles,dimensionOmissions:r.dimensionOmissions,modelSHA256:await sha256(modelText),engineeringApproved:false,limits:['Finite source witnesses retained; native building-wide grid lines extend graphically in plan, not a claim of source extent.','Operator review and report hashes are not signatures. Existing elevations explicitly confirmed only; no level creation, height inference, rotated grids, external IFC acceptance, or engineering approval.'],files:await Promise.all(files.map(async f=>({name:f.name,sha256:await sha256(f.content)})))};
  files.push({name:'grid-level-source-map.json',content:JSON.stringify(manifest,null,2)+'\n'});return {model,files,manifest};
}
