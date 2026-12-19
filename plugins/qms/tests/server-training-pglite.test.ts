import { describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  buildAllQmsDdlStatements,
  MAX_PG_IDENTIFIER_BYTES,
  QMS_CORE_CONSTRAINT_NAMES,
  QMS_CORE_INDEX_NAMES,
  QMS_RESTRICTED_REST_COLLECTIONS,
} from '../src/server/access-control';
import { createQmsActions, createQmsRestGuardMiddleware } from '../src/server/actions';
import { getQmsPendingSummary, searchQmsRecords } from '../src/server/qms-service';
import type {
  QmsDashboardSummary,
  QmsPaginatedResult,
  QmsTrainingDocRecord,
  QmsTrainingEvidenceExport,
  QmsTrainingMatrixRow,
  QmsTrainingSubscriptionRecord,
  QmsTrainingTaskRecord,
} from '../src/shared/types';

function createPgliteDb(pg: PGlite, roleMap: Record<string, string[]>): Database {
  return {
    options: { dialect: 'postgres' },
    sequelize: {
      getDialect: () => 'postgres',
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        const res = await pg.query(sql, opts?.bind ?? []);
        return [res.rows, res];
      },
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        await pg.exec('BEGIN');
        try {
          const out = await fn({ pgliteTx: true });
          await pg.exec('COMMIT');
          return out;
        } catch (err) {
          await pg.exec('ROLLBACK');
          throw err;
        }
      },
    },
    getCollection: (name: string) => {
      if (name === 'rolesUsers') {
        return {
          model: {
            findAll: vi.fn(
              async ({ where }: { where: { userId?: string | number; user_id?: string | number } }) => {
                const key = String(where.userId ?? where.user_id ?? '');
                return (roleMap[key] ?? []).map((roleName) => ({ roleName }));
              },
            ),
          },
        };
      }
      return null;
    },
    getRepository: () => null,
  } as unknown as Database;
}

function makeCtx(options: {
  method?: 'GET' | 'POST';
  userId?: string | number;
  displayName?: string;
  resourceName?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
}): ActionContext & { withoutDataWrapping?: boolean } {
  return {
    method: options.method ?? 'GET',
    request: {
      method: options.method ?? 'GET',
      query: options.query ?? {},
      body: options.body ?? {},
    },
    action: {
      resourceName: options.resourceName ?? 'qmsWorkbench',
      params: options.query ?? {},
    },
    state: {
      currentUser:
        options.userId !== undefined
          ? {
              id: options.userId,
              isGuest: false,
              ...(options.displayName !== undefined ? { displayName: options.displayName } : {}),
            }
          : undefined,
    },
    status: 200,
    body: undefined,
    set: vi.fn(),
  } as unknown as ActionContext & { withoutDataWrapping?: boolean };
}

describe('QMS Training Sign-off Loop PGlite E2E (subscriptions, publish, sign-off, matrix, evidence, REST guard)', () => {
  it('keeps all training PostgreSQL index/constraint names <= 55 bytes and restricts native REST on all 3 training tables', async () => {
    for (const name of [...QMS_CORE_INDEX_NAMES, ...QMS_CORE_CONSTRAINT_NAMES]) {
      expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(MAX_PG_IDENTIFIER_BYTES);
    }
    expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_training_docs');
    expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_training_subscriptions');
    expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_training_tasks');

    const pg = new PGlite();
    try {
      const db = createPgliteDb(pg, { '1': ['qms_admin'], '5': ['qms_viewer'] });
      const guard = createQmsRestGuardMiddleware(db);

      for (const col of ['qms_training_docs', 'qms_training_subscriptions', 'qms_training_tasks']) {
        const anonCtx = makeCtx({ method: 'GET', resourceName: col });
        await guard(anonCtx, async () => {});
        expect(anonCtx.status).toBe(401);
        expect(anonCtx.withoutDataWrapping).toBe(true);

        const memberCtx = makeCtx({ method: 'GET', userId: 5, resourceName: col });
        await guard(memberCtx, async () => {});
        expect(memberCtx.status).toBe(403);
        expect(memberCtx.withoutDataWrapping).toBe(true);
      }
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('enforces subscription config, idempotent publish dispatch, anti-impersonation & anti-forgery sign-off, matrix, evidence export, pagination, and shell adapters', async () => {
    const pg = new PGlite();
    try {
      const ddl = buildAllQmsDdlStatements();
      // Run DDL twice to verify 100% idempotency
      for (const sql of ddl) await pg.exec(sql);
      for (const sql of ddl) await pg.exec(sql);

      const db = createPgliteDb(pg, {
        '1': ['qms_admin'],
        '2': ['qms_qa_mgr'],
        '3': ['qms_qe'],
        '4': ['qms_doc_ctrl'],
        '5': ['qms_viewer'],
      });
      const actions = createQmsActions(db);

      // 1. Anonymous 401 and unauthorized roles (qe/viewer) 403 on subscription & publish & matrix & export
      const anonList = makeCtx({ method: 'GET' });
      await actions.listTrainingTasks(anonList, async () => {});
      expect(anonList.status).toBe(401);
      expect(anonList.withoutDataWrapping).toBe(true);

      const qeSub = makeCtx({
        method: 'POST',
        userId: 3,
        body: { docPattern: 'SOP-IQC-', targetGroup: '来料检验组', assigneeUserIds: ['3', '5'] },
      });
      await actions.upsertTrainingSubscription(qeSub, async () => {});
      expect(qeSub.status).toBe(403);
      expect(qeSub.withoutDataWrapping).toBe(true);

      const viewerMatrix = makeCtx({ method: 'GET', userId: 5 });
      await actions.trainingMatrix(viewerMatrix, async () => {});
      expect(viewerMatrix.status).toBe(403);

      const viewerExport = makeCtx({ method: 'GET', userId: 5 });
      await actions.exportTrainingEvidence(viewerExport, async () => {});
      expect(viewerExport.status).toBe(403);

      // 2. Doc controller configures subscription matrix
      const sub1Ctx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '林文控',
        body: {
          docPattern: 'SOP-IQC-',
          targetGroup: '来料检验组',
          assigneeUserIds: ['3', '5', '5'],
          isActive: true,
        },
      });
      await actions.upsertTrainingSubscription(sub1Ctx, async () => {});
      expect(sub1Ctx.status).toBe(200);
      expect(sub1Ctx.withoutDataWrapping).toBe(true);
      const sub1 = (sub1Ctx.body as { item: QmsTrainingSubscriptionRecord }).item;
      expect(sub1.assigneeUserIds).toEqual(['3', '5']);
      expect(sub1.updatedByName).toBe('林文控');
      expect(sub1.rowVersion).toBe(1);

      // Stale version conflict on subscription update -> 409 VERSION_CONFLICT
      const staleSubCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: {
          id: sub1.id,
          expectedVersion: 99,
          docPattern: 'SOP-IQC-',
          targetGroup: '来料检验组',
          assigneeUserIds: ['3', '5'],
          isActive: true,
        },
      });
      await actions.upsertTrainingSubscription(staleSubCtx, async () => {});
      expect(staleSubCtx.status).toBe(409);
      expect((staleSubCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // 3. Publish training doc (matches subscription '3','5' + explicit '3','2' -> deduplicated 3 tasks: 2, 3, 5)
      // Also attempts to spoof publishedByName -> must be ignored and derived from actor '林文控'
      const pub1Ctx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '林文控',
        body: {
          docCode: 'SOP-IQC-001',
          docName: '防爆密封圈来料检验作业指导书',
          docVersion: 'V2.0',
          source: 'qms_sop',
          changeSummary: '新增邵氏硬度全检抽样表与防爆件不合格红灯隔离流程',
          dueInDays: 7,
          assigneeUserIds: ['3', '2'],
          publishedByName: '伪造发布人',
        },
      });
      await actions.publishTrainingDoc(pub1Ctx, async () => {});
      expect(pub1Ctx.status).toBe(201);
      expect(pub1Ctx.withoutDataWrapping).toBe(true);
      const pub1 = pub1Ctx.body as {
        doc: QmsTrainingDocRecord;
        tasks: QmsTrainingTaskRecord[];
        dispatchedCount: number;
      };
      expect(pub1.doc.publishedByName).toBe('林文控');
      expect(pub1.dispatchedCount).toBe(3);
      expect(pub1.tasks.map((t) => t.assigneeUserId).sort()).toEqual(['2', '3', '5']);

      // Duplicate docCode + docVersion -> 409 DUPLICATE_TRAINING_DOC
      const dupPubCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: {
          docCode: 'SOP-IQC-001',
          docName: '重复发布测试',
          docVersion: 'V2.0',
          source: 'qms_sop',
        },
      });
      await actions.publishTrainingDoc(dupPubCtx, async () => {});
      expect(dupPubCtx.status).toBe(409);
      expect((dupPubCtx.body as { error: { code: string } }).error.code).toBe('DUPLICATE_TRAINING_DOC');

      // Publish a second doc with source='plm_drawing' and past dueAt (overdue)
      const pastDueIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const pub2Ctx = makeCtx({
        method: 'POST',
        userId: 1,
        displayName: '张管理',
        body: {
          docCode: 'DWG-EX-2026-09',
          docName: '隔爆外壳端面加工图档',
          docVersion: 'Rev.B',
          source: 'plm_drawing',
          changeSummary: '密封槽公差由 ±0.10mm 收紧至 ±0.05mm',
          dueAt: pastDueIso,
          assigneeUserIds: ['3', '5'],
        },
      });
      await actions.publishTrainingDoc(pub2Ctx, async () => {});
      expect(pub2Ctx.status).toBe(201);
      const pub2 = pub2Ctx.body as { doc: QmsTrainingDocRecord; tasks: QmsTrainingTaskRecord[] };
      expect(pub2.doc.source).toBe('plm_drawing');

      // 4. listTrainingTasks: viewer asking for scope=all STILL sees only own tasks; pagination works
      const viewerTasksCtx = makeCtx({
        method: 'GET',
        userId: 5,
        query: { scope: 'all', page: 1, pageSize: 1 },
      });
      await actions.listTrainingTasks(viewerTasksCtx, async () => {});
      expect(viewerTasksCtx.status).toBe(200);
      const viewerTasksPage1 = viewerTasksCtx.body as QmsPaginatedResult<QmsTrainingTaskRecord>;
      expect(viewerTasksPage1.total).toBe(2);
      expect(viewerTasksPage1.items).toHaveLength(1);
      expect(viewerTasksPage1.page).toBe(1);
      expect(viewerTasksPage1.pageSize).toBe(1);
      expect(viewerTasksPage1.items.every((t) => t.assigneeUserId === '5')).toBe(true);

      // Manager asking for scope=all sees all 5 tasks
      const mgrAllCtx = makeCtx({
        method: 'GET',
        userId: 4,
        query: { scope: 'all', page: 1, pageSize: 10 },
      });
      await actions.listTrainingTasks(mgrAllCtx, async () => {});
      expect(mgrAllCtx.status).toBe(200);
      expect((mgrAllCtx.body as QmsPaginatedResult<QmsTrainingTaskRecord>).total).toBe(5);

      // 5. signTrainingTask: forbid signing someone else's task (even by qms_admin!) -> 403 FORBIDDEN
      const viewerTaskForSop = pub1.tasks.find((t) => t.assigneeUserId === '5')!;
      const adminImpersonateCtx = makeCtx({
        method: 'POST',
        userId: 1,
        displayName: '张管理',
        body: { taskId: viewerTaskForSop.id, expectedVersion: 1, ackNote: '试图代签' },
      });
      await actions.signTrainingTask(adminImpersonateCtx, async () => {});
      expect(adminImpersonateCtx.status).toBe(403);
      expect((adminImpersonateCtx.body as { error: { code: string } }).error.code).toBe('FORBIDDEN');

      // Stale version conflict on unsigned task -> 409 VERSION_CONFLICT
      const staleSignCtx = makeCtx({
        method: 'POST',
        userId: 5,
        displayName: '周只读',
        body: { taskId: viewerTaskForSop.id, expectedVersion: 99, ackNote: '已读' },
      });
      await actions.signTrainingTask(staleSignCtx, async () => {});
      expect(staleSignCtx.status).toBe(409);
      expect((staleSignCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // Viewer signs own task with spoofed signedByName -> server ignores spoofed name and derives '周只读'
      const signOwnCtx = makeCtx({
        method: 'POST',
        userId: 5,
        displayName: '周只读',
        body: {
          taskId: viewerTaskForSop.id,
          expectedVersion: 1,
          ackNote: '已阅变更摘要，将按新版标准执行',
          signedByName: '伪造签收人',
        },
      });
      await actions.signTrainingTask(signOwnCtx, async () => {});
      expect(signOwnCtx.status).toBe(200);
      expect(signOwnCtx.withoutDataWrapping).toBe(true);
      const signedRes1 = signOwnCtx.body as { item: QmsTrainingTaskRecord; alreadySigned: boolean };
      expect(signedRes1.alreadySigned).toBe(false);
      expect(signedRes1.item.status).toBe('signed');
      expect(signedRes1.item.signedByName).toBe('周只读');
      expect(signedRes1.item.signedAt).toBeTruthy();
      expect(signedRes1.item.rowVersion).toBe(2);

      // Duplicate sign-off is idempotent
      const dupSignCtx = makeCtx({
        method: 'POST',
        userId: 5,
        displayName: '周只读',
        body: { taskId: viewerTaskForSop.id, expectedVersion: 1, ackNote: '重复点击' },
      });
      await actions.signTrainingTask(dupSignCtx, async () => {});
      expect(dupSignCtx.status).toBe(200);
      const signedRes2 = dupSignCtx.body as { item: QmsTrainingTaskRecord; alreadySigned: boolean };
      expect(signedRes2.alreadySigned).toBe(true);
      expect(signedRes2.item.signedAt).toBe(signedRes1.item.signedAt);

      // 6. trainingMatrix returns accurate aggregation (including overdue count & completionRate)
      const matrixCtx = makeCtx({ method: 'GET', userId: 4, query: { page: 1, pageSize: 20 } });
      await actions.trainingMatrix(matrixCtx, async () => {});
      expect(matrixCtx.status).toBe(200);
      const matrix = matrixCtx.body as QmsPaginatedResult<QmsTrainingMatrixRow>;
      expect(matrix.total).toBe(2);
      const sopRow = matrix.items.find((r) => r.docCode === 'SOP-IQC-001')!;
      expect(sopRow.totalAssignees).toBe(3);
      expect(sopRow.signedCount).toBe(1);
      expect(sopRow.pendingCount).toBe(2);
      expect(sopRow.overdueCount).toBe(0);
      expect(sopRow.completionRate).toBe(33);

      const dwgRow = matrix.items.find((r) => r.docCode === 'DWG-EX-2026-09')!;
      expect(dwgRow.totalAssignees).toBe(2);
      expect(dwgRow.overdueCount).toBe(2);
      expect(dwgRow.completionRate).toBe(0);

      // 7. exportTrainingEvidence returns structured JSON with immutable signedAt & trusted signedByName
      const exportCtx = makeCtx({ method: 'GET', userId: 4, query: { docId: pub1.doc.id } });
      await actions.exportTrainingEvidence(exportCtx, async () => {});
      expect(exportCtx.status).toBe(200);
      const evidence = exportCtx.body as QmsTrainingEvidenceExport;
      expect(evidence.docId).toBe(pub1.doc.id);
      expect(evidence.totalRecords).toBe(3);
      const signedEvidence = evidence.items.find((i) => i.assigneeUserId === '5')!;
      expect(signedEvidence.status).toBe('signed');
      expect(signedEvidence.signedByName).toBe('周只读');
      expect(signedEvidence.signedAt).toBe(signedRes1.item.signedAt);

      // 8. Dashboard summary, searchAdapter, and pendingCountAdapter
      const dashCtx = makeCtx({ method: 'GET', userId: 4 });
      await actions.dashboardSummary(dashCtx, async () => {});
      expect(dashCtx.status).toBe(200);
      const dash = dashCtx.body as QmsDashboardSummary;
      expect(dash.pendingTrainingCount).toBe(4); // 5 total - 1 signed
      expect(dash.trainingCompletionRate).toBe(20); // 1/5 = 20%

      const searchRes = await searchQmsRecords(db, 'SOP-IQC-001');
      expect(searchRes.some((item) => item.id === `qms:training:${pub1.doc.id}`)).toBe(true);

      const abortedCtrl = new AbortController();
      abortedCtrl.abort();
      await expect(searchQmsRecords(db, 'SOP-IQC-001', abortedCtrl.signal)).rejects.toThrow();

      // User 5 has 1 pending training task left (DWG-EX-2026-09), user 3 has 2 pending tasks
      const pendingUser5 = await getQmsPendingSummary(db, '5');
      expect(pendingUser5.items.some((i) => i.id === 'qms:training-pending' && i.count === 1)).toBe(true);
      const pendingUser3 = await getQmsPendingSummary(db, '3');
      expect(pendingUser3.items.some((i) => i.id === 'qms:training-pending' && i.count === 2)).toBe(true);

      // Audit logs captured subscription, publish, and sign-off
      const auditCount = (
        await pg.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM "qms_audit_logs" WHERE "event_type" = 'training_recorded'`,
        )
      ).rows[0]?.cnt;
      expect(auditCount).toBeGreaterThanOrEqual(4);
    } finally {
      await pg.close();
    }
  }, 20_000);
});
