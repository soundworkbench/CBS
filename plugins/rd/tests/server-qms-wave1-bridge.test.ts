import { describe, expect, it, vi } from 'vitest';
import {
  PluginRdServer,
  RD_PLM_DOC_RELEASED_EVENT,
  type PlmDocReleasedEventPayload,
  type PolicyGateInput,
} from '../src/server/index';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/server', () => ({
  Plugin: class {
    db: unknown;
    constructor(public app: { db: unknown }) {
      this.db = app.db;
    }
  },
}));
vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const qmsQe = { id: '201', nickname: 'QMS工程师', roles: ['qms_qe'] };
const qmsViewer = { id: '202', nickname: 'QMS只读', roles: ['qms_viewer'] };
const qmsDocCtrl = { id: '203', nickname: 'QMS文控', roles: ['qms_doc_ctrl'] };
const plmAdmin = { id: '204', nickname: 'PLM管理员', roles: ['plm_admin'] };
const noRoleUser = { id: '205', nickname: '无权限用户', roles: ['unknown_role'] };

async function createBridgeFixture() {
  const db = createWiringMockDb();
  const baseApp = createWiringMockApp(db);
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const listeners = new Map<string, Array<(payload: unknown) => Promise<void> | void>>();

  const app = {
    ...baseApp,
    on(event: string, fn: (payload: unknown) => Promise<void> | void) {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    async emitAsync(event: string, payload: unknown) {
      emitted.push({ event, payload });
      for (const fn of listeners.get(event) ?? []) {
        await fn(payload);
      }
    },
  };

  const plugin = new PluginRdServer(app as any);
  await plugin.load();

  db._rolesUsers.push(
    { userId: qmsQe.id, roleName: 'qms_qe' },
    { userId: qmsViewer.id, roleName: 'qms_viewer' },
    { userId: qmsDocCtrl.id, roleName: 'qms_doc_ctrl' },
    { userId: plmAdmin.id, roleName: 'plm_admin' },
    { userId: noRoleUser.id, roleName: 'unknown_role' },
  );

  return { db, app, plugin, emitted };
}

describe('QMS Wave 1 Bridge: qmsCapaCreateEcr', () => {
  it('creates an ECR idempotently via createEcr and records audit logs', async () => {
    const { db, app } = await createBridgeFixture();

    const first = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsQe,
      body: {
        capaCode: 'CAPA-2026-001',
        title: '电源模块过温整改',
        targetMaterials: ['MAT-1001'],
        sourceNcrCode: 'NCR-2026-009',
        rootCause: '散热片导热垫厚度不足',
        capaAction: '更换 1.5mm 高导热硅胶垫并更新 BOM',
      },
    });

    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      ok: true,
      idempotent: false,
      created: true,
      capaCode: 'CAPA-2026-001',
      idempotencyKey: 'CAPA-2026-001',
      linkedQualityIssueNo: null,
    });
    expect(first.body.ecr.ecrNo).toMatch(/^ECR-\d{4}-\d{4}$/);
    expect(first.body.ecr.status).toBe('evaluating');
    expect(first.body.ecr.targetMaterials).toEqual(['MAT-1001']);
    expect(first.body.ecr.externalTableKey).toBe('qms_capa');
    expect(first.body.ecr.externalRecordId).toBe('CAPA-2026-001');

    const accessAudits = db._tables.get('rd_access_audit_logs') ?? [];
    expect(accessAudits.some((a) => a.target_identifier === 'qmsCapaCreateEcr')).toBe(true);
    const workboxAudits = db._tables.get('rd_workbox_audit_logs') ?? [];
    expect(workboxAudits.some((a) => a.action === 'plmEcrCreate')).toBe(true);

    // Idempotent replay with same capaCode returns 200 and exact same ECR without duplicate
    const replay = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsQe,
      body: {
        capaCode: 'CAPA-2026-001',
        title: '电源模块过温整改',
        targetMaterials: ['MAT-1001'],
      },
    });
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      ok: true,
      idempotent: true,
      created: false,
      capaCode: 'CAPA-2026-001',
      idempotencyKey: 'CAPA-2026-001',
    });
    expect(replay.body.ecr.ecrNo).toBe(first.body.ecr.ecrNo);
    expect((db._tables.get('rd_plm_ecrs') ?? []).length).toBe(1);
  });

  it('reuses plmQualityToEcr when qualityIssueNo is provided and stays idempotent', async () => {
    const { db, app } = await createBridgeFixture();
    db._tables.set('rd_plm_quality_issues', [
      {
        id: 1,
        issue_no: 'QI-2026-010',
        title: '外壳防水胶圈渗水',
        material: 'MAT-2002',
        stage: 'IQC',
        severity: '严重',
        status: 'open',
        root_cause: '胶圈压缩率偏低',
        capa_action: '更改沟槽深度设计',
        linked_ecr_no: null,
      },
    ]);

    const first = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsQe,
      body: {
        capaCode: 'CAPA-2026-010',
        qualityIssueNo: 'QI-2026-010',
      },
    });
    expect(first.status).toBe(201);
    expect(first.body.created).toBe(true);
    expect(first.body.linkedQualityIssueNo).toBe('QI-2026-010');
    expect(first.body.ecr.targetMaterials).toEqual(['MAT-2002']);

    const qiRow = (db._tables.get('rd_plm_quality_issues') ?? [])[0];
    expect(qiRow?.linked_ecr_no).toBe(first.body.ecr.ecrNo);
    expect(qiRow?.status).toBe('capa_pending');

    const replay = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsQe,
      body: {
        capaCode: 'CAPA-2026-010',
        qualityIssueNo: 'QI-2026-010',
      },
    });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotent).toBe(true);
    expect(replay.body.ecr.ecrNo).toBe(first.body.ecr.ecrNo);
  });

  it('enforces policy gate before writing and denies with 422 without opening a transaction', async () => {
    const { db, app, plugin } = await createBridgeFixture();
    const evaluator = vi.fn((input: PolicyGateInput) => {
      if (input.actionType === 'rd.qms.capa_create_ecr' && input.payload.capaCode === 'CAPA-DENY-1') {
        return {
          passed: false,
          violatedRules: ['QMS_CAPA_NEEDS_MRB_APPROVAL'],
          proofHash: 'proof-deny-capa',
          summary: 'CAPA 尚未完成 MRB 审批',
        };
      }
      return { passed: true, violatedRules: [], proofHash: 'proof-allow-capa' };
    });
    plugin.registerPolicyGate(evaluator);

    const denied = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsQe,
      body: {
        capaCode: 'CAPA-DENY-1',
        title: '未审批变更',
        targetMaterials: ['MAT-3001'],
      },
    });
    expect(denied.status).toBe(422);
    expect(denied.body).toMatchObject({
      code: 'POLICY_GATE_DENIED',
      violatedRules: ['QMS_CAPA_NEEDS_MRB_APPROVAL'],
      proofHash: 'proof-deny-capa',
    });
    expect(db._getTxCount()).toBe(0);
    expect((db._tables.get('rd_plm_ecrs') ?? []).length).toBe(0);

    const allowed = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsQe,
      body: {
        capaCode: 'CAPA-ALLOW-1',
        title: '已审批变更',
        targetMaterials: ['MAT-3001'],
      },
    });
    expect(allowed.status).toBe(201);
    expect((db._tables.get('rd_plm_ecrs') ?? []).length).toBe(1);
  });

  it('enforces authentication and role checks (401 anonymous, 403 viewer)', async () => {
    const { app } = await createBridgeFixture();

    const anon = await app.invokeAction('qmsCapaCreateEcr', {
      user: null,
      body: { capaCode: 'CAPA-1', title: 'Test', targetMaterials: ['MAT-1'] },
    });
    expect(anon.status).toBe(401);

    const viewer = await app.invokeAction('qmsCapaCreateEcr', {
      user: qmsViewer,
      body: { capaCode: 'CAPA-1', title: 'Test', targetMaterials: ['MAT-1'] },
    });
    expect(viewer.status).toBe(403);
  });
});

describe('QMS Wave 1 Bridge: rd.plm.docReleased & plmDocReleasesSince', () => {
  it('emits rd.plm.docReleased on vault file release and tolerates listener errors', async () => {
    const { db, app, emitted } = await createBridgeFixture();
    db._tables.set('rd_plm_files', [
      {
        id: 10,
        file_id: 'VF-1001',
        doc_master_id: 'DOC-VF-1001',
        sap_code: 'MAT-5001',
        file_name: 'housing-revA.pdf',
        file_category: 'pdf_2d',
        version: 'A.1',
        major_rev: 'A',
        minor_iter: 1,
        lifecycle: 'WIP',
        is_latest: true,
        sha256: 'abc123',
        storage_key: 'seed/housing-revA.pdf',
        uploaded_by: '工程师甲',
        uploaded_by_user_id: '999',
        uploaded_at: new Date('2026-12-10T08:00:00.000Z'),
      },
    ]);

    const received: PlmDocReleasedEventPayload[] = [];
    app.on(RD_PLM_DOC_RELEASED_EVENT, (payload) => {
      received.push(payload as PlmDocReleasedEventPayload);
    });
    app.on(RD_PLM_DOC_RELEASED_EVENT, () => {
      throw new Error('downstream listener error must not fail release');
    });

    const releaseRes = await app.invokeAction('plmVaultRelease', {
      user: plmAdmin,
      body: { fileId: 'VF-1001', action: 'release', note: 'ECN 审核通过' },
    });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.file.lifecycle).toBe('已发布');
    expect(emitted.some((e) => e.event === RD_PLM_DOC_RELEASED_EVENT)).toBe(true);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      eventType: 'rd.plm.docReleased',
      fileId: 'VF-1001',
      docMasterId: 'DOC-VF-1001',
      sapCode: 'MAT-5001',
      fileName: 'housing-revA.pdf',
      version: 'A.1',
      lifecycle: '已发布',
      source: 'vault_release',
    });

    // Obsolete transition must NOT emit rd.plm.docReleased
    const beforeCount = received.length;
    const obsRes = await app.invokeAction('plmVaultRelease', {
      user: plmAdmin,
      body: { fileId: 'VF-1001', action: 'obsolete' },
    });
    expect(obsRes.status).toBe(200);
    expect(received).toHaveLength(beforeCount);
  });

  it('supports plmDocReleasesSince filtering, deterministic ordering, cursor pagination, and RBAC', async () => {
    const { db, app } = await createBridgeFixture();
    db._tables.set('rd_plm_files', [
      {
        id: 1,
        file_id: 'VF-OLD',
        doc_master_id: 'DOC-OLD',
        sap_code: 'MAT-A',
        file_name: 'old.pdf',
        file_category: 'pdf_2d',
        version: 'A.1',
        major_rev: 'A',
        minor_iter: 1,
        lifecycle: '已发布',
        is_latest: true,
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
      },
      {
        id: 2,
        file_id: 'VF-WIP',
        doc_master_id: 'DOC-WIP',
        sap_code: 'MAT-A',
        file_name: 'wip.pdf',
        file_category: 'pdf_2d',
        version: 'A.1',
        major_rev: 'A',
        minor_iter: 1,
        lifecycle: 'WIP',
        is_latest: true,
        updatedAt: new Date('2026-12-15T00:00:00.000Z'),
      },
      {
        id: 3,
        file_id: 'VF-NEW-2',
        doc_master_id: 'DOC-NEW-2',
        sap_code: 'MAT-B',
        file_name: 'spec-b.pdf',
        file_category: 'spec',
        version: 'B.1',
        major_rev: 'B',
        minor_iter: 1,
        lifecycle: '已发布',
        is_latest: true,
        updatedAt: new Date('2026-12-15T10:00:00.000Z'),
      },
      {
        id: 4,
        file_id: 'VF-NEW-1',
        doc_master_id: 'DOC-NEW-1',
        sap_code: 'MAT-A',
        file_name: 'drawing-a.pdf',
        file_category: 'pdf_2d',
        version: 'A.2',
        major_rev: 'A',
        minor_iter: 2,
        lifecycle: '已发布',
        is_latest: true,
        updatedAt: new Date('2026-12-15T10:00:00.000Z'),
      },
    ]);

    // First page with limit=1
    const page1 = await app.invokeAction('plmDocReleasesSince', {
      user: qmsDocCtrl,
      query: { since: '2026-12-10T00:00:00.000Z', limit: '1' },
    });
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(2);
    expect(page1.body.count).toBe(1);
    expect(page1.body.hasMore).toBe(true);
    expect(page1.body.items[0].fileId).toBe('VF-NEW-1');
    expect(page1.body.nextCursor).toBe('2026-12-15T10:00:00.000Z|VF-NEW-1');

    // Second page using cursor
    const page2 = await app.invokeAction('plmDocReleasesSince', {
      user: qmsDocCtrl,
      query: {
        since: '2026-12-10T00:00:00.000Z',
        cursor: page1.body.nextCursor,
        limit: '1',
      },
    });
    expect(page2.status).toBe(200);
    expect(page2.body.count).toBe(1);
    expect(page2.body.hasMore).toBe(false);
    expect(page2.body.items[0].fileId).toBe('VF-NEW-2');

    // Invalid since -> 400
    const badSince = await app.invokeAction('plmDocReleasesSince', {
      user: qmsDocCtrl,
      query: { since: 'not-a-date' },
    });
    expect(badSince.status).toBe(400);

    // Unauthorized role -> 403
    const forbidden = await app.invokeAction('plmDocReleasesSince', {
      user: noRoleUser,
      query: {},
    });
    expect(forbidden.status).toBe(403);
  });
});

describe('QMS Wave 1 Bridge: qmsPartSafetyProfile', () => {
  it('reuses ex-guard-evaluator for normal parts, explicit locks, compliance tags, certs, and BOM ancestors', async () => {
    const { db, app } = await createBridgeFixture();
    db._tables.set('rd_plm_parts', [
      { id: 1, sap_code: 'MAT-NORMAL', name: '普通螺栓', compliance_tags_json: [] },
      { id: 2, sap_code: 'MAT-LOCKED', name: '防爆本安电阻', compliance_tags_json: ['Ex'] },
      { id: 3, sap_code: 'MAT-CHILD', name: '普通电容', compliance_tags_json: [] },
      { id: 4, sap_code: 'FERT-EX-900', name: 'ATEX 防爆气体检测仪整机', compliance_tags_json: ['ATEX'] },
    ]);
    db._tables.set('rd_plm_ex_guard_locks', [
      {
        id: 11,
        part_sap_code: 'MAT-LOCKED',
        parent_sap_code: null,
        guard_type: 'ex_proof_cdf',
        cert_no: 'ATEX-2026-888',
        allow_substitute_with_ecr: true,
        reason: 'CDF 关键防爆限流元件',
        status: 'locked',
      },
    ]);
    db._tables.set('rd_plm_compliance_certs', [
      {
        id: 21,
        material: 'MAT-LOCKED',
        cert_no: 'ATEX-2026-888',
        cert_type: 'ATEX 防爆认证',
        status: 'valid',
        safety_critical: true,
        expiry_date: '2028-12-31',
      },
    ]);
    db._tables.set('rd_plm_bom_rows', [
      { id: 31, parent_material: 'FERT-EX-900', child_material: 'MAT-CHILD' },
    ]);
    db._tables.set('rd_plm_ecrs', [
      {
        id: 41,
        ecr_no: 'ECR-2026-0099',
        status: 'approved',
        target_materials_json: ['MAT-LOCKED'],
        affected_products_json: [],
      },
    ]);

    // 1. Normal part
    const normal = await app.invokeAction('qmsPartSafetyProfile', {
      user: qmsViewer,
      query: { sapCode: 'MAT-NORMAL' },
    });
    expect(normal.status).toBe(200);
    expect(normal.body).toMatchObject({
      ok: true,
      sapCode: 'MAT-NORMAL',
      partFound: true,
      isExProof: false,
      isSafetyCritical: false,
      guardBlocked: false,
      guardTriggered: false,
      guardSource: 'none',
    });

    // 2. Explicitly locked Ex part without ECR -> blocked
    const locked = await app.invokeAction('qmsPartSafetyProfile', {
      user: qmsQe,
      query: { sapCode: 'MAT-LOCKED' },
    });
    expect(locked.status).toBe(200);
    expect(locked.body).toMatchObject({
      ok: true,
      sapCode: 'MAT-LOCKED',
      isExProof: true,
      isSafetyCritical: true,
      guardBlocked: true,
      guardTriggered: true,
      guardSource: 'explicit_lock',
      certNo: 'ATEX-2026-888',
      matchedLockIds: [11],
    });
    expect(locked.body.activeCerts).toHaveLength(1);
    expect(locked.body.activeLocks).toHaveLength(1);

    // 3. Explicitly locked Ex part WITH approved ECR -> unblocked
    const lockedWithEcr = await app.invokeAction('qmsPartSafetyProfile', {
      user: qmsQe,
      query: { sapCode: 'MAT-LOCKED', approvalEcrNo: 'ECR-2026-0099' },
    });
    expect(lockedWithEcr.status).toBe(200);
    expect(lockedWithEcr.body.guardTriggered).toBe(true);
    expect(lockedWithEcr.body.guardBlocked).toBe(false);
    expect(lockedWithEcr.body.exGuard.approved_ecr_no).toBe('ECR-2026-0099');

    // 4. Child part used in Ex-proof ancestor -> upward propagation triggers Ex guard
    const child = await app.invokeAction('qmsPartSafetyProfile', {
      user: qmsQe,
      query: { sapCode: 'MAT-CHILD' },
    });
    expect(child.status).toBe(200);
    expect(child.body.isExProof).toBe(true);
    expect(child.body.isSafetyCritical).toBe(true);
    expect(child.body.guardBlocked).toBe(true);
    expect(child.body.exAncestors).toContain('FERT-EX-900');

    // 5. Auth check
    const anon = await app.invokeAction('qmsPartSafetyProfile', {
      user: null,
      query: { sapCode: 'MAT-NORMAL' },
    });
    expect(anon.status).toBe(401);
  });
});
