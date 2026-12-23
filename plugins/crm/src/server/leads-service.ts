import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  CALLBACK_MERGE_WINDOW_MS,
  evaluateLeadScore,
  hasContactData,
  isOverdue48WorkingHours,
  isPlaceholderCompany,
  isUniversityEntity,
  maskPhone,
  normalizePhone,
  validateAttachment,
  type DedupMatch,
  type LeadAnalyticsSummary,
  type LeadAttachment,
  type LeadEventKind,
  type LeadEventRecord,
  type LeadRecord,
  type LeadStage,
  type LeadStatus,
  type RegistryStatus,
  type ScoreEvaluationInput,
  type SyncStatus,
} from '../shared/leads';
import { CrmDenied, normalizeOrgPath, requireWritable, userId, type CrmActor } from './access';
import { createSequelizeSqlExecutor, ensureLeadWriteGuard, type SqlExecutor } from './leads-schema';

export class CrmLeadError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface ExternalDedupRecord {
  companyName: string;
  phone?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
  lastActivityAt?: string | null;
  externalCode?: string | null;
}

export interface AsrTranscriptionResult {
  requirement: string;
  companyName: string;
  modelHint: string;
  confidence?: number;
}

export interface RegistryVerificationResult {
  matched: boolean;
  canonicalName?: string;
  status?: string;
  equityRelated?: boolean;
  isUniversity?: boolean;
  snapshot?: Record<string, unknown>;
}

export interface StaffProfile {
  userId: string;
  resigned?: boolean;
  isKeyAccountSpecialist?: boolean;
  department?: string;
  team?: string;
  region?: string;
  productLines?: string[];
  roles?: string[];
}

export interface ExternalLeadAdapter {
  readByCode(externalCode: string): Promise<{ externalCode: string; notes?: string } | null>;
  createPendingDispatch?(payload: {
    leadCode: string;
    companyName: string;
    leaderId: string;
    region: string;
    productLine: string;
  }): Promise<{ externalCode: string }>;
  updateLead?(payload: {
    externalCode: string;
    companyName?: string;
    requirement?: string;
    modelHint?: string;
  }): Promise<void>;
  syncOwner?(payload: {
    externalCode: string;
    ownerId: string;
    followerId: string;
    preserveNotes: true;
  }): Promise<void>;
}

export interface ImCardNotifier {
  notifyAssignee(payload: {
    userId: string;
    leadId: string;
    leadCode: string;
    channel: 'web' | 'im_card';
  }): Promise<void>;
  notifyWatchdog?(payload: {
    userId: string;
    leadId: string;
    leadCode: string;
    workingHours: number;
  }): Promise<void>;
}

export interface AccountConversionService {
  readonly ready: boolean;
  bindOrCreateAccount(lead: LeadRecord): Promise<{ accountId: string }>;
}

export interface DealConversionService {
  readonly ready: boolean;
  createDealFromLead(payload: {
    lead: LeadRecord;
    accountId: string;
    attachments: LeadAttachment[];
    timeline: LeadEventRecord[];
  }): Promise<{ dealId: string }>;
}

export interface LeadsServiceDeps {
  executor?: SqlExecutor;
  db?: Database;
  now?: () => Date;
  holidays?: ReadonlySet<string>;
  asrTimeoutMs?: number;
  asrProvider?: {
    transcribe(recordingId: string, audioUrl: string): Promise<AsrTranscriptionResult>;
  };
  registryProvider?: {
    verify(companyName: string): Promise<RegistryVerificationResult>;
  };
  erpOrderSource?: {
    findByPhone(phoneNormalized: string): Promise<ExternalDedupRecord[]>;
    findByCompany(companyName: string): Promise<ExternalDedupRecord[]>;
  };
  legacyCrmAdapter?: {
    findByPhone(phoneNormalized: string): Promise<ExternalDedupRecord[]>;
    findByCompany(companyName: string): Promise<ExternalDedupRecord[]>;
  };
  businessLedger?: {
    findByPhone(phoneNormalized: string): Promise<ExternalDedupRecord[]>;
    findByCompany(companyName: string): Promise<ExternalDedupRecord[]>;
  };
  staffDirectory?: {
    getProfile(id: string): Promise<StaffProfile | null>;
    listEligibleLeaders?(scope: { department: string; team: string; productLine: string }): Promise<StaffProfile[]>;
  };
  externalLeadAdapter?: ExternalLeadAdapter;
  imCardNotifier?: ImCardNotifier;
  accountService?: AccountConversionService;
  dealService?: DealConversionService;
}

export interface CreateLeadInput {
  leadCode?: string;
  phone?: string | null;
  companyName: string;
  companyVerified?: boolean;
  terminalCompany?: string | null;
  callerCompany?: string | null;
  isChannelProxy?: boolean;
  brandOrModelSpecified?: boolean;
  contactName?: string | null;
  requirement?: string | null;
  productLine: string;
  modelHint?: string | null;
  regionCode?: string;
  department?: string;
  teamId?: string;
  source?: string;
  fieldSources?: Record<string, string>;
  scoreInput?: ScoreEvaluationInput;
  attachments?: LeadAttachment[];
  nextAction?: string | null;
  nextActionAt?: string | null;
  eventKey?: string;
}

export interface ListLeadsFilter {
  status?: LeadStatus | 'all';
  stage?: LeadStage | 'all';
  search?: string;
  ownerId?: string;
  overdueOnly?: boolean;
  overdueBucket?: 'gt_48h' | 'gt_72h';
  mineOnly?: boolean;
}

const VALID_STAGES = new Set<LeadStage>(['awaiting_first_call', 'contacting', 'connected', 'converted']);
const REASSIGN_ROLES = new Set(['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead']);
const MARKET_CONFIRM_ROLES = new Set(['crm_admin', 'crm_mgmt', 'crm_marketing', 'crm_ops_channel']);

function safeJsonParse<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function toIsoString(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapLeadRow(row: Record<string, unknown>, now: Date, holidays: ReadonlySet<string>): LeadRecord {
  const assignedAt = toIsoString(row.assigned_at);
  const firstFollowupAt = toIsoString(row.first_followup_at);
  const overdue = row.status === 'assigned'
    ? isOverdue48WorkingHours(assignedAt, firstFollowupAt, now, holidays)
    : { overdue: false, workingHours: 0 };

  return {
    id: String(row.id),
    lead_code: String(row.lead_code),
    phone_normalized: row.phone_normalized == null ? null : String(row.phone_normalized),
    phone_display: row.phone_display == null ? null : String(row.phone_display),
    company_name: String(row.company_name),
    company_verified: Boolean(row.company_verified),
    terminal_company: row.terminal_company == null ? null : String(row.terminal_company),
    caller_company: row.caller_company == null ? null : String(row.caller_company),
    is_channel_proxy: Boolean(row.is_channel_proxy),
    brand_or_model_specified: Boolean(row.brand_or_model_specified),
    contact_name: row.contact_name == null ? null : String(row.contact_name),
    requirement: row.requirement == null ? null : String(row.requirement),
    product_line: String(row.product_line),
    model_hint: row.model_hint == null ? null : String(row.model_hint),
    region_code: String(row.region_code),
    department: String(row.department),
    team_id: String(row.team_id),
    source: String(row.source),
    field_sources: safeJsonParse<Record<string, string>>(row.field_sources, {}),
    registry_status: String(row.registry_status) as RegistryStatus,
    registry_snapshot: safeJsonParse<Record<string, unknown> | null>(row.registry_snapshot, null),
    score_grade: String(row.score_grade) as LeadRecord['score_grade'],
    score_total: Number(row.score_total ?? 0),
    score_factors: safeJsonParse<LeadRecord['score_factors']>(row.score_factors, []),
    status: String(row.status) as LeadStatus,
    stage: String(row.stage) as LeadStage,
    owner_id: row.owner_id == null ? null : String(row.owner_id),
    owner_locked: Boolean(row.owner_locked),
    leader_id: row.leader_id == null ? null : String(row.leader_id),
    routed_owner_id: row.routed_owner_id == null ? null : String(row.routed_owner_id),
    route_reason: row.route_reason == null ? null : String(row.route_reason),
    route_conflict: Boolean(row.route_conflict),
    next_action: row.next_action == null ? null : String(row.next_action),
    next_action_at: toIsoString(row.next_action_at),
    external_code: row.external_code == null ? null : String(row.external_code),
    converted_account_id: row.converted_account_id == null ? null : String(row.converted_account_id),
    converted_deal_id: row.converted_deal_id == null ? null : String(row.converted_deal_id),
    attachments: safeJsonParse<LeadAttachment[]>(row.attachments, []),
    assigned_at: assignedAt,
    first_followup_at: firstFollowupAt,
    created_by: String(row.created_by),
    created_at: toIsoString(row.created_at) ?? now.toISOString(),
    updated_at: toIsoString(row.updated_at) ?? now.toISOString(),
    version: Number(row.version ?? 1),
    overdue_48h: overdue.overdue,
    overdue_working_hours: overdue.workingHours,
  };
}

function mapEventRow(row: Record<string, unknown>): LeadEventRecord {
  return {
    id: String(row.id),
    lead_id: String(row.lead_id),
    event_key: String(row.event_key),
    kind: String(row.kind) as LeadEventKind,
    recording_id: row.recording_id == null ? null : String(row.recording_id),
    actor_id: String(row.actor_id),
    delta: safeJsonParse<Record<string, unknown>>(row.delta, {}),
    sync_status: String(row.sync_status) as SyncStatus,
    sync_detail: safeJsonParse<Record<string, unknown> | null>(row.sync_detail, null),
    created_at: toIsoString(row.created_at) ?? new Date().toISOString(),
  };
}

function generateLeadCode(): string {
  const token = randomBytes(4).toString('hex').toUpperCase();
  return `LD-${Date.now().toString(36).toUpperCase()}-${token}`;
}

function generateEventKey(prefix: string): string {
  return `${prefix}:${Date.now().toString(36)}:${randomBytes(4).toString('hex')}`;
}

/**
 * Builds parameterized SQL WHERE clause enforcing actor's product line lock and role scope.
 * Never trusts client-supplied scope parameters.
 */
export function buildLeadScopeSql(
  actor: CrmActor,
  startIndex = 1,
): { clause: string; params: unknown[] } {
  if (!actor.productLines.length || !actor.roles.length) {
    throw new CrmDenied('CRM_ACCESS_DENIED');
  }
  const params: unknown[] = [actor.productLines];
  const productClause = `product_line = ANY($${startIndex}::text[])`;
  let idx = startIndex + 1;

  const roleClauses: string[] = [];
  for (const role of actor.roles) {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
      case 'crm_product_lead':
        roleClauses.push('TRUE');
        break;
      case 'crm_dept_head':
        params.push(actor.department);
        roleClauses.push(`department = $${idx++}`);
        break;
      case 'crm_team_lead':
        params.push(actor.department, actor.team);
        roleClauses.push(`(department = $${idx++} AND team_id = $${idx++})`);
        break;
      case 'crm_marketing':
      case 'crm_ops_channel':
        params.push(actor.region);
        roleClauses.push(`region_code = $${idx++}`);
        break;
      default:
        params.push(actor.id);
        roleClauses.push(`owner_id = $${idx++}::bigint`);
        break;
    }
  }

  return {
    clause: `(${productClause} AND (${roleClauses.join(' OR ')}))`,
    params,
  };
}

export class CrmLeadsService {
  private readonly executor: SqlExecutor;
  private readonly db?: Database;
  private readonly now: () => Date;
  private readonly holidays: ReadonlySet<string>;
  private readonly asrTimeoutMs: number;
  private readonly leadLocks = new Map<string, Promise<unknown>>();
  private readonly registryCache = new Map<string, RegistryVerificationResult>();

  constructor(private readonly deps: LeadsServiceDeps) {
    if (deps.executor) {
      this.executor = deps.executor;
    } else if (deps.db) {
      this.executor = createSequelizeSqlExecutor(deps.db);
    } else {
      throw new Error('CrmLeadsService requires executor or db');
    }
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
    this.holidays = deps.holidays ?? new Set();
    this.asrTimeoutMs = deps.asrTimeoutMs ?? 15_000;
  }

  get conversionReady(): boolean {
    return Boolean(this.deps.accountService?.ready && this.deps.dealService?.ready);
  }

  /** Serializes operations targeting the same lead_id (e.g. callback_merge & leader_reassign). */
  private async withLeadLock<T>(leadId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.leadLocks.get(leadId) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>(resolve => {
      release = resolve;
    });
    const chain = prev.catch(() => undefined).then(() => current);
    this.leadLocks.set(leadId, chain);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.leadLocks.get(leadId) === chain) {
        this.leadLocks.delete(leadId);
      }
    }
  }

  private async runInTx<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    if (this.executor.transaction) {
      return this.executor.transaction(fn);
    }
    return fn(this.executor);
  }

  private async getStaffProfile(id: string): Promise<StaffProfile | null> {
    if (this.deps.staffDirectory) {
      return this.deps.staffDirectory.getProfile(id);
    }
    if (this.db) {
      const scopes = await this.db.getRepository('crm_user_scope_ext').find({
        filter: { user_id: id, enabled: true }, raw: true,
      });
      const scope = scopes[0];
      if (!scope) return null;
      const pattern = normalizeOrgPath(scope.org_path);
      const rules = await this.db.getRepository('crm_org_norm_rules').find({
        filter: { pattern, region: String(scope.region), enabled: true }, raw: true,
      });
      if (rules.length !== 1) return null;
      const grants = await this.db.getRepository('rolesUsers').find({
        filter: { userId: id }, fields: ['userId', 'roleName'], raw: true,
      });
      return {
        userId: id,
        resigned: false,
        isKeyAccountSpecialist: false,
        department: String(rules[0].dept_id),
        team: String(scope.team_id),
        region: String(scope.region),
        productLines: Array.isArray(scope.product_lines) ? scope.product_lines.map(String) : [],
        roles: grants.map(g => String(g.roleName)),
      };
    }
    // Fallback SQL query against Batch 1 + NocoBase tables if present in PG
    try {
      const res = await this.executor.query<Record<string, unknown>>(
        `SELECT s.user_id, s.region, s.team_id, s.product_lines, r.dept_id
         FROM crm_user_scope_ext s
         JOIN crm_org_norm_rules r ON r.pattern = s.org_path AND r.region = s.region AND r.enabled = TRUE
         WHERE s.user_id = $1::bigint AND s.enabled = TRUE`,
        [id],
      );
      if (res.rows.length !== 1) return null;
      const row = res.rows[0];
      return {
        userId: String(row.user_id),
        resigned: false,
        isKeyAccountSpecialist: false,
        department: String(row.dept_id),
        team: String(row.team_id),
        region: String(row.region),
        productLines: safeJsonParse<string[]>(row.product_lines, []),
      };
    } catch {
      return null;
    }
  }

  /**
   * Resolves the eligible sales team leader from DB for a lead's (department, team_id, product_line).
   * Never sets the marketing actor themselves as leader_id. Throws on missing or conflicting leaders.
   */
  async resolveSalesLeader(
    lead: Pick<LeadRecord, 'department' | 'team_id' | 'product_line'>,
    actor: CrmActor,
    explicitLeaderId?: string | null,
  ): Promise<string> {
    if (explicitLeaderId != null && String(explicitLeaderId).trim() !== '') {
      const normalized = userId(explicitLeaderId);
      if (normalized === actor.id && actor.roles.includes('crm_marketing') && !actor.roles.includes('crm_team_lead')) {
        throw new CrmLeadError(400, 'LEADER_SELF_FORBIDDEN', '禁止将市场本人设为销售组长');
      }
      const candidates = await this.findEligibleLeaders(lead.department, lead.team_id, lead.product_line, actor.id);
      const matched = candidates.find(item => item.userId === normalized);
      if (!matched) {
        throw new CrmLeadError(403, 'LEADER_OUT_OF_SCOPE', '指定的销售组长不在该团队或产品线授权范围内');
      }
      return matched.userId;
    }

    const candidates = await this.findEligibleLeaders(lead.department, lead.team_id, lead.product_line, actor.id);
    if (candidates.length === 0) {
      throw new CrmLeadError(409, 'LEADER_NOT_FOUND', '未找到匹配该团队与产品线的在职销售组长');
    }
    if (candidates.length > 1) {
      throw new CrmLeadError(409, 'LEADER_CONFLICT', '匹配到多个销售组长，请人工指定后确认');
    }
    return candidates[0].userId;
  }

  private async findEligibleLeaders(
    department: string,
    teamId: string,
    productLine: string,
    excludeActorId: string,
  ): Promise<StaffProfile[]> {
    if (this.deps.staffDirectory?.listEligibleLeaders) {
      const list = await this.deps.staffDirectory.listEligibleLeaders({ department, team: teamId, productLine });
      return list.filter(item =>
        !item.resigned &&
        item.userId !== excludeActorId &&
        item.department === department &&
        item.team === teamId &&
        (item.productLines?.includes(productLine) ?? false),
      );
    }

    if (this.db) {
      const scopes = await this.db.getRepository('crm_user_scope_ext').find({
        filter: { team_id: teamId, enabled: true }, raw: true,
      });
      const out: StaffProfile[] = [];
      for (const scope of scopes) {
        const uid = String(scope.user_id);
        if (uid === excludeActorId) continue;
        const lines = Array.isArray(scope.product_lines) ? scope.product_lines.map(String) : [];
        if (!lines.includes(productLine)) continue;
        const pattern = normalizeOrgPath(scope.org_path);
        const rules = await this.db.getRepository('crm_org_norm_rules').find({
          filter: { pattern, region: String(scope.region), enabled: true }, raw: true,
        });
        if (rules.length !== 1 || String(rules[0].dept_id) !== department) continue;
        const grants = await this.db.getRepository('rolesUsers').find({
          filter: { userId: uid, roleName: 'crm_team_lead' }, raw: true,
        });
        if (!grants.length) continue;
        out.push({
          userId: uid,
          resigned: false,
          department,
          team: teamId,
          region: String(scope.region),
          productLines: lines,
          roles: ['crm_team_lead'],
        });
      }
      return out;
    }

    // Direct SQL lookup on PG tables (`crm_user_scope_ext`, `crm_org_norm_rules`, `rolesUsers`)
    const res = await this.executor.query<Record<string, unknown>>(
      `SELECT s.user_id, s.region, s.team_id, s.product_lines, r.dept_id
       FROM crm_user_scope_ext s
       JOIN crm_org_norm_rules r
         ON r.pattern = s.org_path AND r.region = s.region AND r.enabled = TRUE
       JOIN "rolesUsers" ru
         ON ru."userId" = s.user_id AND ru."roleName" = 'crm_team_lead'
       WHERE s.enabled = TRUE
         AND s.team_id = $1
         AND r.dept_id = $2
         AND s.user_id <> $3::bigint`,
      [teamId, department, excludeActorId],
    );
    return res.rows
      .map(row => ({
        userId: String(row.user_id),
        resigned: false,
        department: String(row.dept_id),
        team: String(row.team_id),
        region: String(row.region),
        productLines: safeJsonParse<string[]>(row.product_lines, []),
        roles: ['crm_team_lead'],
      }))
      .filter(item => item.productLines.includes(productLine));
  }

  /** L4-4: Registry verify — skips placeholders without calling provider or caching; isolates non-equity & universities. */
  async registryVerify(
    companyName: string,
  ): Promise<{ registryStatus: RegistryStatus; snapshot: Record<string, unknown> | null; canonicalName: string }> {
    const trimmed = (companyName ?? '').trim();
    if (isPlaceholderCompany(trimmed)) {
      return { registryStatus: 'skipped_placeholder', snapshot: null, canonicalName: trimmed || '待核实' };
    }
    if (isUniversityEntity(trimmed)) {
      return {
        registryStatus: 'conflict_isolated',
        snapshot: { reason: '高校及科研院所按独立主体隔离，不自动合并' },
        canonicalName: trimmed,
      };
    }
    if (!this.deps.registryProvider) {
      return { registryStatus: 'unverified', snapshot: null, canonicalName: trimmed };
    }
    const cached = this.registryCache.get(trimmed);
    const result = cached ?? await this.deps.registryProvider.verify(trimmed);
    if (!cached) {
      this.registryCache.set(trimmed, result);
    }
    if (result.isUniversity || result.equityRelated === false) {
      return {
        registryStatus: 'conflict_isolated',
        snapshot: { ...(result.snapshot ?? {}), equityRelated: result.equityRelated ?? false },
        canonicalName: trimmed,
      };
    }
    if (result.matched) {
      return {
        registryStatus: 'verified',
        snapshot: { ...(result.snapshot ?? {}), status: result.status ?? '存续' },
        canonicalName: result.canonicalName?.trim() || trimmed,
      };
    }
    return { registryStatus: 'unverified', snapshot: result.snapshot ?? null, canonicalName: trimmed };
  }

  /** L4-5: Four-source dedup (ERP, Legacy CRM, Business Ledger, Local crm_leads). */
  async fourSourceDedup(
    actor: CrmActor,
    input: { phone?: string | null; companyName?: string | null },
  ): Promise<{
    phoneNormalized: string | null;
    blocked: boolean;
    reviewRequired: boolean;
    recommendedOwnerId: string | null;
    matches: DedupMatch[];
  }> {
    const phoneNormalized = normalizePhone(input.phone);
    const companyName = (input.companyName ?? '').trim();
    const matches: DedupMatch[] = [];
    const nowMs = this.now().getTime();

    // 1. Local crm_leads (scoped exact phone check — out-of-scope hits are strictly masked)
    if (phoneNormalized) {
      const scope = buildLeadScopeSql(actor, 2);
      const localRes = await this.executor.query<Record<string, unknown>>(
        `SELECT id, lead_code, company_name, owner_id, created_at, updated_at,
                (${scope.clause}) AS in_scope
         FROM crm_leads
         WHERE phone_normalized = $1
         LIMIT 5`,
        [phoneNormalized, ...scope.params],
      );
      for (const row of localRes.rows) {
        const ts = new Date(String(row.updated_at ?? row.created_at)).getTime();
        const within24h = Number.isFinite(ts) && (nowMs - ts) <= CALLBACK_MERGE_WINDOW_MS;
        const inScope = row.in_scope === true;
        if (inScope) {
          matches.push({
            source: 'crm_leads',
            matchType: within24h ? 'phone_exact' : 'phone_out_of_window_review',
            leadId: String(row.id),
            leadCode: String(row.lead_code),
            companyName: String(row.company_name),
            ownerId: row.owner_id == null ? undefined : String(row.owner_id),
            lastActivityAt: toIsoString(row.updated_at ?? row.created_at) ?? undefined,
            canCreateNew: false,
            chatTargetOwnerId: row.owner_id == null ? undefined : String(row.owner_id),
            reason: within24h
              ? '本库 24 小时内已有同手机号线索，免重录并支持私聊原跟进人'
              : '本库存在超过 24 小时同手机号线索，请人工复核且不自动合并',
          });
        } else {
          matches.push({
            source: 'crm_leads',
            matchType: within24h ? 'phone_exact' : 'phone_out_of_window_review',
            masked: true,
            canCreateNew: false,
            reason: within24h
              ? '本库 24 小时内已有同手机号线索（无权查看详情），免重录'
              : '本库存在超过 24 小时同手机号线索（无权查看详情），请人工复核且不自动合并',
          });
        }
      }
    }

    // 2. Local company match (different phone => recommend owner only, MUST allow new independent lead)
    if (companyName && !isPlaceholderCompany(companyName) && !isUniversityEntity(companyName)) {
      const scope = buildLeadScopeSql(actor, 2);
      const companyRes = await this.executor.query<Record<string, unknown>>(
        `SELECT id, lead_code, company_name, owner_id, phone_normalized, updated_at
         FROM crm_leads
         WHERE company_name = $1 AND ${scope.clause}
         ORDER BY updated_at DESC
         LIMIT 3`,
        [companyName, ...scope.params],
      );
      for (const row of companyRes.rows) {
        if (phoneNormalized && row.phone_normalized === phoneNormalized) continue;
        matches.push({
          source: 'crm_leads',
          matchType: 'company_recommend_owner',
          leadId: String(row.id),
          leadCode: String(row.lead_code),
          companyName: String(row.company_name),
          ownerId: row.owner_id == null ? undefined : String(row.owner_id),
          lastActivityAt: toIsoString(row.updated_at) ?? undefined,
          canCreateNew: true,
          chatTargetOwnerId: row.owner_id == null ? undefined : String(row.owner_id),
          reason: '同公司不同手机号仅推荐原跟进销售，允许新建独立线索',
        });
      }
    }

    // 3. External 3 sources: erp_order_source, legacy_crm_adapter, business_ledger
    const externalSources: Array<{
      name: 'erp_order_source' | 'legacy_crm_adapter' | 'business_ledger';
      adapter?: {
        findByPhone(phone: string): Promise<ExternalDedupRecord[]>;
        findByCompany(company: string): Promise<ExternalDedupRecord[]>;
      };
    }> = [
      { name: 'erp_order_source', adapter: this.deps.erpOrderSource },
      { name: 'legacy_crm_adapter', adapter: this.deps.legacyCrmAdapter },
      { name: 'business_ledger', adapter: this.deps.businessLedger },
    ];

    for (const { name, adapter } of externalSources) {
      if (!adapter) continue;
      if (phoneNormalized) {
        const phoneHits = await adapter.findByPhone(phoneNormalized);
        for (const hit of phoneHits) {
          const ts = hit.lastActivityAt ? new Date(hit.lastActivityAt).getTime() : nowMs;
          const within24h = Number.isFinite(ts) && (nowMs - ts) <= CALLBACK_MERGE_WINDOW_MS;
          matches.push({
            source: name,
            matchType: within24h ? 'phone_exact' : 'phone_out_of_window_review',
            leadCode: hit.externalCode ?? undefined,
            companyName: hit.companyName,
            ownerId: hit.ownerId ?? undefined,
            ownerName: hit.ownerName ?? undefined,
            lastActivityAt: hit.lastActivityAt ?? undefined,
            canCreateNew: false,
            chatTargetOwnerId: hit.ownerId ?? undefined,
            reason: within24h
              ? `命中 ${name} 同手机号记录，免重录`
              : `命中 ${name} 超窗同手机号记录，请复核`,
          });
        }
      }
      if (companyName && !isPlaceholderCompany(companyName) && !isUniversityEntity(companyName)) {
        const companyHits = await adapter.findByCompany(companyName);
        for (const hit of companyHits) {
          const hitPhone = normalizePhone(hit.phone);
          if (phoneNormalized && hitPhone === phoneNormalized) continue;
          matches.push({
            source: name,
            matchType: 'company_recommend_owner',
            leadCode: hit.externalCode ?? undefined,
            companyName: hit.companyName,
            ownerId: hit.ownerId ?? undefined,
            ownerName: hit.ownerName ?? undefined,
            lastActivityAt: hit.lastActivityAt ?? undefined,
            canCreateNew: true,
            chatTargetOwnerId: hit.ownerId ?? undefined,
            reason: `命中 ${name} 同公司老客，推荐原销售跟进`,
          });
        }
      }
    }

    const blocked = matches.some(m => m.matchType === 'phone_exact');
    const reviewRequired = !blocked && matches.some(m => m.matchType === 'phone_out_of_window_review');
    const recommendedOwnerId = matches.find(m => m.ownerId)?.ownerId ?? null;
    return { phoneNormalized, blocked, reviewRequired, recommendedOwnerId, matches };
  }

  /** L4-7: Proxy-owner routing (terminal > caller > crm_routing_rules matrix; channel proxy => '客户介绍'). */
  async proxyOwnerRoute(input: {
    terminalCompany?: string | null;
    callerCompany?: string | null;
    isChannelProxy?: boolean;
    brandOrModelSpecified?: boolean;
    source: string;
    regionCode: string;
    productLine: string;
    specialty?: string;
    isKeyAccount?: boolean;
  }): Promise<{
    routedOwnerId: string | null;
    routeReason: string;
    routeConflict: boolean;
    effectiveSource: string;
    existingCustomerSignal: boolean;
  }> {
    const effectiveSource = input.isChannelProxy && input.brandOrModelSpecified
      ? '客户介绍'
      : input.source;

    const findActiveOwners = async (company: string | null | undefined): Promise<string[]> => {
      const name = (company ?? '').trim();
      if (!name || isPlaceholderCompany(name) || isUniversityEntity(name)) return [];
      const candidates = new Set<string>();
      for (const adapter of [this.deps.erpOrderSource, this.deps.legacyCrmAdapter, this.deps.businessLedger]) {
        if (!adapter) continue;
        const hits = await adapter.findByCompany(name);
        for (const hit of hits) {
          if (hit.ownerId) candidates.add(String(hit.ownerId));
        }
      }
      const active: string[] = [];
      for (const id of candidates) {
        const profile = await this.getStaffProfile(id);
        if (!profile || !profile.resigned) {
          active.push(id);
        }
      }
      return active;
    };

    // 1. Terminal existing customer's original sales rep (even across regions/product lines)
    const terminalOwners = await findActiveOwners(input.terminalCompany);
    if (terminalOwners.length > 1) {
      return {
        routedOwnerId: null,
        routeReason: '终端老客存在多名在职原销售，归属冲突转人工分拣',
        routeConflict: true,
        effectiveSource,
        existingCustomerSignal: true,
      };
    }
    if (terminalOwners.length === 1) {
      return {
        routedOwnerId: terminalOwners[0],
        routeReason: '命中终端老客原销售（跨省跨产品线优先）',
        routeConflict: false,
        effectiveSource,
        existingCustomerSignal: true,
      };
    }

    // 2. Caller existing customer's original sales rep
    const callerOwners = await findActiveOwners(input.callerCompany);
    if (callerOwners.length > 1) {
      return {
        routedOwnerId: null,
        routeReason: '来电方老客存在多名在职原销售，归属冲突转人工分拣',
        routeConflict: true,
        effectiveSource,
        existingCustomerSignal: true,
      };
    }
    if (callerOwners.length === 1) {
      return {
        routedOwnerId: callerOwners[0],
        routeReason: '命中来电方老客原销售',
        routeConflict: false,
        effectiveSource,
        existingCustomerSignal: true,
      };
    }

    // 3. New customer: match enabled crm_routing_rules matrix (region × product_line × specialty)
    let rules: Array<{ code: string; priority: number; conditions: Record<string, unknown>; target: Record<string, unknown> }> = [];
    if (this.db) {
      const rows = await this.db.getRepository('crm_routing_rules').find({
        filter: { enabled: true }, raw: true,
      });
      rules = rows.map(r => ({
        code: String(r.code),
        priority: Number(r.priority ?? 100),
        conditions: safeJsonParse<Record<string, unknown>>(r.conditions, {}),
        target: safeJsonParse<Record<string, unknown>>(r.target, {}),
      }));
    } else {
      try {
        const res = await this.executor.query<Record<string, unknown>>(
          `SELECT code, priority, conditions, target
           FROM crm_routing_rules
           WHERE enabled = TRUE
           ORDER BY priority ASC`,
        );
        rules = res.rows.map(r => ({
          code: String(r.code),
          priority: Number(r.priority ?? 100),
          conditions: safeJsonParse<Record<string, unknown>>(r.conditions, {}),
          target: safeJsonParse<Record<string, unknown>>(r.target, {}),
        }));
      } catch {
        rules = [];
      }
    }

    rules.sort((a, b) => a.priority - b.priority);

    for (const rule of rules) {
      const cond = rule.conditions;
      if (cond.region && cond.region !== input.regionCode) continue;
      if (cond.productLine && cond.productLine !== input.productLine) continue;
      if (cond.specialty && cond.specialty !== input.specialty) continue;

      const rawCandidates = Array.isArray(rule.target.ownerIds)
        ? rule.target.ownerIds.map(String)
        : rule.target.ownerId
          ? [String(rule.target.ownerId)]
          : [];

      for (const candidateId of rawCandidates) {
        const profile = await this.getStaffProfile(candidateId);
        if (profile?.resigned) continue;
        // Exclude key-account specialists from regular pool by default
        if (!input.isKeyAccount && profile?.isKeyAccountSpecialist) continue;
        return {
          routedOwnerId: candidateId,
          routeReason: `命中分派规则 ${rule.code}（区域×产品线×专项矩阵）`,
          routeConflict: false,
          effectiveSource,
          existingCustomerSignal: false,
        };
      }
    }

    return {
      routedOwnerId: null,
      routeReason: '未命中自动分派规则，待人工分拣',
      routeConflict: false,
      effectiveSource,
      existingCustomerSignal: false,
    };
  }

  /** L4-1: ASR extract with recording_id dedup and 15s timeout -> offline fallback. */
  async asrExtract(
    actor: CrmActor,
    input: { recordingId: string; audioUrl: string; leadId?: string },
  ): Promise<{
    status: 'extracted' | 'deduplicated' | 'offline_queued';
    recordingId: string;
    audioUrl: string;
    prefill: AsrTranscriptionResult | null;
    fieldSources?: Record<string, string>;
    event?: LeadEventRecord;
  }> {
    requireWritable(actor);
    const recordingId = (input.recordingId ?? '').trim();
    if (!recordingId) throw new CrmLeadError(400, 'INVALID_RECORDING_ID', '录音标识不能为空');

    await ensureLeadWriteGuard(this.executor);

    if (input.leadId) {
      await this.getLeadById(actor, input.leadId);
    }

    const existing = await this.executor.query<Record<string, unknown>>(
      `SELECT * FROM crm_lead_events WHERE recording_id = $1 LIMIT 1`,
      [recordingId],
    );
    if (existing.rows.length > 0) {
      const ev = mapEventRow(existing.rows[0]);
      const scopedLead = await this.tryGetScopedLead(actor, ev.lead_id);
      if (!scopedLead || (input.leadId && String(input.leadId) !== ev.lead_id)) {
        throw new CrmDenied('CRM_ACCESS_DENIED');
      }
      return {
        status: 'deduplicated',
        recordingId,
        audioUrl: input.audioUrl,
        prefill: (ev.delta.prefill as AsrTranscriptionResult | undefined) ?? null,
        event: ev,
      };
    }

    if (!this.deps.asrProvider) {
      return { status: 'offline_queued', recordingId, audioUrl: input.audioUrl, prefill: null };
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const prefill = await Promise.race<AsrTranscriptionResult>([
        this.deps.asrProvider.transcribe(recordingId, input.audioUrl),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('ASR_TIMEOUT')), this.asrTimeoutMs);
        }),
      ]);

      let event: LeadEventRecord | undefined;
      if (input.leadId) {
        const eventKey = `asr:${recordingId}`;
        const inserted = await this.executor.query<Record<string, unknown>>(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, recording_id, actor_id, delta, sync_status)
           VALUES ($1::bigint, $2, 'asr_extract', $3, $4::bigint, $5::jsonb, 'none')
           ON CONFLICT (recording_id) DO NOTHING
           RETURNING *`,
          [input.leadId, eventKey, recordingId, actor.id, JSON.stringify({ prefill, audioUrl: input.audioUrl })],
        );
        if (inserted.rows.length > 0) {
          event = mapEventRow(inserted.rows[0]);
        } else {
          const reread = await this.executor.query<Record<string, unknown>>(
            `SELECT * FROM crm_lead_events WHERE recording_id = $1 LIMIT 1`,
            [recordingId],
          );
          if (reread.rows.length > 0) {
            const ev = mapEventRow(reread.rows[0]);
            const scopedLead = await this.tryGetScopedLead(actor, ev.lead_id);
            if (!scopedLead || String(input.leadId) !== ev.lead_id) {
              throw new CrmDenied('CRM_ACCESS_DENIED');
            }
            return {
              status: 'deduplicated',
              recordingId,
              audioUrl: input.audioUrl,
              prefill: (ev.delta.prefill as AsrTranscriptionResult | undefined) ?? prefill,
              event: ev,
            };
          }
        }
      }

      return {
        status: 'extracted',
        recordingId,
        audioUrl: input.audioUrl,
        prefill,
        fieldSources: {
          requirement: 'asr',
          company_name: 'asr',
          model_hint: 'asr',
        },
        event,
      };
    } catch (err) {
      if (err instanceof CrmDenied || err instanceof CrmLeadError) throw err;
      return { status: 'offline_queued', recordingId, audioUrl: input.audioUrl, prefill: null };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** L4-3: Multimodal capture — validates attachments and returns proofread draft with field_sources. */
  multimodalCapture(
    actor: CrmActor,
    input: {
      channel: 'work_partner_bridge' | 'inline_upload';
      attachments: Array<{ id?: string; name: string; mimeType: string; sizeBytes: number; url?: string }>;
      extractedFields: {
        companyName?: string;
        contactName?: string;
        phone?: string;
        requirement?: string;
        modelHint?: string;
      };
    },
  ): {
    draft: {
      companyName: string;
      contactName: string;
      phone: string;
      requirement: string;
      modelHint: string;
      attachments: LeadAttachment[];
      fieldSources: Record<string, string>;
    };
  } {
    requireWritable(actor);
    const validated: LeadAttachment[] = [];
    for (const file of input.attachments ?? []) {
      const check = validateAttachment(file);
      if (!check.valid) {
        throw new CrmLeadError(400, 'INVALID_ATTACHMENT', check.reason);
      }
      validated.push({
        id: file.id || randomBytes(4).toString('hex'),
        name: file.name.trim(),
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        url: file.url,
        source: input.channel,
      });
    }
    const sourceTag = input.channel === 'work_partner_bridge' ? 'work_partner_bridge' : 'ocr_inline';
    const fieldSources: Record<string, string> = {};
    if (input.extractedFields.companyName) fieldSources.company_name = sourceTag;
    if (input.extractedFields.contactName) fieldSources.contact_name = sourceTag;
    if (input.extractedFields.phone) fieldSources.phone = sourceTag;
    if (input.extractedFields.requirement) fieldSources.requirement = sourceTag;
    if (input.extractedFields.modelHint) fieldSources.model_hint = sourceTag;

    return {
      draft: {
        companyName: input.extractedFields.companyName?.trim() ?? '',
        contactName: input.extractedFields.contactName?.trim() ?? '',
        phone: input.extractedFields.phone?.trim() ?? '',
        requirement: input.extractedFields.requirement?.trim() ?? '',
        modelHint: input.extractedFields.modelHint?.trim() ?? '',
        attachments: validated,
        fieldSources,
      },
    };
  }

  /** Create lead with ON CONFLICT DO NOTHING on lead_code (retry) and phone_normalized (dedup branch). */
  async createLead(
    actor: CrmActor,
    input: CreateLeadInput,
  ): Promise<{
    created: boolean;
    duplicate?: boolean;
    reviewRequired?: boolean;
    lead?: LeadRecord;
    matches?: DedupMatch[];
  }> {
    requireWritable(actor);
    if (!actor.productLines.includes(input.productLine)) {
      throw new CrmDenied('PRODUCT_LINE_LOCKED');
    }

    const companyName = (input.companyName ?? '').trim();
    if (!companyName) {
      throw new CrmLeadError(400, 'COMPANY_REQUIRED', '请填写公司或主体名称');
    }

    for (const att of input.attachments ?? []) {
      const check = validateAttachment(att);
      if (!check.valid) throw new CrmLeadError(400, 'INVALID_ATTACHMENT', check.reason);
    }

    await ensureLeadWriteGuard(this.executor);

    const dedup = await this.fourSourceDedup(actor, { phone: input.phone, companyName });
    if (dedup.blocked || dedup.reviewRequired) {
      const existingLead = dedup.matches[0]?.leadId
        ? await this.tryGetScopedLead(actor, dedup.matches[0].leadId)
        : undefined;
      return {
        created: false,
        duplicate: true,
        reviewRequired: dedup.reviewRequired,
        lead: existingLead,
        matches: dedup.matches,
      };
    }

    const registry = await this.registryVerify(companyName);
    const regionCode = input.regionCode?.trim() || actor.region;
    const department = input.department?.trim() || actor.department;
    const teamId = input.teamId?.trim() || actor.team;

    const route = await this.proxyOwnerRoute({
      terminalCompany: input.terminalCompany ?? companyName,
      callerCompany: input.callerCompany ?? null,
      isChannelProxy: Boolean(input.isChannelProxy),
      brandOrModelSpecified: Boolean(input.brandOrModelSpecified),
      source: input.source?.trim() || '电话询盘',
      regionCode,
      productLine: input.productLine,
    });

    const score = evaluateLeadScore({
      companyScale: input.scoreInput?.companyScale,
      modelMatched: input.scoreInput?.modelMatched,
      modelHint: input.modelHint,
      urgency: input.scoreInput?.urgency,
      existingCustomer: input.scoreInput?.existingCustomer ?? route.existingCustomerSignal,
    });

    const now = this.now();
    const eventKey = input.eventKey?.trim() || generateEventKey('create');
    let candidateCode = input.leadCode?.trim() || generateLeadCode();

    return this.runInTx(async tx => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const insertRes = await tx.query<Record<string, unknown>>(
          `INSERT INTO crm_leads (
            lead_code, phone_normalized, phone_display, company_name, company_verified,
            terminal_company, caller_company, is_channel_proxy, brand_or_model_specified,
            contact_name, requirement, product_line, model_hint,
            region_code, department, team_id, source, field_sources,
            registry_status, registry_snapshot,
            score_grade, score_total, score_factors,
            status, stage, owner_id, owner_locked, leader_id,
            routed_owner_id, route_reason, route_conflict,
            next_action, next_action_at, attachments,
            created_by, created_at, updated_at, version
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9,
            $10, $11, $12, $13,
            $14, $15, $16, $17, $18::jsonb,
            $19, $20::jsonb,
            $21, $22, $23::jsonb,
            'pending_triage', 'awaiting_first_call', NULL, FALSE, NULL,
            $24::bigint, $25, $26,
            $27, $28::timestamptz, $29::jsonb,
            $30::bigint, $31::timestamptz, $31::timestamptz, 1
          )
          ON CONFLICT DO NOTHING
          RETURNING *`,
          [
            candidateCode,
            dedup.phoneNormalized,
            dedup.phoneNormalized ? maskPhone(dedup.phoneNormalized) : null,
            companyName,
            Boolean(input.companyVerified),
            input.terminalCompany ?? companyName,
            input.callerCompany ?? null,
            Boolean(input.isChannelProxy),
            Boolean(input.brandOrModelSpecified),
            input.contactName ?? null,
            input.requirement ?? null,
            input.productLine,
            input.modelHint ?? null,
            regionCode,
            department,
            teamId,
            route.effectiveSource,
            JSON.stringify(input.fieldSources ?? { company_name: 'manual' }),
            registry.registryStatus,
            registry.snapshot ? JSON.stringify(registry.snapshot) : null,
            score.grade,
            score.total,
            JSON.stringify(score.factors),
            route.routedOwnerId ?? dedup.recommendedOwnerId,
            route.routeReason,
            route.routeConflict,
            input.nextAction ?? null,
            input.nextActionAt ?? null,
            JSON.stringify(input.attachments ?? []),
            actor.id,
            now.toISOString(),
          ],
        );

        if (insertRes.rows.length > 0) {
          const lead = mapLeadRow(insertRes.rows[0], now, this.holidays);
          await tx.query(
            `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, created_at)
             VALUES ($1::bigint, $2, 'create', $3::bigint, $4::jsonb, 'none', $5::timestamptz)
             ON CONFLICT (event_key) DO NOTHING`,
            [
              lead.id,
              eventKey,
              actor.id,
              JSON.stringify({ source: lead.source, routedOwnerId: lead.routed_owner_id, routeReason: lead.route_reason }),
              now.toISOString(),
            ],
          );
          return { created: true, lead, matches: dedup.matches };
        }

        // Conflict occurred: check if phone_normalized collided (concurrent same-phone insert -> dedup branch)
        if (dedup.phoneNormalized) {
          const phoneRow = await tx.query<Record<string, unknown>>(
            `SELECT * FROM crm_leads WHERE phone_normalized = $1 LIMIT 1`,
            [dedup.phoneNormalized],
          );
          if (phoneRow.rows.length > 0) {
            const scoped = await this.tryGetScopedLead(actor, String(phoneRow.rows[0].id), tx);
            return {
              created: false,
              duplicate: true,
              lead: scoped,
              matches: [scoped ? {
                source: 'crm_leads',
                matchType: 'phone_exact',
                leadId: scoped.id,
                leadCode: scoped.lead_code,
                companyName: scoped.company_name,
                ownerId: scoped.owner_id ?? undefined,
                chatTargetOwnerId: scoped.owner_id ?? undefined,
                canCreateNew: false,
                reason: '并发录入命中相同手机号，已转查重分支',
              } : {
                source: 'crm_leads',
                matchType: 'phone_exact',
                masked: true,
                canCreateNew: false,
                reason: '并发录入命中相同手机号（无权查看详情），已转查重分支',
              }],
            };
          }
        }

        // Otherwise lead_code collided -> regenerate lead_code and retry
        candidateCode = generateLeadCode();
      }
      throw new CrmLeadError(409, 'LEAD_CODE_COLLISION', '生成线索单号冲突，请重试');
    });
  }

  /** L4-2: 24h callback merge — serialized by lead_id, fills empty/placeholder only, preserves verified company & owner, external readback first. */
  async callbackMerge(
    actor: CrmActor,
    input: {
      leadId: string;
      eventKey?: string;
      recordingId?: string | null;
      companyName?: string | null;
      contactName?: string | null;
      requirement?: string | null;
      modelHint?: string | null;
      ownerId?: string | null;
    },
  ): Promise<{
    merged: boolean;
    outOfWindow?: boolean;
    reviewRequired?: boolean;
    lead: LeadRecord;
    event?: LeadEventRecord;
    syncStatus?: SyncStatus;
  }> {
    requireWritable(actor);
    await ensureLeadWriteGuard(this.executor);

    return this.withLeadLock(input.leadId, () =>
      this.runInTx(async tx => {
        const lead = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);
        const now = this.now();
        const ageMs = now.getTime() - new Date(lead.created_at).getTime();

        if (ageMs > CALLBACK_MERGE_WINDOW_MS) {
          return {
            merged: false,
            outOfWindow: true,
            reviewRequired: true,
            lead,
          };
        }

        const nextCompany = !lead.company_verified && isPlaceholderCompany(lead.company_name) && input.companyName?.trim()
          ? input.companyName.trim()
          : lead.company_name;
        const nextContact = !lead.contact_name?.trim() && input.contactName?.trim()
          ? input.contactName.trim()
          : lead.contact_name;
        const nextRequirement = !lead.requirement?.trim() && input.requirement?.trim()
          ? input.requirement.trim()
          : lead.requirement;
        const nextModelHint = !lead.model_hint?.trim() && input.modelHint?.trim()
          ? input.modelHint.trim()
          : lead.model_hint;
        // Preserve manually verified/existing owner; assigning a new owner requires formal reassign privileges & target scope checks
        let nextOwnerId = lead.owner_id;
        if (!lead.owner_locked && !lead.owner_id && input.ownerId != null && String(input.ownerId).trim() !== '') {
          const candidateOwnerId = userId(input.ownerId);
          await this.assertCanAssignOwner(actor, lead, candidateOwnerId);
          nextOwnerId = candidateOwnerId;
        }

        // External readback-first guard: if external_code exists, read back first; if readback fails, STOP writing external!
        let syncStatus: SyncStatus = 'none';
        let syncDetail: Record<string, unknown> | null = null;
        if (lead.external_code && this.deps.externalLeadAdapter) {
          try {
            const remote = await this.deps.externalLeadAdapter.readByCode(lead.external_code);
            if (!remote) {
              syncStatus = 'failed';
              syncDetail = { reason: 'EXTERNAL_READBACK_NOT_FOUND', externalCode: lead.external_code };
            } else {
              if (this.deps.externalLeadAdapter.updateLead) {
                await this.deps.externalLeadAdapter.updateLead({
                  externalCode: lead.external_code,
                  companyName: nextCompany,
                  requirement: nextRequirement ?? undefined,
                  modelHint: nextModelHint ?? undefined,
                });
              }
              syncStatus = 'synced';
              syncDetail = { externalCode: lead.external_code };
            }
          } catch (err) {
            syncStatus = 'failed';
            syncDetail = { reason: err instanceof Error ? err.message : 'EXTERNAL_READBACK_FAILED' };
          }
        }

        const updatedRes = await tx.query<Record<string, unknown>>(
          `UPDATE crm_leads
           SET company_name = $2,
               contact_name = $3,
               requirement = $4,
               model_hint = $5,
               owner_id = $6::bigint,
               updated_at = $7::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [lead.id, nextCompany, nextContact, nextRequirement, nextModelHint, nextOwnerId, now.toISOString()],
        );
        const updated = mapLeadRow(updatedRes.rows[0], now, this.holidays);

        const eventKey = input.eventKey?.trim() || generateEventKey(`cb:${lead.id}`);
        const evRes = await tx.query<Record<string, unknown>>(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, recording_id, actor_id, delta, sync_status, sync_detail, created_at)
           VALUES ($1::bigint, $2, 'callback_merge', $3, $4::bigint, $5::jsonb, $6, $7::jsonb, $8::timestamptz)
           ON CONFLICT (event_key) DO NOTHING
           RETURNING *`,
          [
            lead.id,
            eventKey,
            input.recordingId ?? null,
            actor.id,
            JSON.stringify({
              filledCompany: nextCompany !== lead.company_name ? nextCompany : undefined,
              filledRequirement: nextRequirement !== lead.requirement ? nextRequirement : undefined,
              filledModelHint: nextModelHint !== lead.model_hint ? nextModelHint : undefined,
              preservedCompanyVerified: lead.company_verified,
              preservedOwner: lead.owner_id,
            }),
            syncStatus,
            syncDetail ? JSON.stringify(syncDetail) : null,
            now.toISOString(),
          ],
        );

        return {
          merged: true,
          lead: updated,
          event: evRes.rows[0] ? mapEventRow(evRes.rows[0]) : undefined,
          syncStatus,
        };
      }),
    );
  }

  /** L4-8: Market confirm (pending_triage -> pending_dispatch with DB leader resolution) or archive (no external write). */
  async marketConfirm(
    actor: CrmActor,
    input: {
      leadId: string;
      decision: 'confirm' | 'archive';
      leaderId?: string | null;
      companyName?: string;
      reason?: string;
      eventKey?: string;
    },
  ): Promise<{ lead: LeadRecord; event: LeadEventRecord; idempotent?: boolean }> {
    requireWritable(actor);
    if (!actor.roles.some(role => MARKET_CONFIRM_ROLES.has(role))) {
      throw new CrmDenied('CRM_ACCESS_DENIED');
    }
    await ensureLeadWriteGuard(this.executor);

    const eventKey = input.eventKey?.trim() || generateEventKey(`mc:${input.leadId}:${input.decision}`);

    // Idempotency check (verify access to the matched event's lead and lead_id match)
    const existingEv = await this.executor.query<Record<string, unknown>>(
      `SELECT * FROM crm_lead_events WHERE event_key = $1 LIMIT 1`,
      [eventKey],
    );
    if (existingEv.rows.length > 0) {
      const ev = mapEventRow(existingEv.rows[0]);
      const evLead = await this.tryGetScopedLead(actor, ev.lead_id);
      if (!evLead || ev.lead_id !== String(input.leadId)) {
        throw new CrmDenied('CRM_ACCESS_DENIED');
      }
      return { lead: evLead, event: ev, idempotent: true };
    }

    return this.withLeadLock(input.leadId, () =>
      this.runInTx(async tx => {
        const lead = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);
        if (lead.status !== 'pending_triage') {
          throw new CrmLeadError(409, 'INVALID_LEAD_STATUS', '当前线索不处于待分拣状态');
        }

        const now = this.now();
        if (input.decision === 'archive') {
          const upd = await tx.query<Record<string, unknown>>(
            `UPDATE crm_leads
             SET status = 'archived', updated_at = $2::timestamptz, version = version + 1
             WHERE id = $1::bigint
             RETURNING *`,
            [lead.id, now.toISOString()],
          );
          const ev = await tx.query<Record<string, unknown>>(
            `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, created_at)
             VALUES ($1::bigint, $2, 'market_archive', $3::bigint, $4::jsonb, 'skipped', $5::timestamptz)
             RETURNING *`,
            [lead.id, eventKey, actor.id, JSON.stringify({ reason: input.reason ?? '非询盘归档' }), now.toISOString()],
          );
          return {
            lead: mapLeadRow(upd.rows[0], now, this.holidays),
            event: mapEventRow(ev.rows[0]),
          };
        }

        // Confirm: resolve sales team leader from DB (never set marketing self as leader_id!)
        const resolvedLeaderId = await this.resolveSalesLeader(lead, actor, input.leaderId);
        const companyName = input.companyName?.trim() || lead.company_name;
        const companyVerified = Boolean(input.companyName?.trim()) || lead.company_verified;

        // Async external writeback temporarily attaches leader_id and writes back external_code
        let externalCode = lead.external_code;
        let syncStatus: SyncStatus = 'none';
        let syncDetail: Record<string, unknown> | null = null;
        if (this.deps.externalLeadAdapter?.createPendingDispatch) {
          try {
            const res = await this.deps.externalLeadAdapter.createPendingDispatch({
              leadCode: lead.lead_code,
              companyName,
              leaderId: resolvedLeaderId,
              region: lead.region_code,
              productLine: lead.product_line,
            });
            externalCode = res.externalCode;
            syncStatus = 'synced';
            syncDetail = { externalCode, leaderId: resolvedLeaderId };
          } catch (err) {
            syncStatus = 'failed';
            syncDetail = { reason: err instanceof Error ? err.message : 'EXTERNAL_WRITE_FAILED' };
          }
        }

        const upd = await tx.query<Record<string, unknown>>(
          `UPDATE crm_leads
           SET status = 'pending_dispatch',
               leader_id = $2::bigint,
               company_name = $3,
               company_verified = $4,
               external_code = $5,
               updated_at = $6::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [lead.id, resolvedLeaderId, companyName, companyVerified, externalCode, now.toISOString()],
        );
        const ev = await tx.query<Record<string, unknown>>(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, sync_detail, created_at)
           VALUES ($1::bigint, $2, 'market_confirm', $3::bigint, $4::jsonb, $5, $6::jsonb, $7::timestamptz)
           RETURNING *`,
          [
            lead.id,
            eventKey,
            actor.id,
            JSON.stringify({ leaderId: resolvedLeaderId, externalCode }),
            syncStatus,
            syncDetail ? JSON.stringify(syncDetail) : null,
            now.toISOString(),
          ],
        );

        return {
          lead: mapLeadRow(upd.rows[0], now, this.holidays),
          event: mapEventRow(ev.rows[0]),
        };
      }),
    );
  }

  /** Bulk triage: processes ALL selected pending_triage leads. */
  async bulkMarketConfirm(
    actor: CrmActor,
    input: { leadIds: string[]; decision: 'confirm' | 'archive'; reason?: string },
  ): Promise<{
    processed: number;
    succeeded: string[];
    failed: Array<{ leadId: string; code: string; message: string }>;
  }> {
    requireWritable(actor);
    const succeeded: string[] = [];
    const failed: Array<{ leadId: string; code: string; message: string }> = [];
    for (const leadId of input.leadIds) {
      try {
        await this.marketConfirm(actor, { leadId, decision: input.decision, reason: input.reason });
        succeeded.push(leadId);
      } catch (err) {
        const code = err instanceof CrmLeadError || err instanceof CrmDenied ? err.code : 'BULK_TRIAGE_ERROR';
        const message = err instanceof Error ? err.message : '处理失败';
        failed.push({ leadId, code, message });
      }
    }
    return { processed: input.leadIds.length, succeeded, failed };
  }

  /** L4-9: Leader reassign — web & im_card share lead_id serial lock, checks cross-team isolation, clears old leader_id, validates target scope. */
  async leaderReassign(
    actor: CrmActor,
    input: {
      leadId: string;
      targetOwnerId: string;
      version: number;
      eventKey: string;
      channel?: 'web' | 'im_card';
      reason?: string;
    },
  ): Promise<{ lead: LeadRecord; event: LeadEventRecord; idempotent: boolean; syncStatus: SyncStatus }> {
    requireWritable(actor);
    if (!actor.roles.some(role => REASSIGN_ROLES.has(role))) {
      throw new CrmDenied('CRM_ACCESS_DENIED');
    }
    const eventKey = (input.eventKey ?? '').trim();
    if (!eventKey) throw new CrmLeadError(400, 'EVENT_KEY_REQUIRED', '事件键不能为空');
    const targetOwnerId = userId(input.targetOwnerId);

    await ensureLeadWriteGuard(this.executor);

    return this.withLeadLock(input.leadId, () =>
      this.runInTx(async tx => {
        // Idempotent replay by event_key (verify access to the matched event's lead and lead_id match)
        const existingEv = await tx.query<Record<string, unknown>>(
          `SELECT * FROM crm_lead_events WHERE event_key = $1 LIMIT 1`,
          [eventKey],
        );
        if (existingEv.rows.length > 0) {
          const ev = mapEventRow(existingEv.rows[0]);
          const evLead = await this.tryGetScopedLead(actor, ev.lead_id, tx);
          if (!evLead || ev.lead_id !== String(input.leadId)) {
            throw new CrmDenied('CRM_ACCESS_DENIED');
          }
          const lead = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);
          return { lead, event: ev, idempotent: true, syncStatus: ev.sync_status };
        }

        const lead = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);

        // Strict cross-team isolation for crm_team_lead
        const isElevated = actor.roles.some(r => r === 'crm_admin' || r === 'crm_mgmt');
        const isDeptHead = actor.roles.includes('crm_dept_head');
        if (!isElevated && !isDeptHead) {
          if (lead.department !== actor.department || lead.team_id !== actor.team) {
            throw new CrmDenied('CROSS_TEAM_FORBIDDEN');
          }
          if (lead.leader_id && lead.leader_id !== actor.id) {
            throw new CrmDenied('LEADER_MISMATCH');
          }
        }

        if (lead.status !== 'pending_dispatch' && lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'INVALID_LEAD_STATUS', '当前线索状态不允许改派');
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT', '线索已被他人更新，请刷新后重试');
        }

        // Validate target owner scope
        await this.assertCanAssignOwner(actor, lead, targetOwnerId);

        const now = this.now();
        const prevLeaderId = lead.leader_id;
        const prevOwnerId = lead.owner_id;

        // Clear old leader_id, set new owner_id, status='assigned', increment version
        const upd = await tx.query<Record<string, unknown>>(
          `UPDATE crm_leads
           SET status = 'assigned',
               owner_id = $2::bigint,
               owner_locked = TRUE,
               leader_id = NULL,
               assigned_at = COALESCE(assigned_at, $3::timestamptz),
               updated_at = $3::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [lead.id, targetOwnerId, now.toISOString()],
        );
        const updated = mapLeadRow(upd.rows[0], now, this.holidays);

        // External owner/follower sync without overwriting remarks/notes
        let syncStatus: SyncStatus = 'none';
        let syncDetail: Record<string, unknown> | null = null;
        if (lead.external_code && this.deps.externalLeadAdapter?.syncOwner) {
          try {
            await this.deps.externalLeadAdapter.syncOwner({
              externalCode: lead.external_code,
              ownerId: targetOwnerId,
              followerId: targetOwnerId,
              preserveNotes: true,
            });
            syncStatus = 'synced';
            syncDetail = { externalCode: lead.external_code, preserveNotes: true };
          } catch (err) {
            syncStatus = 'failed';
            syncDetail = {
              externalCode: lead.external_code,
              retryable: true,
              reason: err instanceof Error ? err.message : 'OWNER_SYNC_FAILED',
            };
          }
        }

        const evRes = await tx.query<Record<string, unknown>>(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, sync_detail, created_at)
           VALUES ($1::bigint, $2, 'leader_reassign', $3::bigint, $4::jsonb, $5, $6::jsonb, $7::timestamptz)
           RETURNING *`,
          [
            lead.id,
            eventKey,
            actor.id,
            JSON.stringify({
              previousLeaderId: prevLeaderId,
              previousOwnerId: prevOwnerId,
              targetOwnerId,
              channel: input.channel ?? 'web',
              reason: input.reason ?? '组长改派',
            }),
            syncStatus,
            syncDetail ? JSON.stringify(syncDetail) : null,
            now.toISOString(),
          ],
        );

        if (this.deps.imCardNotifier) {
          await this.deps.imCardNotifier.notifyAssignee({
            userId: targetOwnerId,
            leadId: updated.id,
            leadCode: updated.lead_code,
            channel: input.channel ?? 'web',
          });
        }

        return {
          lead: updated,
          event: mapEventRow(evRes.rows[0]),
          idempotent: false,
          syncStatus,
        };
      }),
    );
  }

  /** L4-12: Stage board transition with optimistic version lock & missing next-action gentle hint. */
  async updateStage(
    actor: CrmActor,
    input: { leadId: string; stage: LeadStage; version: number; nextAction?: string | null },
  ): Promise<{ lead: LeadRecord; gentleHint: string | null }> {
    requireWritable(actor);
    if (!VALID_STAGES.has(input.stage)) {
      throw new CrmLeadError(400, 'INVALID_STAGE', '无效的线索阶段');
    }
    if (input.stage === 'converted') {
      throw new CrmLeadError(400, 'USE_CONVERT_ACTION', '请使用“转为商机”动作完成转化');
    }
    await ensureLeadWriteGuard(this.executor);

    return this.withLeadLock(input.leadId, () =>
      this.runInTx(async tx => {
        const lead = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT', '线索版本已变更，已自动回滚并刷新');
        }
        const now = this.now();
        const nextAction = input.nextAction !== undefined ? input.nextAction : lead.next_action;
        const firstFollowupAt = lead.first_followup_at ?? (input.stage !== 'awaiting_first_call' ? now.toISOString() : null);

        const upd = await tx.query<Record<string, unknown>>(
          `UPDATE crm_leads
           SET stage = $2,
               next_action = $3,
               first_followup_at = $4::timestamptz,
               updated_at = $5::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [lead.id, input.stage, nextAction, firstFollowupAt, now.toISOString()],
        );
        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, created_at)
           VALUES ($1::bigint, $2, 'stage_change', $3::bigint, $4::jsonb, 'none', $5::timestamptz)`,
          [
            lead.id,
            generateEventKey(`stage:${lead.id}`),
            actor.id,
            JSON.stringify({ from: lead.stage, to: input.stage }),
            now.toISOString(),
          ],
        );

        const updated = mapLeadRow(upd.rows[0], now, this.holidays);
        const gentleHint = !updated.next_action?.trim()
          ? '提示：尚未填写下一步跟进计划，建议补充下次动作时间与内容'
          : null;
        return { lead: updated, gentleHint };
      }),
    );
  }

  /** L4-13: Convert lead to account + deal atomically; disabled when services not ready (forbids fake success). */
  async convertToDeal(
    actor: CrmActor,
    input: { leadId: string; version: number; eventKey?: string },
  ): Promise<{
    converted: boolean;
    idempotent: boolean;
    lead: LeadRecord;
    accountId: string;
    dealId: string;
  }> {
    requireWritable(actor);
    if (!this.conversionReady) {
      throw new CrmLeadError(503, 'CONVERSION_SERVICE_UNAVAILABLE', '客户与商机接口尚未就绪，暂不支持转化');
    }
    await ensureLeadWriteGuard(this.executor);

    return this.withLeadLock(input.leadId, () =>
      this.runInTx(async tx => {
        const lead = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);
        if (lead.status === 'converted' && lead.converted_account_id && lead.converted_deal_id) {
          return {
            converted: true,
            idempotent: true,
            lead,
            accountId: lead.converted_account_id,
            dealId: lead.converted_deal_id,
          };
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT', '线索版本已更新，请刷新后再转化');
        }

        const now = this.now();
        const eventKey = input.eventKey?.trim() || `convert:${lead.id}`;
        const claim = await tx.query<Record<string, unknown>>(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, created_at)
           VALUES ($1::bigint, $2, 'convert', $3::bigint, '{}'::jsonb, 'none', $4::timestamptz)
           ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
           RETURNING id`,
          [lead.id, eventKey, actor.id, now.toISOString()],
        );

        if (claim.rows.length === 0) {
          const reread = await this.requireScopedLeadForUpdate(actor, input.leadId, tx);
          return {
            converted: true,
            idempotent: true,
            lead: reread,
            accountId: reread.converted_account_id ?? '',
            dealId: reread.converted_deal_id ?? '',
          };
        }

        const timelineRes = await tx.query<Record<string, unknown>>(
          `SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint ORDER BY created_at ASC`,
          [lead.id],
        );
        const timeline = timelineRes.rows.map(mapEventRow);

        const { accountId } = await this.deps.accountService!.bindOrCreateAccount(lead);
        const { dealId } = await this.deps.dealService!.createDealFromLead({
          lead,
          accountId,
          attachments: lead.attachments,
          timeline,
        });

        const upd = await tx.query<Record<string, unknown>>(
          `UPDATE crm_leads
           SET status = 'converted',
               stage = 'converted',
               converted_account_id = $2::bigint,
               converted_deal_id = $3::bigint,
               updated_at = $4::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [lead.id, accountId, dealId, now.toISOString()],
        );
        await tx.query(
          `UPDATE crm_lead_events SET delta = $2::jsonb WHERE id = $1::bigint`,
          [claim.rows[0].id, JSON.stringify({ accountId, dealId, inheritedAttachments: lead.attachments.length })],
        );

        return {
          converted: true,
          idempotent: false,
          lead: mapLeadRow(upd.rows[0], now, this.holidays),
          accountId,
          dealId,
        };
      }),
    );
  }

  /** L4-11: 48 working-hour watchdog reminder — deduplicated by event_key and private-messaged only to owner_id. */
  async triggerOverdueWatchdog(
    actor: CrmActor,
    windowKey = '48h',
  ): Promise<{ reminded: Array<{ leadId: string; ownerId: string; workingHours: number }>; skipped: number }> {
    requireWritable(actor);
    await ensureLeadWriteGuard(this.executor);

    const { items } = await this.listLeads(actor, { status: 'assigned', overdueOnly: true });
    const reminded: Array<{ leadId: string; ownerId: string; workingHours: number }> = [];
    let skipped = 0;
    const now = this.now();

    for (const lead of items) {
      if (!lead.owner_id || !lead.overdue_48h) continue;
      const eventKey = `watchdog:${lead.id}:${windowKey}`;
      const ins = await this.executor.query<Record<string, unknown>>(
        `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, delta, sync_status, created_at)
         VALUES ($1::bigint, $2, 'watchdog_remind', $3::bigint, $4::jsonb, 'synced', $5::timestamptz)
         ON CONFLICT (event_key) DO NOTHING
         RETURNING id`,
        [
          lead.id,
          eventKey,
          actor.id,
          JSON.stringify({ recipientUserId: lead.owner_id, workingHours: lead.overdue_working_hours ?? 48 }),
          now.toISOString(),
        ],
      );
      if (ins.rows.length === 0) {
        skipped++;
        continue;
      }
      if (this.deps.imCardNotifier?.notifyWatchdog) {
        await this.deps.imCardNotifier.notifyWatchdog({
          userId: lead.owner_id,
          leadId: lead.id,
          leadCode: lead.lead_code,
          workingHours: lead.overdue_working_hours ?? 48,
        });
      }
      reminded.push({
        leadId: lead.id,
        ownerId: lead.owner_id,
        workingHours: lead.overdue_working_hours ?? 48,
      });
    }
    return { reminded, skipped };
  }

  /** List leads strictly constrained by SQL WHERE scope, plus summary analytics for drilldown. */
  async listLeads(
    actor: CrmActor,
    filter: ListLeadsFilter = {},
  ): Promise<{ items: LeadRecord[]; analytics: LeadAnalyticsSummary; conversionReady: boolean }> {
    const scope = buildLeadScopeSql(actor, 1);
    const clauses = [scope.clause];
    const params = [...scope.params];
    let idx = params.length + 1;

    if (filter.status && filter.status !== 'all') {
      params.push(filter.status);
      clauses.push(`status = $${idx++}`);
    }
    if (filter.stage && filter.stage !== 'all') {
      params.push(filter.stage);
      clauses.push(`stage = $${idx++}`);
    }
    if (filter.ownerId) {
      params.push(userId(filter.ownerId));
      clauses.push(`owner_id = $${idx++}::bigint`);
    }
    if (filter.mineOnly) {
      params.push(actor.id);
      clauses.push(`(owner_id = $${idx}::bigint OR leader_id = $${idx}::bigint)`);
      idx++;
    }
    if (filter.search?.trim()) {
      const term = `%${filter.search.trim()}%`;
      params.push(term);
      clauses.push(`(company_name ILIKE $${idx} OR lead_code ILIKE $${idx} OR COALESCE(model_hint, '') ILIKE $${idx})`);
      idx++;
    }

    const res = await this.executor.query<Record<string, unknown>>(
      `SELECT * FROM crm_leads WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, id DESC`,
      params,
    );
    const now = this.now();
    const allScoped = res.rows.map(row => mapLeadRow(row, now, this.holidays));

    const ownerMap = new Map<string, { ownerId: string; label: string; total: number; overdue: number }>();
    let gt48 = 0;
    let gt72 = 0;
    for (const lead of allScoped) {
      const key = lead.owner_id ?? (lead.leader_id ? `leader:${lead.leader_id}` : 'unassigned');
      const label = lead.owner_id
        ? `负责人 #${lead.owner_id}`
        : lead.leader_id
          ? `待组长 #${lead.leader_id} 改派`
          : '待分配';
      const entry = ownerMap.get(key) ?? { ownerId: key, label, total: 0, overdue: 0 };
      entry.total++;
      if (lead.overdue_48h) {
        entry.overdue++;
        if ((lead.overdue_working_hours ?? 0) >= 72) gt72++;
        else gt48++;
      }
      ownerMap.set(key, entry);
    }

    const analytics: LeadAnalyticsSummary = {
      total: allScoped.length,
      pendingTriage: allScoped.filter(l => l.status === 'pending_triage').length,
      pendingDispatch: allScoped.filter(l => l.status === 'pending_dispatch').length,
      assigned: allScoped.filter(l => l.status === 'assigned').length,
      converted: allScoped.filter(l => l.status === 'converted').length,
      overdueCount: allScoped.filter(l => l.overdue_48h).length,
      byOwner: [...ownerMap.values()],
      overdueBuckets: [
        { key: 'gt_48h', label: '超 48 工作小时', count: gt48 },
        { key: 'gt_72h', label: '超 72 工作小时', count: gt72 },
      ],
    };

    let items = allScoped;
    if (filter.overdueOnly) {
      items = items.filter(l => l.overdue_48h);
    }
    if (filter.overdueBucket === 'gt_48h') {
      items = items.filter(l => l.overdue_48h && (l.overdue_working_hours ?? 0) < 72);
    } else if (filter.overdueBucket === 'gt_72h') {
      items = items.filter(l => l.overdue_48h && (l.overdue_working_hours ?? 0) >= 72);
    }

    return { items, analytics, conversionReady: this.conversionReady };
  }

  async getLeadById(actor: CrmActor, leadId: string): Promise<LeadRecord> {
    const lead = await this.tryGetScopedLead(actor, leadId);
    if (!lead) {
      const exists = await this.executor.query<{ id: unknown }>(`SELECT id FROM crm_leads WHERE id = $1::bigint`, [leadId]);
      if (exists.rows.length > 0) throw new CrmDenied('CRM_ACCESS_DENIED');
      throw new CrmLeadError(404, 'LEAD_NOT_FOUND', '未找到该线索');
    }
    return lead;
  }

  async getLeadDetail(
    actor: CrmActor,
    leadId: string,
  ): Promise<{ lead: LeadRecord; timeline: LeadEventRecord[]; conversionReady: boolean }> {
    const lead = await this.getLeadById(actor, leadId);
    const evRes = await this.executor.query<Record<string, unknown>>(
      `SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint ORDER BY created_at DESC, id DESC`,
      [lead.id],
    );
    return {
      lead,
      timeline: evRes.rows.map(mapEventRow),
      conversionReady: this.conversionReady,
    };
  }

  /** Global search masked projection: blocks queries containing contact data (no reverse lookup). */
  async searchLeadsMasked(
    actor: CrmActor,
    query: string,
  ): Promise<Array<{ id: string; leadCode: string; companyName: string; status: LeadStatus; scoreGrade: string }>> {
    const trimmed = (query ?? '').trim();
    if (!trimmed) return [];
    if (hasContactData(trimmed)) {
      throw new CrmDenied('CONTACT_SEARCH_FORBIDDEN');
    }
    const { items } = await this.listLeads(actor, { search: trimmed });
    return items
      .filter(item => !hasContactData(item.company_name))
      .slice(0, 20)
      .map(item => ({
        id: item.id,
        leadCode: item.lead_code,
        companyName: item.company_name,
        status: item.status,
        scoreGrade: item.score_grade,
      }));
  }

  private async assertCanAssignOwner(
    actor: CrmActor,
    lead: LeadRecord,
    targetOwnerId: string,
  ): Promise<void> {
    if (!actor.roles.some(role => REASSIGN_ROLES.has(role))) {
      throw new CrmDenied('CRM_ACCESS_DENIED');
    }
    const isElevated = actor.roles.some(r => r === 'crm_admin' || r === 'crm_mgmt');
    const isDeptHead = actor.roles.includes('crm_dept_head');
    if (!isElevated && !isDeptHead) {
      if (lead.department !== actor.department || lead.team_id !== actor.team) {
        throw new CrmDenied('CROSS_TEAM_FORBIDDEN');
      }
      if (lead.leader_id && lead.leader_id !== actor.id) {
        throw new CrmDenied('LEADER_MISMATCH');
      }
    }

    const targetProfile = await this.getStaffProfile(targetOwnerId);
    if (!targetProfile || targetProfile.resigned) {
      throw new CrmLeadError(403, 'TARGET_OUT_OF_SCOPE', '目标承接人无效或已离职');
    }
    if (!targetProfile.productLines?.includes(lead.product_line)) {
      throw new CrmLeadError(403, 'TARGET_OUT_OF_SCOPE', '目标承接人不具备该产品线权限');
    }
    if (!isElevated) {
      if (targetProfile.department !== lead.department) {
        throw new CrmLeadError(403, 'TARGET_OUT_OF_SCOPE', '禁止跨部门改派');
      }
      if (!isDeptHead && targetProfile.team !== lead.team_id) {
        throw new CrmLeadError(403, 'TARGET_OUT_OF_SCOPE', '禁止跨团队改派');
      }
    }
  }

  private async tryGetScopedLead(
    actor: CrmActor,
    leadId: string,
    exec: SqlExecutor = this.executor,
  ): Promise<LeadRecord | undefined> {
    const scope = buildLeadScopeSql(actor, 2);
    const res = await exec.query<Record<string, unknown>>(
      `SELECT * FROM crm_leads WHERE id = $1::bigint AND ${scope.clause} LIMIT 1`,
      [leadId, ...scope.params],
    );
    return res.rows[0] ? mapLeadRow(res.rows[0], this.now(), this.holidays) : undefined;
  }

  private async requireScopedLeadForUpdate(
    actor: CrmActor,
    leadId: string,
    tx: SqlExecutor,
  ): Promise<LeadRecord> {
    const scope = buildLeadScopeSql(actor, 2);
    const res = await tx.query<Record<string, unknown>>(
      `SELECT * FROM crm_leads WHERE id = $1::bigint AND ${scope.clause} FOR UPDATE`,
      [leadId, ...scope.params],
    );
    if (res.rows.length > 0) {
      return mapLeadRow(res.rows[0], this.now(), this.holidays);
    }
    const exists = await tx.query<{ id: unknown }>(`SELECT id FROM crm_leads WHERE id = $1::bigint`, [leadId]);
    if (exists.rows.length > 0) {
      throw new CrmDenied('CRM_ACCESS_DENIED');
    }
    throw new CrmLeadError(404, 'LEAD_NOT_FOUND', '未找到该线索');
  }
}
