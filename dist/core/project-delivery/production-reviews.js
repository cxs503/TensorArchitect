import {csv, escapeHTML} from '../production-data.js';

export const REVIEW_CHANGE = 'review-change-request';

function reviewKind(review) {
  if (review.status !== 'current-record') return 'historical-review';
  return review.decision === 'changes-requested' ? REVIEW_CHANGE : 'current-review';
}

export function currentReviewIssues(reviews, tasksById) {
  return reviews.filter(review => reviewKind(review) === REVIEW_CHANGE).map(review => ({
    id: REVIEW_CHANGE + '-' + review.id, kind: REVIEW_CHANGE, reviewId: review.id,
    taskId: review.taskId, discipline: tasksById.get(review.taskId).discipline, severity: 'review',
    message: review.reviewer + ' 要求修改' + (review.note ? '：' + review.note : '（未填写说明）'),
  }));
}

export function missingAndReviewCSV(report) {
  const disciplines = new Map(report.tasks.map(task => [task.id, task.discipline]));
  const header = ['类型','专业','任务','参数','内容','校审记录 ID','决定','版本状态','角色','记录人','记录时间','所审成果 SHA-256'];
  const rows = report.issues.filter(issue => issue.kind !== REVIEW_CHANGE).map(issue =>
    [issue.kind, issue.discipline, issue.taskId, issue.parameterId, issue.message, '', '', '', '', '', '', '']);
  for (const review of report.reviews) {
    rows.push([reviewKind(review), disciplines.get(review.taskId), review.taskId, '', review.note,
      review.id, review.decision, review.status, review.role, review.reviewer, review.date, review.resultSHA256]);
  }
  // Keep user-entered text literal when this handoff is opened in a spreadsheet.
  const literal = value => typeof value === 'string' && /^[\s\uFEFF]*[=+@-]/u.test(value) ? "'" + value : value;
  return csv([header, ...rows.map(row => row.map(literal))]);
}

function reviewTable(reviews) {
  const roles = {designer: '设计', checker: '校对', reviewer: '审核'};
  const body = reviews.map(review => {
    const cells = [review.taskId, review.id, roles[review.role], review.reviewer, review.date,
      review.decision === 'changes-requested' ? '要求修改' : '同意', review.note, review.resultSHA256];
    return '<tr>' + cells.map(value => '<td>' + escapeHTML(value) + '</td>').join('') + '</tr>';
  });
  return '<div class="production-table-scroll"><table><thead><tr><th>任务</th><th>记录 ID</th><th>角色</th><th>记录人</th><th>记录时间</th><th>意见</th><th>说明</th><th>所审成果 SHA-256</th></tr></thead><tbody>' +
    body.join('') + '</tbody></table></div>';
}

export function productionReviewsHTML(reviews) {
  if (!reviews) return '<p>此版目录的校审明细请查阅同包 production-report.json。</p>';
  const current = reviews.filter(review => review.status === 'current-record');
  const history = reviews.filter(review => review.status !== 'current-record');
  const requests = current.filter(review => reviewKind(review) === REVIEW_CHANGE).length;
  const currentHTML = current.length ? '<p>共 ' + current.length + ' 条，其中要求修改 ' + requests +
    ' 条。记录人的意见按条保留，正式签审须另行取得。</p>' + reviewTable(current) : '<p>本版暂无校审记录。</p>';
  const historyHTML = history.length ? '<details><summary>历史校审意见（' + history.length +
    '）</summary><p>这些记录对应先前的成果版本。</p>' + reviewTable(history) + '</details>' : '';
  return '<h3>本版校审意见</h3>' + currentHTML + historyHTML;
}
