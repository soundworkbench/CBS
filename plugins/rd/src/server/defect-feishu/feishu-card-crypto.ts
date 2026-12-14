import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  FEISHU_APPROVAL_TARGET_LABELS,
  FeishuApprovalCallbackBodySchema,
  type FeishuApprovalTargetType,
  type FeishuDeliveryMode,
  type FeishuDuplexCardPreview,
} from '../../shared/defect-feishu/index';
import {
  hasFeishuAppDirectAuth,
  resolveNocoBaseUserByFeishuIdentity,
  verifyFeishuNativeLarkSignature,
} from '../collab-ops/feishu-open-client';
import {
  DefectFeishuError,
  sanitizeActorDisplayName,
  validateDecidedByName,
} from './errors';

export const FEISHU_DUPLEX_REPLAY_WINDOW_SEC = 300;
export const FEISHU_DUPLEX_MIN_SECRET_BYTES = 32;
export const HASHED_ROUTING_PREFIX = 'route_h1_';

/**
 * Converts any Feishu routing identifier into a deterministic, non-reversible zero-PII
 * digest (`route_h1_<24-hex>`) so raw personal `open_id` / `union_id` strings are NEVER
 * persisted to PostgreSQL or exposed via API / MCP.
 */
export function hashApproverRoutingKey(rawKey: string, hmacSalt?: string): string {
  const clean = rawKey.trim();
  if (!clean) return '';
  if (clean.startsWith(HASHED_ROUTING_PREFIX)) return clean;
  const digest = hmacSalt && hmacSalt.trim().length > 0
    ? createHmac('sha256', hmacSalt.trim()).update(clean, 'utf8').digest('hex')
    : createHash('sha256').update(`workbench:cards:route:v1:${clean}`, 'utf8').digest('hex');
  return `${HASHED_ROUTING_PREFIX}${digest.slice(0, 24)}`;
}

export function timingSafeRoutingKeyEqual(storedHash: string, candidateRawOrHash: string, hmacSalt?: string): boolean {
  const expected = storedHash.trim();
  const actual = hashApproverRoutingKey(candidateRawOrHash, hmacSalt);
  if (!expected || !actual || expected.length !== actual.length) return false;
  return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(actual, 'utf8'));
}

export function computeFeishuDuplexSignature(
  secret: string,
  timestamp: string | number,
  nonce: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret)
    .update(`${String(timestamp)}.${nonce}.${rawBody}`, 'utf8')
    .digest('hex');
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  if (!expectedHex || !actualHex || expectedHex.length !== actualHex.length) return false;
  try {
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(actualHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export interface VerifyFeishuDuplexSignatureParams {
  secret: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  signature: string;
  nowMs?: number;
}

export interface VerifyFeishuDuplexSignatureResult {
  valid: boolean;
  status?: number;
  code?: string;
  message?: string;
}

/**
 * Strictly Fail-Closed HMAC-SHA256 + <= 300s timestamp anti-replay + timingSafeEqual verifier.
 * NEVER skips verification when secret is missing or weak (< 32 bytes).
 */
export function verifyFeishuDuplexSignature(
  params: VerifyFeishuDuplexSignatureParams,
): VerifyFeishuDuplexSignatureResult {
  const secret = (params.secret ?? '').trim();
  if (!secret || Buffer.byteLength(secret, 'utf8') < FEISHU_DUPLEX_MIN_SECRET_BYTES) {
    return {
      valid: false,
      status: 401,
      code: 'CARD_SECRET_MISSING',
      message: `服务端未配置合规的飞书双工回调签名密钥（需至少 ${FEISHU_DUPLEX_MIN_SECRET_BYTES} 字节），已 Fail-Closed 拒收`,
    };
  }

  const timestamp = (params.timestamp ?? '').trim();
  const nonce = (params.nonce ?? '').trim();
  const signature = (params.signature ?? '').trim().toLowerCase();
  const rawBody = params.rawBody ?? '';

  if (!timestamp || !nonce || !signature || !rawBody) {
    return {
      valid: false,
      status: 401,
      code: 'CALLBACK_SIGNATURE_MISSING',
      message: '飞书回调缺少签名头、时间戳、随机串或原始请求体，已拒绝执行',
    };
  }

  const tsSec = Number(timestamp);
  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    return {
      valid: false,
      status: 401,
      code: 'CALLBACK_TIMESTAMP_INVALID',
      message: '飞书回调时间戳格式无效',
    };
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSec - tsSec) > FEISHU_DUPLEX_REPLAY_WINDOW_SEC) {
    return {
      valid: false,
      status: 401,
      code: 'CALLBACK_TIMESTAMP_EXPIRED',
      message: `飞书回调时间戳超出 ${FEISHU_DUPLEX_REPLAY_WINDOW_SEC} 秒防重放窗口，已拒绝执行`,
    };
  }

  const expected = computeFeishuDuplexSignature(secret, timestamp, nonce, rawBody);
  if (!timingSafeHexEqual(expected, signature)) {
    return {
      valid: false,
      status: 401,
      code: 'CALLBACK_SIGNATURE_INVALID',
      message: '飞书双工回调 HMAC-SHA256 验签失败，拒绝伪造请求',
    };
  }

  return { valid: true };
}

function parseAllowlist(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function resolveAntiDisturbDeliveryMode(params: {
  requestedMode?: 'dry_run' | 'auto';
  approverUserId: number | null;
  approverOpenId: string | null;
  env: Record<string, string | undefined>;
}): {
  mode: FeishuDeliveryMode;
  shouldPost: boolean;
  reason: string;
  channel?: 'im_direct' | 'webhook' | 'none';
} {
  if (params.requestedMode === 'dry_run') {
    return { mode: 'dry_run', shouldPost: false, reason: 'explicit_dry_run', channel: 'none' };
  }

  const webhookUrl = (params.env.RD_FEISHU_WEBHOOK_URL ?? '').trim();
  const cleanOpenId = (params.approverOpenId ?? '').trim();
  const canDirectSend = Boolean(cleanOpenId) && hasFeishuAppDirectAuth(params.env);
  const rawAllowlist =
    (params.env.RD_FEISHU_APPROVAL_ALLOWLIST ?? '').trim() ||
    (params.env.RD_FEISHU_NOTIFY_ALLOWLIST ?? '').trim();
  const allowlist = parseAllowlist(rawAllowlist);
  const liveEnabled =
    (params.env.RD_FEISHU_DUPLEX_LIVE_ENABLED ?? '').trim().toLowerCase() === 'true';

  const candidates = [
    params.approverUserId != null ? String(params.approverUserId) : '',
    cleanOpenId,
  ].filter(Boolean);
  const inAllowlist = allowlist.size > 0 && candidates.some((c) => allowlist.has(c));

  if (allowlist.size > 0 && !inAllowlist) {
    return {
      mode: 'dry_run',
      shouldPost: false,
      reason: 'anti_disturb_non_allowlisted',
      channel: 'none',
    };
  }
  if (!canDirectSend && !webhookUrl) {
    return {
      mode: 'dry_run',
      shouldPost: false,
      reason: 'webhook_not_configured',
      channel: 'none',
    };
  }
  const channel: 'im_direct' | 'webhook' = canDirectSend ? 'im_direct' : 'webhook';
  if (inAllowlist) {
    return { mode: 'allowlist_sent', shouldPost: true, reason: 'allowlist_matched', channel };
  }
  if (liveEnabled) {
    return { mode: 'live_sent', shouldPost: true, reason: 'live_enabled', channel };
  }
  return {
    mode: 'dry_run',
    shouldPost: false,
    reason: 'anti_disturb_default_dry_run',
    channel: 'none',
  };
}

export function buildFeishuDuplexCardPreview(params: {
  cardToken: string;
  targetType: FeishuApprovalTargetType;
  targetId: string;
  title: string;
  deliveryMode: FeishuDeliveryMode;
  summaryNote?: string;
}): FeishuDuplexCardPreview {
  const typeLabel = FEISHU_APPROVAL_TARGET_LABELS[params.targetType];
  const elements: Array<Record<string, unknown>> = [
    {
      tag: 'markdown',
      content: [
        `**审批类型**：${typeLabel}`,
        `**目标单号**：\`${params.targetId}\``,
        `**卡片令牌**：\`${params.cardToken}\``,
        params.summaryNote ? `**摘要说明**：${params.summaryNote}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      tag: 'column_set',
      flex_mode: 'none',
      columns: [
        {
          tag: 'column',
          width: 'auto',
          elements: [
            {
              tag: 'button',
              type: 'primary',
              text: { tag: 'plain_text', content: '同意并回写' },
              value: {
                cardToken: params.cardToken,
                targetType: params.targetType,
                targetId: params.targetId,
                decision: 'approve',
              },
            },
          ],
        },
        {
          tag: 'column',
          width: 'auto',
          elements: [
            {
              tag: 'button',
              type: 'danger',
              text: { tag: 'plain_text', content: '驳回并退回' },
              value: {
                cardToken: params.cardToken,
                targetType: params.targetType,
                targetId: params.targetId,
                decision: 'reject',
              },
            },
          ],
        },
      ],
    },
  ];

  return {
    schema: '2.0',
    config: { wide_screen_mode: true, update_multi: true },
    header: {
      template: params.deliveryMode === 'dry_run' ? 'grey' : 'blue',
      title: {
        tag: 'plain_text',
        content:
          params.deliveryMode === 'dry_run'
            ? `[干跑预览] ${params.title}`
            : `研发审批待决策 · ${params.title}`,
      },
      subtitle: { tag: 'plain_text', content: `${typeLabel} · ${params.targetId}` },
    },
    body: { elements },
  };
}

export function assertValidApprovalCallbackSignature(params: {
  secret: string;
  encryptKey: string;
  timestamp: string;
  nonce: string;
  rawBody: string;
  signature: string;
  signatureMode?: 'hmac' | 'lark';
  nowMs?: number;
}): void {
  const tryLarkNative =
    Boolean(params.encryptKey) && (params.signatureMode === 'lark' || !params.secret);
  if (tryLarkNative) {
    const larkOk = verifyFeishuNativeLarkSignature({
      timestamp: params.timestamp,
      nonce: params.nonce,
      encryptKey: params.encryptKey,
      rawBody: params.rawBody,
      signature: params.signature,
      nowMs: params.nowMs,
    });
    if (!larkOk) {
      throw new DefectFeishuError(
        'CALLBACK_SIGNATURE_INVALID',
        401,
        '飞书原生 X-Lark-Signature 回调验签失败或时间戳已过期，已拒绝执行',
      );
    }
    return;
  }
  const sigCheck = verifyFeishuDuplexSignature({
    secret: params.secret,
    timestamp: params.timestamp,
    nonce: params.nonce,
    rawBody: params.rawBody,
    signature: params.signature,
    nowMs: params.nowMs,
  });
  if (!sigCheck.valid) {
    throw new DefectFeishuError(
      sigCheck.code ?? 'CALLBACK_SIGNATURE_INVALID',
      sigCheck.status ?? 401,
      sigCheck.message ?? '飞书回调签名验真失败',
    );
  }
}

export interface NormalizedApprovalCallbackPayload {
  cardToken: string;
  decision: 'approve' | 'reject';
  actorUserId: string;
  actorName: string;
  actorOpenId?: string;
  comment?: string;
}

function isNativeFeishuCardEnvelope(raw: unknown): raw is Record<string, any> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, any>;
  if (obj.event && typeof obj.event === 'object' && obj.event.action?.value) return true;
  if (obj.action && typeof obj.action === 'object' && obj.action.value) return true;
  return false;
}

/**
 * Normalizes BOTH native Feishu Interactive Card 2.0 callback envelopes (`event.action.value` +
 * `event.operator.open_id`/`union_id` mapped via DB) AND flat duplex gateway payloads.
 */
export async function normalizeApprovalCallbackPayload(
  db: Database,
  parsedRaw: unknown,
): Promise<NormalizedApprovalCallbackPayload> {
  if (!isNativeFeishuCardEnvelope(parsedRaw)) {
    const parsed = FeishuApprovalCallbackBodySchema.safeParse(parsedRaw);
    if (!parsed.success) {
      throw new DefectFeishuError(
        'INVALID_CALLBACK_PAYLOAD',
        400,
        `飞书审批回调载荷校验失败：${parsed.error.issues[0]?.message ?? '格式错误'}`,
        { issues: parsed.error.issues.slice(0, 8) },
      );
    }
    const payload = parsed.data;
    return {
      cardToken: payload.cardToken,
      decision: payload.decision,
      actorUserId: String(payload.actorUserId).trim(),
      actorName: validateDecidedByName(payload.actorName),
      actorOpenId: payload.actorOpenId,
      comment: payload.comment,
    };
  }

  const eventObj =
    parsedRaw.event && typeof parsedRaw.event === 'object'
      ? (parsedRaw.event as Record<string, any>)
      : null;
  const actionObj = (eventObj?.action ?? parsedRaw.action) as Record<string, any> | undefined;
  const actionValue =
    actionObj?.value && typeof actionObj.value === 'object'
      ? (actionObj.value as Record<string, any>)
      : null;
  if (!actionValue) {
    throw new DefectFeishuError('INVALID_CALLBACK_PAYLOAD', 400, '飞书交互卡片回调缺少 action.value');
  }

  const cardToken = String(actionValue.cardToken ?? actionValue.card_token ?? '').trim();
  const decisionRaw = String(actionValue.decision ?? '').trim().toLowerCase();
  if (!cardToken || cardToken.length < 8 || (decisionRaw !== 'approve' && decisionRaw !== 'reject')) {
    throw new DefectFeishuError(
      'INVALID_CALLBACK_PAYLOAD',
      400,
      '飞书交互卡片 action.value 缺少有效的 cardToken 或 decision',
    );
  }

  const operatorObj = (eventObj?.operator ?? parsedRaw.operator ?? {}) as Record<string, any>;
  const openId = String(operatorObj.open_id ?? parsedRaw.open_id ?? '').trim();
  const unionId = String(operatorObj.union_id ?? parsedRaw.union_id ?? '').trim();
  const rawUserId = String(operatorObj.user_id ?? parsedRaw.user_id ?? '').trim();

  const resolvedUser = await resolveNocoBaseUserByFeishuIdentity(db, {
    openId: openId || undefined,
    unionId: unionId || undefined,
    userId: !openId && !unionId ? rawUserId || undefined : undefined,
  });
  if (!resolvedUser) {
    throw new DefectFeishuError(
      'ACTOR_NOT_FOUND',
      403,
      '飞书回调操作人未绑定有效的研发工作台账号，已 Fail-Closed 拒绝',
    );
  }

  const formComment =
    typeof actionObj?.form_value?.comment === 'string'
      ? actionObj.form_value.comment.trim()
      : typeof parsedRaw.comment === 'string'
        ? parsedRaw.comment.trim()
        : '';

  return {
    cardToken,
    decision: decisionRaw as 'approve' | 'reject',
    actorUserId: resolvedUser.userId,
    actorName: sanitizeActorDisplayName(resolvedUser.displayName, `审批人#${resolvedUser.userId}`),
    actorOpenId: openId || unionId || undefined,
    ...(formComment ? { comment: formComment } : {}),
  };
}
