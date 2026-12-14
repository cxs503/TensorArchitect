import {buildingProjectKey} from '../building-project.js';
import {browserSHA256} from '../browser-ids.js';
import {checkJSON, finite, hashJSON, plain, text} from '../production-data.js';
import {rcMomentResistanceAtForces} from './rc-uniaxial-interaction.js';

function wallGeometry(project, wallId) {
  const authoring = project.bim?.authoring;
  const wall = authoring?.walls.find(item => item.id === wallId);
  if (!wall || wall.phase === 'demolished') throw new Error('请选择当前模型中的原生墙体。');
  const node = id => authoring.nodes.find(item => item.id === id);
  const a = node(wall.startNodeId), b = node(wall.endNodeId);
  if (!a || !b) throw new Error('墙体端点缺失。');
  return {depthMm: wall.thickness * 1000, lengthMm: Math.hypot(a.x - b.x, a.y - b.y) * 1000};
}

export function wallStripInputTemplate(project, wallId) {
  const {depthMm} = wallGeometry(project, wallId);
  return {format:'tensorarchitect-wall-strip-section', schemaVersion:1, projectId:project.id,
    revision:project.revision, projectKey:buildingProjectKey(project), wallId,
    sourceSHA256:'', basis:'', referenceAxialKN:[0], section:{source:'', widthMm:null, depthMm,
      concrete:{strengthMPa:null, peakStrain:null, ultimateStrain:null, source:''},
      steel:{yieldMPa:null, modulusMPa:null, ultimateStrain:null, source:''},
      layers:[{id:'face-A', centerMm:null, thicknessMm:null, areaMm2:null, source:''},
        {id:'face-B', centerMm:null, thicknessMm:null, areaMm2:null, source:''}]}};
}

export async function measureWallStripResistance(project, wallId, input, original) {
  checkJSON(input);
  plain(input,['format','schemaVersion','projectId','revision','projectKey','wallId','sourceSHA256','basis','referenceAxialKN','section'],'墙带输入');
  const {depthMm,lengthMm} = wallGeometry(project,wallId);
  if (input.format !== 'tensorarchitect-wall-strip-section' || input.schemaVersion !== 1 ||
      input.wallId !== wallId || input.projectId !== project.id || input.revision !== project.revision ||
      input.projectKey !== buildingProjectKey(project)) throw new Error('输入与当前项目、模型修订或所选墙体不一致。');
  if (!(original instanceof Uint8Array) || !original.length || original.length > 64*1024*1024 ||
      input.sourceSHA256 !== await browserSHA256(original)) throw new Error('所选依据原件与输入摘要不一致，或超过 64 MiB。');
  text(input.basis,'截面条件与适用范围',4000);
  const stripWidth = finite(input.section?.widthMm,'墙带宽度 mm',50,10000);
  if (stripWidth > lengthMm + 1e-6 || Math.abs(finite(input.section.depthMm,'墙厚 mm',50,10000)-depthMm) > 1e-6)
    throw new Error('截面厚度与模型或取样宽度与墙段长度不一致。');
  const cuts = rcMomentResistanceAtForces(input.section,input.referenceAxialKN);
  return {format:'tensorarchitect-wall-strip-resistance',schemaVersion:1,projectId:project.id,revision:project.revision,
    projectKey:input.projectKey,wallId,sourceSHA256:input.sourceSHA256,sourceBytes:original.length,
    inputSHA256:await hashJSON(input),input,depthMm,stripWidthMm:stripWidth,cuts,
    signConvention:'轴力受压为正。上缘受压时，按几何中面取正弯矩。弯矩单位为 kN·m，适用于所选宽度。',
    scope:'等效矩形钢筋层、平截面单向弯曲和给定轴力。混凝土受拉应力取零，受压采用抛物线与平台段，钢筋采用弹性理想塑性模型。',
    designDemandChecked:false,regulatoryComplianceChecked:false,engineeringApproved:false,readyForConstruction:false};
}
