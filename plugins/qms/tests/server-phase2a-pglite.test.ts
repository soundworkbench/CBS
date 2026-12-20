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

function createPgliteDb(
  pg: PGlite,
  roleMap: Record<string, string[]>,
  onQuery?: (sql: string) => void,
): Database {
  return {
    options: { dialect: 'postgres' },
    sequelize: {
      getDialect: () => 'postgres',
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        onQuery?.(sql);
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
            findAll: vi.fn(async ({ where }: { where: { userId?: string | number; user_id?: string | number } }) => {
              const key = String(where.userId ?? where.user_id ?? '');
              return (roleMap[key] ?? []).map((roleName) => ({ roleName }));
            }),
          },
        };
      }
      return null;
    },
    getRepository: () => null,
  } as unknown as Database;
}

function makeCtx(options: {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH';
  userId?: string | number;
  displayName?: string;
  username?: string;
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
}): ActionContext {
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
              ...(options.username !== undefined ? { username: options.username } : {}),
            }
          : undefined,
    },
    status: 200,
    body: undefined,
    set: vi.fn(),
  } as unknown as ActionContext;
}

describe('QMS Phase 2A PGlite PostgreSQL E2E (NCR/MRB/Ex-Lock/Void/Escalate/CAPA/ECN-Gate/Dashboard)', { timeout: 20_000 }, () => {
  it('keeps all Phase 2A PostgreSQL index and constraint names strictly <= 55 bytes', () => {
    for (const name of [...QMS_CORE_INDEX_NAMES, ...QMS_CORE_CONSTRAINT_NAMES]) {
      expect(Buffer.byteLength(name, 'utf8')).toBeLessThanOrEqual(MAX_PG_IDENTIFIER_BYTES);
    }
  });

  it('blocks native REST access (401 anonymous, 403 ordinary roles) on all 5 QMS collections', async () => {
    const pg = new PGlite();
    try {
      const db = createPgliteDb(pg, { '200': ['qms_qe'] });
      const guard = createQmsRestGuardMiddleware(db);
      const next = vi.fn(async () => {});

      expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_ncr');
      expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_mrb_reviews');
      expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_capa');
      expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_scar');
      expect(QMS_RESTRICTED_REST_COLLECTIONS).toContain('qms_audit_logs');

      for (const collection of QMS_RESTRICTED_REST_COLLECTIONS) {
        const anonCtx = {
          action: { resourceName: collection, actionName: 'list' },
          state: {},
          status: 200,
          body: undefined,
        } as unknown as ActionContext;
        await guard(anonCtx, next);
        expect(anonCtx.status).toBe(401);

        const qeCtx = {
          action: { resourceName: collection, actionName: 'list' },
          state: { currentUser: { id: 200, isGuest: false } },
          status: 200,
          body: undefined,
        } as unknown as ActionContext;
        await guard(qeCtx, next);
        expect(qeCtx.status).toBe(403);
      }
      expect(next).not.toHaveBeenCalled();
    } finally {
      await pg.close();
    }
  }, 20_000);

  it('enforces full NCR/MRB/Ex-Lock/Void/Escalate/CAPA/ECN-Gate/Dashboard/Search closure against real PGlite', async () => {
    const pg = new PGlite();
    try {
      // 1. Run DDL twice to verify 100% idempotency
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

      // 2. Viewer cannot create NCR (403)
      const viewerCreate = makeCtx({
        method: 'POST',
        userId: 5,
        body: { title: '未授权登记', partCode: 'MAT-001', defectQty: 1 },
      });
      await actions.createNcr(viewerCreate, async () => {});
      expect(viewerCreate.status).toBe(403);

      // 3. QE creates an explosion-proof NCR
      const createExCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '隔爆外壳端面微裂纹',
          sourceStage: 'iqc',
          partCode: 'MAT-EX-900',
          partName: '隔爆壳体',
          whereUsedSummary: '整机装配件 EX-Unit-01',
          lotNo: 'LOT-2026-09',
          defectQty: 5,
          isExplosionProof: true,
          quarantineLocation: '红牌隔离区 R-01',
          description: '超声波探伤发现 0.2mm 裂纹',
        },
      });
      await actions.createNcr(createExCtx, async () => {});
      expect(createExCtx.status).toBe(201);
      const exNcr = (createExCtx.body as { item: { id: number; ncrCode: string; isExplosionProof: boolean } }).item;
      expect(exNcr.isExplosionProof).toBe(true);

      // 4. Explosion-proof concession hard lock: QE, SQE, and QA Mgr are all 403 blocked!
      for (const userId of [3, 4, 2]) {
        const blockedMrb = makeCtx({
          method: 'POST',
          userId,
          body: {
            ncrId: exNcr.id,
            decision: 'concession',
            exDualSigned: true,
            dualSignReason: '试图越权特采',
            summary: '申请特采放行',
          },
        });
        await actions.submitMrbReview(blockedMrb, async () => {});
        expect(blockedMrb.status).toBe(403);
      }

      // 4b. Anti-bypass: QE and QA Mgr MUST NOT be allowed to turn off isExplosionProof via updateNcr!
      for (const userId of [3, 2]) {
        const downgradeCtx = makeCtx({
          method: 'POST',
          userId,
          body: {
            id: exNcr.id,
            isExplosionProof: false,
          },
        });
        await actions.updateNcr(downgradeCtx, async () => {});
        expect(downgradeCtx.status).toBe(403);
        expect((downgradeCtx.body as { error: { code: string } }).error.code).toBe('EX_FLAG_LOCKED');
      }

      // QE can still edit non-security fields on an explosion-proof NCR while keeping isExplosionProof = true
      const benignEditCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: exNcr.id,
          quarantineLocation: '红牌隔离区 R-02',
        },
      });
      await actions.updateNcr(benignEditCtx, async () => {});
      expect(benignEditCtx.status).toBe(200);
      expect((benignEditCtx.body as { item: { isExplosionProof: boolean } }).item.isExplosionProof).toBe(true);

      // 5. qms_admin without dualSignReason -> 400
      const adminNoReason = makeCtx({
        method: 'POST',
        userId: 1,
        body: {
          ncrId: exNcr.id,
          decision: 'concession',
          exDualSigned: false,
          dualSignReason: '',
          summary: '缺少双签理由',
        },
      });
      await actions.submitMrbReview(adminNoReason, async () => {});
      expect(adminNoReason.status).toBe(400);

      // 6. Escalate explosion-proof NCR to 8D/CAPA BEFORE closing NCR
      const escalateCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: { ncrId: exNcr.id },
      });
      await actions.escalateNcrToCapa(escalateCtx, async () => {});
      expect(escalateCtx.status).toBe(201);
      const escalated = escalateCtx.body as {
        ncr: { id: number; linkedCapaId: number; linkedCapaCode: string };
        capa: { id: number; capaCode: string; sourceNcrId: number; requiresEcn: boolean; linkedEcnStatus: string };
      };
      expect(escalated.ncr.linkedCapaId).toBe(escalated.capa.id);
      expect(escalated.capa.sourceNcrId).toBe(exNcr.id);
      expect(escalated.capa.requiresEcn).toBe(true);
      expect(escalated.capa.linkedEcnStatus).toBe('draft');

      // Duplicate escalate -> 409
      const dupEscalate = makeCtx({ method: 'POST', userId: 3, body: { ncrId: exNcr.id } });
      await actions.escalateNcrToCapa(dupEscalate, async () => {});
      expect(dupEscalate.status).toBe(409);

      // Duplicate link via createCapa(sourceNcrId) MUST be rejected (409) and must NOT overwrite NCR.linked_capa_id
      const dupCreateCapa = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '试图重复关联同一张 NCR 的第二张 CAPA',
          sourceNcrId: exNcr.id,
          partCode: 'MAT-EX-900',
        },
      });
      await actions.createCapa(dupCreateCapa, async () => {});
      expect(dupCreateCapa.status).toBe(409);
      expect((dupCreateCapa.body as { error: { code: string } }).error.code).toBe('ALREADY_ESCALATED');

      const ncrAfterDupCapa = await pg.query<{ linked_capa_id: string; linked_capa_code: string }>(
        `SELECT "linked_capa_id", "linked_capa_code" FROM "qms_ncr" WHERE "id" = $1`,
        [exNcr.id],
      );
      expect(Number(ncrAfterDupCapa.rows[0]?.linked_capa_id)).toBe(escalated.capa.id);
      expect(ncrAfterDupCapa.rows[0]?.linked_capa_code).toBe(escalated.capa.capaCode);
      const capaCountForNcr = await pg.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "qms_capa" WHERE "source_ncr_id" = $1`,
        [exNcr.id],
      );
      expect(capaCountForNcr.rows[0]?.cnt).toBe(1);

      // 7. Dashboard summary reflects real open explosion-proof NCR + pending ECN CAPA
      const dashCtx1 = makeCtx({ method: 'GET', userId: 5 });
      await actions.dashboardSummary(dashCtx1, async () => {});
      expect(dashCtx1.status).toBe(200);
      const dash1 = dashCtx1.body as {
        openNcrCount: number;
        explosionProofRedCount: number;
        openCapaCount: number;
        pendingEcnCapaCount: number;
        highPriorityAlerts: unknown[];
      };
      expect(dash1.openNcrCount).toBe(1);
      expect(dash1.explosionProofRedCount).toBe(1);
      expect(dash1.openCapaCount).toBe(1);
      expect(dash1.pendingEcnCapaCount).toBe(1);
      expect(dash1.highPriorityAlerts.length).toBe(2);

      // 8. qms_admin approves explosion-proof concession with explicit dual-sign reason -> 200 + immutable audit log
      const adminDualSign = makeCtx({
        method: 'POST',
        userId: 1,
        body: {
          ncrId: exNcr.id,
          decision: 'concession',
          exDualSigned: true,
          dualSignReason: '已完成第三方防爆复测且安全裕度达标，双签核准让步',
          summary: '限定用于非防爆展示样机，禁止量产流出',
        },
      });
      await actions.submitMrbReview(adminDualSign, async () => {});
      expect(adminDualSign.status).toBe(200);
      const mrbResult = adminDualSign.body as { review: { exDualSigned: boolean }; ncr: { status: string } };
      expect(mrbResult.review.exDualSigned).toBe(true);
      expect(mrbResult.ncr.status).toBe('closed');

      // 9. CAPA -> ECN hard closure gate: update 5-Why causes & set ECN to 'reviewing', closeCapa MUST return 409
      const updateCapa1 = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: escalated.capa.id,
          currentStage: 7,
          occurrenceCause: '压铸模具冷却水路堵塞导致局部缩孔',
          escapeCause: '进料抽检比例不足未能检出微裂纹',
          permanentActions: '改造模具温控并升级来料 100% 探伤',
          effectivenessNote: '连续 3 批零不良验证通过',
          requiresEcn: true,
          linkedEcnCode: 'ECN-2026-0199',
          linkedEcnStatus: 'reviewing',
        },
      });
      await actions.updateCapa(updateCapa1, async () => {});
      expect(updateCapa1.status).toBe(200);

      const blockedClose = makeCtx({
        method: 'POST',
        userId: 3,
        body: { capaId: escalated.capa.id },
      });
      await actions.closeCapa(blockedClose, async () => {});
      expect(blockedClose.status).toBe(409);
      expect((blockedClose.body as { error: { code: string; message: string } }).error.code).toBe('ECN_NOT_RELEASED');
      expect((blockedClose.body as { error: { message: string } }).error.message).toContain('ECN');

      // 10. Once PLM ECN is released -> closeCapa succeeds (200, closed, stage 8)
      const releaseEcnCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: { id: escalated.capa.id, linkedEcnStatus: 'released' },
      });
      await actions.updateCapa(releaseEcnCtx, async () => {});
      expect(releaseEcnCtx.status).toBe(200);

      const okClose = makeCtx({
        method: 'POST',
        userId: 3,
        body: { capaId: escalated.capa.id },
      });
      await actions.closeCapa(okClose, async () => {});
      expect(okClose.status).toBe(200);
      expect((okClose.body as { item: { status: string; currentStage: number } }).item.status).toBe('closed');
      expect((okClose.body as { item: { status: string; currentStage: number } }).item.currentStage).toBe(8);

      // 11. Quantified void audit: QE cannot void (403); QA Mgr can void (200) and writes affectedQty to qms_audit_logs
      const createNormalCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '外观丝印误判复核',
          sourceStage: 'oqc',
          partCode: 'MAT-STD-002',
          defectQty: 12,
          isExplosionProof: false,
        },
      });
      await actions.createNcr(createNormalCtx, async () => {});
      const normalNcr = (createNormalCtx.body as { item: { id: number; ncrCode: string } }).item;

      const qeVoid = makeCtx({
        method: 'POST',
        userId: 3,
        body: { ncrId: normalNcr.id, reason: 'QE 尝试作废' },
      });
      await actions.voidNcr(qeVoid, async () => {});
      expect(qeVoid.status).toBe(403);

      // Server-side voidNcr MUST reject empty/whitespace/missing reason with 400 and write zero audit logs
      const auditCountBeforeInvalidVoid = (
        await pg.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "qms_audit_logs"`)
      ).rows[0]?.cnt ?? 0;

      for (const badBody of [
        { ncrId: normalNcr.id },
        { ncrId: normalNcr.id, reason: '' },
        { ncrId: normalNcr.id, reason: '   ' },
        { ncrId: normalNcr.id, reason: '误' },
      ]) {
        const badVoidCtx = makeCtx({
          method: 'POST',
          userId: 2,
          body: badBody,
        });
        await actions.voidNcr(badVoidCtx, async () => {});
        expect(badVoidCtx.status).toBe(400);
        expect((badVoidCtx.body as { error: { code: string; message: string } }).error.code).toBe('VALIDATION_ERROR');
        expect((badVoidCtx.body as { error: { message: string } }).error.message).toContain('作废原因');
      }

      const auditCountAfterInvalidVoid = (
        await pg.query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM "qms_audit_logs"`)
      ).rows[0]?.cnt ?? 0;
      expect(auditCountAfterInvalidVoid).toBe(auditCountBeforeInvalidVoid);
      const ncrStatusAfterInvalidVoid = (
        await pg.query<{ status: string; void_reason: string }>(
          `SELECT "status", "void_reason" FROM "qms_ncr" WHERE "id" = $1`,
          [normalNcr.id],
        )
      ).rows[0];
      expect(ncrStatusAfterInvalidVoid?.status).toBe('open');
      expect(ncrStatusAfterInvalidVoid?.void_reason ?? '').toBe('');

      const mgrVoid = makeCtx({
        method: 'POST',
        userId: 2,
        body: { ncrId: normalNcr.id, reason: '现场复检确认标准件合格，系仪器误报' },
      });
      await actions.voidNcr(mgrVoid, async () => {});
      expect(mgrVoid.status).toBe(200);
      expect((mgrVoid.body as { item: { status: string } }).item.status).toBe('voided');

      // 12. Verify immutable audit logs captured both Ex-concession dual-sign and quantified void
      const auditRows = await pg.query<{ event_type: string; entity_id: string; reason: string; after_json: Record<string, unknown> }>(
        `SELECT "event_type", "entity_id", "reason", "after_json" FROM "qms_audit_logs" ORDER BY "id" ASC`,
      );
      expect(auditRows.rows.some((r) => r.event_type === 'sensitive_action' && r.reason.includes('防爆安全件特采双签放行'))).toBe(true);
      expect(
        auditRows.rows.some(
          (r) =>
            r.event_type === 'sensitive_action'
            && r.entity_id === normalNcr.ncrCode
            && Number(r.after_json?.affectedQty) === 12,
        ),
      ).toBe(true);

      // 13. Search & PendingSummary adapters against real PG
      const searchHits = await searchQmsRecords(db, 'MAT-EX-900');
      expect(searchHits.length).toBeGreaterThanOrEqual(2);
      expect(searchHits.length).toBeLessThanOrEqual(10);

      const pending = await getQmsPendingSummary(db);
      expect(pending.count).toBe(0);
    } finally {
      await pg.close();
    }
  });

  it('locks qms_ncr row FOR UPDATE during MRB review so ex-proof upgrade cannot be bypassed', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const roleMap: Record<string, string[]> = {
        '1': ['qms_admin'],
        '3': ['qms_qe'],
      };
      const executedSql: string[] = [];
      let captureSql = false;
      const db = createPgliteDb(pg, roleMap, (sql) => {
        if (captureSql) executedSql.push(sql);
      });
      const actions = createQmsActions(db);

      // Create an initially non-explosion-proof NCR
      const createCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '待升级防爆标识外壳异常',
          sourceStage: 'ipqc',
          partCode: 'MAT-UPG-001',
          defectQty: 3,
          isExplosionProof: false,
        },
      });
      await actions.createNcr(createCtx, async () => {});
      expect(createCtx.status).toBe(201);
      const ncr = (createCtx.body as { item: { id: number } }).item;

      // Upgrade NCR to explosion-proof
      const upgradeCtx = makeCtx({
        method: 'POST',
        userId: 1,
        body: { id: ncr.id, isExplosionProof: true },
      });
      await actions.updateNcr(upgradeCtx, async () => {});
      expect(upgradeCtx.status).toBe(200);

      // Capture SQL statements issued during submitMrbReview
      captureSql = true;

      // QE attempts concession on the upgraded explosion-proof NCR -> MUST be rejected (403) and MUST have used FOR UPDATE
      const mrbCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          ncrId: ncr.id,
          decision: 'concession',
          summary: '尝试按普通件特采',
        },
      });
      await actions.submitMrbReview(mrbCtx, async () => {});
      expect(mrbCtx.status).toBe(403);
      expect((mrbCtx.body as { error: { code: string } }).error.code).toBe('EX_CONCESSION_FORBIDDEN');
      expect(
        executedSql.some((sql) => /SELECT \* FROM "qms_ncr" WHERE "id" = \$1 FOR UPDATE/i.test(sql)),
      ).toBe(true);

      // NCR must remain open (not closed)
      const rowAfter = (
        await pg.query<{ status: string; is_explosion_proof: boolean }>(
          `SELECT "status", "is_explosion_proof" FROM "qms_ncr" WHERE "id" = $1`,
          [ncr.id],
        )
      ).rows[0];
      expect(rowAfter?.status).toBe('open');
      expect(rowAfter?.is_explosion_proof).toBe(true);
    } finally {
      await pg.close();
    }
  });

  it('invalidates released ECN status when linkedEcnCode changes and blocks closing CAPA with unreleased ECN-B', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const db = createPgliteDb(pg, { '3': ['qms_qe'] });
      const actions = createQmsActions(db);

      // 1. Create CAPA linked to ECN-A and release ECN-A
      const createCapaCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: 'ECN 切换防绕过门控回归',
          partCode: 'MAT-ECN-001',
          occurrenceCause: '工装定位销磨损超差',
          permanentActions: '修订图纸公差并更换耐磨定位销',
          effectivenessNote: '连续 3 批尺寸 CPK >= 1.67',
          requiresEcn: true,
          linkedEcnCode: 'ECN-A',
          linkedEcnStatus: 'reviewing',
        },
      });
      await actions.createCapa(createCapaCtx, async () => {});
      expect(createCapaCtx.status).toBe(201);
      const capa = (createCapaCtx.body as { item: { id: number } }).item;

      const releaseECNA = makeCtx({
        method: 'POST',
        userId: 3,
        body: { id: capa.id, linkedEcnStatus: 'released' },
      });
      await actions.updateCapa(releaseECNA, async () => {});
      expect(releaseECNA.status).toBe(200);
      expect((releaseECNA.body as { item: { linkedEcnStatus: string } }).item.linkedEcnStatus).toBe('released');

      // 2. Switch ECN-A -> ECN-B omitting linkedEcnStatus: MUST reset to draft and block closeCapa
      const swapOmitStatus = makeCtx({
        method: 'POST',
        userId: 3,
        body: { id: capa.id, linkedEcnCode: 'ECN-B' },
      });
      await actions.updateCapa(swapOmitStatus, async () => {});
      expect(swapOmitStatus.status).toBe(200);
      expect((swapOmitStatus.body as { item: { linkedEcnCode: string; linkedEcnStatus: string } }).item).toMatchObject({
        linkedEcnCode: 'ECN-B',
        linkedEcnStatus: 'draft',
      });

      const closeBlockedB = makeCtx({ method: 'POST', userId: 3, body: { capaId: capa.id } });
      await actions.closeCapa(closeBlockedB, async () => {});
      expect(closeBlockedB.status).toBe(409);
      expect((closeBlockedB.body as { error: { code: string } }).error.code).toBe('ECN_NOT_RELEASED');

      // 3. Release ECN-B, then attempt stale-status swap ECN-B -> ECN-C while sending linkedEcnStatus='released'
      const releaseECNB = makeCtx({
        method: 'POST',
        userId: 3,
        body: { id: capa.id, linkedEcnStatus: 'released' },
      });
      await actions.updateCapa(releaseECNB, async () => {});
      expect(releaseECNB.status).toBe(200);

      const swapStaleReleased = makeCtx({
        method: 'POST',
        userId: 3,
        body: { id: capa.id, linkedEcnCode: 'ECN-C', linkedEcnStatus: 'released' },
      });
      await actions.updateCapa(swapStaleReleased, async () => {});
      expect(swapStaleReleased.status).toBe(200);
      expect((swapStaleReleased.body as { item: { linkedEcnCode: string; linkedEcnStatus: string } }).item).toMatchObject({
        linkedEcnCode: 'ECN-C',
        linkedEcnStatus: 'draft',
      });

      const closeBlockedC = makeCtx({ method: 'POST', userId: 3, body: { capaId: capa.id } });
      await actions.closeCapa(closeBlockedC, async () => {});
      expect(closeBlockedC.status).toBe(409);
      expect((closeBlockedC.body as { error: { code: string } }).error.code).toBe('ECN_NOT_RELEASED');

      // 4. Clearing linkedEcnCode while requiresEcn=true also cannot remain released or close
      const clearCode = makeCtx({
        method: 'POST',
        userId: 3,
        body: { id: capa.id, linkedEcnCode: '', linkedEcnStatus: 'released' },
      });
      await actions.updateCapa(clearCode, async () => {});
      expect(clearCode.status).toBe(200);
      expect((clearCode.body as { item: { linkedEcnCode: string; linkedEcnStatus: string } }).item).toMatchObject({
        linkedEcnCode: '',
        linkedEcnStatus: 'draft',
      });

      const closeBlockedEmpty = makeCtx({ method: 'POST', userId: 3, body: { capaId: capa.id } });
      await actions.closeCapa(closeBlockedEmpty, async () => {});
      expect(closeBlockedEmpty.status).toBe(409);
      expect((closeBlockedEmpty.body as { error: { code: string } }).error.code).toBe('ECN_NOT_RELEASED');

      // 5. Link ECN-C, then explicitly release ECN-C in a subsequent step -> closeCapa succeeds
      const linkC = makeCtx({ method: 'POST', userId: 3, body: { id: capa.id, linkedEcnCode: 'ECN-C' } });
      await actions.updateCapa(linkC, async () => {});
      expect(linkC.status).toBe(200);

      const releaseC = makeCtx({ method: 'POST', userId: 3, body: { id: capa.id, linkedEcnStatus: 'released' } });
      await actions.updateCapa(releaseC, async () => {});
      expect(releaseC.status).toBe(200);
      expect((releaseC.body as { item: { linkedEcnStatus: string } }).item.linkedEcnStatus).toBe('released');

      const closeOk = makeCtx({ method: 'POST', userId: 3, body: { capaId: capa.id } });
      await actions.closeCapa(closeOk, async () => {});
      expect(closeOk.status).toBe(200);
      expect((closeOk.body as { item: { status: string } }).item.status).toBe('closed');
    } finally {
      await pg.close();
    }
  });

  it('normalizes exDualSigned=false and clears dualSignReason for non-concession or non-explosion-proof MRB reviews', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const db = createPgliteDb(pg, { '1': ['qms_admin'], '3': ['qms_qe'] });
      const actions = createQmsActions(db);

      // 1. Create an explosion-proof NCR
      const createExCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '防爆接线盒端面划伤返工单',
          sourceStage: 'iqc',
          partCode: 'MAT-EX-777',
          defectQty: 4,
          isExplosionProof: true,
        },
      });
      await actions.createNcr(createExCtx, async () => {});
      expect(createExCtx.status).toBe(201);
      const exNcr = (createExCtx.body as { item: { id: number; ncrCode: string } }).item;

      // 2. Submit non-concession ('rework') with forged/stale exDualSigned=true & dualSignReason
      const reworkCtx = makeCtx({
        method: 'POST',
        userId: 1,
        body: {
          ncrId: exNcr.id,
          decision: 'rework',
          exDualSigned: true,
          dualSignReason: '虚假防爆双签理由 xxx',
          summary: '安排隔离返工并 100% 复检',
        },
      });
      await actions.submitMrbReview(reworkCtx, async () => {});
      expect(reworkCtx.status).toBe(200);
      const reworkBody = reworkCtx.body as {
        review: { id: number; decision: string; exDualSigned: boolean; dualSignReason: string };
      };
      expect(reworkBody.review.decision).toBe('rework');
      expect(reworkBody.review.exDualSigned).toBe(false);
      expect(reworkBody.review.dualSignReason).toBe('');

      // Verify persisted row in qms_mrb_reviews
      const persistedReview = (
        await pg.query<{ ex_dual_signed: boolean; dual_sign_reason: string; decision: string }>(
          `SELECT "decision", "ex_dual_signed", "dual_sign_reason" FROM "qms_mrb_reviews" WHERE "id" = $1`,
          [reworkBody.review.id],
        )
      ).rows[0];
      expect(persistedReview).toEqual({
        decision: 'rework',
        ex_dual_signed: false,
        dual_sign_reason: '',
      });

      // Verify persisted row in qms_audit_logs has no false exDualSigned flag or reason
      const auditRow = (
        await pg.query<{ event_type: string; reason: string; after_json: Record<string, unknown> }>(
          `SELECT "event_type", "reason", "after_json" FROM "qms_audit_logs" WHERE "entity_type" = 'qms_mrb_reviews' AND "entity_id" = $1 ORDER BY "id" DESC LIMIT 1`,
          [exNcr.ncrCode],
        )
      ).rows[0];
      expect(auditRow?.event_type).toBe('ncr_recorded');
      expect(auditRow?.after_json?.exDualSigned).toBe(false);
      expect(auditRow?.after_json?.dualSignReason).toBe('');
      expect(auditRow?.reason).not.toContain('防爆双签');

      // 3. Also verify non-explosion-proof NCR with decision='concession' forces exDualSigned=false
      const createNormalCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '普通包装件色差特采单',
          sourceStage: 'oqc',
          partCode: 'MAT-STD-777',
          defectQty: 2,
          isExplosionProof: false,
        },
      });
      await actions.createNcr(createNormalCtx, async () => {});
      expect(createNormalCtx.status).toBe(201);
      const normalNcr = (createNormalCtx.body as { item: { id: number; ncrCode: string } }).item;

      const normalConcessionCtx = makeCtx({
        method: 'POST',
        userId: 1,
        body: {
          ncrId: normalNcr.id,
          decision: 'concession',
          exDualSigned: true,
          dualSignReason: '普通件误传双签理由',
          summary: '外观轻微色差不影响使用，特采放行',
        },
      });
      await actions.submitMrbReview(normalConcessionCtx, async () => {});
      expect(normalConcessionCtx.status).toBe(200);
      const normalBody = normalConcessionCtx.body as {
        review: { id: number; exDualSigned: boolean; dualSignReason: string };
      };
      expect(normalBody.review.exDualSigned).toBe(false);
      expect(normalBody.review.dualSignReason).toBe('');

      const normalAuditRow = (
        await pg.query<{ after_json: Record<string, unknown> }>(
          `SELECT "after_json" FROM "qms_audit_logs" WHERE "entity_type" = 'qms_mrb_reviews' AND "entity_id" = $1 ORDER BY "id" DESC LIMIT 1`,
          [normalNcr.ncrCode],
        )
      ).rows[0];
      expect(normalAuditRow?.after_json?.exDualSigned).toBe(false);
      expect(normalAuditRow?.after_json?.dualSignReason).toBe('');
    } finally {
      await pg.close();
    }
  });

  it('closeCapa preserves persisted effectivenessNote and ignores stale request effectivenessNote', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const db = createPgliteDb(pg, { '1': ['qms_admin'], '3': ['qms_qe'] });
      const actions = createQmsActions(db);

      // 1. Create CAPA with initial effectivenessNote (state seen by Window A)
      const createCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '防爆壳体密封槽尺寸偏差整改',
          occurrenceCause: '数控程序补偿值未同步更新',
          permanentActions: '锁死程序版本并增加首件三坐标校验',
          effectivenessNote: 'A 窗口看到的旧验证结论',
          requiresEcn: false,
        },
      });
      await actions.createCapa(createCtx, async () => {});
      expect(createCtx.status).toBe(201);
      const capaId = (createCtx.body as { item: { id: number } }).item.id;

      // 2. Window B updates and saves a new effectivenessNote
      const updateBCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: capaId,
          effectivenessNote: 'B 窗口保存的最新连续 5 批零缺陷验证结论',
        },
      });
      await actions.updateCapa(updateBCtx, async () => {});
      expect(updateBCtx.status).toBe(200);

      // 3. Window A calls closeCapa carrying stale effectivenessNote -> MUST preserve B's saved note
      const closeACtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          capaId,
          effectivenessNote: 'A 窗口看到的旧验证结论',
        },
      });
      await actions.closeCapa(closeACtx, async () => {});
      expect(closeACtx.status).toBe(200);
      const closedItem = (closeACtx.body as { item: { status: string; effectivenessNote: string } }).item;
      expect(closedItem.status).toBe('closed');
      expect(closedItem.effectivenessNote).toBe('B 窗口保存的最新连续 5 批零缺陷验证结论');

      // Verify persisted database row still holds Window B's saved effectiveness_note
      const persistedRow = (
        await pg.query<{ status: string; effectiveness_note: string }>(
          `SELECT "status", "effectiveness_note" FROM "qms_capa" WHERE "id" = $1`,
          [capaId],
        )
      ).rows[0];
      expect(persistedRow).toEqual({
        status: 'closed',
        effectiveness_note: 'B 窗口保存的最新连续 5 批零缺陷验证结论',
      });

      // 4. Also verify closeCapa cannot bypass CAPA_INCOMPLETE by injecting effectivenessNote when DB value is empty
      const createEmptyCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '尚未完成验证结论的 CAPA',
          occurrenceCause: '夹具定位销松动',
          permanentActions: '增加每日点检与防松胶固定',
          effectivenessNote: '',
          requiresEcn: false,
        },
      });
      await actions.createCapa(createEmptyCtx, async () => {});
      expect(createEmptyCtx.status).toBe(201);
      const emptyCapaId = (createEmptyCtx.body as { item: { id: number } }).item.id;

      const closeBypassCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          capaId: emptyCapaId,
          effectivenessNote: '未保存的绕过结论',
        },
      });
      await actions.closeCapa(closeBypassCtx, async () => {});
      expect(closeBypassCtx.status).toBe(400);
      expect((closeBypassCtx.body as { error: { code: string } }).error.code).toBe('CAPA_INCOMPLETE');
    } finally {
      await pg.close();
    }
  });

  it('enforces optimistic locking (rowVersion / expectedVersion -> 409 VERSION_CONFLICT) on CAPA and NCR to prevent cross-window overwrites', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const db = createPgliteDb(pg, { '1': ['qms_admin'], '2': ['qms_qa_mgr'], '3': ['qms_qe'] });
      const actions = createQmsActions(db);

      // 1. Create CAPA with requiresEcn=false -> initial rowVersion MUST be 1
      const createCapaCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '隔爆腔体加工尺寸漂移整改',
          occurrenceCause: '刀具磨损补偿不及时',
          permanentActions: '增加每 20 件首件尺寸抽检',
          effectivenessNote: '连续 3 批尺寸均在公差范围内',
          requiresEcn: false,
        },
      });
      await actions.createCapa(createCapaCtx, async () => {});
      expect(createCapaCtx.status).toBe(201);
      const createdCapa = (createCapaCtx.body as { item: { id: number; rowVersion: number; requiresEcn: boolean } }).item;
      expect(createdCapa.requiresEcn).toBe(false);
      expect(createdCapa.rowVersion).toBe(1);

      // 2. Window B enables ECN and saves unreleased ECN code with expectedVersion=1 -> succeeds, rowVersion becomes 2
      const windowBCapaCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: createdCapa.id,
          expectedVersion: 1,
          requiresEcn: true,
          linkedEcnCode: 'ECN-2026-0999',
          linkedEcnStatus: 'reviewing',
        },
      });
      await actions.updateCapa(windowBCapaCtx, async () => {});
      expect(windowBCapaCtx.status).toBe(200);
      const updatedByB = (
        windowBCapaCtx.body as {
          item: { rowVersion: number; requiresEcn: boolean; linkedEcnCode: string; linkedEcnStatus: string };
        }
      ).item;
      expect(updatedByB.rowVersion).toBe(2);
      expect(updatedByB.requiresEcn).toBe(true);
      expect(updatedByB.linkedEcnCode).toBe('ECN-2026-0999');
      expect(updatedByB.linkedEcnStatus).toBe('reviewing');

      // 3. Window A holds stale expectedVersion=1 and submits updateCapa with permanentActions (and stale requiresEcn=false)
      // MUST return 409 VERSION_CONFLICT and NEVER overwrite Window B's ECN fields
      const windowACapaCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: createdCapa.id,
          expectedVersion: 1,
          permanentActions: '窗口 A 修改的永久整改措施',
          requiresEcn: false,
          linkedEcnCode: '',
          linkedEcnStatus: 'none',
        },
      });
      await actions.updateCapa(windowACapaCtx, async () => {});
      expect(windowACapaCtx.status).toBe(409);
      const conflictErr = (windowACapaCtx.body as { error: { code: string; message: string } }).error;
      expect(conflictErr.code).toBe('VERSION_CONFLICT');
      expect(conflictErr.message).toContain('该单据已被其他窗口或同事更新');

      // Verify DB still intact with Window B's ECN fields and row_version=2
      const capaRowAfterConflict = (
        await pg.query<{
          requires_ecn: boolean;
          linked_ecn_code: string;
          linked_ecn_status: string;
          permanent_actions: string;
          row_version: number;
        }>(
          `SELECT "requires_ecn", "linked_ecn_code", "linked_ecn_status", "permanent_actions", "row_version" FROM "qms_capa" WHERE "id" = $1`,
          [createdCapa.id],
        )
      ).rows[0];
      expect(capaRowAfterConflict).toEqual({
        requires_ecn: true,
        linked_ecn_code: 'ECN-2026-0999',
        linked_ecn_status: 'reviewing',
        permanent_actions: '增加每 20 件首件尺寸抽检',
        row_version: 2,
      });

      // 4. Stale closeCapa (expectedVersion=1) -> 409 VERSION_CONFLICT
      const staleCloseCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: { capaId: createdCapa.id, expectedVersion: 1 },
      });
      await actions.closeCapa(staleCloseCtx, async () => {});
      expect(staleCloseCtx.status).toBe(409);
      expect((staleCloseCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // 5. Subsequent closeCapa with current expectedVersion=2 is STILL strictly blocked by ECN gate (409 ECN_NOT_RELEASED)
      const gatedCloseCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: { capaId: createdCapa.id, expectedVersion: 2 },
      });
      await actions.closeCapa(gatedCloseCtx, async () => {});
      expect(gatedCloseCtx.status).toBe(409);
      expect((gatedCloseCtx.body as { error: { code: string } }).error.code).toBe('ECN_NOT_RELEASED');

      // 6. Test NCR optimistic locking: updateNcr, submitMrbReview, voidNcr with stale expectedVersion -> 409 VERSION_CONFLICT
      const createNcrCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          title: '防爆外壳涂装针孔',
          sourceStage: 'ipqc',
          partCode: 'MAT-EX-777',
          defectQty: 3,
          isExplosionProof: false,
          quarantineLocation: '隔离区 B-01',
        },
      });
      await actions.createNcr(createNcrCtx, async () => {});
      expect(createNcrCtx.status).toBe(201);
      const createdNcr = (createNcrCtx.body as { item: { id: number; rowVersion: number } }).item;
      expect(createdNcr.rowVersion).toBe(1);

      // Window B upgrades NCR to explosion-proof with expectedVersion=1 -> rowVersion becomes 2
      const windowBNcrCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: createdNcr.id,
          expectedVersion: 1,
          isExplosionProof: true,
          quarantineLocation: '防爆红牌区 R-09',
        },
      });
      await actions.updateNcr(windowBNcrCtx, async () => {});
      expect(windowBNcrCtx.status).toBe(200);
      expect((windowBNcrCtx.body as { item: { rowVersion: number; isExplosionProof: boolean } }).item.rowVersion).toBe(2);

      // Window A submits stale updateNcr with expectedVersion=1 -> 409 VERSION_CONFLICT
      const windowANcrCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          id: createdNcr.id,
          expectedVersion: 1,
          quarantineLocation: '普通隔离区 C-01',
        },
      });
      await actions.updateNcr(windowANcrCtx, async () => {});
      expect(windowANcrCtx.status).toBe(409);
      expect((windowANcrCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // Stale submitMrbReview with expectedVersion=1 -> 409 VERSION_CONFLICT
      const staleMrbCtx = makeCtx({
        method: 'POST',
        userId: 3,
        body: {
          ncrId: createdNcr.id,
          expectedVersion: 1,
          decision: 'rework',
          summary: '旧版本 MRB 提交',
        },
      });
      await actions.submitMrbReview(staleMrbCtx, async () => {});
      expect(staleMrbCtx.status).toBe(409);
      expect((staleMrbCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // Stale voidNcr with expectedVersion=1 -> 409 VERSION_CONFLICT
      const staleVoidCtx = makeCtx({
        method: 'POST',
        userId: 2,
        body: {
          ncrId: createdNcr.id,
          expectedVersion: 1,
          reason: '旧版本作废请求',
        },
      });
      await actions.voidNcr(staleVoidCtx, async () => {});
      expect(staleVoidCtx.status).toBe(409);
      expect((staleVoidCtx.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

      // Confirm Window B's explosion-proof flag & location are preserved in DB
      const ncrRowAfterConflict = (
        await pg.query<{ is_explosion_proof: boolean; quarantine_location: string; row_version: number }>(
          `SELECT "is_explosion_proof", "quarantine_location", "row_version" FROM "qms_ncr" WHERE "id" = $1`,
          [createdNcr.id],
        )
      ).rows[0];
      expect(ncrRowAfterConflict).toEqual({
        is_explosion_proof: true,
        quarantine_location: '防爆红牌区 R-09',
        row_version: 2,
      });
    } finally {
      await pg.close();
    }
  });

  it('derives reviewerName and ownerName strictly from trusted actor and ignores client-forged names across MRB/NCR/CAPA writes and audit logs', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const db = createPgliteDb(pg, {
        '42': ['qms_qe'],
        '43': ['qms_qa_mgr'],
      });
      const actions = createQmsActions(db);

      // 1. createNcr with forged ownerName -> must persist trusted actor 'QE-Real'
      const createNcrCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          title: 'MRB 签署身份防伪造回归测试单',
          sourceStage: 'iqc',
          partCode: 'MAT-SIGN-042',
          defectQty: 3,
          isExplosionProof: false,
          ownerName: 'Fake-Director',
        },
      });
      await actions.createNcr(createNcrCtx, async () => {});
      expect(createNcrCtx.status).toBe(201);
      const ncr = (createNcrCtx.body as { item: { id: number; ncrCode: string; ownerName: string; ownerUserId: string } }).item;
      expect(ncr.ownerUserId).toBe('42');
      expect(ncr.ownerName).toBe('QE-Real');

      // 2. updateNcr with forged ownerName -> must keep persisted owner_name 'QE-Real'
      const updateNcrCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          id: ncr.id,
          quarantineLocation: '隔离区 Z-01',
          ownerName: 'Fake-Director',
        },
      });
      await actions.updateNcr(updateNcrCtx, async () => {});
      expect(updateNcrCtx.status).toBe(200);
      expect((updateNcrCtx.body as { item: { ownerName: string } }).item.ownerName).toBe('QE-Real');

      // 3. submitMrbReview with forged reviewerName='Fake-Director' -> must persist 'QE-Real' in both qms_mrb_reviews and qms_audit_logs
      const mrbCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          ncrId: ncr.id,
          decision: 'rework',
          summary: '安排返工并 100% 复测',
          reviewerName: 'Fake-Director',
        },
      });
      await actions.submitMrbReview(mrbCtx, async () => {});
      expect(mrbCtx.status).toBe(200);
      const mrbBody = mrbCtx.body as { review: { id: number; reviewerUserId: string; reviewerName: string } };
      expect(mrbBody.review.reviewerUserId).toBe('42');
      expect(mrbBody.review.reviewerName).toBe('QE-Real');

      const persistedReview = (
        await pg.query<{ reviewer_user_id: string; reviewer_name: string }>(
          `SELECT "reviewer_user_id", "reviewer_name" FROM "qms_mrb_reviews" WHERE "id" = $1`,
          [mrbBody.review.id],
        )
      ).rows[0];
      expect(String(persistedReview?.reviewer_user_id)).toBe('42');
      expect(persistedReview?.reviewer_name).toBe('QE-Real');

      const mrbAuditRow = (
        await pg.query<{ actor_user_id: string; after_json: Record<string, unknown>; reason: string }>(
          `SELECT "actor_user_id", "after_json", "reason"
           FROM "qms_audit_logs"
           WHERE "entity_type" = 'qms_mrb_reviews' AND "entity_id" = $1
           ORDER BY "id" DESC LIMIT 1`,
          [ncr.ncrCode],
        )
      ).rows[0];
      expect(String(mrbAuditRow?.actor_user_id)).toBe('42');
      expect(mrbAuditRow?.after_json?.reviewerName).toBe('QE-Real');
      expect(mrbAuditRow?.after_json?.reviewerUserId).toBe('42');
      expect(JSON.stringify(mrbAuditRow)).not.toContain('Fake-Director');

      // 4. createCapa & updateCapa with forged ownerName -> must persist 'QE-Real'
      const createCapaCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          title: 'CAPA 责任人防伪造回归测试单',
          partCode: 'MAT-SIGN-042',
          ownerName: 'Fake-Director',
        },
      });
      await actions.createCapa(createCapaCtx, async () => {});
      expect(createCapaCtx.status).toBe(201);
      const capa = (createCapaCtx.body as { item: { id: number; ownerName: string } }).item;
      expect(capa.ownerName).toBe('QE-Real');

      const updateCapaCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          id: capa.id,
          occurrenceCause: '夹具磨损',
          ownerName: 'Fake-Director',
        },
      });
      await actions.updateCapa(updateCapaCtx, async () => {});
      expect(updateCapaCtx.status).toBe(200);
      expect((updateCapaCtx.body as { item: { ownerName: string } }).item.ownerName).toBe('QE-Real');

      // 5. Fallback identity when currentUser has no displayName/username: derives '用户#43', never 'Fake-Director'
      const fallbackMrbCtx = makeCtx({
        method: 'POST',
        userId: 43,
        body: {
          ncrId: ncr.id,
          decision: 'scrap',
          summary: '复测不合格，执行报废隔离',
          reviewerName: 'Fake-Director',
        },
      });
      await actions.submitMrbReview(fallbackMrbCtx, async () => {});
      expect(fallbackMrbCtx.status).toBe(200);
      const fallbackReview = (fallbackMrbCtx.body as { review: { reviewerUserId: string; reviewerName: string } }).review;
      expect(fallbackReview.reviewerUserId).toBe('43');
      expect(fallbackReview.reviewerName).toBe('用户#43');

      // 6. Verify ZERO rows in qms_ncr, qms_mrb_reviews, qms_capa, or qms_audit_logs contain 'Fake-Director'
      const allAuditRows = await pg.query(`SELECT "actor_role_label", "before_json", "after_json", "reason" FROM "qms_audit_logs"`);
      expect(JSON.stringify(allAuditRows.rows)).not.toContain('Fake-Director');
      const allMrbRows = await pg.query(`SELECT "reviewer_name", "summary" FROM "qms_mrb_reviews"`);
      expect(JSON.stringify(allMrbRows.rows)).not.toContain('Fake-Director');
    } finally {
      await pg.close();
    }
  });

  it('preserves 18-digit numeric partCode and lotNo verbatim across NCR/CAPA create, update, and audit logs without PII redaction corruption', async () => {
    const pg = new PGlite();
    try {
      for (const stmt of buildAllQmsDdlStatements()) {
        await pg.exec(stmt);
      }

      const db = createPgliteDb(pg, { '42': ['qms_qe'] });
      const actions = createQmsActions(db);
      const partCode1 = `${'0'.repeat(17)}1`;
      const partCode2 = `${'0'.repeat(17)}2`;
      const partCode3 = `${'0'.repeat(17)}3`;
      const partCode4 = `${'0'.repeat(17)}4`;
      const partCode5 = `${'0'.repeat(17)}5`;
      const lotNo1 = `20261219${'0'.repeat(9)}1`;
      const lotNo2 = `20261219${'0'.repeat(9)}2`;
      const lotNo3 = `20261219${'0'.repeat(9)}3`;
      const lotNo4 = `20261219${'0'.repeat(9)}4`;
      const lotNo5 = `20261219${'0'.repeat(9)}5`;
      const ecnCode1 = `20261219${'0'.repeat(8)}99`;
      const ecnCode2 = `20261219${'0'.repeat(7)}100`;

      // 1. Create two NCRs with distinct 18-digit material codes and 18-digit lot numbers
      const ncr1Ctx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          title: '18位物料编码防误脱敏单1',
          sourceStage: 'iqc',
          partCode: partCode1,
          lotNo: lotNo1,
          defectQty: 3,
          description: '联系人 test@example.com 反馈表面划伤',
        },
      });
      await actions.createNcr(ncr1Ctx, async () => {});
      expect(ncr1Ctx.status).toBe(201);
      const ncr1 = (ncr1Ctx.body as { item: { id: number; ncrCode: string; partCode: string; lotNo: string; description: string } }).item;
      expect(ncr1.partCode).toBe(partCode1);
      expect(ncr1.lotNo).toBe(lotNo1);
      expect(ncr1.description).toContain('[已脱敏邮箱]');

      const ncr2Ctx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          title: '18位物料编码防误脱敏单2',
          sourceStage: 'ipqc',
          partCode: partCode2,
          lotNo: lotNo2,
          defectQty: 5,
        },
      });
      await actions.createNcr(ncr2Ctx, async () => {});
      expect(ncr2Ctx.status).toBe(201);
      const ncr2 = (ncr2Ctx.body as { item: { id: number; ncrCode: string; partCode: string; lotNo: string } }).item;
      expect(ncr2.partCode).toBe(partCode2);
      expect(ncr2.lotNo).toBe(lotNo2);
      expect(ncr1.partCode).not.toBe(ncr2.partCode);

      // Verify persisted rows in qms_ncr and qms_audit_logs
      const ncrDbRows = (
        await pg.query<{ id: number; part_code: string; lot_no: string }>(
          `SELECT "id", "part_code", "lot_no" FROM "qms_ncr" ORDER BY "id" ASC`,
        )
      ).rows;
      expect(ncrDbRows).toEqual([
        { id: ncr1.id, part_code: partCode1, lot_no: lotNo1 },
        { id: ncr2.id, part_code: partCode2, lot_no: lotNo2 },
      ]);

      const ncrAuditRows = (
        await pg.query<{ entity_id: string; after_json: Record<string, unknown> }>(
          `SELECT "entity_id", "after_json" FROM "qms_audit_logs" WHERE "entity_type" = 'qms_ncr' ORDER BY "id" ASC`,
        )
      ).rows;
      expect(ncrAuditRows[0]?.after_json?.partCode).toBe(partCode1);
      expect(ncrAuditRows[1]?.after_json?.partCode).toBe(partCode2);

      // 2. Update NCR partCode & lotNo with new 18-digit numeric codes
      const updateNcrCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          id: ncr1.id,
          partCode: partCode3,
          lotNo: lotNo3,
        },
      });
      await actions.updateNcr(updateNcrCtx, async () => {});
      expect(updateNcrCtx.status).toBe(200);
      const updatedNcr = (updateNcrCtx.body as { item: { partCode: string; lotNo: string } }).item;
      expect(updatedNcr.partCode).toBe(partCode3);
      expect(updatedNcr.lotNo).toBe(lotNo3);

      // 3. Create & update CAPA with 18-digit partCode, lotNo, and linkedEcnCode
      const createCapaCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          title: 'CAPA 18位物料编码防误脱敏单',
          partCode: partCode4,
          lotNo: lotNo4,
          requiresEcn: true,
          linkedEcnCode: ecnCode1,
        },
      });
      await actions.createCapa(createCapaCtx, async () => {});
      expect(createCapaCtx.status).toBe(201);
      const capa = (
        createCapaCtx.body as { item: { id: number; partCode: string; lotNo: string; linkedEcnCode: string } }
      ).item;
      expect(capa.partCode).toBe(partCode4);
      expect(capa.lotNo).toBe(lotNo4);
      expect(capa.linkedEcnCode).toBe(ecnCode1);

      const updateCapaCtx = makeCtx({
        method: 'POST',
        userId: 42,
        displayName: 'QE-Real',
        body: {
          id: capa.id,
          partCode: partCode5,
          lotNo: lotNo5,
          requiresEcn: true,
          linkedEcnCode: ecnCode2,
        },
      });
      await actions.updateCapa(updateCapaCtx, async () => {});
      expect(updateCapaCtx.status).toBe(200);
      const updatedCapa = (
        updateCapaCtx.body as { item: { partCode: string; lotNo: string; linkedEcnCode: string } }
      ).item;
      expect(updatedCapa.partCode).toBe(partCode5);
      expect(updatedCapa.lotNo).toBe(lotNo5);
      expect(updatedCapa.linkedEcnCode).toBe(ecnCode2);

      const capaDbRow = (
        await pg.query<{ part_code: string; lot_no: string; linked_ecn_code: string }>(
          `SELECT "part_code", "lot_no", "linked_ecn_code" FROM "qms_capa" WHERE "id" = $1`,
          [capa.id],
        )
      ).rows[0];
      expect(capaDbRow).toEqual({
        part_code: partCode5,
        lot_no: lotNo5,
        linked_ecn_code: ecnCode2,
      });
    } finally {
      await pg.close();
    }
  });
});
