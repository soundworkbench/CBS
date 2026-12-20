import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { appendQmsAuditLog, QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { insertTimestamps } from '../timestamps';
import { publishTrainingDoc } from '../qms-service';
import type { PlmBridge } from './index';

export const DOC_RELEASED = 'rd.plm.docReleased';
const releaseSchema = z.object({
  eventType: z.literal(DOC_RELEASED).optional(),
  lifecycle: z.literal('已发布').optional(),
  fileId: z.string().trim().min(1),
  docMasterId: z.string().trim().min(2).max(80),
  sapCode: z.string().trim(),
  majorRev: z.string().trim().min(1),
  minorIter: z.number().int().nonnegative(),
  ecnNo: z.string().nullish(),
  fileCategory: z.string().trim().min(1),
  releasedAt: z.string().datetime({ offset: true }),
});
const pageSchema = z.object({
  ok: z.literal(true), items: z.array(releaseSchema),
  nextCursor: z.string().min(1).nullable(), hasMore: z.boolean(),
});

type Publisher = Pick<TrustedQmsActor, 'numericUserId' | 'roleLabel' | 'displayName'>;
const eventSource: Publisher = { numericUserId: null, roleLabel: 'PLM 发布事件', displayName: 'PLM 自动派发' };

export async function publishPlmRelease(
  db: Database, payload: unknown, actor: Publisher = eventSource,
  transaction?: unknown,
) {
  const doc = releaseSchema.parse(payload);
  try {
    const result = await publishTrainingDoc(db, actor, {
      source: 'plm_drawing',
      docCode: doc.docMasterId,
      docName: `${doc.sapCode} 受控图档 · ${doc.fileCategory}`.trim(),
      docVersion: `${doc.majorRev}.${doc.minorIter}`,
      effectiveAt: doc.releasedAt,
      changeSummary: [`图档 ${doc.fileId}`, doc.sapCode, doc.ecnNo].filter(Boolean).join(' · '),
    }, transaction);
    return { createdCount: 1, dispatchedCount: result.dispatchedCount };
  } catch (err) {
    if (err instanceof QmsAccessError && err.code === 'DUPLICATE_TRAINING_DOC') {
      return { createdCount: 0, dispatchedCount: 0 };
    }
    throw err;
  }
}

export async function syncPlmDocReleases(db: Database, actor: TrustedQmsActor, bridge: PlmBridge) {
  let createdCount = 0;
  let dispatchedCount = 0;
  let hasMore: boolean;
  do {
    const [current] = await execSql(db,
      `SELECT last_cursor, row_version FROM qms_plm_sync_cursors WHERE cursor_key = 'doc_releases'`);
    const cursor = current?.last_cursor;
    const page = pageSchema.parse(await bridge('plmDocReleasesSince', cursor ? { cursor } : {}));
    if ((page.items.length || page.hasMore) && (!page.nextCursor || page.nextCursor === cursor)) {
      throw new QmsAccessError('INVALID_PLM_CURSOR', 502, 'PLM 图档游标未推进');
    }
    hasMore = page.hasMore;
    await withQmsTransaction(db, async (tx) => {
      // Claim this page only if another pull has not already advanced its cursor.
      const timestamps = await insertTimestamps(db, 'qms_plm_sync_cursors', tx);
      const claimed = await execSql(db, `INSERT INTO qms_plm_sync_cursors
        (cursor_key, last_cursor, synced_at${timestamps.columns}) VALUES ('doc_releases', $1, NOW()${timestamps.values})
        ON CONFLICT (cursor_key) DO UPDATE SET last_cursor = EXCLUDED.last_cursor,
          synced_at = NOW(), row_version = qms_plm_sync_cursors.row_version + 1
        WHERE qms_plm_sync_cursors.row_version = $2 RETURNING row_version`,
      [page.nextCursor ?? cursor ?? null, current?.row_version ?? 0], tx);
      if (!claimed.length) throw new QmsAccessError('VERSION_CONFLICT', 409, '图档同步游标已更新，请重新补拉');
      let docs = 0;
      let tasks = 0;
      for (const doc of page.items) {
        const result = await publishPlmRelease(db, doc, actor, tx);
        docs += result.createdCount;
        tasks += result.dispatchedCount;
      }
      await appendQmsAuditLog(db, {
        eventType: 'training_recorded', actor, entityType: 'qms_plm_sync_cursors', entityId: 'doc_releases',
        afterJson: { createdCount: docs, dispatchedCount: tasks, rowVersion: claimed[0].row_version },
        reason: '补拉 PLM 图档发布',
      }, tx);
      createdCount += docs;
      dispatchedCount += tasks;
    });
  } while (hasMore);
  return { createdCount, dispatchedCount };
}
