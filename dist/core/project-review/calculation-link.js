import {hashJSON} from '../production-data.js';

export function matchesReviewCalculation(record,projectId,sourceRevision){
  return Boolean(record && record.projectId===projectId && record.sourceRevision===sourceRevision &&
    record.example===false && record.report?.format==='tensorarchitect-design-calculation' && record.report.status==='calculated');
}

export async function linkReviewCalculation(records,projectId,sourceRevision,id){
  const matches=records.filter(record=>record.id===id);
  if(matches.length!==1||!matchesReviewCalculation(matches[0],projectId,sourceRevision))
    throw new Error('未找到与该项目、来源修订一致的唯一项目计算记录。');
  return {id,sha256:await hashJSON(matches[0])};
}

export async function verifyReviewCalculation(records,projectId,review){
  const ref=review.calculationRef;
  const linked=await linkReviewCalculation(records,projectId,review.sourceRevision,ref.id);
  if(linked.sha256!==ref.sha256)throw new Error('复核关联的计算记录摘要不符，请重新核对输入与结果。');
  return linked;
}
