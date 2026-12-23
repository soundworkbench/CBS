import crypto from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  computeExplainableScore,
  hasContactData,
  isLeadOverdue48h,
  isPlaceholderCompanyName,
  LEAD_STAGES,
  LEGAL_STAGE_TRANSITIONS,
  normalizePhone,
  type AnalyticsDrilldownResult,
  type DedupCandidate,
  type DedupSourceKind,
  type ExplainableScore,
  type FourSourceDedupResult,
  type LeadAttachmentRef,
  type LeadEmptyReason,
  type LeadEventRecord,
  type LeadRecord,
  type LeadRegistryStatus,
  type LeadScoreGrade,
  type LeadStage,
  type LeadViewMode,
  type ScoreFactor,
  type StageBoardResult,
} from '../shared/leads';
import {
  buildLeadScopeWhere,
  canAccessRecord,
  CrmDenied,
  CrmHttpError,
  requireCreateScope,
  requireRecordAccess,
  requireWritable,
  resolveLeaderForMarketConfirm,
  resolveVerifiedTargetOwner,
  userId,
  type CrmActor,
  type SalesRecordScope,
} from './access';

export interface SqlClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>;
  transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T>;
}

type RawSequelizeQuery = (
  sql: string,
  options: { transaction?: object; bind?: readonly unknown[] },
) => Promise<unknown>;

function extractRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) {
    return Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]);
  }
  if (result && typeof result === 'object' && 'rows' in result && Array.isArray((result as { rows: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

export function createSequelizeSqlClient(db: Database): SqlClient {
  const rawQuery = db.sequelize.query.bind(db.sequelize) as unknown as RawSequelizeQuery;
  const make = (transaction?: object): SqlClient => ({
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<T[]> {
      const options: { transaction?: object; bind?: readonly unknown[] } = {};
      if (transaction) options.transaction = transaction;
      if (params && params.length > 0) options.bind = params;
      return extractRows<T>(await rawQuery(sql, options));
    },
    transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
      if (transaction) return fn(make(transaction));
      return db.sequelize.transaction(tx => fn(make(tx)));
    },
  });
  return make();
}

export interface RegistryLookupResult {
  matched: boolean;
  officialName?: string;
  registrationStatus?: string;
  creditCode?: string;
  raw?: Record<string, unknown>;
}

export interface ExternalDedupRecord {
  id: string;
  companyName: string;
  phoneRaw?: string | null;
  status?: string;
  scope: SalesRecordScope;
}

export interface LeadServiceDeps {
  db: Database;
  sql?: SqlClient;
  registryLookup?: (companyName: string) => Promise<RegistryLookupResult | null>;
  dealCreator?: (lead: LeadRecord, actor: CrmActor, tx: SqlClient) => Promise<{ dealId: string }>;
  externalDedupSources?: {
    accounts?: () => Promise<ExternalDedupRecord[]>;
    pool?: () => Promise<ExternalDedupRecord[]>;
    upstream?: () => Promise<ExternalDedupRecord[]>;
  };
  now?: () => Date;
}

export interface CreateLeadInput {
  leadCode?: string;
  companyName: string;
  companyNameManual?: boolean;
  contactName?: string;
  phoneRaw?: string | null;
  sourceChannel?: string;
  isProxyPurchase?: boolean;
  specifiedBrand?: string | null;
  endCustomerName?: string | null;
  intentSummary?: string;
  nextFollowAt?: string | null;
  lowConfidenceFields?: string[];
  attachments?: LeadAttachmentRef[];
  regionCode: string;
  productLine: string;
  ownerId?: string | number | null;
  eventKey?: string;
  recordingId?: string | null;
}

export interface AsrExtractInput {
  recordingId: string;
  eventKey?: string;
  companyName: string;
  contactName?: string;
  phoneRaw?: string | null;
  intentSummary?: string;
  nextFollowAt?: string | null;
  fieldConfidences?: Record<string, number>;
  lowConfidenceFields?: string[];
  regionCode: string;
  productLine: string;
  ownerId?: string | number | null;
  isProxyPurchase?: boolean;
  specifiedBrand?: string | null;
  endCustomerName?: string | null;
}

export interface CallbackMergeInput {
  leadId?: string | number;
  recordingId?: string | null;
  eventKey: string;
  transcript: string;
  sourceLabel?: string;
  companyName?: string;
  contactName?: string;
  phoneRaw?: string | null;
  nextFollowAt?: string | null;
  regionCode: string;
  productLine: string;
  ownerId?: string | number | null;
}

export interface MultimodalCaptureInput {
  leadId?: string | number;
  eventKey?: string;
  companyName?: string;
  contactName?: string;
  phoneRaw?: string | null;
  intentSummary?: string;
  attachments: LeadAttachmentRef[];
  regionCode: string;
  productLine: string;
  ownerId?: string | number | null;
}

export interface RegistryVerifyInput {
  leadId: string | number;
  eventKey?: string;
}

export interface FourSourceDedupInput {
  companyName?: string;
  phoneRaw?: string | null;
}

export interface ExplainableScoreInput {
  leadId: string | number;
  eventKey?: string;
}

export interface ProxyOwnerRouteInput {
  leadId: string | number;
  eventKey?: string;
  endCustomerOwnerId?: string | number | null;
  callerOwnerId?: string | number | null;
  proxyFromOwnerId?: string | number | null;
  isProxyPurchase?: boolean;
  specifiedBrand?: string | null;
}

export interface MarketConfirmInput {
  leadId: string | number;
  eventKey?: string;
  leaderId?: string | number | null;
  sourceChannel?: string;
}

export interface LeaderReassignInput {
  leadId: string | number;
  targetOwnerId: string | number;
  reason: string;
  eventKey: string;
  expectedVersion?: number;
}

export interface ListLeadsInput {
  view?: LeadViewMode;
  stage?: LeadStage;
  grade?: LeadScoreGrade;
  sourceChannel?: string;
  search?: string;
  holidays?: readonly string[];
  limit?: number;
  offset?: number;
}

export interface AnalyticsDrilldownInput {
  view?: LeadViewMode;
  stage?: LeadStage;
  overdueOnly?: boolean;
  holidays?: readonly string[];
}

export interface AdvanceStageInput {
  leadId: string | number;
  targetStage: LeadStage;
  expectedVersion: number;
  eventKey?: string;
  reason?: string;
}

export interface ConvertToDealInput {
  leadId: string | number;
  eventKey?: string;
  expectedVersion?: number;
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

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

function toNullableIso(value: unknown): string | null {
  if (value == null) return null;
  return toIso(value);
}

function rowToLead(row: Record<string, unknown>): LeadRecord {
  return {
    id: String(row.id),
    leadCode: String(row.lead_code),
    companyName: String(row.company_name),
    companyNameManual: row.company_name_manual === true,
    contactName: String(row.contact_name ?? ''),
    phoneRaw: row.phone_raw != null ? String(row.phone_raw) : null,
    phoneNormalized: row.phone_normalized != null ? String(row.phone_normalized) : null,
    sourceChannel: String(row.source_channel ?? 'direct'),
    isProxyPurchase: row.is_proxy_purchase === true,
    specifiedBrand: row.specified_brand != null ? String(row.specified_brand) : null,
    endCustomerName: row.end_customer_name != null ? String(row.end_customer_name) : null,
    intentSummary: String(row.intent_summary ?? ''),
    nextFollowAt: toNullableIso(row.next_follow_at),
    lowConfidenceFields: parseJson<string[]>(row.low_confidence_fields, []),
    attachments: parseJson<LeadAttachmentRef[]>(row.attachments, []),
    registryStatus: String(row.registry_status ?? 'unverified') as LeadRegistryStatus,
    registrySnapshot: parseJson<Record<string, unknown>>(row.registry_snapshot, {}),
    scoreTotal: Number(row.score_total ?? 0),
    scoreGrade: String(row.score_grade ?? 'C') as LeadScoreGrade,
    scoreFactors: parseJson<ScoreFactor[]>(row.score_factors, []),
    status: String(row.status ?? 'triage') as LeadStage,
    regionCode: String(row.region_code),
    productLine: String(row.product_line),
    department: String(row.department),
    team: String(row.team),
    ownerId: String(row.owner_id),
    ownerManual: row.owner_manual === true,
    leaderId: row.leader_id != null ? String(row.leader_id) : null,
    proxyFromOwnerId: row.proxy_from_owner_id != null ? String(row.proxy_from_owner_id) : null,
    routeReason: String(row.route_reason ?? ''),
    convertedDealId: row.converted_deal_id != null ? String(row.converted_deal_id) : null,
    createdBy: String(row.created_by),
    version: Number(row.version ?? 1),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function rowToEvent(row: Record<string, unknown>): LeadEventRecord {
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    eventKey: String(row.event_key),
    kind: String(row.kind),
    recordingId: row.recording_id != null ? String(row.recording_id) : null,
    actorId: String(row.actor_id),
    payload: parseJson<Record<string, unknown>>(row.payload, {}),
    createdAt: toIso(row.created_at),
  };
}

function leadScopeOf(lead: LeadRecord): SalesRecordScope {
  return {
    ownerId: lead.ownerId,
    department: lead.department,
    team: lead.team,
    region: lead.regionCode,
    productLine: lead.productLine,
  };
}

function requireValidLeadId(raw: unknown): string {
  try {
    return userId(raw);
  } catch {
    throw new CrmHttpError(400, 'INVALID_LEAD_ID');
  }
}

function genKey(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function genLeadCode(): string {
  return `LD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

function resolveEffectiveSourceChannel(
  requested: string | undefined,
  isProxyPurchase: boolean,
  specifiedBrand: string | null | undefined,
): string {
  if (isProxyPurchase && typeof specifiedBrand === 'string' && specifiedBrand.trim().length > 0) {
    return '客户介绍';
  }
  const trimmed = requested?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'direct';
}

export function createLeadService(deps: LeadServiceDeps) {
  const { db } = deps;
  const sql = deps.sql ?? createSequelizeSqlClient(db);
  const now = () => (deps.now ? deps.now() : new Date());

  async function lockLeadById(tx: SqlClient, leadId: string): Promise<LeadRecord> {
    const rows = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint FOR UPDATE', [leadId]);
    if (rows.length === 0) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
    return rowToLead(rows[0]);
  }

  /**
   * Checks whether `eventKey` already exists. Enforces strict cross-lead isolation:
   * an `eventKey` bound to a different `lead_id` is rejected with 409.
   */
  async function findIdempotentEventForLead(
    tx: SqlClient,
    eventKey: string,
    leadId: string,
  ): Promise<LeadEventRecord | null> {
    const rows = await tx.query('SELECT * FROM crm_lead_events WHERE event_key = $1', [eventKey]);
    if (rows.length === 0) return null;
    const existing = rowToEvent(rows[0]);
    if (existing.leadId !== leadId) {
      throw new CrmHttpError(409, 'EVENT_KEY_CROSS_LEAD_CONFLICT');
    }
    return existing;
  }

  async function insertEventOnConflict(
    tx: SqlClient,
    params: {
      leadId: string;
      eventKey: string;
      kind: string;
      recordingId?: string | null;
      actorId: string;
      payload: Record<string, unknown>;
    },
  ): Promise<{ inserted: boolean; event: LeadEventRecord }> {
    const inserted = await tx.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, recording_id, actor_id, payload)
       VALUES ($1::bigint, $2, $3, $4, $5::bigint, $6::jsonb)
       ON CONFLICT (event_key) DO NOTHING
       RETURNING *`,
      [
        params.leadId,
        params.eventKey,
        params.kind,
        params.recordingId ?? null,
        params.actorId,
        JSON.stringify(params.payload),
      ],
    );
    if (inserted.length === 1) {
      return { inserted: true, event: rowToEvent(inserted[0]) };
    }
    const existing = await findIdempotentEventForLead(tx, params.eventKey, params.leadId);
    if (!existing) throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
    return { inserted: false, event: existing };
  }

  /**
   * Unified lead creation core used by createLead, asrExtract, multimodalCapture, and callbackMerge.
   * Never trusts client-supplied department/team/leader_id/owner_id.
   */
  async function createLeadCore(
    actor: CrmActor,
    input: CreateLeadInput,
    options: { eventKind?: string; eventPayload?: Record<string, unknown>; tx?: SqlClient } = {},
  ): Promise<{ lead: LeadRecord; created: boolean; event: LeadEventRecord | null }> {
    const { region, productLine } = requireCreateScope(actor, input.regionCode, input.productLine);

    const companyName = typeof input.companyName === 'string' ? input.companyName.trim() : '';
    if (!companyName) throw new CrmHttpError(400, 'COMPANY_NAME_REQUIRED');

    // Derive owner & department/team exclusively on the server.
    let ownerId = actor.id;
    let department = actor.department;
    let team = actor.team;
    let ownerManual = false;

    const hasExplicitOwner =
      input.ownerId !== undefined && input.ownerId !== null && String(input.ownerId).trim() !== '';
    if (hasExplicitOwner) {
      const verifiedTarget = await resolveVerifiedTargetOwner(db, actor, input.ownerId, {
        region,
        productLine,
      });
      ownerId = verifiedTarget.id;
      department = verifiedTarget.department;
      team = verifiedTarget.team;
      ownerManual = true;
    }

    const phoneRaw = typeof input.phoneRaw === 'string' && input.phoneRaw.trim() ? input.phoneRaw.trim() : null;
    const phoneNormalized = normalizePhone(phoneRaw);
    const isProxyPurchase = input.isProxyPurchase === true;
    const specifiedBrand =
      typeof input.specifiedBrand === 'string' && input.specifiedBrand.trim() ? input.specifiedBrand.trim() : null;
    const sourceChannel = resolveEffectiveSourceChannel(input.sourceChannel, isProxyPurchase, specifiedBrand);
    const intentSummary = typeof input.intentSummary === 'string' ? input.intentSummary.trim() : '';
    const nextFollowAt =
      typeof input.nextFollowAt === 'string' && input.nextFollowAt.trim() ? input.nextFollowAt.trim() : null;
    const lowConfidenceFields = Array.isArray(input.lowConfidenceFields) ? input.lowConfidenceFields : [];
    const attachments = Array.isArray(input.attachments) ? input.attachments : [];
    const score = computeExplainableScore({
      phoneNormalized,
      registryStatus: 'unverified',
      intentSummary,
      sourceChannel,
      nextFollowAt,
    });

    const leadCode = input.leadCode?.trim() || genLeadCode();
    const eventKey = input.eventKey?.trim() || genKey(options.eventKind ?? 'create');
    const recordingId = input.recordingId?.trim() || null;
    const timestamp = now().toISOString();

    const run = async (tx: SqlClient) => {
      if (recordingId) {
        const recRows = await tx.query('SELECT * FROM crm_lead_events WHERE recording_id = $1', [recordingId]);
        if (recRows.length > 0) {
          const existingEvent = rowToEvent(recRows[0]);
          const leadRows = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint', [existingEvent.leadId]);
          if (leadRows.length === 0) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
          const existingLead = rowToLead(leadRows[0]);
          requireRecordAccess(actor, leadScopeOf(existingLead));
          return { lead: existingLead, created: false, event: existingEvent };
        }
      }

      if (input.eventKey?.trim()) {
        const evRows = await tx.query('SELECT * FROM crm_lead_events WHERE event_key = $1', [eventKey]);
        if (evRows.length > 0) {
          const existingEvent = rowToEvent(evRows[0]);
          const leadRows = await tx.query('SELECT * FROM crm_leads WHERE id = $1::bigint', [existingEvent.leadId]);
          if (leadRows.length === 0) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
          const existingLead = rowToLead(leadRows[0]);
          requireRecordAccess(actor, leadScopeOf(existingLead));
          return { lead: existingLead, created: false, event: existingEvent };
        }
      }

      const conflictClause = phoneNormalized
        ? 'ON CONFLICT (phone_normalized) WHERE phone_normalized IS NOT NULL DO NOTHING'
        : 'ON CONFLICT (lead_code) DO NOTHING';

      const insertedRows = await tx.query(
        `INSERT INTO crm_leads (
          lead_code, company_name, company_name_manual, contact_name,
          phone_raw, phone_normalized, source_channel, is_proxy_purchase,
          specified_brand, end_customer_name, intent_summary, next_follow_at,
          low_confidence_fields, attachments, registry_status, registry_snapshot,
          score_total, score_grade, score_factors, status,
          region_code, product_line, department, team,
          owner_id, owner_manual, created_by, version, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7, $8,
          $9, $10, $11, $12::timestamptz,
          $13::jsonb, $14::jsonb, 'unverified', '{}'::jsonb,
          $15, $16, $17::jsonb, 'triage',
          $18, $19, $20, $21,
          $22::bigint, $23, $24::bigint, 1, $25::timestamptz, $25::timestamptz
        ) ${conflictClause} RETURNING *`,
        [
          leadCode,
          companyName,
          input.companyNameManual === true,
          typeof input.contactName === 'string' ? input.contactName.trim() : '',
          phoneRaw,
          phoneNormalized,
          sourceChannel,
          isProxyPurchase,
          specifiedBrand,
          typeof input.endCustomerName === 'string' && input.endCustomerName.trim()
            ? input.endCustomerName.trim()
            : null,
          intentSummary,
          nextFollowAt,
          JSON.stringify(lowConfidenceFields),
          JSON.stringify(attachments),
          score.total,
          score.grade,
          JSON.stringify(score.factors),
          region,
          productLine,
          department,
          team,
          ownerId,
          ownerManual,
          actor.id,
          timestamp,
        ],
      );

      if (insertedRows.length === 0) {
        const lookupSql = phoneNormalized
          ? 'SELECT * FROM crm_leads WHERE phone_normalized = $1'
          : 'SELECT * FROM crm_leads WHERE lead_code = $1';
        const existingRows = await tx.query(lookupSql, [phoneNormalized ?? leadCode]);
        if (existingRows.length === 0) throw new CrmHttpError(409, 'LEAD_CONFLICT');
        const existingLead = rowToLead(existingRows[0]);
        requireRecordAccess(actor, leadScopeOf(existingLead));
        return { lead: existingLead, created: false, event: null };
      }

      const lead = rowToLead(insertedRows[0]);
      const { event } = await insertEventOnConflict(tx, {
        leadId: lead.id,
        eventKey,
        kind: options.eventKind ?? 'create',
        recordingId,
        actorId: actor.id,
        payload: options.eventPayload ?? {
          sourceChannel,
          ownerId,
          department,
          team,
        },
      });
      return { lead, created: true, event };
    };

    return options.tx ? run(options.tx) : sql.transaction(run);
  }

  async function createLead(actor: CrmActor, input: CreateLeadInput) {
    return createLeadCore(actor, input, { eventKind: 'create' });
  }

  async function asrExtract(actor: CrmActor, input: AsrExtractInput) {
    if (!input.recordingId || !input.recordingId.trim()) {
      throw new CrmHttpError(400, 'RECORDING_ID_REQUIRED');
    }
    const lowConfidence = new Set<string>(input.lowConfidenceFields ?? []);
    if (input.fieldConfidences) {
      for (const [field, confidence] of Object.entries(input.fieldConfidences)) {
        if (typeof confidence === 'number' && confidence < 0.75) {
          lowConfidence.add(field);
        }
      }
    }
    const lowConfidenceFields = [...lowConfidence];
    const result = await createLeadCore(
      actor,
      {
        companyName: input.companyName,
        companyNameManual: false,
        contactName: input.contactName,
        phoneRaw: input.phoneRaw,
        sourceChannel: 'voice',
        isProxyPurchase: input.isProxyPurchase,
        specifiedBrand: input.specifiedBrand,
        endCustomerName: input.endCustomerName,
        intentSummary: input.intentSummary,
        nextFollowAt: input.nextFollowAt,
        lowConfidenceFields,
        regionCode: input.regionCode,
        productLine: input.productLine,
        ownerId: input.ownerId,
        eventKey: input.eventKey ?? `asr:${input.recordingId.trim()}`,
        recordingId: input.recordingId.trim(),
      },
      {
        eventKind: 'asr_extract',
        eventPayload: {
          recordingId: input.recordingId.trim(),
          lowConfidenceFields,
        },
      },
    );
    return { ...result, lowConfidenceFields: result.lead.lowConfidenceFields };
  }

  async function callbackMerge(actor: CrmActor, input: CallbackMergeInput) {
    const { region, productLine } = requireCreateScope(actor, input.regionCode, input.productLine);
    if (!input.eventKey?.trim()) throw new CrmHttpError(400, 'EVENT_KEY_REQUIRED');
    const eventKey = input.eventKey.trim();
    const transcript = typeof input.transcript === 'string' ? input.transcript.trim() : '';
    if (!transcript) throw new CrmHttpError(400, 'TRANSCRIPT_REQUIRED');

    const hasExplicitOwner =
      input.ownerId !== undefined && input.ownerId !== null && String(input.ownerId).trim() !== '';
    if (hasExplicitOwner) {
      const canReassign = actor.roles.some(
        role => role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_dept_head' || role === 'crm_team_lead',
      );
      if (!canReassign) throw new CrmDenied('CALLBACK_REASSIGN_FORBIDDEN');
    }

    const phoneNormalized = normalizePhone(input.phoneRaw);
    const cutoffIso = new Date(now().getTime() - 24 * 3_600_000).toISOString();

    return sql.transaction(async tx => {
      // Locate target lead within 24h window with FOR UPDATE serial lock.
      let existingLead: LeadRecord | null = null;
      if (input.leadId !== undefined && input.leadId !== null) {
        const lid = requireValidLeadId(input.leadId);
        const rows = await tx.query(
          'SELECT * FROM crm_leads WHERE id = $1::bigint FOR UPDATE',
          [lid],
        );
        if (rows.length === 0) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
        const candidate = rowToLead(rows[0]);
        requireRecordAccess(actor, leadScopeOf(candidate));
        if (Date.parse(candidate.updatedAt) >= Date.parse(cutoffIso)) {
          existingLead = candidate;
        }
      } else if (phoneNormalized) {
        const rows = await tx.query(
          `SELECT * FROM crm_leads
           WHERE phone_normalized = $1 AND updated_at >= $2::timestamptz
           FOR UPDATE`,
          [phoneNormalized, cutoffIso],
        );
        if (rows.length > 0) {
          const candidate = rowToLead(rows[0]);
          requireRecordAccess(actor, leadScopeOf(candidate));
          existingLead = candidate;
        }
      }

      if (existingLead) {
        // Re-validate reassignment target strictly against the locked lead's actual region & product line.
        let verifiedReassignTarget: Awaited<ReturnType<typeof resolveVerifiedTargetOwner>> | null = null;
        if (hasExplicitOwner) {
          verifiedReassignTarget = await resolveVerifiedTargetOwner(db, actor, input.ownerId, {
            region: existingLead.regionCode,
            productLine: existingLead.productLine,
          });
        }

        const existingEvent = await findIdempotentEventForLead(tx, eventKey, existingLead.id);
        if (existingEvent) {
          return { lead: existingLead, merged: true, idempotent: true, event: existingEvent };
        }

        // Preserve manual company name and manual owner unless explicitly reassigned by authorized manager/lead.
        const nextCompanyName =
          existingLead.companyNameManual || !input.companyName?.trim() || isPlaceholderCompanyName(input.companyName)
            ? existingLead.companyName
            : input.companyName.trim();

        const nextOwnerId = verifiedReassignTarget ? verifiedReassignTarget.id : existingLead.ownerId;
        const nextDepartment = verifiedReassignTarget ? verifiedReassignTarget.department : existingLead.department;
        const nextTeam = verifiedReassignTarget ? verifiedReassignTarget.team : existingLead.team;
        const nextOwnerManual = verifiedReassignTarget ? true : existingLead.ownerManual;

        const sourceTag = input.sourceLabel?.trim() || 'callback';
        const appendedIntent = existingLead.intentSummary
          ? `${existingLead.intentSummary}\n[${sourceTag}] ${transcript}`
          : `[${sourceTag}] ${transcript}`;
        const nextFollowAt = input.nextFollowAt?.trim() || existingLead.nextFollowAt;
        const nextScore = computeExplainableScore({
          phoneNormalized: existingLead.phoneNormalized,
          registryStatus: existingLead.registryStatus,
          intentSummary: appendedIntent,
          sourceChannel: existingLead.sourceChannel,
          nextFollowAt,
        });

        const updatedRows = await tx.query(
          `UPDATE crm_leads
           SET company_name = $1,
               intent_summary = $2,
               next_follow_at = $3::timestamptz,
               owner_id = $4::bigint,
               owner_manual = $5,
               department = $6,
               team = $7,
               score_total = $8,
               score_grade = $9,
               score_factors = $10::jsonb,
               version = version + 1,
               updated_at = $11::timestamptz
           WHERE id = $12::bigint
           RETURNING *`,
          [
            nextCompanyName,
            appendedIntent,
            nextFollowAt,
            nextOwnerId,
            nextOwnerManual,
            nextDepartment,
            nextTeam,
            nextScore.total,
            nextScore.grade,
            JSON.stringify(nextScore.factors),
            now().toISOString(),
            existingLead.id,
          ],
        );

        const updatedLead = rowToLead(updatedRows[0]);
        const { event } = await insertEventOnConflict(tx, {
          leadId: updatedLead.id,
          eventKey,
          kind: 'callback_merge',
          recordingId: input.recordingId?.trim() || null,
          actorId: actor.id,
          payload: {
            sourceLabel: sourceTag,
            transcript,
            preservedManualCompany: existingLead.companyNameManual,
            preservedManualOwner: existingLead.ownerManual && !verifiedReassignTarget,
            reassignedTo: verifiedReassignTarget ? verifiedReassignTarget.id : null,
          },
        });
        return { lead: updatedLead, merged: true, idempotent: false, event };
      }

      // No lead in 24h window -> create a new lead via unified createLeadCore (outside nested tx handled cleanly).
      const created = await createLeadCore(
        actor,
        {
          companyName: input.companyName?.trim() || '待补充',
          companyNameManual: false,
          contactName: input.contactName,
          phoneRaw: input.phoneRaw,
          sourceChannel: 'voice',
          intentSummary: `[${input.sourceLabel?.trim() || 'callback'}] ${transcript}`,
          nextFollowAt: input.nextFollowAt,
          regionCode: region,
          productLine,
          ownerId: hasExplicitOwner ? input.ownerId : undefined,
          eventKey,
          recordingId: input.recordingId?.trim() || null,
        },
        {
          eventKind: 'callback_merge',
          eventPayload: { createdFromCallback: true, transcript },
          tx,
        },
      );
      return { lead: created.lead, merged: false, idempotent: !created.created, event: created.event };
    });
  }

  async function multimodalCapture(actor: CrmActor, input: MultimodalCaptureInput) {
    if (!Array.isArray(input.attachments) || input.attachments.length === 0) {
      throw new CrmHttpError(400, 'ATTACHMENTS_REQUIRED');
    }
    const { region, productLine } = requireCreateScope(actor, input.regionCode, input.productLine);

    if (input.leadId !== undefined && input.leadId !== null) {
      const lid = requireValidLeadId(input.leadId);
      const eventKey = input.eventKey?.trim() || genKey('multimodal');
      return sql.transaction(async tx => {
        const lead = await lockLeadById(tx, lid);
        requireRecordAccess(actor, leadScopeOf(lead));
        if (lead.status !== 'triage') {
          throw new CrmHttpError(409, 'INVALID_LEAD_STAGE');
        }
        const existingEvent = await findIdempotentEventForLead(tx, eventKey, lead.id);
        if (existingEvent) {
          return { lead, created: false, event: existingEvent };
        }
        const mergedAttachments = [...lead.attachments, ...input.attachments];
        const mergedIntent = input.intentSummary?.trim()
          ? lead.intentSummary
            ? `${lead.intentSummary}\n${input.intentSummary.trim()}`
            : input.intentSummary.trim()
          : lead.intentSummary;
        const score = computeExplainableScore({
          phoneNormalized: lead.phoneNormalized,
          registryStatus: lead.registryStatus,
          intentSummary: mergedIntent,
          sourceChannel: lead.sourceChannel,
          nextFollowAt: lead.nextFollowAt,
        });
        const rows = await tx.query(
          `UPDATE crm_leads
           SET attachments = $1::jsonb,
               intent_summary = $2,
               score_total = $3,
               score_grade = $4,
               score_factors = $5::jsonb,
               version = version + 1,
               updated_at = $6::timestamptz
           WHERE id = $7::bigint
           RETURNING *`,
          [
            JSON.stringify(mergedAttachments),
            mergedIntent,
            score.total,
            score.grade,
            JSON.stringify(score.factors),
            now().toISOString(),
            lead.id,
          ],
        );
        const updated = rowToLead(rows[0]);
        const { event } = await insertEventOnConflict(tx, {
          leadId: updated.id,
          eventKey,
          kind: 'multimodal_capture',
          actorId: actor.id,
          payload: { addedAttachments: input.attachments.length },
        });
        return { lead: updated, created: false, event };
      });
    }

    return createLeadCore(
      actor,
      {
        companyName: input.companyName?.trim() || '待补充',
        contactName: input.contactName,
        phoneRaw: input.phoneRaw,
        sourceChannel: 'multimodal',
        intentSummary: input.intentSummary,
        attachments: input.attachments,
        regionCode: region,
        productLine,
        ownerId: input.ownerId,
        eventKey: input.eventKey,
      },
      {
        eventKind: 'multimodal_capture',
        eventPayload: { attachments: input.attachments.map(a => a.kind) },
      },
    );
  }

  async function registryVerify(actor: CrmActor, input: RegistryVerifyInput) {
    requireWritable(actor);
    const lid = requireValidLeadId(input.leadId);
    const eventKey = input.eventKey?.trim() || genKey('registry');

    // Pre-read to authorize and check placeholder / lookup availability before mutating.
    const preRows = await sql.query('SELECT * FROM crm_leads WHERE id = $1::bigint', [lid]);
    if (preRows.length === 0) throw new CrmHttpError(404, 'LEAD_NOT_FOUND');
    const preLead = rowToLead(preRows[0]);
    requireRecordAccess(actor, leadScopeOf(preLead));

    if (isPlaceholderCompanyName(preLead.companyName)) {
      return sql.transaction(async tx => {
        const locked = await lockLeadById(tx, lid);
        requireWritable(actor);
        requireRecordAccess(actor, leadScopeOf(locked));
        const existingEvent = await findIdempotentEventForLead(tx, eventKey, locked.id);
        if (existingEvent) return { lead: locked, skipped: true, event: existingEvent };

        const rows = await tx.query(
          `UPDATE crm_leads
           SET registry_status = 'skipped',
               version = version + 1,
               updated_at = $1::timestamptz
           WHERE id = $2::bigint
           RETURNING *`,
          [now().toISOString(), locked.id],
        );
        const updated = rowToLead(rows[0]);
        const { event } = await insertEventOnConflict(tx, {
          leadId: updated.id,
          eventKey,
          kind: 'registry_verify',
          actorId: actor.id,
          payload: { skipped: true, reason: 'placeholder_company_name' },
        });
        return { lead: updated, skipped: true, event };
      });
    }

    if (!deps.registryLookup) {
      // Honest 503: preserve original registry_status and score with zero writes.
      throw new CrmHttpError(503, 'REGISTRY_SOURCE_UNAVAILABLE');
    }

    const lookupResult = await deps.registryLookup(preLead.companyName);

    return sql.transaction(async tx => {
      // Re-lock FOR UPDATE and re-authorize inside write transaction.
      const locked = await lockLeadById(tx, lid);
      requireWritable(actor);
      requireRecordAccess(actor, leadScopeOf(locked));
      const existingEvent = await findIdempotentEventForLead(tx, eventKey, locked.id);
      if (existingEvent) return { lead: locked, skipped: false, event: existingEvent };

      const registryStatus: LeadRegistryStatus = lookupResult?.matched ? 'matched' : 'mismatch';
      const registrySnapshot = lookupResult
        ? {
            matched: lookupResult.matched,
            officialName: lookupResult.officialName ?? null,
            registrationStatus: lookupResult.registrationStatus ?? null,
            creditCode: lookupResult.creditCode ?? null,
          }
        : { matched: false };

      const nextScore = computeExplainableScore({
        phoneNormalized: locked.phoneNormalized,
        registryStatus,
        intentSummary: locked.intentSummary,
        sourceChannel: locked.sourceChannel,
        nextFollowAt: locked.nextFollowAt,
      });

      const rows = await tx.query(
        `UPDATE crm_leads
         SET registry_status = $1,
             registry_snapshot = $2::jsonb,
             score_total = $3,
             score_grade = $4,
             score_factors = $5::jsonb,
             version = version + 1,
             updated_at = $6::timestamptz
         WHERE id = $7::bigint
         RETURNING *`,
        [
          registryStatus,
          JSON.stringify(registrySnapshot),
          nextScore.total,
          nextScore.grade,
          JSON.stringify(nextScore.factors),
          now().toISOString(),
          locked.id,
        ],
      );
      const updated = rowToLead(rows[0]);
      const { event } = await insertEventOnConflict(tx, {
        leadId: updated.id,
        eventKey,
        kind: 'registry_verify',
        actorId: actor.id,
        payload: { registryStatus },
      });
      return { lead: updated, skipped: false, event };
    });
  }

  async function fourSourceDedup(actor: CrmActor, input: FourSourceDedupInput): Promise<FourSourceDedupResult> {
    const phoneNormalized = normalizePhone(input.phoneRaw);
    const companyQuery =
      typeof input.companyName === 'string' && !isPlaceholderCompanyName(input.companyName)
        ? input.companyName.trim().toLowerCase()
        : null;

    const candidates: DedupCandidate[] = [];

    function pushCandidate(
      source: DedupSourceKind,
      matchType: 'phone' | 'company',
      record: {
        id: string;
        leadCode?: string;
        companyName: string;
        ownerId?: string;
        status?: string;
        scope: SalesRecordScope;
      },
    ) {
      if (canAccessRecord(actor, record.scope)) {
        candidates.push({
          source,
          inScope: true,
          masked: false,
          id: record.id,
          ...(record.leadCode ? { leadCode: record.leadCode } : {}),
          companyName: record.companyName,
          matchType,
          ownerId: record.ownerId,
          status: record.status,
        });
      } else {
        const masked: DedupCandidate = {
          source,
          inScope: false,
          masked: true,
          matchType,
        };
        if (hasContactData(masked)) {
          throw new CrmDenied('CONTACT_DATA_LEAK_BLOCKED');
        }
        candidates.push(masked);
      }
    }

    // Source 1: crm_leads (live PG16 query — only valid normalized phone triggers phone match)
    if (phoneNormalized) {
      const phoneRows = await sql.query('SELECT * FROM crm_leads WHERE phone_normalized = $1', [phoneNormalized]);
      for (const row of phoneRows) {
        const lead = rowToLead(row);
        pushCandidate('leads', 'phone', {
          id: lead.id,
          leadCode: lead.leadCode,
          companyName: lead.companyName,
          ownerId: lead.ownerId,
          status: lead.status,
          scope: leadScopeOf(lead),
        });
      }
    }
    if (companyQuery) {
      const companyRows = await sql.query(
        'SELECT * FROM crm_leads WHERE LOWER(TRIM(company_name)) = $1',
        [companyQuery],
      );
      for (const row of companyRows) {
        const lead = rowToLead(row);
        // Skip if already matched by phone above.
        if (phoneNormalized && lead.phoneNormalized === phoneNormalized) continue;
        pushCandidate('leads', 'company', {
          id: lead.id,
          leadCode: lead.leadCode,
          companyName: lead.companyName,
          ownerId: lead.ownerId,
          status: lead.status,
          scope: leadScopeOf(lead),
        });
      }
    }

    // Sources 2-4: accounts, pool, upstream
    const externalLoaders: Array<[DedupSourceKind, (() => Promise<ExternalDedupRecord[]>) | undefined]> = [
      ['accounts', deps.externalDedupSources?.accounts],
      ['pool', deps.externalDedupSources?.pool],
      ['upstream', deps.externalDedupSources?.upstream],
    ];

    for (const [source, loader] of externalLoaders) {
      if (!loader) continue;
      const rows = await loader();
      for (const rec of rows) {
        const recPhone = normalizePhone(rec.phoneRaw);
        if (phoneNormalized && recPhone && recPhone === phoneNormalized) {
          pushCandidate(source, 'phone', {
            id: rec.id,
            companyName: rec.companyName,
            ownerId: rec.scope.ownerId,
            status: rec.status,
            scope: rec.scope,
          });
        } else if (companyQuery && rec.companyName.trim().toLowerCase() === companyQuery) {
          pushCandidate(source, 'company', {
            id: rec.id,
            companyName: rec.companyName,
            ownerId: rec.scope.ownerId,
            status: rec.status,
            scope: rec.scope,
          });
        }
      }
    }

    // Final contact-data safety guard on all masked candidates.
    for (const candidate of candidates) {
      if (candidate.masked && hasContactData(candidate)) {
        throw new CrmDenied('CONTACT_DATA_LEAK_BLOCKED');
      }
    }

    const isPhoneDuplicate = phoneNormalized !== null && candidates.some(c => c.matchType === 'phone');
    return {
      phoneNormalized,
      isPhoneDuplicate,
      canCreateNew: !isPhoneDuplicate,
      candidates,
    };
  }

  async function explainableScore(
    actor: CrmActor,
    input: ExplainableScoreInput,
  ): Promise<{ lead: LeadRecord; score: ExplainableScore }> {
    requireWritable(actor);
    const lid = requireValidLeadId(input.leadId);
    const eventKey = input.eventKey?.trim() || genKey('score');

    return sql.transaction(async tx => {
      const lead = await lockLeadById(tx, lid);
      requireRecordAccess(actor, leadScopeOf(lead));
      const existingEvent = await findIdempotentEventForLead(tx, eventKey, lead.id);
      if (existingEvent) {
        return {
          lead,
          score: { total: lead.scoreTotal, grade: lead.scoreGrade, factors: lead.scoreFactors },
        };
      }
      const score = computeExplainableScore({
        phoneNormalized: lead.phoneNormalized,
        registryStatus: lead.registryStatus,
        intentSummary: lead.intentSummary,
        sourceChannel: lead.sourceChannel,
        nextFollowAt: lead.nextFollowAt,
      });
      const rows = await tx.query(
        `UPDATE crm_leads
         SET score_total = $1,
             score_grade = $2,
             score_factors = $3::jsonb,
             version = version + 1,
             updated_at = $4::timestamptz
         WHERE id = $5::bigint
         RETURNING *`,
        [score.total, score.grade, JSON.stringify(score.factors), now().toISOString(), lead.id],
      );
      const updated = rowToLead(rows[0]);
      await insertEventOnConflict(tx, {
        leadId: updated.id,
        eventKey,
        kind: 'score',
        actorId: actor.id,
        payload: { total: score.total, grade: score.grade },
      });
      return { lead: updated, score };
    });
  }

  async function proxyOwnerRoute(actor: CrmActor, input: ProxyOwnerRouteInput) {
    requireWritable(actor);
    const canRoute = actor.roles.some(
      role =>
        role === 'crm_admin' ||
        role === 'crm_mgmt' ||
        role === 'crm_dept_head' ||
        role === 'crm_team_lead' ||
        role === 'crm_marketing' ||
        role === 'crm_ops_channel',
    );
    if (!canRoute) throw new CrmDenied('ROUTE_FORBIDDEN');

    const lid = requireValidLeadId(input.leadId);
    const eventKey = input.eventKey?.trim() || genKey('route');

    return sql.transaction(async tx => {
      const lead = await lockLeadById(tx, lid);
      requireRecordAccess(actor, leadScopeOf(lead));

      const existingEvent = await findIdempotentEventForLead(tx, eventKey, lead.id);
      if (existingEvent) {
        return { lead, routeReason: lead.routeReason, targetOwnerId: lead.ownerId, idempotent: true };
      }

      // Only allow routing in triage / pending_assign stages; never overwrite owner on assigned/converted leads.
      if (lead.status !== 'triage' && lead.status !== 'pending_assign') {
        throw new CrmHttpError(409, 'INVALID_LEAD_STAGE');
      }

      const isProxyPurchase = input.isProxyPurchase ?? lead.isProxyPurchase;
      const specifiedBrand = input.specifiedBrand !== undefined ? input.specifiedBrand : lead.specifiedBrand;
      const sourceChannel = resolveEffectiveSourceChannel(lead.sourceChannel, isProxyPurchase, specifiedBrand);

      // Priority: 1) end-customer existing owner -> 2) caller existing owner -> 3) routing rules matrix
      let candidateOwnerId: string | number | null = null;
      let routeReason = '';

      if (input.endCustomerOwnerId !== undefined && input.endCustomerOwnerId !== null && String(input.endCustomerOwnerId).trim()) {
        candidateOwnerId = input.endCustomerOwnerId;
        routeReason = 'end_customer_existing_owner';
      } else if (input.callerOwnerId !== undefined && input.callerOwnerId !== null && String(input.callerOwnerId).trim()) {
        candidateOwnerId = input.callerOwnerId;
        routeReason = 'caller_existing_owner';
      } else {
        const rules = await db.getRepository('crm_routing_rules').find({
          filter: { enabled: true },
          raw: true,
        });
        const sorted = [...rules].sort((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0));
        for (const rule of sorted) {
          const cond = parseJson<Record<string, unknown>>(rule.conditions, {});
          const target = parseJson<Record<string, unknown>>(rule.target, {});
          const regionOk = !cond.region || cond.region === lead.regionCode;
          const plOk = !cond.product_line || cond.product_line === lead.productLine;
          const srcOk = !cond.source_channel || cond.source_channel === sourceChannel;
          if (regionOk && plOk && srcOk && target.owner_id != null) {
            candidateOwnerId = String(target.owner_id);
            routeReason = `routing_rule:${String(rule.code ?? 'matrix')}`;
            break;
          }
        }
      }

      if (candidateOwnerId == null) {
        throw new CrmHttpError(422, 'ROUTE_TARGET_NOT_FOUND');
      }

      const verifiedTarget = await resolveVerifiedTargetOwner(
        db,
        actor,
        candidateOwnerId,
        { region: lead.regionCode, productLine: lead.productLine },
        { allowCrossTeamForRouting: true },
      );

      const proxyFromOwnerId =
        input.proxyFromOwnerId != null && String(input.proxyFromOwnerId).trim()
          ? userId(input.proxyFromOwnerId)
          : lead.ownerId !== verifiedTarget.id
            ? lead.ownerId
            : lead.proxyFromOwnerId;

      const score = computeExplainableScore({
        phoneNormalized: lead.phoneNormalized,
        registryStatus: lead.registryStatus,
        intentSummary: lead.intentSummary,
        sourceChannel,
        nextFollowAt: lead.nextFollowAt,
      });

      const rows = await tx.query(
        `UPDATE crm_leads
         SET owner_id = $1::bigint,
             department = $2,
             team = $3,
             source_channel = $4,
             is_proxy_purchase = $5,
             specified_brand = $6,
             proxy_from_owner_id = $7::bigint,
             route_reason = $8,
             score_total = $9,
             score_grade = $10,
             score_factors = $11::jsonb,
             version = version + 1,
             updated_at = $12::timestamptz
         WHERE id = $13::bigint
         RETURNING *`,
        [
          verifiedTarget.id,
          verifiedTarget.department,
          verifiedTarget.team,
          sourceChannel,
          isProxyPurchase,
          specifiedBrand ?? null,
          proxyFromOwnerId,
          routeReason,
          score.total,
          score.grade,
          JSON.stringify(score.factors),
          now().toISOString(),
          lead.id,
        ],
      );
      const updated = rowToLead(rows[0]);
      await insertEventOnConflict(tx, {
        leadId: updated.id,
        eventKey,
        kind: 'route',
        actorId: actor.id,
        payload: {
          fromOwnerId: lead.ownerId,
          toOwnerId: verifiedTarget.id,
          proxyFromOwnerId,
          routeReason,
          sourceChannel,
        },
      });
      return { lead: updated, routeReason, targetOwnerId: verifiedTarget.id, idempotent: false };
    });
  }

  async function marketConfirm(actor: CrmActor, input: MarketConfirmInput) {
    requireWritable(actor);
    const lid = requireValidLeadId(input.leadId);
    const eventKey = input.eventKey?.trim() || genKey('market-confirm');

    return sql.transaction(async tx => {
      const lead = await lockLeadById(tx, lid);
      const existingEvent = await findIdempotentEventForLead(tx, eventKey, lead.id);
      if (existingEvent) {
        requireRecordAccess(actor, leadScopeOf(lead));
        return { lead, leaderId: lead.leaderId, idempotent: true };
      }

      if (lead.status !== 'triage') {
        throw new CrmHttpError(409, 'INVALID_LEAD_STAGE');
      }

      const resolved = await resolveLeaderForMarketConfirm(db, actor, lead, input.leaderId);
      const sourceChannel = resolveEffectiveSourceChannel(
        input.sourceChannel ?? lead.sourceChannel,
        lead.isProxyPurchase,
        lead.specifiedBrand,
      );

      const rows = await tx.query(
        `UPDATE crm_leads
         SET status = 'pending_assign',
             leader_id = $1::bigint,
             department = $2,
             team = $3,
             source_channel = $4,
             version = version + 1,
             updated_at = $5::timestamptz
         WHERE id = $6::bigint
         RETURNING *`,
        [resolved.leaderId, resolved.department, resolved.team, sourceChannel, now().toISOString(), lead.id],
      );
      const updated = rowToLead(rows[0]);
      await insertEventOnConflict(tx, {
        leadId: updated.id,
        eventKey,
        kind: 'market_confirm',
        actorId: actor.id,
        payload: {
          leaderId: resolved.leaderId,
          department: resolved.department,
          team: resolved.team,
          sourceChannel,
        },
      });
      return { lead: updated, leaderId: resolved.leaderId, idempotent: false };
    });
  }

  async function leaderReassign(actor: CrmActor, input: LeaderReassignInput) {
    requireWritable(actor);
    const canReassign = actor.roles.some(
      role => role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_dept_head' || role === 'crm_team_lead',
    );
    if (!canReassign) throw new CrmDenied('REASSIGN_FORBIDDEN');

    const lid = requireValidLeadId(input.leadId);
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!reason) throw new CrmHttpError(400, 'REASON_REQUIRED');
    const eventKey = typeof input.eventKey === 'string' ? input.eventKey.trim() : '';
    if (!eventKey) throw new CrmHttpError(400, 'EVENT_KEY_REQUIRED');

    return sql.transaction(async tx => {
      const lead = await lockLeadById(tx, lid);
      requireRecordAccess(actor, leadScopeOf(lead));

      const existingEvent = await findIdempotentEventForLead(tx, eventKey, lead.id);
      if (existingEvent) {
        return { lead, event: existingEvent, idempotent: true };
      }

      if (lead.status === 'converted' || lead.status === 'closed_lost') {
        throw new CrmHttpError(409, 'INVALID_LEAD_STAGE');
      }

      if (input.expectedVersion !== undefined && lead.version !== input.expectedVersion) {
        throw new CrmHttpError(409, 'VERSION_CONFLICT');
      }

      const target = await resolveVerifiedTargetOwner(db, actor, input.targetOwnerId, {
        region: lead.regionCode,
        productLine: lead.productLine,
      });

      const nextStatus: LeadStage =
        lead.status === 'triage' || lead.status === 'pending_assign' ? 'assigned' : lead.status;

      const rows = await tx.query(
        `UPDATE crm_leads
         SET owner_id = $1::bigint,
             owner_manual = TRUE,
             department = $2,
             team = $3,
             status = $4,
             version = version + 1,
             updated_at = $5::timestamptz
         WHERE id = $6::bigint
         RETURNING *`,
        [target.id, target.department, target.team, nextStatus, now().toISOString(), lead.id],
      );
      const updated = rowToLead(rows[0]);
      const { event } = await insertEventOnConflict(tx, {
        leadId: updated.id,
        eventKey,
        kind: 'leader_reassign',
        actorId: actor.id,
        payload: {
          fromOwnerId: lead.ownerId,
          toOwnerId: target.id,
          reason,
        },
      });
      return { lead: updated, event, idempotent: false };
    });
  }

  async function listLeads(actor: CrmActor, input: ListLeadsInput = {}) {
    const view: LeadViewMode = input.view === 'personal' ? 'personal' : 'management';
    const scope = buildLeadScopeWhere(actor, 1, { view });
    const countRows = await sql.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM crm_leads WHERE ${scope.sql}`,
      scope.params,
    );
    const totalInScope = Number(countRows[0]?.cnt ?? 0);

    const clauses = [scope.sql];
    const params = [...scope.params];
    let idx = scope.nextIndex;
    let hasUserFilters = false;

    if (input.stage) {
      clauses.push(`status = $${idx++}`);
      params.push(input.stage);
      hasUserFilters = true;
    }
    if (input.grade) {
      clauses.push(`score_grade = $${idx++}`);
      params.push(input.grade);
      hasUserFilters = true;
    }
    if (input.sourceChannel?.trim()) {
      clauses.push(`source_channel = $${idx++}`);
      params.push(input.sourceChannel.trim());
      hasUserFilters = true;
    }
    if (input.search?.trim()) {
      clauses.push(`(company_name ILIKE $${idx} OR lead_code ILIKE $${idx} OR intent_summary ILIKE $${idx})`);
      params.push(`%${input.search.trim()}%`);
      idx++;
      hasUserFilters = true;
    }

    const limit = Math.min(Math.max(Number(input.limit ?? 50), 1), 200);
    const offset = Math.max(Number(input.offset ?? 0), 0);
    params.push(limit, offset);

    const rows = await sql.query(
      `SELECT * FROM crm_leads WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT $${idx++}::int OFFSET $${idx++}::int`,
      params,
    );

    const holidays = new Set(input.holidays ?? []);
    const currentNow = now();
    const items = rows.map(row => {
      const lead = rowToLead(row);
      const overdue = isLeadOverdue48h(lead, currentNow, holidays);
      return { ...lead, ...overdue };
    });

    const emptyReason: LeadEmptyReason =
      items.length > 0 ? null : totalInScope === 0 ? 'no_data' : hasUserFilters ? 'no_match' : 'no_data';

    return { view, totalInScope, items, emptyReason };
  }

  async function analyticsDrilldown(
    actor: CrmActor,
    input: AnalyticsDrilldownInput = {},
  ): Promise<AnalyticsDrilldownResult> {
    const view: LeadViewMode = input.view === 'personal' ? 'personal' : 'management';
    const scope = buildLeadScopeWhere(actor, 1, { view });
    const rows = await sql.query(
      `SELECT * FROM crm_leads WHERE ${scope.sql} ORDER BY created_at DESC, id DESC`,
      scope.params,
    );
    const holidays = new Set(input.holidays ?? []);
    const currentNow = now();

    const byStage = Object.fromEntries(LEAD_STAGES.map(stage => [stage, 0])) as Record<LeadStage, number>;
    let overdueCount = 0;

    const allLeads = rows.map(row => {
      const lead = rowToLead(row);
      const overdue = isLeadOverdue48h(lead, currentNow, holidays);
      byStage[lead.status] = (byStage[lead.status] ?? 0) + 1;
      if (overdue.isOverdue48h) overdueCount++;
      return { ...lead, ...overdue };
    });

    const hasDrillFilter = Boolean(input.stage || input.overdueOnly);
    const items = allLeads.filter(lead => {
      if (input.stage && lead.status !== input.stage) return false;
      if (input.overdueOnly && !lead.isOverdue48h) return false;
      return true;
    });

    const emptyReason: LeadEmptyReason =
      items.length > 0 ? null : allLeads.length === 0 ? 'no_data' : hasDrillFilter ? 'no_match' : 'no_data';

    return {
      summary: {
        total: allLeads.length,
        overdueCount,
        byStage,
      },
      items,
      emptyReason,
    };
  }

  async function stageBoard(actor: CrmActor, input: { view?: LeadViewMode; holidays?: readonly string[] } = {}): Promise<StageBoardResult> {
    const view: LeadViewMode = input.view === 'personal' ? 'personal' : 'management';
    const scope = buildLeadScopeWhere(actor, 1, { view });
    const rows = await sql.query(
      `SELECT * FROM crm_leads WHERE ${scope.sql} ORDER BY updated_at DESC, id DESC`,
      scope.params,
    );
    const holidays = new Set(input.holidays ?? []);
    const currentNow = now();
    const grouped = new Map<LeadStage, LeadRecord[]>(LEAD_STAGES.map(stage => [stage, []]));
    for (const row of rows) {
      const lead = rowToLead(row);
      const overdue = isLeadOverdue48h(lead, currentNow, holidays);
      grouped.get(lead.status)?.push({ ...lead, ...overdue });
    }
    const columns = LEAD_STAGES.map(stage => {
      const items = grouped.get(stage) ?? [];
      return { stage, count: items.length, items };
    });
    return {
      total: rows.length,
      columns,
      emptyReason: rows.length === 0 ? 'no_data' : null,
    };
  }

  async function advanceStage(actor: CrmActor, input: AdvanceStageInput) {
    requireWritable(actor);
    const lid = requireValidLeadId(input.leadId);
    if (!LEAD_STAGES.includes(input.targetStage)) {
      throw new CrmHttpError(400, 'INVALID_TARGET_STAGE');
    }
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
      throw new CrmHttpError(400, 'EXPECTED_VERSION_REQUIRED');
    }
    const eventKey = input.eventKey?.trim() || genKey('stage');

    return sql.transaction(async tx => {
      const lead = await lockLeadById(tx, lid);
      requireRecordAccess(actor, leadScopeOf(lead));

      const existingEvent = await findIdempotentEventForLead(tx, eventKey, lead.id);
      if (existingEvent) {
        return { lead, event: existingEvent, idempotent: true };
      }

      // Role & ownership check for stage progression.
      const isManager = actor.roles.some(
        role => role === 'crm_admin' || role === 'crm_mgmt' || role === 'crm_dept_head' || role === 'crm_team_lead',
      );
      if (!isManager) {
        const isOwnerSales = actor.roles.includes('crm_sales') && lead.ownerId === actor.id;
        if (!isOwnerSales || (lead.status !== 'assigned' && lead.status !== 'qualified')) {
          throw new CrmDenied('STAGE_ADVANCE_FORBIDDEN');
        }
      }

      const allowedTargets = LEGAL_STAGE_TRANSITIONS[lead.status] ?? [];
      if (!allowedTargets.includes(input.targetStage)) {
        throw new CrmHttpError(409, 'INVALID_STAGE_TRANSITION');
      }

      if (lead.version !== input.expectedVersion) {
        throw new CrmHttpError(409, 'VERSION_CONFLICT');
      }

      const rows = await tx.query(
        `UPDATE crm_leads
         SET status = $1,
             version = version + 1,
             updated_at = $2::timestamptz
         WHERE id = $3::bigint AND version = $4
         RETURNING *`,
        [input.targetStage, now().toISOString(), lead.id, input.expectedVersion],
      );
      if (rows.length === 0) throw new CrmHttpError(409, 'VERSION_CONFLICT');

      const updated = rowToLead(rows[0]);
      const { event } = await insertEventOnConflict(tx, {
        leadId: updated.id,
        eventKey,
        kind: 'stage_advance',
        actorId: actor.id,
        payload: {
          fromStage: lead.status,
          toStage: input.targetStage,
          reason: input.reason?.trim() || '',
        },
      });
      return { lead: updated, event, idempotent: false };
    });
  }

  async function convertToDeal(actor: CrmActor, input: ConvertToDealInput) {
    requireWritable(actor);
    const lid = requireValidLeadId(input.leadId);
    const eventKey = input.eventKey?.trim() || `convert:${lid}`;

    return sql.transaction(async tx => {
      const lead = await lockLeadById(tx, lid);
      requireRecordAccess(actor, leadScopeOf(lead));

      // Enforce cross-lead eventKey isolation even before returning idempotent conversion.
      const existingByKey = await findIdempotentEventForLead(tx, eventKey, lead.id);
      if (existingByKey && existingByKey.kind !== 'convert') {
        throw new CrmHttpError(409, 'EVENT_KEY_CONFLICT');
      }

      if (lead.status === 'converted' && lead.convertedDealId) {
        return { lead, dealId: lead.convertedDealId, alreadyConverted: true, event: existingByKey };
      }

      if (lead.status !== 'assigned' && lead.status !== 'qualified') {
        throw new CrmHttpError(409, 'INVALID_LEAD_STAGE');
      }

      if (input.expectedVersion !== undefined && lead.version !== input.expectedVersion) {
        throw new CrmHttpError(409, 'VERSION_CONFLICT');
      }

      // Honest rejection when downstream deal service is not ready.
      if (!deps.dealCreator) {
        throw new CrmHttpError(503, 'DEAL_SERVICE_UNAVAILABLE');
      }

      // Enforce unique conversion per lead via uq_crm_lead_events_conversion.
      const convRows = await tx.query(
        `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload)
         VALUES ($1::bigint, $2, 'convert', $3::bigint, '{}'::jsonb)
         ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
         RETURNING *`,
        [lead.id, eventKey, actor.id],
      );

      if (convRows.length === 0) {
        // Already converted concurrently: authorized re-read.
        const fresh = await lockLeadById(tx, lid);
        requireRecordAccess(actor, leadScopeOf(fresh));
        const evRows = await tx.query(
          "SELECT * FROM crm_lead_events WHERE lead_id = $1::bigint AND kind = 'convert'",
          [fresh.id],
        );
        return {
          lead: fresh,
          dealId: fresh.convertedDealId ?? '',
          alreadyConverted: true,
          event: evRows[0] ? rowToEvent(evRows[0]) : null,
        };
      }

      const { dealId } = await deps.dealCreator(lead, actor, tx);
      if (!dealId || !dealId.trim()) {
        throw new CrmHttpError(503, 'DEAL_SERVICE_UNAVAILABLE');
      }

      await tx.query(
        'UPDATE crm_lead_events SET payload = $1::jsonb WHERE id = $2::bigint',
        [JSON.stringify({ dealId }), convRows[0].id],
      );
      const updatedRows = await tx.query(
        `UPDATE crm_leads
         SET status = 'converted',
             converted_deal_id = $1,
             version = version + 1,
             updated_at = $2::timestamptz
         WHERE id = $3::bigint
         RETURNING *`,
        [dealId, now().toISOString(), lead.id],
      );
      const updated = rowToLead(updatedRows[0]);
      const ev = rowToEvent({ ...convRows[0], payload: { dealId } });
      return { lead: updated, dealId, alreadyConverted: false, event: ev };
    });
  }

  return {
    createLead,
    asrExtract,
    callbackMerge,
    multimodalCapture,
    registryVerify,
    fourSourceDedup,
    explainableScore,
    proxyOwnerRoute,
    marketConfirm,
    leaderReassign,
    listLeads,
    analyticsDrilldown,
    stageBoard,
    advanceStage,
    convertToDeal,
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
