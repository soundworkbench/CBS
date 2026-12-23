import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRandomBytes = vi.hoisted(() => vi.fn());

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  mockRandomBytes.mockImplementation((size: number) => actual.randomBytes(size));
  return {
    ...actual,
    randomBytes: mockRandomBytes,
  };
});

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import {
  buildIpdFeishuCard,
  buildSignedCallbackIdempotencyKey,
  createNativeProject,
  handleFeishuCardCallback,
  resolveServerActorFromDb,
  seedIpdTemplatesAndPreReview,
  signCardAction,
  updateWorkflowNode,
  verifyCardAction,
  verifyFeishuWebhookSignature,
} from '../src/server/ipd/index';
import { scanZeroPiiStrict } from '../src/server/pii-guard';
import {
  PDT_ACTOR,
  PMO_APPROVER_ACTOR,
  PM_ACTOR,
  TEST_CARD_SECRET,
  TR_EXPERT_ACTOR,
  createSchemaEnforcingMockDb,
  satisfyGateDeliverablesAndChecklist,
} from './server-ipd-engine-test-helpers';

describe('IPD Native Engine — Feishu Interactive Card 2.0 Security, Server Auth & Atomic Replay', () => {
  let mockDb: ReturnType<typeof createSchemaEnforcingMockDb>;
  let db: Database;

  beforeEach(async () => {
    mockDb = createSchemaEnforcingMockDb();
    db = mockDb as unknown as Database;
    await seedIpdTemplatesAndPreReview(db);
  });

  it('enforces >=32-byte HMAC secret, <=72h TTL, targetUserId binding, zero-PII card JSON 2.0, and webhook ±5m replay guard', () => {
    const now = 1_760_000_000_000;

    // Short secret (<32 bytes) rejected (P2-14)
    expect(() =>
      signCardAction(
        {
          action: 'approve_tr',
          projectId: 'NAT-001',
          nodeKey: 'gate_tr5',
          expectedLockVersion: 1,
          targetUserId: 'u_pmo_009',
          decision: 'approve',
        },
        'short-secret',
        now,
      ),
    ).toThrow(/32/);

    // Explicit TTL > 72h rejected (P1-8)
    expect(() =>
      signCardAction(
        {
          action: 'approve_tr',
          projectId: 'NAT-001',
          nodeKey: 'gate_tr5',
          expectedLockVersion: 1,
          targetUserId: 'u_pmo_009',
          decision: 'approve',
          issuedAt: now,
          expiresAt: now + 7 * 24 * 60 * 60 * 1000,
        },
        TEST_CARD_SECRET,
        now,
      ),
    ).toThrow(/72/);

    // Zero-PII card JSON 2.0 with recipient-bound signed button (deterministic nonces avoid random 11-digit runs)
    mockRandomBytes
      .mockReturnValueOnce(Buffer.from('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', 'hex'))
      .mockReturnValueOnce(Buffer.from('b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7', 'hex'));
    const card = buildIpdFeishuCard(
      'tr_review',
      {
        projectId: 'NAT-DEMO-01',
        projectName: 'GRID8411 光学成像仪',
        nodeKey: 'gate_tr5',
        nodeName: 'DVT 研发交付评审',
        stageName: 'DVT',
        ownerRole: 'TR评审专家',
        lockVersion: 3,
        targetUserId: 'u_pmo_009',
      },
      TEST_CARD_SECRET,
      now,
    );
    expect(card.schema).toBe('2.0');
    expect(scanZeroPiiStrict(card)).toEqual([]);

    const colSet = card.body.elements.find((e) => e.tag === 'column_set') as any;
    const approveAction = colSet.columns[0].elements[0].value;
    const rejectAction = colSet.columns[1].elements[0].value;
    expect(approveAction.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(approveAction.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(rejectAction.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(rejectAction.signature).toMatch(/^[0-9a-f]{64}$/);
    expect(approveAction.targetUserId).toBe('u_pmo_009');
    expect(verifyCardAction(approveAction, TEST_CARD_SECRET, now + 1000).valid).toBe(true);

    // Tampering with targetUserId invalidates HMAC
    expect(
      verifyCardAction({ ...approveAction, targetUserId: 'u_attacker' }, TEST_CARD_SECRET, now + 1000),
    ).toEqual({ valid: false, reason: 'CARD_SIGNATURE_INVALID' });

    // Feishu webhook signature verification (+ anti-replay 5m window)
    const ts = String(Math.floor(now / 1000));
    const nonce = 'nonce-123456';
    const encryptKey = 'encrypt-key-secret';
    const rawBody = '{"type":"card_action"}';
    const sig = createHash('sha256')
      .update(`${ts}${nonce}${encryptKey}${rawBody}`, 'utf8')
      .digest('hex');

    expect(
      verifyFeishuWebhookSignature({
        timestamp: ts,
        nonce,
        encryptKey,
        rawBody,
        signature: sig,
        nowMs: now + 30_000,
      }),
    ).toBe(true);
    expect(
      verifyFeishuWebhookSignature({
        timestamp: ts,
        nonce,
        encryptKey,
        rawBody,
        signature: sig,
        nowMs: now + 10 * 60 * 1000,
      }),
    ).toBe(false);
  });

  it('resolves actor roles strictly from server DB (never trusts client payload, strips root) and blocks forwarded-token replay (P1-1, P1-8)', async () => {
    await db.getCollection('rolesUsers')!.model.create({ userId: 'u_root_only', roleName: 'root' });
    await db.getCollection('rolesUsers')!.model.create({ userId: 'u_pmo_009', roleName: 'root' });
    await db.getCollection('rolesUsers')!.model.create({ userId: 'u_pmo_009', roleName: 'PMO' });

    // root-only user is rejected (root is stripped!)
    await expect(resolveServerActorFromDb(db, 'u_root_only')).rejects.toMatchObject({
      code: 'ACTOR_UNAUTHORIZED',
      status: 403,
    });

    // PMO user gets only ['PMO'] without 'root'
    const resolvedPmo = await resolveServerActorFromDb(db, 'u_pmo_009');
    expect(resolvedPmo).toEqual({
      userId: 'u_pmo_009',
      role: 'PMO',
      authorizedRoles: ['PMO'],
    });

    const created = await createNativeProject(
      db,
      {
        name: 'GRID9311 飞书卡片验收样机',
        lineName: '光学成像',
        grade: 'A',
        templateKey: 'pdp_demo_v1',
        planningProductCode: '5016009100',
      },
      PDT_ACTOR,
    );
    const pid = created.project.workItemId;
    const now = 1_760_100_000_000;

    const pmoApproveAction = signCardAction(
      {
        action: 'approve_tr',
        projectId: pid,
        nodeKey: 'gate_tr5',
        expectedLockVersion: 1,
        targetUserId: 'u_pmo_009',
        decision: 'approve',
      },
      TEST_CARD_SECRET,
      now,
    );

    // 1. Client trying to smuggle `actor: { role: 'root' }` in payload is rejected by strict Zod schema!
    await expect(
      handleFeishuCardCallback(
        db,
        {
          action: pmoApproveAction,
          actor: { userId: 'u_attacker', role: 'root' },
        } as any,
        resolvedPmo,
        TEST_CARD_SECRET,
        { nowMs: now + 1000 },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CALLBACK_PAYLOAD', status: 400 });

    // 2. Different authenticated user replaying forwarded card token -> 403 ACTOR_TOKEN_MISMATCH
    await expect(
      handleFeishuCardCallback(
        db,
        { action: pmoApproveAction },
        TR_EXPERT_ACTOR,
        TEST_CARD_SECRET,
        { nowMs: now + 1000 },
      ),
    ).rejects.toMatchObject({ code: 'ACTOR_TOKEN_MISMATCH', status: 403 });

    // 3. Server actor with ONLY 'root' role is rejected (stripped!)
    const rootTargetAction = signCardAction(
      {
        action: 'approve_tr',
        projectId: pid,
        nodeKey: 'gate_tr5',
        expectedLockVersion: 1,
        targetUserId: 'u_root_only',
        decision: 'approve',
      },
      TEST_CARD_SECRET,
      now,
    );
    await expect(
      handleFeishuCardCallback(
        db,
        { action: rootTargetAction },
        { userId: 'u_root_only', role: 'root', authorizedRoles: ['root'] },
        TEST_CARD_SECRET,
        { nowMs: now + 1000 },
      ),
    ).rejects.toMatchObject({ code: 'ACTOR_UNAUTHORIZED', status: 403 });
  });

  it('enforces signed-payload replay protection even when openMessageId changes, handles blockers, version conflict & update_status (P1-8)', async () => {
    const created = await createNativeProject(
      db,
      {
        name: 'GRID9411 飞书闭环样机',
        lineName: '光学成像',
        grade: 'A',
        templateKey: 'pdp_demo_v1',
        planningProductCode: '5016009200',
      },
      PDT_ACTOR,
    );
    const pid = created.project.workItemId;
    const now = 1_760_200_000_000;

    // Seed valid DVT baseline & vault file
    await db.getCollection('rd_plm_bom_baselines')!.model.create({
      baseline_no: 'BL-DVT-9200',
      material: '5016009200',
      name: 'GRID9411 DVT 基线',
      stage_tag: 'DVT',
    });
    await db.getCollection('rd_plm_files')!.model.create({
      file_id: 'VF-9200-STEP',
      sap_code: '5016009200',
      file_name: 'enclosure.step',
      file_category: 'step_3d',
      lifecycle: '已发布',
    });

    // Move gate_tr5 to pre_review BEFORE deliverables/checklist are complete -> TR_GATE_BLOCKED red card
    let upd = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr5', expectedLockVersion: 1, status: 'in_progress' },
      PDT_ACTOR,
    );
    upd = await updateWorkflowNode(
      db,
      { projectId: pid, nodeKey: 'gate_tr5', expectedLockVersion: upd.node.lockVersion, status: 'pre_review' },
      PDT_ACTOR,
    );

    const blockedAction = signCardAction(
      {
        action: 'approve_tr',
        projectId: pid,
        nodeKey: 'gate_tr5',
        expectedLockVersion: upd.node.lockVersion,
        targetUserId: PMO_APPROVER_ACTOR.userId!,
        decision: 'approve',
      },
      TEST_CARD_SECRET,
      now,
    );
    const blockedRes = await handleFeishuCardCallback(
      db,
      { openMessageId: 'om_msg_blocked', action: blockedAction },
      PMO_APPROVER_ACTOR,
      TEST_CARD_SECRET,
      { nowMs: now + 1000 },
    );
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.outcome).toBe('tr_gate_blocked');
    expect(blockedRes.card.header.template).toBe('red');

    // Now submitter (PDT_ACTOR) completes all deliverables & checklist items
    const readyLockVer = await satisfyGateDeliverablesAndChecklist({
      db,
      projectId: pid,
      nodeKey: 'gate_tr5',
      stage: 'DVT',
      materialCode: '5016009200',
      submitterActor: PDT_ACTOR,
      baselineNo: 'BL-DVT-9200',
      fileId: 'VF-9200-STEP',
    });

    // Approving with independent PMO_APPROVER_ACTOR succeeds!
    const readyAction = signCardAction(
      {
        action: 'approve_tr',
        projectId: pid,
        nodeKey: 'gate_tr5',
        expectedLockVersion: readyLockVer,
        targetUserId: PMO_APPROVER_ACTOR.userId!,
        decision: 'approve',
      },
      TEST_CARD_SECRET,
      now,
    );

    const applied = await handleFeishuCardCallback(
      db,
      { openMessageId: 'om_msg_first', action: readyAction, comment: '飞书卡片放行' },
      PMO_APPROVER_ACTOR,
      TEST_CARD_SECRET,
      { nowMs: now + 2000 },
    );
    expect(applied.ok).toBe(true);
    expect(applied.outcome).toBe('applied');
    expect(applied.node?.status).toBe('done');
    expect(applied.card.header.template).toBe('green');
    expect(applied.idempotencyKey).toBe(buildSignedCallbackIdempotencyKey(readyAction));

    const auditCountAfterApply = await db.getCollection('rd_node_audit_logs')!.model.count();

    // Replaying the EXACT same signed action with a DIFFERENT openMessageId STILL hits atomic replay! (P1-8)
    const replayedWithDifferentMsgId = await handleFeishuCardCallback(
      db,
      { openMessageId: 'om_msg_SPOOFED_NEW_ID', action: readyAction },
      PMO_APPROVER_ACTOR,
      TEST_CARD_SECRET,
      { nowMs: now + 2500 },
    );
    expect(replayedWithDifferentMsgId.ok).toBe(true);
    expect(replayedWithDifferentMsgId.replayed).toBe(true);
    expect(replayedWithDifferentMsgId.outcome).toBe('replayed');
    expect(await db.getCollection('rd_node_audit_logs')!.model.count()).toBe(auditCountAfterApply);

    // Fresh signed action with stale expectedLockVersion -> friendly version_conflict card
    const staleAction = signCardAction(
      {
        action: 'reject_tr',
        projectId: pid,
        nodeKey: 'gate_tr5',
        expectedLockVersion: 1,
        targetUserId: PMO_APPROVER_ACTOR.userId!,
        decision: 'reject',
      },
      TEST_CARD_SECRET,
      now,
    );
    const conflictRes = await handleFeishuCardCallback(
      db,
      { action: staleAction },
      PMO_APPROVER_ACTOR,
      TEST_CARD_SECRET,
      { nowMs: now + 3000 },
    );
    expect(conflictRes.ok).toBe(false);
    expect(conflictRes.outcome).toBe('version_conflict');
    expect(conflictRes.card.header.template).toBe('orange');

    // Valid update_status card action by node owner role ('产品经理')
    const statusAction = signCardAction(
      {
        action: 'update_status',
        projectId: pid,
        nodeKey: 'charter_biz_brief',
        expectedLockVersion: 1,
        targetUserId: PM_ACTOR.userId!,
        targetStatus: 'pre_review',
      },
      TEST_CARD_SECRET,
      now,
    );
    const statusRes = await handleFeishuCardCallback(
      db,
      { action: statusAction, comment: '提交预评审' },
      PM_ACTOR,
      TEST_CARD_SECRET,
      { nowMs: now + 3500 },
    );
    expect(statusRes.ok).toBe(true);
    expect(statusRes.node?.status).toBe('pre_review');
  });
});
