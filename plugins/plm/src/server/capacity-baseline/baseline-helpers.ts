import type { Database } from '@nocobase/database';
import { projectScope } from '../project-scope';
import {
  BASELINE_GATE_CODES,
  normalizeIsoDate,
  type BaselineGateCode,
  type BaselineMilestoneSnapshot,
  type BigIntId,
  type ProjectScheduleBaselineRecord,
  type ProjectScheduleBaselineSummary,
} from '../../shared/capacity-baseline/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  CapacityBaselineError,
  normalizePersistedRoleTitle,
  readCollectionRowsSafe,
  toIsoTimestamp,
  toPlainRow,
} from './errors';

export const MAX_PG_BIGINT = 9223372036854775807n;
const POSITIVE_INT_DIGITS_RE = /^[1-9]\d{0,18}$/;

export interface ResolvedBaselineProject {
  id: number | string;
  idStr: string;
  workItemId: string;
  projectCode: string;
  name: string;
  stage: string;
}

/**
 * Strictly validates a positive PostgreSQL BIGINT / safe integer ID.
 * Rejects non-positive, non-numeric, unsafe JS numbers, and > INT64_MAX values
 * with 400 INVALID_BIGINT_ID instead of silently falling back to 0.
 */
export function parsePositiveBigIntId(
  rawId: unknown,
  fieldLabel = 'ID',
): number | string {
  if (typeof rawId === 'number') {
    if (!Number.isSafeInteger(rawId) || rawId <= 0) {
      throw new CapacityBaselineError(
        'INVALID_BIGINT_ID',
        400,
        `${fieldLabel} 必须是正安全整数（当前值越界或非法）`,
        { field: fieldLabel },
      );
    }
    return rawId;
  }

  if (typeof rawId === 'bigint') {
    if (rawId < 1n || rawId > MAX_PG_BIGINT) {
      throw new CapacityBaselineError(
        'INVALID_BIGINT_ID',
        400,
        `${fieldLabel} 超出 PostgreSQL BIGINT 合法正整数范围`,
        { field: fieldLabel },
      );
    }
    return rawId <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rawId) : rawId.toString();
  }

  if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    if (!POSITIVE_INT_DIGITS_RE.test(trimmed)) {
      throw new CapacityBaselineError(
        'INVALID_BIGINT_ID',
        400,
        `${fieldLabel} 必须是合法正整数 ID`,
        { field: fieldLabel },
      );
    }
    const big = BigInt(trimmed);
    if (big < 1n || big > MAX_PG_BIGINT) {
      throw new CapacityBaselineError(
        'INVALID_BIGINT_ID',
        400,
        `${fieldLabel} 超出 PostgreSQL BIGINT 合法正整数范围`,
        { field: fieldLabel },
      );
    }
    return big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString();
  }

  throw new CapacityBaselineError(
    'INVALID_BIGINT_ID',
    400,
    `${fieldLabel} 缺少有效的正整数 ID`,
    { field: fieldLabel },
  );
}

function parseRawJson(raw: unknown): Record<string, any> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, any>;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Extracts node planned end date: prefers native `planned_end` column,
 * falls back to Feishu/Meegle synced `raw_json.ef` and standard aliases.
 */
export function extractNodePlannedEnd(node: Record<string, any>): string | null {
  const raw = parseRawJson(node.raw_json);
  return (
    normalizeIsoDate(node.planned_end) ??
    normalizeIsoDate(node.plannedEnd) ??
    normalizeIsoDate(raw.ef) ??
    normalizeIsoDate(raw.planned_end) ??
    normalizeIsoDate(raw.plannedEnd) ??
    normalizeIsoDate(raw.plan_end) ??
    normalizeIsoDate(raw.planEnd) ??
    null
  );
}

/**
 * Extracts node actual end date: prefers native `actual_end` column,
 * falls back to Feishu/Meegle synced `raw_json.af` and standard aliases.
 */
export function extractNodeActualEnd(node: Record<string, any>): string | null {
  const raw = parseRawJson(node.raw_json);
  return (
    normalizeIsoDate(node.actual_end) ??
    normalizeIsoDate(node.actualEnd) ??
    normalizeIsoDate(raw.af) ??
    normalizeIsoDate(raw.actual_end) ??
    normalizeIsoDate(raw.actualEnd) ??
    normalizeIsoDate(raw.finish_time) ??
    null
  );
}

export function extractNodeDelayDays(node: Record<string, any> | undefined): number {
  if (!node) return 0;
  if (node.delay_days !== null && node.delay_days !== undefined) {
    const n = Number(node.delay_days);
    if (Number.isFinite(n)) return n;
  }
  const raw = parseRawJson(node.raw_json);
  if (raw.dl !== null && raw.dl !== undefined) {
    const n = Number(raw.dl);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function parseMilestonesJson(raw: unknown): BaselineMilestoneSnapshot[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? (() => {
          try {
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })()
      : [];

  return list
    .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      nodeCode: String(item.nodeCode ?? item.node_code ?? item.nodeKey ?? item.node_key ?? ''),
      nodeKey: String(item.nodeKey ?? item.node_key ?? item.nodeCode ?? item.node_code ?? ''),
      nodeName: String(item.nodeName ?? item.node_name ?? item.name ?? ''),
      stageLabel: String(item.stageLabel ?? item.stage_label ?? ''),
      baselinePlannedEnd: normalizeIsoDate(
        item.baselinePlannedEnd ?? item.baseline_planned_end ?? null,
      ),
      baselineStatus:
        typeof item.baselineStatus === 'string'
          ? item.baselineStatus
          : typeof item.baseline_status === 'string'
            ? item.baseline_status
            : undefined,
    }));
}

export function toCanonicalBigIntId(raw: unknown): BigIntId {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'bigint' && raw >= 1n && raw <= MAX_PG_BIGINT) {
    return raw <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(raw) : raw.toString();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (POSITIVE_INT_DIGITS_RE.test(trimmed)) {
      const big = BigInt(trimmed);
      if (big >= 1n && big <= MAX_PG_BIGINT) {
        return big <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(big) : big.toString();
      }
    }
  }
  return 0;
}

export function compareBigIntIdDesc(a: BigIntId, b: BigIntId): number {
  const ba = BigInt(String(a));
  const bb = BigInt(String(b));
  if (bb > ba) return 1;
  if (bb < ba) return -1;
  return 0;
}

export function mapBaselineRow(
  raw: Record<string, any>,
  projectName = '',
): ProjectScheduleBaselineRecord {
  const gateCode = (
    BASELINE_GATE_CODES.includes(raw.gate_code) ? raw.gate_code : 'PDCP'
  ) as BaselineGateCode;
  return {
    id: toCanonicalBigIntId(raw.id),
    projectId: toCanonicalBigIntId(raw.project_id),
    projectCode: String(raw.project_code ?? ''),
    projectName: projectName || String(raw.project_code ?? ''),
    baselineTag: String(raw.baseline_tag ?? ''),
    gateCode,
    milestones: parseMilestonesJson(raw.milestones_json),
    frozenAt: toIsoTimestamp(raw.frozen_at ?? raw.created_at ?? raw.createdAt),
    frozenByUserId: String(raw.frozen_by_user_id ?? ''),
    frozenByName: normalizePersistedRoleTitle(raw.frozen_by_name, 'PMO管理员'),
    isActive: Boolean(raw.is_active),
    notes: String(raw.notes ?? ''),
    createdAt: toIsoTimestamp(raw.created_at ?? raw.createdAt),
  };
}

export function toBaselineSummary(
  rec: ProjectScheduleBaselineRecord,
): ProjectScheduleBaselineSummary {
  return {
    id: rec.id,
    projectId: rec.projectId,
    projectCode: rec.projectCode,
    projectName: rec.projectName,
    baselineTag: rec.baselineTag,
    gateCode: rec.gateCode,
    milestoneCount: rec.milestones.length,
    frozenAt: rec.frozenAt,
    frozenByName: rec.frozenByName,
    isActive: rec.isActive,
    notes: rec.notes,
  };
}

/**
 * Acquires a transaction-scoped project lock in PostgreSQL before reading or
 * rotating active schedule baselines so concurrent freeze transactions serialize cleanly.
 */
export async function acquireProjectBaselineLock(
  db: Database,
  projectId: number | string,
  transaction?: unknown,
): Promise<void> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return;
  }
  const safeId = String(parsePositiveBigIntId(projectId, '项目 ID'));
  const txOpt = transaction ? { transaction } : {};
  await db.sequelize.query(
    `SELECT pg_advisory_xact_lock(hashtextextended('rd_sched_bl:' || '${safeId}', 0))`,
    txOpt as any,
  );
}

export async function resolveProjectOrThrow(
  db: Database,
  lookup: { projectId?: BigIntId; projectCode?: string },
): Promise<ResolvedBaselineProject> {
  const rows = await readCollectionRowsSafe(db, 'rd_projects');
  const targetIdStr =
    lookup.projectId !== undefined
      ? String(parsePositiveBigIntId(lookup.projectId, '项目 ID'))
      : undefined;
  const targetCode = lookup.projectCode?.trim();

  const match = rows.find((row) => {
    if (targetIdStr !== undefined && String(row.id ?? '').trim() === targetIdStr) return true;
    if (targetCode) {
      if (String(row.work_item_id ?? '').trim() === targetCode) return true;
      if (String(row.planning_product_code ?? '').trim() === targetCode) return true;
      if (String(row.id ?? '').trim() === targetCode) return true;
    }
    return false;
  });

  if (!match) {
    if (targetIdStr || targetCode) projectScope(db)?.deny();
    throw new CapacityBaselineError(
      'PROJECT_NOT_FOUND',
      404,
      `未找到目标研发项目（projectId=${targetIdStr ?? '-'}, projectCode=${targetCode ?? '-'}）`,
    );
  }

  const safeProjectId = parsePositiveBigIntId(match.id, '项目 ID');
  const idStr = String(safeProjectId);
  const workItemId = String(match.work_item_id ?? idStr).trim();
  const projectCode =
    String(match.planning_product_code ?? '').trim() || workItemId || `PRJ-${idStr}`;
  return {
    id: safeProjectId,
    idStr,
    workItemId,
    projectCode,
    name: String(match.name ?? projectCode),
    stage: String(match.stage ?? ''),
  };
}

export async function loadProjectWorkflowNodes(
  db: Database,
  project: ResolvedBaselineProject,
  transaction?: unknown,
): Promise<Array<Record<string, any>>> {
  const nodeCol = db.getCollection('rd_workflow_nodes');
  if (!nodeCol?.model || typeof nodeCol.model.findAll !== 'function') {
    throw new CapacityBaselineError(
      'WORKFLOW_NODES_UNAVAILABLE',
      503,
      '流程节点表 rd_workflow_nodes 尚未初始化',
    );
  }

  const txOpt = transaction ? { transaction } : {};
  const allRows = (await nodeCol.model.findAll({ ...txOpt })).map(toPlainRow);
  const candidateKeys = new Set([
    project.workItemId,
    project.projectCode,
    project.idStr,
  ]);

  return allRows
    .filter((row) => {
      const ref = String(row.project_work_item_id ?? '').trim();
      if (!candidateKeys.has(ref)) return false;
      return !Boolean(row.is_tailored_out);
    })
    .sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0));
}
