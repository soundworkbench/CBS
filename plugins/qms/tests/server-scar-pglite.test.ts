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
import { createQmsActions } from '../src/server/actions';
import { getQmsPendingSummary, searchQmsRecords } from '../src/server/qms-service';
import type { QmsDashboardSummary, QmsPaginatedResult, QmsScarRecord } from '../src/shared/types';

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

describe('QMS Phase 2B-1 PGlite PostgreSQL E2E (SCAR lifecycle, token security, pagination, dashboard/search)', () => {
  it('keeps all SCAR PostgreSQL index/constraint names <= 55 bytes and restricts native REST on qms_scar', () => {
    for (const name of [...QMS_CORE_INDEX_NAMES, ...QMS_CORE_CONSTRAINT_NAMES]) {
      expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(MAX_PG_IDENTIFIER_BYTES);
    }
    expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_scar');
  });

  it('enforces full SCAR lifecycle, 18-digit partCode preservation, one-time token security, 3-lot closure gate, and audit logs', async () => {
    const pg = new PGlite();
    try {
      const ddl = buildAllQmsDdlStatements();
      for (const sql of ddl) await pg.exec(sql);
      for (const sql of ddl) await pg.exec(sql);

      const db = createPgliteDb(pg, {
        '1': ['qms_admin'],
        '2': ['qms_qa_mgr'],
        '3': ['qms_qe'],
        '4': ['qms_sqe'],
        '5': ['qms_viewer'],
      });
      const actions = createQmsActions(db);

      // 1. Anonymous 401 and unauthorized roles (viewer/qe) 403 on SCAR write actions
      const anonList = makeCtx({ method: 'GET' });
      await actions.listScar(anonList, async () => {});
      expect(anonList.status).toBe(401);
      expect(anonList.withoutDataWrapping).toBe(true);

      const partCode18 = `${'0'.repeat(17)}8`;
      const qeCreate = makeCtx({
        method: 'POST',
        userId: 3,
        body: { supplierName: '华东精密结构件厂', partCode: partCode18, problemDescription: '来料表面氧化' },
      });
      await actions.createScar(qeCreate, async () => {});
      expect(qeCreate.status).toBe(403);
      expect(qeCreate.withoutDataWrapping).toBe(true);

      // 2. Create source NCR with an 18-digit partCode (must NOT be mangled by PII national ID regex)
      const ncrCtx = makeCtx({
        method: 'POST',
        userId: 3,
        displayName: '李工',
        body: {
          title: '来料密封圈硬度偏低',
          sourceStage: 'iqc',
          partCode: partCode18,
          defectQty: 12,
          isExplosionProof: false,
          description: '实测邵氏硬度 62A，低于规格 70±5A',
        },
      });
      await actions.createNcr(ncrCtx, async () => {});
      expect(ncrCtx.status).toBe(201);
      const sourceNcr = (ncrCtx.body as { item: { id: number; ncrCode: string; partCode: string } }).item;
      expect(sourceNcr.partCode).toBe(partCode18);

      // 3. SQE creates SCAR from source NCR -> inherits 18-digit partCode and problemDescription verbatim
      const createScarCtx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: {
          supplierName: '华东精密密封件厂',
          supplierCode: 'SUP-DEMO-01',
          sourceNcrId: sourceNcr.id,
        },
      });
      await actions.createScar(createScarCtx, async () => {});
      expect(createScarCtx.status).toBe(201);
      expect(createScarCtx.withoutDataWrapping).toBe(true);
      const scar1 = (createScarCtx.body as { item: QmsScarRecord }).item;
      expect(scar1.status).toBe('draft');
      expect(scar1.partCode).toBe(partCode18);
      expect(scar1.sourceNcrId).toBe(sourceNcr.id);
      expect(scar1.sourceNcrCode).toBe(sourceNcr.ncrCode);
      expect(scar1.problemDescription).toContain('邵氏硬度 62A');
      expect(scar1.rowVersion).toBe(1);

      // 4. Duplicate active SCAR on same NCR -> 409 SCAR_ALREADY_EXISTS
      const dupScarCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: {
          supplierName: '华东精密密封件厂',
          sourceNcrId: sourceNcr.id,
        },
      });
      await actions.createScar(dupScarCtx, async () => {});
      expect(dupScarCtx.status).toBe(409);
      expect((dupScarCtx.body as { error: { code: string } }).error.code).toBe('SCAR_ALREADY_EXISTS');

      // 5. Issue SCAR with stale expectedVersion -> 409 VERSION_CONFLICT
      const staleIssueCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar1.id, expectedVersion: 99 },
      });
      await actions.issueScar(staleIssueCtx, async () => {});
      expect(staleIssueCtx.status).toBe(409);
      expect((staleIssueCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // 6. Issue SCAR with valid version -> returns one-time plaintext replyToken; DB stores ONLY SHA-256 hash
      const issueCtx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: { scarId: scar1.id, expectedVersion: 1, expiresInHours: 48 },
      });
      await actions.issueScar(issueCtx, async () => {});
      expect(issueCtx.status).toBe(200);
      const issued = issueCtx.body as { item: QmsScarRecord; replyToken: string; tokenExpiresAt: string };
      expect(issued.item.status).toBe('issued');
      expect(issued.item.rowVersion).toBe(2);
      expect(issued.item.hasActiveReplyToken).toBe(true);
      expect(issued.replyToken.length).toBeGreaterThanOrEqual(24);
      expect('replyTokenHash' in issued.item).toBe(false);

      const dbTokenRow = (
        await pg.query<{ reply_token_hash: string | null }>(
          `SELECT "reply_token_hash" FROM "qms_scar" WHERE "id" = $1`,
          [scar1.id],
        )
      ).rows[0];
      expect(dbTokenRow?.reply_token_hash).toBeTruthy();
      expect(dbTokenRow?.reply_token_hash).not.toBe(issued.replyToken);
      expect(dbTokenRow?.reply_token_hash).toMatch(/^[a-f0-9]{64}$/);

      // Plaintext token must NEVER appear in audit logs
      const auditCheck = (
        await pg.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM "qms_audit_logs" WHERE "reason" LIKE $1 OR "after_json"::text LIKE $1`,
          [`%${issued.replyToken}%`],
        )
      ).rows[0];
      expect(auditCheck?.cnt).toBe(0);

      // 7. Wrong token -> 403; viewer without token -> 403
      const badTokenCtx = makeCtx({
        method: 'POST',
        userId: 5,
        body: {
          scarId: scar1.id,
          replyToken: 'invalid-token-value',
          containmentAction: '全检库存品',
          rootCause: '硫化温度波动',
          correctiveAction: '增加温控闭环报警',
          preventiveAction: '更新作业指导书',
        },
      });
      await actions.recordSupplierReply(badTokenCtx, async () => {});
      expect(badTokenCtx.status).toBe(403);

      const viewerNoTokenCtx = makeCtx({
        method: 'POST',
        userId: 5,
        body: {
          scarId: scar1.id,
          containmentAction: '全检库存品',
          rootCause: '硫化温度波动',
          correctiveAction: '增加温控闭环报警',
          preventiveAction: '更新作业指导书',
        },
      });
      await actions.recordSupplierReply(viewerNoTokenCtx, async () => {});
      expect(viewerNoTokenCtx.status).toBe(403);

      // 8. Valid one-time token submission succeeds and immediately clears reply_token_hash
      const tokenReplyCtx = makeCtx({
        method: 'POST',
        userId: 5,
        displayName: '协作受限账号',
        body: {
          scarId: scar1.id,
          expectedVersion: 2,
          replyToken: issued.replyToken,
          containmentAction: '隔离并全检在库 200 件密封圈',
          rootCause: '硫化机 2 号温区热电偶漂移',
          correctiveAction: '更换热电偶并增加每班点检',
          preventiveAction: '纳入设备定期校准计划',
        },
      });
      await actions.recordSupplierReply(tokenReplyCtx, async () => {});
      expect(tokenReplyCtx.status).toBe(200);
      const replied1 = (tokenReplyCtx.body as { item: QmsScarRecord }).item;
      expect(replied1.status).toBe('supplier_replied');
      expect(replied1.rowVersion).toBe(3);
      expect(replied1.hasActiveReplyToken).toBe(false);

      const clearedTokenRow = (
        await pg.query<{ reply_token_hash: string | null }>(
          `SELECT "reply_token_hash" FROM "qms_scar" WHERE "id" = $1`,
          [scar1.id],
        )
      ).rows[0];
      expect(clearedTokenRow?.reply_token_hash).toBeNull();

      // Reusing the same token -> 403
      const reuseTokenCtx = makeCtx({
        method: 'POST',
        userId: 5,
        body: {
          scarId: scar1.id,
          replyToken: issued.replyToken,
          containmentAction: '重复提交',
          rootCause: '重复提交',
          correctiveAction: '重复提交',
          preventiveAction: '重复提交',
        },
      });
      await actions.recordSupplierReply(reuseTokenCtx, async () => {});
      expect(reuseTokenCtx.status).toBe(403);

      // 9. SQE rejects reply -> status = sqe_rejected, rejectCount = 1
      const rejectCtx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: {
          scarId: scar1.id,
          expectedVersion: 3,
          decision: 'reject',
          reviewNote: '根因未分析流出原因，请补充检具防错方案',
        },
      });
      await actions.reviewScar(rejectCtx, async () => {});
      expect(rejectCtx.status).toBe(200);
      const rejected = (rejectCtx.body as { item: QmsScarRecord }).item;
      expect(rejected.status).toBe('sqe_rejected');
      expect(rejected.rejectCount).toBe(1);
      expect(rejected.rowVersion).toBe(4);

      // 10. Internal SQE proxy reply on sqe_rejected succeeds -> supplier_replied
      const proxyReplyCtx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: {
          scarId: scar1.id,
          expectedVersion: 4,
          containmentAction: '全检在途与在库批次并更换合格批次',
          rootCause: '发生原因：热电偶漂移；流出原因：出货未按批次测硬度',
          correctiveAction: '更换热电偶并增加出货每批硬度抽检 5 件',
          preventiveAction: '更新 PFMEA 与出货控制计划',
        },
      });
      await actions.recordSupplierReply(proxyReplyCtx, async () => {});
      expect(proxyReplyCtx.status).toBe(200);
      expect((proxyReplyCtx.body as { item: QmsScarRecord }).item.status).toBe('supplier_replied');

      // 11. SQE approves -> verifying
      const approveCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: {
          scarId: scar1.id,
          expectedVersion: 5,
          decision: 'approve',
          reviewNote: '根因与防错措施充分，进入连续 3 批来料验证',
        },
      });
      await actions.reviewScar(approveCtx, async () => {});
      expect(approveCtx.status).toBe(200);
      expect((approveCtx.body as { item: QmsScarRecord }).item.status).toBe('verifying');

      // 12. Lot results: pass (+1), pass (+2), fail (reset 0), then close blocked (< 3), then 3 passes -> close succeeds
      let ver = 6;
      for (const [passed, expectedLots] of [
        [true, 1],
        [true, 2],
        [false, 0],
        [true, 1],
        [true, 2],
      ] as const) {
        const lotCtx = makeCtx({
          method: 'POST',
          userId: 4,
          body: { scarId: scar1.id, expectedVersion: ver, passed, lotNo: `LOT-V-${ver}` },
        });
        await actions.recordLotResult(lotCtx, async () => {});
        expect(lotCtx.status).toBe(200);
        const updated = (lotCtx.body as { item: QmsScarRecord }).item;
        expect(updated.consecutivePassLots).toBe(expectedLots);
        ver = updated.rowVersion;
      }

      // Close with only 2 consecutive pass lots -> 409 INSUFFICIENT_PASS_LOTS
      const earlyCloseCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar1.id, expectedVersion: ver },
      });
      await actions.closeScar(earlyCloseCtx, async () => {});
      expect(earlyCloseCtx.status).toBe(409);
      expect((earlyCloseCtx.body as { error: { code: string; message: string } }).error.code).toBe(
        'INSUFFICIENT_PASS_LOTS',
      );
      expect((earlyCloseCtx.body as { error: { message: string } }).error.message).toContain('3 批');

      // 3rd consecutive pass lot
      const thirdLotCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar1.id, expectedVersion: ver, passed: true, lotNo: 'LOT-V-FINAL' },
      });
      await actions.recordLotResult(thirdLotCtx, async () => {});
      expect(thirdLotCtx.status).toBe(200);
      ver = (thirdLotCtx.body as { item: QmsScarRecord }).item.rowVersion;
      expect((thirdLotCtx.body as { item: QmsScarRecord }).item.consecutivePassLots).toBe(3);

      // Close now succeeds
      const closeCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar1.id, expectedVersion: ver },
      });
      await actions.closeScar(closeCtx, async () => {});
      expect(closeCtx.status).toBe(200);
      expect((closeCtx.body as { item: QmsScarRecord }).item.status).toBe('closed');

      // Expired token test & cancelScar test on a second SCAR
      const overdueDueAt = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const scar2Ctx = makeCtx({
        method: 'POST',
        userId: 2,
        body: {
          supplierName: '华南精工外壳厂',
          supplierCode: 'SUP-DEMO-02',
          partCode: 'MAT-SCAR-002',
          problemDescription: '来料外观划伤超标',
          dueAt: overdueDueAt,
        },
      });
      await actions.createScar(scar2Ctx, async () => {});
      expect(scar2Ctx.status).toBe(201);
      const scar2 = (scar2Ctx.body as { item: QmsScarRecord }).item;

      // Issue scar2 then force token_expires_at in the past -> 403 expired
      const issue2Ctx = makeCtx({
        method: 'POST',
        userId: 2,
        body: { scarId: scar2.id, expectedVersion: 1 },
      });
      await actions.issueScar(issue2Ctx, async () => {});
      const token2 = (issue2Ctx.body as { replyToken: string }).replyToken;
      await pg.query(`UPDATE "qms_scar" SET "token_expires_at" = NOW() - INTERVAL '1 hour' WHERE "id" = $1`, [
        scar2.id,
      ]);
      const expiredTokenCtx = makeCtx({
        method: 'POST',
        userId: 5,
        body: {
          scarId: scar2.id,
          replyToken: token2,
          containmentAction: '围堵',
          rootCause: '根因',
          correctiveAction: '纠正',
          preventiveAction: '预防',
        },
      });
      await actions.recordSupplierReply(expiredTokenCtx, async () => {});
      expect(expiredTokenCtx.status).toBe(403);

      // Dashboard summary & pending summary reflect real open + overdue SCAR counts
      const dashCtx = makeCtx({ method: 'GET', userId: 4 });
      await actions.dashboardSummary(dashCtx, async () => {});
      expect(dashCtx.status).toBe(200);
      const dash = dashCtx.body as QmsDashboardSummary;
      expect(dash.openScarCount).toBe(1);
      expect(dash.overdueScarCount).toBe(1);
      expect(dash.totalScarCount).toBe(2);

      const pending = await getQmsPendingSummary(db);
      expect(pending.items.some((i) => i.id === 'qms:scar-open' && i.count === 1)).toBe(true);
      expect(pending.items.some((i) => i.id === 'qms:scar-overdue' && i.count === 1)).toBe(true);

      // Search adapter finds SCAR by scarCode and respects AbortSignal
      const searchRes = await searchQmsRecords(db, scar1.scarCode);
      expect(searchRes.some((item) => item.id === `qms:scar:${scar1.id}`)).toBe(true);

      const abortedCtrl = new AbortController();
      abortedCtrl.abort();
      await expect(searchQmsRecords(db, scar1.scarCode, abortedCtrl.signal)).rejects.toThrow();

      // Cancel scar2: short reason -> 400; valid reason -> 200 + sensitive_action audit log
      const shortCancelCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar2.id, reason: '  a ' },
      });
      await actions.cancelScar(shortCancelCtx, async () => {});
      expect(shortCancelCtx.status).toBe(400);

      const cancelCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar2.id, reason: '重复登记合并至主单处理', expectedVersion: 2 },
      });
      await actions.cancelScar(cancelCtx, async () => {});
      expect(cancelCtx.status).toBe(200);
      expect((cancelCtx.body as { item: QmsScarRecord }).item.status).toBe('cancelled');
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('supports unified page/pageSize pagination on listNcr, listCapa, and listScar (default 50, max 100)', async () => {
    const pg = new PGlite();
    try {
      const ddl = buildAllQmsDdlStatements();
      for (const sql of ddl) await pg.exec(sql);
      const db = createPgliteDb(pg, { '1': ['qms_admin'] });
      const actions = createQmsActions(db);

      // Seed 3 NCRs, 3 CAPAs, 3 SCARs
      for (let i = 1; i <= 3; i += 1) {
        const ncr = makeCtx({
          method: 'POST',
          userId: 1,
          body: { title: `分页测试NCR-${i}`, sourceStage: 'iqc', partCode: `MAT-P-${i}`, defectQty: i },
        });
        await actions.createNcr(ncr, async () => {});
        expect(ncr.status).toBe(201);

        const capa = makeCtx({
          method: 'POST',
          userId: 1,
          body: { title: `分页测试CAPA-${i}`, mode: 'light_capa', requiresEcn: false },
        });
        await actions.createCapa(capa, async () => {});
        expect(capa.status).toBe(201);

        const scar = makeCtx({
          method: 'POST',
          userId: 1,
          body: {
            supplierName: `分页测试供应商-${i}`,
            partCode: `MAT-SCAR-P-${i}`,
            problemDescription: `来料分页测试问题-${i}`,
          },
        });
        await actions.createScar(scar, async () => {});
        expect(scar.status).toBe(201);
      }

      // Page 2 with pageSize 2 -> 1 item, total 3, page 2, pageSize 2
      const ncrPage2 = makeCtx({ method: 'GET', userId: 1, query: { page: 2, pageSize: 2 } });
      await actions.listNcr(ncrPage2, async () => {});
      expect(ncrPage2.status).toBe(200);
      expect((ncrPage2.body as QmsPaginatedResult<unknown>).items).toHaveLength(1);
      expect((ncrPage2.body as QmsPaginatedResult<unknown>).total).toBe(3);
      expect((ncrPage2.body as QmsPaginatedResult<unknown>).page).toBe(2);
      expect((ncrPage2.body as QmsPaginatedResult<unknown>).pageSize).toBe(2);

      const capaPage2 = makeCtx({ method: 'GET', userId: 1, query: { page: 2, pageSize: 2 } });
      await actions.listCapa(capaPage2, async () => {});
      expect(capaPage2.status).toBe(200);
      expect((capaPage2.body as QmsPaginatedResult<unknown>).items).toHaveLength(1);
      expect((capaPage2.body as QmsPaginatedResult<unknown>).total).toBe(3);
      expect((capaPage2.body as QmsPaginatedResult<unknown>).page).toBe(2);
      expect((capaPage2.body as QmsPaginatedResult<unknown>).pageSize).toBe(2);

      // Default page=1, pageSize=50 and cap pageSize at 100
      const scarCap = makeCtx({ method: 'GET', userId: 1, query: { pageSize: 999 } });
      await actions.listScar(scarCap, async () => {});
      expect(scarCap.status).toBe(200);
      expect((scarCap.body as QmsPaginatedResult<unknown>).page).toBe(1);
      expect((scarCap.body as QmsPaginatedResult<unknown>).pageSize).toBe(100);
      expect((scarCap.body as QmsPaginatedResult<unknown>).total).toBe(3);
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('blocks duplicate lotNo with 409 DUPLICATE_LOT and allows re-issuing SCAR token on issued state while invalidating old token', async () => {
    const pg = new PGlite();
    try {
      const ddl = buildAllQmsDdlStatements();
      for (const sql of ddl) await pg.exec(sql);
      const db = createPgliteDb(pg, {
        '1': ['qms_admin'],
        '2': ['qms_qa_mgr'],
        '4': ['qms_sqe'],
        '5': ['qms_viewer'],
      });
      const actions = createQmsActions(db);

      // Create SCAR
      const createCtx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: {
          supplierName: '华东精密连接器厂',
          supplierCode: 'SUP-ROT-01',
          partCode: 'MAT-ROT-100',
          problemDescription: '插针镀层附着力不达标',
        },
      });
      await actions.createScar(createCtx, async () => {});
      expect(createCtx.status).toBe(201);
      const scar = (createCtx.body as { item: QmsScarRecord }).item;

      // First issue -> token1
      const issue1Ctx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: { scarId: scar.id, expectedVersion: 1, expiresInHours: 24 },
      });
      await actions.issueScar(issue1Ctx, async () => {});
      expect(issue1Ctx.status).toBe(200);
      const token1 = (issue1Ctx.body as { replyToken: string }).replyToken;

      // Force token1 expired, then SQE re-issues SCAR on `issued` state -> token2
      await pg.query(`UPDATE "qms_scar" SET "token_expires_at" = NOW() - INTERVAL '2 hours' WHERE "id" = $1`, [
        scar.id,
      ]);
      const reissueCtx = makeCtx({
        method: 'POST',
        userId: 4,
        displayName: '王SQE',
        body: { scarId: scar.id, expectedVersion: 2, expiresInHours: 48 },
      });
      await actions.issueScar(reissueCtx, async () => {});
      expect(reissueCtx.status).toBe(200);
      const reissued = reissueCtx.body as { item: QmsScarRecord; replyToken: string };
      expect(reissued.item.status).toBe('issued');
      expect(reissued.item.rowVersion).toBe(3);
      expect(reissued.replyToken).not.toBe(token1);

      // Old token1 is strictly rejected with 403
      const oldTokenReplyCtx = makeCtx({
        method: 'POST',
        userId: 5,
        body: {
          scarId: scar.id,
          replyToken: token1,
          containmentAction: '旧令牌围堵',
          rootCause: '旧令牌根因',
          correctiveAction: '旧令牌纠正',
          preventiveAction: '旧令牌预防',
        },
      });
      await actions.recordSupplierReply(oldTokenReplyCtx, async () => {});
      expect(oldTokenReplyCtx.status).toBe(403);

      // New token2 succeeds
      const newTokenReplyCtx = makeCtx({
        method: 'POST',
        userId: 5,
        body: {
          scarId: scar.id,
          expectedVersion: 3,
          replyToken: reissued.replyToken,
          containmentAction: '全检隔离在途与在库批次',
          rootCause: '电镀前处理槽液浓度衰减',
          correctiveAction: '更换槽液并增加每班滴定检测',
          preventiveAction: '将槽液浓度纳入自动监测告警',
        },
      });
      await actions.recordSupplierReply(newTokenReplyCtx, async () => {});
      expect(newTokenReplyCtx.status).toBe(200);

      // SQE approves -> verifying
      const approveCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: {
          scarId: scar.id,
          expectedVersion: 4,
          decision: 'approve',
          reviewNote: '措施充分，进入来料验证',
        },
      });
      await actions.reviewScar(approveCtx, async () => {});
      expect(approveCtx.status).toBe(200);

      // Record lot LOT-DUP-01 -> 200 (consecutivePassLots = 1)
      const lot1Ctx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar.id, expectedVersion: 5, passed: true, lotNo: 'LOT-DUP-01' },
      });
      await actions.recordLotResult(lot1Ctx, async () => {});
      expect(lot1Ctx.status).toBe(200);
      expect((lot1Ctx.body as { item: QmsScarRecord }).item.consecutivePassLots).toBe(1);

      // Re-submitting same lot with whitespace/lowercase variants -> 409 DUPLICATE_LOT
      const dupLotCtx = makeCtx({
        method: 'POST',
        userId: 4,
        body: { scarId: scar.id, expectedVersion: 6, passed: true, lotNo: '  lot-dup-01  ' },
      });
      await actions.recordLotResult(dupLotCtx, async () => {});
      expect(dupLotCtx.status).toBe(409);
      expect((dupLotCtx.body as { error: { code: string; message: string } }).error.code).toBe(
        'DUPLICATE_LOT',
      );
      expect((dupLotCtx.body as { error: { message: string } }).error.message).toContain('重复登记');

      // Audit log recorded token rotation
      const auditRows = (
        await pg.query<{ reason: string }>(
          `SELECT "reason" FROM "qms_audit_logs" WHERE "entity_id" = $1 ORDER BY "id" ASC`,
          [scar.scarCode],
        )
      ).rows;
      expect(auditRows.some((r) => r.reason.includes('重新签发'))).toBe(true);
    } finally {
      await pg.close();
    }
  }, 20_000);
});
