import { randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { hasContactData } from '../../../workbench-shell/src/shared/registration';
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  CALLBACK_MERGE_WINDOW_MS,
  LEAD_BOARD_STAGES,
  LEAD_FIELD_SOURCES,
  LEAD_SOURCES,
  MAX_ATTACHMENTS_PER_CAPTURE,
  MAX_ATTACHMENT_BYTES,
  SLA_WORKING_HOURS_LIMIT,
  calculateWorkingHours,
  canTransitionStage,
  isPlaceholderValue,
  isValidLeadStatus,
  maskPhone,
  normalizePhone,
  type CallerRole,
  type EmptyReason,
  type LeadEventRecord,
  type LeadFieldSource,
  type LeadRecord,
  type LeadStatus,
  type RegistryStatus,
  type ScoreFactor,
  type ScoreGrade,
} from '../shared/leads';
import { CrmDenied, requireWritable, userId, type CrmActor } from './access';
import { queryRows, runTransaction, type SqlRow } from './db-adapter';
import {
  CrmLeadError,
  buildLeadScopeSql,
  canAccessLeadScope,
  createDbLeaderResolver,
  requireLeadAccess,
  type LeadPersonaView,
  type LeadScopeLike,
  type LeaderResolver,
} from './leads-scope';
import { ensureLeadUniqueIndexes } from './schema';

export interface AsrExtractResult {
  transcript: string;
  confidence: number;
  fields: {
    terminalCompany?: string;
    terminalContact?: string;
    callerCompany?: string;
    callerContact?: string;
    callerRole?: CallerRole;
    phone?: string;
    intentSummary?: string;
    nextFollowUpAt?: string;
    brandModelSpecified?: boolean;
    productLine?: string;
    regionCode?: string;
    source?: string;
  };
  lowConfidenceFields: string[];
}

export interface AsrTranscriber {
  transcribe(
    input: { recordingId: string; audioUrl?: string; durationSec?: number },
    signal?: AbortSignal,
  ): Promise<AsrExtractResult>;
}

export interface RegistryCandidate {
  legalName: string;
  creditCode: string;
  registrationStatus: 'active' | 'revoked' | 'cancelled' | 'unknown';
  entityType: 'enterprise' | 'university' | 'institute' | 'government' | 'other';
  equityParentCode?: string | null;
  affiliatedCodes?: string[];
}

export interface ExternalRegistryProvider {
  lookup(companyName: string): Promise<RegistryCandidate[]>;
}

export interface ExternalDedupRecord {
  source: 'erp_order_source' | 'legacy_crm_adapter' | 'business_ledger';
  recordRef: string;
  companyName?: string;
  contactName?: string;
  ownerId?: string | null;
  status?: string;
  lastActivityAt: string;
  scope: LeadScopeLike;
}

export interface ExternalDedupSource {
  findByPhone(phoneNormalized: string): Promise<ExternalDedupRecord[]>;
}

export interface CustomerOwnerLookup {
  findOwnerByCompany(companyName: string, productLine: string): Promise<{
    ownerId: string;
    customerRef: string;
    active: boolean;
  } | null>;
}

export interface DealConversionGateway {
  isReady(): Promise<{ ready: boolean; reason?: string }>;
  createAccountAndDeal(input: {
    leadId: string;
    leadCode: string;
    terminalCompany: string;
    productLine: string;
    ownerId: string;
    actorId: string;
  }): Promise<{ accountId: string; dealId: string }>;
}

export interface LeadServiceDeps {
  leaderResolver?: LeaderResolver;
  asrTranscriber?: AsrTranscriber;
  externalRegistryProvider?: ExternalRegistryProvider;
  erpOrderSource?: ExternalDedupSource;
  legacyCrmAdapter?: ExternalDedupSource;
  businessLedgerSource?: ExternalDedupSource;
  customerOwnerLookup?: CustomerOwnerLookup;
  dealConversionGateway?: DealConversionGateway;
  holidays?: ReadonlySet<string>;
  now?: () => Date;
  generateLeadCode?: () => string;
  defaultAsrTimeoutMs?: number;
}

const defaultDealGateway: DealConversionGateway = {
  async isReady() {
    return { ready: false, reason: 'DEAL_MODULE_NOT_READY' };
  },
  async createAccountAndDeal() {
    throw new CrmLeadError(501, 'DEAL_MODULE_NOT_READY', 'Account and deal module is not ready');
  },
};

const defaultAsrTranscriber: AsrTranscriber = {
  async transcribe() {
    throw new CrmLeadError(503, 'ASR_PROVIDER_NOT_CONFIGURED');
  },
};

const defaultRegistryProvider: ExternalRegistryProvider = {
  async lookup() {
    return [];
  },
};

const emptyDedupSource: ExternalDedupSource = {
  async findByPhone() {
    return [];
  },
};

const emptyOwnerLookup: CustomerOwnerLookup = {
  async findOwnerByCompany() {
    return null;
  },
};

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date(0).toISOString();
}

function asNullableIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return asIso(value);
}

function asNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function asJsonRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function asScoreFactors(value: unknown): ScoreFactor[] {
  if (Array.isArray(value)) return value as ScoreFactor[];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed as ScoreFactor[];
    } catch {
      return [];
    }
  }
  return [];
}

function mapLeadRow(row: SqlRow): LeadRecord {
  const status = isValidLeadStatus(row.status) ? row.status : 'pending_triage';
  const stage = isValidLeadStatus(row.stage) ? row.stage : status;
  return {
    id: String(row.id),
    leadCode: String(row.lead_code),
    phoneNormalized: asNullableString(row.phone_normalized),
    phoneRaw: asNullableString(row.phone_raw),
    terminalCompany: asNullableString(row.terminal_company),
    terminalContact: asNullableString(row.terminal_contact),
    callerCompany: asNullableString(row.caller_company),
    callerContact: asNullableString(row.caller_contact),
    callerRole: (row.caller_role === 'terminal' || row.caller_role === 'channel_proxy' ? row.caller_role : 'unknown'),
    brandModelSpecified: row.brand_model_specified === true,
    source: String(row.source ?? '其他'),
    sourceChannel: asNullableString(row.source_channel),
    intentSummary: asNullableString(row.intent_summary),
    score: Number(row.score ?? 0),
    scoreGrade: (['S', 'A', 'B', 'C'].includes(String(row.score_grade)) ? String(row.score_grade) : 'C') as ScoreGrade,
    scoreFactors: asScoreFactors(row.score_factors),
    registryStatus: String(row.registry_status ?? 'unverified') as RegistryStatus,
    registrySnapshot: row.registry_snapshot ? asJsonRecord(row.registry_snapshot) : null,
    dedupStatus: (row.dedup_status === 'duplicate_hit' || row.dedup_status === 'review_required'
      ? row.dedup_status : 'clean'),
    dedupSummary: row.dedup_summary ? asJsonRecord(row.dedup_summary) : null,
    regionCode: String(row.region_code),
    productLine: String(row.product_line),
    department: String(row.department),
    team: String(row.team),
    leaderId: asNullableString(row.leader_id),
    ownerId: asNullableString(row.owner_id),
    createdBy: String(row.created_by),
    status,
    stage,
    nextStep: asNullableString(row.next_step),
    nextFollowUpAt: asNullableIso(row.next_follow_up_at),
    lastActivityAt: asIso(row.last_activity_at),
    externalRef: asNullableString(row.external_ref),
    dealId: asNullableString(row.deal_id),
    version: Number(row.version ?? 1),
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
  };
}

function mapEventRow(row: SqlRow): LeadEventRecord {
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    kind: String(row.kind),
    eventKey: asNullableString(row.event_key),
    recordingId: asNullableString(row.recording_id),
    actorId: String(row.actor_id),
    payload: asJsonRecord(row.payload),
    syncStatus: String(row.sync_status ?? 'local_only'),
    syncResult: row.sync_result ? asJsonRecord(row.sync_result) : null,
    createdAt: asIso(row.created_at),
  };
}

export function computeExplainableScore(input: {
  phoneNormalized?: string | null;
  registryStatus?: RegistryStatus;
  brandModelSpecified?: boolean;
  intentSummary?: string | null;
  source?: string | null;
  callerRole?: CallerRole;
  nextFollowUpAt?: string | null;
  nextStep?: string | null;
}): { score: number; grade: ScoreGrade; factors: ScoreFactor[] } {
  const factors: ScoreFactor[] = [
    {
      key: 'valid_phone',
      label: '有效联系电话',
      weight: 20,
      points: input.phoneNormalized ? 20 : 0,
      matched: Boolean(input.phoneNormalized),
      rationale: input.phoneNormalized ? '已标准化有效手机号' : '缺少有效手机号',
    },
    {
      key: 'registry_verified',
      label: '主体登记核验',
      weight: 20,
      points: input.registryStatus === 'verified' ? 20 : 0,
      matched: input.registryStatus === 'verified',
      rationale: input.registryStatus === 'verified' ? '终端主体登记核验通过' : '终端主体尚未核验通过',
    },
    {
      key: 'brand_model_specified',
      label: '明确品牌型号',
      weight: 20,
      points: input.brandModelSpecified ? 20 : 0,
      matched: Boolean(input.brandModelSpecified),
      rationale: input.brandModelSpecified ? '客户明确指定品牌或型号' : '未指定具体品牌或型号',
    },
    {
      key: 'clear_intent',
      label: '明确需求描述',
      weight: 15,
      points: typeof input.intentSummary === 'string' && input.intentSummary.trim().length >= 8 ? 15 : 0,
      matched: typeof input.intentSummary === 'string' && input.intentSummary.trim().length >= 8,
      rationale: typeof input.intentSummary === 'string' && input.intentSummary.trim().length >= 8
        ? '已采集具体采购意向摘要'
        : '意向描述不足，需补充',
    },
    {
      key: 'referral_or_direct',
      label: '高质来源',
      weight: 15,
      points: input.source === '客户介绍' || input.callerRole === 'terminal' ? 15 : 0,
      matched: input.source === '客户介绍' || input.callerRole === 'terminal',
      rationale: input.source === '客户介绍'
        ? '来源为客户介绍'
        : input.callerRole === 'terminal'
          ? '终端客户直接来电'
          : '非终端直连或客户介绍来源',
    },
    {
      key: 'next_followup_set',
      label: '明确下一步',
      weight: 10,
      points: Boolean(input.nextFollowUpAt || (input.nextStep && input.nextStep.trim())) ? 10 : 0,
      matched: Boolean(input.nextFollowUpAt || (input.nextStep && input.nextStep.trim())),
      rationale: Boolean(input.nextFollowUpAt || (input.nextStep && input.nextStep.trim()))
        ? '已设定下次跟进计划'
        : '尚未设定下一步跟进计划',
    },
  ];
  const score = factors.reduce((sum, item) => sum + item.points, 0);
  const grade: ScoreGrade = score >= 85 ? 'S' : score >= 65 ? 'A' : score >= 45 ? 'B' : 'C';
  return { score, grade, factors };
}

function resolveEffectiveSource(
  rawSource: string | undefined,
  callerRole: CallerRole,
  brandModelSpecified: boolean,
): { source: string; forced: boolean; reason?: string } {
  if (callerRole === 'channel_proxy' && brandModelSpecified) {
    return { source: '客户介绍', forced: true, reason: 'channel_proxy_with_terminal_brand_model' };
  }
  const clean = typeof rawSource === 'string' && rawSource.trim() ? rawSource.trim() : '其他';
  return { source: clean, forced: false };
}

function defaultLeadCodeGenerator(now: () => Date): string {
  const date = now();
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `LD-${y}${m}${d}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function requireProductLineInActor(actor: CrmActor, productLine: string): void {
  if (!actor.productLines.includes(productLine)) {
    throw new CrmDenied('PRODUCT_LINE_LOCKED');
  }
}

function hasEquityRelation(candidates: RegistryCandidate[]): boolean {
  if (candidates.length <= 1) return true;
  const parents = new Set(
    candidates
      .map(c => c.equityParentCode?.trim())
      .filter((code): code is string => Boolean(code)),
  );
  if (parents.size === 1 && candidates.every(c => c.equityParentCode?.trim())) {
    return true;
  }
  const codes = new Set(candidates.map(c => c.creditCode));
  return candidates.every(c =>
    (c.affiliatedCodes ?? []).some(code => code !== c.creditCode && codes.has(code)),
  );
}

const OVERDUE_ELIGIBLE_STATUSES = new Set<LeadStatus>([
  'pending_triage',
  'pending_dispatch',
  'assigned',
]);

export function createLeadService(db: Database, deps: LeadServiceDeps = {}) {
  const leaderResolver = deps.leaderResolver ?? createDbLeaderResolver(db);
  const asrTranscriber = deps.asrTranscriber ?? defaultAsrTranscriber;
  const registryProvider = deps.externalRegistryProvider ?? defaultRegistryProvider;
  const erpOrderSource = deps.erpOrderSource ?? emptyDedupSource;
  const legacyCrmAdapter = deps.legacyCrmAdapter ?? emptyDedupSource;
  const businessLedgerSource = deps.businessLedgerSource ?? emptyDedupSource;
  const customerOwnerLookup = deps.customerOwnerLookup ?? emptyOwnerLookup;
  const dealGateway = deps.dealConversionGateway ?? defaultDealGateway;
  const holidays = deps.holidays ?? new Set<string>();
  const now = deps.now ?? (() => new Date());
  const generateLeadCode = deps.generateLeadCode ?? (() => defaultLeadCodeGenerator(now));
  const defaultAsrTimeoutMs = deps.defaultAsrTimeoutMs ?? 8000;
  const registryCache = new Map<string, RegistryCandidate[]>();

  async function findLeadById(leadId: string, tx?: object, forUpdate = false): Promise<LeadRecord | null> {
    const id = userId(leadId);
    const rows = await queryRows(
      db,
      `SELECT * FROM crm_leads WHERE id = $1::bigint${forUpdate ? ' FOR UPDATE' : ''}`,
      [id],
      tx,
    );
    return rows.length ? mapLeadRow(rows[0]) : null;
  }

  async function findLeadByPhone(phoneNormalized: string, tx?: object, forUpdate = false): Promise<LeadRecord | null> {
    const rows = await queryRows(
      db,
      `SELECT * FROM crm_leads WHERE phone_normalized = $1${forUpdate ? ' FOR UPDATE' : ''}`,
      [phoneNormalized],
      tx,
    );
    return rows.length ? mapLeadRow(rows[0]) : null;
  }

  async function findEventByRecording(recordingId: string, tx?: object): Promise<LeadEventRecord | null> {
    const rows = await queryRows(
      db,
      'SELECT * FROM crm_lead_events WHERE recording_id = $1',
      [recordingId],
      tx,
    );
    return rows.length ? mapEventRow(rows[0]) : null;
  }

  async function findEventByKey(eventKey: string, tx?: object): Promise<LeadEventRecord | null> {
    const rows = await queryRows(
      db,
      'SELECT * FROM crm_lead_events WHERE event_key = $1',
      [eventKey],
      tx,
    );
    return rows.length ? mapEventRow(rows[0]) : null;
  }

  async function findConvertEvent(leadId: string, tx?: object): Promise<LeadEventRecord | null> {
    const rows = await queryRows(
      db,
      "SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint AND kind = 'convert'",
      [leadId],
      tx,
    );
    return rows.length ? mapEventRow(rows[0]) : null;
  }

  async function insertEventIdempotent(
    actor: CrmActor,
    input: {
      leadId: string;
      kind: string;
      eventKey?: string | null;
      recordingId?: string | null;
      payload: Record<string, unknown>;
      syncStatus?: string;
      syncResult?: Record<string, unknown> | null;
      createdAt?: string;
    },
    tx: object,
  ): Promise<{ inserted: boolean; event: LeadEventRecord; lead: LeadRecord }> {
    const conflictClause = input.kind === 'convert'
      ? "ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING"
      : input.recordingId
        ? 'ON CONFLICT (recording_id) DO NOTHING'
        : input.eventKey
          ? 'ON CONFLICT (event_key) DO NOTHING'
          : '';
    const createdAt = input.createdAt ?? now().toISOString();
    const rows = await queryRows(
      db,
      `INSERT INTO crm_lead_events (lead_id, kind, event_key, recording_id, actor_id, payload, sync_status, sync_result, created_at)
       VALUES ($1::bigint, $2, $3, $4, $5::bigint, $6::jsonb, $7, $8::jsonb, $9::timestamptz)
       ${conflictClause}
       RETURNING *`,
      [
        input.leadId,
        input.kind,
        input.eventKey ?? null,
        input.recordingId ?? null,
        actor.id,
        JSON.stringify(input.payload),
        input.syncStatus ?? 'local_only',
        input.syncResult ? JSON.stringify(input.syncResult) : null,
        createdAt,
      ],
      tx,
    );
    if (rows.length > 0) {
      const lead = (await findLeadById(input.leadId, tx))!;
      return { inserted: true, event: mapEventRow(rows[0]), lead };
    }
    // Conflict occurred: re-read existing event and verify actor access before returning.
    const existing = input.kind === 'convert'
      ? await findConvertEvent(input.leadId, tx)
      : input.recordingId
        ? await findEventByRecording(input.recordingId, tx)
        : input.eventKey
          ? await findEventByKey(input.eventKey, tx)
          : null;
    if (!existing) {
      throw new CrmLeadError(409, 'EVENT_CONFLICT');
    }
    const lead = await findLeadById(existing.leadId, tx);
    if (!lead) throw new CrmDenied('CRM_ACCESS_DENIED');
    requireLeadAccess(actor, lead);
    return { inserted: false, event: existing, lead };
  }

  async function insertLeadWithCollisionHandling(
    actor: CrmActor,
    data: {
      phoneNormalized: string | null;
      phoneRaw: string | null;
      terminalCompany: string | null;
      terminalContact: string | null;
      callerCompany: string | null;
      callerContact: string | null;
      callerRole: CallerRole;
      brandModelSpecified: boolean;
      source: string;
      sourceChannel: string | null;
      intentSummary: string | null;
      regionCode: string;
      productLine: string;
      department: string;
      team: string;
      leaderId?: string | null;
      ownerId?: string | null;
      nextStep?: string | null;
      nextFollowUpAt?: string | null;
      externalRef?: string | null;
      lastActivityAt?: string;
    },
    tx: object,
  ): Promise<{ created: true; lead: LeadRecord } | { created: false; conflict: 'phone'; existingLead: LeadRecord }> {
    const score = computeExplainableScore({
      phoneNormalized: data.phoneNormalized,
      registryStatus: 'unverified',
      brandModelSpecified: data.brandModelSpecified,
      intentSummary: data.intentSummary,
      source: data.source,
      callerRole: data.callerRole,
      nextFollowUpAt: data.nextFollowUpAt,
      nextStep: data.nextStep,
    });
    const ts = data.lastActivityAt ?? now().toISOString();

    for (let attempt = 0; attempt < 5; attempt++) {
      const leadCode = generateLeadCode();
      const rows = await queryRows(
        db,
        `INSERT INTO crm_leads (
          lead_code, phone_normalized, phone_raw, terminal_company, terminal_contact,
          caller_company, caller_contact, caller_role, brand_model_specified,
          source, source_channel, intent_summary, score, score_grade, score_factors,
          registry_status, dedup_status, region_code, product_line, department, team,
          leader_id, owner_id, created_by, status, stage, next_step, next_follow_up_at,
          last_activity_at, external_ref, version, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15::jsonb,
          'unverified', 'clean', $16, $17, $18, $19,
          $20::bigint, $21::bigint, $22::bigint, 'pending_triage', 'pending_triage', $23, $24::timestamptz,
          $25::timestamptz, $26, 1, $25::timestamptz, $25::timestamptz
        ) ON CONFLICT DO NOTHING RETURNING *`,
        [
          leadCode,
          data.phoneNormalized,
          data.phoneRaw,
          data.terminalCompany,
          data.terminalContact,
          data.callerCompany,
          data.callerContact,
          data.callerRole,
          data.brandModelSpecified,
          data.source,
          data.sourceChannel,
          data.intentSummary,
          score.score,
          score.grade,
          JSON.stringify(score.factors),
          data.regionCode,
          data.productLine,
          data.department,
          data.team,
          data.leaderId ?? null,
          data.ownerId ?? null,
          actor.id,
          data.nextStep ?? null,
          data.nextFollowUpAt ?? null,
          ts,
          data.externalRef ?? null,
        ],
        tx,
      );
      if (rows.length > 0) {
        return { created: true, lead: mapLeadRow(rows[0]) };
      }
      if (data.phoneNormalized) {
        const existingPhone = await findLeadByPhone(data.phoneNormalized, tx);
        if (existingPhone) {
          return { created: false, conflict: 'phone', existingLead: existingPhone };
        }
      }
      const codeCollision = await queryRows(
        db,
        'SELECT id FROM crm_leads WHERE lead_code = $1',
        [leadCode],
        tx,
      );
      if (codeCollision.length > 0) {
        continue;
      }
      break;
    }
    throw new CrmLeadError(409, 'LEAD_CODE_COLLISION_EXHAUSTED');
  }

  function enrichSla(lead: LeadRecord, refNow: Date): LeadRecord {
    const workingHoursElapsed = calculateWorkingHours(lead.lastActivityAt, refNow, holidays);
    const overdue48h = OVERDUE_ELIGIBLE_STATUSES.has(lead.status) && workingHoursElapsed > SLA_WORKING_HOURS_LIMIT;
    return { ...lead, workingHoursElapsed, overdue48h };
  }

  function redactDedupHit(
    source: 'local_crm' | 'erp_order_source' | 'legacy_crm_adapter' | 'business_ledger',
    actor: CrmActor,
    phoneNormalized: string,
    hit: {
      recordRef: string;
      companyName?: string | null;
      ownerId?: string | null;
      status?: string;
      lastActivityAt: string;
      scope: LeadScopeLike;
    },
    windowMs: number,
    refNowMs: number,
  ) {
    const lastMs = Date.parse(hit.lastActivityAt);
    const windowExceeded = Number.isFinite(lastMs) ? (refNowMs - lastMs) > windowMs : true;
    const inScope = canAccessLeadScope(actor, hit.scope);
    if (!inScope) {
      return {
        source,
        crossScope: true,
        duplicateDetected: true,
        maskedPhone: maskPhone(phoneNormalized),
        windowExceeded,
      };
    }
    return {
      source,
      crossScope: false,
      duplicateDetected: true,
      recordRef: hit.recordRef,
      companyName: hit.companyName ?? null,
      ownerId: hit.ownerId ?? null,
      status: hit.status ?? null,
      maskedPhone: maskPhone(phoneNormalized),
      lastActivityAt: hit.lastActivityAt,
      windowExceeded,
    };
  }

  return {
    getLeadMeta(actor: CrmActor) {
      return {
        productLines: [...actor.productLines],
        region: actor.region,
        department: actor.department,
        team: actor.team,
        roles: [...actor.roles],
        readOnly: actor.impersonating || actor.roles.every(r => r === 'crm_viewer'),
        stages: [...LEAD_BOARD_STAGES],
        sources: [...LEAD_SOURCES],
      };
    },

    // Node 1: asr-extract
    async asrExtract(
      actor: CrmActor,
      input: {
        recordingId: string;
        audioUrl?: string;
        durationSec?: number;
        productLine?: string;
        regionCode?: string;
        eventKey?: string;
        timeoutMs?: number;
      },
    ) {
      requireWritable(actor);
      const recordingId = typeof input.recordingId === 'string' ? input.recordingId.trim() : '';
      if (!recordingId || recordingId.length > 128) {
        throw new CrmLeadError(400, 'INVALID_RECORDING_ID');
      }
      const productLine = input.productLine ?? actor.productLines[0];
      requireProductLineInActor(actor, productLine);
      const regionCode = input.regionCode ?? actor.region;

      // Fast-path recording dedup check with permission re-check (核权回读).
      const preExisting = await findEventByRecording(recordingId);
      if (preExisting) {
        const lead = await findLeadById(preExisting.leadId);
        if (!lead) throw new CrmDenied('CRM_ACCESS_DENIED');
        requireLeadAccess(actor, lead);
        return { mode: 'deduplicated' as const, deduplicated: true, lead, event: preExisting };
      }

      const timeoutMs = Math.max(10, input.timeoutMs ?? defaultAsrTimeoutMs);
      let extracted: AsrExtractResult | null = null;
      let timedOut = false;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;

      try {
        extracted = await Promise.race([
          asrTranscriber.transcribe(
            { recordingId, audioUrl: input.audioUrl, durationSec: input.durationSec },
            controller.signal,
          ),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(Object.assign(new Error('ASR_TIMEOUT'), { code: 'ASR_TIMEOUT' }));
            }, timeoutMs);
          }),
        ]);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === 'ASR_TIMEOUT' || (error instanceof Error && /timeout|abort/i.test(error.message))) {
          timedOut = true;
        } else {
          throw error;
        }
      } finally {
        if (timer) clearTimeout(timer);
      }

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        if (timedOut || !extracted) {
          const insertedLead = await insertLeadWithCollisionHandling(actor, {
            phoneNormalized: null,
            phoneRaw: null,
            terminalCompany: null,
            terminalContact: null,
            callerCompany: null,
            callerContact: null,
            callerRole: 'unknown',
            brandModelSpecified: false,
            source: '电话咨询',
            sourceChannel: 'asr_offline',
            intentSummary: '语音转写超时，已转离线队列待处理',
            regionCode,
            productLine,
            department: actor.department,
            team: actor.team,
          }, tx);
          if (!insertedLead.created) {
            throw new CrmLeadError(409, 'UNEXPECTED_PHONE_CONFLICT');
          }
          const ev = await insertEventIdempotent(actor, {
            leadId: insertedLead.lead.id,
            kind: 'asr_extract',
            eventKey: input.eventKey ?? null,
            recordingId,
            payload: { offlineFallback: true, reason: 'ASR_TIMEOUT', audioUrl: input.audioUrl ?? null },
            syncStatus: 'pending',
          }, tx);
          return {
            mode: ev.inserted ? ('offline_fallback' as const) : ('deduplicated' as const),
            deduplicated: !ev.inserted,
            lead: ev.lead,
            event: ev.event,
          };
        }

        const fields = extracted.fields;
        const effectiveProductLine = fields.productLine ?? productLine;
        requireProductLineInActor(actor, effectiveProductLine);
        const effectiveRegion = fields.regionCode ?? regionCode;
        const callerRole: CallerRole = fields.callerRole ?? 'unknown';
        const brandModelSpecified = fields.brandModelSpecified === true;
        const { source, forced, reason } = resolveEffectiveSource(
          fields.source ?? '电话咨询',
          callerRole,
          brandModelSpecified,
        );
        const phoneNormalized = normalizePhone(fields.phone);

        const created = await insertLeadWithCollisionHandling(actor, {
          phoneNormalized,
          phoneRaw: typeof fields.phone === 'string' ? fields.phone : null,
          terminalCompany: fields.terminalCompany ?? null,
          terminalContact: fields.terminalContact ?? null,
          callerCompany: fields.callerCompany ?? null,
          callerContact: fields.callerContact ?? null,
          callerRole,
          brandModelSpecified,
          source,
          sourceChannel: 'asr',
          intentSummary: fields.intentSummary ?? null,
          regionCode: effectiveRegion,
          productLine: effectiveProductLine,
          department: actor.department,
          team: actor.team,
          nextFollowUpAt: fields.nextFollowUpAt ?? null,
        }, tx);

        if (!created.created) {
          // Same-phone conflict: check access; if out of scope, return redacted dedup signal without leaking plaintext!
          const existing = created.existingLead;
          if (!canAccessLeadScope(actor, existing)) {
            return {
              mode: 'duplicate_cross_scope' as const,
              deduplicated: true,
              redactedHit: redactDedupHit(
                'local_crm',
                actor,
                phoneNormalized!,
                {
                  recordRef: existing.leadCode,
                  companyName: existing.terminalCompany,
                  ownerId: existing.ownerId,
                  status: existing.status,
                  lastActivityAt: existing.lastActivityAt,
                  scope: existing,
                },
                CALLBACK_MERGE_WINDOW_MS,
                now().getTime(),
              ),
            };
          }
          const ev = await insertEventIdempotent(actor, {
            leadId: existing.id,
            kind: 'asr_extract',
            eventKey: input.eventKey ?? null,
            recordingId,
            payload: {
              duplicatePhoneConflict: true,
              transcript: extracted.transcript,
              confidence: extracted.confidence,
              lowConfidenceFields: extracted.lowConfidenceFields,
            },
            syncStatus: 'local_only',
          }, tx);
          return {
            mode: 'duplicate_existing' as const,
            deduplicated: true,
            lead: ev.lead,
            event: ev.event,
          };
        }

        const ev = await insertEventIdempotent(actor, {
          leadId: created.lead.id,
          kind: 'asr_extract',
          eventKey: input.eventKey ?? null,
          recordingId,
          payload: {
            transcript: extracted.transcript,
            confidence: extracted.confidence,
            lowConfidenceFields: extracted.lowConfidenceFields,
            sourceForced: forced,
            sourceForceReason: reason ?? null,
          },
          syncStatus: 'local_only',
        }, tx);

        return {
          mode: ev.inserted ? ('created' as const) : ('deduplicated' as const),
          deduplicated: !ev.inserted,
          lead: ev.lead,
          event: ev.event,
        };
      });
    },

    // Node 2: callback-merge (24h same-phone serial lock merge)
    async callbackMerge(
      actor: CrmActor,
      input: {
        phone: string;
        callbackAt?: string;
        recordingId?: string;
        eventKey?: string;
        terminalCompany?: string;
        terminalContact?: string;
        callerCompany?: string;
        callerContact?: string;
        intentSummary?: string;
        nextFollowUpAt?: string;
        reassignOwnerId?: string;
      },
    ) {
      requireWritable(actor);
      const phoneNormalized = normalizePhone(input.phone);
      if (!phoneNormalized) {
        throw new CrmLeadError(400, 'INVALID_PHONE', 'A valid phone number is required for callback merge');
      }

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });

        if (input.recordingId) {
          const existingEv = await findEventByRecording(input.recordingId, tx);
          if (existingEv) {
            const lead = await findLeadById(existingEv.leadId, tx);
            if (!lead) throw new CrmDenied('CRM_ACCESS_DENIED');
            requireLeadAccess(actor, lead);
            return { merged: false, idempotent: true, windowExpired: false, lead, event: existingEv };
          }
        }
        if (input.eventKey) {
          const existingEv = await findEventByKey(input.eventKey, tx);
          if (existingEv) {
            const lead = await findLeadById(existingEv.leadId, tx);
            if (!lead) throw new CrmDenied('CRM_ACCESS_DENIED');
            requireLeadAccess(actor, lead);
            return { merged: false, idempotent: true, windowExpired: false, lead, event: existingEv };
          }
        }

        // Serial lock on lead_id via FOR UPDATE.
        const lead = await findLeadByPhone(phoneNormalized, tx, true);
        if (!lead) {
          throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        }
        requireLeadAccess(actor, lead);

        const callbackDate = input.callbackAt ? new Date(input.callbackAt) : now();
        const callbackMs = callbackDate.getTime();
        if (!Number.isFinite(callbackMs)) {
          throw new CrmLeadError(400, 'INVALID_CALLBACK_TIME');
        }
        const elapsedMs = callbackMs - Date.parse(lead.lastActivityAt);
        if (elapsedMs > CALLBACK_MERGE_WINDOW_MS) {
          return {
            merged: false,
            idempotent: false,
            windowExpired: true,
            action: 'review_required' as const,
            lead,
          };
        }

        // Only fill empty or placeholder values; preserve manually verified company name and owner.
        const nextTerminalCompany = isPlaceholderValue(lead.terminalCompany) && !isPlaceholderValue(input.terminalCompany)
          ? input.terminalCompany!.trim()
          : lead.terminalCompany;
        const nextTerminalContact = isPlaceholderValue(lead.terminalContact) && !isPlaceholderValue(input.terminalContact)
          ? input.terminalContact!.trim()
          : lead.terminalContact;
        const nextCallerCompany = isPlaceholderValue(lead.callerCompany) && !isPlaceholderValue(input.callerCompany)
          ? input.callerCompany!.trim()
          : lead.callerCompany;
        const nextCallerContact = isPlaceholderValue(lead.callerContact) && !isPlaceholderValue(input.callerContact)
          ? input.callerContact!.trim()
          : lead.callerContact;
        const nextIntent = isPlaceholderValue(lead.intentSummary) && typeof input.intentSummary === 'string' && input.intentSummary.trim()
          ? input.intentSummary.trim()
          : lead.intentSummary;
        const nextFollowUp = lead.nextFollowUpAt ?? input.nextFollowUpAt ?? null;

        let nextOwnerId = lead.ownerId;
        let nextDept = lead.department;
        let nextTeam = lead.team;
        if (input.reassignOwnerId !== undefined) {
          const canReassign = actor.roles.some(role =>
            role === 'crm_team_lead' || role === 'crm_dept_head' || role === 'crm_admin' || role === 'crm_mgmt',
          );
          if (!canReassign) {
            throw new CrmDenied('REASSIGN_FORBIDDEN');
          }
          const resolved = await leaderResolver.resolveAssignableOwner({
            ownerId: input.reassignOwnerId,
            productLine: lead.productLine,
          });
          const isElevated = actor.roles.some(r => r === 'crm_admin' || r === 'crm_mgmt');
          if (!isElevated && actor.roles.includes('crm_team_lead') && !actor.roles.includes('crm_dept_head')) {
            if (resolved.department !== actor.department || resolved.team !== actor.team) {
              throw new CrmDenied('CROSS_TEAM_REASSIGN_DENIED');
            }
          } else if (!isElevated && actor.roles.includes('crm_dept_head')) {
            if (resolved.department !== actor.department) {
              throw new CrmDenied('CROSS_DEPT_REASSIGN_DENIED');
            }
          }
          nextOwnerId = resolved.ownerId;
          nextDept = resolved.department;
          nextTeam = resolved.team;
        }

        const updatedRows = await queryRows(
          db,
          `UPDATE crm_leads
           SET terminal_company = $1,
               terminal_contact = $2,
               caller_company = $3,
               caller_contact = $4,
               intent_summary = $5,
               next_follow_up_at = $6::timestamptz,
               owner_id = $7::bigint,
               department = $8,
               team = $9,
               last_activity_at = $10::timestamptz,
               updated_at = $10::timestamptz,
               version = version + 1
           WHERE id = $11::bigint AND version = $12
           RETURNING *`,
          [
            nextTerminalCompany,
            nextTerminalContact,
            nextCallerCompany,
            nextCallerContact,
            nextIntent,
            nextFollowUp,
            nextOwnerId,
            nextDept,
            nextTeam,
            callbackDate.toISOString(),
            lead.id,
            lead.version,
          ],
          tx,
        );
        if (updatedRows.length === 0) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }
        const updatedLead = mapLeadRow(updatedRows[0]);
        const ev = await insertEventIdempotent(actor, {
          leadId: updatedLead.id,
          kind: 'callback_merge',
          eventKey: input.eventKey ?? null,
          recordingId: input.recordingId ?? null,
          payload: {
            callbackAt: callbackDate.toISOString(),
            preservedTerminalCompany: lead.terminalCompany !== null && !isPlaceholderValue(lead.terminalCompany),
            preservedOwnerId: lead.ownerId !== null && nextOwnerId === lead.ownerId,
            delta: {
              terminalCompany: nextTerminalCompany !== lead.terminalCompany ? nextTerminalCompany : undefined,
              callerCompany: nextCallerCompany !== lead.callerCompany ? nextCallerCompany : undefined,
              intentSummary: nextIntent !== lead.intentSummary ? nextIntent : undefined,
              ownerId: nextOwnerId !== lead.ownerId ? nextOwnerId : undefined,
            },
          },
          createdAt: callbackDate.toISOString(),
        }, tx);

        return {
          merged: true,
          idempotent: !ev.inserted,
          windowExpired: false,
          lead: updatedLead,
          event: ev.event,
        };
      });
    },

    // Node 3: multimodal-capture
    async multimodalCapture(
      actor: CrmActor,
      input: {
        attachments: Array<{ filename: string; mimeType: string; sizeBytes: number }>;
        fields: {
          phone?: string;
          terminalCompany?: string;
          terminalContact?: string;
          callerCompany?: string;
          callerContact?: string;
          callerRole?: CallerRole;
          brandModelSpecified?: boolean;
          source?: string;
          intentSummary?: string;
          nextFollowUpAt?: string;
          productLine?: string;
          regionCode?: string;
        };
        fieldSources: Record<string, LeadFieldSource>;
        eventKey?: string;
      },
    ) {
      requireWritable(actor);
      if (!Array.isArray(input.attachments) || input.attachments.length === 0 || input.attachments.length > MAX_ATTACHMENTS_PER_CAPTURE) {
        throw new CrmLeadError(400, 'INVALID_ATTACHMENT_COUNT');
      }
      for (const att of input.attachments) {
        if (!att || typeof att.filename !== 'string' || !att.filename.trim() || att.filename.length > 255) {
          throw new CrmLeadError(400, 'INVALID_ATTACHMENT_NAME');
        }
        if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(att.mimeType)) {
          throw new CrmLeadError(400, 'INVALID_ATTACHMENT_TYPE', 'Unsupported attachment MIME type');
        }
        if (typeof att.sizeBytes !== 'number' || !Number.isFinite(att.sizeBytes) || att.sizeBytes <= 0) {
          throw new CrmLeadError(400, 'INVALID_ATTACHMENT_SIZE');
        }
        if (att.sizeBytes > MAX_ATTACHMENT_BYTES) {
          throw new CrmLeadError(400, 'ATTACHMENT_TOO_LARGE');
        }
      }
      if (!input.fieldSources || typeof input.fieldSources !== 'object') {
        throw new CrmLeadError(400, 'MISSING_FIELD_SOURCES');
      }
      for (const src of Object.values(input.fieldSources)) {
        if (!(LEAD_FIELD_SOURCES as readonly string[]).includes(src)) {
          throw new CrmLeadError(400, 'INVALID_FIELD_SOURCE');
        }
      }

      const productLine = input.fields.productLine ?? actor.productLines[0];
      requireProductLineInActor(actor, productLine);
      const regionCode = input.fields.regionCode ?? actor.region;
      const callerRole: CallerRole = input.fields.callerRole ?? 'unknown';
      const brandModelSpecified = input.fields.brandModelSpecified === true;
      const { source, forced, reason } = resolveEffectiveSource(
        input.fields.source ?? '名片导入',
        callerRole,
        brandModelSpecified,
      );
      const phoneNormalized = normalizePhone(input.fields.phone);

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        if (input.eventKey) {
          const existingEv = await findEventByKey(input.eventKey, tx);
          if (existingEv) {
            const lead = await findLeadById(existingEv.leadId, tx);
            if (!lead) throw new CrmDenied('CRM_ACCESS_DENIED');
            requireLeadAccess(actor, lead);
            return { created: false, idempotent: true, lead, event: existingEv };
          }
        }

        const result = await insertLeadWithCollisionHandling(actor, {
          phoneNormalized,
          phoneRaw: typeof input.fields.phone === 'string' ? input.fields.phone : null,
          terminalCompany: input.fields.terminalCompany ?? null,
          terminalContact: input.fields.terminalContact ?? null,
          callerCompany: input.fields.callerCompany ?? null,
          callerContact: input.fields.callerContact ?? null,
          callerRole,
          brandModelSpecified,
          source,
          sourceChannel: 'multimodal',
          intentSummary: input.fields.intentSummary ?? null,
          regionCode,
          productLine,
          department: actor.department,
          team: actor.team,
          nextFollowUpAt: input.fields.nextFollowUpAt ?? null,
        }, tx);

        if (!result.created) {
          const existing = result.existingLead;
          if (!canAccessLeadScope(actor, existing)) {
            return {
              created: false,
              idempotent: false,
              duplicateCrossScope: true,
              redactedHit: redactDedupHit(
                'local_crm',
                actor,
                phoneNormalized!,
                {
                  recordRef: existing.leadCode,
                  companyName: existing.terminalCompany,
                  ownerId: existing.ownerId,
                  status: existing.status,
                  lastActivityAt: existing.lastActivityAt,
                  scope: existing,
                },
                CALLBACK_MERGE_WINDOW_MS,
                now().getTime(),
              ),
            };
          }
          return { created: false, idempotent: false, duplicateLeadId: existing.id, lead: existing };
        }

        const ev = await insertEventIdempotent(actor, {
          leadId: result.lead.id,
          kind: 'multimodal_capture',
          eventKey: input.eventKey ?? null,
          payload: {
            attachments: input.attachments,
            fieldSources: input.fieldSources,
            sourceForced: forced,
            sourceForceReason: reason ?? null,
          },
        }, tx);

        return { created: true, idempotent: false, lead: result.lead, event: ev.event };
      });
    },

    // Node 4: registry-verify
    async registryVerify(
      actor: CrmActor,
      input: { leadId: string; companyName?: string; eventKey?: string },
    ) {
      requireWritable(actor);
      const lead = await findLeadById(input.leadId);
      if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
      requireLeadAccess(actor, lead);

      const targetName = (input.companyName ?? lead.terminalCompany ?? lead.callerCompany ?? '').trim();
      if (isPlaceholderValue(targetName)) {
        return runTransaction(db, async tx => {
          await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
          const lockedLead = await findLeadById(input.leadId, tx, true);
          if (!lockedLead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
          requireLeadAccess(actor, lockedLead);

          const updated = await queryRows(
            db,
            `UPDATE crm_leads
             SET registry_status = 'skipped_placeholder',
                 registry_snapshot = $1::jsonb,
                 updated_at = $2::timestamptz,
                 version = version + 1
             WHERE id = $3::bigint AND version = $4
             RETURNING *`,
            [
              JSON.stringify({ skipped: true, reason: 'PLACEHOLDER_NAME', queriedName: targetName }),
              now().toISOString(),
              lockedLead.id,
              lockedLead.version,
            ],
            tx,
          );
          if (updated.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');
          const ev = await insertEventIdempotent(actor, {
            leadId: lockedLead.id,
            kind: 'registry_verify',
            eventKey: input.eventKey ?? null,
            payload: { status: 'skipped_placeholder', providerCalled: false, cached: false },
          }, tx);
          return {
            status: 'skipped_placeholder' as RegistryStatus,
            providerCalled: false,
            cached: false,
            isolated: false,
            candidates: [] as RegistryCandidate[],
            lead: mapLeadRow(updated[0]),
            event: ev.event,
          };
        });
      }

      const cacheKey = targetName.normalize('NFKC').toLowerCase();
      let cached = false;
      let providerCalled = false;
      let candidates = registryCache.get(cacheKey);
      if (candidates) {
        cached = true;
      } else {
        providerCalled = true;
        candidates = await registryProvider.lookup(targetName);
        registryCache.set(cacheKey, candidates);
      }

      let status: RegistryStatus = 'mismatch';
      let isolated = false;

      if (candidates.length > 1) {
        const hasUniversityOrInstitute = candidates.some(
          c => c.entityType === 'university' || c.entityType === 'institute',
        );
        const equityLinked = hasEquityRelation(candidates);
        if (!equityLinked || hasUniversityOrInstitute && !equityLinked) {
          status = 'isolated_homonym';
          isolated = true;
        } else {
          const exactActive = candidates.find(c => c.legalName === targetName && c.registrationStatus === 'active');
          status = exactActive ? 'verified' : 'mismatch';
        }
      } else if (candidates.length === 1) {
        const single = candidates[0];
        status = single.legalName === targetName && single.registrationStatus === 'active'
          ? 'verified'
          : 'mismatch';
      }

      const snapshot = {
        queriedName: targetName,
        status,
        isolated,
        equityLinked: candidates.length > 1 ? hasEquityRelation(candidates) : true,
        candidates,
      };

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        const lockedLead = await findLeadById(input.leadId, tx, true);
        if (!lockedLead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lockedLead);

        const updated = await queryRows(
          db,
          `UPDATE crm_leads
           SET registry_status = $1,
               registry_snapshot = $2::jsonb,
               updated_at = $3::timestamptz,
               version = version + 1
           WHERE id = $4::bigint AND version = $5
           RETURNING *`,
          [status, JSON.stringify(snapshot), now().toISOString(), lockedLead.id, lockedLead.version],
          tx,
        );
        if (updated.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');
        const ev = await insertEventIdempotent(actor, {
          leadId: lockedLead.id,
          kind: 'registry_verify',
          eventKey: input.eventKey ?? null,
          payload: { status, providerCalled, cached, isolated, candidateCount: candidates.length },
        }, tx);
        return {
          status,
          providerCalled,
          cached,
          isolated,
          candidates,
          lead: mapLeadRow(updated[0]),
          event: ev.event,
        };
      });
    },

    // Node 5: four-source-dedup
    async fourSourceDedup(
      actor: CrmActor,
      input: {
        phone?: string;
        terminalCompany?: string;
        callerCompany?: string;
        windowMs?: number;
      },
    ) {
      const phoneNormalized = normalizePhone(input.phone);
      if (!phoneNormalized) {
        return {
          matched: false,
          reason: 'no_valid_phone' as const,
          allowCreate: true,
          reviewRequired: false,
          hits: [],
        };
      }
      const windowMs = input.windowMs ?? CALLBACK_MERGE_WINDOW_MS;
      const refNowMs = now().getTime();

      const [localRows, erpHits, legacyHits, ledgerHits] = await Promise.all([
        queryRows(db, 'SELECT * FROM crm_leads WHERE phone_normalized = $1', [phoneNormalized]),
        erpOrderSource.findByPhone(phoneNormalized),
        legacyCrmAdapter.findByPhone(phoneNormalized),
        businessLedgerSource.findByPhone(phoneNormalized),
      ]);

      const hits = [
        ...localRows.map(row => {
          const lead = mapLeadRow(row);
          return redactDedupHit(
            'local_crm',
            actor,
            phoneNormalized,
            {
              recordRef: lead.leadCode,
              companyName: lead.terminalCompany,
              ownerId: lead.ownerId,
              status: lead.status,
              lastActivityAt: lead.lastActivityAt,
              scope: lead,
            },
            windowMs,
            refNowMs,
          );
        }),
        ...[...erpHits, ...legacyHits, ...ledgerHits].map(item =>
          redactDedupHit(item.source, actor, phoneNormalized, item, windowMs, refNowMs),
        ),
      ];

      const reviewRequired = hits.some(hit => hit.windowExceeded);
      return {
        matched: hits.length > 0,
        reason: hits.length > 0 ? (reviewRequired ? ('review_required' as const) : ('phone_matched' as const)) : ('clean' as const),
        allowCreate: hits.length === 0,
        reviewRequired,
        hits,
      };
    },

    // Node 6: explainable-score
    async explainableScore(actor: CrmActor, input: { leadId: string; eventKey?: string }) {
      requireWritable(actor);
      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        const lead = await findLeadById(input.leadId, tx, true);
        if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lead);

        const computed = computeExplainableScore(lead);
        const updated = await queryRows(
          db,
          `UPDATE crm_leads
           SET score = $1,
               score_grade = $2,
               score_factors = $3::jsonb,
               updated_at = $4::timestamptz,
               version = version + 1
           WHERE id = $5::bigint
           RETURNING *`,
          [computed.score, computed.grade, JSON.stringify(computed.factors), now().toISOString(), lead.id],
          tx,
        );
        const ev = await insertEventIdempotent(actor, {
          leadId: lead.id,
          kind: 'score_compute',
          eventKey: input.eventKey ?? null,
          payload: computed,
        }, tx);
        return {
          ...computed,
          lead: mapLeadRow(updated[0]),
          event: ev.event,
        };
      });
    },

    // Node 7: proxy-owner-route
    async proxyOwnerRoute(
      actor: CrmActor,
      input: {
        leadId: string;
        includeKeyAccountSpecialist?: boolean;
        specialty?: string;
        eventKey?: string;
      },
    ) {
      requireWritable(actor);
      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        const lead = await findLeadById(input.leadId, tx, true);
        if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lead);

        const { source, forced: sourceForced, reason: sourceForceReason } = resolveEffectiveSource(
          lead.source,
          lead.callerRole,
          lead.brandModelSpecified,
        );

        let routedOwnerId: string | null = null;
        let routeStrategy: 'terminal_existing_owner' | 'caller_existing_owner' | 'routing_matrix' | 'manual_review' = 'manual_review';
        let routeReason = 'NO_MATCHING_RULE';
        let matchedRuleCode: string | null = null;

        // 1. Terminal existing customer's original sales owner
        if (lead.terminalCompany && !isPlaceholderValue(lead.terminalCompany)) {
          const terminalMatch = await customerOwnerLookup.findOwnerByCompany(lead.terminalCompany, lead.productLine);
          if (terminalMatch?.active && await leaderResolver.isUserActiveInScope(terminalMatch.ownerId, lead.productLine)) {
            routedOwnerId = userId(terminalMatch.ownerId);
            routeStrategy = 'terminal_existing_owner';
            routeReason = 'Matched terminal existing customer owner: ' + terminalMatch.customerRef;
          }
        }

        // 2. Caller existing customer's original sales owner
        if (!routedOwnerId && lead.callerCompany && !isPlaceholderValue(lead.callerCompany) &&
            lead.callerCompany !== lead.terminalCompany) {
          const callerMatch = await customerOwnerLookup.findOwnerByCompany(lead.callerCompany, lead.productLine);
          if (callerMatch?.active && await leaderResolver.isUserActiveInScope(callerMatch.ownerId, lead.productLine)) {
            routedOwnerId = userId(callerMatch.ownerId);
            routeStrategy = 'caller_existing_owner';
            routeReason = 'Matched caller existing customer owner: ' + callerMatch.customerRef;
          }
        }

        // 3. crm_routing_rules matrix (region x product_line x specialty)
        if (!routedOwnerId) {
          const ruleRows = await queryRows(
            db,
            'SELECT * FROM crm_routing_rules WHERE enabled = TRUE ORDER BY priority ASC, id ASC',
            [],
            tx,
          );
          const eligibleMatches: Array<{ priority: number; code: string; ownerId: string }> = [];

          for (const row of ruleRows) {
            const cond = asJsonRecord(row.conditions);
            const target = asJsonRecord(row.target);
            if (cond.region && cond.region !== lead.regionCode) continue;
            if (cond.product_line && cond.product_line !== lead.productLine) continue;
            if (cond.specialty && cond.specialty !== input.specialty) continue;

            const rawCandidates: Array<Record<string, unknown>> = Array.isArray(target.candidates)
              ? target.candidates.filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
              : target.owner_id !== undefined
                ? [target]
                : [];

            for (const cand of rawCandidates) {
              if (cand.resigned === true || cand.active === false) continue;
              const isKeyAccount = cand.isKeyAccountSpecialist === true || cand.roleTag === 'key_account_specialist';
              if (isKeyAccount && !input.includeKeyAccountSpecialist) continue;
              const rawOwner = cand.owner_id ?? cand.ownerId;
              if (rawOwner === undefined || rawOwner === null) continue;
              if (!(await leaderResolver.isUserActiveInScope(String(rawOwner), lead.productLine))) continue;
              eligibleMatches.push({
                priority: Number(row.priority ?? 100),
                code: String(row.code),
                ownerId: userId(rawOwner),
              });
            }
          }

          if (eligibleMatches.length > 0) {
            const bestPriority = eligibleMatches[0].priority;
            const top = eligibleMatches.filter(m => m.priority === bestPriority);
            const uniqueOwners = [...new Set(top.map(m => m.ownerId))];
            if (uniqueOwners.length === 1) {
              routedOwnerId = uniqueOwners[0];
              routeStrategy = 'routing_matrix';
              matchedRuleCode = top[0].code;
              routeReason = 'Matched routing rule ' + matchedRuleCode;
            } else {
              routeStrategy = 'manual_review';
              routeReason = 'ROUTING_CONFLICT';
            }
          }
        }

        const updatedRows = await queryRows(
          db,
          `UPDATE crm_leads
           SET source = $1,
               owner_id = COALESCE($2::bigint, owner_id),
               updated_at = $3::timestamptz,
               version = version + 1
           WHERE id = $4::bigint
           RETURNING *`,
          [source, routedOwnerId, now().toISOString(), lead.id],
          tx,
        );
        const updatedLead = mapLeadRow(updatedRows[0]);
        const ev = await insertEventIdempotent(actor, {
          leadId: lead.id,
          kind: 'route',
          eventKey: input.eventKey ?? null,
          payload: {
            resolution: routedOwnerId ? 'routed' : 'manual_review',
            strategy: routeStrategy,
            reason: routeReason,
            matchedRuleCode,
            routedOwnerId,
            source,
            sourceForced,
            sourceForceReason: sourceForceReason ?? null,
          },
        }, tx);

        return {
          resolution: routedOwnerId ? ('routed' as const) : ('manual_review' as const),
          strategy: routeStrategy,
          reason: routeReason,
          matchedRuleCode,
          routedOwnerId,
          sourceForced,
          lead: updatedLead,
          event: ev.event,
        };
      });
    },

    // Node 8: market-confirm (with real DB-backed leader resolver!)
    async marketConfirm(
      actor: CrmActor,
      input: {
        leadId: string;
        decision: 'confirm' | 'archive_non_inquiry';
        archiveReason?: string;
        regionCode?: string;
        productLine?: string;
        team?: string;
        leaderId?: string;
        expectedVersion?: number;
        eventKey?: string;
      },
    ) {
      requireWritable(actor);
      const allowed = actor.roles.some(role =>
        role === 'crm_marketing' || role === 'crm_ops_channel' || role === 'crm_admin' || role === 'crm_mgmt',
      );
      if (!allowed) {
        throw new CrmDenied('MARKET_CONFIRM_FORBIDDEN');
      }

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });

        if (input.eventKey) {
          const existingEv = await findEventByKey(input.eventKey, tx);
          if (existingEv) {
            const existingLead = await findLeadById(existingEv.leadId, tx);
            if (!existingLead) throw new CrmDenied('CRM_ACCESS_DENIED');
            requireLeadAccess(actor, existingLead);
            return { idempotent: true, lead: existingLead, event: existingEv };
          }
        }

        const lead = await findLeadById(input.leadId, tx, true);
        if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lead);

        if (lead.status !== 'pending_triage') {
          throw new CrmLeadError(409, 'INVALID_LEAD_STATUS', 'Lead must be in pending_triage for market confirmation');
        }
        if (input.expectedVersion !== undefined && lead.version !== input.expectedVersion) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        if (input.decision === 'archive_non_inquiry') {
          const reason = typeof input.archiveReason === 'string' ? input.archiveReason.trim() : '';
          if (!reason) {
            throw new CrmLeadError(400, 'ARCHIVE_REASON_REQUIRED');
          }
          const ts = now().toISOString();
          const updated = await queryRows(
            db,
            `UPDATE crm_leads
             SET status = 'archived_non_inquiry',
                 stage = 'archived_non_inquiry',
                 updated_at = $1::timestamptz,
                 last_activity_at = $1::timestamptz,
                 version = version + 1
             WHERE id = $2::bigint AND version = $3
             RETURNING *`,
            [ts, lead.id, lead.version],
            tx,
          );
          if (updated.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');
          const ev = await insertEventIdempotent(actor, {
            leadId: lead.id,
            kind: 'archive_non_inquiry',
            eventKey: input.eventKey ?? null,
            payload: { reason, externalWrite: false },
            syncStatus: 'skipped',
          }, tx);
          return { idempotent: !ev.inserted, lead: mapLeadRow(updated[0]), event: ev.event };
        }

        const targetRegion = input.regionCode ?? lead.regionCode;
        const targetProductLine = input.productLine ?? lead.productLine;
        requireProductLineInActor(actor, targetProductLine);

        // Real DB-backed leader resolution: never assign marketing actor as leader_id or reuse marketing department.
        const isMarketingActor = actor.roles.some(r => r === 'crm_marketing' || r === 'crm_ops_channel');
        const resolved = await leaderResolver.resolveTeamLeader({
          region: targetRegion,
          productLine: targetProductLine,
          team: input.team,
          leaderId: input.leaderId,
          excludeUserId: isMarketingActor ? actor.id : undefined,
        });

        const ts = now().toISOString();
        const updated = await queryRows(
          db,
          `UPDATE crm_leads
           SET status = 'pending_dispatch',
               stage = 'pending_dispatch',
               region_code = $1,
               product_line = $2,
               department = $3,
               team = $4,
               leader_id = $5::bigint,
               updated_at = $6::timestamptz,
               last_activity_at = $6::timestamptz,
               version = version + 1
           WHERE id = $7::bigint AND version = $8
           RETURNING *`,
          [
            targetRegion,
            targetProductLine,
            resolved.department,
            resolved.team,
            resolved.leaderId,
            ts,
            lead.id,
            lead.version,
          ],
          tx,
        );
        if (updated.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');
        const ev = await insertEventIdempotent(actor, {
          leadId: lead.id,
          kind: 'market_confirm',
          eventKey: input.eventKey ?? null,
          payload: {
            resolvedLeaderId: resolved.leaderId,
            resolvedDepartment: resolved.department,
            resolvedTeam: resolved.team,
            regionCode: targetRegion,
            productLine: targetProductLine,
          },
        }, tx);
        return { idempotent: !ev.inserted, lead: mapLeadRow(updated[0]), event: ev.event };
      });
    },

    // Node 9: leader-reassign (serial lock + status/version/eventKey idempotency + cross-team isolation)
    async leaderReassign(
      actor: CrmActor,
      input: {
        leadId: string;
        targetOwnerId: string;
        reason?: string;
        expectedVersion?: number;
        eventKey?: string;
      },
    ) {
      requireWritable(actor);
      const allowed = actor.roles.some(role =>
        role === 'crm_team_lead' || role === 'crm_dept_head' || role === 'crm_admin' || role === 'crm_mgmt',
      );
      if (!allowed) {
        throw new CrmDenied('LEADER_REASSIGN_FORBIDDEN');
      }

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });

        if (input.eventKey) {
          const existingEv = await findEventByKey(input.eventKey, tx);
          if (existingEv) {
            const existingLead = await findLeadById(existingEv.leadId, tx);
            if (!existingLead) throw new CrmDenied('CRM_ACCESS_DENIED');
            requireLeadAccess(actor, existingLead);
            return { idempotent: true, lead: existingLead, event: existingEv };
          }
        }

        const lead = await findLeadById(input.leadId, tx, true);
        if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lead);

        if (lead.status !== 'pending_dispatch' && lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'INVALID_LEAD_STATUS', 'Lead must be pending_dispatch or assigned for leader reassignment');
        }
        if (input.expectedVersion !== undefined && lead.version !== input.expectedVersion) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const targetOwner = await leaderResolver.resolveAssignableOwner({
          ownerId: input.targetOwnerId,
          productLine: lead.productLine,
        });

        // Cross-team isolation check for team leads and dept heads.
        const isElevated = actor.roles.some(role => role === 'crm_admin' || role === 'crm_mgmt');
        if (!isElevated && actor.roles.includes('crm_team_lead') && !actor.roles.includes('crm_dept_head')) {
          if (targetOwner.department !== actor.department || targetOwner.team !== actor.team) {
            throw new CrmDenied('CROSS_TEAM_REASSIGN_DENIED');
          }
        } else if (!isElevated && actor.roles.includes('crm_dept_head')) {
          if (targetOwner.department !== actor.department) {
            throw new CrmDenied('CROSS_DEPT_REASSIGN_DENIED');
          }
        }

        const ts = now().toISOString();
        const updated = await queryRows(
          db,
          `UPDATE crm_leads
           SET owner_id = $1::bigint,
               department = $2,
               team = $3,
               leader_id = NULL,
               status = 'assigned',
               stage = 'assigned',
               updated_at = $4::timestamptz,
               last_activity_at = $4::timestamptz,
               version = version + 1
           WHERE id = $5::bigint AND version = $6
           RETURNING *`,
          [targetOwner.ownerId, targetOwner.department, targetOwner.team, ts, lead.id, lead.version],
          tx,
        );
        if (updated.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        const ev = await insertEventIdempotent(actor, {
          leadId: lead.id,
          kind: 'leader_reassign',
          eventKey: input.eventKey ?? null,
          payload: {
            previousOwnerId: lead.ownerId,
            newOwnerId: targetOwner.ownerId,
            previousLeaderId: lead.leaderId,
            clearedLeaderId: true,
            reason: input.reason ?? null,
          },
        }, tx);

        return { idempotent: !ev.inserted, lead: mapLeadRow(updated[0]), event: ev.event };
      });
    },

    // Node 10: analytics-drilldown (+ dual-view-toggle + empty-fallback)
    async analyticsDrilldown(
      actor: CrmActor,
      filters: {
        view?: LeadPersonaView;
        status?: LeadStatus;
        productLine?: string;
        regionCode?: string;
        scoreGrade?: ScoreGrade;
        overdueOnly?: boolean;
      } = {},
    ) {
      const bind: unknown[] = [];
      const scopeSql = buildLeadScopeSql(actor, bind, 'l', filters.view);
      const totalRows = await queryRows(
        db,
        `SELECT COUNT(*)::int AS total FROM crm_leads l WHERE ${scopeSql}`,
        bind,
      );
      const totalUnfiltered = Number(totalRows[0]?.total ?? 0);

      const filterBind: unknown[] = [];
      const clauses: string[] = [buildLeadScopeSql(actor, filterBind, 'l', filters.view)];
      if (filters.status) {
        filterBind.push(filters.status);
        clauses.push(`l.status = $${filterBind.length}`);
      }
      if (filters.productLine) {
        requireProductLineInActor(actor, filters.productLine);
        filterBind.push(filters.productLine);
        clauses.push(`l.product_line = $${filterBind.length}`);
      }
      if (filters.regionCode) {
        filterBind.push(filters.regionCode);
        clauses.push(`l.region_code = $${filterBind.length}`);
      }
      if (filters.scoreGrade) {
        filterBind.push(filters.scoreGrade);
        clauses.push(`l.score_grade = $${filterBind.length}`);
      }

      const rows = await queryRows(
        db,
        `SELECT l.* FROM crm_leads l WHERE ${clauses.join(' AND ')} ORDER BY l.last_activity_at DESC, l.id DESC`,
        filterBind,
      );
      const refNow = now();
      let items = rows.map(row => enrichSla(mapLeadRow(row), refNow));
      if (filters.overdueOnly) {
        items = items.filter(item => item.overdue48h === true);
      }

      const byStatus: Record<string, number> = {};
      let overdue48hCount = 0;
      let convertedCount = 0;
      for (const item of items) {
        byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
        if (item.overdue48h) overdue48hCount++;
        if (item.status === 'converted') convertedCount++;
      }

      const emptyReason: EmptyReason = items.length > 0
        ? null
        : totalUnfiltered === 0
          ? 'no_data'
          : 'no_filter_match';

      return {
        summary: {
          total: items.length,
          byStatus,
          overdue48hCount,
          convertedCount,
          conversionRate: items.length > 0 ? Math.round((convertedCount / items.length) * 10000) / 10000 : 0,
        },
        items,
        emptyReason,
      };
    },

    // Node 11: stage-board (list board + advance stage with optimistic lock)
    async getStageBoard(
      actor: CrmActor,
      filters: { view?: LeadPersonaView; productLine?: string; regionCode?: string } = {},
    ) {
      const drilldown = await this.analyticsDrilldown(actor, filters);
      const columns = LEAD_BOARD_STAGES.map(stage => {
        const stageItems = drilldown.items.filter(item => item.stage === stage);
        return { stage, count: stageItems.length, items: stageItems };
      });
      return {
        columns,
        total: drilldown.items.length,
        emptyReason: drilldown.emptyReason,
      };
    },

    async advanceStage(
      actor: CrmActor,
      input: {
        leadId: string;
        targetStage: LeadStatus;
        nextStep?: string;
        nextFollowUpAt?: string;
        expectedVersion: number;
        eventKey?: string;
      },
    ) {
      requireWritable(actor);
      const canAdvanceStage = actor.roles.some(role =>
        role === 'crm_sales'
        || role === 'crm_team_lead'
        || role === 'crm_dept_head'
        || role === 'crm_product_lead'
        || role === 'crm_mgmt'
        || role === 'crm_admin',
      );
      if (!canAdvanceStage) {
        throw new CrmDenied('STAGE_ADVANCE_FORBIDDEN');
      }
      if (!isValidLeadStatus(input.targetStage)) {
        throw new CrmLeadError(400, 'INVALID_STAGE');
      }
      if (input.targetStage === 'converted') {
        throw new CrmLeadError(409, 'USE_CONVERT_TO_DEAL_ACTION');
      }
      if (input.targetStage === 'pending_dispatch' || input.targetStage === 'archived_non_inquiry') {
        throw new CrmLeadError(409, 'USE_MARKET_CONFIRM_ACTION');
      }
      if (input.targetStage === 'assigned') {
        throw new CrmLeadError(409, 'USE_LEADER_REASSIGN_ACTION');
      }
      if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new CrmLeadError(400, 'INVALID_VERSION');
      }

      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        const lead = await findLeadById(input.leadId, tx, true);
        if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lead);

        if (lead.status === 'pending_dispatch') {
          const canDispatchClose = actor.roles.some(role =>
            role === 'crm_team_lead' || role === 'crm_dept_head' || role === 'crm_admin' || role === 'crm_mgmt',
          );
          if (!canDispatchClose) {
            throw new CrmDenied('STAGE_ADVANCE_FORBIDDEN');
          }
        } else if (lead.ownerId === null) {
          throw new CrmLeadError(409, 'LEAD_OWNER_REQUIRED', 'Lead must have an assigned owner before advancing stage');
        }

        if (!canTransitionStage(lead.status, input.targetStage)) {
          throw new CrmLeadError(409, 'INVALID_STAGE_TRANSITION', `Cannot transition from ${lead.status} to ${input.targetStage}`);
        }
        if (lead.version !== input.expectedVersion) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const ts = now().toISOString();
        const updated = await queryRows(
          db,
          `UPDATE crm_leads
           SET status = $1,
               stage = $1,
               next_step = COALESCE($2, next_step),
               next_follow_up_at = COALESCE($3::timestamptz, next_follow_up_at),
               last_activity_at = $4::timestamptz,
               updated_at = $4::timestamptz,
               version = version + 1
           WHERE id = $5::bigint AND version = $6
           RETURNING *`,
          [input.targetStage, input.nextStep ?? null, input.nextFollowUpAt ?? null, ts, lead.id, input.expectedVersion],
          tx,
        );
        if (updated.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        const ev = await insertEventIdempotent(actor, {
          leadId: lead.id,
          kind: 'stage_change',
          eventKey: input.eventKey ?? null,
          payload: { from: lead.status, to: input.targetStage, nextStep: input.nextStep ?? null },
        }, tx);
        return { lead: mapLeadRow(updated[0]), event: ev.event };
      });
    },

    // Node 12: convert-to-deal (unique per lead, honest refusal when accounts/deals not ready)
    async convertToDeal(
      actor: CrmActor,
      input: { leadId: string; expectedVersion?: number; eventKey?: string },
    ) {
      requireWritable(actor);
      return runTransaction(db, async tx => {
        await ensureLeadUniqueIndexes(db, tx, { requireCatalogRows: true });
        const lead = await findLeadById(input.leadId, tx, true);
        if (!lead) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
        requireLeadAccess(actor, lead);

        const existingConvert = await findConvertEvent(lead.id, tx);
        if (existingConvert) {
          return {
            alreadyConverted: true,
            dealId: lead.dealId ?? asNullableString(existingConvert.syncResult?.dealId),
            lead,
            event: existingConvert,
          };
        }

        if (lead.status !== 'qualified' && lead.status !== 'proposal') {
          throw new CrmLeadError(409, 'INVALID_LEAD_STATUS', 'Lead must be qualified or proposal before conversion');
        }
        if (input.expectedVersion !== undefined && lead.version !== input.expectedVersion) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }
        if (!lead.ownerId) {
          throw new CrmLeadError(422, 'LEAD_OWNER_REQUIRED');
        }

        const readiness = await dealGateway.isReady();
        if (!readiness.ready) {
          throw new CrmLeadError(
            501,
            readiness.reason ?? 'DEAL_MODULE_NOT_READY',
            'Account/deal module is not ready; conversion refused without fake success',
          );
        }

        const convertEvent = await insertEventIdempotent(actor, {
          leadId: lead.id,
          kind: 'convert',
          eventKey: input.eventKey ?? null,
          payload: { leadCode: lead.leadCode, productLine: lead.productLine },
          syncStatus: 'pending',
        }, tx);

        if (!convertEvent.inserted) {
          return {
            alreadyConverted: true,
            dealId: convertEvent.lead.dealId ?? asNullableString(convertEvent.event.syncResult?.dealId),
            lead: convertEvent.lead,
            event: convertEvent.event,
          };
        }

        const created = await dealGateway.createAccountAndDeal({
          leadId: lead.id,
          leadCode: lead.leadCode,
          terminalCompany: lead.terminalCompany ?? lead.callerCompany ?? lead.leadCode,
          productLine: lead.productLine,
          ownerId: lead.ownerId,
          actorId: actor.id,
        });

        const ts = now().toISOString();
        const updatedLeadRows = await queryRows(
          db,
          `UPDATE crm_leads
           SET status = 'converted',
               stage = 'converted',
               deal_id = $1,
               last_activity_at = $2::timestamptz,
               updated_at = $2::timestamptz,
               version = version + 1
           WHERE id = $3::bigint AND version = $4
           RETURNING *`,
          [created.dealId, ts, lead.id, lead.version],
          tx,
        );
        if (updatedLeadRows.length === 0) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        const updatedEventRows = await queryRows(
          db,
          `UPDATE crm_lead_events
           SET sync_status = 'synced',
               sync_result = $1::jsonb
           WHERE id = $2::bigint
           RETURNING *`,
          [JSON.stringify(created), convertEvent.event.id],
          tx,
        );

        return {
          alreadyConverted: false,
          dealId: created.dealId,
          accountId: created.accountId,
          lead: mapLeadRow(updatedLeadRows[0]),
          event: mapEventRow(updatedEventRows[0]),
        };
      });
    },

    // Scoped list, detail, timeline, and global search
    async listLeads(
      actor: CrmActor,
      filters: {
        view?: LeadPersonaView;
        status?: LeadStatus;
        productLine?: string;
        regionCode?: string;
        overdueOnly?: boolean;
      } = {},
    ) {
      const result = await this.analyticsDrilldown(actor, filters);
      return { items: result.items, total: result.summary.total, emptyReason: result.emptyReason };
    },

    async getLead(actor: CrmActor, leadId: string) {
      const id = userId(leadId);
      const bind: unknown[] = [id];
      const scopeSql = buildLeadScopeSql(actor, bind, 'l');
      const rows = await queryRows(
        db,
        `SELECT l.* FROM crm_leads l WHERE l.id = $1::bigint AND ${scopeSql}`,
        bind,
      );
      if (rows.length === 0) {
        // Distinguish 403 vs 404 without leaking existence to unauthorized actors: fail closed with 403/404.
        throw new CrmDenied('CRM_ACCESS_DENIED');
      }
      const lead = enrichSla(mapLeadRow(rows[0]), now());
      const events = await queryRows(
        db,
        'SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint ORDER BY created_at ASC, id ASC',
        [id],
      );
      return { lead, events: events.map(mapEventRow) };
    },

    async searchLeads(actor: CrmActor, query: string) {
      const term = typeof query === 'string' ? query.trim() : '';
      if (!term || term.length > 100 || hasContactData(term)) {
        return [];
      }
      const bind: unknown[] = [];
      const scopeSql = buildLeadScopeSql(actor, bind, 'l');
      bind.push(`%${term}%`);
      const likeParam = '$' + bind.length;
      const rows = await queryRows(
        db,
        `SELECT l.id, l.lead_code, l.terminal_company, l.status, l.product_line
         FROM crm_leads l
         WHERE ${scopeSql}
           AND (l.lead_code ILIKE ${likeParam} OR COALESCE(l.terminal_company, '') ILIKE ${likeParam})
         ORDER BY l.last_activity_at DESC
         LIMIT 20`,
        bind,
      );
      return rows
        .map(row => {
          const code = String(row.lead_code);
          const company = asNullableString(row.terminal_company);
          const label = company ? `${code} · ${company}` : code;
          const detail = `${String(row.product_line)} · ${String(row.status)}`;
          return {
            id: 'crm:lead:' + String(row.id),
            label,
            path: '/crm/leads?lead=' + encodeURIComponent(code),
            detail,
          };
        })
        .filter(item => !hasContactData(item.label) && !hasContactData(item.detail));
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
