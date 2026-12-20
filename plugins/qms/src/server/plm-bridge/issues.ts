import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { QmsCapaRecord } from '../../shared/types';
import { appendQmsAuditLog, QmsAccessError, redactPiiText, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { insertTimestamps } from '../timestamps';
import { mapCapaRow } from '../qms-service';
import { code, newCode, parse, positiveId, text, type Params } from '../services/inspectionDb';
import type { PlmBridge } from './index';

type CapaSource = Pick<QmsCapaRecord, 'title' | 'mode' | 'partCode' | 'lotNo' | 'occurrenceCause'> & {
  issueCode: string | null; serialNo: string; exProof: boolean;
};

export async function createLinkedCapa(db: Database, tx: unknown, actor: TrustedQmsActor, input: CapaSource) {
  const timestamps = await insertTimestamps(db, 'qms_capa', tx, 'created_at', 'updated_at');
  const [row] = await execSql(db, `INSERT INTO qms_capa
    (capa_code,title,mode,part_code,lot_no,serial_no,ex_proof,occurrence_cause,linked_plm_issue_code,owner_user_id,owner_name,
     created_at,updated_at${timestamps.columns})
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW()${timestamps.values})
    ON CONFLICT (linked_plm_issue_code) DO NOTHING RETURNING *`,
  [newCode('CAPA'), input.title, input.mode, input.partCode, input.lotNo, input.serialNo, input.exProof,
    input.occurrenceCause, input.issueCode, actor.numericUserId, actor.displayName], tx);
  if (!row) return null;
  const capa = mapCapaRow(row);
  await appendQmsAuditLog(db, {
    actor, eventType: 'capa_recorded', entityType: 'qms_capa', entityId: capa.capaCode,
    reason: '跨台分流建单', afterJson: { issueCode: input.issueCode, exProof: input.exProof, mode: input.mode },
  }, tx);
  return capa;
}

const pageSchema = z.object({
  ok: z.literal(true), hasMore: z.boolean(), nextSince: z.string().datetime({ offset: true }).nullable(),
  items: z.array(z.object({
    issueCode: code(80), targetFlow: z.enum(['capa', '8d']), reason: text(2000),
    status: z.enum(['pending_qms_sync', 'synced']).optional(), linkedCapaNo: code(80).nullish(),
    partSapCode: code(80).optional(),
  })).max(500),
});

async function request(bridge: PlmBridge | undefined, name: 'qmsEscalatedIssuesSince' | 'qmsCapaBackfillIssue', params: Params) {
  if (!bridge) return undefined;
  try {
    return await bridge(name, params);
  } catch (error) {
    if (error instanceof QmsAccessError && error.status < 500 && error.status !== 404) throw error;
    return undefined;
  }
}

export async function syncPlmEscalatedIssues(db: Database, actor: TrustedQmsActor, raw: Params, bridge?: PlmBridge) {
  parse(z.object({}).strict(), raw);
  let createdCount = 0;
  for (;;) {
    const [current] = await execSql(db, `SELECT last_cursor,row_version FROM qms_plm_sync_cursors
      WHERE cursor_key='rd_escalated_issues'`);
    const since = current?.last_cursor as string | undefined;
    const response = await request(bridge, 'qmsEscalatedIssuesSince', since ? { since } : {});
    if (!response) return { deferred: true, createdCount };
    const result = pageSchema.safeParse(response);
    if (!result.success) throw new QmsAccessError('INVALID_PLM_PAGE', 502, '研发升级事件格式无效');
    const { items, hasMore, nextSince } = result.data;
    if (!hasMore && nextSince === (since ?? null)) break;
    if (!nextSince || (since && Date.parse(nextSince) <= Date.parse(since))) {
      throw new QmsAccessError('INVALID_PLM_CURSOR', 502, '研发问题游标未推进');
    }
    createdCount += await withQmsTransaction(db, async tx => {
      const timestamps = await insertTimestamps(db, 'qms_plm_sync_cursors', tx);
      const [claim] = await execSql(db, `INSERT INTO qms_plm_sync_cursors (cursor_key,last_cursor,synced_at${timestamps.columns})
        VALUES ('rd_escalated_issues',$1,NOW()${timestamps.values}) ON CONFLICT (cursor_key) DO UPDATE SET
        last_cursor=EXCLUDED.last_cursor,synced_at=NOW(),row_version=qms_plm_sync_cursors.row_version+1
        WHERE qms_plm_sync_cursors.row_version=$2 RETURNING row_version`, [nextSince, current?.row_version ?? 0], tx);
      if (!claim) throw new QmsAccessError('VERSION_CONFLICT', 409, '研发问题同步游标已更新');
      let count = 0;
      for (const issue of items) {
        if (issue.status === 'synced' || issue.linkedCapaNo) continue;
        const capa = await createLinkedCapa(db, tx, actor, {
          issueCode: issue.issueCode, title: '研发升级 ' + redactPiiText(issue.issueCode),
          mode: issue.targetFlow === '8d' ? 'standard_8d' : 'light_capa', occurrenceCause: issue.reason,
          partCode: issue.partSapCode ?? '', lotNo: '', serialNo: '', exProof: false,
        });
        if (capa) count++;
      }
      await appendQmsAuditLog(db, {
        actor, eventType: 'capa_recorded', entityType: 'qms_plm_sync_cursors', entityId: 'rd_escalated_issues',
        reason: '同步研发升级问题', afterJson: { createdCount: count, rowVersion: claim.row_version },
      }, tx);
      return count;
    });
    if (!hasMore) break;
  }
  return { deferred: false, createdCount };
}

export async function backfillPlmQualityIssue(db: Database, actor: TrustedQmsActor, raw: Params, bridge?: PlmBridge) {
  const id = parse(positiveId, raw.capaId ?? raw.id);
  const [row] = await execSql(db, 'SELECT * FROM qms_capa WHERE id=$1', [id]);
  if (!row) throw new QmsAccessError('NOT_FOUND', 404, 'CAPA 不存在');
  const capa = mapCapaRow(row);
  if (capa.status !== 'closed' || !capa.linkedPlmIssueCode || !capa.closedAt) {
    throw new QmsAccessError('CAPA_NOT_READY', 409, '请先关联研发问题并完成 CAPA 结案');
  }
  const response = await request(bridge, 'qmsCapaBackfillIssue', {
    idempotencyKey: 'qms-close-' + capa.capaCode, capaNo: capa.capaCode, issueCode: capa.linkedPlmIssueCode,
    source: 'customer_rma', closureStatus: 'closed', closedAt: capa.closedAt,
    closureSummary: redactPiiText(capa.effectivenessNote),
  });
  const result = z.object({ ok: z.literal(true), idempotent: z.boolean().default(false) }).safeParse(response);
  const outcome = result.success ? { deferred: false, idempotent: result.data.idempotent } : { deferred: true };
  await appendQmsAuditLog(db, {
    actor, eventType: 'capa_recorded', entityType: 'qms_capa', entityId: capa.capaCode,
    reason: '回填研发问题', afterJson: { ...outcome, issueCode: capa.linkedPlmIssueCode },
  });
  return outcome;
}
