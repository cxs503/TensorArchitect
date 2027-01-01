// WP-016: explicit review decision to isolated native building-model candidate; no adoption.
import {createHash} from 'node:crypto';
import {applyBuildingCommands, buildingProjectKey, normalizeBuildingProject} from '../../dist/core/building-project.js';
import {bimQuantities} from '../../dist/core/bim-model.js';
import {createBimDrawingSet} from '../../dist/core/bim-drawings.js';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const require = (ok, message) => { if (!ok) throw new Error(message); };

export function prepareConfirmedWallEdit(input, receiptBytes, trusted, decision) {
  const p = normalizeBuildingProject(input);
  require(trusted && trusted.modelKey === buildingProjectKey(p) && trusted.receiptSHA256 === sha256(receiptBytes), 'stale model or receipt');
  const r = JSON.parse(receiptBytes.toString());
  require(r.objectAssociationVerified === true && r.reviewOnly === true && r.bimAdopted === false && r.engineeringApproved === false && r.units === 'mm', 'unsupported receipt');
  require(r.projectRevision === p.revision && r.editedSHA256 === trusted.editedSHA256 && /^[a-f0-9]{64}$/.test(r.editedSHA256), 'stale edit or revision');
  require(decision && decision.units === 'm' && typeof decision.reviewReference === 'string' && decision.reviewReference.trim() && typeof decision.reason === 'string' && decision.reason.trim(), 'explicit review decision required');
  const pending = r.changes.filter(c => c.disposition === 'model-object-review-required');
  require(pending.length === 1 && pending[0].handle === decision.handle, 'ambiguous model edits');
  const c = pending[0], a = c.identity;
  require(a.projectId === p.id && a.viewId === r.sheetId && a.objectId === decision.objectId && a.levelId === decision.levelId && a.category === 'wall' && a.role === 'projection' && c.before[0] === 'LINE' && c.after[0] === 'LINE', 'wrong object or projection');
  const wall = p.walls.find(w => w.id === a.objectId && w.levelId === a.levelId);
  require(wall && !wall.locked && Number.isFinite(decision.oldThickness) && Number.isFinite(decision.newThickness) && decision.oldThickness === wall.thickness && decision.newThickness > 0 && decision.newThickness !== wall.thickness, 'missing, locked or stale wall thickness');
  // A physical dimension comes ONLY from the explicit review decision, never the changed projection.
  const original = createBimDrawingSet(p,{allowEmptyViews:true});
  const sheet = original.sheets.find(s => s.id === r.sheetId && s.view.kind === 'plan' && s.view.levelId === a.levelId);
  require(sheet && sheet.objectIds.includes(wall.id) && sha256(original.files.find(f => f.name === sheet.dxf).content) === r.sourceSHA256 && r.sourceSHA256 === trusted.sourceSHA256, 'source drawing mismatch');
  const command = {op:'update',collection:'walls',id:wall.id,changes:{thickness:decision.newThickness}};
  const candidate = applyBuildingCommands(p,[command],{expectedKey:trusted.modelKey});
  const drawings = createBimDrawingSet(candidate,{allowEmptyViews:true});
  const before = bimQuantities(p), after = bimQuantities(candidate);
  return {candidate,drawings,quantities:after,receipt:{projectId:p.id,sourceRevision:p.revision,sourceModelKey:trusted.modelKey,sourceSHA256:r.sourceSHA256,editReceiptSHA256:trusted.receiptSHA256,editedSHA256:r.editedSHA256,reviewReference:decision.reviewReference,reason:decision.reason,objectId:wall.id,levelId:wall.levelId,units:'m',oldThickness:wall.thickness,newThickness:decision.newThickness,command,candidateRevision:candidate.revision,candidateModelKey:buildingProjectKey(candidate),beforeQuantity:before.rows.find(x=>x.id===wall.id),afterQuantity:after.rows.find(x=>x.id===wall.id),drawingReviewChanges:r.changes.filter(x=>x.disposition==='drawing-review-only'),reviewOnly:true,bimAdopted:false,engineeringApproved:false,targetClientVerified:false}};
}
