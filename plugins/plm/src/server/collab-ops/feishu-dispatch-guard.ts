import { liveCardsEnabled } from '../wave4-readiness/sunset-controls';
import type { Database } from '@nocobase/database';
import {
  COLLAB_ENTITY_LABELS,
  ESCALATION_LEVEL_LABELS,
  type DeliveryMode,
  type EscalationEntityType,
  type EscalationLevel,
  type FeishuCardPayload,
  type FeishuDispatchOutcome,
  type FeishuGuardPolicySnapshot,
} from '../../shared/collab-ops/index';
import {
  isCollabUniqueConstraintError,
  requireCollabCollection,
  toPlainRow,
} from './errors';
import {
  confirmFeishuResponse,
  hasFeishuAppDirectAuth,
  sendFeishuDirectCard,
} from './feishu-open-client';

export interface FeishuGuardPolicy extends FeishuGuardPolicySnapshot {
  allowlist: ReadonlySet<string>;
}

export type FeishuExternalTransport = (params: {
  recipientOpenId: string;
  recipientName: string;
  card: FeishuCardPayload;
  env: Record<string, string | undefined>;
}) => Promise<{ messageId?: string; status: number }>;

export interface FeishuDispatchRequest {
  dedupeKey: string;
  entityType: EscalationEntityType;
  entityId: string;
  escalationLevel: EscalationLevel;
  recipientName: string;
  recipientOpenId?: string | null;
  deepLink: string;
  card: FeishuCardPayload;
  dryRun?: boolean;
  metadata?: Record<string, unknown>;
}

export interface FeishuDispatchOptions {
  env?: Record<string, string | undefined>;
  transport?: FeishuExternalTransport;
  fetchFn?: typeof fetch;
  now?: Date;
}

/**
 * Reads the night-mode anti-disturbance Feishu outbound policy from environment variables.
 * Safe-by-default: unless `RD_FEISHU_NOTIFY_LIVE === 'true'` AND either a non-empty
 * `RD_FEISHU_NOTIFY_ALLOWLIST` or explicit webhook broadcast permission is configured,
 * all outbound calls remain strictly in dry-run preview mode.
 */
export function readFeishuGuardPolicy(
  env: Record<string, string | undefined> = process.env,
  directTransport = false,
): FeishuGuardPolicy {
  const liveEnabled = String(env.RD_FEISHU_NOTIFY_LIVE ?? '').trim().toLowerCase() === 'true';
  const allowAll = !directTransport && !hasFeishuAppDirectAuth(env) && Boolean(env.RD_FEISHU_WEBHOOK_URL?.trim()) &&
    String(env.RD_FEISHU_ALLOW_ALL ?? '').trim().toLowerCase() === 'true';
  const rawAllowlist = String(env.RD_FEISHU_NOTIFY_ALLOWLIST ?? '');
  const allowlist = new Set(
    rawAllowlist
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

  const safeDefaultActive = !liveEnabled || (!allowAll && allowlist.size === 0);
  let modeLabel: string;
  if (!liveEnabled) {
    modeLabel = '通宵防打扰保护开启 · 默认干跑预演 (LIVE=false)';
  } else if (allowAll) {
    modeLabel = '全员实时外发已显式开启 (ALLOW_ALL=true)';
  } else if (allowlist.size === 0) {
    modeLabel = '白名单为空 · 自动降级为干跑预演';
  } else {
    modeLabel = `白名单受控直达模式（已授权 ${allowlist.size} 个接收标识）`;
  }

  return {
    liveEnabled,
    allowAll,
    allowlistCount: allowlist.size,
    safeDefaultActive,
    modeLabel,
    allowlist,
  };
}

export function toPolicySnapshot(policy: FeishuGuardPolicy): FeishuGuardPolicySnapshot {
  return {
    liveEnabled: policy.liveEnabled,
    allowAll: policy.allowAll,
    allowlistCount: policy.allowlistCount,
    safeDefaultActive: policy.safeDefaultActive,
    modeLabel: policy.modeLabel,
  };
}

/**
 * Pure P0 decision engine: determines whether an outbound Feishu message may be transmitted.
 * NEVER authorizes live delivery when `dryRun` is true, `RD_FEISHU_NOTIFY_LIVE !== 'true'`,
 * or a direct recipient is absent from `RD_FEISHU_NOTIFY_ALLOWLIST`.
 */
export function decideFeishuDeliveryMode(params: {
  directTransport?: boolean;
  dryRun?: boolean;
  recipientOpenId?: string | null;
  env?: Record<string, string | undefined>;
}): {
  deliveryMode: DeliveryMode;
  shouldTransmit: boolean;
  reason: string;
  policy: FeishuGuardPolicy;
} {
  const policy = readFeishuGuardPolicy(params.env, params.directTransport);
  const cleanOpenId = typeof params.recipientOpenId === 'string' ? params.recipientOpenId.trim() : '';

  if (params.dryRun === true) {
    return {
      deliveryMode: 'dry_run',
      shouldTransmit: false,
      reason: '请求显式启用干跑预演（dryRun=true），仅落库审计与卡片预览',
      policy,
    };
  }

  if (!policy.liveEnabled) {
    return {
      deliveryMode: 'dry_run',
      shouldTransmit: false,
      reason: 'RD_FEISHU_NOTIFY_LIVE 未开启，通宵防打扰硬闸自动拦截为干跑预演',
      policy,
    };
  }

  if (policy.allowAll) {
    if (!cleanOpenId) {
      return {
        deliveryMode: 'dry_run',
        shouldTransmit: false,
        reason: '接收人未绑定飞书标识，自动降级为干跑预演',
        policy,
      };
    }
    return {
      deliveryMode: 'live_sent',
      shouldTransmit: true,
      reason: 'RD_FEISHU_NOTIFY_LIVE 与 RD_FEISHU_ALLOW_ALL 均已显式开启，执行实时直达',
      policy,
    };
  }

  if (policy.allowlist.size === 0) {
    return {
      deliveryMode: 'dry_run',
      shouldTransmit: false,
      reason: 'RD_FEISHU_NOTIFY_ALLOWLIST 未配置，安全硬闸自动视为干跑预演',
      policy,
    };
  }

  if (cleanOpenId && policy.allowlist.has(cleanOpenId)) {
    return {
      deliveryMode: 'allowlist_sent',
      shouldTransmit: true,
      reason: '接收人命中白名单且 LIVE 模式已开启，执行受控直达',
      policy,
    };
  }

  return {
    deliveryMode: 'blocked_non_allowlist',
    shouldTransmit: false,
    reason: '接收人未在 RD_FEISHU_NOTIFY_ALLOWLIST 白名单中，已强制阻断真实外发',
    policy,
  };
}

async function defaultFeishuTransport(params: {
  recipientOpenId: string;
  recipientName: string;
  card: FeishuCardPayload;
  env: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  nowMs?: number;
}): Promise<{ messageId?: string; status: number }> {
  const webhookUrl = String(params.env.RD_FEISHU_WEBHOOK_URL ?? '').trim();

  if (hasFeishuAppDirectAuth(params.env)) {
    return sendFeishuDirectCard({
      receiveId: params.recipientOpenId,
      card: params.card,
      env: params.env,
      fetchFn: params.fetchFn,
      nowMs: params.nowMs,
    });
  }

  if (webhookUrl) {
    const doFetch = params.fetchFn ?? fetch;
    const res = await doFetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msg_type: 'interactive',
        card: params.card,
      }),
    });
    await confirmFeishuResponse(res);
    return { status: res.status };
  }

  throw new Error('Feishu transport unavailable');
}

export function buildMentionFeishuCard(params: {
  entityType: EscalationEntityType;
  entityId: string;
  entityTitle?: string;
  authorName: string;
  recipientName: string;
  commentExcerpt: string;
  deepLink: string;
}): FeishuCardPayload {
  const entityLabel = COLLAB_ENTITY_LABELS[params.entityType] ?? params.entityType;
  const displayTitle = params.entityTitle?.trim()
    ? `${entityLabel} · ${params.entityTitle.trim()}`
    : `${entityLabel} #${params.entityId}`;
  const snippet =
    params.commentExcerpt.length > 240
      ? `${params.commentExcerpt.slice(0, 237)}...`
      : params.commentExcerpt;

  return {
    schema: '2.0',
    config: { wide_screen_mode: true, update_multi: false },
    header: {
      template: 'indigo',
      title: {
        tag: 'plain_text',
        content: `${params.authorName} 在评论中 @了 ${params.recipientName}`,
      },
      subtitle: {
        tag: 'plain_text',
        content: displayTitle,
      },
    },
    body: {
      elements: [
        {
          tag: 'markdown',
          content: `**对象**：${displayTitle}\n**评论人**：${params.authorName}\n**内容摘要**：\n> ${snippet}`,
        },
        {
          tag: 'action',
          actions: [
            {
              tag: 'button',
              type: 'primary',
              text: { tag: 'plain_text', content: '前往研发工作台回复' },
              url: params.deepLink,
            },
          ],
        },
      ],
    },
  };
}

export function buildEscalationFeishuCard(params: {
  entityType: EscalationEntityType;
  entityId: string;
  entityTitle: string;
  escalationLevel: EscalationLevel;
  recipientName: string;
  dueDate: string;
  overdueDays: number;
  deepLink: string;
}): FeishuCardPayload {
  const entityLabel = COLLAB_ENTITY_LABELS[params.entityType] ?? params.entityType;
  const levelLabel = ESCALATION_LEVEL_LABELS[params.escalationLevel];
  const template =
    params.escalationLevel === 'L3_manager'
      ? 'red'
      : params.escalationLevel === 'L2_overdue'
        ? 'orange'
        : 'blue';
  const timingDesc =
    params.overdueDays > 0
      ? `已逾期 **${params.overdueDays} 天**（计划日期：${params.dueDate}）`
      : params.overdueDays === 0
        ? `**今日到期**（计划日期：${params.dueDate}）`
        : `距到期仅剩 **${Math.abs(params.overdueDays)} 天**（计划日期：${params.dueDate}）`;

  return {
    schema: '2.0',
    config: { wide_screen_mode: true, update_multi: false },
    header: {
      template,
      title: {
        tag: 'plain_text',
        content: `[${levelLabel}] ${entityLabel}催办提醒`,
      },
      subtitle: {
        tag: 'plain_text',
        content: `${params.entityTitle} (${params.entityId})`,
      },
    },
    body: {
      elements: [
        {
          tag: 'markdown',
          content: `**对象**：${entityLabel} · ${params.entityTitle}\n**编号**：${params.entityId}\n**通知对象**：${params.recipientName}\n**时效状态**：${timingDesc}`,
        },
        {
          tag: 'action',
          actions: [
            {
              tag: 'button',
              type: 'primary',
              text: { tag: 'plain_text', content: '立即前往研发工作台处理' },
              url: params.deepLink,
            },
          ],
        },
      ],
    },
  };
}

/**
 * Unified P0 dispatch hard gate for ALL outbound Feishu cards (comment @mentions & escalations).
 * Records every attempt (including dry_run & blocked_non_allowlist) into `rd_escalation_logs`
 * with full card preview and catches `23505` unique conflicts safely for strict idempotency.
 */
export async function dispatchFeishuCardSafely(
  db: Database,
  request: FeishuDispatchRequest,
  options: FeishuDispatchOptions = {},
): Promise<FeishuDispatchOutcome> {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const cleanOpenId =
    typeof request.recipientOpenId === 'string' && request.recipientOpenId.trim()
      ? request.recipientOpenId.trim()
      : null;

  let decision = decideFeishuDeliveryMode({
    dryRun: request.dryRun,
    recipientOpenId: cleanOpenId,
    // A custom transport also targets one recipient. Broadcast permission is webhook-only.
    directTransport: Boolean(options.transport),
    env,
  });

  if (decision.shouldTransmit) {
    const configured = options.transport || hasFeishuAppDirectAuth(env) || env.RD_FEISHU_WEBHOOK_URL?.trim();
    if (!configured || !(await liveCardsEnabled(db))) {
      decision = {
        ...decision, deliveryMode: 'dry_run', shouldTransmit: false,
        reason: configured ? '实时卡片策略未开启或不可读取' : '未配置飞书投递通道',
      };
    }
  }

  const logCol = requireCollabCollection(db, 'rd_escalation_logs');

  // Pre-check idempotency by dedupe_key BEFORE any external transmission
  const existing = await logCol.model.findOne({
    where: { dedupe_key: request.dedupeKey },
  });
  if (existing) {
    const plain = toPlainRow(existing);
    return {
      deliveryMode: (plain.delivery_mode as DeliveryMode) ?? decision.deliveryMode,
      sent: false,
      deduped: true,
      logId: Number(plain.id) || null,
      dedupeKey: request.dedupeKey,
      entityType: request.entityType,
      entityId: request.entityId,
      escalationLevel: request.escalationLevel,
      recipientName: String(plain.recipient_name ?? request.recipientName),
      recipientOpenId: plain.recipient_open_id ? String(plain.recipient_open_id) : cleanOpenId,
      deepLink: String(plain.deep_link ?? request.deepLink),
      cardPreview: request.card,
      reason: '命中同日唯一去重键（dedupe_key），已跳过重复外发',
    };
  }

  let logRow: Record<string, any>;
  try {
    const created = await logCol.model.create({
      dedupe_key: request.dedupeKey,
      entity_type: request.entityType,
      entity_id: request.entityId,
      escalation_level: request.escalationLevel,
      recipient_name: request.recipientName,
      recipient_open_id: ['timesheet', 'ecr'].includes(request.entityType) ||
        request.metadata?.trigger === 'task_assignment' ? null : cleanOpenId,
      deep_link: request.deepLink,
      delivery_mode: decision.deliveryMode,
      payload_json: {
        card: request.card,
        reason: decision.reason,
        policy: toPolicySnapshot(decision.policy),
        ...(request.metadata ?? {}),
      },
      created_at: now,
    });
    logRow = toPlainRow(created);
  } catch (err) {
    if (isCollabUniqueConstraintError(err)) {
      return {
        deliveryMode: decision.deliveryMode,
        sent: false,
        deduped: true,
        logId: null,
        dedupeKey: request.dedupeKey,
        entityType: request.entityType,
        entityId: request.entityId,
        escalationLevel: request.escalationLevel,
        recipientName: request.recipientName,
        recipientOpenId: cleanOpenId,
        deepLink: request.deepLink,
        cardPreview: request.card,
        reason: '并发触发唯一键冲突（23505），已安全幂等去重且未重复外发',
      };
    }
    throw err;
  }

  let sent = false;
  if (decision.shouldTransmit && cleanOpenId) {
    if (options.transport) {
      const result = await options.transport({
        recipientOpenId: cleanOpenId,
        recipientName: request.recipientName,
        card: request.card,
        env,
      });
      if (!(result.status >= 200 && result.status < 300)) throw new Error('Feishu transport failed');
    } else {
      await defaultFeishuTransport({
        recipientOpenId: cleanOpenId,
        recipientName: request.recipientName,
        card: request.card,
        env,
        fetchFn: options.fetchFn,
        nowMs: now.getTime(),
      });
    }
    sent = true;
  }

  return {
    deliveryMode: decision.deliveryMode,
    sent,
    deduped: false,
    logId: Number(logRow.id) || null,
    dedupeKey: request.dedupeKey,
    entityType: request.entityType,
    entityId: request.entityId,
    escalationLevel: request.escalationLevel,
    recipientName: request.recipientName,
    recipientOpenId: cleanOpenId,
    deepLink: request.deepLink,
    cardPreview: request.card,
    reason: decision.reason,
  };
}
