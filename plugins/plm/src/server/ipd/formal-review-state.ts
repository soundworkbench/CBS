import type { Database } from '@nocobase/database';
import { PLAN_REVIEWS } from '../../shared/ipd/planCompletionRate';
import { PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY, TREND_DEV_FLOW_TEMPLATE_KEY } from '../../shared/projectStages';
import { isReviewNodeKey } from '../../shared/ai-prereview';
import { IpdServiceError, requireCollection, toPlainRow } from './ipd-error';

export const rounds = 'rd_ipd_formal_review_rounds';
export const signatures = 'rd_ipd_formal_review_items';

export async function latestRound(db: Database, projectId: string, nodeKey: string, transaction?: unknown) {
  const [row] = await requireCollection(db, rounds).model.findAll({
    where: { project_id: projectId, node_key: nodeKey }, order: [['round_no', 'DESC']], limit: 1, transaction,
  });
  return row ? toPlainRow(row) : null;
}

// Called under the same node lock as the start and signature actions.
export async function assertReviewEditable(db: Database, projectId: string, nodeKey: string,
  transaction: unknown, manualDecision = false) {
  if (!isReviewNodeKey(nodeKey)) return;
  const latest = await latestRound(db, projectId, nodeKey, transaction);
  if (latest && (manualDecision || latest.status === 'pending')) {
    throw new IpdServiceError('FORMAL_REVIEW_LOCKED', 409, '请通过正式评审会签完成本轮流转');
  }
}

const mainReviews = PLAN_REVIEWS.map(review => review.nodeKey);

// A finalized Cn includes stage n. A submission within stage n only needs earlier stages.
export async function assertUpstreamReviews(db: Database, projectId: string,
  target: { nodeKey: string } | { slotKey: string }, transaction: unknown) {
  const count = 'slotKey' in target
    ? Number(/^C([1-6])(?!\d)/i.exec(target.slotKey.normalize('NFKC'))?.[1] ?? 0)
    : Number(/^node_(\d+)_/.exec(target.nodeKey)?.[1] ?? 1) - 1;
  if (count <= 0) return;
  const [project] = await requireCollection(db, 'rd_projects').model.findAll({
    where: { work_item_id: projectId }, attributes: ['template_key'], limit: 1, transaction,
  });
  const templateKey = toPlainRow(project).template_key;
  const firstReview = templateKey === TREND_DEV_FLOW_TEMPLATE_KEY ? 1
    : templateKey === PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY ? 2 : 0;
  const candidates = mainReviews.slice(firstReview, count);
  if (!candidates.length) return;
  const nodes = await requireCollection(db, 'rd_workflow_nodes').model.findAll({
    where: { project_work_item_id: projectId, node_key: candidates }, transaction,
    attributes: ['node_key', 'archived', 'deleted_at', 'is_tailored_out', 'status'],
  });
  // Missing rows never waive approval. Only shortened flows also omit inactive nodes.
  const excluded = new Set(nodes.map(toPlainRow).filter(n => n.is_tailored_out === true ||
    (firstReview > 0 && (n.archived || n.deleted_at || n.status === 'archived' ||
      n.status === 'skipped' || n.status === 'not_applicable'))).map(n => n.node_key));
  const required = candidates.filter(key => !excluded.has(key));
  if (!required.length) return;
  const rows = await requireCollection(db, rounds).model.findAll({
    where: { project_id: projectId, node_key: required }, order: [['round_no', 'DESC']], transaction,
    attributes: ['node_key', 'round_no', 'status'],
  });
  const latest = new Map<string, unknown>();
  for (const row of rows.map(toPlainRow)) {
    const key = String(row.node_key);
    if (!latest.has(key)) latest.set(key, row.status);
  }
  const missing = required.filter(key => latest.get(key) !== 'passed');
  if (missing.length) {
    throw new IpdServiceError('UPSTREAM_REVIEW_REQUIRED', 409, '缺少上游评审正式签批：' + missing.join('、'), { missing });
  }
}
