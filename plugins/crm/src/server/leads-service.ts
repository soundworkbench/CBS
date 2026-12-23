import crypto from 'node:crypto';
import type { CrmRole } from '../shared/roles';
import {
  ALLOWED_ATTACHMENT_MIMES,
  MAX_ATTACHMENT_BYTES,
  calculateWorkingHours,
  hasContactData,
  isPlaceholderValue,
  normalizePhone,
  scoreLead,
  type DedupCandidate,
  type DedupResult,
  type DrilldownRow,
  type FieldProvenance,
  type LeadAction,
  type LeadAttachment,
  type LeadEventKind,
  type LeadEventRecord,
  type LeadRecord,
  type LeadSource,
  type LeadStage,
  type LeadStatus,
  type ScoreFactor,
  type ScoreLeadInput,
} from '../shared/leads';
import { CrmDenied, normalizeOrgPath, requireRecordAccess, requireWritable, userId, type CrmActor } from './access';
import { verifyLeadUniqueIndexes, type SqlExecutor } from './leads-schema';

export class CrmLeadError extends Error {
  constructor(readonly status: number, readonly code: string, message?: string) {
    super(message ?? code);
  }
}

export interface AsrTranscriptionResult {
  requirementSummary: string;
  terminalCompany?: string;
  modelInterest?: string;
  confidence: number;
  audioUrl?: string;
}

export interface AsrProvider {
  transcribe(input: { recordingId: string; audioUrl?: string; timeoutMs: number }): Promise<AsrTranscriptionResult>;
}

export interface RegistryEntity {
  name: string;
  creditCode: string;
  status: 'active' | 'revoked' | 'abnormal' | 'unknown';
  entityType: 'enterprise' | 'university' | 'institution';
  equityRelation: 'self' | 'subsidiary' | 'parent' | 'none';
}

export interface ExternalRegistryProvider {
  verifyCompany(name: string): Promise<RegistryEntity[]>;
}

export interface ExternalDedupRecord {
  recordId: string;
  phone?: string | null;
  companyName: string;
  ownerId: string;
  ownerName?: string;
  createdAt?: string;
  orderCount?: number;
}

export interface DedupSourceAdapter {
  search(input: { phoneNormalized: string | null; companyName: string }): Promise<ExternalDedupRecord[]>;
}

export interface ExternalTicketAdapter {
  createTicket(input: {
    leadCode: string;
    leaderId: string;
    terminalCompany: string;
    requirementSummary: string;
  }): Promise<{ ticketNo: string }>;
  readTicket(ticketNo: string): Promise<{ ticketNo: string; ownerId: string; notes: string } | null>;
  syncAssignee(input: {
    ticketNo: string;
    ownerId: string;
    followerId?: string;
    preserveNotes: true;
  }): Promise<{ ok: boolean; error?: string }>;
  appendCallback?(input: { ticketNo: string; summary: string; preserveNotes: true }): Promise<{ ok: boolean }>;
}

export interface ImCardNotifier {
  notifyAssignee(input: {
    leadId: string;
    leadCode: string;
    recipientUserId: string;
    kind: 'assigned' | 'overdue_48h';
    message: string;
  }): Promise<{ delivered: boolean }>;
}

export interface DealConverterAdapter {
  isReady(): boolean;
  convert(input: {
    lead: LeadRecord;
    events: LeadEventRecord[];
    actorId: string;
  }): Promise<{ accountId: string; dealId: string }>;
}

export interface StaffMember {
  id: string;
  region: string;
  department: string;
  team: string;
  productLines: readonly string[];
  active: boolean;
  isKeyAccountSpecialist?: boolean;
  leaderId?: string;
}

export interface RoutingRuleRow {
  code: string;
  type: string;
  priority: number;
  conditions: {
    region?: string;
    productLine?: string;
    specialty?: string;
    allowKeyAccount?: boolean;
  };
  target: {
    ownerId?: string;
    leaderId?: string;
    teamId?: string;
    departmentId?: string;
  };
  enabled: boolean;
}

export interface LeadAdapters {
  asrProvider?: AsrProvider;
  registryProvider?: ExternalRegistryProvider;
  erpOrderSource?: DedupSourceAdapter;
  legacyCrmAdapter?: DedupSourceAdapter;
  businessLedger?: DedupSourceAdapter;
  externalTicketAdapter?: ExternalTicketAdapter;
  imNotifier?: ImCardNotifier;
  dealConverter?: DealConverterAdapter;
  lookupStaff?: () => Promise<StaffMember[]>;
  lookupRoutingRules?: () => Promise<RoutingRuleRow[]>;
  holidays?: ReadonlySet<string>;
  now?: () => Date;
  generateLeadCode?: (attempt: number) => string;
}

const WRITE_ACTIONS = new Set<LeadAction>([
  'lead.create',
  'lead.callback_merge',
  'lead.market_confirm',
  'lead.leader_reassign',
  'lead.stage_move',
  'lead.convert',
  'lead.remind',
]);

const ACTION_ROLES: Record<LeadAction, readonly CrmRole[]> = {
  'lead.read': [
    'crm_admin', 'crm_mgmt', 'crm_product_lead', 'crm_dept_head',
    'crm_team_lead', 'crm_sales', 'crm_marketing', 'crm_ops_channel', 'crm_viewer',
  ],
  'lead.dedup': [
    'crm_admin', 'crm_mgmt', 'crm_product_lead', 'crm_dept_head',
    'crm_team_lead', 'crm_sales', 'crm_marketing', 'crm_ops_channel', 'crm_viewer',
  ],
  'lead.drilldown': [
    'crm_admin', 'crm_mgmt', 'crm_product_lead', 'crm_dept_head',
    'crm_team_lead', 'crm_sales', 'crm_marketing', 'crm_ops_channel', 'crm_viewer',
  ],
  'lead.create': [
    'crm_admin', 'crm_mgmt', 'crm_product_lead', 'crm_dept_head',
    'crm_team_lead', 'crm_sales', 'crm_marketing', 'crm_ops_channel',
  ],
  'lead.callback_merge': [
    'crm_admin', 'crm_mgmt', 'crm_product_lead', 'crm_dept_head',
    'crm_team_lead', 'crm_sales', 'crm_marketing', 'crm_ops_channel',
  ],
  'lead.market_confirm': ['crm_admin', 'crm_mgmt', 'crm_marketing', 'crm_ops_channel'],
  'lead.leader_reassign': ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_product_lead'],
  'lead.stage_move': ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_sales', 'crm_product_lead'],
  'lead.convert': ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_sales', 'crm_product_lead'],
  'lead.remind': ['crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_sales', 'crm_product_lead'],
};

export function requireLeadAction(actor: CrmActor, action: LeadAction, productLine?: string): void {
  if (!actor || !Array.isArray(actor.roles) || actor.roles.length === 0) {
    throw new CrmDenied('CRM_ACCESS_DENIED');
  }
  if (WRITE_ACTIONS.has(action)) {
    requireWritable(actor);
  }
  const allowedRoles = ACTION_ROLES[action];
  if (!actor.roles.some(role => allowedRoles.includes(role))) {
    throw new CrmDenied('CRM_ACTION_DENIED');
  }
  if (productLine !== undefined) {
    const normalized = productLine.trim();
    if (!normalized || normalized.normalize('NFKC').toLowerCase() === 'all' || !actor.productLines.includes(normalized)) {
      throw new CrmDenied('PRODUCT_LINE_LOCKED');
    }
  }
}

export function buildLeadScopeWhere(
  actor: CrmActor,
  startIndex = 1,
): { sql: string; params: unknown[]; nextIndex: number } {
  if (!actor.productLines.length || !actor.roles.length) {
    throw new CrmDenied('CRM_ACCESS_DENIED');
  }
  const params: unknown[] = [];
  let idx = startIndex;
  const plPlaceholders: string[] = [];
  for (const pl of actor.productLines) {
    params.push(pl);
    plPlaceholders.push(`$${idx++}`);
  }
  const plClause = `product_line IN (${plPlaceholders.join(', ')})`;

  const orgClauses: string[] = [];
  for (const role of actor.roles) {
    switch (role) {
      case 'crm_admin':
      case 'crm_mgmt':
      case 'crm_product_lead':
        orgClauses.push('TRUE');
        break;
      case 'crm_dept_head':
        params.push(actor.department, userId(actor.id));
        orgClauses.push(`(department_id = $${idx++} OR leader_id = $${idx++})`);
        break;
      case 'crm_team_lead':
        params.push(actor.department, actor.team, userId(actor.id));
        orgClauses.push(`((department_id = $${idx++} AND team_id = $${idx++}) OR leader_id = $${idx++})`);
        break;
      case 'crm_marketing':
      case 'crm_ops_channel':
        params.push(actor.region);
        orgClauses.push(`region_code = $${idx++}`);
        break;
      default:
        params.push(userId(actor.id));
        orgClauses.push(`owner_id = $${idx++}`);
        break;
    }
  }

  return {
    sql: `(${plClause}) AND (${orgClauses.join(' OR ')})`,
    params,
    nextIndex: idx,
  };
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

function toIso(raw: unknown): string | null {
  if (raw == null) return null;
  if (raw instanceof Date) return raw.toISOString();
  const str = String(raw);
  return str ? new Date(str).toISOString() : null;
}

function mapLeadRow(row: Record<string, unknown>, now: Date, holidays: ReadonlySet<string>): LeadRecord {
  const assignedAt = toIso(row.assigned_at);
  const lastFollowupAt = toIso(row.last_followup_at);
  const status = String(row.status) as LeadStatus;
  let workingHoursSinceAssigned = 0;
  let overdue48h = false;
  if (assignedAt && status === 'assigned') {
    const followedUp = lastFollowupAt && new Date(lastFollowupAt).getTime() >= new Date(assignedAt).getTime();
    if (!followedUp) {
      workingHoursSinceAssigned = calculateWorkingHours(assignedAt, now, holidays);
      overdue48h = workingHoursSinceAssigned >= 48;
    }
  }
  return {
    id: String(row.id),
    leadCode: String(row.lead_code),
    phoneRaw: row.phone_raw == null ? null : String(row.phone_raw),
    phoneNormalized: row.phone_normalized == null ? null : String(row.phone_normalized),
    contactName: String(row.contact_name ?? ''),
    terminalCompany: String(row.terminal_company ?? ''),
    terminalCompanyVerified: Boolean(row.terminal_company_verified),
    terminalRegistryStatus: String(row.terminal_registry_status ?? 'unverified'),
    callerCompany: String(row.caller_company ?? ''),
    isChannelProxy: Boolean(row.is_channel_proxy),
    specifiesBrandOrModel: Boolean(row.specifies_brand_or_model),
    requirementSummary: String(row.requirement_summary ?? ''),
    modelInterest: String(row.model_interest ?? ''),
    sourceChannel: String(row.source_channel ?? 'direct') as LeadSource,
    fieldProvenance: parseJson<Record<string, FieldProvenance>>(row.field_provenance, {}),
    scoreGrade: String(row.score_grade ?? 'C') as LeadRecord['scoreGrade'],
    scoreValue: Number(row.score_value ?? 0),
    scoreFactors: parseJson<ScoreFactor[]>(row.score_factors, []),
    regionCode: String(row.region_code),
    departmentId: String(row.department_id),
    teamId: String(row.team_id),
    productLine: String(row.product_line),
    status,
    stage: String(row.stage ?? 'to_call') as LeadStage,
    ownerId: String(row.owner_id),
    leaderId: row.leader_id == null ? null : String(row.leader_id),
    routeReason: String(row.route_reason ?? ''),
    routeConflict: Boolean(row.route_conflict),
    nextAction: String(row.next_action ?? ''),
    nextActionAt: toIso(row.next_action_at),
    assignedAt,
    lastFollowupAt,
    externalTicketNo: row.external_ticket_no == null ? null : String(row.external_ticket_no),
    externalSyncStatus: String(row.external_sync_status ?? 'none') as LeadRecord['externalSyncStatus'],
    convertedAccountId: row.converted_account_id == null ? null : String(row.converted_account_id),
    convertedDealId: row.converted_deal_id == null ? null : String(row.converted_deal_id),
    archivedReason: row.archived_reason == null ? null : String(row.archived_reason),
    attachments: parseJson<LeadAttachment[]>(row.attachments, []),
    version: Number(row.version ?? 1),
    createdBy: String(row.created_by),
    createdAt: toIso(row.created_at) ?? now.toISOString(),
    updatedAt: toIso(row.updated_at) ?? now.toISOString(),
    overdue48h,
    workingHoursSinceAssigned,
  };
}

function mapEventRow(row: Record<string, unknown>, now: Date): LeadEventRecord {
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    eventKey: String(row.event_key),
    kind: String(row.kind) as LeadEventKind,
    recordingId: row.recording_id == null ? null : String(row.recording_id),
    actorId: String(row.actor_id),
    actorRole: String(row.actor_role ?? ''),
    delta: parseJson<Record<string, unknown>>(row.delta, {}),
    syncResult: parseJson<Record<string, unknown>>(row.sync_result, {}),
    createdAt: toIso(row.created_at) ?? now.toISOString(),
  };
}

function defaultLeadCode(now: Date): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LD-${y}${m}${d}-${suffix}`;
}

export interface CreateLeadInput {
  phone?: string | null;
  contactName?: string;
  terminalCompany?: string;
  terminalCompanyVerified?: boolean;
  callerCompany?: string;
  isChannelProxy?: boolean;
  specifiesBrandOrModel?: boolean;
  requirementSummary?: string;
  modelInterest?: string;
  sourceChannel?: LeadSource;
  fieldProvenance?: Record<string, FieldProvenance>;
  companyScale?: ScoreLeadInput['companyScale'];
  urgency?: ScoreLeadInput['urgency'];
  specialty?: string;
  regionCode?: string;
  productLine?: string;
  nextAction?: string;
  nextActionAt?: string | null;
  attachments?: LeadAttachment[];
  eventKey?: string;
  recordingId?: string;
}

export interface CallbackMergeInput {
  leadId: string;
  phone: string;
  recordingId?: string;
  eventKey: string;
  summary?: string;
  terminalCompany?: string;
  modelInterest?: string;
  contactName?: string;
  callbackAt?: string;
}

export interface MultimodalCaptureInput {
  source: 'partner_bridge' | 'ocr_card';
  contactName?: string;
  phone?: string;
  terminalCompany?: string;
  callerCompany?: string;
  requirementSummary?: string;
  modelInterest?: string;
  attachments: ReadonlyArray<{
    id?: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    audioUrl?: string;
  }>;
}

export interface LeadService {
  listLeads(actor: CrmActor, filters?: {
    status?: LeadStatus;
    stage?: LeadStage;
    regionCode?: string;
    overdueOnly?: boolean;
    search?: string;
  }): Promise<LeadRecord[]>;
  getLead(actor: CrmActor, id: string): Promise<{ lead: LeadRecord; events: LeadEventRecord[] }>;
  searchDesensitized(actor: CrmActor, query: string): Promise<Array<{
    id: string;
    leadCode: string;
    terminalCompany: string;
    status: LeadStatus;
    stage: LeadStage;
  }>>;
  dedupFourSources(actor: CrmActor, input: { phone?: string | null; companyName?: string }): Promise<DedupResult>;
  registryVerify(actor: CrmActor, companyName: string): Promise<{
    skipped: boolean;
    reason?: string;
    verified: boolean;
    status: string;
    isolated: boolean;
    candidates: RegistryEntity[];
  }>;
  asrExtract(actor: CrmActor, input: {
    recordingId: string;
    audioUrl?: string;
    timeoutMs?: number;
  }): Promise<{
    deduplicated: boolean;
    mode: 'realtime' | 'offline';
    fields?: {
      requirementSummary: string;
      terminalCompany: string;
      modelInterest: string;
      audioUrl?: string;
      provenance: Record<string, FieldProvenance>;
    };
  }>;
  validateMultimodalCapture(actor: CrmActor, input: MultimodalCaptureInput): {
    fields: Record<string, string>;
    fieldProvenance: Record<string, FieldProvenance>;
    attachments: LeadAttachment[];
  };
  createLead(actor: CrmActor, input: CreateLeadInput): Promise<{
    created: boolean;
    duplicate?: boolean;
    lead: LeadRecord;
    dedup: DedupResult;
  }>;
  callbackMerge(actor: CrmActor, input: CallbackMergeInput): Promise<{
    merged: boolean;
    overWindow: boolean;
    idempotent: boolean;
    lead: LeadRecord;
    syncStopped?: boolean;
  }>;
  marketConfirm(actor: CrmActor, input: {
    leadId: string;
    version: number;
    eventKey: string;
    leaderId?: string;
  }): Promise<{ lead: LeadRecord; idempotent: boolean }>;
  marketArchive(actor: CrmActor, input: {
    leadId: string;
    version: number;
    eventKey: string;
    reason: string;
  }): Promise<{ lead: LeadRecord; idempotent: boolean }>;
  leaderReassign(actor: CrmActor, input: {
    leadId: string;
    version: number;
    eventKey: string;
    targetOwnerId: string;
    followerId?: string;
    reason?: string;
    channel?: 'web' | 'im_card_notifier';
  }): Promise<{ lead: LeadRecord; idempotent: boolean; syncOk: boolean }>;
  moveStage(actor: CrmActor, input: {
    leadId: string;
    version: number;
    stage: LeadStage;
    nextAction?: string;
  }): Promise<{ lead: LeadRecord; missingPlanHint: boolean }>;
  convertToDeal(actor: CrmActor, input: {
    leadId: string;
    version: number;
    eventKey: string;
  }): Promise<{ lead: LeadRecord; accountId: string; dealId: string; idempotent: boolean }>;
  getDrilldownSummary(actor: CrmActor): Promise<{
    rows: DrilldownRow[];
    totalOverdue48h: number;
    conversionReady: boolean;
  }>;
  sendOverdueReminder(actor: CrmActor, leadId: string): Promise<{
    sent: boolean;
    deduplicated: boolean;
    recipientUserId: string;
  }>;
}

export function createLeadService(executor: SqlExecutor, adapters: LeadAdapters = {}): LeadService {
  const leadLocks = new Map<string, Promise<unknown>>();
  const registryCache = new Map<string, RegistryEntity[]>();
  const now = () => adapters.now ? adapters.now() : new Date();
  const holidays = adapters.holidays ?? new Set<string>();

  async function withLeadLock<T>(leadId: string, fn: () => Promise<T>): Promise<T> {
    const key = String(leadId);
    const previous = leadLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const chain = previous.then(() => gate);
    leadLocks.set(key, chain);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (leadLocks.get(key) === chain) leadLocks.delete(key);
    }
  }

  async function findScopedLeadForUpdate(tx: SqlExecutor, actor: CrmActor, leadId: string): Promise<LeadRecord> {
    const id = userId(leadId);
    const scope = buildLeadScopeWhere(actor, 2);
    const rows = await tx.query(
      `SELECT * FROM crm_leads WHERE id = $1 AND ${scope.sql} FOR UPDATE`,
      [id, ...scope.params],
    );
    if (!rows.length) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
    const lead = mapLeadRow(rows[0], now(), holidays);
    const isAssignedLeader =
      lead.leaderId === actor.id && actor.roles.some(r => r === 'crm_team_lead' || r === 'crm_dept_head');
    if (isAssignedLeader) {
      requireLeadAction(actor, 'lead.read', lead.productLine);
    } else {
      requireRecordAccess(actor, {
        ownerId: lead.ownerId,
        department: lead.departmentId,
        team: lead.teamId,
        region: lead.regionCode,
        productLine: lead.productLine,
      });
    }
    return lead;
  }

  interface ResolvedTargetOwner {
    id: string;
    department: string;
    team: string;
    region: string;
    productLines: readonly string[];
    leaderId?: string;
  }

  function canAssignTargetOwner(actor: CrmActor, target: { department: string; team: string }): boolean {
    return actor.roles.some(role => {
      switch (role) {
        case 'crm_admin':
        case 'crm_mgmt':
        case 'crm_product_lead':
          return true;
        case 'crm_dept_head':
          return target.department === actor.department;
        case 'crm_team_lead':
          return target.department === actor.department && target.team === actor.team;
        default:
          return false;
      }
    });
  }

  async function resolveTargetOwner(tx: SqlExecutor, targetOwnerId: string): Promise<ResolvedTargetOwner | null> {
    if (adapters.lookupStaff) {
      const staff = await adapters.lookupStaff();
      const member = staff.find(s => String(s.id) === targetOwnerId);
      if (!member || !member.active) {
        throw new CrmLeadError(400, 'INVALID_TARGET_OWNER');
      }
      return {
        id: targetOwnerId,
        department: member.department,
        team: member.team,
        region: member.region,
        productLines: member.productLines,
        leaderId: member.leaderId,
      };
    }

    const tblRows = await tx.query<{ scope_tbl: string | null; norm_tbl: string | null }>(
      "SELECT to_regclass('public.crm_user_scope_ext') AS scope_tbl, to_regclass('public.crm_org_norm_rules') AS norm_tbl",
    );
    if (!tblRows[0]?.scope_tbl || !tblRows[0]?.norm_tbl) {
      return null;
    }

    const scopeRows = await tx.query(
      'SELECT user_id, region, org_path, team_id, product_lines FROM crm_user_scope_ext WHERE user_id = $1 AND enabled = TRUE',
      [targetOwnerId],
    );
    if (scopeRows.length !== 1) {
      throw new CrmLeadError(400, 'INVALID_TARGET_OWNER');
    }
    const scope = scopeRows[0];
    const region = String(scope.region ?? '').trim();
    const team = String(scope.team_id ?? '').trim();
    const productLines = parseJson<string[]>(scope.product_lines, []);
    let pattern: string;
    try {
      pattern = normalizeOrgPath(scope.org_path);
    } catch {
      throw new CrmLeadError(400, 'INVALID_TARGET_OWNER');
    }
    const ruleRows = await tx.query(
      'SELECT dept_id FROM crm_org_norm_rules WHERE pattern = $1 AND region = $2 AND enabled = TRUE',
      [pattern, region],
    );
    if (ruleRows.length !== 1 || !team || !region) {
      throw new CrmLeadError(400, 'INVALID_TARGET_OWNER');
    }
    return {
      id: targetOwnerId,
      department: String(ruleRows[0].dept_id),
      team,
      region,
      productLines,
    };
  }

  async function findEventByKey(tx: SqlExecutor, eventKey: string): Promise<LeadEventRecord | null> {
    const rows = await tx.query('SELECT * FROM crm_lead_events WHERE event_key = $1', [eventKey]);
    return rows.length ? mapEventRow(rows[0], now()) : null;
  }

  async function appendEvent(
    tx: SqlExecutor,
    input: {
      leadId: string;
      eventKey: string;
      kind: LeadEventKind;
      recordingId?: string | null;
      actor: CrmActor;
      delta?: Record<string, unknown>;
      syncResult?: Record<string, unknown>;
    },
  ): Promise<boolean> {
    const rows = await tx.query(
      `INSERT INTO crm_lead_events
        (lead_id, event_key, kind, recording_id, actor_id, actor_role, delta, sync_result, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING id`,
      [
        userId(input.leadId),
        input.eventKey,
        input.kind,
        input.recordingId ?? null,
        userId(input.actor.id),
        input.actor.roles[0] ?? '',
        JSON.stringify(input.delta ?? {}),
        JSON.stringify(input.syncResult ?? {}),
        now().toISOString(),
      ],
    );
    return rows.length > 0;
  }

  async function resolveRoute(
    actor: CrmActor,
    input: CreateLeadInput,
    dedup: DedupResult,
    terminalMatches: ExternalDedupRecord[],
    callerMatches: ExternalDedupRecord[],
  ): Promise<{
    ownerId: string;
    leaderId: string | null;
    departmentId: string;
    teamId: string;
    regionCode: string;
    routeReason: string;
    routeConflict: boolean;
    sourceChannel: LeadSource;
  }> {
    const staff = adapters.lookupStaff ? await adapters.lookupStaff() : [];
    const activeById = new Map(staff.filter(s => s.active).map(s => [s.id, s]));
    const productLine = input.productLine ?? actor.productLines[0];
    const regionCode = input.regionCode ?? actor.region;
    const sourceChannel: LeadSource = input.isChannelProxy && input.specifiesBrandOrModel
      ? 'customer_referral'
      : (input.sourceChannel ?? 'direct');

    const pickExistingOwners = (matches: ExternalDedupRecord[]) => {
      const uniqueIds = [...new Set(matches.map(m => m.ownerId).filter(id => activeById.size === 0 || activeById.has(id)))];
      return uniqueIds;
    };

    // 1. Terminal company existing customer original sales (cross-region/cross-product priority)
    const terminalOwners = pickExistingOwners(terminalMatches);
    if (terminalOwners.length === 1) {
      const owner = activeById.get(terminalOwners[0]);
      return {
        ownerId: terminalOwners[0],
        leaderId: owner?.leaderId ?? null,
        departmentId: owner?.department ?? actor.department,
        teamId: owner?.team ?? actor.team,
        regionCode: owner?.region ?? regionCode,
        routeReason: '命中终端老客原销售（跨区跨产品优先）',
        routeConflict: false,
        sourceChannel,
      };
    }
    if (terminalOwners.length > 1) {
      return {
        ownerId: actor.id,
        leaderId: null,
        departmentId: actor.department,
        teamId: actor.team,
        regionCode,
        routeReason: '终端老客归属存在多位在职销售冲突，转人工核定',
        routeConflict: true,
        sourceChannel,
      };
    }

    // 2. Caller company existing customer original sales
    const callerOwners = pickExistingOwners(callerMatches);
    if (callerOwners.length === 1) {
      const owner = activeById.get(callerOwners[0]);
      return {
        ownerId: callerOwners[0],
        leaderId: owner?.leaderId ?? null,
        departmentId: owner?.department ?? actor.department,
        teamId: owner?.team ?? actor.team,
        regionCode: owner?.region ?? regionCode,
        routeReason: '命中来电方老客原销售',
        routeConflict: false,
        sourceChannel,
      };
    }
    if (callerOwners.length > 1) {
      return {
        ownerId: actor.id,
        leaderId: null,
        departmentId: actor.department,
        teamId: actor.team,
        regionCode,
        routeReason: '来电方归属冲突，转人工核定',
        routeConflict: true,
        sourceChannel,
      };
    }

    // 3. New customer routing by enabled crm_routing_rules (region x productLine x specialty)
    let rules: RoutingRuleRow[] = [];
    if (adapters.lookupRoutingRules) {
      rules = (await adapters.lookupRoutingRules()).filter(r => r.enabled);
    } else {
      try {
        const dbRows = await executor.query(
          'SELECT code, type, priority, conditions, target, enabled FROM crm_routing_rules WHERE enabled = TRUE ORDER BY priority ASC',
        );
        rules = dbRows.map(r => ({
          code: String(r.code),
          type: String(r.type),
          priority: Number(r.priority),
          conditions: parseJson<RoutingRuleRow['conditions']>(r.conditions, {}),
          target: parseJson<RoutingRuleRow['target']>(r.target, {}),
          enabled: Boolean(r.enabled),
        }));
      } catch {
        rules = [];
      }
    }

    rules.sort((a, b) => a.priority - b.priority);
    const matchedRules = rules.filter(rule => {
      const cond = rule.conditions ?? {};
      if (cond.region && cond.region !== regionCode) return false;
      if (cond.productLine && cond.productLine !== productLine) return false;
      if (cond.specialty && cond.specialty !== input.specialty) return false;
      return true;
    });

    for (const rule of matchedRules) {
      const targetOwnerId = rule.target?.ownerId;
      if (targetOwnerId && activeById.size > 0) {
        const member = activeById.get(targetOwnerId);
        if (!member) continue; // exclude departed
        if (member.isKeyAccountSpecialist && !rule.conditions?.allowKeyAccount) continue;
        return {
          ownerId: member.id,
          leaderId: rule.target.leaderId ?? member.leaderId ?? null,
          departmentId: rule.target.departmentId ?? member.department,
          teamId: rule.target.teamId ?? member.team,
          regionCode: member.region,
          routeReason: `命中分派规则 ${rule.code}`,
          routeConflict: false,
          sourceChannel,
        };
      }
      if (targetOwnerId && activeById.size === 0) {
        return {
          ownerId: targetOwnerId,
          leaderId: rule.target.leaderId ?? null,
          departmentId: rule.target.departmentId ?? actor.department,
          teamId: rule.target.teamId ?? actor.team,
          regionCode,
          routeReason: `命中分派规则 ${rule.code}`,
          routeConflict: false,
          sourceChannel,
        };
      }
    }

    // 4. Fallback to regular pool active staff in region x productLine (excluding key-account specialists)
    if (activeById.size > 0) {
      const regularCandidates = [...activeById.values()].filter(
        m => m.region === regionCode && m.productLines.includes(productLine) && !m.isKeyAccountSpecialist,
      );
      if (regularCandidates.length === 1) {
        const picked = regularCandidates[0];
        return {
          ownerId: picked.id,
          leaderId: picked.leaderId ?? null,
          departmentId: picked.department,
          teamId: picked.team,
          regionCode: picked.region,
          routeReason: '常规池按区域与产品线自动匹配',
          routeConflict: false,
          sourceChannel,
        };
      }
      if (regularCandidates.length > 1) {
        return {
          ownerId: actor.id,
          leaderId: regularCandidates[0].leaderId ?? null,
          departmentId: actor.department,
          teamId: actor.team,
          regionCode,
          routeReason: '常规池存在多位候选成员，转人工分派',
          routeConflict: true,
          sourceChannel,
        };
      }
    }

    // 5. Default fallback to actor (or recommended owner if active)
    const fallbackOwner = dedup.recommendedOwnerId && (activeById.size === 0 || activeById.has(dedup.recommendedOwnerId))
      ? dedup.recommendedOwnerId
      : actor.id;
    return {
      ownerId: fallbackOwner,
      leaderId: null,
      departmentId: actor.department,
      teamId: actor.team,
      regionCode,
      routeReason: dedup.recommendedOwnerId ? '公司匹配推荐原销售' : '默认进入待分拣队列',
      routeConflict: false,
      sourceChannel,
    };
  }

  return {
    async listLeads(actor, filters = {}) {
      requireLeadAction(actor, 'lead.read');
      const scope = buildLeadScopeWhere(actor, 1);
      const clauses = [scope.sql];
      const params = [...scope.params];
      let idx = scope.nextIndex;

      if (filters.status) {
        clauses.push(`status = $${idx++}`);
        params.push(filters.status);
      }
      if (filters.stage) {
        clauses.push(`stage = $${idx++}`);
        params.push(filters.stage);
      }
      if (filters.regionCode) {
        clauses.push(`region_code = $${idx++}`);
        params.push(filters.regionCode);
      }
      if (filters.search?.trim()) {
        const term = `%${filters.search.trim()}%`;
        clauses.push(`(lead_code ILIKE $${idx} OR terminal_company ILIKE $${idx} OR caller_company ILIKE $${idx} OR model_interest ILIKE $${idx})`);
        params.push(term);
        idx++;
      }

      const rows = await executor.query(
        `SELECT * FROM crm_leads WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC`,
        params,
      );
      const current = now();
      const mapped = rows.map(r => mapLeadRow(r, current, holidays));
      return filters.overdueOnly ? mapped.filter(item => item.overdue48h) : mapped;
    },

    async getLead(actor, id) {
      requireLeadAction(actor, 'lead.read');
      const scope = buildLeadScopeWhere(actor, 2);
      const rows = await executor.query(
        `SELECT * FROM crm_leads WHERE id = $1 AND ${scope.sql}`,
        [userId(id), ...scope.params],
      );
      if (!rows.length) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
      const current = now();
      const lead = mapLeadRow(rows[0], current, holidays);
      requireRecordAccess(actor, {
        ownerId: lead.ownerId,
        department: lead.departmentId,
        team: lead.teamId,
        region: lead.regionCode,
        productLine: lead.productLine,
      });
      const eventRows = await executor.query(
        'SELECT * FROM crm_lead_events WHERE lead_id = $1 ORDER BY created_at ASC, id ASC',
        [lead.id],
      );
      return {
        lead,
        events: eventRows.map(r => mapEventRow(r, current)),
      };
    },

    async searchDesensitized(actor, query) {
      requireLeadAction(actor, 'lead.read');
      if (!query.trim() || hasContactData(query)) return [];
      const scope = buildLeadScopeWhere(actor, 2);
      const rows = await executor.query(
        `SELECT id, lead_code, terminal_company, status, stage
         FROM crm_leads
         WHERE (lead_code ILIKE $1 OR terminal_company ILIKE $1) AND ${scope.sql}
         ORDER BY created_at DESC
         LIMIT 20`,
        [`%${query.trim()}%`, ...scope.params],
      );
      return rows.map(r => ({
        id: String(r.id),
        leadCode: String(r.lead_code),
        terminalCompany: String(r.terminal_company),
        status: String(r.status) as LeadStatus,
        stage: String(r.stage) as LeadStage,
      }));
    },

    async dedupFourSources(actor, input) {
      requireLeadAction(actor, 'lead.dedup');
      const phoneNormalized = normalizePhone(input.phone ?? null);
      const companyName = (input.companyName ?? '').trim();
      const current = now();
      const candidates: DedupCandidate[] = [];

      // 1. Local crm_leads (strictly scoped by SQL WHERE)
      const scope = buildLeadScopeWhere(actor, 1);
      if (phoneNormalized) {
        const phoneRows = await executor.query(
          `SELECT id, lead_code, terminal_company, owner_id, created_at
           FROM crm_leads
           WHERE phone_normalized = $${scope.nextIndex} AND ${scope.sql}`,
          [...scope.params, phoneNormalized],
        );
        for (const r of phoneRows) {
          const createdIso = toIso(r.created_at) ?? current.toISOString();
          const elapsedMs = current.getTime() - new Date(createdIso).getTime();
          candidates.push({
            source: 'crm_leads',
            matchType: elapsedMs > 24 * 60 * 60 * 1000 ? 'phone_over_24h' : 'phone_exact',
            recordId: String(r.id),
            leadCode: String(r.lead_code),
            companyName: String(r.terminal_company),
            ownerId: String(r.owner_id),
            createdAt: createdIso,
          });
        }
      }
      if (companyName && !isPlaceholderValue(companyName)) {
        const companyRows = await executor.query(
          `SELECT id, lead_code, terminal_company, owner_id, created_at, phone_normalized
           FROM crm_leads
           WHERE terminal_company = $${scope.nextIndex} AND ${scope.sql}`,
          [...scope.params, companyName],
        );
        for (const r of companyRows) {
          if (phoneNormalized && r.phone_normalized === phoneNormalized) continue;
          candidates.push({
            source: 'crm_leads',
            matchType: 'company_recommend',
            recordId: String(r.id),
            leadCode: String(r.lead_code),
            companyName: String(r.terminal_company),
            ownerId: String(r.owner_id),
            createdAt: toIso(r.created_at) ?? undefined,
          });
        }
      }

      // 2-4. External sources (ERP, Legacy CRM, Business Ledger)
      const externalSources: Array<['erp_order_source' | 'legacy_crm_adapter' | 'business_ledger', DedupSourceAdapter | undefined]> = [
        ['erp_order_source', adapters.erpOrderSource],
        ['legacy_crm_adapter', adapters.legacyCrmAdapter],
        ['business_ledger', adapters.businessLedger],
      ];
      await Promise.all(externalSources.map(async ([source, adapter]) => {
        if (!adapter) return;
        const hits = await adapter.search({ phoneNormalized, companyName: isPlaceholderValue(companyName) ? '' : companyName });
        for (const hit of hits) {
          const hitPhone = normalizePhone(hit.phone ?? null);
          if (phoneNormalized && hitPhone && hitPhone === phoneNormalized) {
            const elapsedMs = hit.createdAt ? current.getTime() - new Date(hit.createdAt).getTime() : 0;
            candidates.push({
              source,
              matchType: elapsedMs > 24 * 60 * 60 * 1000 ? 'phone_over_24h' : 'phone_exact',
              recordId: hit.recordId,
              companyName: hit.companyName,
              ownerId: hit.ownerId,
              ownerName: hit.ownerName,
              createdAt: hit.createdAt,
            });
          } else if (companyName && !isPlaceholderValue(companyName) && hit.companyName === companyName) {
            candidates.push({
              source,
              matchType: 'company_recommend',
              recordId: hit.recordId,
              companyName: hit.companyName,
              ownerId: hit.ownerId,
              ownerName: hit.ownerName,
              createdAt: hit.createdAt,
            });
          }
        }
      }));

      const exactPhone = candidates.find(c => c.matchType === 'phone_exact');
      const over24hPhone = candidates.find(c => c.matchType === 'phone_over_24h');
      const companyMatch = candidates.find(c => c.matchType === 'company_recommend');

      return {
        phoneNormalized,
        isDuplicate: Boolean(exactPhone),
        requiresReview: !exactPhone && Boolean(over24hPhone),
        // Same company with different phone MUST allow creating a new independent lead
        canCreateNew: !exactPhone && !over24hPhone,
        recommendedOwnerId: exactPhone?.ownerId ?? over24hPhone?.ownerId ?? companyMatch?.ownerId ?? null,
        duplicateLeadId: exactPhone?.source === 'crm_leads' ? exactPhone.recordId : null,
        duplicateOwnerId: exactPhone?.ownerId ?? over24hPhone?.ownerId ?? null,
        candidates,
      };
    },

    async registryVerify(actor, companyName) {
      requireLeadAction(actor, 'lead.read');
      const trimmed = companyName.trim();
      if (isPlaceholderValue(trimmed)) {
        return {
          skipped: true,
          reason: 'placeholder_skipped',
          verified: false,
          status: 'unverified',
          isolated: false,
          candidates: [],
        };
      }
      let entities = registryCache.get(trimmed);
      if (!entities) {
        entities = adapters.registryProvider ? await adapters.registryProvider.verifyCompany(trimmed) : [];
        registryCache.set(trimmed, entities);
      }
      const distinctCodes = new Set(entities.map(e => e.creditCode));
      const hasUnrelated = entities.some(e => e.equityRelation === 'none' || e.entityType === 'university');
      const isolated = distinctCodes.size > 1 || hasUnrelated;
      const primary = !isolated && entities.length === 1 ? entities[0] : null;
      return {
        skipped: false,
        verified: Boolean(primary && primary.status === 'active'),
        status: primary ? primary.status : isolated ? 'isolated_review' : 'not_found',
        isolated,
        candidates: entities,
      };
    },

    async asrExtract(actor, input) {
      requireLeadAction(actor, 'lead.create');
      const recordingId = input.recordingId.trim();
      if (!recordingId) throw new CrmLeadError(400, 'INVALID_RECORDING_ID');
      const existing = await executor.query(
        'SELECT id, delta FROM crm_lead_events WHERE recording_id = $1',
        [recordingId],
      );
      if (existing.length > 0) {
        return { deduplicated: true, mode: 'realtime' };
      }
      const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 15000, 10), 15000);
      if (!adapters.asrProvider) {
        return { deduplicated: false, mode: 'offline' };
      }
      try {
        const result = await Promise.race([
          adapters.asrProvider.transcribe({ recordingId, audioUrl: input.audioUrl, timeoutMs }),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error('ASR_TIMEOUT')), timeoutMs);
          }),
        ]);
        return {
          deduplicated: false,
          mode: 'realtime',
          fields: {
            requirementSummary: result.requirementSummary,
            terminalCompany: result.terminalCompany ?? '',
            modelInterest: result.modelInterest ?? '',
            audioUrl: result.audioUrl ?? input.audioUrl,
            provenance: {
              requirementSummary: 'asr',
              ...(result.terminalCompany ? { terminalCompany: 'asr' as const } : {}),
              ...(result.modelInterest ? { modelInterest: 'asr' as const } : {}),
            },
          },
        };
      } catch {
        return { deduplicated: false, mode: 'offline' };
      }
    },

    validateMultimodalCapture(actor, input) {
      requireLeadAction(actor, 'lead.create');
      const attachments: LeadAttachment[] = [];
      for (const att of input.attachments) {
        if (!ALLOWED_ATTACHMENT_MIMES.has(att.mimeType)) {
          throw new CrmLeadError(400, 'UNSUPPORTED_ATTACHMENT_TYPE');
        }
        if (!Number.isSafeInteger(att.sizeBytes) || att.sizeBytes <= 0 || att.sizeBytes > MAX_ATTACHMENT_BYTES) {
          throw new CrmLeadError(400, 'ATTACHMENT_SIZE_OUT_OF_RANGE');
        }
        attachments.push({
          id: att.id ?? `att-${crypto.randomBytes(4).toString('hex')}`,
          filename: att.filename.trim() || 'attachment',
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          source: input.source,
          ...(att.audioUrl ? { audioUrl: att.audioUrl } : {}),
        });
      }
      const provenance: Record<string, FieldProvenance> = {};
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries({
        contactName: input.contactName,
        phone: input.phone,
        terminalCompany: input.terminalCompany,
        callerCompany: input.callerCompany,
        requirementSummary: input.requirementSummary,
        modelInterest: input.modelInterest,
      })) {
        if (typeof v === 'string' && v.trim()) {
          fields[k] = v.trim();
          provenance[k] = input.source;
        }
      }
      return { fields, fieldProvenance: provenance, attachments };
    },

    async createLead(actor, input) {
      const productLine = input.productLine ?? actor.productLines[0];
      requireLeadAction(actor, 'lead.create', productLine);

      const phoneRaw = input.phone?.trim() || null;
      const phoneNormalized = normalizePhone(phoneRaw);
      const terminalCompany = (input.terminalCompany ?? '').trim();
      const callerCompany = (input.callerCompany ?? '').trim();

      const dedup = await this.dedupFourSources(actor, { phone: phoneRaw, companyName: terminalCompany });
      if (dedup.isDuplicate && dedup.duplicateLeadId) {
        const { lead } = await this.getLead(actor, dedup.duplicateLeadId);
        return { created: false, duplicate: true, lead, dedup };
      }

      // Collect existing-customer matches for terminal & caller separately for proxy-owner routing
      const searchExisting = async (company: string): Promise<ExternalDedupRecord[]> => {
        if (isPlaceholderValue(company)) return [];
        const all: ExternalDedupRecord[] = [];
        for (const adapter of [adapters.erpOrderSource, adapters.legacyCrmAdapter, adapters.businessLedger]) {
          if (!adapter) continue;
          const hits = await adapter.search({ phoneNormalized: null, companyName: company });
          all.push(...hits.filter(h => h.companyName === company));
        }
        return all;
      };
      const [terminalMatches, callerMatches] = await Promise.all([
        searchExisting(terminalCompany),
        searchExisting(callerCompany),
      ]);

      const route = await resolveRoute(actor, input, dedup, terminalMatches, callerMatches);
      const score = scoreLead({
        companyScale: input.companyScale,
        modelInterest: input.modelInterest,
        urgency: input.urgency,
        isExistingCustomer: terminalMatches.length > 0 || callerMatches.length > 0,
        existingOrderCount: terminalMatches.reduce((sum, m) => sum + (m.orderCount ?? 1), 0),
      });

      const current = now();
      const eventKey = input.eventKey?.trim() || `create:${crypto.randomUUID()}`;

      return executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);

        for (let attempt = 0; attempt < 5; attempt++) {
          const leadCode = adapters.generateLeadCode
            ? adapters.generateLeadCode(attempt)
            : defaultLeadCode(current);

          // Step 1: insert with ON CONFLICT (lead_code) DO NOTHING? If phone also has unique constraint,
          // use ON CONFLICT DO NOTHING and then inspect which unique key collided!
          const inserted = await tx.query(
            `INSERT INTO crm_leads (
              lead_code, phone_raw, phone_normalized, contact_name,
              terminal_company, terminal_company_verified, terminal_registry_status,
              caller_company, is_channel_proxy, specifies_brand_or_model,
              requirement_summary, model_interest, source_channel, field_provenance,
              score_grade, score_value, score_factors,
              region_code, department_id, team_id, product_line,
              status, stage, owner_id, leader_id, route_reason, route_conflict,
              next_action, next_action_at, attachments, version, created_by, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4,
              $5, $6, $7,
              $8, $9, $10,
              $11, $12, $13, $14::jsonb,
              $15, $16, $17::jsonb,
              $18, $19, $20, $21,
              'pending_triage', 'to_call', $22, $23, $24, $25,
              $26, $27, $28::jsonb, 1, $29, $30, $30
            )
            ON CONFLICT DO NOTHING
            RETURNING *`,
            [
              leadCode,
              phoneRaw,
              phoneNormalized,
              (input.contactName ?? '').trim(),
              terminalCompany,
              Boolean(input.terminalCompanyVerified),
              input.terminalCompanyVerified ? 'verified' : 'unverified',
              callerCompany,
              Boolean(input.isChannelProxy),
              Boolean(input.specifiesBrandOrModel),
              (input.requirementSummary ?? '').trim(),
              (input.modelInterest ?? '').trim(),
              route.sourceChannel,
              JSON.stringify(input.fieldProvenance ?? {}),
              score.grade,
              score.score,
              JSON.stringify(score.factors),
              route.regionCode,
              route.departmentId,
              route.teamId,
              productLine,
              userId(route.ownerId),
              route.leaderId ? userId(route.leaderId) : null,
              route.routeReason,
              route.routeConflict,
              (input.nextAction ?? '').trim(),
              input.nextActionAt ?? null,
              JSON.stringify(input.attachments ?? []),
              userId(actor.id),
              current.toISOString(),
            ],
          );

          if (inserted.length > 0) {
            const lead = mapLeadRow(inserted[0], current, holidays);
            await appendEvent(tx, {
              leadId: lead.id,
              eventKey,
              kind: 'create',
              recordingId: input.recordingId ?? null,
              actor,
              delta: { leadCode: lead.leadCode, sourceChannel: lead.sourceChannel, routeReason: lead.routeReason },
            });
            return { created: true, duplicate: false, lead, dedup };
          }

          // Conflict happened: check if it was phone_normalized (dedup branch) vs lead_code (retry with new code)
          if (phoneNormalized) {
            const scope = buildLeadScopeWhere(actor, 2);
            const existingByPhone = await tx.query(
              `SELECT * FROM crm_leads WHERE phone_normalized = $1 AND ${scope.sql}`,
              [phoneNormalized, ...scope.params],
            );
            if (existingByPhone.length > 0) {
              const existingLead = mapLeadRow(existingByPhone[0], current, holidays);
              requireRecordAccess(actor, {
                ownerId: existingLead.ownerId,
                department: existingLead.departmentId,
                team: existingLead.teamId,
                region: existingLead.regionCode,
                productLine: existingLead.productLine,
              });
              return {
                created: false,
                duplicate: true,
                lead: existingLead,
                dedup: {
                  ...dedup,
                  isDuplicate: true,
                  canCreateNew: false,
                  duplicateLeadId: existingLead.id,
                  duplicateOwnerId: existingLead.ownerId,
                },
              };
            }
            // Check if phone exists outside actor's scope -> deny cleanly without leaking!
            const anyPhone = await tx.query(
              'SELECT id FROM crm_leads WHERE phone_normalized = $1',
              [phoneNormalized],
            );
            if (anyPhone.length > 0) {
              throw new CrmLeadError(409, 'PHONE_DUPLICATE_OUT_OF_SCOPE');
            }
          }
          // Otherwise lead_code collided -> retry next attempt!
        }

        throw new CrmLeadError(409, 'LEAD_CODE_COLLISION');
      });
    },

    async callbackMerge(actor, input) {
      requireLeadAction(actor, 'lead.callback_merge');
      const normalized = normalizePhone(input.phone);
      if (!normalized) throw new CrmLeadError(400, 'INVALID_PHONE');
      if (!input.eventKey.trim()) throw new CrmLeadError(400, 'INVALID_EVENT_KEY');

      return withLeadLock(input.leadId, () => executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        const lead = await findScopedLeadForUpdate(tx, actor, input.leadId);
        if (lead.phoneNormalized !== normalized) {
          throw new CrmLeadError(409, 'PHONE_MISMATCH');
        }

        const existingEvent = await findEventByKey(tx, input.eventKey);
        if (existingEvent) {
          return { merged: false, overWindow: false, idempotent: true, lead };
        }

        const callbackTime = input.callbackAt ? new Date(input.callbackAt) : now();
        const anchorTime = new Date(lead.createdAt);
        const elapsedMs = callbackTime.getTime() - anchorTime.getTime();
        if (elapsedMs > 24 * 60 * 60 * 1000) {
          return { merged: false, overWindow: true, idempotent: false, lead };
        }

        // External ticket read-before-write guard: if read fails, stop external write
        let syncStopped = false;
        let syncResult: Record<string, unknown> = { status: 'not_needed' };
        if (lead.externalTicketNo && adapters.externalTicketAdapter) {
          try {
            const ticket = await adapters.externalTicketAdapter.readTicket(lead.externalTicketNo);
            if (!ticket) {
              syncStopped = true;
              syncResult = { status: 'stopped', reason: 'external_read_not_found' };
            } else if (adapters.externalTicketAdapter.appendCallback && input.summary) {
              const res = await adapters.externalTicketAdapter.appendCallback({
                ticketNo: lead.externalTicketNo,
                summary: input.summary,
                preserveNotes: true,
              });
              syncResult = { status: res.ok ? 'synced' : 'failed' };
            } else {
              syncResult = { status: 'read_verified', ticketNo: ticket.ticketNo };
            }
          } catch (error) {
            syncStopped = true;
            syncResult = { status: 'stopped', reason: error instanceof Error ? error.message : 'read_failed' };
          }
        }

        // Manual value protection: ONLY fill empty or placeholder fields; NEVER overwrite verified company or ownerId!
        const nextTerminalCompany =
          !lead.terminalCompanyVerified && isPlaceholderValue(lead.terminalCompany) && input.terminalCompany?.trim()
            ? input.terminalCompany.trim()
            : lead.terminalCompany;
        const nextContactName =
          isPlaceholderValue(lead.contactName) && input.contactName?.trim()
            ? input.contactName.trim()
            : lead.contactName;
        const nextModelInterest =
          isPlaceholderValue(lead.modelInterest) && input.modelInterest?.trim()
            ? input.modelInterest.trim()
            : lead.modelInterest;
        const nextRequirement =
          isPlaceholderValue(lead.requirementSummary) && input.summary?.trim()
            ? input.summary.trim()
            : lead.requirementSummary;

        const updatedRows = await tx.query(
          `UPDATE crm_leads
           SET terminal_company = $1,
               contact_name = $2,
               model_interest = $3,
               requirement_summary = $4,
               version = version + 1,
               updated_at = $5
           WHERE id = $6 AND version = $7
           RETURNING *`,
          [
            nextTerminalCompany,
            nextContactName,
            nextModelInterest,
            nextRequirement,
            now().toISOString(),
            lead.id,
            lead.version,
          ],
        );
        if (!updatedRows.length) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        await appendEvent(tx, {
          leadId: lead.id,
          eventKey: input.eventKey,
          kind: 'callback_merge',
          recordingId: input.recordingId ?? null,
          actor,
          delta: {
            summary: input.summary ?? '',
            filledCompany: nextTerminalCompany !== lead.terminalCompany,
            preservedOwnerId: lead.ownerId,
          },
          syncResult,
        });

        return {
          merged: true,
          overWindow: false,
          idempotent: false,
          lead: mapLeadRow(updatedRows[0], now(), holidays),
          syncStopped,
        };
      }));
    },

    async marketConfirm(actor, input) {
      requireLeadAction(actor, 'lead.market_confirm');
      if (!input.eventKey.trim()) throw new CrmLeadError(400, 'INVALID_EVENT_KEY');

      const txResult = await withLeadLock(input.leadId, () => executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        const lead = await findScopedLeadForUpdate(tx, actor, input.leadId);
        requireLeadAction(actor, 'lead.market_confirm', lead.productLine);

        const existingEvent = await findEventByKey(tx, input.eventKey);
        if (existingEvent) {
          return { lead, idempotent: true, leaderId: lead.leaderId };
        }
        if (lead.status !== 'pending_triage') {
          throw new CrmLeadError(409, 'INVALID_STATUS_TRANSITION');
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }
        const leaderId = input.leaderId ? userId(input.leaderId) : (lead.leaderId ?? userId(actor.id));
        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'pending_dispatch',
               leader_id = $1,
               version = version + 1,
               updated_at = $2
           WHERE id = $3 AND version = $4
           RETURNING *`,
          [leaderId, now().toISOString(), lead.id, lead.version],
        );
        if (!updated.length) throw new CrmLeadError(409, 'VERSION_CONFLICT');
        const nextLead = mapLeadRow(updated[0], now(), holidays);
        await appendEvent(tx, {
          leadId: lead.id,
          eventKey: input.eventKey,
          kind: 'market_confirm',
          actor,
          delta: { fromStatus: 'pending_triage', toStatus: 'pending_dispatch', leaderId },
        });
        return { lead: nextLead, idempotent: false, leaderId };
      }));

      // Async external ticket writeback (temporarily assigned to leader)
      if (!txResult.idempotent && adapters.externalTicketAdapter) {
        try {
          const { ticketNo } = await adapters.externalTicketAdapter.createTicket({
            leadCode: txResult.lead.leadCode,
            leaderId: txResult.leaderId ?? txResult.lead.ownerId,
            terminalCompany: txResult.lead.terminalCompany,
            requirementSummary: txResult.lead.requirementSummary,
          });
          const backfilled = await executor.query(
            `UPDATE crm_leads
             SET external_ticket_no = $1, external_sync_status = 'synced', updated_at = $2
             WHERE id = $3
             RETURNING *`,
            [ticketNo, now().toISOString(), txResult.lead.id],
          );
          if (backfilled.length) {
            return { lead: mapLeadRow(backfilled[0], now(), holidays), idempotent: false };
          }
        } catch {
          await executor.query(
            `UPDATE crm_leads SET external_sync_status = 'failed', updated_at = $1 WHERE id = $2`,
            [now().toISOString(), txResult.lead.id],
          );
        }
      }

      return { lead: txResult.lead, idempotent: txResult.idempotent };
    },

    async marketArchive(actor, input) {
      requireLeadAction(actor, 'lead.market_confirm');
      if (!input.eventKey.trim()) throw new CrmLeadError(400, 'INVALID_EVENT_KEY');
      const reason = input.reason.trim();
      if (!reason) throw new CrmLeadError(400, 'ARCHIVE_REASON_REQUIRED');

      return withLeadLock(input.leadId, () => executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        const lead = await findScopedLeadForUpdate(tx, actor, input.leadId);
        requireLeadAction(actor, 'lead.market_confirm', lead.productLine);

        const existingEvent = await findEventByKey(tx, input.eventKey);
        if (existingEvent) return { lead, idempotent: true };
        if (lead.status !== 'pending_triage') {
          throw new CrmLeadError(409, 'INVALID_STATUS_TRANSITION');
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }
        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'archived',
               archived_reason = $1,
               version = version + 1,
               updated_at = $2
           WHERE id = $3 AND version = $4
           RETURNING *`,
          [reason, now().toISOString(), lead.id, lead.version],
        );
        if (!updated.length) throw new CrmLeadError(409, 'VERSION_CONFLICT');
        await appendEvent(tx, {
          leadId: lead.id,
          eventKey: input.eventKey,
          kind: 'market_archive',
          actor,
          delta: { reason, externalWrite: false },
          syncResult: { skipped: true },
        });
        return { lead: mapLeadRow(updated[0], now(), holidays), idempotent: false };
      }));
    },

    async leaderReassign(actor, input) {
      requireLeadAction(actor, 'lead.leader_reassign');
      if (!input.eventKey.trim()) throw new CrmLeadError(400, 'INVALID_EVENT_KEY');
      const targetOwnerId = userId(input.targetOwnerId);

      const result = await withLeadLock(input.leadId, () => executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        const lead = await findScopedLeadForUpdate(tx, actor, input.leadId);
        requireLeadAction(actor, 'lead.leader_reassign', lead.productLine);

        const existingEvent = await findEventByKey(tx, input.eventKey);
        if (existingEvent) {
          return {
            lead,
            idempotent: true,
            syncOk: lead.externalSyncStatus !== 'failed',
          };
        }
        if (lead.status !== 'pending_dispatch' && lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'INVALID_STATUS_TRANSITION');
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const resolvedTarget = await resolveTargetOwner(tx, targetOwnerId);
        if (resolvedTarget) {
          if (!resolvedTarget.productLines.includes(lead.productLine)) {
            throw new CrmDenied('PRODUCT_LINE_LOCKED');
          }
          if (!canAssignTargetOwner(actor, resolvedTarget)) {
            throw new CrmDenied('TARGET_OWNER_OUT_OF_SCOPE');
          }
        }

        const nextDepartmentId = resolvedTarget ? resolvedTarget.department : lead.departmentId;
        const nextTeamId = resolvedTarget ? resolvedTarget.team : lead.teamId;
        const nextRegionCode = resolvedTarget ? resolvedTarget.region : lead.regionCode;
        const orgChanged = nextDepartmentId !== lead.departmentId || nextTeamId !== lead.teamId;
        const nextLeaderId = resolvedTarget
          ? (resolvedTarget.leaderId ?? (
              !orgChanged
                ? lead.leaderId
                : (actor.department === nextDepartmentId && actor.team === nextTeamId && lead.leaderId === actor.id
                    ? lead.leaderId
                    : null)
            ))
          : lead.leaderId;

        let syncOk = true;
        let syncResult: Record<string, unknown> = { status: 'not_needed' };
        if (lead.externalTicketNo && adapters.externalTicketAdapter) {
          try {
            const res = await adapters.externalTicketAdapter.syncAssignee({
              ticketNo: lead.externalTicketNo,
              ownerId: targetOwnerId,
              followerId: input.followerId,
              preserveNotes: true,
            });
            syncOk = res.ok;
            syncResult = res.ok
              ? { status: 'synced', preserveNotes: true, ticketNo: lead.externalTicketNo }
              : { status: 'failed', error: res.error ?? 'sync_failed', retryable: true };
          } catch (error) {
            syncOk = false;
            syncResult = {
              status: 'failed',
              error: error instanceof Error ? error.message : 'sync_error',
              retryable: true,
            };
          }
        }

        const ts = now().toISOString();
        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'assigned',
               owner_id = $1,
               department_id = $6,
               team_id = $7,
               region_code = $8,
               leader_id = $9,
               assigned_at = COALESCE(assigned_at, $2),
               external_sync_status = $3,
               version = version + 1,
               updated_at = $2
           WHERE id = $4 AND version = $5
           RETURNING *`,
          [
            targetOwnerId,
            ts,
            lead.externalTicketNo ? (syncOk ? 'synced' : 'failed') : lead.externalSyncStatus,
            lead.id,
            lead.version,
            nextDepartmentId,
            nextTeamId,
            nextRegionCode,
            nextLeaderId,
          ],
        );
        if (!updated.length) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        await appendEvent(tx, {
          leadId: lead.id,
          eventKey: input.eventKey,
          kind: 'leader_reassign',
          actor,
          delta: {
            fromOwnerId: lead.ownerId,
            toOwnerId: targetOwnerId,
            fromDepartmentId: lead.departmentId,
            toDepartmentId: nextDepartmentId,
            fromTeamId: lead.teamId,
            toTeamId: nextTeamId,
            followerId: input.followerId ?? null,
            reason: input.reason ?? '',
            channel: input.channel ?? 'web',
          },
          syncResult,
        });

        return {
          lead: mapLeadRow(updated[0], now(), holidays),
          idempotent: false,
          syncOk,
        };
      }));

      if (!result.idempotent && adapters.imNotifier) {
        await adapters.imNotifier.notifyAssignee({
          leadId: result.lead.id,
          leadCode: result.lead.leadCode,
          recipientUserId: targetOwnerId,
          kind: 'assigned',
          message: `线索 ${result.lead.leadCode} 已分配给您，请及时跟进。`,
        });
      }

      return result;
    },

    async moveStage(actor, input) {
      requireLeadAction(actor, 'lead.stage_move');
      if (input.stage === 'converted') {
        throw new CrmLeadError(400, 'USE_CONVERT_ACTION');
      }

      return withLeadLock(input.leadId, () => executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        const lead = await findScopedLeadForUpdate(tx, actor, input.leadId);
        requireLeadAction(actor, 'lead.stage_move', lead.productLine);
        if (lead.status === 'archived' || lead.status === 'converted') {
          throw new CrmLeadError(409, 'LEAD_LOCKED');
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const nextAction = input.nextAction !== undefined ? input.nextAction.trim() : lead.nextAction;
        const missingPlanHint = !nextAction;
        const ts = now().toISOString();

        const updated = await tx.query(
          `UPDATE crm_leads
           SET stage = $1,
               next_action = $2,
               last_followup_at = $3,
               version = version + 1,
               updated_at = $3
           WHERE id = $4 AND version = $5
           RETURNING *`,
          [input.stage, nextAction, ts, lead.id, lead.version],
        );
        if (!updated.length) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        await appendEvent(tx, {
          leadId: lead.id,
          eventKey: `stage:${lead.id}:${lead.version}->${input.stage}`,
          kind: 'stage_move',
          actor,
          delta: { fromStage: lead.stage, toStage: input.stage, missingPlanHint },
        });

        return {
          lead: mapLeadRow(updated[0], now(), holidays),
          missingPlanHint,
        };
      }));
    },

    async convertToDeal(actor, input) {
      requireLeadAction(actor, 'lead.convert');
      if (!input.eventKey.trim()) throw new CrmLeadError(400, 'INVALID_EVENT_KEY');
      if (!adapters.dealConverter || !adapters.dealConverter.isReady()) {
        throw new CrmLeadError(503, 'CONVERSION_SERVICE_UNAVAILABLE');
      }

      return withLeadLock(input.leadId, () => executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        const lead = await findScopedLeadForUpdate(tx, actor, input.leadId);
        requireLeadAction(actor, 'lead.convert', lead.productLine);

        if (lead.convertedAccountId && lead.convertedDealId) {
          return {
            lead,
            accountId: lead.convertedAccountId,
            dealId: lead.convertedDealId,
            idempotent: true,
          };
        }
        if (lead.status === 'archived') {
          throw new CrmLeadError(409, 'LEAD_ARCHIVED');
        }
        if (lead.version !== input.version) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const eventRows = await tx.query(
          'SELECT * FROM crm_lead_events WHERE lead_id = $1 ORDER BY created_at ASC, id ASC',
          [lead.id],
        );
        const events = eventRows.map(r => mapEventRow(r, now()));

        // Enforce unique conversion via partial unique index uq_crm_lead_events_conversion
        const insertedEvent = await tx.query(
          `INSERT INTO crm_lead_events
            (lead_id, event_key, kind, actor_id, actor_role, delta, sync_result, created_at)
           VALUES ($1, $2, 'convert', $3, $4, '{}'::jsonb, '{}'::jsonb, $5)
           ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
           RETURNING id`,
          [lead.id, input.eventKey, userId(actor.id), actor.roles[0] ?? '', now().toISOString()],
        );

        if (!insertedEvent.length) {
          // Already converted concurrently
          return {
            lead,
            accountId: lead.convertedAccountId ?? '',
            dealId: lead.convertedDealId ?? '',
            idempotent: true,
          };
        }

        const { accountId, dealId } = await adapters.dealConverter!.convert({
          lead,
          events,
          actorId: actor.id,
        });

        const ts = now().toISOString();
        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'converted',
               stage = 'converted',
               converted_account_id = $1,
               converted_deal_id = $2,
               version = version + 1,
               updated_at = $3
           WHERE id = $4 AND version = $5
           RETURNING *`,
          [accountId, dealId, ts, lead.id, lead.version],
        );
        if (!updated.length) throw new CrmLeadError(409, 'VERSION_CONFLICT');

        await tx.query(
          'UPDATE crm_lead_events SET delta = $1::jsonb WHERE id = $2',
          [
            JSON.stringify({
              accountId,
              dealId,
              inheritedAttachments: lead.attachments.length,
              inheritedEvents: events.length,
            }),
            insertedEvent[0].id,
          ],
        );

        return {
          lead: mapLeadRow(updated[0], now(), holidays),
          accountId,
          dealId,
          idempotent: false,
        };
      }));
    },

    async getDrilldownSummary(actor) {
      requireLeadAction(actor, 'lead.drilldown');
      const leads = await this.listLeads(actor);
      const byRegion = new Map<string, DrilldownRow>();
      let totalOverdue48h = 0;

      for (const lead of leads) {
        let row = byRegion.get(lead.regionCode);
        if (!row) {
          row = {
            key: lead.regionCode,
            label: lead.regionCode,
            regionCode: lead.regionCode,
            total: 0,
            pendingTriage: 0,
            pendingDispatch: 0,
            assigned: 0,
            overdue48h: 0,
          };
          byRegion.set(lead.regionCode, row);
        }
        row.total += 1;
        if (lead.status === 'pending_triage') row.pendingTriage += 1;
        if (lead.status === 'pending_dispatch') row.pendingDispatch += 1;
        if (lead.status === 'assigned') row.assigned += 1;
        if (lead.overdue48h) {
          row.overdue48h += 1;
          totalOverdue48h += 1;
        }
      }

      return {
        rows: [...byRegion.values()].sort((a, b) => b.overdue48h - a.overdue48h || b.total - a.total),
        totalOverdue48h,
        conversionReady: Boolean(adapters.dealConverter?.isReady()),
      };
    },

    async sendOverdueReminder(actor, leadId) {
      requireLeadAction(actor, 'lead.remind');
      const { lead } = await this.getLead(actor, leadId);
      if (!lead.overdue48h) {
        return { sent: false, deduplicated: false, recipientUserId: lead.ownerId };
      }
      const dateStamp = now().toISOString().slice(0, 10);
      const eventKey = `overdue_48h_remind:${lead.id}:${dateStamp}`;

      const inserted = await executor.transaction(async tx => {
        await verifyLeadUniqueIndexes(tx);
        return appendEvent(tx, {
          leadId: lead.id,
          eventKey,
          kind: 'overdue_48h_remind',
          actor,
          delta: { recipientUserId: lead.ownerId, workingHours: lead.workingHoursSinceAssigned },
        });
      });

      if (!inserted) {
        return { sent: false, deduplicated: true, recipientUserId: lead.ownerId };
      }

      if (adapters.imNotifier) {
        await adapters.imNotifier.notifyAssignee({
          leadId: lead.id,
          leadCode: lead.leadCode,
          recipientUserId: lead.ownerId,
          kind: 'overdue_48h',
          message: `线索 ${lead.leadCode} 分配已满 48 工作小时未跟进，请及时处理。`,
        });
      }

      return { sent: true, deduplicated: false, recipientUserId: lead.ownerId };
    },
  };
}
