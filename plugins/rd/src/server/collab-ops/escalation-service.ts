import type { Database } from '@nocobase/database';
import {
  buildEntityDeepLink,
  buildEscalationDedupeKey,
  ESCALATION_SCAN_ENTITY_TYPES,
  EscalationLogsListRequestSchema,
  EscalationScanRequestSchema,
  type DeliveryMode,
  type EscalationDeliveryBreakdown,
  type EscalationEntityType,
  type EscalationLevel,
  type EscalationLevelBreakdown,
  type EscalationLogRecord,
  type EscalationLogsListResponse,
  type EscalationScanEntityType,
  type EscalationScanSummary,
  type FeishuDispatchOutcome,
} from '../../shared/collab-ops/index';
import {
  CollabOpsError,
  requireCollabCollection,
  toIsoTimestamp,
  toPlainRow,
} from './errors';
import {
  buildEscalationFeishuCard,
  dispatchFeishuCardSafely,
  readFeishuGuardPolicy,
  toPolicySnapshot,
  type FeishuDispatchOptions,
} from './feishu-dispatch-guard';

const CLOSED_TASK_STATUSES = new Set(['done', 'cancelled', 'canceled', 'closed', 'completed']);
const CLOSED_ISSUE_STATUSES = new Set(['closed', 'ignored', 'resolved', 'done', 'cancelled']);
const CLOSED_NODE_STATUSES = new Set(['finished', 'done', 'completed', 'cancelled']);

interface EscalationCandidate {
  entityType: EscalationScanEntityType;
  entityId: string;
  entityTitle: string;
  dueDate: string;
  overdueDays: number;
  escalationLevel: EscalationLevel;
  recipientName: string;
  recipientOpenId: string | null;
  projectId?: string;
}

let scanInFlight = false;

export function isEscalationScanInFlight(): boolean {
  return scanInFlight;
}

export function resetEscalationScanStateForTests(): void {
  scanInFlight = false;
}

/**
 * Formats a Date as an Asia/Shanghai (UTC+8) calendar date string `YYYY-MM-DD`.
 */
export function formatRunDateShanghai(now: Date = new Date()): string {
  const shanghaiMs = now.getTime() + 8 * 60 * 60 * 1000;
  const d = new Date(shanghaiMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseCalendarDate(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const str = String(raw).trim();
  if (!str) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(str);
  if (match) return match[1]!;
  const dt = new Date(str);
  if (Number.isFinite(dt.getTime())) return dt.toISOString().slice(0, 10);
  return null;
}

function calendarDayEpoch(yyyyMmDd: string): number {
  const [y, m, d] = yyyyMmDd.split('-').map((v) => Number.parseInt(v, 10));
  return Date.UTC(y!, (m! || 1) - 1, d! || 1);
}

export interface EscalationThresholdRule {
  /** Minimum overdueDays (negative = days remaining before due) to trigger L1_soon. */
  l1MinOverdueDays: number;
  /** Minimum overdueDays (negative = days remaining before due) to trigger L2_overdue. */
  l2MinOverdueDays: number;
  /** Minimum overdueDays (negative = days remaining before due) to trigger L3_manager. */
  l3MinOverdueDays: number;
}

export type EscalationThresholdsByEntity = Record<
  EscalationScanEntityType,
  EscalationThresholdRule
>;

export const DEFAULT_ESCALATION_THRESHOLDS: EscalationThresholdsByEntity = {
  task: { l1MinOverdueDays: -3, l2MinOverdueDays: 1, l3MinOverdueDays: 4 },
  issue: { l1MinOverdueDays: -3, l2MinOverdueDays: 1, l3MinOverdueDays: 4 },
  review_node: { l1MinOverdueDays: -3, l2MinOverdueDays: 1, l3MinOverdueDays: 4 },
  compliance_cert: { l1MinOverdueDays: -90, l2MinOverdueDays: -30, l3MinOverdueDays: -7 },
};

function classifyOverdueDays(
  overdueDays: number,
  threshold: EscalationThresholdRule,
): { level: EscalationLevel; overdueDays: number } | null {
  if (overdueDays >= threshold.l3MinOverdueDays) {
    return { level: 'L3_manager', overdueDays };
  }
  if (overdueDays >= threshold.l2MinOverdueDays) {
    return { level: 'L2_overdue', overdueDays };
  }
  if (overdueDays >= threshold.l1MinOverdueDays) {
    return { level: 'L1_soon', overdueDays };
  }
  return null;
}

/**
 * Evaluates escalation tier based on due date vs `runDate` and entity-specific thresholds.
 * Default (`task` / `issue` / `review_node`):
 * - 0..3 days remaining (`-3 <= overdueDays <= 0`) => `L1_soon`
 * - 1..3 days overdue (`1 <= overdueDays <= 3`)    => `L2_overdue`
 * - >3 days overdue (`overdueDays > 3`)            => `L3_manager`
 * For `compliance_cert`:
 * - <=90 days remaining (`-90 <= overdueDays < -30`) => `L1_soon`
 * - <=30 days remaining (`-30 <= overdueDays < -7`)  => `L2_overdue`
 * - <=7 days remaining or expired (`overdueDays >= -7`) => `L3_manager`
 */
export function classifyEscalationByDates(
  dueDate: string,
  runDate: string,
  thresholdOrEntity: EscalationThresholdRule | EscalationScanEntityType = DEFAULT_ESCALATION_THRESHOLDS.task,
): { level: EscalationLevel; overdueDays: number } | null {
  const threshold =
    typeof thresholdOrEntity === 'string'
      ? DEFAULT_ESCALATION_THRESHOLDS[thresholdOrEntity]
      : thresholdOrEntity;
  const diffMs = calendarDayEpoch(runDate) - calendarDayEpoch(dueDate);
  const overdueDays = Math.round(diffMs / (24 * 60 * 60 * 1000));
  return classifyOverdueDays(overdueDays, threshold);
}

async function loadEscalationThresholds(db: Database): Promise<EscalationThresholdsByEntity> {
  const result: EscalationThresholdsByEntity = {
    task: { ...DEFAULT_ESCALATION_THRESHOLDS.task },
    issue: { ...DEFAULT_ESCALATION_THRESHOLDS.issue },
    review_node: { ...DEFAULT_ESCALATION_THRESHOLDS.review_node },
    compliance_cert: { ...DEFAULT_ESCALATION_THRESHOLDS.compliance_cert },
  };
  try {
    const col = db.getCollection?.('rd_admin_configs');
    if (!col?.model) return result;
    const row =
      typeof col.model.findOne === 'function'
        ? await col.model.findOne({ where: { module: 'escalation_policy' }, raw: true })
        : typeof col.model.findAll === 'function'
          ? (await col.model.findAll({ where: { module: 'escalation_policy' }, raw: true }))?.[0]
          : null;
    if (!row) return result;
    const plain = toPlainRow(row);
    const payload = plain.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return result;
    const rawThresholds =
      'thresholds' in payload &&
      payload.thresholds &&
      typeof payload.thresholds === 'object' &&
      !Array.isArray(payload.thresholds)
        ? (payload.thresholds as Record<string, unknown>)
        : (payload as Record<string, unknown>);
    for (const entityType of ESCALATION_SCAN_ENTITY_TYPES) {
      const candidate = rawThresholds[entityType];
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
      const rec = candidate as Record<string, unknown>;
      const l1 = Number(rec.l1MinOverdueDays);
      const l2 = Number(rec.l2MinOverdueDays);
      const l3 = Number(rec.l3MinOverdueDays);
      if (Number.isFinite(l1) && Number.isFinite(l2) && Number.isFinite(l3) && l1 <= l2 && l2 <= l3) {
        result[entityType] = {
          l1MinOverdueDays: Math.trunc(l1),
          l2MinOverdueDays: Math.trunc(l2),
          l3MinOverdueDays: Math.trunc(l3),
        };
      }
    }
  } catch (error) {
    const e = error as { original?: { code?: string }; code?: string; message?: string };
    if (
      !['42P01', '42703'].includes(e.original?.code ?? e.code ?? '') &&
      !/does not exist|no such (table|column)|not registered|unknown (table|collection)/i.test(
        e.message ?? '',
      )
    ) {
      throw error;
    }
  }
  return result;
}

function pickString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

async function readCollectionRowsSafe(db: Database, name: string): Promise<Array<Record<string, any>>> {
  const col = db.getCollection(name);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  const rows = await col.model.findAll({});
  return Array.isArray(rows) ? rows.map(toPlainRow) : [];
}

async function collectTaskCandidates(
  db: Database,
  runDate: string,
  threshold: EscalationThresholdRule,
): Promise<{ scanned: number; candidates: EscalationCandidate[] }> {
  const seenIds = new Set<string>();
  const rows = [
    ...(await readCollectionRowsSafe(db, 'rd_tasks')),
    ...(await readCollectionRowsSafe(db, 'rd_ipd_tasks')),
  ];
  const candidates: EscalationCandidate[] = [];

  for (const row of rows) {
    const status = String(row.status ?? '').trim().toLowerCase();
    if (CLOSED_TASK_STATUSES.has(status)) continue;

    const entityId = pickString(row.task_code, row.code, row.id !== undefined ? String(row.id) : '');
    if (!entityId || seenIds.has(entityId)) continue;
    seenIds.add(entityId);

    const dueDate = parseCalendarDate(row.due_date ?? row.planned_end ?? row.target_date);
    if (!dueDate) continue;

    const classified = classifyEscalationByDates(dueDate, runDate, threshold);
    if (!classified) continue;

    const isManagerLevel = classified.level === 'L3_manager';
    const recipientName = isManagerLevel
      ? pickString(row.manager_name, row.project_manager_name, 'PDT经理（项目经理）')
      : pickString(row.assignee_name, row.owner_name, row.owner_role, '研发工程师');
    const recipientOpenId = isManagerLevel
      ? pickString(row.manager_open_id, row.project_manager_open_id) || null
      : pickString(row.assignee_open_id, row.owner_open_id, row.recipient_open_id) || null;

    candidates.push({
      entityType: 'task',
      entityId,
      entityTitle: pickString(row.title, row.name, `研发任务 ${entityId}`),
      dueDate,
      overdueDays: classified.overdueDays,
      escalationLevel: classified.level,
      recipientName,
      recipientOpenId,
      projectId: pickString(row.project_id) || undefined,
    });
  }

  return { scanned: rows.length, candidates };
}

async function collectIssueCandidates(
  db: Database,
  runDate: string,
  threshold: EscalationThresholdRule,
): Promise<{ scanned: number; candidates: EscalationCandidate[] }> {
  const seenIds = new Set<string>();
  const rows = [
    ...(await readCollectionRowsSafe(db, 'rd_issues')),
    ...(await readCollectionRowsSafe(db, 'rd_ipd_issues')),
    ...(await readCollectionRowsSafe(db, 'rd_insights_issues')),
  ];
  const candidates: EscalationCandidate[] = [];

  for (const row of rows) {
    const status = String(row.status ?? '').trim().toLowerCase();
    if (CLOSED_ISSUE_STATUSES.has(status)) continue;

    const entityId = pickString(row.issue_code, row.issue_no, row.id !== undefined ? String(row.id) : '');
    if (!entityId || seenIds.has(entityId)) continue;
    seenIds.add(entityId);

    const dueDate = parseCalendarDate(row.due_date ?? row.planned_end ?? row.target_close_date);
    if (!dueDate) continue;

    const classified = classifyEscalationByDates(dueDate, runDate, threshold);
    if (!classified) continue;

    const isManagerLevel = classified.level === 'L3_manager';
    const recipientName = isManagerLevel
      ? pickString(row.manager_name, row.project_manager_name, 'PDT经理（项目经理）')
      : pickString(row.owner_name, row.assignee_name, '整改责任人');
    const recipientOpenId = isManagerLevel
      ? pickString(row.manager_open_id, row.project_manager_open_id) || null
      : pickString(row.owner_open_id, row.assignee_open_id, row.recipient_open_id) || null;

    candidates.push({
      entityType: 'issue',
      entityId,
      entityTitle: pickString(row.title, `研发问题 ${entityId}`),
      dueDate,
      overdueDays: classified.overdueDays,
      escalationLevel: classified.level,
      recipientName,
      recipientOpenId,
      projectId: pickString(row.project_id) || undefined,
    });
  }

  return { scanned: rows.length, candidates };
}

async function collectReviewNodeCandidates(
  db: Database,
  runDate: string,
  threshold: EscalationThresholdRule,
): Promise<{ scanned: number; candidates: EscalationCandidate[] }> {
  const rows = await readCollectionRowsSafe(db, 'rd_workflow_nodes');
  const candidates: EscalationCandidate[] = [];

  for (const row of rows) {
    const status = String(row.status ?? '').trim().toLowerCase();
    if (CLOSED_NODE_STATUSES.has(status) || row.is_tailored_out === true) continue;

    const projectId = pickString(row.project_work_item_id, row.project_id);
    const nodeKey = pickString(row.node_key, row.code, row.id !== undefined ? String(row.id) : '');
    if (!nodeKey) continue;
    const entityId = projectId ? `${projectId}:${nodeKey}` : nodeKey;

    const dueDate = parseCalendarDate(row.planned_end ?? row.due_date);
    let classified: { level: EscalationLevel; overdueDays: number } | null = null;
    let effectiveDueDate = dueDate ?? runDate;

    if (dueDate) {
      classified = classifyEscalationByDates(dueDate, runDate, threshold);
    } else if (typeof row.delay_days === 'number' && row.delay_days > 0) {
      const delay = Math.round(row.delay_days);
      classified = classifyOverdueDays(delay, threshold);
      const inferredMs = calendarDayEpoch(runDate) - delay * 24 * 60 * 60 * 1000;
      effectiveDueDate = new Date(inferredMs).toISOString().slice(0, 10);
    }

    if (!classified) continue;

    const isManagerLevel = classified.level === 'L3_manager';
    const recipientName = isManagerLevel
      ? pickString(row.manager_name, 'PDT经理（项目经理）')
      : pickString(row.owner_name, row.owner_role, '节点责任人');
    const recipientOpenId = isManagerLevel
      ? pickString(row.manager_open_id, row.project_manager_open_id) || null
      : pickString(row.owner_open_id, row.recipient_open_id) || null;

    candidates.push({
      entityType: 'review_node',
      entityId,
      entityTitle: pickString(row.name, row.code, nodeKey),
      dueDate: effectiveDueDate,
      overdueDays: classified.overdueDays,
      escalationLevel: classified.level,
      recipientName,
      recipientOpenId,
      projectId: projectId || undefined,
    });
  }

  return { scanned: rows.length, candidates };
}

async function collectComplianceCertCandidates(
  db: Database,
  runDate: string,
  threshold: EscalationThresholdRule,
): Promise<{ scanned: number; candidates: EscalationCandidate[] }> {
  const rows = await readCollectionRowsSafe(db, 'rd_plm_compliance_certs');
  const candidates: EscalationCandidate[] = [];

  for (const row of rows) {
    const entityId = pickString(row.cert_no, row.id !== undefined ? String(row.id) : '');
    if (!entityId) continue;

    const dueDate = parseCalendarDate(row.expires_at);
    if (!dueDate) continue;

    const classified = classifyEscalationByDates(dueDate, runDate, threshold);
    if (!classified) continue;

    const isManagerLevel = classified.level === 'L3_manager';
    const recipientName = isManagerLevel
      ? pickString(row.manager_name, 'PDT经理（项目经理）')
      : pickString(row.owner_name, '质量合规负责人');
    const recipientOpenId = isManagerLevel
      ? pickString(row.manager_open_id) || null
      : pickString(row.owner_open_id, row.recipient_open_id) || null;

    const certType = pickString(row.cert_type, '合规认证');
    const product = pickString(row.product_name, row.material);
    candidates.push({
      entityType: 'compliance_cert',
      entityId,
      entityTitle: product ? `${certType} · ${product}` : `${certType} ${entityId}`,
      dueDate,
      overdueDays: classified.overdueDays,
      escalationLevel: classified.level,
      recipientName,
      recipientOpenId,
    });
  }

  return { scanned: rows.length, candidates };
}

function emptyDeliveryBreakdown(): EscalationDeliveryBreakdown {
  return {
    dry_run: 0,
    allowlist_sent: 0,
    blocked_non_allowlist: 0,
    live_sent: 0,
  };
}

function emptyLevelBreakdown(): EscalationLevelBreakdown {
  return {
    L1_soon: 0,
    L2_overdue: 0,
    L3_manager: 0,
  };
}

/**
 * Runs an idempotent, single-flight-locked overdue & expiring-soon escalation scan across
 * `rd_tasks`/`rd_ipd_tasks`, `rd_issues`/`rd_ipd_issues`, `rd_workflow_nodes`, and
 * `rd_plm_compliance_certs`. All outbound notifications route through `dispatchFeishuCardSafely`.
 */
export async function runEscalationScan(
  db: Database,
  rawInput: unknown = {},
  options: FeishuDispatchOptions & { baseUrl?: string; actorName?: string } = {},
): Promise<EscalationScanSummary> {
  const parsed = EscalationScanRequestSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new CollabOpsError(
      'INVALID_SCAN_INPUT',
      400,
      `超期扫描参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }
  if (scanInFlight) {
    throw new CollabOpsError(
      'ESCALATION_SCAN_IN_FLIGHT',
      409,
      '已有超期催办扫描任务正在执行中，请稍候完成后再试',
    );
  }

  scanInFlight = true;
  try {
    const input = parsed.data;
    const now = options.now ?? new Date();
    const runDate = input.asOfDate ?? formatRunDateShanghai(now);
    const selectedTypes = new Set<EscalationScanEntityType>(
      input.entityTypes ?? ESCALATION_SCAN_ENTITY_TYPES,
    );

    const scannedCounts: Record<EscalationScanEntityType, number> = {
      task: 0,
      issue: 0,
      review_node: 0,
      compliance_cert: 0,
    };
    const allCandidates: EscalationCandidate[] = [];

    const thresholds = await loadEscalationThresholds(db);

    if (selectedTypes.has('task')) {
      const res = await collectTaskCandidates(db, runDate, thresholds.task);
      scannedCounts.task = res.scanned;
      allCandidates.push(...res.candidates);
    }
    if (selectedTypes.has('issue')) {
      const res = await collectIssueCandidates(db, runDate, thresholds.issue);
      scannedCounts.issue = res.scanned;
      allCandidates.push(...res.candidates);
    }
    if (selectedTypes.has('review_node')) {
      const res = await collectReviewNodeCandidates(db, runDate, thresholds.review_node);
      scannedCounts.review_node = res.scanned;
      allCandidates.push(...res.candidates);
    }
    if (selectedTypes.has('compliance_cert')) {
      const res = await collectComplianceCertCandidates(db, runDate, thresholds.compliance_cert);
      scannedCounts.compliance_cert = res.scanned;
      allCandidates.push(...res.candidates);
    }

    const boundedCandidates = allCandidates.slice(0, input.limit);
    const deliveryBreakdown = emptyDeliveryBreakdown();
    const levelBreakdown = emptyLevelBreakdown();
    const dispatches: FeishuDispatchOutcome[] = [];
    let createdLogs = 0;
    let skippedDuplicateCount = 0;

    for (const item of boundedCandidates) {
      const dedupeKey = buildEscalationDedupeKey(
        runDate,
        item.entityType,
        item.entityId,
        item.escalationLevel,
      );
      const deepLink = buildEntityDeepLink(item.entityType, item.entityId, {
        baseUrl: options.baseUrl,
        projectId: item.projectId,
      });
      const card = buildEscalationFeishuCard({
        entityType: item.entityType,
        entityId: item.entityId,
        entityTitle: item.entityTitle,
        escalationLevel: item.escalationLevel,
        recipientName: item.recipientName,
        dueDate: item.dueDate,
        overdueDays: item.overdueDays,
        deepLink,
      });

      const outcome = await dispatchFeishuCardSafely(
        db,
        {
          dedupeKey,
          entityType: item.entityType,
          entityId: item.entityId,
          escalationLevel: item.escalationLevel,
          recipientName: item.recipientName,
          recipientOpenId: item.recipientOpenId,
          deepLink,
          card,
          dryRun: input.dryRun,
          metadata: {
            kind: 'overdue_escalation',
            runDate,
            dueDate: item.dueDate,
            overdueDays: item.overdueDays,
            entityTitle: item.entityTitle,
            triggeredBy: options.actorName ?? '系统扫描',
          },
        },
        options,
      );

      dispatches.push(outcome);
      if (outcome.deduped) {
        skippedDuplicateCount++;
      } else {
        createdLogs++;
        deliveryBreakdown[outcome.deliveryMode]++;
        levelBreakdown[outcome.escalationLevel]++;
      }
    }

    const policy = readFeishuGuardPolicy(options.env);
    return {
      runDate,
      dryRunRequested: input.dryRun,
      policySnapshot: toPolicySnapshot(policy),
      scannedCounts,
      candidatesFound: boundedCandidates.length,
      createdLogs,
      skippedDuplicateCount,
      deliveryBreakdown,
      levelBreakdown,
      dispatches,
    };
  } finally {
    scanInFlight = false;
  }
}

function mapEscalationLogRow(rawRow: unknown): EscalationLogRecord {
  const row = toPlainRow(rawRow);
  return {
    id: Number(row.id),
    dedupeKey: String(row.dedupe_key ?? ''),
    entityType: String(row.entity_type ?? 'task') as EscalationEntityType,
    entityId: String(row.entity_id ?? ''),
    escalationLevel: (String(row.escalation_level ?? 'L1_soon') as EscalationLevel),
    recipientName: String(row.recipient_name ?? '研发工程师'),
    recipientOpenId: row.recipient_open_id ? String(row.recipient_open_id) : null,
    deepLink: String(row.deep_link ?? ''),
    deliveryMode: (String(row.delivery_mode ?? 'dry_run') as DeliveryMode),
    payload:
      row.payload_json && typeof row.payload_json === 'object'
        ? (row.payload_json as Record<string, unknown>)
        : {},
    createdAt: toIsoTimestamp(row.created_at ?? row.createdAt),
  };
}

export async function listEscalationLogs(
  db: Database,
  rawInput: unknown = {},
  options: { env?: Record<string, string | undefined> } = {},
): Promise<EscalationLogsListResponse> {
  const parsed = EscalationLogsListRequestSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new CollabOpsError(
      'INVALID_ESCALATION_LOG_QUERY',
      400,
      `催办审计日志查询参数无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }
  const { escalationLevel, deliveryMode, entityType, entityId, q, page, pageSize } = parsed.data;
  const col = requireCollabCollection(db, 'rd_escalation_logs');

  const rows = await col.model.findAll({});
  const allMapped = rows.map(mapEscalationLogRow).filter(row => row.entityType !== 'timesheet');

  const deliveryBreakdown = emptyDeliveryBreakdown();
  const levelBreakdown = emptyLevelBreakdown();
  for (const row of allMapped) {
    if (row.deliveryMode in deliveryBreakdown) {
      deliveryBreakdown[row.deliveryMode]++;
    }
    if (row.escalationLevel in levelBreakdown) {
      levelBreakdown[row.escalationLevel]++;
    }
  }

  const keyword = q?.trim().toLowerCase() ?? '';
  const filtered = allMapped
    .filter((row) => {
      if (escalationLevel && row.escalationLevel !== escalationLevel) return false;
      if (deliveryMode && row.deliveryMode !== deliveryMode) return false;
      if (entityType && row.entityType !== entityType) return false;
      if (entityId && row.entityId !== entityId) return false;
      if (keyword) {
        const hay = `${row.dedupeKey} ${row.entityId} ${row.recipientName} ${row.deepLink}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const tDiff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      if (tDiff !== 0) return tDiff;
      return b.id - a.id;
    });

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);
  const policy = readFeishuGuardPolicy(options.env);

  return {
    items,
    total,
    page,
    pageSize,
    hasMore: start + items.length < total,
    policySnapshot: toPolicySnapshot(policy),
    deliveryBreakdown,
    levelBreakdown,
  };
}
