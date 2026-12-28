/** Resolve untyped fixed-host apertures through the existing BIM geometry contract.
 * Preserve raw anchors in the source project; effective offset is a start distance in m.
 * Typed/demolished apertures remain outside this finish-revision adapter's scope.
 */
import {authoringOpeningDimensions} from '../bim-authoring.js';
export function resolvedUntypedHostOpenings(project,wall){
  const b=project.bim,hosted=b.authoring.openings.filter(o=>o.wallId===wall.id);
  const assignments=b.assignments??[];
  const context=b.types===undefined?{...project,bim:{...b,types:[]}}:project;
  return hosted.map(o=>{
    if(!['start','end','ratio'].includes(o.anchor)||o.typeId||o.phase==='demolished'||assignments.some(a=>a.objectId===o.id&&(a.typeId||a.phase==='demolished'))||
      ![o.offset,o.width,o.height,o.sill].every(Number.isFinite)||o.offset<0||(o.anchor==='ratio'&&o.offset>1)||o.width<=0||o.height<=0||o.sill<0)
      throw new RangeError('Window host: invalid or unsupported aperture '+o.id);
    const d=authoringOpeningDimensions(o,wall,context);
    return {...o,offset:d.offset,width:d.width,height:d.height,sill:d.sill};
  });
}
