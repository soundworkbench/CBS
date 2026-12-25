import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  canPerformPolicyAction, productLines, rbacPolicies, workCalendar, type WorkCalendar,
} from '../../../../workbench-shell/src/shared/platform-config';
import type { McpToolActor } from '../../../../workbench-shell/src/shared/server-registry';
import { DEFAULT_DEAL_SETTINGS, validDealSettings, type DealSettings } from '../../shared/deal-domain';
import { DEFAULT_CALENDAR, hasContactData, OVERDUE_WORK_HOURS, redactContactData } from '../../shared/lead-domain';
import { DEFAULT_POOL_POLICY, validPoolPolicy, type PoolPolicy } from '../../shared/pool-domain';
import type { CrmRole } from '../../shared/roles';
import { CrmDenied, scopeKey, userId, type ActorReader, type CrmActor } from '../access';
import { LeadError } from '../lead-input';
import { createLeadStore, seesAllRegions, type Row, type Tx } from '../lead-store';
import { PoolBlocked } from '../pool-store';

export const DEFAULT_QUERY_TIMEOUT_MS = 3_000;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;

export const CRM_MCP_READ_POLICY = {
  crm_search_leads: { mcpAction: 'mcp.leads_read', businessAction: 'lead.read' },
  crm_search_accounts: { mcpAction: 'mcp.accounts_read', businessAction: 'account.read' },
  crm_get_account_snapshot: { mcpAction: 'mcp.accounts_read', businessAction: 'account.read' },
  crm_list_deals: { mcpAction: 'mcp.deals_read', businessAction: 'deal.read' },
  crm_list_deal_blockers: { mcpAction: 'mcp.deals_read', businessAction: 'deal.read' },
  crm_browse_public_pool: { mcpAction: 'mcp.pool_read', businessAction: 'pool.read' },
  crm_sales_digest: { mcpAction: 'mcp.digest_read', businessAction: 'lead.read' },
} as const;

export type CrmMcpReadToolName = keyof typeof CRM_MCP_READ_POLICY;
export const CRM_MCP_READ_TOOL_NAMES = Object.keys(CRM_MCP_READ_POLICY) as CrmMcpReadToolName[];
export const CRM_MCP_READ_ACTIONS = [
  'mcp.leads_read', 'mcp.accounts_read', 'mcp.deals_read', 'mcp.pool_read', 'mcp.digest_read',
  'lead.read', 'account.read', 'deal.read', 'pool.read',
] as const;

export class McpReadError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 503 | 504,
    readonly code: string,
  ) {
    super(code);
  }
}

const DISABLED_USER_STATUSES = new Set([
  'disabled', 'inactive', 'departed', 'resigned', 'suspended', 'locked', 'terminated',
]);

const IM_CONTACT_PATTERN = /\b(?:wxid_[a-z0-9_-]{4,}|(?:wechat|weixin|qq)\s*[:：]\s*[a-z0-9_-]{4,})\b/i;

export function assertNoContactData(value: unknown): void {
  if (typeof value === 'string') {
    const normalized = value.normalize('NFKC');
    if (hasContactData(normalized) || IM_CONTACT_PATTERN.test(normalized)) {
      throw new McpReadError(400, 'CONTACT_DATA_FORBIDDEN');
    }
    return;
  }
  if (typeof value === 'number') {
    if (hasContactData(String(value))) throw new McpReadError(400, 'CONTACT_DATA_FORBIDDEN');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) assertNoContactData(item);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      assertNoContactData(key);
      assertNoContactData(item);
    }
  }
}

const FORBIDDEN_OUTPUT_KEYS = new Set([
  'contactName', 'contact_name', 'phone', 'phoneNormalized', 'phone_normalized', 'mobile',
  'email', 'contactEmail', 'contact_email', 'imHandle', 'im_handle', 'wechat', 'contactIm', 'contact_im',
  'note', 'privateNote', 'private_note', 'recordingUrl', 'recording_url', 'recordingId', 'recording_id',
  'imageUrl', 'image_url', 'attachments', 'attachmentsJson', 'attachments_json',
  'costPrice', 'cost_price', 'floorPrice', 'floor_price', 'grossMargin', 'gross_margin',
  'unitPrice', 'unit_price', 'requirementSummary', 'requirement_summary', 'reviewSummary', 'review_summary',
  'winLossReason', 'win_loss_reason', 'firstCallAdvice', 'first_call_advice',
  'recommendedSolution', 'recommended_solution',
]);

export function sanitizeMcpOutput<T>(value: T, depth = 0): T {
  if (depth > 24 || value === null || value === undefined) return value;
  if (typeof value === 'string') return redactContactData(value) as unknown as T;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString() as unknown as T;
  if (Array.isArray(value)) return value.map(item => sanitizeMcpOutput(item, depth + 1)) as unknown as T;
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_OUTPUT_KEYS.has(key)) continue;
      out[key] = sanitizeMcpOutput(item, depth + 1);
    }
    return out as T;
  }
  return null as unknown as T;
}

const SAFE_AUDIT_ENUM_KEYS = new Set([
  'status', 'stage', 'grade', 'ownership_type', 'control_level', 'protection_state', 'scope',
  'product_line', 'region', 'target_department', 'pending_first_call', 'overdue_48h', 'protected_only',
  'is_key_deal', 'stagnant', 'closing_soon', 'include_playbook_gaps', 'limit', 'timeline_limit',
  'due_within_days', 'min_dormant_days', 'max_dormant_days', 'created_from', 'created_to', 'due_before',
]);

export function summarizeArgs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === undefined) continue;
    if (key === 'cursor') {
      summary.hasCursor = typeof value === 'string' && value.length > 0;
    } else if (key === 'keyword') {
      summary.hasKeyword = typeof value === 'string' && value.length > 0;
      summary.keywordLength = typeof value === 'string' ? value.length : 0;
    } else if (key === 'account_id' || key === 'deal_id' || key === 'parent_group_id' || key === 'protected_account_id') {
      summary['has_' + key] = true;
    } else if (SAFE_AUDIT_ENUM_KEYS.has(key)) {
      if (typeof value === 'boolean' || typeof value === 'number') {
        summary[key] = value;
      } else if (typeof value === 'string' && !hasContactData(value) && !IM_CONTACT_PATTERN.test(value)) {
        summary[key] = value.slice(0, 64);
      } else {
        summary[key] = '[redacted]';
      }
    } else {
      summary['arg_' + key.slice(0, 32)] = typeof value;
    }
  }
  return summary;
}

const cursorSecret = randomBytes(32);

function filterDigest(toolName: string, filters: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(filters).sort().map(key => [key, filters[key]]));
  return createHash('sha256').update(toolName + ':' + canonical).digest('hex').slice(0, 24);
}

function signCursorBody(body: string): string {
  return createHmac('sha256', cursorSecret).update(body).digest('base64url').slice(0, 22);
}

export function encodeCursor(toolName: string, actorId: string, filters: Record<string, unknown>, offset: number): string {
  const body = Buffer.from(JSON.stringify({
    v: 1, u: actorId, f: filterDigest(toolName, filters), o: offset,
  }), 'utf8').toString('base64url');
  return body + '.' + signCursorBody(body);
}

export function decodeCursor(
  raw: unknown,
  toolName: string,
  actorId: string,
  filters: Record<string, unknown>,
): number {
  if (raw === undefined || raw === null || raw === '') return 0;
  if (typeof raw !== 'string' || raw.length > 512) throw new McpReadError(400, 'INVALID_CURSOR');
  const parts = raw.split('.');
  if (parts.length !== 2) throw new McpReadError(400, 'INVALID_CURSOR');
  const [body, sig] = parts;
  const expected = signCursorBody(body);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new McpReadError(400, 'INVALID_CURSOR');
  }
  let parsed: { v?: unknown; u?: unknown; f?: unknown; o?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new McpReadError(400, 'INVALID_CURSOR');
  }
  if (parsed.v !== 1 || typeof parsed.u !== 'string' || typeof parsed.f !== 'string' ||
      !Number.isInteger(parsed.o) || Number(parsed.o) < 0 || Number(parsed.o) > 100_000) {
    throw new McpReadError(400, 'INVALID_CURSOR');
  }
  if (parsed.u !== actorId) throw new McpReadError(403, 'CRM_ACCESS_DENIED');
  if (parsed.f !== filterDigest(toolName, filters)) throw new McpReadError(400, 'INVALID_CURSOR');
  return Number(parsed.o);
}

export function parseLimit(raw: unknown, defaultLimit = DEFAULT_LIMIT, maxLimit = MAX_LIMIT): number {
  if (raw === undefined) return defaultLimit;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > maxLimit) {
    throw new McpReadError(400, 'INVALID_LIMIT');
  }
  return raw;
}

export interface PlatformSnapshot {
  rbac: unknown;
  calendar: WorkCalendar;
  dealSettings: DealSettings;
  leadOverdueHours: number;
  poolPolicy: PoolPolicy;
  enabledProductLines: string[] | null;
}

export interface AuthorizedMcpContext {
  actor: CrmActor;
  platform: PlatformSnapshot;
  run: (sql: string, bind?: unknown[], tx?: Tx) => Promise<Row[]>;
  now: Date;
}

export function normalizeMcpError(error: unknown): { status: number; code: string } {
  if (error instanceof McpReadError) return { status: error.status, code: error.code };
  if (error instanceof CrmDenied) return { status: 403, code: error.code };
  if (error instanceof PoolBlocked) return { status: error.status, code: error.code };
  if (error instanceof LeadError) return { status: error.status, code: error.code };
  const pgCode = String((error as { code?: unknown; parent?: { code?: unknown } })?.parent?.code ??
    (error as { code?: unknown })?.code ?? '');
  if (pgCode === '57014') return { status: 504, code: 'QUERY_TIMEOUT' };
  return { status: 503, code: 'MCP_QUERY_FAILED' };
}

export interface McpRuntimeDeps {
  db: Database;
  read: ActorReader;
  now?: () => Date;
  timeoutMs?: number;
}

export function createMcpPolicyRuntime(deps: McpRuntimeDeps) {
  const { db, read } = deps;
  const clock = deps.now ?? (() => new Date());
  const defaultTimeout = deps.timeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS;
  const { run } = createLeadStore(db);

  async function readConfigRow(namespace: string, module: string, tx?: Tx): Promise<{ present: boolean; payload: unknown }> {
    try {
      const [row] = await run(
        'SELECT payload FROM wb_platform_configs WHERE namespace = $1 AND module = $2',
        [namespace, module],
        tx,
      );
      return row ? { present: true, payload: row.payload } : { present: false, payload: undefined };
    } catch {
      throw new McpReadError(503, 'CONFIG_UNAVAILABLE');
    }
  }

  async function loadPlatformSnapshot(tx?: Tx): Promise<PlatformSnapshot> {
    const rbacRow = await readConfigRow('platform', 'rbac_policies', tx);
    if (!rbacRow.present || !rbacPolicies.safeParse(rbacRow.payload).success) {
      throw new McpReadError(403, 'POLICY_UNAVAILABLE');
    }

    const linesRow = await readConfigRow('platform', 'product_lines', tx);
    let enabledProductLines: string[] | null = null;
    if (linesRow.present) {
      const parsedLines = productLines.safeParse(linesRow.payload);
      if (!parsedLines.success) throw new McpReadError(503, 'PRODUCT_LINES_UNAVAILABLE');
      if (parsedLines.data.items.length > 0) {
        enabledProductLines = parsedLines.data.items.filter(item => item.enabled).map(item => item.code);
      }
    }

    const calRow = await readConfigRow('platform', 'work_calendar', tx);
    let calendar: WorkCalendar = DEFAULT_CALENDAR;
    if (calRow.present) {
      const parsedCal = workCalendar.safeParse(calRow.payload);
      if (!parsedCal.success) throw new McpReadError(503, 'WORK_CALENDAR_UNAVAILABLE');
      calendar = parsedCal.data;
    }

    const dealRow = await readConfigRow('crm', 'deal_settings', tx);
    let dealSettings: DealSettings = DEFAULT_DEAL_SETTINGS;
    if (dealRow.present) {
      if (!validDealSettings(dealRow.payload)) throw new McpReadError(503, 'DEAL_SETTINGS_UNAVAILABLE');
      dealSettings = dealRow.payload;
    }

    const slaRow = await readConfigRow('crm', 'lead_sla', tx);
    let leadOverdueHours = OVERDUE_WORK_HOURS;
    if (slaRow.present) {
      const val = slaRow.payload as { ownerHours?: unknown } | null;
      if (!val || typeof val !== 'object' || !Number.isInteger(val.ownerHours) || Number(val.ownerHours) < 1) {
        throw new McpReadError(503, 'LEAD_SLA_UNAVAILABLE');
      }
      leadOverdueHours = Number(val.ownerHours);
    }

    const poolRow = await readConfigRow('crm', 'pool_policy', tx);
    let poolPolicy: PoolPolicy = DEFAULT_POOL_POLICY;
    if (poolRow.present) {
      if (!validPoolPolicy(poolRow.payload)) throw new McpReadError(503, 'POOL_POLICY_INVALID');
      poolPolicy = poolRow.payload;
    }

    return {
      rbac: rbacRow.payload,
      calendar,
      dealSettings,
      leadOverdueHours,
      poolPolicy,
      enabledProductLines,
    };
  }

  async function verifyLiveSubject(actor: McpToolActor | undefined): Promise<{ id: string; liveActor: CrmActor }> {
    const rawId = actor?.userId;
    if (rawId === undefined || rawId === null || String(rawId).trim() === '' ||
        String(rawId).toLowerCase() === 'anonymous' ||
        !Array.isArray(actor?.roles) || actor.roles.length === 0 ||
        actor.roles.every(role => String(role).toLowerCase() === 'anonymous')) {
      throw new McpReadError(401, 'UNAUTHENTICATED');
    }

    let id: string;
    try {
      id = userId(rawId);
    } catch {
      throw new McpReadError(401, 'UNAUTHENTICATED');
    }

    let users: Row[];
    let scopes: Row[];
    try {
      users = await db.getRepository('users').find({ filter: { id }, raw: true }) as Row[];
      scopes = await db.getRepository('crm_user_scope_ext').find({ filter: { user_id: id }, raw: true }) as Row[];
    } catch {
      throw new McpReadError(403, 'CRM_ACCESS_DENIED');
    }

    if (users.length !== 1 || String(users[0].id) !== id) {
      throw new McpReadError(403, 'CRM_ACCESS_DENIED');
    }
    const user = users[0];
    if (user.disabled === true || user.enabled === false || user.active === false ||
        user.deletedAt != null || user.deleted_at != null ||
        (typeof user.status === 'string' && DISABLED_USER_STATUSES.has(user.status.toLowerCase()))) {
      throw new McpReadError(403, 'USER_DISABLED');
    }
    if (user.mcp_read_enabled === false || user.mcpReadEnabled === false) {
      throw new McpReadError(403, 'MCP_READ_DISABLED');
    }

    if (scopes.length !== 1 || String(scopes[0].user_id) !== id || scopes[0].enabled !== true) {
      throw new McpReadError(403, 'USER_DISABLED');
    }
    const scope = scopes[0];
    if ((Object.hasOwn(scope, 'mcp_read_enabled') && scope.mcp_read_enabled !== true) ||
        (Object.hasOwn(scope, 'mcpReadEnabled') && scope.mcpReadEnabled !== true)) {
      throw new McpReadError(403, 'MCP_READ_DISABLED');
    }

    let liveActor: CrmActor;
    try {
      liveActor = await read(id, actor.roles);
    } catch {
      throw new McpReadError(403, 'CRM_ACCESS_DENIED');
    }
    return { id, liveActor };
  }

  function rolesPermitted(roles: readonly CrmRole[], rbac: unknown, ...actions: string[]): CrmRole[] {
    return roles.filter(role =>
      actions.every(action => canPerformPolicyAction([role], rbac, 'crm', action)),
    );
  }

  function narrowProductLines(actor: CrmActor, enabledLines: string[] | null, requested?: string): string[] {
    const allowed = enabledLines
      ? actor.productLines.filter(line => enabledLines.includes(line))
      : [...actor.productLines];
    if (!allowed.length) throw new McpReadError(403, 'PRODUCT_LINE_LOCKED');
    if (requested !== undefined) {
      let clean: string;
      try {
        clean = scopeKey(requested);
      } catch {
        throw new McpReadError(400, 'INVALID_PRODUCT_LINE');
      }
      if (!allowed.includes(clean)) throw new McpReadError(403, 'PRODUCT_LINE_LOCKED');
      return [clean];
    }
    return allowed;
  }

  function assertRegionInScope(actor: CrmActor, requested?: string): string | undefined {
    if (requested === undefined) return undefined;
    let clean: string;
    try {
      clean = scopeKey(requested);
    } catch {
      throw new McpReadError(400, 'INVALID_REGION');
    }
    if (!seesAllRegions(actor) && clean !== actor.region) {
      throw new McpReadError(403, 'REGION_LOCKED');
    }
    return clean;
  }

  async function writeAudit(entry: {
    actorUserId: string;
    actorKey: string;
    toolName: CrmMcpReadToolName;
    argsSummary: Record<string, unknown>;
    statusCode: number;
    hitCount: number;
    durationMs: number;
    errorCode: string | null;
  }): Promise<void> {
    const status = entry.statusCode >= 200 && entry.statusCode < 300
      ? 'ok'
      : entry.statusCode === 401 || entry.statusCode === 403
        ? 'denied'
        : 'error';
    const afterJson = {
      actorKey: entry.actorKey,
      toolName: entry.toolName,
      argsSummary: entry.argsSummary,
      statusCode: entry.statusCode,
      hitCount: status === 'ok' ? entry.hitCount : 0,
      durationMs: Math.max(0, entry.durationMs),
      errorCode: entry.errorCode,
    };
    let row: Row | undefined;
    try {
      [row] = await run(
        'INSERT INTO sw_governance_audit_logs ' +
        '(actor_user_id, action, target_type, target_id, before_json, after_json, status, created_at) ' +
        'VALUES ($1::bigint, $2, $3, $4, $5::json, $6::json, $7, $8::timestamptz) RETURNING id',
        [
          entry.actorUserId,
          'crm.mcp.read',
          'crm_mcp_tool',
          entry.toolName,
          'null',
          JSON.stringify(afterJson),
          status,
          clock().toISOString(),
        ],
      );
    } catch {
      throw new McpReadError(503, 'AUDIT_UNAVAILABLE');
    }
    if (!row) throw new McpReadError(503, 'AUDIT_UNAVAILABLE');
  }

  async function withReadOnlyTx<T>(
    timeoutMs: number,
    signal: AbortSignal | undefined,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    if (signal?.aborted) throw new McpReadError(504, 'QUERY_TIMEOUT');
    const ms = Math.max(100, Math.min(30_000, Math.floor(timeoutMs)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {};
    let abortReject: ((err: Error) => void) | undefined;
    const abortListener = () => abortReject?.(new McpReadError(504, 'QUERY_TIMEOUT'));
    try {
      const deadline = new Promise<never>((_, reject) => {
        abortReject = reject;
        timer = setTimeout(() => reject(new McpReadError(504, 'QUERY_TIMEOUT')), ms);
        signal?.addEventListener('abort', abortListener, { once: true });
      });
      const txRun = db.sequelize.transaction(async tx => {
        await run('SET TRANSACTION READ ONLY', [], tx);
        await run(`SET LOCAL statement_timeout = '${ms}'`, [], tx);
        return work(tx);
      });
      txRun.catch(onAbort);
      return await Promise.race([txRun, deadline]);
    } catch (error) {
      const normalized = normalizeMcpError(error);
      if (normalized.code === 'QUERY_TIMEOUT') throw new McpReadError(504, 'QUERY_TIMEOUT');
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abortListener);
    }
  }

  async function runAuditedReadTool<T>(
    toolName: CrmMcpReadToolName,
    rawArgs: Record<string, unknown>,
    ctx: { actor: McpToolActor; signal?: AbortSignal },
    handler: (
      auth: AuthorizedMcpContext,
      tx: Tx,
    ) => Promise<{ payload: T; hitCount: number }>,
  ): Promise<T> {
    const startedAt = Date.now();
    const argsSummary = summarizeArgs(rawArgs);
    const rawUserId = ctx?.actor?.userId;
    const numericId = typeof rawUserId === 'string' && /^[1-9][0-9]{0,18}$/.test(rawUserId) ? rawUserId : '0';
    const actorKey = numericId === '0' ? 'anonymous' : 'user:' + numericId;

    try {
      assertNoContactData(rawArgs);
      const { liveActor } = await verifyLiveSubject(ctx?.actor);
      const { payload, hitCount } = await withReadOnlyTx(defaultTimeout, ctx?.signal, async tx => {
        const platform = await loadPlatformSnapshot(tx);
        const policy = CRM_MCP_READ_POLICY[toolName];
        const allowedRoles = toolName === 'crm_sales_digest'
          ? rolesPermitted(liveActor.roles, platform.rbac, policy.mcpAction)
          : rolesPermitted(liveActor.roles, platform.rbac, policy.mcpAction, policy.businessAction);
        if (!allowedRoles.length) throw new McpReadError(403, 'CRM_ACTION_DENIED');

        const allowedLines = narrowProductLines(liveActor, platform.enabledProductLines);
        const scopedActor: CrmActor = { ...liveActor, roles: allowedRoles, productLines: allowedLines };
        return handler({ actor: scopedActor, platform, run, now: clock() }, tx);
      });

      const safePayload = sanitizeMcpOutput(payload);
      await writeAudit({
        actorUserId: numericId,
        actorKey,
        toolName,
        argsSummary,
        statusCode: 200,
        hitCount,
        durationMs: Date.now() - startedAt,
        errorCode: null,
      });
      return safePayload;
    } catch (error) {
      const { status, code } = normalizeMcpError(error);
      if (code !== 'AUDIT_UNAVAILABLE') {
        await writeAudit({
          actorUserId: numericId,
          actorKey,
          toolName,
          argsSummary,
          statusCode: status,
          hitCount: 0,
          durationMs: Date.now() - startedAt,
          errorCode: code,
        });
      }
      if (error instanceof McpReadError) throw error;
      throw new McpReadError(
        (status === 400 || status === 401 || status === 403 || status === 404 || status === 503 || status === 504
          ? status : 503),
        code,
      );
    }
  }

  async function canDiscoverTool(toolName: CrmMcpReadToolName, actor: McpToolActor): Promise<boolean> {
    try {
      const { liveActor } = await verifyLiveSubject(actor);
      const platform = await loadPlatformSnapshot();
      narrowProductLines(liveActor, platform.enabledProductLines);
      const policy = CRM_MCP_READ_POLICY[toolName];
      if (toolName === 'crm_sales_digest') {
        const mcpRoles = rolesPermitted(liveActor.roles, platform.rbac, policy.mcpAction);
        return mcpRoles.some(role =>
          ['lead.read', 'deal.read', 'account.read', 'pool.read'].some(act =>
            canPerformPolicyAction([role], platform.rbac, 'crm', act),
          ),
        );
      }
      return rolesPermitted(liveActor.roles, platform.rbac, policy.mcpAction, policy.businessAction).length > 0;
    } catch {
      return false;
    }
  }

  return {
    run,
    clock,
    rolesPermitted,
    narrowProductLines,
    assertRegionInScope,
    runAuditedReadTool,
    canDiscoverTool,
    timeoutMs: defaultTimeout,
  };
}

export type McpPolicyRuntime = ReturnType<typeof createMcpPolicyRuntime>;
