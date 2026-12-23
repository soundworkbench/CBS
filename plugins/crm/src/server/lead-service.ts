import {
  ALLOWED_STAGE_TRANSITIONS,
  LEAD_STAGES,
  LEAD_STATUSES,
  calculateWorkingHours,
  canTransitionStage,
  computeLeadScore,
  isLeadOverdue48h,
  isPlaceholderCompanyName,
  normalizePhone,
  type DedupCandidate,
  type DedupResult,
  type LeadEventRecord,
  type LeadGrade,
  type LeadIntakeModality,
  type LeadMetadataResponse,
  type LeadRecord,
  type LeadRegistryStatus,
  type LeadScoreFactor,
  type LeadStage,
  type LeadStatus,
} from '../shared/leads';
import type { CrmRole } from '../shared/roles';
import {
  CrmDenied,
  requireRecordAccess,
  requireWritable,
  userId,
  type CrmActor,
  type SalesRecordScope,
} from './access';
import {
  LeaderResolutionError,
  type LeadSqlAdapter,
  type LeadSqlClient,
  type OwnerScopeResolver,
  type SalesLeaderResolver,
} from './lead-db';

export class CrmLeadError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export interface RegistryCandidate {
  registeredName: string;
  entityType: 'enterprise' | 'university' | 'institution';
  operatingStatus: 'active' | 'revoked' | 'cancelled' | 'abnormal';
  creditCode?: string;
  region?: string;
}

export type RegistryLookup = (
  companyName: string,
  entityHint?: 'enterprise' | 'university' | 'institution',
) => Promise<RegistryCandidate[]>;

export interface ExternalDedupRecord {
  id: string;
  companyName: string;
  phoneNormalized: string | null;
  ownerId: string;
  department: string;
  team: string;
  region: string;
  productLine: string;
}

export interface FourSourceDedupProviders {
  accounts?: (query: { phoneNormalized: string | null; companyName?: string }) => Promise<ExternalDedupRecord[]>;
  pool?: (query: { phoneNormalized: string | null; companyName?: string }) => Promise<ExternalDedupRecord[]>;
  upstream?: (query: { phoneNormalized: string | null; companyName?: string }) => Promise<ExternalDedupRecord[]>;
}

export interface DealCreatorAdapter {
  isReady(): Promise<boolean>;
  createDeal(input: { lead: LeadRecord; actor: CrmActor }): Promise<{ ready: true; dealId: string } | { ready: false }>;
}

export interface LeadServiceDeps {
  sql: LeadSqlAdapter;
  leaderResolver: SalesLeaderResolver;
  ownerScopeResolver: OwnerScopeResolver;
  registryLookup?: RegistryLookup;
  dedupProviders?: FourSourceDedupProviders;
  dealCreator?: DealCreatorAdapter;
  holidays?: ReadonlySet<string>;
  now?: () => Date;
}

const ROUTE_ALLOWED_ROLES: readonly CrmRole[] = [
  'crm_admin',
  'crm_mgmt',
  'crm_dept_head',
  'crm_team_lead',
  'crm_marketing',
];

const MARKET_CONFIRM_ROLES: readonly CrmRole[] = [
  'crm_marketing',
  'crm_admin',
  'crm_mgmt',
  'crm_dept_head',
  'crm_team_lead',
];

const LEADER_REASSIGN_ROLES: readonly CrmRole[] = [
  'crm_admin',
  'crm_mgmt',
  'crm_dept_head',
  'crm_team_lead',
];

function asIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function asJsonArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function asJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

function mapLeadRow(row: Record<string, unknown>): LeadRecord {
  return {
    id: String(row.id),
    leadCode: String(row.lead_code),
    companyName: String(row.company_name),
    companyNameManual: Boolean(row.company_name_manual),
    contactName: row.contact_name === null || row.contact_name === undefined ? null : String(row.contact_name),
    phoneNormalized: row.phone_normalized === null || row.phone_normalized === undefined ? null : String(row.phone_normalized),
    sourceChannel: String(row.source_channel),
    intakeModality: String(row.intake_modality) as LeadIntakeModality,
    regionCode: String(row.region_code),
    productLine: String(row.product_line),
    department: String(row.department),
    team: String(row.team),
    leaderId: row.leader_id === null || row.leader_id === undefined ? null : String(row.leader_id),
    ownerId: String(row.owner_id),
    originalOwnerId: row.original_owner_id === null || row.original_owner_id === undefined ? null : String(row.original_owner_id),
    status: String(row.status) as LeadStatus,
    stage: String(row.stage) as LeadStage,
    score: Number(row.score ?? 0),
    grade: String(row.grade ?? 'C') as LeadGrade,
    scoreFactors: asJsonArray<LeadScoreFactor>(row.score_factors),
    registryStatus: String(row.registry_status ?? 'unverified') as LeadRegistryStatus,
    registryPayload: asJsonObject(row.registry_payload),
    intentSummary: row.intent_summary === null || row.intent_summary === undefined ? null : String(row.intent_summary),
    nextFollowupAt: asIso(row.next_followup_at),
    lowConfidenceFields: asJsonArray<string>(row.low_confidence_fields),
    proxyBrandSpecified: Boolean(row.proxy_brand_specified),
    archiveReason: row.archive_reason === null || row.archive_reason === undefined ? null : String(row.archive_reason),
    convertedDealId: row.converted_deal_id === null || row.converted_deal_id === undefined ? null : String(row.converted_deal_id),
    dispatchedAt: asIso(row.dispatched_at),
    firstResponseAt: asIso(row.first_response_at),
    version: Number(row.version ?? 1),
    createdBy: String(row.created_by),
    createdAt: asIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: asIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

function mapEventRow(row: Record<string, unknown>): LeadEventRecord {
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    eventKey: String(row.event_key),
    recordingId: row.recording_id === null || row.recording_id === undefined ? null : String(row.recording_id),
    kind: String(row.kind) as LeadEventRecord['kind'],
    actorId: String(row.actor_id),
    payload: asJsonObject(row.payload),
    createdAt: asIso(row.created_at) ?? new Date(0).toISOString(),
  };
}

export function toRecordScope(lead: Pick<LeadRecord, 'ownerId' | 'department' | 'team' | 'regionCode' | 'productLine'>): SalesRecordScope {
  return {
    ownerId: lead.ownerId,
    department: lead.department,
    team: lead.team,
    region: lead.regionCode,
    productLine: lead.productLine,
  };
}

function canAccessRecord(actor: CrmActor, scope: SalesRecordScope): boolean {
  try {
    requireRecordAccess(actor, scope);
    return true;
  } catch {
    return false;
  }
}

function hasAnyRole(actor: CrmActor, allowed: readonly CrmRole[]): boolean {
  return actor.roles.some(role => allowed.includes(role));
}

function requireProductLine(actor: CrmActor, productLine: string): void {
  if (!productLine || !actor.productLines.includes(productLine)) {
    throw new CrmDenied('PRODUCT_LINE_LOCKED');
  }
}

function requireOwnerOrJurisdiction(actor: CrmActor, lead: LeadRecord, code: string): void {
  requireRecordAccess(actor, toRecordScope(lead));
  const isOwner = lead.ownerId === actor.id;
  const hasManagementJurisdiction = actor.roles.some(role => {
    if (role === 'crm_admin' || role === 'crm_mgmt') return true;
    if (role === 'crm_dept_head') return lead.department === actor.department;
    if (role === 'crm_team_lead') return lead.department === actor.department && lead.team === actor.team;
    return false;
  });
  if (!isOwner && !hasManagementJurisdiction) {
    throw new CrmDenied(code);
  }
}

function requireTargetInJurisdiction(
  actor: CrmActor,
  target: { roles: CrmRole[]; department: string; team: string; productLines: string[] },
  productLine: string,
): void {
  if (!target.productLines.includes(productLine)) {
    throw new CrmDenied('TARGET_PRODUCT_LINE_MISMATCH');
  }
  if (target.roles.every(role => role === 'crm_viewer')) {
    throw new CrmDenied('TARGET_READONLY_ROLE');
  }
  const ok = actor.roles.some(role => {
    if (role === 'crm_admin' || role === 'crm_mgmt') return true;
    if (role === 'crm_dept_head') return target.department === actor.department;
    if (role === 'crm_team_lead') return target.department === actor.department && target.team === actor.team;
    return false;
  });
  if (!ok) {
    throw new CrmDenied('TARGET_OUT_OF_JURISDICTION');
  }
}

/**
 * Builds parameterized SQL WHERE clause enforcing RBAC & product-line lock
 * directly in PostgreSQL to prevent IDOR.
 */
export function buildLeadScopeWhere(
  actor: CrmActor,
  alias: string,
  startIndex = 1,
  options?: { view?: 'mine' | 'managed' },
): { clause: string; params: unknown[]; nextIndex: number } {
  const prefix = alias ? alias + '.' : '';
  const params: unknown[] = [];
  let idx = startIndex;

  params.push(actor.productLines);
  const plParam = '$' + idx++;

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
        roleClauses.push(`${prefix}department = $${idx++}`);
        break;
      case 'crm_team_lead':
        params.push(actor.department, actor.team);
        roleClauses.push(`(${prefix}department = $${idx++} AND ${prefix}team = $${idx++})`);
        break;
      case 'crm_marketing':
      case 'crm_ops_channel':
        params.push(actor.region);
        roleClauses.push(`${prefix}region_code = $${idx++}`);
        break;
      default:
        params.push(actor.id);
        roleClauses.push(`${prefix}owner_id = $${idx++}::bigint`);
        break;
    }
  }

  const roleCondition = roleClauses.length ? `(${roleClauses.join(' OR ')})` : 'FALSE';
  const parts = [`${prefix}product_line = ANY(${plParam}::text[])`, roleCondition];

  if (options?.view === 'mine') {
    params.push(actor.id);
    parts.push(`${prefix}owner_id = $${idx++}::bigint`);
  }

  return {
    clause: parts.join(' AND '),
    params,
    nextIndex: idx,
  };
}

function hashAdvisoryKey(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

async function lockLeadById(tx: LeadSqlClient, leadId: string): Promise<LeadRecord> {
  const id = userId(leadId);
  const rows = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint FOR UPDATE', [id]);
  if (rows.length !== 1) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
  return mapLeadRow(rows[0]);
}

function generateLeadCode(seed: string): string {
  const clean = seed.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 16) || 'LEAD';
  const suffix = Math.abs(hashAdvisoryKey(seed + ':' + Date.now())).toString(36).toUpperCase().slice(0, 6);
  return `LD-${clean}-${suffix}`;
}

export interface AsrExtractInput {
  eventKey: string;
  recordingId: string;
  leadCode?: string;
  companyName: string;
  contactName?: string;
  phone?: string | null;
  intentSummary?: string;
  nextFollowupAt?: string | null;
  productLine: string;
  regionCode?: string;
  fieldConfidences?: Record<string, number>;
  transcript?: string;
}

export interface CallbackMergeInput {
  eventKey: string;
  recordingId?: string;
  leadId?: string;
  phone?: string;
  transcript: string;
  source?: string;
  extractedCompanyName?: string;
  intentAppend?: string;
  callbackAt?: string;
  reassignOwnerId?: string;
  reassignReason?: string;
}

export interface MultimodalCaptureInput {
  eventKey: string;
  leadId?: string;
  leadCode?: string;
  companyName: string;
  companyNameManual?: boolean;
  contactName?: string;
  phone?: string | null;
  sourceChannel?: string;
  productLine: string;
  regionCode?: string;
  intentSummary?: string;
  inputs: Array<{ kind: 'image' | 'text' | 'voice'; content: string; source?: string }>;
}

export interface RegistryVerifyInput {
  leadId: string;
  eventKey: string;
  entityHint?: 'enterprise' | 'university' | 'institution';
}

export interface FourSourceDedupInput {
  phone?: string | null;
  companyName?: string;
  productLine?: string;
}

export interface ExplainableScoreInput {
  leadId: string;
  eventKey: string;
  budgetSignal?: 'high' | 'medium' | 'low';
}

export interface ProxyOwnerRouteInput {
  leadId: string;
  eventKey: string;
  terminalCustomerOwnerId?: string;
  callerOwnerId?: string;
  proxyBrandSpecified?: boolean;
}

export interface MarketConfirmInput {
  leadId: string;
  eventKey: string;
  decision: 'confirm' | 'archive_non_inquiry';
  archiveReason?: string;
  leaderId?: string;
  preferredTeam?: string;
}

export interface LeaderReassignInput {
  leadId: string;
  eventKey: string;
  targetOwnerId: string;
  expectedVersion: number;
  reason: string;
}

export interface AnalyticsDrilldownInput {
  view?: 'mine' | 'managed';
  status?: LeadStatus;
  stage?: LeadStage;
  grade?: LeadGrade;
  productLine?: string;
  regionCode?: string;
  overdueOnly?: boolean;
}

export interface AdvanceStageInput {
  leadId: string;
  eventKey: string;
  targetStage: LeadStage;
  expectedVersion: number;
  note?: string;
}

export interface ConvertToDealInput {
  leadId: string;
  eventKey: string;
}

export function createLeadService(deps: LeadServiceDeps) {
  const nowFn = deps.now ?? (() => new Date());
  const holidays = deps.holidays ?? new Set<string>();

  async function findLeadByEventOrRecording(
    tx: LeadSqlClient,
    eventKey: string,
    recordingId?: string | null,
  ): Promise<LeadRecord | null> {
    const byKey = await tx.query<{ lead_id: unknown }>(
      'SELECT lead_id FROM crm_lead_events WHERE event_key = $1',
      [eventKey],
    );
    if (byKey.length === 1) {
      const rows = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint', [String(byKey[0].lead_id)]);
      return rows.length === 1 ? mapLeadRow(rows[0]) : null;
    }
    if (recordingId) {
      const byRec = await tx.query<{ lead_id: unknown }>(
        'SELECT lead_id FROM crm_lead_events WHERE recording_id = $1',
        [recordingId],
      );
      if (byRec.length === 1) {
        const rows = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint', [String(byRec[0].lead_id)]);
        return rows.length === 1 ? mapLeadRow(rows[0]) : null;
      }
    }
    return null;
  }

  return {
    getLeadMetadata(actor: CrmActor): LeadMetadataResponse {
      return {
        roles: [...actor.roles],
        productLines: [...actor.productLines],
        readOnly: actor.impersonating || actor.roles.every(r => r === 'crm_viewer'),
        statuses: LEAD_STATUSES,
        stages: LEAD_STAGES,
      };
    },

    async asrExtract(actor: CrmActor, input: AsrExtractInput) {
      requireWritable(actor);
      requireProductLine(actor, input.productLine);
      if (!input.eventKey?.trim() || !input.recordingId?.trim()) {
        throw new CrmLeadError(400, 'INVALID_IDEMPOTENCY_KEY');
      }

      const phoneNormalized = normalizePhone(input.phone);
      const lowConfidenceFields = Object.entries(input.fieldConfidences ?? {})
        .filter(([, score]) => typeof score === 'number' && score < 0.75)
        .map(([field]) => field);
      const regionCode = input.regionCode?.trim() || actor.region;
      const leadCode = input.leadCode?.trim() || generateLeadCode(input.recordingId);
      const companyName = input.companyName?.trim() || '待确认';

      return deps.sql.transaction(async tx => {
        const existingEventLead = await findLeadByEventOrRecording(tx, input.eventKey, input.recordingId);
        if (existingEventLead) {
          requireRecordAccess(actor, toRecordScope(existingEventLead));
          return { lead: existingEventLead, idempotent: true, lowConfidenceFields: existingEventLead.lowConfidenceFields };
        }

        let lead: LeadRecord | null = null;
        if (phoneNormalized) {
          const inserted = await tx.query(
            `INSERT INTO crm_leads (
              lead_code, company_name, company_name_manual, contact_name, phone_normalized,
              source_channel, intake_modality, region_code, product_line, department, team,
              owner_id, status, stage, low_confidence_fields, intent_summary, next_followup_at,
              created_by, created_at, updated_at
            ) VALUES (
              $1, $2, FALSE, $3, $4,
              'voice', 'voice', $5, $6, $7, $8,
              $9::bigint, 'pending_triage', 'new', $10::jsonb, $11, $12::timestamptz,
              $9::bigint, $13::timestamptz, $13::timestamptz
            )
            ON CONFLICT (phone_normalized) DO NOTHING
            RETURNING *`,
            [
              leadCode, companyName, input.contactName?.trim() ?? null, phoneNormalized,
              regionCode, input.productLine, actor.department, actor.team,
              actor.id, JSON.stringify(lowConfidenceFields), input.intentSummary?.trim() ?? null,
              input.nextFollowupAt ?? null, nowFn().toISOString(),
            ],
          );
          if (inserted.length === 1) {
            lead = mapLeadRow(inserted[0]);
          } else {
            const byPhone = await tx.query(
              'SELECT * FROM crm_leads WHERE phone_normalized = $1 FOR UPDATE',
              [phoneNormalized],
            );
            if (byPhone.length === 1) {
              const found = mapLeadRow(byPhone[0]);
              requireRecordAccess(actor, toRecordScope(found));
              lead = found;
            }
          }
        } else {
          const inserted = await tx.query(
            `INSERT INTO crm_leads (
              lead_code, company_name, company_name_manual, contact_name, phone_normalized,
              source_channel, intake_modality, region_code, product_line, department, team,
              owner_id, status, stage, low_confidence_fields, intent_summary, next_followup_at,
              created_by, created_at, updated_at
            ) VALUES (
              $1, $2, FALSE, $3, NULL,
              'voice', 'voice', $4, $5, $6, $7,
              $8::bigint, 'pending_triage', 'new', $9::jsonb, $10, $11::timestamptz,
              $8::bigint, $12::timestamptz, $12::timestamptz
            )
            ON CONFLICT (lead_code) DO NOTHING
            RETURNING *`,
            [
              leadCode, companyName, input.contactName?.trim() ?? null,
              regionCode, input.productLine, actor.department, actor.team,
              actor.id, JSON.stringify(lowConfidenceFields), input.intentSummary?.trim() ?? null,
              input.nextFollowupAt ?? null, nowFn().toISOString(),
            ],
          );
          if (inserted.length === 1) {
            lead = mapLeadRow(inserted[0]);
          } else {
            const byCode = await tx.query('SELECT * FROM crm_leads WHERE lead_code = $1', [leadCode]);
            if (byCode.length === 1) {
              const found = mapLeadRow(byCode[0]);
              requireRecordAccess(actor, toRecordScope(found));
              lead = found;
            }
          }
        }

        if (!lead) throw new CrmLeadError(409, 'LEAD_CONFLICT');

        const eventRows = await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, recording_id, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, $3, 'asr_extract', $4::bigint, $5::jsonb, $6::timestamptz)
           ON CONFLICT DO NOTHING
           RETURNING *`,
          [
            lead.id,
            input.eventKey,
            input.recordingId,
            actor.id,
            JSON.stringify({
              transcript: input.transcript ?? '',
              lowConfidenceFields,
              fieldConfidences: input.fieldConfidences ?? {},
            }),
            nowFn().toISOString(),
          ],
        );

        return {
          lead,
          idempotent: eventRows.length === 0,
          lowConfidenceFields,
        };
      });
    },

    async callbackMerge(actor: CrmActor, input: CallbackMergeInput) {
      requireWritable(actor);
      if (!input.eventKey?.trim() || !input.transcript?.trim()) {
        throw new CrmLeadError(400, 'INVALID_CALLBACK_INPUT');
      }

      const callbackTime = input.callbackAt ? new Date(input.callbackAt) : nowFn();
      const phoneNormalized = input.phone ? normalizePhone(input.phone) : null;

      return deps.sql.transaction(async tx => {
        const existingEventLead = await findLeadByEventOrRecording(tx, input.eventKey, input.recordingId ?? null);
        if (existingEventLead) {
          requireRecordAccess(actor, toRecordScope(existingEventLead));
          return { lead: existingEventLead, idempotent: true };
        }

        const lockKey = input.leadId ? `lead:${input.leadId}` : phoneNormalized ? `phone:${phoneNormalized}` : '';
        if (!lockKey) throw new CrmLeadError(400, 'LEAD_TARGET_REQUIRED');
        await tx.query('SELECT pg_advisory_xact_lock($1::integer)', [hashAdvisoryKey(lockKey)]);

        let lead: LeadRecord;
        if (input.leadId) {
          lead = await lockLeadById(tx, input.leadId);
        } else {
          const rows = await tx.query(
            'SELECT * FROM crm_leads WHERE phone_normalized = $1 FOR UPDATE',
            [phoneNormalized],
          );
          if (rows.length !== 1) throw new CrmLeadError(404, 'LEAD_NOT_FOUND');
          lead = mapLeadRow(rows[0]);
        }

        requireRecordAccess(actor, toRecordScope(lead));

        const anchorMs = Date.parse(lead.updatedAt || lead.createdAt);
        const diffMs = callbackTime.getTime() - anchorMs;
        if (diffMs > 24 * 3600_000) {
          throw new CrmLeadError(409, 'CALLBACK_WINDOW_EXPIRED');
        }

        // Preserve manual company name; only fill if NOT manual AND current name is a placeholder.
        const nextCompanyName = (!lead.companyNameManual &&
          isPlaceholderCompanyName(lead.companyName) &&
          input.extractedCompanyName &&
          !isPlaceholderCompanyName(input.extractedCompanyName))
          ? input.extractedCompanyName.trim()
          : lead.companyName;

        // Preserve owner unless explicit reassignOwnerId is requested AND authorized.
        let nextOwnerId = lead.ownerId;
        if (input.reassignOwnerId !== undefined) {
          if (!hasAnyRole(actor, LEADER_REASSIGN_ROLES)) {
            throw new CrmDenied('CALLBACK_REASSIGN_DENIED');
          }
          const targetId = userId(input.reassignOwnerId);
          const targetScope = await deps.ownerScopeResolver(targetId);
          if (!targetScope) throw new CrmDenied('TARGET_OWNER_INVALID');
          requireTargetInJurisdiction(actor, targetScope, lead.productLine);
          nextOwnerId = targetId;
        }

        const mergedIntent = [lead.intentSummary, input.intentAppend?.trim()]
          .filter(Boolean)
          .join('\n') || null;

        const updatedRows = await tx.query(
          `UPDATE crm_leads
           SET company_name = $1,
               owner_id = $2::bigint,
               intent_summary = $3,
               version = version + 1,
               updated_at = $4::timestamptz
           WHERE id = $5::bigint
           RETURNING *`,
          [nextCompanyName, nextOwnerId, mergedIntent, callbackTime.toISOString(), lead.id],
        );

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, recording_id, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, $3, 'callback_merge', $4::bigint, $5::jsonb, $6::timestamptz)
           ON CONFLICT DO NOTHING`,
          [
            lead.id,
            input.eventKey,
            input.recordingId ?? null,
            actor.id,
            JSON.stringify({
              transcript: input.transcript,
              source: input.source ?? 'voice_callback',
              preservedManualCompany: lead.companyNameManual,
              reassignedFrom: nextOwnerId !== lead.ownerId ? lead.ownerId : undefined,
              reassignedTo: nextOwnerId !== lead.ownerId ? nextOwnerId : undefined,
              reassignReason: input.reassignReason,
            }),
            callbackTime.toISOString(),
          ],
        );

        return { lead: mapLeadRow(updatedRows[0]), idempotent: false };
      });
    },

    async multimodalCapture(actor: CrmActor, input: MultimodalCaptureInput) {
      requireWritable(actor);
      requireProductLine(actor, input.productLine);
      if (!input.eventKey?.trim() || !Array.isArray(input.inputs) || input.inputs.length === 0) {
        throw new CrmLeadError(400, 'INVALID_MULTIMODAL_INPUT');
      }

      const kinds = new Set(input.inputs.map(item => item.kind));
      const modality: LeadIntakeModality = kinds.size > 1 ? 'mixed' : input.inputs[0].kind;
      const phoneNormalized = normalizePhone(input.phone);
      const regionCode = input.regionCode?.trim() || actor.region;
      const companyName = input.companyName?.trim() || '待确认';
      const leadCode = input.leadCode?.trim() || generateLeadCode(input.eventKey);
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const existingEventLead = await findLeadByEventOrRecording(tx, input.eventKey);
        if (existingEventLead) {
          requireRecordAccess(actor, toRecordScope(existingEventLead));
          return { lead: existingEventLead, idempotent: true };
        }

        let lead: LeadRecord;
        if (input.leadId) {
          const locked = await lockLeadById(tx, input.leadId);
          requireRecordAccess(actor, toRecordScope(locked));
          const updated = await tx.query(
            `UPDATE crm_leads
             SET intake_modality = $1,
                 intent_summary = COALESCE($2, intent_summary),
                 version = version + 1,
                 updated_at = $3::timestamptz
             WHERE id = $4::bigint
             RETURNING *`,
            [
              locked.intakeModality === modality ? modality : 'mixed',
              input.intentSummary?.trim() ?? null,
              nowIso,
              locked.id,
            ],
          );
          lead = mapLeadRow(updated[0]);
        } else {
          const conflictCol = phoneNormalized ? 'phone_normalized' : 'lead_code';
          const inserted = await tx.query(
            `INSERT INTO crm_leads (
              lead_code, company_name, company_name_manual, contact_name, phone_normalized,
              source_channel, intake_modality, region_code, product_line, department, team,
              owner_id, status, stage, intent_summary, created_by, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4, $5,
              $6, $7, $8, $9, $10, $11,
              $12::bigint, 'pending_triage', 'new', $13, $12::bigint, $14::timestamptz, $14::timestamptz
            )
            ON CONFLICT (${conflictCol}) DO NOTHING
            RETURNING *`,
            [
              leadCode, companyName, Boolean(input.companyNameManual), input.contactName?.trim() ?? null,
              phoneNormalized, input.sourceChannel?.trim() || 'multimodal', modality,
              regionCode, input.productLine, actor.department, actor.team,
              actor.id, input.intentSummary?.trim() ?? null, nowIso,
            ],
          );
          if (inserted.length === 1) {
            lead = mapLeadRow(inserted[0]);
          } else {
            const existing = phoneNormalized
              ? await tx.query('SELECT * FROM crm_leads WHERE phone_normalized = $1', [phoneNormalized])
              : await tx.query('SELECT * FROM crm_leads WHERE lead_code = $1', [leadCode]);
            if (existing.length !== 1) throw new CrmLeadError(409, 'LEAD_CONFLICT');
            lead = mapLeadRow(existing[0]);
            requireRecordAccess(actor, toRecordScope(lead));
          }
        }

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'multimodal_capture', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [lead.id, input.eventKey, actor.id, JSON.stringify({ modality, inputs: input.inputs }), nowIso],
        );

        return { lead, idempotent: false };
      });
    },

    async registryVerify(actor: CrmActor, input: RegistryVerifyInput) {
      requireWritable(actor);
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        // Hardline: FOR UPDATE + re-verify access & scope inside the write transaction.
        const lead = await lockLeadById(tx, input.leadId);
        requireRecordAccess(actor, toRecordScope(lead));

        if (isPlaceholderCompanyName(lead.companyName)) {
          const payload = { skipped: true, reason: 'placeholder_company_name', rawName: lead.companyName };
          const updated = await tx.query(
            `UPDATE crm_leads
             SET registry_status = 'skipped_placeholder',
                 registry_payload = $1::jsonb,
                 version = version + 1,
                 updated_at = $2::timestamptz
             WHERE id = $3::bigint
             RETURNING *`,
            [JSON.stringify(payload), nowIso, lead.id],
          );
          await tx.query(
            `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
             VALUES ($1::bigint, $2, 'registry_verify', $3::bigint, $4::jsonb, $5::timestamptz)
             ON CONFLICT (event_key) DO NOTHING`,
            [lead.id, input.eventKey, actor.id, JSON.stringify(payload), nowIso],
          );
          return { lead: mapLeadRow(updated[0]), skipped: true, isolated: false };
        }

        const candidates = deps.registryLookup
          ? await deps.registryLookup(lead.companyName, input.entityHint)
          : [];

        const distinctTypes = new Set(candidates.map(c => c.entityType));
        const hasMixedEntityTypes = distinctTypes.size > 1;
        const filtered = input.entityHint
          ? candidates.filter(c => c.entityType === input.entityHint)
          : candidates;

        let registryStatus: LeadRegistryStatus = 'mismatch';
        let isolated = false;
        let payload: Record<string, unknown>;

        if (hasMixedEntityTypes && !input.entityHint) {
          // Isolate same-name enterprise and university — never merge them.
          isolated = true;
          registryStatus = 'mismatch';
          payload = {
            isolated: true,
            reason: 'same_name_entity_type_isolation',
            entityTypes: [...distinctTypes],
            isolatedCandidates: candidates.map(c => ({
              registeredName: c.registeredName,
              entityType: c.entityType,
              operatingStatus: c.operatingStatus,
              creditCode: c.creditCode,
            })),
          };
        } else if (filtered.length === 1) {
          const match = filtered[0];
          const nameMatches = match.registeredName.normalize('NFKC').trim() === lead.companyName.normalize('NFKC').trim();
          const active = match.operatingStatus === 'active';
          registryStatus = nameMatches && active ? 'verified' : 'mismatch';
          payload = {
            isolated: false,
            matchedType: match.entityType,
            registeredName: match.registeredName,
            operatingStatus: match.operatingStatus,
            creditCode: match.creditCode,
            diffs: [
              ...(!nameMatches ? [{ field: 'companyName', local: lead.companyName, registered: match.registeredName }] : []),
              ...(!active ? [{ field: 'operatingStatus', local: 'active', registered: match.operatingStatus }] : []),
            ],
          };
        } else {
          registryStatus = 'mismatch';
          payload = {
            isolated: filtered.length > 1,
            reason: filtered.length === 0 ? 'registry_not_found' : 'multiple_candidates',
            candidateCount: filtered.length,
            isolatedCandidates: filtered,
          };
          isolated = filtered.length > 1;
        }

        const updated = await tx.query(
          `UPDATE crm_leads
           SET registry_status = $1,
               registry_payload = $2::jsonb,
               version = version + 1,
               updated_at = $3::timestamptz
           WHERE id = $4::bigint
           RETURNING *`,
          [registryStatus, JSON.stringify(payload), nowIso, lead.id],
        );

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'registry_verify', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [lead.id, input.eventKey, actor.id, JSON.stringify({ registryStatus, ...payload }), nowIso],
        );

        return { lead: mapLeadRow(updated[0]), skipped: false, isolated };
      });
    },

    async fourSourceDedup(actor: CrmActor, input: FourSourceDedupInput): Promise<DedupResult> {
      if (input.productLine) requireProductLine(actor, input.productLine);
      const phoneNormalized = normalizePhone(input.phone);
      const companyName = input.companyName?.trim() || '';
      const candidates: DedupCandidate[] = [];

      const pushEvaluated = (
        source: DedupCandidate['source'],
        record: ExternalDedupRecord,
      ) => {
        const phoneMatch = Boolean(phoneNormalized && record.phoneNormalized && record.phoneNormalized === phoneNormalized);
        const companyMatch = Boolean(
          companyName &&
          !isPlaceholderCompanyName(companyName) &&
          record.companyName.normalize('NFKC').trim().toLowerCase() === companyName.normalize('NFKC').trim().toLowerCase(),
        );
        if (!phoneMatch && !companyMatch) return;

        const matchType: DedupCandidate['matchType'] = phoneMatch
          ? 'phone'
          : (phoneNormalized && record.phoneNormalized && phoneNormalized !== record.phoneNormalized)
            ? 'company_diff_phone'
            : 'company';

        const inScope = canAccessRecord(actor, {
          ownerId: record.ownerId,
          department: record.department,
          team: record.team,
          region: record.region,
          productLine: record.productLine,
        });

        if (!inScope) {
          // Cross-scope masking: zero PII or business details leaked.
          candidates.push({
            source,
            matchType,
            inScope: false,
            masked: true,
            reason: matchType === 'phone'
              ? '存在跨范围重复联系方式（已脱敏）'
              : '存在跨范围同名主体（已脱敏）',
          });
          return;
        }

        candidates.push({
          source,
          matchType,
          inScope: true,
          masked: false,
          recordId: record.id,
          companyName: record.companyName,
          ownerId: record.ownerId,
          reason: matchType === 'phone'
            ? '手机号完全匹配'
            : matchType === 'company_diff_phone'
              ? '同公司不同有效手机号，允许新建线索'
              : '主体名称相似',
        });
      };

      // Source 1: crm_leads (only valid phone triggers phone dedup; never match NULL phones)
      if (phoneNormalized || (companyName && !isPlaceholderCompanyName(companyName))) {
        const clauses: string[] = [];
        const params: unknown[] = [];
        if (phoneNormalized) {
          params.push(phoneNormalized);
          clauses.push(`phone_normalized = $${params.length}`);
        }
        if (companyName && !isPlaceholderCompanyName(companyName)) {
          params.push(companyName);
          clauses.push(`LOWER(company_name) = LOWER($${params.length})`);
        }
        const rows = await deps.sql.query(
          `SELECT id, company_name, phone_normalized, owner_id, department, team, region_code, product_line
           FROM crm_leads WHERE ${clauses.join(' OR ')}`,
          params,
        );
        for (const row of rows) {
          pushEvaluated('leads', {
            id: String(row.id),
            companyName: String(row.company_name),
            phoneNormalized: row.phone_normalized ? String(row.phone_normalized) : null,
            ownerId: String(row.owner_id),
            department: String(row.department),
            team: String(row.team),
            region: String(row.region_code),
            productLine: String(row.product_line),
          });
        }
      }

      // Sources 2-4: accounts, pool, upstream
      const query = { phoneNormalized, companyName: companyName || undefined };
      const externalSources: Array<['accounts' | 'pool' | 'upstream', typeof deps.dedupProviders extends undefined ? never : NonNullable<FourSourceDedupProviders['accounts']> | undefined]> = [
        ['accounts', deps.dedupProviders?.accounts],
        ['pool', deps.dedupProviders?.pool],
        ['upstream', deps.dedupProviders?.upstream],
      ];
      for (const [sourceName, provider] of externalSources) {
        if (!provider) continue;
        const rows = await provider(query);
        for (const row of rows) pushEvaluated(sourceName, row);
      }

      const hasHardDuplicate = candidates.some(c => c.matchType === 'phone');
      const hasSameCompanyDiffPhone = !hasHardDuplicate && candidates.some(c => c.matchType === 'company_diff_phone');

      return {
        phoneNormalized,
        hasHardDuplicate,
        suggestion: hasHardDuplicate
          ? 'duplicate_phone'
          : hasSameCompanyDiffPhone
            ? 'create_new_same_company_diff_phone'
            : 'create_new',
        candidates,
      };
    },

    async explainableScore(actor: CrmActor, input: ExplainableScoreInput) {
      requireWritable(actor);
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const lead = await lockLeadById(tx, input.leadId);
        requireRecordAccess(actor, toRecordScope(lead));

        const result = computeLeadScore({
          phoneNormalized: lead.phoneNormalized,
          registryStatus: lead.registryStatus,
          sourceChannel: lead.sourceChannel,
          intakeModality: lead.intakeModality,
          intentSummary: lead.intentSummary,
          proxyBrandSpecified: lead.proxyBrandSpecified,
          lowConfidenceFields: lead.lowConfidenceFields,
          budgetSignal: input.budgetSignal,
        });

        const updated = await tx.query(
          `UPDATE crm_leads
           SET score = $1,
               grade = $2,
               score_factors = $3::jsonb,
               version = version + 1,
               updated_at = $4::timestamptz
           WHERE id = $5::bigint
           RETURNING *`,
          [result.score, result.grade, JSON.stringify(result.factors), nowIso, lead.id],
        );

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'score', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [lead.id, input.eventKey, actor.id, JSON.stringify(result), nowIso],
        );

        return { lead: mapLeadRow(updated[0]), score: result };
      });
    },

    async proxyOwnerRoute(actor: CrmActor, input: ProxyOwnerRouteInput) {
      requireWritable(actor);
      // Hardline: crm_sales / crm_viewer / non-routing roles are strictly forbidden from calling route.
      if (!hasAnyRole(actor, ROUTE_ALLOWED_ROLES)) {
        throw new CrmDenied('ROUTE_ROLE_DENIED');
      }
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const lead = await lockLeadById(tx, input.leadId);
        requireRecordAccess(actor, toRecordScope(lead));

        // Hardline: route is ONLY allowed in pending_triage / pending_dispatch.
        // Never allow route to overwrite owner_id or cross-team reassign an assigned/converted lead!
        if (lead.status !== 'pending_triage' && lead.status !== 'pending_dispatch') {
          throw new CrmLeadError(403, 'ROUTE_ALREADY_ASSIGNED');
        }

        let targetOwnerId: string | null = null;
        let routeReason = 'unmatched';

        // Priority 1: Terminal existing customer owner
        if (input.terminalCustomerOwnerId) {
          targetOwnerId = userId(input.terminalCustomerOwnerId);
          routeReason = 'terminal_customer_owner';
        } else if (input.callerOwnerId) {
          // Priority 2: Caller existing owner
          targetOwnerId = userId(input.callerOwnerId);
          routeReason = 'caller_owner';
        } else {
          // Priority 3: Routing matrix from crm_routing_rules
          const rules = await tx.query<{ code: string; conditions: unknown; target: unknown }>(
            `SELECT code, conditions, target FROM crm_routing_rules
             WHERE enabled = TRUE
             ORDER BY priority ASC, id ASC`,
          );
          for (const rule of rules) {
            const cond = asJsonObject(rule.conditions);
            const target = asJsonObject(rule.target);
            const regionOk = !cond.region || cond.region === lead.regionCode;
            const plOk = !cond.productLine || cond.productLine === lead.productLine;
            const sourceOk = !cond.sourceChannel || cond.sourceChannel === lead.sourceChannel;
            if (regionOk && plOk && sourceOk && target.ownerId !== undefined) {
              targetOwnerId = userId(target.ownerId);
              routeReason = 'routing_matrix:' + String(rule.code);
              break;
            }
          }
        }

        if (!targetOwnerId) {
          throw new CrmLeadError(422, 'ROUTE_TARGET_NOT_FOUND');
        }

        const targetScope = await deps.ownerScopeResolver(targetOwnerId);
        if (!targetScope || !targetScope.productLines.includes(lead.productLine)) {
          throw new CrmDenied('ROUTE_TARGET_SCOPE_INVALID');
        }
        // Prevent cross-team hijack by team_lead / dept_head; marketing must stay in same region & product line.
        const scopeOk = actor.roles.some(role => {
          if (role === 'crm_admin' || role === 'crm_mgmt') return true;
          if (role === 'crm_dept_head') return targetScope.department === actor.department;
          if (role === 'crm_team_lead') return targetScope.department === actor.department && targetScope.team === actor.team;
          if (role === 'crm_marketing') return targetScope.region === actor.region;
          return false;
        });
        if (!scopeOk) {
          throw new CrmDenied('ROUTE_CROSS_TEAM_DENIED');
        }

        const proxyBrand = input.proxyBrandSpecified === true || lead.proxyBrandSpecified;
        const nextSourceChannel = proxyBrand ? '客户介绍' : lead.sourceChannel;
        const originalOwnerId = lead.originalOwnerId ?? (targetOwnerId !== lead.ownerId ? lead.ownerId : null);

        const updated = await tx.query(
          `UPDATE crm_leads
           SET owner_id = $1::bigint,
               original_owner_id = $2::bigint,
               source_channel = $3,
               proxy_brand_specified = $4,
               version = version + 1,
               updated_at = $5::timestamptz
           WHERE id = $6::bigint
           RETURNING *`,
          [targetOwnerId, originalOwnerId, nextSourceChannel, proxyBrand, nowIso, lead.id],
        );

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'route', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [
            lead.id,
            input.eventKey,
            actor.id,
            JSON.stringify({
              routeReason,
              fromOwnerId: lead.ownerId,
              toOwnerId: targetOwnerId,
              originalOwnerId,
              proxyBrandSpecified: proxyBrand,
              sourceChannel: nextSourceChannel,
            }),
            nowIso,
          ],
        );

        return { lead: mapLeadRow(updated[0]), routeReason };
      });
    },

    async marketConfirm(actor: CrmActor, input: MarketConfirmInput) {
      requireWritable(actor);
      if (!hasAnyRole(actor, MARKET_CONFIRM_ROLES)) {
        throw new CrmDenied('MARKET_CONFIRM_ROLE_DENIED');
      }
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const existingEventLead = await findLeadByEventOrRecording(tx, input.eventKey);
        if (existingEventLead && existingEventLead.id === userId(input.leadId)) {
          requireRecordAccess(actor, toRecordScope(existingEventLead));
          return { lead: existingEventLead, idempotent: true };
        }

        const lead = await lockLeadById(tx, input.leadId);
        requireRecordAccess(actor, toRecordScope(lead));

        if (lead.status !== 'pending_triage') {
          throw new CrmLeadError(409, 'INVALID_STATUS_FOR_MARKET_CONFIRM');
        }

        if (input.decision === 'archive_non_inquiry') {
          const reason = input.archiveReason?.trim();
          if (!reason) throw new CrmLeadError(400, 'ARCHIVE_REASON_REQUIRED');

          const updated = await tx.query(
            `UPDATE crm_leads
             SET status = 'archived_non_inquiry',
                 stage = 'archived',
                 archive_reason = $1,
                 version = version + 1,
                 updated_at = $2::timestamptz
             WHERE id = $3::bigint
             RETURNING *`,
            [reason, nowIso, lead.id],
          );

          await tx.query(
            `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
             VALUES ($1::bigint, $2, 'archive', $3::bigint, $4::jsonb, $5::timestamptz)
             ON CONFLICT (event_key) DO NOTHING`,
            [lead.id, input.eventKey, actor.id, JSON.stringify({ decision: 'archive_non_inquiry', archiveReason: reason }), nowIso],
          );

          return { lead: mapLeadRow(updated[0]), idempotent: false };
        }

        // Confirm inquiry -> resolve real sales leader from DB (never marketing actor / never marketing dept).
        let resolved;
        try {
          resolved = await deps.leaderResolver({
            region: lead.regionCode,
            productLine: lead.productLine,
            excludeUserId: actor.id,
            preferredTeam: input.preferredTeam,
            explicitLeaderId: input.leaderId,
          });
        } catch (error) {
          if (error instanceof LeaderResolutionError) {
            throw new CrmLeadError(error.status, error.code, error.message);
          }
          throw error;
        }

        if (resolved.leaderId === actor.id) {
          throw new CrmLeadError(422, 'LEADER_SELF_DISPATCH_FORBIDDEN');
        }
        if (resolved.region !== lead.regionCode) {
          throw new CrmLeadError(422, 'LEADER_SCOPE_INVALID');
        }

        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'pending_dispatch',
               stage = 'verified',
               department = $1,
               team = $2,
               leader_id = $3::bigint,
               version = version + 1,
               updated_at = $4::timestamptz
           WHERE id = $5::bigint
           RETURNING *`,
          [resolved.department, resolved.team, resolved.leaderId, nowIso, lead.id],
        );

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'market_confirm', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [
            lead.id,
            input.eventKey,
            actor.id,
            JSON.stringify({
              decision: 'confirm',
              leaderId: resolved.leaderId,
              department: resolved.department,
              team: resolved.team,
            }),
            nowIso,
          ],
        );

        return { lead: mapLeadRow(updated[0]), idempotent: false };
      });
    },

    async leaderReassign(actor: CrmActor, input: LeaderReassignInput) {
      requireWritable(actor);
      if (!hasAnyRole(actor, LEADER_REASSIGN_ROLES)) {
        throw new CrmDenied('REASSIGN_ROLE_DENIED');
      }
      if (!input.eventKey?.trim() || !input.reason?.trim()) {
        throw new CrmLeadError(400, 'INVALID_REASSIGN_INPUT');
      }
      const targetOwnerId = userId(input.targetOwnerId);
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const existingEventLead = await findLeadByEventOrRecording(tx, input.eventKey);
        if (existingEventLead && existingEventLead.id === userId(input.leadId)) {
          requireRecordAccess(actor, toRecordScope(existingEventLead));
          return { lead: existingEventLead, idempotent: true };
        }

        const lead = await lockLeadById(tx, input.leadId);
        requireRecordAccess(actor, toRecordScope(lead));

        if (lead.status !== 'pending_dispatch' && lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'INVALID_STATUS_FOR_REASSIGN');
        }
        if (lead.version !== input.expectedVersion) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const targetScope = await deps.ownerScopeResolver(targetOwnerId);
        if (!targetScope) throw new CrmDenied('TARGET_OWNER_INVALID');
        requireTargetInJurisdiction(actor, targetScope, lead.productLine);

        const nextStage: LeadStage = lead.stage === 'new' || lead.stage === 'verified' ? 'dispatched' : lead.stage;

        const updated = await tx.query(
          `UPDATE crm_leads
           SET owner_id = $1::bigint,
               department = $2,
               team = $3,
               status = 'assigned',
               stage = $4,
               dispatched_at = COALESCE(dispatched_at, $5::timestamptz),
               version = version + 1,
               updated_at = $5::timestamptz
           WHERE id = $6::bigint AND version = $7
           RETURNING *`,
          [targetOwnerId, targetScope.department, targetScope.team, nextStage, nowIso, lead.id, input.expectedVersion],
        );
        if (updated.length !== 1) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'leader_reassign', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [
            lead.id,
            input.eventKey,
            actor.id,
            JSON.stringify({
              fromOwnerId: lead.ownerId,
              toOwnerId: targetOwnerId,
              reason: input.reason.trim(),
              fromVersion: lead.version,
              toVersion: lead.version + 1,
            }),
            nowIso,
          ],
        );

        return { lead: mapLeadRow(updated[0]), idempotent: false };
      });
    },

    async analyticsDrilldown(actor: CrmActor, input: AnalyticsDrilldownInput = {}) {
      const scope = buildLeadScopeWhere(actor, 'l', 1, { view: input.view });
      const clauses = [scope.clause];
      const params = [...scope.params];
      let idx = scope.nextIndex;
      let hasFilters = false;

      if (input.status) {
        params.push(input.status);
        clauses.push(`l.status = $${idx++}`);
        hasFilters = true;
      }
      if (input.stage) {
        params.push(input.stage);
        clauses.push(`l.stage = $${idx++}`);
        hasFilters = true;
      }
      if (input.grade) {
        params.push(input.grade);
        clauses.push(`l.grade = $${idx++}`);
        hasFilters = true;
      }
      if (input.productLine) {
        requireProductLine(actor, input.productLine);
        params.push(input.productLine);
        clauses.push(`l.product_line = $${idx++}`);
        hasFilters = true;
      }
      if (input.regionCode) {
        params.push(input.regionCode);
        clauses.push(`l.region_code = $${idx++}`);
        hasFilters = true;
      }
      if (input.overdueOnly) hasFilters = true;

      const rows = await deps.sql.query(
        `SELECT l.* FROM crm_leads l WHERE ${clauses.join(' AND ')} ORDER BY l.updated_at DESC, l.id DESC`,
        params,
      );

      const now = nowFn();
      const enriched = rows.map(row => {
        const lead = mapLeadRow(row);
        const workingHoursSinceDispatch = lead.dispatchedAt
          ? calculateWorkingHours(lead.dispatchedAt, lead.firstResponseAt ?? now, holidays)
          : 0;
        const overdue48h = lead.status === 'assigned' &&
          isLeadOverdue48h(lead.dispatchedAt, lead.firstResponseAt, now, holidays);
        return { ...lead, workingHoursSinceDispatch, overdue48h };
      });

      const byStatus: Record<string, number> = {};
      const byStage: Record<string, number> = {};
      const byGrade: Record<string, number> = {};
      let overdue48hCount = 0;

      for (const item of enriched) {
        byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
        byStage[item.stage] = (byStage[item.stage] ?? 0) + 1;
        byGrade[item.grade] = (byGrade[item.grade] ?? 0) + 1;
        if (item.overdue48h) overdue48hCount++;
      }

      const items = input.overdueOnly ? enriched.filter(item => item.overdue48h) : enriched;
      const total = items.length;
      const emptyKind = total === 0 ? (hasFilters ? 'filtered_empty' : 'no_data') : null;

      return {
        summary: {
          total: enriched.length,
          byStatus,
          byStage,
          byGrade,
          overdue48hCount,
        },
        items,
        total,
        hasFilters,
        emptyKind,
      };
    },

    async getStageBoard(actor: CrmActor, input: { view?: 'mine' | 'managed' } = {}) {
      const scope = buildLeadScopeWhere(actor, 'l', 1, { view: input.view });
      const rows = await deps.sql.query(
        `SELECT l.* FROM crm_leads l WHERE ${scope.clause} ORDER BY l.updated_at DESC, l.id DESC`,
        scope.params,
      );
      const leads = rows.map(mapLeadRow);
      const columns = LEAD_STAGES.map(stage => {
        const items = leads.filter(item => item.stage === stage);
        return {
          stage,
          count: items.length,
          allowedNext: ALLOWED_STAGE_TRANSITIONS[stage],
          items,
        };
      });
      return { total: leads.length, columns };
    },

    async advanceStage(actor: CrmActor, input: AdvanceStageInput) {
      requireWritable(actor);
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const lead = await lockLeadById(tx, input.leadId);
        // Hardline: verify role & ownership/jurisdiction strictly.
        requireOwnerOrJurisdiction(actor, lead, 'STAGE_ADVANCE_DENIED');

        if (!canTransitionStage(lead.stage, input.targetStage)) {
          throw new CrmLeadError(400, 'INVALID_STAGE_TRANSITION');
        }
        if ((input.targetStage === 'contacted' || input.targetStage === 'qualified') && lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'LEAD_NOT_ASSIGNED');
        }
        if (input.targetStage === 'dispatched' && lead.status !== 'pending_dispatch' && lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'LEAD_NOT_READY_FOR_DISPATCH');
        }
        if (lead.version !== input.expectedVersion) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        const setFirstResponse = input.targetStage === 'contacted';
        const updated = await tx.query(
          `UPDATE crm_leads
           SET stage = $1,
               first_response_at = CASE WHEN $2 THEN COALESCE(first_response_at, $3::timestamptz) ELSE first_response_at END,
               version = version + 1,
               updated_at = $3::timestamptz
           WHERE id = $4::bigint AND version = $5
           RETURNING *`,
          [input.targetStage, setFirstResponse, nowIso, lead.id, input.expectedVersion],
        );
        if (updated.length !== 1) {
          throw new CrmLeadError(409, 'VERSION_CONFLICT');
        }

        await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'stage_advance', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (event_key) DO NOTHING`,
          [
            lead.id,
            input.eventKey,
            actor.id,
            JSON.stringify({
              fromStage: lead.stage,
              toStage: input.targetStage,
              note: input.note,
            }),
            nowIso,
          ],
        );

        return { lead: mapLeadRow(updated[0]) };
      });
    },

    async convertToDeal(actor: CrmActor, input: ConvertToDealInput) {
      requireWritable(actor);
      if (!deps.dealCreator || !(await deps.dealCreator.isReady())) {
        throw new CrmLeadError(503, 'DEAL_SERVICE_NOT_READY');
      }
      const nowIso = nowFn().toISOString();

      return deps.sql.transaction(async tx => {
        const lead = await lockLeadById(tx, input.leadId);
        requireOwnerOrJurisdiction(actor, lead, 'CONVERT_DEAL_DENIED');

        if (lead.status === 'converted' && lead.convertedDealId) {
          return { lead, dealId: lead.convertedDealId, idempotent: true };
        }
        if (lead.status !== 'assigned') {
          throw new CrmLeadError(409, 'LEAD_NOT_CONVERTIBLE');
        }

        const created = await deps.dealCreator!.createDeal({ lead, actor });
        if (!created.ready) {
          throw new CrmLeadError(503, 'DEAL_SERVICE_NOT_READY');
        }

        const eventInserted = await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload, created_at)
           VALUES ($1::bigint, $2, 'convert', $3::bigint, $4::jsonb, $5::timestamptz)
           ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
           RETURNING id`,
          [lead.id, input.eventKey, actor.id, JSON.stringify({ dealId: created.dealId }), nowIso],
        );

        if (eventInserted.length === 0) {
          const reloaded = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint', [lead.id]);
          const current = mapLeadRow(reloaded[0]);
          requireRecordAccess(actor, toRecordScope(current));
          return { lead: current, dealId: current.convertedDealId ?? created.dealId, idempotent: true };
        }

        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'converted',
               stage = 'converted',
               converted_deal_id = $1,
               version = version + 1,
               updated_at = $2::timestamptz
           WHERE id = $3::bigint
           RETURNING *`,
          [created.dealId, nowIso, lead.id],
        );

        return { lead: mapLeadRow(updated[0]), dealId: created.dealId, idempotent: false };
      });
    },

    async getLeadDetail(actor: CrmActor, leadId: string) {
      const id = userId(leadId);
      const scope = buildLeadScopeWhere(actor, 'l', 2);
      const rows = await deps.sql.query(
        `SELECT l.* FROM crm_leads l WHERE l.id = $1::bigint AND ${scope.clause}`,
        [id, ...scope.params],
      );
      if (rows.length !== 1) throw new CrmDenied('CRM_ACCESS_DENIED');
      const lead = mapLeadRow(rows[0]);
      const events = await deps.sql.query(
        'SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint ORDER BY created_at ASC, id ASC',
        [lead.id],
      );
      return { lead, events: events.map(mapEventRow) };
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
