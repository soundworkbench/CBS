import crypto from 'node:crypto';
import type { Database } from '@nocobase/database';
import { hasContactData } from '../../../workbench-shell/src/shared/registration';
import {
  ALLOWED_STAGE_TRANSITIONS,
  computeExplainableScore,
  isLeadOverdue48h,
  isPlaceholderCompanyName,
  LEAD_STATUSES,
  normalizePhone,
  SCORE_GRADES,
  type DedupMatch,
  type DedupReport,
  type LeadAnalyticsResponse,
  type LeadBoardColumn,
  type LeadBoardResponse,
  type LeadEventRecord,
  type LeadListResponse,
  type LeadRecord,
  type LeadStatus,
  type LeadView,
  type MultimodalAttachment,
  type RegistrySnapshot,
  type ScoreFactor,
  type ScoreGrade,
} from '../shared/leads';
import {
  CrmDenied,
  normalizeOrgPath,
  requireRecordAccess,
  requireWritable,
  userId,
  type CrmActor,
} from './access';
import { queryRows, withTransaction } from './lead-db';

export class CrmHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface RegistryLookupResult {
  provider: string;
  registeredName: string | null;
  registrationStatus: string | null;
}

export interface ExternalDedupCandidate {
  recordId: string;
  companyName: string;
  phoneNormalized: string;
  status?: string;
  ownerId?: string | null;
  department?: string;
  team?: string;
  regionCode: string;
  productLine: string;
}

export interface LeadServiceOptions {
  db: Database;
  registryLookup?: (companyName: string) => Promise<RegistryLookupResult | null>;
  dealCreator?: (input: {
    lead: LeadRecord;
    actor: CrmActor;
    dealTitle?: string;
  }) => Promise<{ dealId: string }>;
  dedupSources?: {
    accounts?: (phoneNormalized: string) => Promise<ExternalDedupCandidate[]>;
    pool?: (phoneNormalized: string) => Promise<ExternalDedupCandidate[]>;
    upstream?: (phoneNormalized: string) => Promise<ExternalDedupCandidate[]>;
  };
  existingCustomerLookup?: (input: {
    companyName?: string;
    terminalCompanyName?: string;
    phoneNormalized?: string | null;
  }) => Promise<{ terminalOwnerId?: string; callerOwnerId?: string }>;
  proxyLookup?: (ownerId: string) => Promise<{ proxyOwnerId: string; reason?: string } | null>;
  holidays?: ReadonlySet<string>;
  now?: () => Date;
}

interface LeadRow extends Record<string, unknown> {
  id: string | number;
  lead_code: string;
  company_name: string;
  company_name_manual: boolean;
  contact_name: string | null;
  phone_raw: string | null;
  phone_normalized: string | null;
  email: string | null;
  wechat: string | null;
  source_channel: string;
  source_detail: string | null;
  intent_summary: string | null;
  next_followup_at: string | Date | null;
  low_confidence_fields: unknown;
  attachments: unknown;
  registry_status: string;
  registry_snapshot: unknown;
  dedup_summary: unknown;
  score_total: number;
  score_grade: string;
  score_factors: unknown;
  region_code: string;
  product_line: string;
  department: string;
  team: string;
  leader_id: string | number | null;
  owner_id: string | number | null;
  owner_manual: boolean;
  proxy_from_owner_id: string | number | null;
  routing_reason: string | null;
  is_proxy_purchase: boolean;
  specified_brand: boolean;
  status: string;
  stage: string;
  converted_deal_id: string | null;
  converted_at: string | Date | null;
  last_callback_at: string | Date | null;
  created_by: string | number;
  updated_by: string | number;
  version: number;
  created_at: string | Date;
  updated_at: string | Date;
}

interface LeadEventRow extends Record<string, unknown> {
  id: string | number;
  lead_id: string | number;
  event_key: string;
  kind: string;
  recording_id: string | null;
  actor_id: string | number;
  payload: unknown;
  created_at: string | Date;
}

function parseJson<T>(value: unknown, fallback: T): T {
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

function toIso(value: string | Date | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : String(value);
}

function mapLeadRow(row: LeadRow, now: Date, holidays?: ReadonlySet<string>): LeadRecord {
  const lead: LeadRecord = {
    id: String(row.id),
    leadCode: String(row.lead_code),
    companyName: String(row.company_name),
    companyNameManual: Boolean(row.company_name_manual),
    contactName: row.contact_name == null ? null : String(row.contact_name),
    phoneRaw: row.phone_raw == null ? null : String(row.phone_raw),
    phoneNormalized: row.phone_normalized == null ? null : String(row.phone_normalized),
    email: row.email == null ? null : String(row.email),
    wechat: row.wechat == null ? null : String(row.wechat),
    sourceChannel: String(row.source_channel),
    sourceDetail: row.source_detail == null ? null : String(row.source_detail),
    intentSummary: row.intent_summary == null ? null : String(row.intent_summary),
    nextFollowupAt: toIso(row.next_followup_at),
    lowConfidenceFields: parseJson<string[]>(row.low_confidence_fields, []),
    attachments: parseJson<MultimodalAttachment[]>(row.attachments, []),
    registryStatus: row.registry_status as LeadRecord['registryStatus'],
    registrySnapshot: parseJson<RegistrySnapshot | null>(row.registry_snapshot, null),
    dedupSummary: parseJson<DedupReport | null>(row.dedup_summary, null),
    scoreTotal: Number(row.score_total),
    scoreGrade: row.score_grade as ScoreGrade,
    scoreFactors: parseJson<ScoreFactor[]>(row.score_factors, []),
    regionCode: String(row.region_code),
    productLine: String(row.product_line),
    department: String(row.department),
    team: String(row.team),
    leaderId: row.leader_id == null ? null : String(row.leader_id),
    ownerId: row.owner_id == null ? null : String(row.owner_id),
    ownerManual: Boolean(row.owner_manual),
    proxyFromOwnerId: row.proxy_from_owner_id == null ? null : String(row.proxy_from_owner_id),
    routingReason: row.routing_reason == null ? null : String(row.routing_reason),
    isProxyPurchase: Boolean(row.is_proxy_purchase),
    specifiedBrand: Boolean(row.specified_brand),
    status: row.status as LeadStatus,
    stage: row.stage as LeadStatus,
    convertedDealId: row.converted_deal_id == null ? null : String(row.converted_deal_id),
    convertedAt: toIso(row.converted_at),
    lastCallbackAt: toIso(row.last_callback_at),
    createdBy: String(row.created_by),
    updatedBy: String(row.updated_by),
    version: Number(row.version),
    createdAt: toIso(row.created_at) ?? now.toISOString(),
    updatedAt: toIso(row.updated_at) ?? now.toISOString(),
  };
  const sla = isLeadOverdue48h(lead, now, holidays);
  lead.workingHoursElapsed = sla.workingHoursElapsed;
  lead.isOverdue48h = sla.isOverdue48h;
  return lead;
}

function mapEventRow(row: LeadEventRow): LeadEventRecord {
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    eventKey: String(row.event_key),
    kind: String(row.kind),
    recordingId: row.recording_id == null ? null : String(row.recording_id),
    actorId: String(row.actor_id),
    payload: parseJson<Record<string, unknown>>(row.payload, {}),
    createdAt: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

function makeCode(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
}

function safeLeadId(raw: unknown): string {
  try {
    return userId(raw);
  } catch {
    throw new CrmHttpError(400, 'INVALID_LEAD_ID');
  }
}

function safeNonEmptyString(raw: unknown, code = 'INVALID_INPUT', maxLen = 255): string {
  if (typeof raw !== 'string') throw new CrmHttpError(400, code);
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) throw new CrmHttpError(400, code);
  return trimmed;
}

function isSafeAttachmentSource(source: string): boolean {
  const trimmed = source.trim().toLowerCase();
  if (!trimmed || trimmed.length > 512) return false;
  if (/^(?:file|gopher|ftp):/.test(trimmed)) return false;
  if (/^https?:\/\/(?:127\.|10\.|192\.168\.|169\.254\.|localhost|\[::1\])/i.test(trimmed)) return false;
  return true;
}

const ROUTE_ALLOWED_ROLES = new Set([
  'crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_marketing',
]);
const ROUTE_ALLOWED_STATUSES = new Set<LeadStatus>(['pending_triage', 'pending_dispatch']);
const MARKET_CONFIRM_ROLES = new Set(['crm_marketing', 'crm_admin', 'crm_mgmt', 'crm_dept_head']);
const LEADER_REASSIGN_ROLES = new Set(['crm_team_lead', 'crm_dept_head', 'crm_mgmt', 'crm_admin']);
const STAGE_MANAGER_ROLES = new Set(['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead']);

export function requireLeadAccess(actor: CrmActor, lead: Pick<LeadRow, 'owner_id' | 'department' | 'team' | 'region_code' | 'product_line'>): void {
  const hasOwner = lead.owner_id != null && String(lead.owner_id).trim() !== '';
  const effectiveActor: CrmActor = hasOwner
    ? actor
    : { ...actor, roles: actor.roles.filter(r => r !== 'crm_sales' && r !== 'crm_viewer') };
  requireRecordAccess(effectiveActor, {
    ownerId: hasOwner ? String(lead.owner_id) : '9007199254740991',
    department: String(lead.department),
    team: String(lead.team),
    region: String(lead.region_code),
    productLine: String(lead.product_line),
  });
}

function canAccessScope(actor: CrmActor, scope: Pick<LeadRow, 'owner_id' | 'department' | 'team' | 'region_code' | 'product_line'>): boolean {
  try {
    requireLeadAccess(actor, scope);
    return true;
  } catch {
    return false;
  }
}

function assertStageOrConvertPermission(actor: CrmActor, lead: LeadRow, code: string): void {
  requireWritable(actor);
  requireLeadAccess(actor, lead);
  if (actor.roles.some(r => STAGE_MANAGER_ROLES.has(r))) return;
  if (actor.roles.includes('crm_sales') && lead.owner_id != null && String(lead.owner_id) === actor.id) return;
  throw new CrmDenied(code);
}

export function buildLeadScopeWhere(
  actor: CrmActor,
  startIndex = 1,
  view?: LeadView,
): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const nextParam = (value: unknown) => {
    params.push(value);
    return `$${startIndex + params.length - 1}`;
  };

  const productParam = nextParam(actor.productLines);
  const clauses: string[] = [`product_line = ANY(${productParam}::text[])`];

  if (view === 'personal') {
    const uidParam = nextParam(actor.id);
    clauses.push(`owner_id = ${uidParam}::bigint`);
    return { sql: clauses.join(' AND '), params };
  }

  const roleClauses: string[] = [];
  for (const role of actor.roles) {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
      case 'crm_product_lead':
        roleClauses.push('TRUE');
        break;
      case 'crm_dept_head': {
        const deptParam = nextParam(actor.department);
        roleClauses.push(`department = ${deptParam}`);
        break;
      }
      case 'crm_team_lead': {
        const deptParam = nextParam(actor.department);
        const teamParam = nextParam(actor.team);
        roleClauses.push(`(department = ${deptParam} AND team = ${teamParam})`);
        break;
      }
      case 'crm_marketing':
      case 'crm_ops_channel': {
        const regionParam = nextParam(actor.region);
        roleClauses.push(`region_code = ${regionParam}`);
        break;
      }
      default: {
        const uidParam = nextParam(actor.id);
        roleClauses.push(`owner_id = ${uidParam}::bigint`);
        break;
      }
    }
  }

  if (roleClauses.length === 0) {
    clauses.push('FALSE');
  } else {
    clauses.push(`(${roleClauses.join(' OR ')})`);
  }

  return { sql: clauses.join(' AND '), params };
}

interface ResolvedMemberScope {
  userId: string;
  department: string;
  team: string;
  region: string;
  productLines: string[];
  roles: string[];
}

async function resolveMemberFromDb(db: Database, targetUserId: string): Promise<ResolvedMemberScope | null> {
  const users = await db.getRepository('users').find({ filter: { id: targetUserId }, fields: ['id'], raw: true });
  if (users.length !== 1 || String(users[0].id) !== targetUserId) return null;

  const grantRows = await db.getRepository('rolesUsers').find({
    filter: { userId: targetUserId },
    fields: ['userId', 'roleName'],
    raw: true,
  });
  const roles = grantRows
    .filter(r => String(r.userId) === targetUserId && typeof r.roleName === 'string')
    .map(r => String(r.roleName));
  if (roles.length === 0) return null;

  const scopes = await db.getRepository('crm_user_scope_ext').find({
    filter: { user_id: targetUserId, enabled: true },
    raw: true,
  });
  if (scopes.length !== 1) return null;
  const scope = scopes[0];
  if (String(scope.user_id) !== targetUserId || scope.enabled !== true) return null;
  if (!Array.isArray(scope.product_lines) || scope.product_lines.length === 0) return null;

  const region = String(scope.region);
  const pattern = normalizeOrgPath(scope.org_path);
  const rules = await db.getRepository('crm_org_norm_rules').find({
    filter: { pattern, region, enabled: true },
    raw: true,
  });
  if (rules.length !== 1 || rules[0].enabled !== true) return null;

  return {
    userId: targetUserId,
    department: String(rules[0].dept_id),
    team: String(scope.team_id),
    region,
    productLines: scope.product_lines.map(String),
    roles,
  };
}

async function resolveSalesLeaderFromDb(
  db: Database,
  params: {
    regionCode: string;
    productLine: string;
    excludeUserId?: string;
    requestedLeaderId?: unknown;
  },
): Promise<{ leaderId: string; department: string; team: string; region: string }> {
  if (params.requestedLeaderId !== undefined && params.requestedLeaderId !== null && params.requestedLeaderId !== '') {
    let targetId: string;
    try {
      targetId = userId(params.requestedLeaderId);
    } catch {
      throw new CrmHttpError(400, 'INVALID_LEADER_ID');
    }
    if (params.excludeUserId && targetId === params.excludeUserId) {
      throw new CrmDenied('SELF_DISPATCH_FORBIDDEN');
    }
    const member = await resolveMemberFromDb(db, targetId);
    if (!member) throw new CrmDenied('CROSS_SCOPE_LEADER_DENIED');
    if (!member.roles.includes('crm_team_lead') && !member.roles.includes('crm_dept_head')) {
      throw new CrmDenied('TARGET_NOT_LEADER');
    }
    if (member.region !== params.regionCode || !member.productLines.includes(params.productLine)) {
      throw new CrmDenied('CROSS_SCOPE_LEADER_DENIED');
    }
    return {
      leaderId: member.userId,
      department: member.department,
      team: member.team,
      region: member.region,
    };
  }

  // Real DB lookup across rolesUsers -> users -> crm_user_scope_ext -> crm_org_norm_rules
  const leaderGrants = await db.getRepository('rolesUsers').find({
    filter: { roleName: 'crm_team_lead' },
    fields: ['userId', 'roleName'],
    raw: true,
  });

  const candidateIds = [...new Set(
    leaderGrants
      .filter(r => r.roleName === 'crm_team_lead' && r.userId != null)
      .map(r => String(r.userId))
      .filter(id => id !== params.excludeUserId),
  )].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0));

  for (const candidateId of candidateIds) {
    const member = await resolveMemberFromDb(db, candidateId);
    if (!member) continue;
    if (member.region === params.regionCode && member.productLines.includes(params.productLine)) {
      return {
        leaderId: member.userId,
        department: member.department,
        team: member.team,
        region: member.region,
      };
    }
  }

  throw new CrmHttpError(422, 'NO_ELIGIBLE_TEAM_LEADER');
}

async function resolveTargetOwnerFromDb(
  db: Database,
  params: {
    ownerId: unknown;
    regionCode: string;
    productLine: string;
    requiredDepartment?: string;
    requiredTeam?: string;
  },
): Promise<{ ownerId: string; department: string; team: string; region: string }> {
  let targetId: string;
  try {
    targetId = userId(params.ownerId);
  } catch {
    throw new CrmHttpError(400, 'INVALID_OWNER_ID');
  }
  const member = await resolveMemberFromDb(db, targetId);
  if (!member) throw new CrmDenied('TARGET_OWNER_INVALID');
  if (member.roles.every(r => r === 'crm_viewer')) throw new CrmDenied('TARGET_OWNER_READONLY');
  if (member.region !== params.regionCode || !member.productLines.includes(params.productLine)) {
    throw new CrmDenied('CROSS_SCOPE_OWNER_DENIED');
  }
  if (params.requiredDepartment && member.department !== params.requiredDepartment) {
    throw new CrmDenied('CROSS_TEAM_ASSIGN_DENIED');
  }
  if (params.requiredTeam && member.team !== params.requiredTeam) {
    throw new CrmDenied('CROSS_TEAM_ASSIGN_DENIED');
  }
  return {
    ownerId: member.userId,
    department: member.department,
    team: member.team,
    region: member.region,
  };
}

export interface AsrExtractInput {
  eventKey?: string;
  recordingId?: string;
  companyName: string;
  companyNameManual?: boolean;
  contactName?: string;
  phone?: string;
  email?: string;
  wechat?: string;
  sourceChannel?: string;
  sourceDetail?: string;
  intentSummary?: string;
  intentLevel?: 'high' | 'medium' | 'low';
  nextFollowupAt?: string;
  fieldConfidences?: Record<string, number>;
  lowConfidenceFields?: string[];
  regionCode?: string;
  productLine: string;
  isProxyPurchase?: boolean;
  specifiedBrand?: boolean;
}

export interface CallbackMergeInput {
  leadId: string | number;
  eventKey: string;
  recordingId?: string;
  sequence?: number;
  source?: string;
  transcript: string;
  extractedCompanyName?: string;
  manualCompanyName?: string;
  extractedIntentSummary?: string;
  lowConfidenceFields?: string[];
  reassignOwnerId?: string | number;
}

export interface MultimodalCaptureInput {
  leadId?: string | number;
  eventKey?: string;
  companyName?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  wechat?: string;
  intentSummary?: string;
  intentLevel?: 'high' | 'medium' | 'low';
  nextFollowupAt?: string;
  regionCode?: string;
  productLine?: string;
  attachments: MultimodalAttachment[];
  lowConfidenceFields?: string[];
}

export interface LeadQueryFilter {
  view?: LeadView;
  status?: LeadStatus;
  grade?: ScoreGrade;
  productLine?: string;
  regionCode?: string;
  overdueOnly?: boolean;
  search?: string;
}

export function createLeadService(options: LeadServiceOptions) {
  const { db } = options;
  const getNow = () => (options.now ? options.now() : new Date());

  async function lockLead(tx: object, leadId: string): Promise<LeadRow> {
    const rows = await queryRows<LeadRow>(
      db,
      'SELECT * FROM crm_leads WHERE id = $1::bigint FOR UPDATE',
      [leadId],
      tx,
    );
    if (rows.length !== 1) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
    return rows[0];
  }

  async function appendEvent(
    tx: object,
    params: {
      leadId: string;
      eventKey: string;
      kind: string;
      recordingId?: string | null;
      actorId: string;
      payload: Record<string, unknown>;
    },
  ): Promise<{ event: LeadEventRow; inserted: boolean }> {
    const insertedRows = await queryRows<LeadEventRow>(
      db,
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, recording_id, actor_id, payload, created_at)
       VALUES ($1::bigint, $2, $3, $4, $5::bigint, $6::jsonb, $7::timestamptz)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING *`,
      [
        params.leadId,
        params.eventKey,
        params.kind,
        params.recordingId ?? null,
        params.actorId,
        JSON.stringify(params.payload),
        getNow().toISOString(),
      ],
      tx,
    );
    if (insertedRows.length === 1) {
      return { event: insertedRows[0], inserted: true };
    }
    const existing = await queryRows<LeadEventRow>(
      db,
      'SELECT * FROM crm_lead_events WHERE event_key = $1',
      [params.eventKey],
      tx,
    );
    if (existing.length !== 1 || String(existing[0].lead_id) !== params.leadId) {
      throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
    }
    return { event: existing[0], inserted: false };
  }

  function applyFilterSql(
    actor: CrmActor,
    filter: LeadQueryFilter,
  ): { whereSql: string; params: unknown[]; hasActiveFilters: boolean } {
    const scope = buildLeadScopeWhere(actor, 1, filter.view);
    const clauses = [scope.sql];
    const params = [...scope.params];
    const nextParam = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };

    let hasActiveFilters = false;
    if (filter.status) {
      hasActiveFilters = true;
      clauses.push(`status = ${nextParam(filter.status)}`);
    }
    if (filter.grade) {
      hasActiveFilters = true;
      clauses.push(`score_grade = ${nextParam(filter.grade)}`);
    }
    if (filter.productLine) {
      hasActiveFilters = true;
      clauses.push(`product_line = ${nextParam(filter.productLine)}`);
    }
    if (filter.regionCode) {
      hasActiveFilters = true;
      clauses.push(`region_code = ${nextParam(filter.regionCode)}`);
    }
    if (filter.search && filter.search.trim()) {
      const term = filter.search.trim();
      if (hasContactData(term)) {
        clauses.push('FALSE');
      } else {
        hasActiveFilters = true;
        const likeParam = nextParam(`%${term}%`);
        clauses.push(`(company_name ILIKE ${likeParam} OR lead_code ILIKE ${likeParam})`);
      }
    }
    if (filter.overdueOnly) {
      hasActiveFilters = true;
    }

    return { whereSql: clauses.join(' AND '), params, hasActiveFilters };
  }

  return {
    async asrExtract(actor: CrmActor, input: AsrExtractInput) {
      requireWritable(actor);
      const companyName = safeNonEmptyString(input.companyName, 'INVALID_COMPANY_NAME');
      const productLine = safeNonEmptyString(input.productLine, 'INVALID_PRODUCT_LINE', 80);
      if (!actor.productLines.includes(productLine)) {
        throw new CrmDenied('PRODUCT_LINE_LOCKED');
      }
      const regionCode = input.regionCode?.trim() || actor.region;
      if (
        !actor.roles.includes('crm_admin')
        && !actor.roles.includes('crm_mgmt')
        && !actor.roles.includes('crm_product_lead')
        && regionCode !== actor.region
      ) {
        throw new CrmDenied('REGION_SCOPE_DENIED');
      }

      const phoneNormalized = normalizePhone(input.phone);
      const isProxyPurchase = input.isProxyPurchase === true;
      const specifiedBrand = input.specifiedBrand === true;
      const sourceChannel = isProxyPurchase && specifiedBrand
        ? '客户介绍'
        : (input.sourceChannel?.trim() || 'voice');

      const lowConfidence = new Set<string>(input.lowConfidenceFields ?? []);
      if (input.fieldConfidences) {
        for (const [field, conf] of Object.entries(input.fieldConfidences)) {
          if (typeof conf === 'number' && conf < 0.75) lowConfidence.add(field);
        }
      }

      const score = computeExplainableScore({
        companyName,
        contactName: input.contactName,
        phoneNormalized,
        email: input.email,
        wechat: input.wechat,
        sourceChannel,
        intentSummary: input.intentSummary,
        intentLevel: input.intentLevel,
        nextFollowupAt: input.nextFollowupAt,
        registryStatus: 'unverified',
      });

      const eventKey = input.eventKey?.trim() || makeCode('evt-asr');
      const recordingId = input.recordingId?.trim() || null;
      const now = getNow();
      const nowIso = now.toISOString();

      return withTransaction(db, async tx => {
        if (recordingId) {
          const existingRec = await queryRows<LeadEventRow>(
            db,
            'SELECT * FROM crm_lead_events WHERE recording_id = $1',
            [recordingId],
            tx,
          );
          if (existingRec.length === 1) {
            const leadRow = await lockLead(tx, String(existingRec[0].lead_id));
            requireLeadAccess(actor, leadRow);
            return { lead: mapLeadRow(leadRow, now, options.holidays), event: mapEventRow(existingRec[0]), idempotent: true, duplicate: false };
          }
        }
        const existingEvt = await queryRows<LeadEventRow>(
          db,
          'SELECT * FROM crm_lead_events WHERE event_key = $1',
          [eventKey],
          tx,
        );
        if (existingEvt.length === 1) {
          const leadRow = await lockLead(tx, String(existingEvt[0].lead_id));
          requireLeadAccess(actor, leadRow);
          return { lead: mapLeadRow(leadRow, now, options.holidays), event: mapEventRow(existingEvt[0]), idempotent: true, duplicate: false };
        }

        const leadCode = makeCode('LD');
        const ownerId = actor.roles.includes('crm_sales') && !actor.roles.includes('crm_marketing')
          ? actor.id
          : null;
        const status: LeadStatus = ownerId ? 'assigned' : 'pending_triage';

        const inserted = await queryRows<LeadRow>(
          db,
          `INSERT INTO crm_leads (
            lead_code, company_name, company_name_manual, contact_name, phone_raw, phone_normalized,
            email, wechat, source_channel, source_detail, intent_summary, next_followup_at,
            low_confidence_fields, attachments, registry_status, score_total, score_grade, score_factors,
            region_code, product_line, department, team, owner_id, owner_manual,
            is_proxy_purchase, specified_brand, status, stage, last_callback_at,
            created_by, updated_by, version, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11, $12::timestamptz,
            $13::jsonb, '[]'::jsonb, 'unverified', $14, $15, $16::jsonb,
            $17, $18, $19, $20, $21::bigint, $22,
            $23, $24, $25, $25, $26::timestamptz,
            $27::bigint, $27::bigint, 1, $26::timestamptz, $26::timestamptz
          )
          ON CONFLICT (phone_normalized) WHERE phone_normalized IS NOT NULL DO NOTHING
          RETURNING *`,
          [
            leadCode,
            companyName,
            input.companyNameManual === true,
            input.contactName?.trim() || null,
            input.phone?.trim() || null,
            phoneNormalized,
            input.email?.trim() || null,
            input.wechat?.trim() || null,
            sourceChannel,
            input.sourceDetail?.trim() || null,
            input.intentSummary?.trim() || null,
            input.nextFollowupAt ? new Date(input.nextFollowupAt).toISOString() : null,
            JSON.stringify([...lowConfidence]),
            score.scoreTotal,
            score.scoreGrade,
            JSON.stringify(score.factors),
            regionCode,
            productLine,
            actor.department,
            actor.team,
            ownerId,
            ownerId != null,
            isProxyPurchase,
            specifiedBrand,
            status,
            nowIso,
            actor.id,
          ],
          tx,
        );

        if (inserted.length === 0 && phoneNormalized) {
          const existingRows = await queryRows<LeadRow>(
            db,
            'SELECT * FROM crm_leads WHERE phone_normalized = $1 FOR UPDATE',
            [phoneNormalized],
            tx,
          );
          if (existingRows.length === 1) {
            if (!canAccessScope(actor, existingRows[0])) {
              throw new CrmHttpError(409, 'DUPLICATE_PHONE_CROSS_SCOPE');
            }
            return {
              lead: mapLeadRow(existingRows[0], now, options.holidays),
              event: null,
              idempotent: false,
              duplicate: true,
            };
          }
        }

        const leadRow = inserted[0];
        const { event } = await appendEvent(tx, {
          leadId: String(leadRow.id),
          eventKey,
          kind: 'asr_extract',
          recordingId,
          actorId: actor.id,
          payload: {
            sourceChannel,
            lowConfidenceFields: [...lowConfidence],
            hasValidPhone: phoneNormalized !== null,
          },
        });

        return {
          lead: mapLeadRow(leadRow, now, options.holidays),
          event: mapEventRow(event),
          idempotent: false,
          duplicate: false,
        };
      });
    },

    async callbackMerge(actor: CrmActor, input: CallbackMergeInput) {
      requireWritable(actor);
      const leadId = safeLeadId(input.leadId);
      const eventKey = safeNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const transcript = safeNonEmptyString(input.transcript, 'INVALID_TRANSCRIPT', 8000);
      const recordingId = input.recordingId?.trim() || null;
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        requireLeadAccess(actor, lead);

        // Idempotency check on eventKey or recordingId
        if (recordingId) {
          const dupRec = await queryRows<LeadEventRow>(
            db,
            'SELECT * FROM crm_lead_events WHERE recording_id = $1',
            [recordingId],
            tx,
          );
          if (dupRec.length === 1) {
            if (String(dupRec[0].lead_id) !== leadId) throw new CrmHttpError(409, 'RECORDING_CONFLICT');
            return { lead: mapLeadRow(lead, now, options.holidays), event: mapEventRow(dupRec[0]), idempotent: true };
          }
        }
        const dupEvt = await queryRows<LeadEventRow>(
          db,
          'SELECT * FROM crm_lead_events WHERE event_key = $1',
          [eventKey],
          tx,
        );
        if (dupEvt.length === 1) {
          if (String(dupEvt[0].lead_id) !== leadId) throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
          return { lead: mapLeadRow(lead, now, options.holidays), event: mapEventRow(dupEvt[0]), idempotent: true };
        }

        // 24-hour merge window check
        const refIso = toIso(lead.last_callback_at) ?? toIso(lead.created_at);
        const refMs = refIso ? new Date(refIso).getTime() : 0;
        if (now.getTime() - refMs > 24 * 3_600_000) {
          throw new CrmHttpError(409, 'CALLBACK_WINDOW_EXPIRED');
        }

        // Reassignment permission check
        let nextOwnerId = lead.owner_id == null ? null : String(lead.owner_id);
        let nextOwnerManual = Boolean(lead.owner_manual);
        let nextDepartment = String(lead.department);
        let nextTeam = String(lead.team);

        if (input.reassignOwnerId !== undefined && input.reassignOwnerId !== null && input.reassignOwnerId !== '') {
          const requestedOwner = userId(input.reassignOwnerId);
          if (requestedOwner !== nextOwnerId) {
            if (!actor.roles.some(r => LEADER_REASSIGN_ROLES.has(r))) {
              throw new CrmDenied('REASSIGN_FORBIDDEN');
            }
            const isTop = actor.roles.includes('crm_admin') || actor.roles.includes('crm_mgmt');
            const isDept = actor.roles.includes('crm_dept_head');
            const resolved = await resolveTargetOwnerFromDb(db, {
              ownerId: requestedOwner,
              regionCode: String(lead.region_code),
              productLine: String(lead.product_line),
              requiredDepartment: isTop ? undefined : actor.department,
              requiredTeam: isTop || isDept ? undefined : actor.team,
            });
            nextOwnerId = resolved.ownerId;
            nextOwnerManual = true;
            nextDepartment = resolved.department;
            nextTeam = resolved.team;
          }
        }

        // Preserve manually edited company name; only allow explicit manualCompanyName override or non-manual update
        let nextCompanyName = String(lead.company_name);
        let nextCompanyManual = Boolean(lead.company_name_manual);
        if (input.manualCompanyName && input.manualCompanyName.trim()) {
          nextCompanyName = input.manualCompanyName.trim();
          nextCompanyManual = true;
        } else if (!nextCompanyManual && input.extractedCompanyName && !isPlaceholderCompanyName(input.extractedCompanyName)) {
          nextCompanyName = input.extractedCompanyName.trim();
        }

        const mergedIntent = [lead.intent_summary, input.extractedIntentSummary?.trim() || transcript]
          .filter(Boolean)
          .join('\n');
        const mergedLowConf = [...new Set([
          ...parseJson<string[]>(lead.low_confidence_fields, []),
          ...(input.lowConfidenceFields ?? []),
        ])];

        const score = computeExplainableScore({
          companyName: nextCompanyName,
          contactName: lead.contact_name,
          phoneNormalized: lead.phone_normalized,
          email: lead.email,
          wechat: lead.wechat,
          sourceChannel: String(lead.source_channel),
          intentSummary: mergedIntent,
          nextFollowupAt: toIso(lead.next_followup_at),
          registryStatus: lead.registry_status as LeadRecord['registryStatus'],
        });

        const updatedRows = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET company_name = $2,
               company_name_manual = $3,
               intent_summary = $4,
               low_confidence_fields = $5::jsonb,
               owner_id = $6::bigint,
               owner_manual = $7,
               department = $8,
               team = $9,
               score_total = $10,
               score_grade = $11,
               score_factors = $12::jsonb,
               last_callback_at = $13::timestamptz,
               updated_by = $14::bigint,
               updated_at = $13::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [
            leadId,
            nextCompanyName,
            nextCompanyManual,
            mergedIntent,
            JSON.stringify(mergedLowConf),
            nextOwnerId,
            nextOwnerManual,
            nextDepartment,
            nextTeam,
            score.scoreTotal,
            score.scoreGrade,
            JSON.stringify(score.factors),
            now.toISOString(),
            actor.id,
          ],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'callback_merge',
          recordingId,
          actorId: actor.id,
          payload: {
            sequence: input.sequence ?? 0,
            source: input.source ?? 'voice',
            transcript,
            preservedManualCompany: nextCompanyManual,
            preservedManualOwner: nextOwnerManual,
          },
        });

        return { lead: mapLeadRow(updatedRows[0], now, options.holidays), event: mapEventRow(event), idempotent: false };
      });
    },

    async multimodalCapture(actor: CrmActor, input: MultimodalCaptureInput) {
      requireWritable(actor);
      if (!Array.isArray(input.attachments) || input.attachments.length === 0) {
        throw new CrmHttpError(400, 'INVALID_ATTACHMENTS');
      }
      for (const att of input.attachments) {
        if (!['image', 'text', 'audio'].includes(att.kind) || !att.refId?.trim() || !isSafeAttachmentSource(att.source)) {
          throw new CrmHttpError(400, 'INVALID_ATTACHMENT_ITEM');
        }
      }

      const eventKey = input.eventKey?.trim() || makeCode('evt-mm');
      const now = getNow();

      if (input.leadId !== undefined && input.leadId !== null) {
        const leadId = safeLeadId(input.leadId);
        return withTransaction(db, async tx => {
          const lead = await lockLead(tx, leadId);
          requireLeadAccess(actor, lead);

          const existingEvt = await queryRows<LeadEventRow>(
            db,
            'SELECT * FROM crm_lead_events WHERE event_key = $1',
            [eventKey],
            tx,
          );
          if (existingEvt.length === 1) {
            if (String(existingEvt[0].lead_id) !== leadId) {
              throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
            }
            return { lead: mapLeadRow(lead, now, options.holidays), event: mapEventRow(existingEvt[0]), idempotent: true };
          }

          const existingAtts = parseJson<MultimodalAttachment[]>(lead.attachments, []);
          const mergedAtts = [...existingAtts, ...input.attachments];
          const mergedLowConf = [...new Set([
            ...parseJson<string[]>(lead.low_confidence_fields, []),
            ...(input.lowConfidenceFields ?? []),
          ])];

          const updatedRows = await queryRows<LeadRow>(
            db,
            `UPDATE crm_leads
             SET attachments = $2::jsonb,
                 low_confidence_fields = $3::jsonb,
                 updated_by = $4::bigint,
                 updated_at = $5::timestamptz,
                 version = version + 1
             WHERE id = $1::bigint
             RETURNING *`,
            [leadId, JSON.stringify(mergedAtts), JSON.stringify(mergedLowConf), actor.id, now.toISOString()],
            tx,
          );

          const { event } = await appendEvent(tx, {
            leadId,
            eventKey,
            kind: 'multimodal_capture',
            actorId: actor.id,
            payload: { attachmentCount: input.attachments.length, kinds: input.attachments.map(a => a.kind) },
          });

          return { lead: mapLeadRow(updatedRows[0], now, options.holidays), event: mapEventRow(event), idempotent: false };
        });
      }

      const companyName = safeNonEmptyString(input.companyName ?? '待确认', 'INVALID_COMPANY_NAME');
      const productLine = safeNonEmptyString(input.productLine ?? actor.productLines[0], 'INVALID_PRODUCT_LINE', 80);
      if (!actor.productLines.includes(productLine)) throw new CrmDenied('PRODUCT_LINE_LOCKED');
      const regionCode = input.regionCode?.trim() || actor.region;
      const phoneNormalized = normalizePhone(input.phone);

      const score = computeExplainableScore({
        companyName,
        contactName: input.contactName,
        phoneNormalized,
        email: input.email,
        wechat: input.wechat,
        sourceChannel: 'multimodal',
        intentSummary: input.intentSummary,
        intentLevel: input.intentLevel,
        nextFollowupAt: input.nextFollowupAt,
        registryStatus: 'unverified',
      });

      return withTransaction(db, async tx => {
        const existingEvt = await queryRows<LeadEventRow>(
          db,
          'SELECT * FROM crm_lead_events WHERE event_key = $1',
          [eventKey],
          tx,
        );
        if (existingEvt.length === 1) {
          const lead = await lockLead(tx, String(existingEvt[0].lead_id));
          requireLeadAccess(actor, lead);
          return { lead: mapLeadRow(lead, now, options.holidays), event: mapEventRow(existingEvt[0]), idempotent: true };
        }

        const inserted = await queryRows<LeadRow>(
          db,
          `INSERT INTO crm_leads (
            lead_code, company_name, contact_name, phone_raw, phone_normalized,
            email, wechat, source_channel, intent_summary, next_followup_at,
            low_confidence_fields, attachments, registry_status, score_total, score_grade, score_factors,
            region_code, product_line, department, team, status, stage,
            created_by, updated_by, version, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, 'multimodal', $8, $9::timestamptz,
            $10::jsonb, $11::jsonb, 'unverified', $12, $13, $14::jsonb,
            $15, $16, $17, $18, 'pending_triage', 'pending_triage',
            $19::bigint, $19::bigint, 1, $20::timestamptz, $20::timestamptz
          )
          ON CONFLICT (phone_normalized) WHERE phone_normalized IS NOT NULL DO NOTHING
          RETURNING *`,
          [
            makeCode('LD'),
            companyName,
            input.contactName?.trim() || null,
            input.phone?.trim() || null,
            phoneNormalized,
            input.email?.trim() || null,
            input.wechat?.trim() || null,
            input.intentSummary?.trim() || null,
            input.nextFollowupAt ? new Date(input.nextFollowupAt).toISOString() : null,
            JSON.stringify(input.lowConfidenceFields ?? []),
            JSON.stringify(input.attachments),
            score.scoreTotal,
            score.scoreGrade,
            JSON.stringify(score.factors),
            regionCode,
            productLine,
            actor.department,
            actor.team,
            actor.id,
            now.toISOString(),
          ],
          tx,
        );

        if (inserted.length === 0) {
          throw new CrmHttpError(409, 'DUPLICATE_PHONE');
        }

        const leadRow = inserted[0];
        const { event } = await appendEvent(tx, {
          leadId: String(leadRow.id),
          eventKey,
          kind: 'multimodal_capture',
          actorId: actor.id,
          payload: { attachmentCount: input.attachments.length, kinds: input.attachments.map(a => a.kind) },
        });
        return { lead: mapLeadRow(leadRow, now, options.holidays), event: mapEventRow(event), idempotent: false };
      });
    },

    async registryVerify(actor: CrmActor, input: { leadId: string | number; eventKey?: string }) {
      requireWritable(actor);
      const leadId = safeLeadId(input.leadId);
      const now = getNow();

      // Pre-check read & authorization
      const preRows = await queryRows<LeadRow>(db, 'SELECT * FROM crm_leads WHERE id = $1::bigint', [leadId]);
      if (preRows.length !== 1) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
      const preLead = preRows[0];
      requireLeadAccess(actor, preLead);

      // Placeholder company names skip external lookup AND skip DB write completely.
      if (isPlaceholderCompanyName(preLead.company_name)) {
        return {
          skipped: true,
          reason: 'placeholder_company_name',
          lead: mapLeadRow(preLead, now, options.holidays),
          event: null,
        };
      }

      // Hard Guardrail #2: if external_registry_provider is not configured, honestly reject with 503
      // without writing mismatch/registry_not_found or altering score.
      if (!options.registryLookup) {
        throw new CrmHttpError(503, 'REGISTRY_PROVIDER_UNAVAILABLE');
      }

      const lookupResult = await options.registryLookup(String(preLead.company_name));
      const eventKey = input.eventKey?.trim() || makeCode('evt-reg');

      return withTransaction(db, async tx => {
        // Re-lock with FOR UPDATE and re-authenticate access inside the write transaction.
        const locked = await lockLead(tx, leadId);
        requireWritable(actor);
        requireLeadAccess(actor, locked);

        if (isPlaceholderCompanyName(locked.company_name)) {
          return {
            skipped: true,
            reason: 'placeholder_company_name',
            lead: mapLeadRow(locked, now, options.holidays),
            event: null,
          };
        }

        const diffs: RegistrySnapshot['diffs'] = [];
        const registeredName = lookupResult?.registeredName?.trim() ?? null;
        const registrationStatus = lookupResult?.registrationStatus?.trim() ?? null;
        const leadName = String(locked.company_name).trim();

        if (!registeredName || registeredName !== leadName) {
          diffs.push({ field: 'companyName', leadValue: leadName, registryValue: registeredName });
        }
        const activeStatus = registrationStatus != null && /^(?:存续|在业|active|open)$/i.test(registrationStatus);
        if (!activeStatus) {
          diffs.push({ field: 'registrationStatus', leadValue: 'active', registryValue: registrationStatus });
        }

        const matched = diffs.length === 0;
        const nextRegistryStatus = matched ? 'verified' : 'mismatch';
        const snapshot: RegistrySnapshot = {
          provider: lookupResult?.provider ?? 'external_registry_provider',
          registeredName,
          registrationStatus,
          matched,
          diffs,
          checkedAt: now.toISOString(),
        };

        const score = computeExplainableScore({
          companyName: String(locked.company_name),
          contactName: locked.contact_name,
          phoneNormalized: locked.phone_normalized,
          email: locked.email,
          wechat: locked.wechat,
          sourceChannel: String(locked.source_channel),
          intentSummary: locked.intent_summary,
          nextFollowupAt: toIso(locked.next_followup_at),
          registryStatus: nextRegistryStatus,
        });

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET registry_status = $2,
               registry_snapshot = $3::jsonb,
               score_total = $4,
               score_grade = $5,
               score_factors = $6::jsonb,
               updated_by = $7::bigint,
               updated_at = $8::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [
            leadId,
            nextRegistryStatus,
            JSON.stringify(snapshot),
            score.scoreTotal,
            score.scoreGrade,
            JSON.stringify(score.factors),
            actor.id,
            now.toISOString(),
          ],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'registry_verify',
          actorId: actor.id,
          payload: { matched, registryStatus: nextRegistryStatus, diffCount: diffs.length },
        });

        return {
          skipped: false,
          reason: null,
          lead: mapLeadRow(updated[0], now, options.holidays),
          event: mapEventRow(event),
        };
      });
    },

    async fourSourceDedup(
      actor: CrmActor,
      input: { phone?: string; companyName?: string; excludeLeadId?: string | number },
    ): Promise<DedupReport> {
      const phoneNormalized = normalizePhone(input.phone);
      const excludeId = input.excludeLeadId ? safeLeadId(input.excludeLeadId) : null;

      if (!phoneNormalized) {
        return {
          phoneNormalized: null,
          hasDuplicate: false,
          sameCompanyDifferentPhone: false,
          matches: [],
        };
      }

      const matches: DedupMatch[] = [];

      // Source 1: crm_leads (strictly by valid normalized phone)
      const leadMatches = await queryRows<LeadRow>(
        db,
        excludeId
          ? 'SELECT * FROM crm_leads WHERE phone_normalized = $1 AND id <> $2::bigint'
          : 'SELECT * FROM crm_leads WHERE phone_normalized = $1',
        excludeId ? [phoneNormalized, excludeId] : [phoneNormalized],
      );

      for (const row of leadMatches) {
        if (canAccessScope(actor, row)) {
          matches.push({
            source: 'crm_leads',
            recordId: String(row.id),
            masked: false,
            matchType: 'phone_exact',
            companyName: String(row.company_name),
            status: String(row.status),
            ownerId: row.owner_id == null ? null : String(row.owner_id),
            regionCode: String(row.region_code),
            productLine: String(row.product_line),
            reason: 'in_scope_phone_match',
          });
        } else {
          matches.push({
            source: 'crm_leads',
            recordId: null,
            masked: true,
            matchType: 'phone_exact',
            reason: 'cross_scope_duplicate',
          });
        }
      }

      // Check same company with different phone (allowed to create new lead)
      let sameCompanyDifferentPhone = false;
      if (input.companyName && !isPlaceholderCompanyName(input.companyName)) {
        const companyRows = await queryRows<{ id: string | number; phone_normalized: string | null }>(
          db,
          `SELECT id, phone_normalized FROM crm_leads
           WHERE LOWER(TRIM(company_name)) = LOWER(TRIM($1))
             AND (phone_normalized IS NULL OR phone_normalized <> $2)
           LIMIT 1`,
          [input.companyName, phoneNormalized],
        );
        sameCompanyDifferentPhone = companyRows.length > 0;
      }

      // Sources 2, 3, 4: accounts, pool, upstream
      const externalSources: Array<['accounts' | 'pool' | 'upstream', ((p: string) => Promise<ExternalDedupCandidate[]>) | undefined]> = [
        ['accounts', options.dedupSources?.accounts],
        ['pool', options.dedupSources?.pool],
        ['upstream', options.dedupSources?.upstream],
      ];

      for (const [source, fn] of externalSources) {
        if (!fn) continue;
        const rows = await fn(phoneNormalized);
        for (const item of rows) {
          if (normalizePhone(item.phoneNormalized) !== phoneNormalized) continue;
          const inScope = canAccessScope(actor, {
            owner_id: item.ownerId ?? null,
            department: item.department ?? actor.department,
            team: item.team ?? actor.team,
            region_code: item.regionCode,
            product_line: item.productLine,
          });
          if (inScope) {
            matches.push({
              source,
              recordId: item.recordId,
              masked: false,
              matchType: 'phone_exact',
              companyName: item.companyName,
              status: item.status,
              ownerId: item.ownerId ?? null,
              regionCode: item.regionCode,
              productLine: item.productLine,
              reason: 'in_scope_phone_match',
            });
          } else {
            matches.push({
              source,
              recordId: null,
              masked: true,
              matchType: 'phone_exact',
              reason: 'cross_scope_duplicate',
            });
          }
        }
      }

      // Sanity check: masked matches must never contain contact PII
      for (const match of matches) {
        if (match.masked && hasContactData(JSON.stringify(match))) {
          throw new CrmDenied('MASKED_DATA_LEAK_BLOCKED');
        }
      }

      return {
        phoneNormalized,
        hasDuplicate: matches.length > 0,
        sameCompanyDifferentPhone,
        matches,
      };
    },

    async recalculateScore(
      actor: CrmActor,
      input: { leadId: string | number; intentLevel?: 'high' | 'medium' | 'low'; eventKey?: string },
    ) {
      requireWritable(actor);
      const leadId = safeLeadId(input.leadId);
      const eventKey = input.eventKey?.trim() || makeCode('evt-score');
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        requireLeadAccess(actor, lead);

        const score = computeExplainableScore({
          companyName: String(lead.company_name),
          contactName: lead.contact_name,
          phoneNormalized: lead.phone_normalized,
          email: lead.email,
          wechat: lead.wechat,
          sourceChannel: String(lead.source_channel),
          intentSummary: lead.intent_summary,
          intentLevel: input.intentLevel,
          nextFollowupAt: toIso(lead.next_followup_at),
          registryStatus: lead.registry_status as LeadRecord['registryStatus'],
        });

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET score_total = $2,
               score_grade = $3,
               score_factors = $4::jsonb,
               updated_by = $5::bigint,
               updated_at = $6::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [leadId, score.scoreTotal, score.scoreGrade, JSON.stringify(score.factors), actor.id, now.toISOString()],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'score',
          actorId: actor.id,
          payload: { scoreTotal: score.scoreTotal, scoreGrade: score.scoreGrade },
        });

        return { lead: mapLeadRow(updated[0], now, options.holidays), score, event: mapEventRow(event) };
      });
    },

    async routeLead(
      actor: CrmActor,
      input: {
        leadId: string | number;
        eventKey?: string;
        terminalCompanyName?: string;
        isProxyPurchase?: boolean;
        specifiedBrand?: boolean;
      },
    ) {
      requireWritable(actor);
      // Hard Guardrail #3: strictly block crm_sales and unauthorized roles from calling route
      if (!actor.roles.some(r => ROUTE_ALLOWED_ROLES.has(r))) {
        throw new CrmDenied('ROUTE_FORBIDDEN');
      }

      const leadId = safeLeadId(input.leadId);
      const eventKey = input.eventKey?.trim() || makeCode('evt-route');
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        requireLeadAccess(actor, lead);

        // Hard Guardrail #3: never allow route on assigned/qualified/converted/disqualified leads
        if (!ROUTE_ALLOWED_STATUSES.has(lead.status as LeadStatus)) {
          throw new CrmDenied('ROUTE_STAGE_FORBIDDEN');
        }

        const isProxyPurchase = input.isProxyPurchase ?? Boolean(lead.is_proxy_purchase);
        const specifiedBrand = input.specifiedBrand ?? Boolean(lead.specified_brand);
        const sourceChannel = isProxyPurchase && specifiedBrand
          ? '客户介绍'
          : String(lead.source_channel);

        let candidateOwnerId: string | null = null;
        let routingReason = 'routing_matrix';

        // Priority 1 & 2: terminal existing customer -> caller existing customer
        if (options.existingCustomerLookup) {
          const customerHit = await options.existingCustomerLookup({
            companyName: String(lead.company_name),
            terminalCompanyName: input.terminalCompanyName,
            phoneNormalized: lead.phone_normalized,
          });
          if (customerHit.terminalOwnerId) {
            candidateOwnerId = customerHit.terminalOwnerId;
            routingReason = 'terminal_existing_customer';
          } else if (customerHit.callerOwnerId) {
            candidateOwnerId = customerHit.callerOwnerId;
            routingReason = 'caller_existing_customer';
          }
        }

        // Priority 3: routing matrix (crm_routing_rules)
        if (!candidateOwnerId) {
          const rules = await db.getRepository('crm_routing_rules').find({
            filter: { enabled: true },
            raw: true,
          });
          const sorted = [...rules].sort((a, b) => Number(a.priority ?? 999) - Number(b.priority ?? 999));
          for (const rule of sorted) {
            const cond = parseJson<Record<string, unknown>>(rule.conditions, {});
            const target = parseJson<Record<string, unknown>>(rule.target, {});
            if (cond.region && cond.region !== lead.region_code) continue;
            if (cond.productLine && cond.productLine !== lead.product_line) continue;
            if (cond.sourceChannel && cond.sourceChannel !== sourceChannel) continue;
            if (target.ownerId != null) {
              candidateOwnerId = String(target.ownerId);
              routingReason = `routing_matrix:${String(rule.code)}`;
              break;
            }
          }
        }

        // Proxy resolution
        let finalOwnerId = candidateOwnerId;
        let proxyFromOwnerId: string | null = null;
        if (candidateOwnerId && options.proxyLookup) {
          const proxy = await options.proxyLookup(candidateOwnerId);
          if (proxy?.proxyOwnerId && proxy.proxyOwnerId !== candidateOwnerId) {
            proxyFromOwnerId = candidateOwnerId;
            finalOwnerId = proxy.proxyOwnerId;
            routingReason = `${routingReason}:proxy`;
          }
        }

        let nextDepartment = String(lead.department);
        let nextTeam = String(lead.team);
        let nextStatus: LeadStatus = lead.status as LeadStatus;

        if (finalOwnerId) {
          const isTeamLeadOnly = actor.roles.includes('crm_team_lead')
            && !actor.roles.includes('crm_admin')
            && !actor.roles.includes('crm_mgmt')
            && !actor.roles.includes('crm_dept_head')
            && !actor.roles.includes('crm_marketing');
          const resolved = await resolveTargetOwnerFromDb(db, {
            ownerId: finalOwnerId,
            regionCode: String(lead.region_code),
            productLine: String(lead.product_line),
            requiredDepartment: isTeamLeadOnly ? actor.department : undefined,
            requiredTeam: isTeamLeadOnly ? actor.team : undefined,
          });
          finalOwnerId = resolved.ownerId;
          nextDepartment = resolved.department;
          nextTeam = resolved.team;
          nextStatus = 'assigned';
        }

        const score = computeExplainableScore({
          companyName: String(lead.company_name),
          contactName: lead.contact_name,
          phoneNormalized: lead.phone_normalized,
          email: lead.email,
          wechat: lead.wechat,
          sourceChannel,
          intentSummary: lead.intent_summary,
          nextFollowupAt: toIso(lead.next_followup_at),
          registryStatus: lead.registry_status as LeadRecord['registryStatus'],
        });

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET source_channel = $2,
               is_proxy_purchase = $3,
               specified_brand = $4,
               owner_id = $5::bigint,
               proxy_from_owner_id = $6::bigint,
               routing_reason = $7,
               department = $8,
               team = $9,
               status = $10,
               stage = $10,
               score_total = $11,
               score_grade = $12,
               score_factors = $13::jsonb,
               updated_by = $14::bigint,
               updated_at = $15::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [
            leadId,
            sourceChannel,
            isProxyPurchase,
            specifiedBrand,
            finalOwnerId,
            proxyFromOwnerId,
            routingReason,
            nextDepartment,
            nextTeam,
            nextStatus,
            score.scoreTotal,
            score.scoreGrade,
            JSON.stringify(score.factors),
            actor.id,
            now.toISOString(),
          ],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'route',
          actorId: actor.id,
          payload: {
            routingReason,
            finalOwnerId,
            proxyFromOwnerId,
            sourceChannel,
            isProxyPurchase,
            specifiedBrand,
          },
        });

        return { lead: mapLeadRow(updated[0], now, options.holidays), event: mapEventRow(event) };
      });
    },

    async marketConfirm(
      actor: CrmActor,
      input: {
        leadId: string | number;
        leaderId?: string | number;
        sourceChannel?: string;
        eventKey?: string;
      },
    ) {
      requireWritable(actor);
      if (!actor.roles.some(r => MARKET_CONFIRM_ROLES.has(r))) {
        throw new CrmDenied('MARKET_CONFIRM_FORBIDDEN');
      }

      const leadId = safeLeadId(input.leadId);
      const eventKey = input.eventKey?.trim() || makeCode('evt-mconfirm');
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        requireLeadAccess(actor, lead);

        const existingEvt = await queryRows<LeadEventRow>(
          db,
          'SELECT * FROM crm_lead_events WHERE event_key = $1',
          [eventKey],
          tx,
        );
        if (existingEvt.length === 1) {
          if (String(existingEvt[0].lead_id) !== leadId) {
            throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
          }
          return { lead: mapLeadRow(lead, now, options.holidays), event: mapEventRow(existingEvt[0]), idempotent: true };
        }

        if (lead.status !== 'pending_triage') {
          throw new CrmHttpError(409, 'INVALID_STAGE_TRANSITION');
        }

        // Hard Guardrail #4: real DB leader resolution; never assign marketing actor as leader
        // and never keep marketing department/team; reject cross-region/cross-productLine leaderId with 403.
        const resolved = await resolveSalesLeaderFromDb(db, {
          regionCode: String(lead.region_code),
          productLine: String(lead.product_line),
          excludeUserId: actor.id,
          requestedLeaderId: input.leaderId,
        });

        const nextSourceChannel = input.sourceChannel?.trim() || String(lead.source_channel);

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET leader_id = $2::bigint,
               department = $3,
               team = $4,
               source_channel = $5,
               routing_reason = 'market_confirm',
               status = 'pending_dispatch',
               stage = 'pending_dispatch',
               updated_by = $6::bigint,
               updated_at = $7::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [
            leadId,
            resolved.leaderId,
            resolved.department,
            resolved.team,
            nextSourceChannel,
            actor.id,
            now.toISOString(),
          ],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'market_confirm',
          actorId: actor.id,
          payload: {
            leaderId: resolved.leaderId,
            department: resolved.department,
            team: resolved.team,
            sourceChannel: nextSourceChannel,
          },
        });

        return { lead: mapLeadRow(updated[0], now, options.holidays), event: mapEventRow(event), idempotent: false };
      });
    },

    async leaderReassign(
      actor: CrmActor,
      input: {
        leadId: string | number;
        ownerId: string | number;
        reason: string;
        expectedVersion: number;
        eventKey: string;
      },
    ) {
      requireWritable(actor);
      if (!actor.roles.some(r => LEADER_REASSIGN_ROLES.has(r))) {
        throw new CrmDenied('REASSIGN_FORBIDDEN');
      }

      const leadId = safeLeadId(input.leadId);
      const reason = safeNonEmptyString(input.reason, 'INVALID_REASSIGN_REASON', 500);
      const eventKey = safeNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new CrmHttpError(400, 'INVALID_VERSION');
      }
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        requireLeadAccess(actor, lead);

        // Idempotent replay via eventKey
        const existingEvt = await queryRows<LeadEventRow>(
          db,
          'SELECT * FROM crm_lead_events WHERE event_key = $1',
          [eventKey],
          tx,
        );
        if (existingEvt.length === 1) {
          if (String(existingEvt[0].lead_id) !== leadId) throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
          return { lead: mapLeadRow(lead, now, options.holidays), event: mapEventRow(existingEvt[0]), idempotent: true };
        }

        if (lead.status === 'converted' || lead.status === 'disqualified') {
          throw new CrmHttpError(409, 'INVALID_STAGE_TRANSITION');
        }
        if (Number(lead.version) !== input.expectedVersion) {
          throw new CrmHttpError(409, 'VERSION_CONFLICT');
        }

        const isTop = actor.roles.includes('crm_admin') || actor.roles.includes('crm_mgmt');
        const isDept = actor.roles.includes('crm_dept_head');
        const target = await resolveTargetOwnerFromDb(db, {
          ownerId: input.ownerId,
          regionCode: String(lead.region_code),
          productLine: String(lead.product_line),
          requiredDepartment: isTop ? undefined : actor.department,
          requiredTeam: isTop || isDept ? undefined : actor.team,
        });

        const previousOwnerId = lead.owner_id == null ? null : String(lead.owner_id);
        const nextStatus: LeadStatus =
          lead.status === 'pending_triage' || lead.status === 'pending_dispatch'
            ? 'assigned'
            : (lead.status as LeadStatus);

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET owner_id = $2::bigint,
               owner_manual = TRUE,
               department = $3,
               team = $4,
               status = $5,
               stage = $5,
               routing_reason = 'leader_reassign',
               updated_by = $6::bigint,
               updated_at = $7::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [leadId, target.ownerId, target.department, target.team, nextStatus, actor.id, now.toISOString()],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'leader_reassign',
          actorId: actor.id,
          payload: { previousOwnerId, newOwnerId: target.ownerId, reason },
        });

        return { lead: mapLeadRow(updated[0], now, options.holidays), event: mapEventRow(event), idempotent: false };
      });
    },

    async advanceStage(
      actor: CrmActor,
      input: {
        leadId: string | number;
        targetStage: LeadStatus;
        expectedVersion: number;
        reason?: string;
        eventKey?: string;
      },
    ) {
      const leadId = safeLeadId(input.leadId);
      if (!LEAD_STATUSES.includes(input.targetStage)) {
        throw new CrmHttpError(400, 'INVALID_STAGE');
      }
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new CrmHttpError(400, 'INVALID_VERSION');
      }
      const eventKey = input.eventKey?.trim() || makeCode('evt-stage');
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        // Hard Guardrail #5: strict role & ownership/jurisdiction verification
        assertStageOrConvertPermission(actor, lead, 'STAGE_ADVANCE_FORBIDDEN');

        if (Number(lead.version) !== input.expectedVersion) {
          throw new CrmHttpError(409, 'VERSION_CONFLICT');
        }

        const currentStatus = lead.status as LeadStatus;
        const allowed = ALLOWED_STAGE_TRANSITIONS[currentStatus] ?? [];
        if (!allowed.includes(input.targetStage)) {
          throw new CrmHttpError(409, 'INVALID_STAGE_TRANSITION');
        }

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET status = $2,
               stage = $2,
               updated_by = $3::bigint,
               updated_at = $4::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [leadId, input.targetStage, actor.id, now.toISOString()],
          tx,
        );

        const { event } = await appendEvent(tx, {
          leadId,
          eventKey,
          kind: 'stage_advance',
          actorId: actor.id,
          payload: { from: currentStatus, to: input.targetStage, reason: input.reason?.trim() || null },
        });

        return { lead: mapLeadRow(updated[0], now, options.holidays), event: mapEventRow(event) };
      });
    },

    async convertToDeal(
      actor: CrmActor,
      input: { leadId: string | number; expectedVersion?: number; dealTitle?: string; eventKey?: string },
    ) {
      const leadId = safeLeadId(input.leadId);
      const eventKey = input.eventKey?.trim() || makeCode('evt-conv');
      const now = getNow();

      return withTransaction(db, async tx => {
        const lead = await lockLead(tx, leadId);
        assertStageOrConvertPermission(actor, lead, 'CONVERT_FORBIDDEN');

        // Idempotent return if already converted
        if (lead.status === 'converted' && lead.converted_deal_id) {
          return {
            lead: mapLeadRow(lead, now, options.holidays),
            dealId: String(lead.converted_deal_id),
            alreadyConverted: true,
          };
        }

        if (lead.status !== 'assigned' && lead.status !== 'qualified') {
          throw new CrmHttpError(409, 'INVALID_STAGE_TRANSITION');
        }
        if (input.expectedVersion !== undefined && Number(lead.version) !== input.expectedVersion) {
          throw new CrmHttpError(409, 'VERSION_CONFLICT');
        }

        // Honest rejection when downstream deal service is not ready
        if (!options.dealCreator) {
          throw new CrmHttpError(503, 'DEAL_SERVICE_UNAVAILABLE');
        }

        // Single-conversion guard enforced by partial unique index uq_crm_lead_events_conversion
        const insertedConv = await queryRows<LeadEventRow>(
          db,
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'convert', $3::bigint, '{}'::jsonb, $4::timestamptz)
           ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
           RETURNING *`,
          [leadId, eventKey, actor.id, now.toISOString()],
          tx,
        );

        if (insertedConv.length === 0) {
          const existingConv = await queryRows<LeadEventRow>(
            db,
            `SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint AND kind = 'convert' LIMIT 1`,
            [leadId],
            tx,
          );
          const payload = parseJson<{ dealId?: string }>(existingConv[0]?.payload, {});
          return {
            lead: mapLeadRow(lead, now, options.holidays),
            dealId: payload.dealId ?? String(lead.converted_deal_id ?? ''),
            alreadyConverted: true,
          };
        }

        const leadSnapshot = mapLeadRow(lead, now, options.holidays);
        const { dealId } = await options.dealCreator({
          lead: leadSnapshot,
          actor,
          dealTitle: input.dealTitle,
        });

        await queryRows(
          db,
          'UPDATE crm_lead_events SET payload = $2::jsonb WHERE id = $1::bigint',
          [insertedConv[0].id, JSON.stringify({ dealId })],
          tx,
        );

        const updated = await queryRows<LeadRow>(
          db,
          `UPDATE crm_leads
           SET status = 'converted',
               stage = 'converted',
               converted_deal_id = $2,
               converted_at = $3::timestamptz,
               updated_by = $4::bigint,
               updated_at = $3::timestamptz,
               version = version + 1
           WHERE id = $1::bigint
           RETURNING *`,
          [leadId, dealId, now.toISOString(), actor.id],
          tx,
        );

        return {
          lead: mapLeadRow(updated[0], now, options.holidays),
          dealId,
          alreadyConverted: false,
        };
      });
    },

    async getLead(actor: CrmActor, leadIdRaw: string | number) {
      const leadId = safeLeadId(leadIdRaw);
      const now = getNow();
      const scope = buildLeadScopeWhere(actor, 2);
      const rows = await queryRows<LeadRow>(
        db,
        `SELECT * FROM crm_leads WHERE id = $1::bigint AND ${scope.sql}`,
        [leadId, ...scope.params],
      );
      if (rows.length !== 1) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');

      const events = await queryRows<LeadEventRow>(
        db,
        'SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint ORDER BY created_at ASC, id ASC',
        [leadId],
      );

      return {
        lead: mapLeadRow(rows[0], now, options.holidays),
        events: events.map(mapEventRow),
      };
    },

    async listLeads(actor: CrmActor, filter: LeadQueryFilter = {}): Promise<LeadListResponse> {
      const now = getNow();
      const baseScope = buildLeadScopeWhere(actor, 1, filter.view);
      const countRows = await queryRows<{ total: string | number }>(
        db,
        `SELECT COUNT(*)::int AS total FROM crm_leads WHERE ${baseScope.sql}`,
        baseScope.params,
      );
      const totalInScope = Number(countRows[0]?.total ?? 0);

      const { whereSql, params, hasActiveFilters } = applyFilterSql(actor, filter);
      const rows = await queryRows<LeadRow>(
        db,
        `SELECT * FROM crm_leads WHERE ${whereSql} ORDER BY created_at DESC, id DESC`,
        params,
      );

      let items = rows.map(row => mapLeadRow(row, now, options.holidays));
      if (filter.overdueOnly) {
        items = items.filter(item => item.isOverdue48h);
      }

      const emptyReason = items.length > 0 ? null : totalInScope === 0 ? 'no_data' : 'no_filter_match';
      return { items, total: items.length, totalInScope, hasActiveFilters, emptyReason };
    },

    async getBoard(actor: CrmActor, filter: LeadQueryFilter = {}): Promise<LeadBoardResponse> {
      const list = await this.listLeads(actor, filter);
      const columns: LeadBoardColumn[] = LEAD_STATUSES.map(stage => {
        const stageItems = list.items.filter(item => item.status === stage);
        return { stage, count: stageItems.length, items: stageItems };
      });
      return {
        columns,
        total: list.total,
        totalInScope: list.totalInScope,
        hasActiveFilters: list.hasActiveFilters,
        emptyReason: list.emptyReason,
      };
    },

    async getAnalytics(actor: CrmActor, filter: LeadQueryFilter = {}): Promise<LeadAnalyticsResponse> {
      const list = await this.listLeads(actor, filter);
      const byStatus = Object.fromEntries(LEAD_STATUSES.map(s => [s, 0])) as Record<LeadStatus, number>;
      const byGrade = Object.fromEntries(SCORE_GRADES.map(g => [g, 0])) as Record<ScoreGrade, number>;
      let overdue48hCount = 0;

      for (const item of list.items) {
        byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
        byGrade[item.scoreGrade] = (byGrade[item.scoreGrade] ?? 0) + 1;
        if (item.isOverdue48h) overdue48hCount++;
      }

      return {
        total: list.total,
        overdue48hCount,
        byStatus,
        byGrade,
        items: list.items,
        totalInScope: list.totalInScope,
        hasActiveFilters: list.hasActiveFilters,
        emptyReason: list.emptyReason,
      };
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
