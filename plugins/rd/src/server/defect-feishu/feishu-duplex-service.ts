import { readSunsetState } from '../wave4-readiness/sunset-controls';
import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  hasFeishuAppDirectAuth,
  sendFeishuDirectCard,
} from '../collab-ops/feishu-open-client';
import {
  FeishuApprovalDispatchSchema,
  type FeishuApprovalCallbackResponse,
  type FeishuApprovalCardListFilter,
  type FeishuApprovalCardListResponse,
  type FeishuApprovalCardRecord,
  type FeishuApprovalCardStatus,
  type FeishuApprovalDispatchResponse,
  type FeishuApprovalTargetType,
  type FeishuDeliveryMode,
} from '../../shared/defect-feishu/index';
import type { WorkbenchActor } from '../auth-helpers';
import { normalizeIpdDomainRoles } from '../ipd/feishu-card-service';
import { TR_GATE_APPROVER_ROLES } from '../ipd/tr-gate-service';
import {
  DefectFeishuError,
  PLM_APPROVAL_ALLOWED_ROLES,
  assertNoPiiText,
  buildRowLockOpts,
  buildTxOpts,
  resolveDbUserAndRoles,
  runInDefectFeishuTx,
  toIso,
  toNullableIso,
  toPlain,
  validateDecidedByName,
} from './errors';
import {
  FEISHU_DUPLEX_MIN_SECRET_BYTES,
  FEISHU_DUPLEX_REPLAY_WINDOW_SEC,
  HASHED_ROUTING_PREFIX,
  assertValidApprovalCallbackSignature,
  buildFeishuDuplexCardPreview,
  computeFeishuDuplexSignature,
  hashApproverRoutingKey,
  normalizeApprovalCallbackPayload,
  resolveAntiDisturbDeliveryMode,
  timingSafeRoutingKeyEqual,
  verifyFeishuDuplexSignature,
  type VerifyFeishuDuplexSignatureParams,
  type VerifyFeishuDuplexSignatureResult,
} from './feishu-card-crypto';
import {
  applyFeishuTargetDecision,
  preflightApprovalDispatchTarget,
  type CallbackActorContext,
} from './feishu-target-writeback';

export {
  FEISHU_DUPLEX_MIN_SECRET_BYTES,
  FEISHU_DUPLEX_REPLAY_WINDOW_SEC,
  HASHED_ROUTING_PREFIX,
  assertValidApprovalCallbackSignature,
  buildFeishuDuplexCardPreview,
  computeFeishuDuplexSignature,
  hashApproverRoutingKey,
  resolveAntiDisturbDeliveryMode,
  timingSafeRoutingKeyEqual,
  verifyFeishuDuplexSignature,
  type VerifyFeishuDuplexSignatureParams,
  type VerifyFeishuDuplexSignatureResult,
};

function sanitizeStoredRoutingKey(raw: unknown): string | null {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;
  return str.startsWith(HASHED_ROUTING_PREFIX) ? str : hashApproverRoutingKey(str);
}

export function mapApprovalCardRow(raw: Record<string, any>): FeishuApprovalCardRecord {
  return {
    id: Number(raw.id ?? 0),
    cardToken: String(raw.card_token ?? ''),
    targetType: String(raw.target_type ?? 'plm_ecr') as FeishuApprovalTargetType,
    targetId: String(raw.target_id ?? ''),
    title: String(raw.title ?? ''),
    approverUserId:
      raw.approver_user_id !== null && raw.approver_user_id !== undefined
        ? Number(raw.approver_user_id)
        : null,
    // Always expose only zero-PII hashed routing digest (never raw Feishu open_id)
    approverOpenId: sanitizeStoredRoutingKey(raw.approver_open_id),
    status: String(raw.status ?? 'pending') as FeishuApprovalCardStatus,
    decisionComment: raw.decision_comment ? String(raw.decision_comment) : null,
    decidedAt: toNullableIso(raw.decided_at),
    decidedByName: raw.decided_by_name ? String(raw.decided_by_name) : null,
    deliveryMode: String(raw.delivery_mode ?? 'dry_run') as FeishuDeliveryMode,
    lockVersion: Number(raw.lock_version ?? 1),
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
  };
}

export interface FeishuDispatchOptions {
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  nowMs?: number;
}

/**
 * Dispatches a Feishu duplex approval card with:
 * 1. P2-1 target existence & SoD preflight check before writing or sending;
 * 2. P0-3 zero-PII hashing of `approverOpenId` before persistence (never stores plaintext open_id);
 * 3. Anti-disturb safety gate (`dry_run` default / allowlist-only delivery);
 * 4. P2-1 persist-before-post order (if webhook delivery fails, card is marked `cancelled`).
 */
export async function dispatchFeishuApprovalCard(
  db: Database,
  rawInput: unknown,
  _actor: WorkbenchActor,
  options: FeishuDispatchOptions = {},
): Promise<FeishuApprovalDispatchResponse> {
  const parsed = FeishuApprovalDispatchSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new DefectFeishuError(
      'INVALID_APPROVAL_DISPATCH',
      400,
      `审批卡片发起参数校验失败：${parsed.error.issues[0]?.message ?? '参数无效'}`,
      { issues: parsed.error.issues.slice(0, 8) },
    );
  }
  const data = parsed.data;
  assertNoPiiText(data.title, '审批卡片标题');
  if (data.summaryNote) {
    assertNoPiiText(data.summaryNote, '审批卡片摘要');
  }

  const cardCol = db.getCollection('rd_feishu_approval_cards');
  if (!cardCol) {
    throw new DefectFeishuError(
      'APPROVAL_CARDS_COLLECTION_MISSING',
      500,
      'rd_feishu_approval_cards 数据表尚未注册',
    );
  }

  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const approverUserId = data.approverUserId ?? null;
  const rawApproverOpenId = data.approverOpenId?.trim() || null;

  // P2-1: Preflight target existence & SoD conflict before creating or sending card
  await preflightApprovalDispatchTarget(db, data.targetType, data.targetId, approverUserId);

  // Fail-Closed: when audit table is unavailable or unreadable, mute live outbound
  let muted = true;
  try {
    muted = !(await readSunsetState(db)).flags.liveCards;
  } catch {
    muted = true;
  }
  const gate = resolveAntiDisturbDeliveryMode({
    requestedMode: muted ? 'dry_run' : data.requestedMode ?? 'auto',
    approverUserId,
    approverOpenId: rawApproverOpenId,
    env,
  });

  // P0-3: Hash routing identifier with HMAC salt so NO plaintext Feishu open_id ever hits PG
  const routingSalt = (env.RD_FEISHU_CARD_HMAC_SECRET ?? '').trim() || undefined;
  const hashedRoutingKey = rawApproverOpenId
    ? hashApproverRoutingKey(rawApproverOpenId, routingSalt)
    : null;

  const cardToken = `fcard_${randomBytes(16).toString('hex')}`;
  const cardPreview = buildFeishuDuplexCardPreview({
    cardToken,
    targetType: data.targetType,
    targetId: data.targetId,
    title: data.title,
    deliveryMode: gate.mode,
    summaryNote: data.summaryNote,
  });

  // P2-1: Persist card row BEFORE external webhook call so DB failure never leaks orphan cards
  const created = toPlain(
    await cardCol.model.create({
      card_token: cardToken,
      target_type: data.targetType,
      target_id: data.targetId,
      title: data.title,
      approver_user_id: approverUserId,
      approver_open_id: hashedRoutingKey,
      status: 'pending',
      decision_comment: null,
      decided_at: null,
      decided_by_name: null,
      delivery_mode: gate.mode,
      lock_version: 1,
      created_at: now,
      updated_at: now,
    }),
  );

  let delivered = false;
  if (gate.shouldPost) {
    const webhookUrl = (env.RD_FEISHU_WEBHOOK_URL ?? '').trim();
    const doFetch = options.fetchFn ?? fetch;
    const useDirectIm = Boolean(rawApproverOpenId) && hasFeishuAppDirectAuth(env);
    try {
      if (useDirectIm && rawApproverOpenId) {
        await sendFeishuDirectCard({
          receiveId: rawApproverOpenId,
          card: cardPreview,
          env,
          fetchFn: doFetch,
          nowMs,
        });
        delivered = true;
      } else {
        const resp = await doFetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg_type: 'interactive', card: cardPreview }),
        });
        if (!resp.ok) {
          await cardCol.model.update(
            {
              status: 'cancelled',
              decision_comment: `飞书 Webhook 投递失败（HTTP ${resp.status}）`,
              updated_at: new Date(nowMs),
            },
            { where: { id: created.id } },
          );
          throw new DefectFeishuError(
            'FEISHU_WEBHOOK_FAILED',
            502,
            `飞书审批卡片投递失败（HTTP ${resp.status}）`,
            { httpStatus: resp.status },
          );
        }
        delivered = true;
      }
    } catch (err) {
      if (err instanceof DefectFeishuError) throw err;
      await cardCol.model.update(
        {
          status: 'cancelled',
          decision_comment: useDirectIm ? '飞书自建应用单人直发投递异常' : '飞书 Webhook 网络投递异常',
          updated_at: new Date(nowMs),
        },
        { where: { id: created.id } },
      );
      throw new DefectFeishuError(
        'FEISHU_WEBHOOK_FAILED',
        502,
        useDirectIm ? '飞书自建应用审批卡片单人直发失败' : '飞书审批卡片网络投递异常',
      );
    }
  }

  return {
    ok: true,
    card: mapApprovalCardRow(created),
    delivered,
    safetyGateReason: gate.reason,
    cardPreview,
  };
}

export async function listFeishuApprovalCards(
  db: Database,
  filter: FeishuApprovalCardListFilter = {},
): Promise<FeishuApprovalCardListResponse> {
  const cardCol = db.getCollection('rd_feishu_approval_cards');
  const rows = cardCol ? await cardCol.model.findAll({ order: [['id', 'DESC']] }) : [];
  const all = rows.map((r) => mapApprovalCardRow(toPlain(r)));

  const status = (filter.status ?? '').trim();
  const targetType = (filter.targetType ?? '').trim();
  const deliveryMode = (filter.deliveryMode ?? '').trim();
  const q = (filter.q ?? '').trim().toLowerCase();

  const items = all.filter((c) => {
    if (status && status !== 'ALL' && c.status !== status) return false;
    if (targetType && targetType !== 'ALL' && c.targetType !== targetType) return false;
    if (deliveryMode && deliveryMode !== 'ALL' && c.deliveryMode !== deliveryMode) return false;
    if (q) {
      const hay = [
        c.cardToken,
        c.targetId,
        c.title,
        c.decidedByName ?? '',
        c.decisionComment ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    total: items.length,
    pendingCount: items.filter((c) => c.status === 'pending').length,
    approvedCount: items.filter((c) => c.status === 'approved').length,
    rejectedCount: items.filter((c) => c.status === 'rejected').length,
    dryRunCount: items.filter((c) => c.deliveryMode === 'dry_run').length,
    items,
  };
}

async function resolveAuthorizedCallbackActor(
  db: Database,
  actorUid: string,
  safeDisplayName: string,
  targetType: FeishuApprovalTargetType,
): Promise<CallbackActorContext> {
  const identity = await resolveDbUserAndRoles(db, actorUid);

  if (identity.hasUsersSource && !identity.existsInUsersTable) {
    throw new DefectFeishuError(
      'ACTOR_NOT_FOUND',
      403,
      `回调审批人（用户 #${actorUid}）在服务端用户库中不存在，已 Fail-Closed 拒绝`,
      { actorUserId: actorUid },
    );
  }
  if (!identity.hasDbRoleSource || identity.roles.length === 0) {
    throw new DefectFeishuError(
      'ACTOR_UNAUTHORIZED',
      403,
      `回调审批人（用户 #${actorUid}）在服务端权限库中无有效角色，禁止执行审批回写`,
      { actorUserId: actorUid },
    );
  }

  if (targetType === 'ipd_review') {
    const ipdRoles = normalizeIpdDomainRoles(identity.roles);
    const matchedRole = ipdRoles.find((r) => TR_GATE_APPROVER_ROLES.has(r));
    if (!matchedRole) {
      throw new DefectFeishuError(
        'APPROVER_ROLE_FORBIDDEN',
        403,
        `用户 #${actorUid} 无 IPD 阶段评审审批授权角色（需 PMO/PDT经理/LPDT/TR评审专家，禁止 root 越权）`,
        { actorUserId: actorUid, targetType },
      );
    }
    return {
      userId: actorUid,
      displayName: safeDisplayName,
      roleLabel: matchedRole,
      candidateNames: identity.candidateNames,
    };
  }

  if (targetType === 'plm_ecr' || targetType === 'plm_ecn') {
    const matched = identity.roles.find(
      (r) => PLM_APPROVAL_ALLOWED_ROLES.has(r) || PLM_APPROVAL_ALLOWED_ROLES.has(r.toLowerCase()),
    );
    if (!matched) {
      throw new DefectFeishuError(
        'APPROVER_ROLE_FORBIDDEN',
        403,
        `用户 #${actorUid} 无 PLM 工程变更审批权限，禁止执行 ${targetType} 回写`,
        { actorUserId: actorUid, targetType },
      );
    }
    return {
      userId: actorUid,
      displayName: safeDisplayName,
      roleLabel: matched,
      candidateNames: identity.candidateNames,
    };
  }

  // drawing_signoff: user has active DB role(s) AND exact signer_user_id check runs in writeback
  return {
    userId: actorUid,
    displayName: safeDisplayName,
    roleLabel: identity.roles[0]!,
    candidateNames: identity.candidateNames,
  };
}

export interface HandleFeishuApprovalCallbackInput {
  rawBody: string;
  timestamp: string;
  nonce: string;
  signature: string;
  signatureMode?: 'hmac' | 'lark';
}

export interface HandleFeishuApprovalCallbackOptions {
  secret?: string;
  encryptKey?: string;
  env?: Record<string, string | undefined>;
  nowMs?: number;
}

/**
 * Verifies HMAC-SHA256 or native Feishu X-Lark-Signature + <= 300s timestamp replay window + timingSafeEqual (fail-closed),
 * verifies server DB user & domain approval role, locks `rd_feishu_approval_cards` with FOR UPDATE,
 * enforces approver binding (userId & hashed routing key), idempotency (`already_decided`),
 * Separation of Duties (SoD), and atomically writes back both the business table and card state.
 */
export async function handleFeishuApprovalCallback(
  db: Database,
  input: HandleFeishuApprovalCallbackInput,
  options: HandleFeishuApprovalCallbackOptions = {},
): Promise<FeishuApprovalCallbackResponse> {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const secret = (options.secret ?? env.RD_FEISHU_CARD_HMAC_SECRET ?? '').trim();
  const encryptKey = (options.encryptKey ?? env.RD_FEISHU_ENCRYPT_KEY ?? '').trim();

  assertValidApprovalCallbackSignature({
    secret,
    encryptKey,
    timestamp: input.timestamp,
    nonce: input.nonce,
    rawBody: input.rawBody,
    signature: input.signature,
    signatureMode: input.signatureMode,
    nowMs,
  });

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(input.rawBody);
  } catch {
    throw new DefectFeishuError('INVALID_CALLBACK_JSON', 400, '飞书回调请求体非有效 JSON');
  }

  const payload = await normalizeApprovalCallbackPayload(db, parsedRaw);
  const safeActorName = validateDecidedByName(payload.actorName);
  if (payload.comment) {
    assertNoPiiText(payload.comment, '审批意见备注');
  }
  const actorUid = payload.actorUserId;

  const cardCol = db.getCollection('rd_feishu_approval_cards');
  if (!cardCol) {
    throw new DefectFeishuError(
      'APPROVAL_CARDS_COLLECTION_MISSING',
      500,
      'rd_feishu_approval_cards 数据表尚未注册',
    );
  }

  const now = new Date(nowMs);
  const routingSalt = secret || undefined;

  return runInDefectFeishuTx(db, `feishu-card:${payload.cardToken}`, async (tx) => {
    const lockOpts = buildRowLockOpts(tx);
    const txOpts = buildTxOpts(tx);

    const cardRow = await cardCol.model.findOne({
      where: { card_token: payload.cardToken },
      ...lockOpts,
    });
    if (!cardRow) {
      throw new DefectFeishuError(
        'APPROVAL_CARD_NOT_FOUND',
        404,
        `未找到飞书审批卡片令牌：${payload.cardToken}`,
      );
    }
    const card = mapApprovalCardRow(toPlain(cardRow));

    if (card.status === 'approved' || card.status === 'rejected') {
      return {
        ok: true,
        outcome: 'already_decided',
        idempotent: true,
        card,
        message: `该审批卡片已完成决策（${card.status}），重复点击已幂等拦截`,
      };
    }
    if (card.status !== 'pending') {
      throw new DefectFeishuError(
        'CARD_NOT_ACTIONABLE',
        409,
        `审批卡片当前状态为「${card.status}」，不可执行审批回写`,
        { status: card.status },
      );
    }

    // P0-3: Enforce BOTH approverUserId AND hashed approverOpenId bindings
    if (card.approverUserId !== null && String(card.approverUserId) !== actorUid) {
      throw new DefectFeishuError(
        'APPROVER_MISMATCH',
        403,
        `该审批卡片已绑定指定审批人 #${card.approverUserId}，禁止其他账号代为回写`,
        { expectedApproverUserId: card.approverUserId, actorUserId: actorUid },
      );
    }
    if (card.approverOpenId) {
      const candidateOpenId = payload.actorOpenId?.trim() ?? '';
      if (!candidateOpenId || !timingSafeRoutingKeyEqual(card.approverOpenId, candidateOpenId, routingSalt)) {
        throw new DefectFeishuError(
          'APPROVER_MISMATCH',
          403,
          '该审批卡片已绑定指定路由审批人，回调身份不匹配，已拒绝回写',
        );
      }
    }

    // P0-3: Server DB user existence & domain approval role verification
    const verifiedActor = await resolveAuthorizedCallbackActor(
      db,
      actorUid,
      safeActorName,
      card.targetType,
    );

    const targetUpdate = await applyFeishuTargetDecision(
      db,
      card,
      payload.decision,
      verifiedActor,
      payload.comment,
      nowMs,
      tx,
    );

    const nextCardStatus: FeishuApprovalCardStatus =
      payload.decision === 'approve' ? 'approved' : 'rejected';
    const nextLockVersion = card.lockVersion + 1;

    const updateRes = await cardCol.model.update(
      {
        status: nextCardStatus,
        decision_comment: payload.comment ?? null,
        decided_at: now,
        decided_by_name: safeActorName,
        lock_version: nextLockVersion,
        updated_at: now,
      },
      {
        where: { id: card.id, status: 'pending', lock_version: card.lockVersion },
        ...txOpts,
      },
    );
    const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
    if (affected === 0) {
      const latest = await cardCol.model.findOne({ where: { id: card.id }, ...txOpts });
      const latestCard = latest ? mapApprovalCardRow(toPlain(latest)) : card;
      return {
        ok: true,
        outcome: 'already_decided',
        idempotent: true,
        card: latestCard,
        message: '审批卡片已被并发处理完成，返回幂等结果',
      };
    }

    const updatedCard: FeishuApprovalCardRecord = {
      ...card,
      status: nextCardStatus,
      decisionComment: payload.comment ?? null,
      decidedAt: now.toISOString(),
      decidedByName: safeActorName,
      lockVersion: nextLockVersion,
      updatedAt: now.toISOString(),
    };

    return {
      ok: true,
      outcome: 'applied',
      idempotent: false,
      card: updatedCard,
      targetUpdate,
      message:
        payload.decision === 'approve'
          ? `审批已同意并原子回写 ${card.targetId}`
          : `审批已驳回并原子回写 ${card.targetId}`,
    };
  });
}
