import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  FEISHU_APPROVAL_TARGET_LABELS,
  type FeishuApprovalTargetType,
  type FeishuDeliveryMode,
  type FeishuDuplexCardPreview,
} from '../../shared/defect-feishu/index';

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
      status: 503,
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
}): { mode: FeishuDeliveryMode; shouldPost: boolean; reason: string } {
  if (params.requestedMode === 'dry_run') {
    return { mode: 'dry_run', shouldPost: false, reason: 'explicit_dry_run' };
  }

  const webhookUrl = (params.env.RD_FEISHU_WEBHOOK_URL ?? '').trim();
  const allowlist = parseAllowlist(params.env.RD_FEISHU_APPROVAL_ALLOWLIST);
  const liveEnabled =
    (params.env.RD_FEISHU_DUPLEX_LIVE_ENABLED ?? '').trim().toLowerCase() === 'true';

  const candidates = [
    params.approverUserId != null ? String(params.approverUserId) : '',
    params.approverOpenId ?? '',
  ].filter(Boolean);
  const inAllowlist = allowlist.size > 0 && candidates.some((c) => allowlist.has(c));

  if (allowlist.size > 0 && !inAllowlist) {
    return { mode: 'dry_run', shouldPost: false, reason: 'anti_disturb_non_allowlisted' };
  }
  if (!webhookUrl) {
    return { mode: 'dry_run', shouldPost: false, reason: 'webhook_not_configured' };
  }
  if (inAllowlist) {
    return { mode: 'allowlist_sent', shouldPost: true, reason: 'allowlist_matched' };
  }
  if (liveEnabled) {
    return { mode: 'live_sent', shouldPost: true, reason: 'live_enabled' };
  }
  return { mode: 'dry_run', shouldPost: false, reason: 'anti_disturb_default_dry_run' };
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
