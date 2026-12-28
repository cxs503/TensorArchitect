/** Explicit enlargement of one authored slab hole, isolated review model only. */
import {checkJSON,clone,plain,finite,text,hashJSON} from '../production-data.js';
import {normalizeBuildingProject} from '../building-project.js';
import {elementGeometry} from '../bim-geometry.js';
import {checkSlabPenetrations} from './slab-penetration.js';
import {createSlabPenetrationDrawing} from './slab-penetration-drawing.js';
const need=(ok,msg)=>{if(!ok)throw new RangeError(msg);};
const pair=p=>JSON.stringify([p.pipeId,p.slabId]);
const xy=(p,label)=>{need(Array.isArray(p)&&p.length===2,label);return p.map(v=>finite(v,label,-10000,10000));};
export async function prepareSlabOpeningCandidate(raw){
  checkJSON(raw);const input=clone(raw);plain(input,['project','expectedProjectSHA256','crossings','edit'],'opening candidate');
  const project=normalizeBuildingProject(input.project),baseSHA256=await hashJSON(project);
  need(baseSHA256===input.expectedProjectSHA256&&baseSHA256===await hashJSON(input.project),'Current normalized project pin required');
  const edit=input.edit;plain(edit,['slabId','pipeId','holeIndex','minWorldM','maxWorldM','source'],'explicit hole edit');
  const source=text(edit.source,'candidate geometry source'),before=await checkSlabPenetrations({project,expectedProjectSHA256:baseSHA256,crossings:input.crossings});
  const selected=before.checks.find(c=>pair(c)===pair(edit));need(selected,'Explicit selected crossing required');
  const slab=project.bim.elements.find(e=>e.id===edit.slabId);need(!slab.locked,'Locked slab');
  const i=finite(edit.holeIndex,'hole index',0,31);need(Number.isInteger(i)&&i===selected.bestInstallationHoleIndex,'Selected existing best hole index required');
  const old=selected.holes[i].actualHoleXY,lo=xy(edit.minWorldM,'world min'),hi=xy(edit.maxWorldM,'world max');
  need(lo.every((v,k)=>v<=old.min[k]&&hi[k]>=old.max[k]),'Enlargement must contain old hole');
  need(lo.some((v,k)=>v<old.min[k]||hi[k]>old.max[k]),'No geometric change');
  const candidate=clone(project),target=candidate.bim.elements.find(e=>e.id===slab.id),level=project.levels.find(l=>l.id===slab.levelId),building=project.buildings.find(b=>b.id===level.buildingId);
  const [x,y]=[lo[0]-building.x,lo[1]-building.y], [X,Y]=[hi[0]-building.x,hi[1]-building.y];
  target.geometry.holes[i]=[[x,y],[X,y],[X,Y],[x,Y]];candidate.revision++;
  const revised=normalizeBuildingProject(candidate),candidateSHA256=await hashJSON(revised);
  const nextRequest={project:revised,expectedProjectSHA256:candidateSHA256,crossings:input.crossings};
  const after=await checkSlabPenetrations(nextRequest),checked=after.checks.find(c=>pair(c)===pair(edit));
  need(checked.status==='clear-for-declared-crossing'&&checked.holes[i].installationMarginM>after.toleranceM,'Edited hole does not provide declared clearance');
  const previousVolume=elementGeometry(slab,project).quantities.netVolume,currentVolume=elementGeometry(revised.bim.elements.find(e=>e.id===slab.id),revised).quantities.netVolume;
  const oldArea=(old.max[0]-old.min[0])*(old.max[1]-old.min[1]),newArea=(hi[0]-lo[0])*(hi[1]-lo[1]);
  const quantity={slabId:slab.id,unit:'m3',beforeNetVolume:previousVolume,afterNetVolume:currentVolume,deltaNetVolume:currentVolume-previousVolume,independentDelta:-(newArea-oldArea)*slab.geometry.height};
  need(Math.abs(quantity.deltaNetVolume-quantity.independentDelta)<=1e-8*Math.max(1,Math.abs(previousVolume)),'Geometry quantity mismatch');
  const affected=[];for(const c of after.checks){const prior=before.checks.find(p=>pair(p)===pair(c));affected.push({pipeId:c.pipeId,slabId:c.slabId,before:prior.status,after:c.status,requiresReview:c.slabId===slab.id,geometryChanged:await hashJSON(c)!==await hashJSON(prior)});}
  return {candidate:revised,baseSHA256,candidateSHA256,edit:{...edit,source},quantity,affected,beforeDrawing:await createSlabPenetrationDrawing({project,expectedProjectSHA256:baseSHA256,crossings:input.crossings}),afterDrawing:await createSlabPenetrationDrawing(nextRequest),structuralApproval:false,readyForConstruction:false,scope:'Selected existing rectangular through hole enlargement only; not a cutting instruction. Selected crossings only; all host slab structural, firestop, finish and budget dependencies require review. No rate or approval inferred.'};
}
