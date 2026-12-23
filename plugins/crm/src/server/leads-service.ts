import { createHash, randomBytes } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { hasContactData } from '../../../workbench-shell/src/shared/validation-lite';
import {
  isLeadStatus,
  LEAD_GRADES,
  LEAD_STATUS_LABELS,
  LEAD_STATUSES,
  PROXY_FORCED_SOURCE,
  type AnalyticsDrilldownResult,
  type DedupMatch,
  type DedupResult,
  type EmptyFallbackState,
  type LeadEventKind,
  type LeadEventRecord,
  type LeadGrade,
  type LeadMetadata,
  type LeadRecord,
  type LeadStatus,
  type RegistryStatus,
  type ScoreFactor,
  type StageBoardResult,
} from '../shared/leads';
import { isCrmRole, type CrmRole } from '../shared/roles';
import {
  CrmDenied,
  isCompanyWideActor,
  normalizeOrgPath,
  readGrants,
  requireCreateScope,
  requireRecordAccess,
  requireWritable,
  userId,
  type CrmActor,
  type SalesRecordScope,
} from './access';
import {
  buildScopeWhereClause,
  calculateExplainableScore,
  canTransitionStage,
  extractFromTranscript,
  isLeadOverdue,
  isPlaceholderCompanyName,
  maskCrossScopeDedupItem,
  normalizePhone,
  sanitizePublicLabel,
} from './leads-domain';
import { createSequelizeSqlClient, CrmServiceError, type SqlClient, type SqlRunner } from './sql';

export interface RegistryLookupResult {
  matched: boolean;
  registeredName?: string;
  status?: string;
  creditCode?: string;
}

export interface ExternalDedupCandidate {
  id: string;
  code?: string;
  companyName: string;
  phoneNormalized?: string | null;
  status?: string;
  regionCode: string;
  productLine: string;
  department: string;
  team: string;
  ownerId: string | null;
}

export interface ExternalDedupProviders {
  accounts?: (query: { phoneNormalized: string | null; companyName: string }) => Promise<ExternalDedupCandidate[]>;
  pool?: (query: { phoneNormalized: string | null; companyName: string }) => Promise<ExternalDedupCandidate[]>;
  erp?: (query: { phoneNormalized: string | null; companyName: string }) => Promise<ExternalDedupCandidate[]>;
}

export interface ExistingOwnerMatch {
  ownerId: string;
  source: 'end_customer' | 'caller';
  department?: string;
  team?: string;
}

export interface LeadServiceDeps {
  db: Database;
  sql?: SqlClient;
  now?: () => Date;
  holidays?: ReadonlySet<string>;
  registryLookup?: (companyName: string) => Promise<RegistryLookupResult>;
  dealCreator?: (input: { lead: LeadRecord; actor: CrmActor }) => Promise<{ dealId: string }>;
  externalDedupProviders?: ExternalDedupProviders;
  existingOwnerLookup?: (query: {
    endCustomer?: string | null;
    companyName: string;
    phoneNormalized: string | null;
    regionCode: string;
    productLine: string;
  }) => Promise<ExistingOwnerMatch | null>;
}

const ROUTE_ALLOWED_ROLES = new Set<CrmRole>([
  'crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_marketing', 'crm_ops_channel',
]);
const MARKET_CONFIRM_ROLES = new Set<CrmRole>([
  'crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_marketing', 'crm_ops_channel',
]);
const LEADER_REASSIGN_ROLES = new Set<CrmRole>([
  'crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead',
]);
const CONVERT_ALLOWED_ROLES = new Set<CrmRole>([
  'crm_admin', 'crm_mgmt', 'crm_dept_head', 'crm_team_lead', 'crm_sales',
]);
const ELIGIBLE_LEADER_ROLES = new Set<CrmRole>([
  'crm_team_lead', 'crm_dept_head', 'crm_mgmt', 'crm_admin',
]);
const ASSIGNABLE_OWNER_ROLES = new Set<CrmRole>([
  'crm_sales', 'crm_team_lead', 'crm_dept_head', 'crm_mgmt', 'crm_admin',
]);

const CALLBACK_WINDOW_MS = 24 * 60 * 60 * 1000;

function assertReassignActorScope(
  actor: CrmActor,
  target: ResolvedUserScope,
  crossTeamCode: string,
  crossDeptCode: string,
) {
  if (actor.roles.some(r => r === 'crm_admin' || r === 'crm_mgmt')) {
    return;
  }
  if (actor.roles.includes('crm_dept_head')) {
    if (target.department !== actor.department) {
      throw new CrmDenied(crossDeptCode);
    }
    return;
  }
  if (
    actor.roles.includes('crm_team_lead')
    && (target.department !== actor.department || target.team !== actor.team)
  ) {
    throw new CrmDenied(crossTeamCode);
  }
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' && value.length > 0) return new Date(value).toISOString();
  return new Date().toISOString();
}

function rowToScope(row: Record<string, unknown>): SalesRecordScope {
  return {
    ownerId: row.owner_id === null || row.owner_id === undefined ? null : String(row.owner_id),
    department: String(row.department),
    team: String(row.team),
    region: String(row.region_code),
    productLine: String(row.product_line),
  };
}

function rowToLead(
  row: Record<string, unknown>,
  now?: Date,
  holidays?: ReadonlySet<string>,
): LeadRecord {
  const status = String(row.status) as LeadStatus;
  const createdAt = toIso(row.created_at);
  const sla = now ? isLeadOverdue(status, new Date(createdAt), now, holidays) : undefined;
  return {
    id: String(row.id),
    leadCode: String(row.lead_code),
    companyName: String(row.company_name),
    companyNameManual: Boolean(row.company_name_manual),
    contactName: row.contact_name ? String(row.contact_name) : null,
    phoneNormalized: row.phone_normalized ? String(row.phone_normalized) : null,
    sourceChannel: String(row.source_channel),
    regionCode: String(row.region_code),
    productLine: String(row.product_line),
    department: String(row.department),
    team: String(row.team),
    status,
    ownerId: row.owner_id ? String(row.owner_id) : null,
    ownerManual: Boolean(row.owner_manual),
    leaderId: row.leader_id ? String(row.leader_id) : null,
    isProxyPurchase: Boolean(row.is_proxy_purchase),
    proxyBrand: row.proxy_brand ? String(row.proxy_brand) : null,
    proxyEndCustomer: row.proxy_end_customer ? String(row.proxy_end_customer) : null,
    registryStatus: String(row.registry_status) as RegistryStatus,
    registrySnapshot: parseJson<Record<string, unknown>>(row.registry_snapshot, {}),
    score: Number(row.score ?? 0),
    grade: String(row.grade ?? 'C') as LeadGrade,
    scoreFactors: parseJson<ScoreFactor[]>(row.score_factors, []),
    intentSummary: row.intent_summary ? String(row.intent_summary) : null,
    nextFollowupAt: row.next_followup_at ? toIso(row.next_followup_at) : null,
    capturedPayload: parseJson<Record<string, unknown>>(row.captured_payload, {}),
    convertedDealId: row.converted_deal_id ? String(row.converted_deal_id) : null,
    createdBy: String(row.created_by),
    createdAt,
    updatedAt: toIso(row.updated_at),
    version: Number(row.version ?? 1),
    ...(sla ? { overdue: sla.overdue, workingHoursOpen: sla.workingHoursOpen } : {}),
  };
}

function rowToEvent(row: Record<string, unknown>): LeadEventRecord {
  return {
    id: String(row.id),
    leadId: String(row.lead_id),
    eventKey: String(row.event_key),
    kind: String(row.kind) as LeadEventKind,
    recordingId: row.recording_id ? String(row.recording_id) : null,
    actorId: String(row.actor_id),
    payload: parseJson<Record<string, unknown>>(row.payload, {}),
    createdAt: toIso(row.created_at),
  };
}

function requireNonEmptyString(value: unknown, code: string, maxLen = 255): string {
  if (typeof value !== 'string') throw new CrmServiceError(400, code);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) throw new CrmServiceError(400, code);
  return trimmed;
}

function advisoryLockKey(raw: string): number {
  const digest = createHash('sha256').update(raw).digest();
  return digest.readInt32BE(0);
}

function generateLeadCode(now: Date): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `LD-${y}${m}${d}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function hasAnyRole(actor: CrmActor, allowed: ReadonlySet<CrmRole>): boolean {
  return actor.roles.some(role => allowed.has(role));
}

function canActorAccessScope(actor: CrmActor, scope: SalesRecordScope): boolean {
  try {
    requireRecordAccess(actor, scope);
    return true;
  } catch {
    return false;
  }
}

interface ResolvedUserScope {
  userId: string;
  roles: CrmRole[];
  region: string;
  department: string;
  team: string;
  productLines: string[];
}

async function resolveUserScopeFromDb(db: Database, targetUserId: string): Promise<ResolvedUserScope | null> {
  const id = userId(targetUserId);
  const users = await db.getRepository('users').find({ filter: { id }, fields: ['id'], raw: true });
  if (users.length !== 1 || String(users[0].id) !== id) return null;

  const grants = await readGrants(db, id);
  const roles = grants.map(g => g.roleName).filter(isCrmRole);
  if (!roles.length) return null;

  const scopes = await db.getRepository('crm_user_scope_ext').find({
    filter: { user_id: id, enabled: true },
    raw: true,
  });
  if (scopes.length !== 1) return null;
  const scope = scopes[0];
  const region = String(scope.region ?? '');
  const team = String(scope.team_id ?? '');
  const productLines = Array.isArray(scope.product_lines) ? scope.product_lines.map(String) : [];
  if (!region || !team || !productLines.length) return null;

  const pattern = normalizeOrgPath(scope.org_path);
  const rules = await db.getRepository('crm_org_norm_rules').find({
    filter: { pattern, region, enabled: true },
    raw: true,
  });
  if (rules.length !== 1) return null;
  const department = String(rules[0].dept_id ?? '');
  if (!department) return null;

  return { userId: id, roles, region, department, team, productLines };
}

async function resolveTeamLeaderFromDb(
  db: Database,
  lead: { regionCode: string; productLine: string; department: string; team: string },
): Promise<ResolvedUserScope | null> {
  const scopes = await db.getRepository('crm_user_scope_ext').find({
    filter: { region: lead.regionCode, enabled: true },
    raw: true,
  });
  const candidates: ResolvedUserScope[] = [];
  for (const row of scopes) {
    const productLines = Array.isArray(row.product_lines) ? row.product_lines.map(String) : [];
    if (!productLines.includes(lead.productLine)) continue;
    const candidateId = String(row.user_id ?? '');
    if (!candidateId) continue;
    const resolved = await resolveUserScopeFromDb(db, candidateId);
    if (!resolved) continue;
    // Never auto-select a pure marketing user as sales team leader.
    if (!resolved.roles.some(r => r === 'crm_team_lead' || r === 'crm_dept_head')) continue;
    candidates.push(resolved);
  }
  if (!candidates.length) return null;

  // Prefer crm_team_lead matching same department & team, then same department, then crm_dept_head.
  candidates.sort((a, b) => {
    const scoreOf = (u: ResolvedUserScope) => {
      let s = 0;
      if (u.roles.includes('crm_team_lead')) s += 4;
      if (u.department === lead.department) s += 2;
      if (u.team === lead.team) s += 1;
      return s;
    };
    return scoreOf(b) - scoreOf(a) || a.userId.localeCompare(b.userId);
  });
  return candidates[0];
}

export function createLeadService(deps: LeadServiceDeps) {
  const sql = deps.sql ?? createSequelizeSqlClient(deps.db);
  const nowFn = deps.now ?? (() => new Date());
  const holidays = deps.holidays;

  async function findExistingEventWithIsolation(
    tx: SqlRunner,
    actor: CrmActor,
    eventKey: string,
    expectedLeadId?: string,
    recordingId?: string | null,
  ): Promise<{ lead: LeadRecord; event: LeadEventRecord } | null> {
    const byKey = await tx.query('SELECT * FROM crm_lead_events WHERE event_key = $1', [eventKey]);
    if (byKey.rows.length > 0) {
      const ev = byKey.rows[0];
      const evLeadId = String(ev.lead_id);
      if (expectedLeadId !== undefined && evLeadId !== String(expectedLeadId)) {
        throw new CrmServiceError(409, 'EVENT_KEY_CONFLICT');
      }
      const leadRes = await tx.query('SELECT * FROM crm_leads WHERE id = $1', [evLeadId]);
      if (leadRes.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
      requireRecordAccess(actor, rowToScope(leadRes.rows[0]));
      return {
        lead: rowToLead(leadRes.rows[0], nowFn(), holidays),
        event: rowToEvent(ev),
      };
    }

    if (recordingId) {
      const byRec = await tx.query('SELECT * FROM crm_lead_events WHERE recording_id = $1', [recordingId]);
      if (byRec.rows.length > 0) {
        const ev = byRec.rows[0];
        const evLeadId = String(ev.lead_id);
        if (expectedLeadId !== undefined && evLeadId !== String(expectedLeadId)) {
          throw new CrmServiceError(409, 'RECORDING_CONFLICT');
        }
        const leadRes = await tx.query('SELECT * FROM crm_leads WHERE id = $1', [evLeadId]);
        if (leadRes.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        requireRecordAccess(actor, rowToScope(leadRes.rows[0]));
        return {
          lead: rowToLead(leadRes.rows[0], nowFn(), holidays),
          event: rowToEvent(ev),
        };
      }
    }

    return null;
  }

  async function insertEventAtomic(
    tx: SqlRunner,
    actor: CrmActor,
    params: {
      leadId: string;
      eventKey: string;
      kind: LeadEventKind;
      recordingId?: string | null;
      payload: Record<string, unknown>;
    },
  ): Promise<{ event: LeadEventRecord; inserted: boolean }> {
    const res = await tx.query(
      `INSERT INTO crm_lead_events (lead_id, event_key, kind, recording_id, actor_id, payload)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        params.leadId,
        params.eventKey,
        params.kind,
        params.recordingId ?? null,
        actor.id,
        JSON.stringify(params.payload),
      ],
    );
    if (res.rows.length === 1) {
      return { event: rowToEvent(res.rows[0]), inserted: true };
    }
    const existing = await findExistingEventWithIsolation(
      tx, actor, params.eventKey, params.leadId, params.recordingId ?? null,
    );
    if (!existing) throw new CrmServiceError(409, 'EVENT_CONFLICT');
    return { event: existing.event, inserted: false };
  }

  async function createLeadCore(
    tx: SqlRunner,
    actor: CrmActor,
    input: {
      leadCode?: string;
      companyName: string;
      companyNameManual?: boolean;
      contactName?: string | null;
      phone?: string | null;
      sourceChannel: string;
      regionCode: string;
      productLine: string;
      department?: string;
      team?: string;
      ownerId?: string | null;
      ownerManual?: boolean;
      isProxyPurchase?: boolean;
      proxyBrand?: string | null;
      proxyEndCustomer?: string | null;
      intentSummary?: string | null;
      nextFollowupAt?: string | null;
      capturedPayload?: Record<string, unknown>;
      eventKey: string;
      eventKind: LeadEventKind;
      recordingId?: string | null;
      eventPayload?: Record<string, unknown>;
    },
  ): Promise<{ lead: LeadRecord; event: LeadEventRecord; idempotent: boolean }> {
    // Unified create scope guard for ALL creation entrypoints.
    requireCreateScope(actor, input.regionCode, input.productLine);

    const existingEv = await findExistingEventWithIsolation(
      tx, actor, input.eventKey, undefined, input.recordingId ?? null,
    );
    if (existingEv) {
      return { ...existingEv, idempotent: true };
    }

    const now = nowFn();
    const companyName = requireNonEmptyString(input.companyName, 'INVALID_COMPANY_NAME', 255);
    const phoneNormalized = normalizePhone(input.phone ?? null);
    const isProxyPurchase = Boolean(input.isProxyPurchase);
    const proxyBrand = input.proxyBrand?.trim() || null;
    const proxyEndCustomer = input.proxyEndCustomer?.trim() || null;
    const sourceChannel = isProxyPurchase && proxyBrand
      ? PROXY_FORCED_SOURCE
      : requireNonEmptyString(input.sourceChannel || 'manual', 'INVALID_SOURCE_CHANNEL', 64);

    const department = input.department?.trim() || actor.department;
    const team = input.team?.trim() || actor.team;
    const ownerId = input.ownerId !== undefined
      ? (input.ownerId ? userId(input.ownerId) : null)
      : (actor.roles.includes('crm_sales') && !actor.roles.includes('crm_marketing') ? actor.id : null);
    const leadCode = input.leadCode?.trim() || generateLeadCode(now);

    const scored = calculateExplainableScore({
      companyName,
      contactName: input.contactName ?? null,
      phoneNormalized,
      registryStatus: 'unverified',
      intentSummary: input.intentSummary ?? null,
      sourceChannel,
      nextFollowupAt: input.nextFollowupAt ?? null,
      proxyBrand,
    });

    const insertRes = await tx.query(
      `INSERT INTO crm_leads (
        lead_code, company_name, company_name_manual, contact_name, phone_normalized,
        source_channel, region_code, product_line, department, team,
        status, owner_id, owner_manual, is_proxy_purchase, proxy_brand, proxy_end_customer,
        registry_status, registry_snapshot, score, grade, score_factors,
        intent_summary, next_followup_at, captured_payload, created_by, created_at, updated_at, version
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10,
        'pending_triage', $11, $12, $13, $14, $15,
        'unverified', '{}'::jsonb, $16, $17, $18::jsonb,
        $19, $20, $21::jsonb, $22, $23, $23, 1
      )
      ON CONFLICT DO NOTHING
      RETURNING *`,
      [
        leadCode,
        companyName,
        Boolean(input.companyNameManual),
        input.contactName?.trim() || null,
        phoneNormalized,
        sourceChannel,
        input.regionCode,
        input.productLine,
        department,
        team,
        ownerId,
        Boolean(input.ownerManual),
        isProxyPurchase,
        proxyBrand,
        proxyEndCustomer,
        scored.score,
        scored.grade,
        JSON.stringify(scored.factors),
        input.intentSummary?.trim() || null,
        input.nextFollowupAt ?? null,
        JSON.stringify(input.capturedPayload ?? {}),
        actor.id,
        now.toISOString(),
      ],
    );

    if (insertRes.rows.length === 0) {
      throw new CrmServiceError(409, phoneNormalized ? 'DUPLICATE_PHONE' : 'DUPLICATE_LEAD_CODE');
    }

    const leadRow = insertRes.rows[0];
    const leadId = String(leadRow.id);
    const { event } = await insertEventAtomic(tx, actor, {
      leadId,
      eventKey: input.eventKey,
      kind: input.eventKind,
      recordingId: input.recordingId ?? null,
      payload: input.eventPayload ?? { leadCode, sourceChannel },
    });

    return {
      lead: rowToLead(leadRow, now, holidays),
      event,
      idempotent: false,
    };
  }

  return {
    getLeadMetadata(actor: CrmActor): LeadMetadata {
      return {
        roles: [...actor.roles],
        productLines: [...actor.productLines],
        region: actor.region,
        department: actor.department,
        team: actor.team,
        readOnly: actor.impersonating || actor.roles.every(r => r === 'crm_viewer'),
        statuses: LEAD_STATUSES.map(key => ({ key, label: LEAD_STATUS_LABELS[key] })),
        grades: LEAD_GRADES,
      };
    },

    async createLead(actor: CrmActor, input: {
      leadCode?: string;
      companyName: string;
      companyNameManual?: boolean;
      contactName?: string;
      phone?: string;
      sourceChannel?: string;
      regionCode: string;
      productLine: string;
      department?: string;
      team?: string;
      ownerId?: string | null;
      ownerManual?: boolean;
      isProxyPurchase?: boolean;
      proxyBrand?: string;
      proxyEndCustomer?: string;
      intentSummary?: string;
      nextFollowupAt?: string;
      eventKey: string;
    }) {
      requireCreateScope(actor, input.regionCode, input.productLine);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      return sql.transaction(tx => createLeadCore(tx, actor, {
        ...input,
        sourceChannel: input.sourceChannel ?? 'manual',
        eventKey,
        eventKind: 'create',
      }));
    },

    async asrExtract(actor: CrmActor, input: {
      transcript: string;
      recordingId: string;
      eventKey: string;
      regionCode: string;
      productLine: string;
      companyName?: string;
      contactName?: string;
      phone?: string;
      intentSummary?: string;
      nextFollowupAt?: string;
      fieldConfidence?: Record<string, number>;
      isProxyPurchase?: boolean;
      proxyBrand?: string;
      proxyEndCustomer?: string;
    }) {
      requireCreateScope(actor, input.regionCode, input.productLine);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const recordingId = requireNonEmptyString(input.recordingId, 'INVALID_RECORDING_ID', 128);
      const transcript = requireNonEmptyString(input.transcript, 'INVALID_TRANSCRIPT', 8000);
      const extracted = extractFromTranscript({
        transcript,
        companyName: input.companyName,
        contactName: input.contactName,
        phone: input.phone,
        intentSummary: input.intentSummary,
        nextFollowupAt: input.nextFollowupAt,
        fieldConfidence: input.fieldConfidence,
      });

      return sql.transaction(async tx => {
        const result = await createLeadCore(tx, actor, {
          companyName: extracted.companyName,
          companyNameManual: false,
          contactName: extracted.contactName,
          phone: extracted.phoneNormalized,
          sourceChannel: 'voice',
          regionCode: input.regionCode,
          productLine: input.productLine,
          isProxyPurchase: input.isProxyPurchase,
          proxyBrand: input.proxyBrand,
          proxyEndCustomer: input.proxyEndCustomer,
          intentSummary: extracted.intentSummary,
          nextFollowupAt: extracted.nextFollowupAt,
          capturedPayload: {
            transcripts: [{ recordingId, text: transcript, capturedAt: nowFn().toISOString() }],
            lowConfidenceFields: extracted.lowConfidenceFields,
          },
          eventKey,
          eventKind: 'asr_extract',
          recordingId,
          eventPayload: { recordingId, lowConfidenceFields: extracted.lowConfidenceFields },
        });
        return { ...result, lowConfidenceFields: extracted.lowConfidenceFields };
      });
    },

    async callbackMerge(actor: CrmActor, input: {
      phone?: string;
      transcript: string;
      recordingId?: string;
      eventKey: string;
      regionCode: string;
      productLine: string;
      companyName?: string;
      contactName?: string;
      sourceChannel?: string;
      reassignOwnerId?: string;
      intentSummary?: string;
    }) {
      requireWritable(actor);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const transcript = requireNonEmptyString(input.transcript, 'INVALID_TRANSCRIPT', 8000);
      const recordingId = input.recordingId?.trim() || null;
      const phoneNormalized = normalizePhone(input.phone ?? null);
      const now = nowFn();

      return sql.transaction(async tx => {
        // Serialize concurrent callback merges on the same phone within 24h window.
        if (phoneNormalized) {
          await tx.query('SELECT pg_advisory_xact_lock($1)', [advisoryLockKey(`cb:${phoneNormalized}`)]);
        }

        const existingEv = await findExistingEventWithIsolation(tx, actor, eventKey, undefined, recordingId);
        if (existingEv) {
          return { ...existingEv, merged: true, idempotent: true };
        }

        if (phoneNormalized) {
          const found = await tx.query(
            'SELECT * FROM crm_leads WHERE phone_normalized = $1 FOR UPDATE',
            [phoneNormalized],
          );
          if (found.rows.length === 1) {
            const locked = found.rows[0];
            requireRecordAccess(actor, rowToScope(locked));

            const createdMs = new Date(toIso(locked.created_at)).getTime();
            if (now.getTime() - createdMs > CALLBACK_WINDOW_MS) {
              throw new CrmServiceError(409, 'CALLBACK_WINDOW_EXPIRED');
            }

            // Preserve manual company name.
            const nextCompanyName = Boolean(locked.company_name_manual)
              ? String(locked.company_name)
              : (input.companyName && !isPlaceholderCompanyName(input.companyName)
                  ? input.companyName.trim()
                  : String(locked.company_name));

            // Preserve manual owner unless authorized leader explicitly reassigns.
            let nextOwnerId = locked.owner_id ? String(locked.owner_id) : null;
            let nextOwnerManual = Boolean(locked.owner_manual);
            let nextDepartment = String(locked.department);
            let nextTeam = String(locked.team);
            if (input.reassignOwnerId !== undefined) {
              if (!hasAnyRole(actor, LEADER_REASSIGN_ROLES)) {
                throw new CrmDenied('CALLBACK_REASSIGN_FORBIDDEN');
              }
              const target = await resolveUserScopeFromDb(deps.db, input.reassignOwnerId);
              if (!target || !target.roles.some(r => ASSIGNABLE_OWNER_ROLES.has(r))) {
                throw new CrmDenied('INVALID_REASSIGN_TARGET');
              }
              if (target.region !== String(locked.region_code) || !target.productLines.includes(String(locked.product_line))) {
                throw new CrmDenied('CROSS_SCOPE_REASSIGN_TARGET');
              }
              assertReassignActorScope(actor, target, 'CROSS_TEAM_REASSIGN_TARGET', 'CROSS_DEPT_REASSIGN_TARGET');
              if (!Boolean(locked.owner_manual)) {
                nextOwnerId = target.userId;
                nextOwnerManual = true;
                nextDepartment = target.department;
                nextTeam = target.team;
              }
            }

            const payload = parseJson<Record<string, unknown>>(locked.captured_payload, {});
            const prevTranscripts = Array.isArray(payload.transcripts) ? payload.transcripts : [];
            const mergedTranscripts = [
              ...prevTranscripts,
              { recordingId, text: transcript, capturedAt: now.toISOString() },
            ];
            const nextPayload = { ...payload, transcripts: mergedTranscripts };
            const nextIntent = input.intentSummary?.trim()
              || (locked.intent_summary ? `${String(locked.intent_summary)}\n${transcript.slice(0, 200)}` : transcript.slice(0, 300));

            const scored = calculateExplainableScore({
              companyName: nextCompanyName,
              contactName: input.contactName?.trim() || (locked.contact_name ? String(locked.contact_name) : null),
              phoneNormalized,
              registryStatus: String(locked.registry_status) as RegistryStatus,
              intentSummary: nextIntent,
              sourceChannel: String(locked.source_channel),
              nextFollowupAt: locked.next_followup_at ? toIso(locked.next_followup_at) : null,
              proxyBrand: locked.proxy_brand ? String(locked.proxy_brand) : null,
            });

            const updated = await tx.query(
              `UPDATE crm_leads
               SET company_name = $1,
                   owner_id = $2,
                   owner_manual = $3,
                   department = $4,
                   team = $5,
                   intent_summary = $6,
                   captured_payload = $7::jsonb,
                   score = $8,
                   grade = $9,
                   score_factors = $10::jsonb,
                   updated_at = $11,
                   version = version + 1
               WHERE id = $12
               RETURNING *`,
              [
                nextCompanyName,
                nextOwnerId,
                nextOwnerManual,
                nextDepartment,
                nextTeam,
                nextIntent,
                JSON.stringify(nextPayload),
                scored.score,
                scored.grade,
                JSON.stringify(scored.factors),
                now.toISOString(),
                locked.id,
              ],
            );

            const { event } = await insertEventAtomic(tx, actor, {
              leadId: String(locked.id),
              eventKey,
              kind: 'callback_merge',
              recordingId,
              payload: {
                merged: true,
                preservedManualCompany: Boolean(locked.company_name_manual),
                preservedManualOwner: Boolean(locked.owner_manual),
              },
            });

            return {
              lead: rowToLead(updated.rows[0], now, holidays),
              event,
              merged: true,
              idempotent: false,
            };
          }
        }

        // No existing lead matched -> creating new lead MUST pass unified requireCreateScope.
        requireCreateScope(actor, input.regionCode, input.productLine);
        const created = await createLeadCore(tx, actor, {
          companyName: input.companyName?.trim() || '待确认',
          companyNameManual: Boolean(input.companyName && !isPlaceholderCompanyName(input.companyName)),
          contactName: input.contactName ?? null,
          phone: phoneNormalized,
          sourceChannel: input.sourceChannel ?? 'voice',
          regionCode: input.regionCode,
          productLine: input.productLine,
          intentSummary: input.intentSummary ?? transcript.slice(0, 300),
          capturedPayload: {
            transcripts: [{ recordingId, text: transcript, capturedAt: now.toISOString() }],
          },
          eventKey,
          eventKind: 'callback_merge',
          recordingId,
          eventPayload: { merged: false },
        });
        return { ...created, merged: false };
      });
    },

    async multimodalCapture(actor: CrmActor, input: {
      leadId?: string;
      items: Array<{ modality: 'text' | 'image' | 'voice'; content: string; source?: string }>;
      companyName?: string;
      contactName?: string;
      phone?: string;
      regionCode: string;
      productLine: string;
      sourceChannel?: string;
      isProxyPurchase?: boolean;
      proxyBrand?: string;
      proxyEndCustomer?: string;
      eventKey: string;
    }) {
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      if (!Array.isArray(input.items) || input.items.length === 0) {
        throw new CrmServiceError(400, 'EMPTY_MULTIMODAL_ITEMS');
      }
      const sanitizedItems = input.items.map(item => {
        if (!['text', 'image', 'voice'].includes(item.modality)) {
          throw new CrmServiceError(400, 'INVALID_MODALITY');
        }
        return {
          modality: item.modality,
          content: requireNonEmptyString(item.content, 'INVALID_ITEM_CONTENT', 4000),
          source: item.source?.trim() || item.modality,
        };
      });

      if (!input.leadId) {
        // Unified create scope guard BEFORE any transaction or DB write!
        requireCreateScope(actor, input.regionCode, input.productLine);
        return sql.transaction(tx => createLeadCore(tx, actor, {
          companyName: input.companyName?.trim() || '待确认',
          companyNameManual: Boolean(input.companyName && !isPlaceholderCompanyName(input.companyName)),
          contactName: input.contactName ?? null,
          phone: input.phone ?? null,
          sourceChannel: input.sourceChannel ?? 'multimodal',
          regionCode: input.regionCode,
          productLine: input.productLine,
          isProxyPurchase: input.isProxyPurchase,
          proxyBrand: input.proxyBrand,
          proxyEndCustomer: input.proxyEndCustomer,
          intentSummary: sanitizedItems.map(i => i.content).join(' ').slice(0, 300),
          capturedPayload: { items: sanitizedItems },
          eventKey,
          eventKind: 'multimodal_capture',
          eventPayload: { itemCount: sanitizedItems.length },
        }));
      }

      requireWritable(actor);
      const targetLeadId = userId(input.leadId);
      const now = nowFn();
      return sql.transaction(async tx => {
        const found = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (found.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = found.rows[0];
        requireRecordAccess(actor, rowToScope(locked));

        const existingEv = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existingEv) return { ...existingEv, idempotent: true };

        const payload = parseJson<Record<string, unknown>>(locked.captured_payload, {});
        const prevItems = Array.isArray(payload.items) ? payload.items : [];
        const nextPayload = { ...payload, items: [...prevItems, ...sanitizedItems] };

        const updated = await tx.query(
          `UPDATE crm_leads
           SET captured_payload = $1::jsonb, updated_at = $2, version = version + 1
           WHERE id = $3
           RETURNING *`,
          [JSON.stringify(nextPayload), now.toISOString(), targetLeadId],
        );

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'multimodal_capture',
          payload: { appendedCount: sanitizedItems.length },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          idempotent: false,
        };
      });
    },

    async registryVerify(actor: CrmActor, input: {
      leadId: string;
      eventKey: string;
      expectedVersion?: number;
    }) {
      requireWritable(actor);
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const now = nowFn();

      // Pre-check read access and cross-lead eventKey isolation before external call.
      const preRead = await sql.query('SELECT * FROM crm_leads WHERE id = $1', [targetLeadId]);
      if (preRead.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
      const preRow = preRead.rows[0];
      requireRecordAccess(actor, rowToScope(preRow));

      const preEv = await findExistingEventWithIsolation(sql, actor, eventKey, targetLeadId);
      if (preEv) {
        return { ...preEv, skipped: false, idempotent: true };
      }

      const companyName = String(preRow.company_name);
      if (isPlaceholderCompanyName(companyName)) {
        return sql.transaction(async tx => {
          const lockedRes = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
          if (lockedRes.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
          const locked = lockedRes.rows[0];
          requireWritable(actor);
          requireRecordAccess(actor, rowToScope(locked));

          const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
          if (existing) return { ...existing, skipped: true, idempotent: true };

          if (input.expectedVersion !== undefined && Number(locked.version) !== input.expectedVersion) {
            throw new CrmServiceError(409, 'VERSION_CONFLICT');
          }

          const updated = await tx.query(
            `UPDATE crm_leads
             SET registry_status = 'skipped_placeholder',
                 registry_snapshot = $1::jsonb,
                 updated_at = $2,
                 version = version + 1
             WHERE id = $3
             RETURNING *`,
            [JSON.stringify({ skippedReason: 'placeholder_company_name' }), now.toISOString(), targetLeadId],
          );

          const { event } = await insertEventAtomic(tx, actor, {
            leadId: targetLeadId,
            eventKey,
            kind: 'registry_verify',
            payload: { registryStatus: 'skipped_placeholder' },
          });

          return {
            lead: rowToLead(updated.rows[0], now, holidays),
            event,
            skipped: true,
            idempotent: false,
          };
        });
      }

      // Honest 503 when external registryLookup is not configured; preserve original status & score!
      if (!deps.registryLookup) {
        throw new CrmServiceError(503, 'REGISTRY_UNAVAILABLE', 'Registry verification service is not configured');
      }

      const lookupResult = await deps.registryLookup(companyName);

      // Re-acquire FOR UPDATE lock and re-verify authorization inside the write transaction.
      return sql.transaction(async tx => {
        const lockedRes = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (lockedRes.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = lockedRes.rows[0];
        requireWritable(actor);
        requireRecordAccess(actor, rowToScope(locked));

        const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existing) return { ...existing, skipped: false, idempotent: true };

        if (input.expectedVersion !== undefined && Number(locked.version) !== input.expectedVersion) {
          throw new CrmServiceError(409, 'VERSION_CONFLICT');
        }

        const nextStatus: RegistryStatus = lookupResult.matched ? 'verified' : 'mismatch';
        const scored = calculateExplainableScore({
          companyName: String(locked.company_name),
          contactName: locked.contact_name ? String(locked.contact_name) : null,
          phoneNormalized: locked.phone_normalized ? String(locked.phone_normalized) : null,
          registryStatus: nextStatus,
          intentSummary: locked.intent_summary ? String(locked.intent_summary) : null,
          sourceChannel: String(locked.source_channel),
          nextFollowupAt: locked.next_followup_at ? toIso(locked.next_followup_at) : null,
          proxyBrand: locked.proxy_brand ? String(locked.proxy_brand) : null,
        });

        const snapshot = {
          matched: lookupResult.matched,
          registeredName: lookupResult.registeredName ?? null,
          status: lookupResult.status ?? null,
          creditCode: lookupResult.creditCode ?? null,
          checkedAt: now.toISOString(),
        };

        const updated = await tx.query(
          `UPDATE crm_leads
           SET registry_status = $1,
               registry_snapshot = $2::jsonb,
               score = $3,
               grade = $4,
               score_factors = $5::jsonb,
               updated_at = $6,
               version = version + 1
           WHERE id = $7
           RETURNING *`,
          [
            nextStatus,
            JSON.stringify(snapshot),
            scored.score,
            scored.grade,
            JSON.stringify(scored.factors),
            now.toISOString(),
            targetLeadId,
          ],
        );

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'registry_verify',
          payload: { registryStatus: nextStatus, score: scored.score, grade: scored.grade },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          skipped: false,
          idempotent: false,
        };
      });
    },

    async fourSourceDedup(actor: CrmActor, input: {
      companyName: string;
      phone?: string | null;
    }): Promise<DedupResult> {
      const companyName = requireNonEmptyString(input.companyName, 'INVALID_COMPANY_NAME', 255);
      const phoneNormalized = normalizePhone(input.phone ?? null);
      const matches: DedupMatch[] = [];

      // 1. Source: crm_leads (only valid phone matches exact_phone; same company + different phone is non-blocking)
      const leadMatches = phoneNormalized
        ? await sql.query(
            `SELECT * FROM crm_leads
             WHERE phone_normalized = $1 OR LOWER(company_name) = LOWER($2)`,
            [phoneNormalized, companyName],
          )
        : await sql.query(
            'SELECT * FROM crm_leads WHERE LOWER(company_name) = LOWER($1)',
            [companyName],
          );

      for (const row of leadMatches.rows) {
        const rowPhone = row.phone_normalized ? String(row.phone_normalized) : null;
        const isExactPhone = Boolean(phoneNormalized && rowPhone && rowPhone === phoneNormalized);
        const matchType: DedupMatch['matchType'] = isExactPhone ? 'exact_phone' : 'same_company_diff_phone';
        if (canActorAccessScope(actor, rowToScope(row))) {
          matches.push({
            source: 'leads',
            matchType,
            masked: false,
            recordId: String(row.id),
            code: String(row.lead_code),
            label: sanitizePublicLabel(String(row.company_name)),
            status: String(row.status),
          });
        } else {
          matches.push(maskCrossScopeDedupItem('leads', matchType));
        }
      }

      // 2-4. Sources: accounts, pool, erp (optional readonly providers)
      const externalSources: Array<['accounts' | 'pool' | 'erp', ExternalDedupProviders['accounts']]> = [
        ['accounts', deps.externalDedupProviders?.accounts],
        ['pool', deps.externalDedupProviders?.pool],
        ['erp', deps.externalDedupProviders?.erp],
      ];

      for (const [source, provider] of externalSources) {
        if (!provider) continue;
        const candidates = await provider({ phoneNormalized, companyName });
        for (const c of candidates) {
          const isExactPhone = Boolean(phoneNormalized && c.phoneNormalized && c.phoneNormalized === phoneNormalized);
          const isSameCompany = c.companyName.trim().toLowerCase() === companyName.toLowerCase();
          if (!isExactPhone && !isSameCompany) continue;
          const matchType: DedupMatch['matchType'] = isExactPhone ? 'exact_phone' : 'same_company_diff_phone';
          const scope: SalesRecordScope = {
            ownerId: c.ownerId,
            department: c.department,
            team: c.team,
            region: c.regionCode,
            productLine: c.productLine,
          };
          if (canActorAccessScope(actor, scope)) {
            matches.push({
              source,
              matchType,
              masked: false,
              recordId: c.id,
              code: c.code,
              label: sanitizePublicLabel(c.companyName),
              status: c.status,
            });
          } else {
            matches.push(maskCrossScopeDedupItem(source, matchType));
          }
        }
      }

      const hasBlockingDuplicate = matches.some(m => m.matchType === 'exact_phone');
      return {
        phoneNormalized,
        hasBlockingDuplicate,
        allowCreate: !hasBlockingDuplicate,
        matches,
      };
    },

    async scoreLead(actor: CrmActor, input: { leadId: string; eventKey: string }) {
      requireWritable(actor);
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const now = nowFn();

      return sql.transaction(async tx => {
        const found = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (found.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = found.rows[0];
        requireRecordAccess(actor, rowToScope(locked));

        const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existing) return { ...existing, idempotent: true };

        const scored = calculateExplainableScore({
          companyName: String(locked.company_name),
          contactName: locked.contact_name ? String(locked.contact_name) : null,
          phoneNormalized: locked.phone_normalized ? String(locked.phone_normalized) : null,
          registryStatus: String(locked.registry_status) as RegistryStatus,
          intentSummary: locked.intent_summary ? String(locked.intent_summary) : null,
          sourceChannel: String(locked.source_channel),
          nextFollowupAt: locked.next_followup_at ? toIso(locked.next_followup_at) : null,
          proxyBrand: locked.proxy_brand ? String(locked.proxy_brand) : null,
        });

        const updated = await tx.query(
          `UPDATE crm_leads
           SET score = $1, grade = $2, score_factors = $3::jsonb, updated_at = $4, version = version + 1
           WHERE id = $5
           RETURNING *`,
          [scored.score, scored.grade, JSON.stringify(scored.factors), now.toISOString(), targetLeadId],
        );

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'score',
          payload: { score: scored.score, grade: scored.grade, factors: scored.factors },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          idempotent: false,
        };
      });
    },

    async routeLead(actor: CrmActor, input: {
      leadId: string;
      eventKey: string;
      expectedVersion?: number;
    }) {
      requireWritable(actor);
      if (!hasAnyRole(actor, ROUTE_ALLOWED_ROLES)) {
        throw new CrmDenied('ROUTE_ROLE_FORBIDDEN');
      }
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const now = nowFn();

      return sql.transaction(async tx => {
        const found = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (found.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = found.rows[0];
        requireRecordAccess(actor, rowToScope(locked));

        const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existing) {
          return {
            ...existing,
            routeSource: String(existing.event.payload.routeSource ?? 'unknown'),
            idempotent: true,
          };
        }

        const currentStatus = String(locked.status) as LeadStatus;
        if (currentStatus !== 'pending_triage' && currentStatus !== 'pending_dispatch') {
          throw new CrmServiceError(409, 'INVALID_STAGE_FOR_ROUTE');
        }
        if (input.expectedVersion !== undefined && Number(locked.version) !== input.expectedVersion) {
          throw new CrmServiceError(409, 'VERSION_CONFLICT');
        }

        const isProxyPurchase = Boolean(locked.is_proxy_purchase);
        const proxyBrand = locked.proxy_brand ? String(locked.proxy_brand) : null;
        const nextSource = isProxyPurchase && proxyBrand ? PROXY_FORCED_SOURCE : String(locked.source_channel);

        let assignedOwnerId: string | null = null;
        let routeSource: 'end_customer' | 'caller' | 'routing_matrix' = 'routing_matrix';
        let nextDepartment = String(locked.department);
        let nextTeam = String(locked.team);

        if (deps.existingOwnerLookup) {
          const match = await deps.existingOwnerLookup({
            endCustomer: locked.proxy_end_customer ? String(locked.proxy_end_customer) : null,
            companyName: String(locked.company_name),
            phoneNormalized: locked.phone_normalized ? String(locked.phone_normalized) : null,
            regionCode: String(locked.region_code),
            productLine: String(locked.product_line),
          });
          if (match) {
            assignedOwnerId = userId(match.ownerId);
            routeSource = match.source;
            if (match.department) nextDepartment = match.department;
            if (match.team) nextTeam = match.team;
          }
        }

        if (!assignedOwnerId) {
          const rules = await deps.db.getRepository('crm_routing_rules').find({
            filter: { enabled: true },
            raw: true,
          });
          const sortedRules = [...rules].sort((a, b) => Number(a.priority ?? 999) - Number(b.priority ?? 999));
          for (const rule of sortedRules) {
            const cond = parseJson<Record<string, unknown>>(rule.conditions, {});
            const target = parseJson<Record<string, unknown>>(rule.target, {});
            if (cond.region && String(cond.region) !== String(locked.region_code)) continue;
            if (cond.productLine && String(cond.productLine) !== String(locked.product_line)) continue;
            if (cond.sourceChannel && String(cond.sourceChannel) !== nextSource) continue;
            if (target.ownerId) {
              assignedOwnerId = userId(target.ownerId);
              routeSource = 'routing_matrix';
              if (target.department) nextDepartment = String(target.department);
              if (target.team) nextTeam = String(target.team);
              break;
            }
          }
        }

        if (!assignedOwnerId) {
          throw new CrmServiceError(422, 'ROUTE_TARGET_NOT_FOUND');
        }

        const scored = calculateExplainableScore({
          companyName: String(locked.company_name),
          contactName: locked.contact_name ? String(locked.contact_name) : null,
          phoneNormalized: locked.phone_normalized ? String(locked.phone_normalized) : null,
          registryStatus: String(locked.registry_status) as RegistryStatus,
          intentSummary: locked.intent_summary ? String(locked.intent_summary) : null,
          sourceChannel: nextSource,
          nextFollowupAt: locked.next_followup_at ? toIso(locked.next_followup_at) : null,
          proxyBrand,
        });

        const updated = await tx.query(
          `UPDATE crm_leads
           SET owner_id = $1,
               source_channel = $2,
               department = $3,
               team = $4,
               status = 'assigned',
               score = $5,
               grade = $6,
               score_factors = $7::jsonb,
               updated_at = $8,
               version = version + 1
           WHERE id = $9
           RETURNING *`,
          [
            assignedOwnerId,
            nextSource,
            nextDepartment,
            nextTeam,
            scored.score,
            scored.grade,
            JSON.stringify(scored.factors),
            now.toISOString(),
            targetLeadId,
          ],
        );

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'route',
          payload: {
            routeSource,
            previousOwnerId: locked.owner_id ? String(locked.owner_id) : null,
            assignedOwnerId,
            sourceChannel: nextSource,
          },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          routeSource,
          idempotent: false,
        };
      });
    },

    async marketConfirm(actor: CrmActor, input: {
      leadId: string;
      eventKey: string;
      leaderId?: string;
      companyName?: string;
      sourceChannel?: string;
      expectedVersion?: number;
    }) {
      requireWritable(actor);
      if (!hasAnyRole(actor, MARKET_CONFIRM_ROLES)) {
        throw new CrmDenied('MARKET_CONFIRM_FORBIDDEN');
      }
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const now = nowFn();

      return sql.transaction(async tx => {
        const found = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (found.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = found.rows[0];
        requireRecordAccess(actor, rowToScope(locked));

        const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existing) return { ...existing, idempotent: true };

        if (String(locked.status) !== 'pending_triage') {
          throw new CrmServiceError(409, 'INVALID_STAGE_FOR_CONFIRM');
        }
        if (input.expectedVersion !== undefined && Number(locked.version) !== input.expectedVersion) {
          throw new CrmServiceError(409, 'VERSION_CONFLICT');
        }

        const leadRegion = String(locked.region_code);
        const leadProductLine = String(locked.product_line);
        const leadDept = String(locked.department);
        const leadTeam = String(locked.team);

        let resolvedLeader: ResolvedUserScope | null;
        if (input.leaderId !== undefined) {
          resolvedLeader = await resolveUserScopeFromDb(deps.db, input.leaderId);
          if (!resolvedLeader) {
            throw new CrmDenied('INVALID_LEADER_SCOPE');
          }
          if (!resolvedLeader.roles.some(r => ELIGIBLE_LEADER_ROLES.has(r))) {
            throw new CrmDenied('INVALID_LEADER_ROLE');
          }
          if (resolvedLeader.region !== leadRegion || !resolvedLeader.productLines.includes(leadProductLine)) {
            throw new CrmDenied('CROSS_SCOPE_LEADER');
          }
        } else {
          resolvedLeader = await resolveTeamLeaderFromDb(deps.db, {
            regionCode: leadRegion,
            productLine: leadProductLine,
            department: leadDept,
            team: leadTeam,
          });
          if (!resolvedLeader) {
            throw new CrmServiceError(422, 'TEAM_LEADER_NOT_FOUND');
          }
        }

        const isProxyPurchase = Boolean(locked.is_proxy_purchase);
        const proxyBrand = locked.proxy_brand ? String(locked.proxy_brand) : null;
        const nextSource = isProxyPurchase && proxyBrand
          ? PROXY_FORCED_SOURCE
          : (input.sourceChannel?.trim() || String(locked.source_channel));
        const nextCompany = input.companyName?.trim() || String(locked.company_name);
        const nextCompanyManual = input.companyName ? true : Boolean(locked.company_name_manual);

        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = 'pending_dispatch',
               leader_id = $1,
               department = $2,
               team = $3,
               company_name = $4,
               company_name_manual = $5,
               source_channel = $6,
               updated_at = $7,
               version = version + 1
           WHERE id = $8
           RETURNING *`,
          [
            resolvedLeader.userId,
            resolvedLeader.department,
            resolvedLeader.team,
            nextCompany,
            nextCompanyManual,
            nextSource,
            now.toISOString(),
            targetLeadId,
          ],
        );

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'market_confirm',
          payload: {
            leaderId: resolvedLeader.userId,
            department: resolvedLeader.department,
            team: resolvedLeader.team,
            sourceChannel: nextSource,
          },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          idempotent: false,
        };
      });
    },

    async leaderReassign(actor: CrmActor, input: {
      leadId: string;
      newOwnerId: string;
      reason: string;
      eventKey: string;
      expectedVersion: number;
    }) {
      requireWritable(actor);
      if (!hasAnyRole(actor, LEADER_REASSIGN_ROLES)) {
        throw new CrmDenied('REASSIGN_ROLE_FORBIDDEN');
      }
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const reason = requireNonEmptyString(input.reason, 'INVALID_REASON', 500);
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new CrmServiceError(400, 'INVALID_VERSION');
      }
      const now = nowFn();

      return sql.transaction(async tx => {
        const found = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (found.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = found.rows[0];
        requireRecordAccess(actor, rowToScope(locked));

        const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existing) return { ...existing, idempotent: true };

        const status = String(locked.status) as LeadStatus;
        if (status === 'converted' || status === 'disqualified') {
          throw new CrmServiceError(409, 'INVALID_STAGE_FOR_REASSIGN');
        }
        if (Number(locked.version) !== input.expectedVersion) {
          throw new CrmServiceError(409, 'VERSION_CONFLICT');
        }

        const assignee = await resolveUserScopeFromDb(deps.db, input.newOwnerId);
        if (!assignee || !assignee.roles.some(r => ASSIGNABLE_OWNER_ROLES.has(r))) {
          throw new CrmDenied('INVALID_ASSIGNEE');
        }
        if (assignee.region !== String(locked.region_code) || !assignee.productLines.includes(String(locked.product_line))) {
          throw new CrmDenied('CROSS_SCOPE_ASSIGNEE');
        }
        assertReassignActorScope(actor, assignee, 'CROSS_TEAM_ASSIGNEE', 'CROSS_DEPT_ASSIGNEE');

        const nextStatus: LeadStatus = status === 'pending_dispatch' ? 'assigned' : status;
        const updated = await tx.query(
          `UPDATE crm_leads
           SET owner_id = $1,
               owner_manual = TRUE,
               status = $2,
               department = $3,
               team = $4,
               updated_at = $5,
               version = version + 1
           WHERE id = $6 AND version = $7
           RETURNING *`,
          [
            assignee.userId,
            nextStatus,
            assignee.department,
            assignee.team,
            now.toISOString(),
            targetLeadId,
            input.expectedVersion,
          ],
        );
        if (updated.rows.length !== 1) throw new CrmServiceError(409, 'VERSION_CONFLICT');

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'leader_reassign',
          payload: {
            previousOwnerId: locked.owner_id ? String(locked.owner_id) : null,
            newOwnerId: assignee.userId,
            reason: hasContactData(reason) ? '[REDACTED]' : reason,
          },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          idempotent: false,
        };
      });
    },

    async listLeads(actor: CrmActor, filters: {
      view?: 'personal' | 'management';
      status?: LeadStatus;
      grade?: LeadGrade;
      overdueOnly?: boolean;
      keyword?: string;
    } = {}): Promise<{ items: LeadRecord[]; total: number; emptyState: EmptyFallbackState }> {
      const view = filters.view === 'personal' ? 'personal' : 'management';
      const now = nowFn();
      const baseScope = buildScopeWhereClause(actor, view, 1);

      const countRes = await sql.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM crm_leads WHERE ${baseScope.sql}`,
        baseScope.params,
      );
      const totalInScope = Number(countRes.rows[0]?.cnt ?? 0);

      const whereClauses = [baseScope.sql];
      const params = [...baseScope.params];
      let idx = baseScope.nextIndex;

      if (filters.status) {
        if (!isLeadStatus(filters.status)) throw new CrmServiceError(400, 'INVALID_STATUS');
        params.push(filters.status);
        whereClauses.push(`status = $${idx++}`);
      }
      if (filters.grade) {
        if (!(LEAD_GRADES as readonly string[]).includes(filters.grade)) {
          throw new CrmServiceError(400, 'INVALID_GRADE');
        }
        params.push(filters.grade);
        whereClauses.push(`grade = $${idx++}`);
      }
      if (filters.keyword && filters.keyword.trim()) {
        const kw = filters.keyword.trim();
        if (hasContactData(kw)) {
          return { items: [], total: 0, emptyState: totalInScope > 0 ? 'no_filter_match' : 'no_data' };
        }
        params.push(`%${kw}%`);
        whereClauses.push(`(company_name ILIKE $${idx} OR lead_code ILIKE $${idx})`);
        idx++;
      }

      const rowsRes = await sql.query(
        `SELECT * FROM crm_leads WHERE ${whereClauses.join(' AND ')} ORDER BY created_at DESC, id DESC`,
        params,
      );
      let items = rowsRes.rows.map(r => rowToLead(r, now, holidays));
      if (filters.overdueOnly) {
        items = items.filter(item => item.overdue === true);
      }

      const emptyState: EmptyFallbackState = items.length > 0
        ? 'none'
        : totalInScope > 0
          ? 'no_filter_match'
          : 'no_data';

      return { items, total: items.length, emptyState };
    },

    async analyticsDrilldown(actor: CrmActor, filters: {
      view?: 'personal' | 'management';
      status?: LeadStatus;
      grade?: LeadGrade;
      overdueOnly?: boolean;
    } = {}): Promise<AnalyticsDrilldownResult> {
      const view = filters.view === 'personal' ? 'personal' : 'management';
      const { items, emptyState } = await this.listLeads(actor, { ...filters, view });

      const byStatus = Object.fromEntries(LEAD_STATUSES.map(s => [s, 0])) as Record<LeadStatus, number>;
      const byGrade = Object.fromEntries(LEAD_GRADES.map(g => [g, 0])) as Record<LeadGrade, number>;
      let overdueCount = 0;

      for (const item of items) {
        byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
        byGrade[item.grade] = (byGrade[item.grade] ?? 0) + 1;
        if (item.overdue) overdueCount++;
      }

      return {
        view,
        summary: {
          total: items.length,
          overdueCount,
          byStatus,
          byGrade,
        },
        items,
        emptyState,
      };
    },

    async getStageBoard(actor: CrmActor, filters: {
      view?: 'personal' | 'management';
      grade?: LeadGrade;
    } = {}): Promise<StageBoardResult> {
      const view = filters.view === 'personal' ? 'personal' : 'management';
      const { items, emptyState } = await this.listLeads(actor, { view, grade: filters.grade });
      const grouped = new Map<LeadStatus, LeadRecord[]>();
      for (const status of LEAD_STATUSES) grouped.set(status, []);
      for (const item of items) grouped.get(item.status)?.push(item);

      return {
        view,
        columns: LEAD_STATUSES.map(status => {
          const colItems = grouped.get(status) ?? [];
          return {
            status,
            label: LEAD_STATUS_LABELS[status],
            count: colItems.length,
            items: colItems,
          };
        }),
        total: items.length,
        emptyState,
      };
    },

    async advanceStage(actor: CrmActor, input: {
      leadId: string;
      targetStatus: LeadStatus;
      expectedVersion: number;
      eventKey: string;
      reason?: string;
    }) {
      requireWritable(actor);
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      if (!isLeadStatus(input.targetStatus)) {
        throw new CrmServiceError(400, 'INVALID_STATUS');
      }
      if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
        throw new CrmServiceError(400, 'INVALID_VERSION');
      }
      const now = nowFn();

      return sql.transaction(async tx => {
        const found = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (found.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = found.rows[0];
        requireRecordAccess(actor, rowToScope(locked));

        const existing = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existing) return { ...existing, idempotent: true };

        const currentStatus = String(locked.status) as LeadStatus;
        if (!canTransitionStage(currentStatus, input.targetStatus)) {
          throw new CrmServiceError(409, 'INVALID_TRANSITION');
        }

        // Strict role & ownership check for stage progression.
        const isMgmtOrLeader = hasAnyRole(actor, LEADER_REASSIGN_ROLES);
        if (!isMgmtOrLeader) {
          const isMarketing = actor.roles.some(r => r === 'crm_marketing' || r === 'crm_ops_channel');
          const isSales = actor.roles.includes('crm_sales');
          const marketingAllowed = isMarketing
            && currentStatus === 'pending_triage'
            && (input.targetStatus === 'pending_dispatch' || input.targetStatus === 'disqualified');
          const salesAllowed = isSales
            && locked.owner_id !== null
            && String(locked.owner_id) === actor.id
            && (currentStatus === 'assigned' || currentStatus === 'qualified');
          if (!marketingAllowed && !salesAllowed) {
            throw new CrmDenied('STAGE_ROLE_OR_OWNER_FORBIDDEN');
          }
        }

        const updated = await tx.query(
          `UPDATE crm_leads
           SET status = $1, updated_at = $2, version = version + 1
           WHERE id = $3 AND version = $4
           RETURNING *`,
          [input.targetStatus, now.toISOString(), targetLeadId, input.expectedVersion],
        );
        if (updated.rows.length !== 1) {
          throw new CrmServiceError(409, 'VERSION_CONFLICT');
        }

        const { event } = await insertEventAtomic(tx, actor, {
          leadId: targetLeadId,
          eventKey,
          kind: 'stage_change',
          payload: {
            from: currentStatus,
            to: input.targetStatus,
            reason: input.reason ? (hasContactData(input.reason) ? '[REDACTED]' : input.reason.trim()) : null,
          },
        });

        return {
          lead: rowToLead(updated.rows[0], now, holidays),
          event,
          idempotent: false,
        };
      });
    },

    async convertToDeal(actor: CrmActor, input: {
      leadId: string;
      eventKey: string;
      expectedVersion?: number;
    }) {
      requireWritable(actor);
      if (!hasAnyRole(actor, CONVERT_ALLOWED_ROLES)) {
        throw new CrmDenied('CONVERT_ROLE_FORBIDDEN');
      }
      const targetLeadId = userId(input.leadId);
      const eventKey = requireNonEmptyString(input.eventKey, 'INVALID_EVENT_KEY', 128);
      const now = nowFn();

      const preRead = await sql.query('SELECT * FROM crm_leads WHERE id = $1', [targetLeadId]);
      if (preRead.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
      const preRow = preRead.rows[0];
      requireRecordAccess(actor, rowToScope(preRow));

      if (!hasAnyRole(actor, LEADER_REASSIGN_ROLES) && String(preRow.owner_id ?? '') !== actor.id) {
        throw new CrmDenied('CONVERT_OWNER_FORBIDDEN');
      }

      const preEv = await findExistingEventWithIsolation(sql, actor, eventKey, targetLeadId);
      if (preEv) {
        return {
          lead: preEv.lead,
          event: preEv.event,
          dealId: preEv.lead.convertedDealId ?? String(preEv.event.payload.dealId ?? ''),
          idempotent: true,
        };
      }

      const preStatus = String(preRow.status) as LeadStatus;
      if (preStatus === 'converted' && preRow.converted_deal_id) {
        return {
          lead: rowToLead(preRow, now, holidays),
          event: null,
          dealId: String(preRow.converted_deal_id),
          idempotent: true,
        };
      }
      if (preStatus !== 'assigned' && preStatus !== 'qualified') {
        throw new CrmServiceError(409, 'INVALID_STAGE_FOR_CONVERT');
      }

      // Honest refusal when downstream deal module is not yet ready!
      if (!deps.dealCreator) {
        throw new CrmServiceError(503, 'DEAL_DOWNSTREAM_NOT_READY', 'Downstream deals module is not ready');
      }

      return sql.transaction(async tx => {
        const lockedRes = await tx.query('SELECT * FROM crm_leads WHERE id = $1 FOR UPDATE', [targetLeadId]);
        if (lockedRes.rows.length !== 1) throw new CrmServiceError(404, 'LEAD_NOT_FOUND');
        const locked = lockedRes.rows[0];
        requireWritable(actor);
        requireRecordAccess(actor, rowToScope(locked));
        if (!hasAnyRole(actor, LEADER_REASSIGN_ROLES) && String(locked.owner_id ?? '') !== actor.id) {
          throw new CrmDenied('CONVERT_OWNER_FORBIDDEN');
        }

        const existingEv = await findExistingEventWithIsolation(tx, actor, eventKey, targetLeadId);
        if (existingEv) {
          return {
            lead: existingEv.lead,
            event: existingEv.event,
            dealId: existingEv.lead.convertedDealId ?? String(existingEv.event.payload.dealId ?? ''),
            idempotent: true,
          };
        }

        const lockedStatus = String(locked.status) as LeadStatus;
        if (lockedStatus === 'converted' && locked.converted_deal_id) {
          return {
            lead: rowToLead(locked, now, holidays),
            event: null,
            dealId: String(locked.converted_deal_id),
            idempotent: true,
          };
        }
        if (lockedStatus !== 'assigned' && lockedStatus !== 'qualified') {
          throw new CrmServiceError(409, 'INVALID_STAGE_FOR_CONVERT');
        }
        if (input.expectedVersion !== undefined && Number(locked.version) !== input.expectedVersion) {
          throw new CrmServiceError(409, 'VERSION_CONFLICT');
        }

        // Enforce unique conversion per lead via partial unique index uq_crm_lead_events_conversion.
        const convInsert = await tx.query(
          `INSERT INTO crm_lead_events (lead_id, event_key, kind, actor_id, payload)
           VALUES ($1, $2, 'convert', $3, $4::jsonb)
           ON CONFLICT (lead_id) WHERE kind = 'convert' DO NOTHING
           RETURNING *`,
          [targetLeadId, eventKey, actor.id, JSON.stringify({ status: 'converting' })],
        );

        if (convInsert.rows.length === 0) {
          const existingConv = await tx.query(
            "SELECT * FROM crm_lead_events WHERE lead_id = $1 AND kind = 'convert'",
            [targetLeadId],
          );
          const convEvent = existingConv.rows[0] ? rowToEvent(existingConv.rows[0]) : null;
          return {
            lead: rowToLead(locked, now, holidays),
            event: convEvent,
            dealId: locked.converted_deal_id
              ? String(locked.converted_deal_id)
              : String(convEvent?.payload.dealId ?? ''),
            idempotent: true,
          };
        }

        const createdDeal = await deps.dealCreator!({
          lead: rowToLead(locked, now, holidays),
          actor,
        });
        const dealId = requireNonEmptyString(createdDeal.dealId, 'INVALID_DEAL_ID', 64);

        const updatedLead = await tx.query(
          `UPDATE crm_leads
           SET status = 'converted',
               converted_deal_id = $1,
               updated_at = $2,
               version = version + 1
           WHERE id = $3
           RETURNING *`,
          [dealId, now.toISOString(), targetLeadId],
        );

        const updatedEvent = await tx.query(
          `UPDATE crm_lead_events
           SET payload = $1::jsonb
           WHERE id = $2
           RETURNING *`,
          [JSON.stringify({ dealId }), convInsert.rows[0].id],
        );

        return {
          lead: rowToLead(updatedLead.rows[0], now, holidays),
          event: rowToEvent(updatedEvent.rows[0]),
          dealId,
          idempotent: false,
        };
      });
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
