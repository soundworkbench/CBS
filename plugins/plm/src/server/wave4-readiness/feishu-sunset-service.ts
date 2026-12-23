import { memberIds } from './sunset-controls';
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync } from 'node:fs';
import type { Database } from '@nocobase/database';
import type {
  FeishuSunsetCheckItem,
  FeishuSunsetProjectBreakdown,
  FeishuSunsetReadinessReport,
  SunsetCheckStatus,
} from '../../shared/wave4-readiness/index';
import {
  DEMO_3D_SAMPLE_FILE_ID,
  DEMO_3D_SAMPLE_SAP_CODE,
  SAMPLE_STEP_MATERIALIZED_KEY,
} from '../plm/vault-common';
import {
  createVaultStorageAdapter,
  type VaultStorageAdapter,
} from '../vault-storage-adapter';
import { getOptionalModel, toPlain } from './errors';

/**
 * Computes the Feishu Project (Meegle) Sunset Readiness Dashboard strictly from
 * live database tables (`rd_projects`, `rd_workflow_nodes`, `rd_ipd_tasks`,
 * `rd_ipd_issues`, `rd_ipd_timesheets`, `rd_plm_files`) + real vault object integrity.
 *
 * Security & Integrity Rules:
 * - Distinguishes missing/failing data sources (`unverified`) from genuine zero records.
 * - Scopes workflow gates strictly to production native projects (excludes test/orphan rows).
 * - Excludes demo & `seed/` synthetic files; verifies real object existence + SHA-256 integrity
 *   without falsely excluding migrated historical production drawings (e.g. source batch migrations).
 * - Blocks `ready_to_sunset` if ANY source is unverified OR ANY single check lacks minimum evidence.
 */

const CLOSED_PROJECT_STATUSES = new Set(['done', 'archived', 'closed', 'completed', '已结束', '已结项']);
const COMPLETED_GATE_STATUSES = new Set(['done', 'finished', 'approved', 'passed', '已完成']);
const ACTIVE_OR_DONE_GATE_STATUSES = new Set([
  'done',
  'finished',
  'approved',
  'passed',
  '已完成',
  'in_progress',
  'doing',
  'pre_review',
  '进行中',
]);
const CONTROLLED_DRAWING_CATEGORIES = new Set(['native_cad', 'step_3d', 'pdf_2d', 'gerber']);
const STRICT_SHA256_RE = /^[0-9a-fA-F]{64}$/;
const MIN_PER_CHECK_RATE_FOR_SUNSET = 60;
const LOCAL_HASH_CACHE_THRESHOLD = 200;

const localSha256Cache = new Map<string, string>();

interface TableFetchResult {
  ok: boolean;
  rows: Record<string, any>[];
  reason?: string;
}

export interface FeishuSunsetOptions {
  vaultAdapter?: VaultStorageAdapter;
  env?: Record<string, string | undefined>;
}

async function fetchTableVerified(
  db: Database,
  collectionName: string,
): Promise<TableFetchResult> {
  const model = getOptionalModel(db, collectionName);
  if (!model || typeof model.findAll !== 'function') {
    return { ok: false, rows: [], reason: `表 ${collectionName} 未注册或模型不可用` };
  }
  try {
    const rows = await model.findAll({});
    if (!Array.isArray(rows)) {
      return { ok: false, rows: [], reason: `表 ${collectionName} 返回非数组结果` };
    }
    return { ok: true, rows: rows.map(toPlain) };
  } catch {
    return { ok: false, rows: [], reason: `表 ${collectionName} 查询失败` };
  }
}

function isNativeProjectRow(row: Record<string, any>): boolean {
  const source = String(row.source ?? '').trim().toLowerCase();
  const dataSource = String(row.data_source ?? '').trim().toLowerCase();
  const workItemId = String(row.work_item_id ?? '').trim();
  if (source === 'native' || dataSource === 'native') return true;
  if (source === 'meegle' || dataSource === 'live') return false;
  return workItemId.startsWith('IPD-');
}

function isClosedProjectRow(row: Record<string, any>): boolean {
  const status = String(row.status ?? '').trim().toLowerCase();
  return CLOSED_PROJECT_STATUSES.has(status) || CLOSED_PROJECT_STATUSES.has(String(row.status ?? '').trim());
}

function toPercent(numerator: number, denominator: number): number {
  if (denominator <= 0 || numerator <= 0) return 0;
  return Math.min(100, Math.round((numerator / denominator) * 1000) / 10);
}

function resolveCheckStatus(dataVerified: boolean, rate: number, numerator: number): SunsetCheckStatus {
  if (!dataVerified) return 'unverified';
  if (rate >= 80 && numerator > 0) return 'ready';
  if (numerator > 0 || rate > 0) return 'in_progress';
  return 'not_started';
}

/**
 * Identifies built-in demo STEP samples and `seed/` synthetic files (matching
 * `vault-version-service.ts:391`) so synthetic files never pollute production readiness.
 */
function isDemoOrSyntheticVaultFile(f: Record<string, any>): boolean {
  const fileId = String(f.file_id ?? '').trim();
  const sapCode = String(f.sap_code ?? '').trim();
  const storageKey = String(f.storage_key ?? '').trim();
  const uploadedBy = String(f.uploaded_by ?? '').trim();
  return (
    fileId === DEMO_3D_SAMPLE_FILE_ID ||
    sapCode === DEMO_3D_SAMPLE_SAP_CODE ||
    storageKey === SAMPLE_STEP_MATERIALIZED_KEY ||
    storageKey.startsWith('seed/') ||
    storageKey.startsWith('demo/') ||
    /^DEMO[-_]|^SEED[-_]/i.test(fileId) ||
    uploadedBy.includes('系统预置')
  );
}

async function computeFileSha256(absPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(absPath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

type ObjectVerifyOutcome = 'ok' | 'missing' | 'mismatch' | 'storage_unavailable';

async function verifyVaultDrawingIntegrity(
  adapter: VaultStorageAdapter,
  storageKey: string,
  expectedSha256: string,
  allowStatCache: boolean,
): Promise<ObjectVerifyOutcome> {
  const expected = expectedSha256.trim().toLowerCase();
  if (!storageKey || !STRICT_SHA256_RE.test(expected)) return 'mismatch';

  const resolveRead =
    typeof adapter.resolveReadPath === 'function'
      ? adapter.resolveReadPath.bind(adapter)
      : typeof adapter.resolveLocalPath === 'function'
        ? adapter.resolveLocalPath.bind(adapter)
        : null;
  if (adapter.driver === 'local' && resolveRead) {
    let absPath: string;
    try {
      absPath = resolveRead(storageKey);
    } catch {
      return 'missing';
    }
    const st = lstatSync(absPath, { throwIfNoEntry: false });
    if (!st || st.isSymbolicLink() || !st.isFile() || st.size <= 0) {
      return 'missing';
    }
    const cacheKey = `${absPath}::${st.mtimeMs}::${st.ctimeMs}::${st.size}`;
    let actualSha = allowStatCache ? localSha256Cache.get(cacheKey) : undefined;
    if (!actualSha) {
      try {
        actualSha = await computeFileSha256(absPath);
      } catch {
        return 'missing';
      }
      if (allowStatCache) {
        if (localSha256Cache.size > 20000) localSha256Cache.clear();
        localSha256Cache.set(cacheKey, actualSha);
      }
    }
    return actualSha === expected ? 'ok' : 'mismatch';
  }

  try {
    const exists = await adapter.exists(storageKey);
    if (!exists) return 'missing';
    const buf = await adapter.getObject(storageKey);
    if (!buf || buf.length <= 0) return 'missing';
    const actualSha = createHash('sha256').update(buf).digest('hex');
    return actualSha === expected ? 'ok' : 'mismatch';
  } catch (err: any) {
    const code = String(err?.code ?? '');
    if (code === 'VAULT_BLOB_MISSING' || code === 'INVALID_STORAGE_KEY' || code === 'PATH_TRAVERSAL_BLOCKED') {
      return 'missing';
    }
    return 'storage_unavailable';
  }
}

export async function getFeishuSunsetReadiness(
  db: Database,
  options: FeishuSunsetOptions = {},
): Promise<FeishuSunsetReadinessReport> {
  const [projectsRes, nodesRes, tasksRes, issuesRes, timesheetsRes, filesRes] = await Promise.all([
    fetchTableVerified(db, 'rd_projects'),
    fetchTableVerified(db, 'rd_workflow_nodes'),
    fetchTableVerified(db, 'rd_ipd_tasks'),
    fetchTableVerified(db, 'rd_ipd_issues'),
    fetchTableVerified(db, 'rd_ipd_timesheets'),
    fetchTableVerified(db, 'rd_plm_files'),
  ]);

  const unverifiedTables: string[] = [];
  const tableResults: Array<[string, TableFetchResult]> = [
    ['rd_projects', projectsRes],
    ['rd_workflow_nodes', nodesRes],
    ['rd_ipd_tasks', tasksRes],
    ['rd_ipd_issues', issuesRes],
    ['rd_ipd_timesheets', timesheetsRes],
    ['rd_plm_files', filesRes],
  ];
  for (const [name, res] of tableResults) {
    if (!res.ok) unverifiedTables.push(name);
  }

  let testProjectCount = 0;
  const prodProjects: Record<string, any>[] = [];
  for (const proj of projectsRes.rows) {
    if (proj.is_test === true) {
      testProjectCount += 1;
      continue;
    }
    prodProjects.push(proj);
  }

  const nativeProjects: Record<string, any>[] = [];
  const legacyProjects: Record<string, any>[] = [];
  for (const proj of prodProjects) {
    if (isNativeProjectRow(proj)) nativeProjects.push(proj);
    else legacyProjects.push(proj);
  }

  const nativeProjectIds = new Set(
    nativeProjects.map((p) => String(p.work_item_id ?? p.id ?? '').trim()).filter(Boolean),
  );
  const prodProjectIds = new Set(
    prodProjects.map((p) => String(p.work_item_id ?? p.id ?? '').trim()).filter(Boolean),
  );

  const nativeOpenCount = nativeProjects.filter((p) => !isClosedProjectRow(p)).length;
  const nativeClosedCount = nativeProjects.length - nativeOpenCount;
  const legacyFeishuOpenCount = legacyProjects.filter((p) => !isClosedProjectRow(p)).length;
  const legacyFeishuClosedCount = legacyProjects.length - legacyFeishuOpenCount;

  const projectBreakdown: FeishuSunsetProjectBreakdown = {
    totalProductionProjects: prodProjects.length,
    nativeProjectCount: nativeProjects.length,
    nativeOpenCount,
    nativeClosedCount,
    legacyFeishuTotalCount: legacyProjects.length,
    legacyFeishuOpenCount,
    legacyFeishuClosedCount,
    testProjectCount,
  };

  // 1. Native IPD project creation coverage among currently open production projects
  const totalOpenProjects = nativeOpenCount + legacyFeishuOpenCount;
  const nativeCreationDenom = totalOpenProjects > 0 ? totalOpenProjects : prodProjects.length;
  const nativeCreationNum = totalOpenProjects > 0 ? nativeOpenCount : nativeProjects.length;
  const nativeCreationRate = projectsRes.ok ? toPercent(nativeCreationNum, nativeCreationDenom) : 0;

  // 2. Stage gate review execution strictly scoped to production native projects
  const gatesVerified = projectsRes.ok && nodesRes.ok;
  const nativeGateNodes = gatesVerified
    ? nodesRes.rows.filter((n) => {
        const isGate = String(n.node_type ?? '').trim().toLowerCase() === 'gate';
        const projId = String(n.project_work_item_id ?? '').trim();
        return isGate && Boolean(projId) && nativeProjectIds.has(projId) && n.is_tailored_out !== true;
      })
    : [];
  const progressedGateNodes = nativeGateNodes.filter((n) => {
    const st = String(n.status ?? '').trim().toLowerCase();
    return ACTIVE_OR_DONE_GATE_STATUSES.has(st) || COMPLETED_GATE_STATUSES.has(st);
  });
  const completedGateNodes = nativeGateNodes.filter((n) => {
    const st = String(n.status ?? '').trim().toLowerCase();
    return COMPLETED_GATE_STATUSES.has(st);
  });
  const gateReviewRate = gatesVerified ? toPercent(progressedGateNodes.length, nativeGateNodes.length) : 0;

  // 3. WBS tasks coverage across active production projects
  const wbsVerified = projectsRes.ok && tasksRes.ok;
  const activeTaskProjectIds = new Set(
    wbsVerified
      ? tasksRes.rows
          .map((t) => String(t.project_id ?? '').trim())
          .filter((pid) => pid && (nativeProjectIds.size > 0 ? nativeProjectIds.has(pid) : prodProjectIds.has(pid)))
      : [],
  );
  const wbsDenom = nativeProjectIds.size > 0 ? nativeProjectIds.size : prodProjects.length;
  const wbsNum = activeTaskProjectIds.size;
  const wbsDoneTasks = tasksRes.rows.filter((t) => String(t.status ?? '').trim().toLowerCase() === 'done').length;
  const wbsRate = wbsVerified ? toPercent(wbsNum, wbsDenom) : 0;

  // 4. Unified defect / issue pool governance & closure rate
  const issuesVerified = issuesRes.ok;
  const prodIssues = issuesVerified
    ? issuesRes.rows.filter((i) => {
        const pid = String(i.project_id ?? '').trim();
        return !pid || prodProjectIds.size === 0 || prodProjectIds.has(pid);
      })
    : [];
  const managedIssues = prodIssues.filter((i) => String(i.status ?? '').trim().toLowerCase() !== 'open');
  const closedIssues = prodIssues.filter((i) => String(i.status ?? '').trim().toLowerCase() === 'closed');
  const issuesRate = issuesVerified ? toPercent(managedIssues.length, prodIssues.length) : 0;

  // 5. Lightweight daily timesheet coverage across active production projects
  const tsVerified = projectsRes.ok && timesheetsRes.ok;
  const timesheetProjectIds = new Set(
    tsVerified
      ? timesheetsRes.rows
          .map((ts) => String(ts.project_id ?? '').trim())
          .filter((pid) => pid && (nativeProjectIds.size > 0 ? nativeProjectIds.has(pid) : prodProjectIds.has(pid)))
      : [],
  );
  const totalTimesheetHours =
    Math.round(
      timesheetsRes.rows.reduce((acc, ts) => acc + (Number(ts.total_hours ?? ts.hours ?? 0) || 0), 0) * 10,
    ) / 10;
  const timesheetDenom = nativeProjectIds.size > 0 ? nativeProjectIds.size : prodProjects.length;
  const timesheetNum = timesheetProjectIds.size;
  const timesheetRate = tsVerified ? toPercent(timesheetNum, timesheetDenom) : 0;

  // 6. Controlled electronic vault real drawings with actual object existence + SHA-256 verification
  let vaultVerified = filesRes.ok;
  let excludedSyntheticCount = 0;
  const controlledDrawings: Record<string, any>[] = [];
  if (filesRes.ok) {
    for (const f of filesRes.rows) {
      const lifecycle = String(f.lifecycle ?? '').trim();
      const category = String(f.file_category ?? '').trim().toLowerCase();
      if (lifecycle === '已作废' || !CONTROLLED_DRAWING_CATEGORIES.has(category)) continue;
      if (isDemoOrSyntheticVaultFile(f)) {
        excludedSyntheticCount += 1;
        continue;
      }
      controlledDrawings.push(f);
    }
  }

  let verifiedRealDrawingsCount = 0;
  let missingObjectsCount = 0;
  let checksumMismatchCount = 0;
  let releasedInvalidMetadataCount = 0;
  let vaultStorageUnavailable = false;

  if (filesRes.ok && controlledDrawings.length > 0) {
    const adapter = options.vaultAdapter ?? createVaultStorageAdapter(options.env ?? process.env);
    const allowStatCache = controlledDrawings.length > LOCAL_HASH_CACHE_THRESHOLD;
    for (const f of controlledDrawings) {
      const lifecycle = String(f.lifecycle ?? '').trim();
      const size = Number(f.size_bytes ?? 0);
      const sha = String(f.sha256 ?? '').trim();
      const storageKey = String(f.storage_key ?? '').trim();
      if (lifecycle !== '已发布') {
        continue;
      }
      if (!Number.isFinite(size) || size <= 0 || !STRICT_SHA256_RE.test(sha) || !storageKey) {
        releasedInvalidMetadataCount += 1;
        continue;
      }
      const outcome = await verifyVaultDrawingIntegrity(adapter, storageKey, sha, allowStatCache);
      if (outcome === 'ok') {
        verifiedRealDrawingsCount += 1;
      } else if (outcome === 'missing') {
        missingObjectsCount += 1;
      } else if (outcome === 'mismatch') {
        checksumMismatchCount += 1;
      } else {
        vaultStorageUnavailable = true;
        break;
      }
    }
    if (vaultStorageUnavailable) {
      vaultVerified = false;
      unverifiedTables.push('rd_plm_files_storage');
    }
  }

  const vaultRate = vaultVerified ? toPercent(verifiedRealDrawingsCount, controlledDrawings.length) : 0;

  const checks: FeishuSunsetCheckItem[] = [
    {
      key: 'native_project_creation',
      label: '原生 IPD 引擎建项占比',
      description: '新开研发项目全面切换至原生 IPD 引擎建项，存量飞书项目仅做自然收尾',
      sourceTable: 'rd_projects',
      dataVerified: projectsRes.ok,
      numerator: nativeCreationNum,
      denominator: nativeCreationDenom,
      attainmentRate: nativeCreationRate,
      weight: 20,
      status: resolveCheckStatus(projectsRes.ok, nativeCreationRate, nativeCreationNum),
      evidenceText: projectsRes.ok
        ? `原生 IPD 项目 ${nativeProjects.length} 个（在研 ${nativeOpenCount}），存量飞书项目 ${legacyProjects.length} 个（收尾中 ${legacyFeishuOpenCount} / 已结项 ${legacyFeishuClosedCount}）`
        : `数据源未证实：${projectsRes.reason}`,
    },
    {
      key: 'stage_gate_review',
      label: '原生阶段评审点核验',
      description: '生产原生 IPD 项目的 TR/DCP 阶段评审节点在工作台内真实流转与准出核验',
      sourceTable: 'rd_workflow_nodes',
      dataVerified: gatesVerified,
      numerator: progressedGateNodes.length,
      denominator: nativeGateNodes.length,
      attainmentRate: gateReviewRate,
      weight: 20,
      status: resolveCheckStatus(gatesVerified, gateReviewRate, progressedGateNodes.length),
      evidenceText: gatesVerified
        ? `生产原生评审节点共 ${nativeGateNodes.length} 个，已推进/核验 ${progressedGateNodes.length} 个（已准出 ${completedGateNodes.length} 个）`
        : `数据源未证实：${nodesRes.reason ?? projectsRes.reason}`,
    },
    {
      key: 'wbs_tasks',
      label: 'WBS 研发任务承接率',
      description: '原生研发项目已在工作台 WBS 任务树分解执行，不再回写飞书项目任务',
      sourceTable: 'rd_ipd_tasks',
      dataVerified: wbsVerified,
      numerator: wbsNum,
      denominator: wbsDenom,
      attainmentRate: wbsRate,
      weight: 15,
      status: resolveCheckStatus(wbsVerified, wbsRate, tasksRes.rows.length),
      evidenceText: wbsVerified
        ? `覆盖 ${wbsNum}/${wbsDenom} 个项目，累计真实任务 ${tasksRes.rows.length} 条（已完成 ${wbsDoneTasks} 条）`
        : `数据源未证实：${tasksRes.reason ?? projectsRes.reason}`,
    },
    {
      key: 'unified_issues',
      label: '统一缺陷与客诉纳管闭环',
      description: '硬件试产、软研缺陷与客诉问题统一进入 IPD+PLM 缺陷池分诊与闭环',
      sourceTable: 'rd_ipd_issues',
      dataVerified: issuesVerified,
      numerator: managedIssues.length,
      denominator: prodIssues.length,
      attainmentRate: issuesRate,
      weight: 15,
      status: resolveCheckStatus(issuesVerified, issuesRate, managedIssues.length),
      evidenceText: issuesVerified
        ? `共纳管 ${prodIssues.length} 条问题，已定级/处理 ${managedIssues.length} 条（已闭环 ${closedIssues.length} 条）`
        : `数据源未证实：${issuesRes.reason}`,
    },
    {
      key: 'daily_timesheets',
      label: '每日工时覆盖率',
      description: '研发人员按项目填报每日工时与驻场统计，替代飞书工时手工汇总',
      sourceTable: 'rd_ipd_timesheets',
      dataVerified: tsVerified,
      numerator: timesheetNum,
      denominator: timesheetDenom,
      attainmentRate: timesheetRate,
      weight: 15,
      status: resolveCheckStatus(tsVerified, timesheetRate, timesheetsRes.rows.length),
      evidenceText: tsVerified
        ? `覆盖 ${timesheetNum}/${timesheetDenom} 个项目，累计填报 ${timesheetsRes.rows.length} 条记录（共 ${totalTimesheetHours} 小时）`
        : `数据源未证实：${timesheetsRes.reason ?? projectsRes.reason}`,
    },
    {
      key: 'vault_real_drawings',
      label: '电子仓真实受控图纸达标率',
      description: '排除演示及 seed/ 合成文件，核验已发布工程图纸的底层实文件存在性与 SHA-256 一致性',
      sourceTable: 'rd_plm_files',
      dataVerified: vaultVerified,
      numerator: verifiedRealDrawingsCount,
      denominator: controlledDrawings.length,
      attainmentRate: vaultRate,
      weight: 15,
      status: resolveCheckStatus(vaultVerified, vaultRate, verifiedRealDrawingsCount),
      evidenceText: vaultVerified
        ? `生产工程图纸 ${controlledDrawings.length} 份（已剔除演示/合成件 ${excludedSyntheticCount} 份），实文件与 SHA-256 核验通过 ${verifiedRealDrawingsCount} 份（实体缺失 ${missingObjectsCount} / 摘要失配 ${checksumMismatchCount}）`
        : `数据源未证实：${vaultStorageUnavailable ? '底层电子仓存储适配器不可用' : filesRes.reason}`,
    },
  ];

  const totalWeight = checks.reduce((sum, item) => sum + item.weight, 0);
  const weightedScore =
    totalWeight > 0
      ? Math.round(
          (checks.reduce((sum, item) => sum + item.attainmentRate * item.weight, 0) / totalWeight) * 10,
        ) / 10
      : 0;

  const blockingReasons: string[] = [];
  if (unverifiedTables.length > 0) {
    blockingReasons.push(`以下核心库表或存储未证实：${unverifiedTables.join(', ')}`);
  }
  if (missingObjectsCount > 0) {
    blockingReasons.push(
      `受控电子仓存在 ${missingObjectsCount} 份已发布工程图纸底层实体文件缺失，强制阻断退场`,
    );
  }
  if (checksumMismatchCount > 0) {
    blockingReasons.push(
      `受控电子仓存在 ${checksumMismatchCount} 份已发布工程图纸 SHA-256 完整性校验失配，强制阻断退场`,
    );
  }
  if (releasedInvalidMetadataCount > 0) {
    blockingReasons.push(
      `受控电子仓存在 ${releasedInvalidMetadataCount} 份已发布工程图纸缺少有效摘要或存储键，强制阻断退场`,
    );
  }
  if (legacyFeishuOpenCount > 0) {
    blockingReasons.push(`尚有 ${legacyFeishuOpenCount} 个存量飞书项目自然收尾中`);
  }
  if (nativeProjects.length === 0) {
    blockingReasons.push('尚无生产原生 IPD 引擎项目');
  }
  for (const item of checks) {
    if (!item.dataVerified) continue;
    if (item.numerator === 0 || item.attainmentRate < MIN_PER_CHECK_RATE_FOR_SUNSET) {
      blockingReasons.push(`核验项「${item.label}」未达最低退场门槛（当前 ${item.attainmentRate}%，要求 >= ${MIN_PER_CHECK_RATE_FOR_SUNSET}% 且非零证据）`);
    }
  }

  let readinessLevel: FeishuSunsetReadinessReport['readinessLevel'] = 'early_migration';
  let readinessLabel = '迁移起步期（需推进原生建项与 6 项核心能力落库）';

  if (unverifiedTables.length > 0) {
    readinessLevel = 'early_migration';
    readinessLabel = `数据未完整证实（${unverifiedTables.length} 项核心源异常，已强制阻断退场判定）`;
  } else if (weightedScore >= 85 && blockingReasons.length === 0) {
    readinessLevel = 'ready_to_sunset';
    readinessLabel = '具备飞书项目研发空间正式退场条件';
  } else if (weightedScore >= 40) {
    readinessLevel = 'parallel_transition';
    readinessLabel =
      legacyFeishuOpenCount > 0
        ? `双轨并行收尾期（尚有 ${legacyFeishuOpenCount} 个存量飞书项目自然收尾中）`
        : '双轨并行收尾期（存在未达标退场阻断项，补齐后可退场）';
  }

  const loginCount = await memberIds(db).then(ids => ids.size, () => null);
  const now = new Date(Date.now() + 8 * 3600000);
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 8 * 3600000;
  const recent = prodProjects.filter(p => {
    const at = new Date(p.createdAt ?? p.created_at).getTime();
    return at >= start && at <= Date.now();
  });
  const nativeShare = projectsRes.ok && recent.length
    ? toPercent(recent.filter(isNativeProjectRow).length, recent.length) : null;
  const core = checks.slice(0, 5);
  return {
    loginCount, nativeShare, reviewProject: nativeGateNodes[0]?.project_work_item_id,
    phases: [
      { label: '通水电', progress: loginCount == null || !tsVerified ? null
        : (Number(loginCount > 0) + Number(timesheetNum > 0)) * 50 },
      { label: '原生建项', progress: projectsRes.ok ? nativeCreationRate : null },
      { label: '场景替代', progress: core.every(c => c.dataVerified)
        ? toPercent(core.filter(c => c.status === 'ready').length, core.length) : null },
      { label: '存量收尾', progress: !projectsRes.ok ? null : legacyProjects.length
        ? toPercent(legacyFeishuClosedCount, legacyProjects.length) : nativeProjects.length ? 100 : 0 },
    ],
    overallScore: weightedScore,
    readinessLevel,
    readinessLabel,
    unverifiedTables,
    blockingReasons,
    projectBreakdown,
    checks,
    computedAt: new Date().toISOString(),
    dataIntegrityNote:
      '全部指标 100% 实时聚合自现网 6 张核心库表与底层受控电子仓对象实文件核验，缺表、缺实体文件或任一维度缺证据均强制阻断退场。',
  };
}
