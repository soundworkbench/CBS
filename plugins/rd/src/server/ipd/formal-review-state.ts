import type { Database } from '@nocobase/database';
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
