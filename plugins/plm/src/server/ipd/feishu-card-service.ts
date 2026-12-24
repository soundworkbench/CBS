import { canPlmAction } from '../rbac-policy';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  FeishuCardCallbackInputSchema,
  IpdFeishuCardActionPayloadSchema,
  IpdFeishuCardActionSchema,
  type FeishuCardCallbackInput,
  type IpdActor,
  type IpdFeishuCardAction,
  type IpdFeishuCardActionPayload,
  type IpdFeishuCardKind,
  type IpdNodeAuditLog,
  type IpdTrGateVerdict,
  type IpdWorkflowNodeRecord,
} from '../../shared/ipd/index';
import {
  IpdServiceError,
  assertZeroPiiPayload,
  requireCollection,
  toPlainRow,
} from './ipd-error';
import { updateWorkflowNode } from './ipd-engine-service';
import { approveTrGate } from './tr-gate-service';

const DEFAULT_CARD_ACTION_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_CARD_ACTION_TTL_MS = 72 * 60 * 60 * 1000;
const MIN_HMAC_SECRET_BYTES = 32;
const FEISHU_WEBHOOK_REPLAY_WINDOW_MS = 5 * 60 * 1000;

function canonicalizeCardActionPayload(payload: IpdFeishuCardActionPayload): string {
  return [
    payload.action,
    payload.projectId,
    payload.nodeKey,
    String(payload.expectedLockVersion),
    payload.targetUserId,
    payload.decision ?? '',
    payload.targetStatus ?? '',
    payload.nonce,
    String(payload.issuedAt),
    String(payload.expiresAt),
  ].join('|');
}

function assertStrongSecret(secret: string): void {
  if (!secret || Buffer.byteLength(secret.trim(), 'utf8') < MIN_HMAC_SECRET_BYTES) {
    throw new IpdServiceError(
      'CARD_SECRET_MISSING',
      500,
      `飞书卡片 HMAC 签名密钥未配置或长度不足（至少 ${MIN_HMAC_SECRET_BYTES} 字节）`,
    );
  }
}

function computeActionHmacHex(payload: IpdFeishuCardActionPayload, secret: string): string {
  const canonical = canonicalizeCardActionPayload(payload);
  return createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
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

/**
 * Signs a Feishu Interactive Card action payload bound to a specific intended `targetUserId`
 * with HMAC-SHA256 (>=32-byte secret), random nonce, and bounded TTL (default 48h, max 72h).
 */
export function signCardAction(
  input: Omit<IpdFeishuCardActionPayload, 'nonce' | 'issuedAt' | 'expiresAt'> & {
    nonce?: string;
    issuedAt?: number;
    expiresAt?: number;
    ttlMs?: number;
  },
  secret: string,
  nowMs = Date.now(),
): IpdFeishuCardAction {
  assertStrongSecret(secret);

  const issuedAt = input.issuedAt ?? nowMs;
  const boundedTtl = Math.min(
    Math.max(1, input.ttlMs ?? DEFAULT_CARD_ACTION_TTL_MS),
    MAX_CARD_ACTION_TTL_MS,
  );
  const expiresAt = input.expiresAt ?? issuedAt + boundedTtl;
  if (expiresAt - issuedAt > MAX_CARD_ACTION_TTL_MS) {
    throw new IpdServiceError(
      'CARD_TTL_EXCEEDED',
      400,
      '飞书卡片操作令牌有效期不得超过 72 小时',
    );
  }
  const nonce = input.nonce ?? randomBytes(16).toString('hex');

  const payload = IpdFeishuCardActionPayloadSchema.parse({
    action: input.action,
    projectId: input.projectId,
    nodeKey: input.nodeKey,
    expectedLockVersion: input.expectedLockVersion,
    targetUserId: input.targetUserId,
    ...(input.decision ? { decision: input.decision } : {}),
    ...(input.targetStatus ? { targetStatus: input.targetStatus } : {}),
    nonce,
    issuedAt,
    expiresAt,
  });

  const signature = computeActionHmacHex(payload, secret);
  return { ...payload, signature };
}

export interface VerifyCardActionResult {
  valid: boolean;
  reason?:
    | 'CARD_SECRET_MISSING'
    | 'CARD_ACTION_MALFORMED'
    | 'CARD_ACTION_EXPIRED'
    | 'CARD_SIGNATURE_INVALID';
  payload?: IpdFeishuCardActionPayload;
}

/**
 * Timing-safe verification of a signed Feishu card action token (schema, TTL, and HMAC-SHA256).
 */
export function verifyCardAction(
  signedAction: unknown,
  secret: string,
  nowMs = Date.now(),
): VerifyCardActionResult {
  if (!secret || Buffer.byteLength(secret.trim(), 'utf8') < MIN_HMAC_SECRET_BYTES) {
    return { valid: false, reason: 'CARD_SECRET_MISSING' };
  }
  const parsed = IpdFeishuCardActionSchema.safeParse(signedAction);
  if (!parsed.success) {
    return { valid: false, reason: 'CARD_ACTION_MALFORMED' };
  }
  const { signature, ...payload } = parsed.data;
  if (nowMs > payload.expiresAt || payload.issuedAt > payload.expiresAt) {
    return { valid: false, reason: 'CARD_ACTION_EXPIRED' };
  }
  const expected = computeActionHmacHex(payload, secret);
  if (!timingSafeHexEqual(expected, signature.toLowerCase())) {
    return { valid: false, reason: 'CARD_SIGNATURE_INVALID' };
  }
  return { valid: true, payload };
}

/**
 * Verifies Feishu Open Platform X-Lark-Signature webhook header with ±5 minute anti-replay window.
 */
export function verifyFeishuWebhookSignature(params: {
  timestamp: string;
  nonce: string;
  encryptKey: string;
  rawBody: string;
  signature: string;
  nowMs?: number;
}): boolean {
  const { timestamp, nonce, encryptKey, rawBody, signature, nowMs = Date.now() } = params;
  if (!timestamp || !nonce || !encryptKey || !signature) return false;
  const tsSec = Number(timestamp);
  if (!Number.isFinite(tsSec)) return false;
  const deltaMs = Math.abs(nowMs - tsSec * 1000);
  if (deltaMs > FEISHU_WEBHOOK_REPLAY_WINDOW_MS) return false;

  const expected = createHash('sha256')
    .update(`${timestamp}${nonce}${encryptKey}${rawBody}`, 'utf8')
    .digest('hex');
  return timingSafeHexEqual(expected, signature.toLowerCase());
}

export const IPD_ROLE_ALIAS_MAP: Readonly<Record<string, string>> = {
  rd_pmo: 'PMO',
  rd_pm: '项目经理',
  rd_line_owner: '产线负责人',
  rd_manager: '研发经理',
  pmo: 'PMO',
  pdt_manager: 'PDT经理',
  lpdt: 'LPDT',
  tr_reviewer: 'TR评审专家',
  rd_engineer: '研发工程师',
  hw_engineer: '硬件工程师',
  me_engineer: '结构工程师',
  sw_engineer: '软件工程师',
  qa_lead: '测试负责人',
};

/**
 * Normalizes raw NocoBase role identifiers to IPD domain roles while strictly
 * stripping `'root'` so super-admin accounts cannot bypass IPD domain role checks.
 */
export function normalizeIpdDomainRoles(rawRoles: readonly string[]): string[] {
  const out = new Set<string>();
  for (const raw of rawRoles) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed || trimmed === 'root') continue;
    out.add(trimmed);
    const mapped = IPD_ROLE_ALIAS_MAP[trimmed.toLowerCase()];
    if (mapped) out.add(mapped);
  }
  return Array.from(out);
}

/**
 * Server-side DB role resolver for an authenticated internal userId (never trusts client claims).
 * Strips `'root'` from domain approval pools so privileged admin roles cannot bypass IPD role checks.
 */
export async function resolveServerActorFromDb(
  db: Database,
  verifiedUserId: string,
): Promise<IpdActor> {
  const cleanUserId = verifiedUserId.trim();
  if (!cleanUserId) {
    throw new IpdServiceError('ACTOR_UNAUTHENTICATED', 403, '未提供已认证的内部用户 ID');
  }

  const rawRoles = new Set<string>();
  const rolesUsersCol = db.getCollection('rolesUsers');
  if (rolesUsersCol) {
    const rows = await rolesUsersCol.model.findAll({ where: { userId: cleanUserId } });
    for (const r of rows) {
      const p = toPlainRow(r);
      const roleName = String(p.roleName ?? p.role_name ?? '').trim();
      if (roleName && roleName !== 'root') rawRoles.add(roleName);
    }
  } else if (typeof db.getRepository === 'function') {
    try {
      const repo = db.getRepository('rolesUsers');
      const rows = await repo.find({ filter: { userId: cleanUserId } });
      for (const r of rows ?? []) {
        const p = toPlainRow(r);
        const roleName = String(p.roleName ?? p.role_name ?? '').trim();
        if (roleName && roleName !== 'root') rawRoles.add(roleName);
      }
    } catch {
      // Fail closed with empty role set
    }
  }

  const roleList = normalizeIpdDomainRoles(Array.from(rawRoles));
  if (roleList.length === 0) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHORIZED',
      403,
      `用户 ${cleanUserId} 在服务端权限库中无有效研发角色`,
      { userId: cleanUserId },
    );
  }

  return {
    userId: cleanUserId,
    role: roleList[0]!,
    authorizedRoles: roleList,
  };
}

// ==================== Feishu Interactive Card JSON 2.0 Builder ====================

export interface FeishuCardJson20 {
  schema: '2.0';
  config: {
    wide_screen_mode: boolean;
    update_multi: boolean;
  };
  header: {
    template: 'blue' | 'green' | 'orange' | 'red' | 'wathet' | 'grey';
    title: {
      tag: 'plain_text';
      content: string;
    };
    subtitle?: {
      tag: 'plain_text';
      content: string;
    };
  };
  body: {
    elements: Array<Record<string, unknown>>;
  };
}

export interface BuildIpdFeishuCardPayload {
  projectId: string;
  projectName: string;
  nodeKey: string;
  nodeName: string;
  stageName?: string;
  ownerRole: string;
  lockVersion: number;
  targetUserId?: string;
  plannedEnd?: string | null;
  delayDays?: number;
  verdict?: IpdTrGateVerdict;
  noticeTitle?: string;
  noticeBody?: string;
  noticeTone?: 'success' | 'warning' | 'danger' | 'info';
  workbenchUrl?: string;
}

/**
 * Pure builder generating valid Feishu Interactive Card JSON 2.0 with zero PII
 * and HMAC-SHA256 signed recipient-bound interactive actions (when `secret` + `targetUserId` supplied).
 */
export function buildIpdFeishuCard(
  kind: IpdFeishuCardKind,
  payload: BuildIpdFeishuCardPayload,
  secret?: string,
  nowMs = Date.now(),
): FeishuCardJson20 {
  assertZeroPiiPayload(
    {
      projectName: payload.projectName,
      nodeName: payload.nodeName,
      ownerRole: payload.ownerRole,
      noticeTitle: payload.noticeTitle,
      noticeBody: payload.noticeBody,
    },
    '飞书交互卡片载荷',
  );

  const elements: Array<Record<string, unknown>> = [];

  if (kind === 'tr_review') {
    const verdict = payload.verdict;
    const canPass = verdict ? verdict.canPass : true;
    const blockerCount = verdict ? verdict.blockers.length : 0;
    const vetoCount = verdict ? verdict.vetoFailures.length : 0;

    elements.push({
      tag: 'markdown',
      content: [
        `**项目**：${payload.projectName}（\`${payload.projectId}\`）`,
        `**阶段评审节点**：${payload.nodeName}${payload.stageName ? ` · ${payload.stageName}` : ''}`,
        `**责任角色**：${payload.ownerRole} · **版本**：\`v${payload.lockVersion}\``,
        verdict
          ? `**准出核验结论**：${
              canPass
                ? `全部通过（${verdict.summary.passedChecks}/${verdict.summary.totalChecks}）`
                : `存在 ${blockerCount} 项红灯阻断（含 ${vetoCount} 项一票否决）`
            }`
          : '**准出核验状态**：待核验',
      ].join('\n'),
    });

    if (verdict && verdict.blockers.length > 0) {
      const blockerLines = verdict.blockers
        .slice(0, 6)
        .map((b) => `- ${b.isVeto ? '**[一票否决]** ' : ''}${b.label}：${b.detail}`);
      elements.push({
        tag: 'markdown',
        content: `**阻断项明细**：\n${blockerLines.join('\n')}`,
      });
    }

    if (secret && payload.targetUserId) {
      const approveAction = signCardAction(
        {
          action: 'approve_tr',
          projectId: payload.projectId,
          nodeKey: payload.nodeKey,
          expectedLockVersion: payload.lockVersion,
          targetUserId: payload.targetUserId,
          decision: 'approve',
        },
        secret,
        nowMs,
      );
      const rejectAction = signCardAction(
        {
          action: 'reject_tr',
          projectId: payload.projectId,
          nodeKey: payload.nodeKey,
          expectedLockVersion: payload.lockVersion,
          targetUserId: payload.targetUserId,
          decision: 'reject',
        },
        secret,
        nowMs,
      );

      elements.push({
        tag: 'column_set',
        flex_mode: 'none',
        columns: [
          {
            tag: 'column',
            width: 'auto',
            elements: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: canPass ? '同意放行' : '核验未通过（复检）' },
                type: canPass ? 'primary' : 'default',
                value: approveAction,
              },
            ],
          },
          {
            tag: 'column',
            width: 'auto',
            elements: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '退回整改' },
                type: 'danger',
                value: rejectAction,
              },
            ],
          },
        ],
      });
    }

    return {
      schema: '2.0',
      config: { wide_screen_mode: true, update_multi: true },
      header: {
        template: canPass ? 'blue' : 'red',
        title: { tag: 'plain_text', content: `IPD 阶段评审待决策 · ${payload.nodeName}` },
        subtitle: { tag: 'plain_text', content: payload.projectName },
      },
      body: { elements },
    };
  }

  if (kind === 'node_assignment') {
    elements.push({
      tag: 'markdown',
      content: [
        `**项目**：${payload.projectName}（\`${payload.projectId}\`）`,
        `**任务节点**：${payload.nodeName}`,
        `**责任角色**：${payload.ownerRole}`,
        `**计划完成**：${payload.plannedEnd ?? '未排期'} · **版本**：\`v${payload.lockVersion}\``,
      ].join('\n'),
    });

    if (secret && payload.targetUserId) {
      const startAction = signCardAction(
        {
          action: 'update_status',
          projectId: payload.projectId,
          nodeKey: payload.nodeKey,
          expectedLockVersion: payload.lockVersion,
          targetUserId: payload.targetUserId,
          targetStatus: 'in_progress',
        },
        secret,
        nowMs,
      );
      const submitReviewAction = signCardAction(
        {
          action: 'update_status',
          projectId: payload.projectId,
          nodeKey: payload.nodeKey,
          expectedLockVersion: payload.lockVersion,
          targetUserId: payload.targetUserId,
          targetStatus: 'pre_review',
        },
        secret,
        nowMs,
      );

      elements.push({
        tag: 'column_set',
        flex_mode: 'none',
        columns: [
          {
            tag: 'column',
            width: 'auto',
            elements: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '开始执行' },
                type: 'primary',
                value: startAction,
              },
            ],
          },
          {
            tag: 'column',
            width: 'auto',
            elements: [
              {
                tag: 'button',
                text: { tag: 'plain_text', content: '提交预评审' },
                type: 'default',
                value: submitReviewAction,
              },
            ],
          },
        ],
      });
    }

    return {
      schema: '2.0',
      config: { wide_screen_mode: true, update_multi: true },
      header: {
        template: 'wathet',
        title: { tag: 'plain_text', content: `IPD 节点指派通知 · ${payload.nodeName}` },
        subtitle: { tag: 'plain_text', content: payload.projectName },
      },
      body: { elements },
    };
  }

  if (kind === 'delay_alert') {
    elements.push({
      tag: 'markdown',
      content: [
        `**项目**：${payload.projectName}（\`${payload.projectId}\`）`,
        `**延期节点**：${payload.nodeName}（责任角色：${payload.ownerRole}）`,
        `**已超期**：${payload.delayDays ?? 0} 天（原计划：${payload.plannedEnd ?? '未排期'}）`,
      ].join('\n'),
    });

    return {
      schema: '2.0',
      config: { wide_screen_mode: true, update_multi: true },
      header: {
        template: 'orange',
        title: { tag: 'plain_text', content: `IPD 节点延期预警 · ${payload.nodeName}` },
        subtitle: { tag: 'plain_text', content: payload.projectName },
      },
      body: { elements },
    };
  }

  const tone = payload.noticeTone ?? 'info';
  const templateColor: FeishuCardJson20['header']['template'] =
    tone === 'success'
      ? 'green'
      : tone === 'danger'
        ? 'red'
        : tone === 'warning'
          ? 'orange'
          : 'blue';

  elements.push({
    tag: 'markdown',
    content: [
      `**项目**：${payload.projectName}（\`${payload.projectId}\`）`,
      `**节点**：${payload.nodeName} · **当前版本**：\`v${payload.lockVersion}\``,
      payload.noticeBody ?? '状态已同步更新。',
    ].join('\n'),
  });

  if (payload.verdict && payload.verdict.blockers.length > 0) {
    const lines = payload.verdict.blockers
      .slice(0, 6)
      .map((b) => `- ${b.isVeto ? '**[一票否决]** ' : ''}${b.label}：${b.detail}`);
    elements.push({
      tag: 'markdown',
      content: `**阻断清单**：\n${lines.join('\n')}`,
    });
  }

  return {
    schema: '2.0',
    config: { wide_screen_mode: true, update_multi: true },
    header: {
      template: templateColor,
      title: {
        tag: 'plain_text',
        content: payload.noticeTitle ?? `IPD 卡片回写结果 · ${payload.nodeName}`,
      },
      subtitle: { tag: 'plain_text', content: payload.projectName },
    },
    body: { elements },
  };
}

// ==================== Feishu Card Callback Handler ====================

export interface HandleFeishuCardCallbackOptions {
  nowMs?: number;
}

export interface HandleFeishuCardCallbackResult {
  ok: boolean;
  replayed: boolean;
  outcome: 'applied' | 'replayed' | 'version_conflict' | 'tr_gate_blocked';
  idempotencyKey: string;
  errorCode?: string;
  message: string;
  node?: IpdWorkflowNodeRecord;
  verdict?: IpdTrGateVerdict;
  auditLog?: IpdNodeAuditLog;
  card: FeishuCardJson20;
}

/**
 * Derives idempotency key strictly from the HMAC-signed nonce & signature.
 * Unsigned fields like `openMessageId` can NEVER alter the key to bypass replay protection.
 */
export function buildSignedCallbackIdempotencyKey(action: IpdFeishuCardAction): string {
  return (
    'feishu:' +
    createHash('sha256').update(`${action.nonce}:${action.signature.toLowerCase()}`, 'utf8').digest('hex')
  );
}

function sanitizeServerActorRoles(actor: IpdActor): IpdActor {
  const cleanRoles = Array.from(
    new Set([actor.role, ...(actor.authorizedRoles ?? [])].map((r) => r.trim()).filter((r) => r && r !== 'root')),
  );
  return {
    userId: actor.userId ? actor.userId.trim() : null,
    role: cleanRoles[0] ?? '',
    authorizedRoles: cleanRoles,
  };
}

/**
 * Verifies HMAC-SHA256 card action signature, enforces server-resolved actor identity & recipient
 * token binding (NEVER trusting client payload roles), executes atomic nonce/idempotency consumption
 * inside the mutation transaction, and returns updated Card JSON 2.0.
 */
export async function handleFeishuCardCallback(
  db: Database,
  rawCallbackPayload: FeishuCardCallbackInput,
  serverResolvedActor: IpdActor,
  secret: string,
  options: HandleFeishuCardCallbackOptions = {},
): Promise<HandleFeishuCardCallbackResult> {
  const parsed = FeishuCardCallbackInputSchema.safeParse(rawCallbackPayload);
  if (!parsed.success) {
    throw new IpdServiceError(
      'INVALID_CALLBACK_PAYLOAD',
      400,
      `飞书卡片回调载荷格式无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  if (input.comment) {
    assertZeroPiiPayload({ comment: input.comment }, '飞书卡片回调备注');
  }
  const nowMs = options.nowMs ?? Date.now();

  // 1. Verify HMAC-SHA256 signature & TTL
  const verified = verifyCardAction(input.action, secret, nowMs);
  if (!verified.valid || !verified.payload) {
    const code = verified.reason ?? 'CARD_SIGNATURE_INVALID';
    throw new IpdServiceError(
      code,
      401,
      code === 'CARD_ACTION_EXPIRED'
        ? '飞书交互卡片操作令牌已过期，请重新发起审批卡片'
        : '飞书交互卡片签名校验失败，拒绝执行',
      { reason: code },
    );
  }

  // 2. Enforce authenticated server-resolved actor (never 'root', must match signed targetUserId!)
  const actor = sanitizeServerActorRoles(serverResolvedActor);
  if (!actor.userId) {
    throw new IpdServiceError('ACTOR_UNAUTHENTICATED', 403, '飞书回调缺少服务端认证用户标识');
  }
  if (actor.userId !== verified.payload.targetUserId) {
    throw new IpdServiceError(
      'ACTOR_TOKEN_MISMATCH',
      403,
      '该交互卡片令牌绑定了指定处理人，禁止转发由他人代为操作',
      { actorUserId: actor.userId },
    );
  }
  if (!actor.role) {
    throw new IpdServiceError(
      'ACTOR_UNAUTHORIZED',
      403,
      '当前用户无有效业务角色，禁止执行卡片操作',
      { actorUserId: actor.userId },
    );
  }

  // 3. Load project & node context for card rendering and status-action authz
  const projCol = requireCollection(db, 'rd_projects');
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');

  const projRow = await projCol.model.findOne({
    where: { work_item_id: input.action.projectId },
  });
  if (!projRow) {
    throw new IpdServiceError(
      'PROJECT_NOT_FOUND',
      404,
      `未找到研发项目 ${input.action.projectId}`,
      { projectId: input.action.projectId },
    );
  }
  const project = toPlainRow(projRow);

  const nodeRow = await nodeCol.model.findOne({
    where: {
      project_work_item_id: input.action.projectId,
      node_key: input.action.nodeKey,
    },
  });
  if (!nodeRow) {
    throw new IpdServiceError(
      'NODE_NOT_FOUND',
      404,
      `项目 ${input.action.projectId} 下未找到节点 ${input.action.nodeKey}`,
      { projectId: input.action.projectId, nodeKey: input.action.nodeKey },
    );
  }
  const node = toPlainRow(nodeRow);
  const projectName = String(project.name ?? input.action.projectId);
  const nodeName = String(node.name ?? input.action.nodeKey);
  const ownerRole = String(node.owner_role ?? 'PDT经理');

  const idempotencyKey = buildSignedCallbackIdempotencyKey(input.action);

  // 4. Execute mutation atomically (nonce/idempotency check & unique audit write happen INSIDE tx under LOCK.UPDATE!)
  try {
    if (input.action.action === 'approve_tr' || input.action.action === 'reject_tr') {
      const decision =
        input.action.decision ?? (input.action.action === 'approve_tr' ? 'approve' : 'reject');
      const res = await approveTrGate(db, input.action.projectId, input.action.nodeKey, actor, {
        decision,
        comment: input.comment,
        expectedLockVersion: input.action.expectedLockVersion,
        sourceChannel: 'feishu_card',
        idempotencyKey,
      });

      if (res.idempotentReplay) {
        const card = buildIpdFeishuCard('result_notice', {
          projectId: input.action.projectId,
          projectName,
          nodeKey: input.action.nodeKey,
          nodeName,
          ownerRole,
          lockVersion: res.node.lockVersion,
          noticeTitle: `操作已受理（幂等重放）· ${nodeName}`,
          noticeBody: `该卡片操作已处理完成，当前节点状态为「${res.node.status}」，无需重复点击。`,
          noticeTone: 'info',
        });
        return {
          ok: true,
          replayed: true,
          outcome: 'replayed',
          idempotencyKey,
          message: '重复回调已原子幂等拦截，返回最新状态卡片',
          node: res.node,
          verdict: res.verdict,
          auditLog: res.auditLog,
          card,
        };
      }

      const card = buildIpdFeishuCard('result_notice', {
        projectId: input.action.projectId,
        projectName,
        nodeKey: input.action.nodeKey,
        nodeName,
        ownerRole,
        lockVersion: res.node.lockVersion,
        noticeTitle:
          decision === 'approve'
            ? `阶段评审已放行 · ${nodeName}`
            : `阶段评审已退回整改 · ${nodeName}`,
        noticeBody:
          decision === 'approve'
            ? `已由「${actor.role}」通过飞书卡片同意放行${
                res.activatedNextNodeKeys.length > 0
                  ? `，已自动激活后续节点：${res.activatedNextNodeKeys.join('、')}`
                  : ''
              }。`
            : `已由「${actor.role}」通过飞书卡片退回整改${
                input.comment ? `，意见：${input.comment}` : ''
              }。`,
        noticeTone: decision === 'approve' ? 'success' : 'warning',
      });

      return {
        ok: true,
        replayed: false,
        outcome: 'applied',
        idempotencyKey,
        message: decision === 'approve' ? '阶段评审放行成功' : '阶段评审已退回整改',
        node: res.node,
        verdict: res.verdict,
        auditLog: res.auditLog,
        card,
      };
    }

    // action === 'update_status': verify actor holds node ownerRole or TR_GATE_APPROVER_ROLES
    const actorRoles = new Set(actor.authorizedRoles ?? [actor.role]);
    const canUpdateStatus = Array.from(actorRoles).some(
      (r) => r === ownerRole || canPlmAction('ipd.gate.approve', [r]),
    );
    if (!canUpdateStatus) {
      throw new IpdServiceError(
        'ACTOR_UNAUTHORIZED',
        403,
        `当前角色「${actor.role}」无权通过卡片更新节点 ${nodeName} 的执行状态`,
        { actorRole: actor.role, ownerRole },
      );
    }

    const targetStatus = input.action.targetStatus ?? 'in_progress';
    const res = await updateWorkflowNode(
      db,
      {
        projectId: input.action.projectId,
        nodeKey: input.action.nodeKey,
        expectedLockVersion: input.action.expectedLockVersion,
        status: targetStatus,
        note: input.comment,
        sourceChannel: 'feishu_card',
        idempotencyKey,
      },
      actor,
    );

    const card = buildIpdFeishuCard('result_notice', {
      projectId: input.action.projectId,
      projectName,
      nodeKey: input.action.nodeKey,
      nodeName,
      ownerRole,
      lockVersion: res.node.lockVersion,
      noticeTitle: res.idempotentReplay
        ? `操作已受理（幂等重放）· ${nodeName}`
        : `节点状态已更新 · ${nodeName}`,
      noticeBody: res.idempotentReplay
        ? `该卡片操作已处理完成，当前节点状态为「${res.node.status}」，无需重复点击。`
        : `已由「${actor.role}」通过飞书卡片更新状态为「${res.node.status}」。`,
      noticeTone: res.idempotentReplay ? 'info' : 'success',
    });

    return {
      ok: true,
      replayed: res.idempotentReplay,
      outcome: res.idempotentReplay ? 'replayed' : 'applied',
      idempotencyKey,
      message: res.idempotentReplay
        ? '重复回调已原子幂等拦截，返回最新状态卡片'
        : `节点状态已更新为 ${res.node.status}`,
      node: res.node,
      auditLog: res.auditLog,
      card,
    };
  } catch (err) {
    if (err instanceof IpdServiceError && err.code === 'VERSION_CONFLICT') {
      const latestLock = Number(err.details?.actualLockVersion ?? node.lock_version ?? 1);
      const card = buildIpdFeishuCard('result_notice', {
        projectId: input.action.projectId,
        projectName,
        nodeKey: input.action.nodeKey,
        nodeName,
        ownerRole,
        lockVersion: latestLock,
        noticeTitle: `节点状态已变更，请刷新 · ${nodeName}`,
        noticeBody: '该节点已在研发工作台被他人更新，为防覆盖本次卡片提交未生效，请刷新查看最新状态。',
        noticeTone: 'warning',
      });
      return {
        ok: false,
        replayed: false,
        outcome: 'version_conflict',
        idempotencyKey,
        errorCode: err.code,
        message: err.message,
        card,
      };
    }

    if (err instanceof IpdServiceError && err.code === 'TR_GATE_BLOCKED') {
      const verdict = err.details?.verdict as IpdTrGateVerdict | undefined;
      const card = buildIpdFeishuCard('result_notice', {
        projectId: input.action.projectId,
        projectName,
        nodeKey: input.action.nodeKey,
        nodeName,
        ownerRole,
        lockVersion: Number(node.lock_version ?? 1),
        verdict,
        noticeTitle: `准出核验阻断，无法放行 · ${nodeName}`,
        noticeBody: err.message,
        noticeTone: 'danger',
      });
      return {
        ok: false,
        replayed: false,
        outcome: 'tr_gate_blocked',
        idempotencyKey,
        errorCode: err.code,
        message: err.message,
        verdict,
        card,
      };
    }

    throw err;
  }
}
