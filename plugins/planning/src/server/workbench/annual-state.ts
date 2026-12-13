import type { AnnualContent, AnnualState } from '../../shared/annual-review';
import type { Query } from '../database';
import { WorkbenchError } from './errors';

export const annualStage = 'planning-annual';
export const pendingDraftStatus = "status IN ('in_review', 'submitted', 'pending', 'pending_review', '待审', '待审核', '待处理')";

type AnnualRow = {
  id: string | null; state: AnnualState; content?: AnnualContent;
};
const initial: AnnualState = { status: 'draft', revision: 0, version: 0, snapshotId: null, summary: null, reason: null };

export async function annualState(query: Query, recordId: string, includeContent = false): Promise<AnnualRow> {
  const [row] = await query<AnnualRow>(`SELECT legacy_id::text AS id, body->'state' AS state
    ${includeContent ? ", body->'content' AS content" : ''}
    FROM planning.plan_working_versions
    WHERE kind = 'draft' AND stage = $2 AND record_id = $1`, [recordId, annualStage]);
  return row ?? { id: null, state: initial };
}

export function annualLock(query: Query, mode: 'shared' | 'exclusive') {
  const lock = mode === 'shared' ? 'pg_advisory_xact_lock_shared' : 'pg_advisory_xact_lock';
  return query(`SELECT ${lock}(hashtextextended('planning-annual-review', 0))`);
}

export async function requireAnnualDraft(query: Query, recordId: string) {
  const { state } = await annualState(query, recordId);
  if (state.status !== 'draft') throw new WorkbenchError(409, '当前年度规划已进入评审或锁定，须退回或重开后才能修改');
}

export async function frozenAnnualChapters(query: Query, recordId: string) {
  const [{ chapters } = { chapters: undefined }] = await query<{ chapters: AnnualContent['chapters'] }>(`SELECT
      CASE WHEN d.status = 'in_review' THEN d.body->'content'->'chapters'
        ELSE s.body->'review'->'content'->'chapters' END AS chapters
    FROM planning.plan_working_versions d
    LEFT JOIN planning.plan_working_versions s ON s.kind = 'snapshot' AND s.record_id = d.record_id
      AND s.stage = d.stage AND s.legacy_id = (d.body->'state'->>'snapshotId')::bigint
    WHERE d.kind = 'draft' AND d.stage = $2 AND d.record_id = $1 AND d.status IN ('in_review', 'locked')`,
  [recordId, annualStage]);
  return chapters ?? undefined;
}
