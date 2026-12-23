import type { Database } from '@nocobase/database';
import {
  diffCalendarDays,
  roundTo1,
  ScheduleBaselineFreezeSchema,
  type BaselineMilestoneSnapshot,
  type BaselineProjectOption,
  type BigIntId,
  type HiddenSlipAlertItem,
  type ProjectScheduleBaselineRecord,
  type ScheduleBaselineComparisonResponse,
  type ScheduleBaselinesListResponse,
  type ScheduleNodeVarianceItem,
  type ScheduleVarianceStatus,
} from '../../shared/capacity-baseline/index';
import {
  acquireProjectBaselineLock,
  compareBigIntIdDesc,
  extractNodeActualEnd,
  extractNodeDelayDays,
  extractNodePlannedEnd,
  loadProjectWorkflowNodes,
  mapBaselineRow,
  parsePositiveBigIntId,
  resolveProjectOrThrow,
  toBaselineSummary,
  toCanonicalBigIntId,
} from './baseline-helpers';
import {
  assertNoContactPii,
  CapacityBaselineError,
  isUniqueConstraintError,
  readCollectionRowsSafe,
  requireCapacityCollection,
  resolveRoleDisplayTitle,
  runInCapacityTransaction,
  sanitizePlainText,
  toPlainRow,
  type CapacityBaselineActor,
} from './errors';

export { mapBaselineRow, parsePositiveBigIntId } from './baseline-helpers';

const COMPLETED_NODE_STATUSES = new Set(['done', 'finished']);
const projectFreezeQueues = new Map<string, Promise<unknown>>();

async function withProjectFreezeMutex<T>(
  projectKey: string,
  task: () => Promise<T>,
): Promise<T> {
  const prior = projectFreezeQueues.get(projectKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prior.then(() => gate);
  projectFreezeQueues.set(projectKey, chained);

  await prior;
  try {
    return await task();
  } finally {
    release();
    if (projectFreezeQueues.get(projectKey) === chained) {
      projectFreezeQueues.delete(projectKey);
    }
  }
}

/**
 * Explicit immutability guard: frozen schedule baselines are append-only snapshots
 * and MUST NEVER be edited or overwritten in place.
 */
export function assertBaselineSnapshotImmutable(baselineId?: BigIntId): never {
  throw new CapacityBaselineError(
    'BASELINE_IMMUTABLE',
    403,
    '已冻结的计划基线快照属于不可变审计记录，严禁修改或篡改；如需调整请重新冻结新版本基线',
    baselineId !== undefined ? { baselineId } : undefined,
  );
}

export async function freezeProjectBaseline(
  db: Database,
  rawInput: unknown,
  actor: CapacityBaselineActor,
): Promise<ProjectScheduleBaselineRecord> {
  const parsed = ScheduleBaselineFreezeSchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    throw new CapacityBaselineError(
      'INVALID_BASELINE_REQUEST',
      400,
      firstIssue?.message || '计划基线冻结参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const input = parsed.data;
  const cleanNotes = sanitizePlainText(input.notes ?? '');
  assertNoContactPii(cleanNotes, '基线冻结说明');

  const frozenByUserId = parsePositiveBigIntId(actor.userId, '冻结人用户 ID');
  const safeRoleTitle = resolveRoleDisplayTitle(actor.roles);
  const col = requireCapacityCollection(db, 'rd_project_schedule_baselines');

  // Resolve project first to obtain canonical lock key, then serialize per project + PG xact lock
  const resolved = await resolveProjectOrThrow(db, {
    projectId: input.projectId,
    projectCode: input.projectCode,
  });

  try {
    return await withProjectFreezeMutex(resolved.idStr, () =>
      runInCapacityTransaction(
        db,
        async (transaction) => {
          const txOpt = transaction ? { transaction } : {};

          // 1. Acquire PG transaction-scoped lock BEFORE reading existing baselines
          await acquireProjectBaselineLock(db, resolved.id, transaction);

          // 2. Read existing baselines under lock
          const existingRows = (
            await col.model.findAll({
              where: { project_id: resolved.id },
              ...txOpt,
            })
          ).map(toPlainRow);

          let baselineTag = input.baselineTag;
          if (!baselineTag) {
            const sameGateCount = existingRows.filter(
              (r) => String(r.gate_code ?? '') === input.gateCode,
            ).length;
            baselineTag = `${input.gateCode}-BL${sameGateCount + 1}`;
          }

          if (existingRows.some((r) => String(r.baseline_tag) === baselineTag)) {
            throw new CapacityBaselineError(
              'BASELINE_IMMUTABLE_CONFLICT',
              409,
              `项目「${resolved.name}」的基线标签「${baselineTag}」已冻结且不可覆盖篡改，请使用新的基线标签`,
              { projectId: resolved.id, baselineTag },
            );
          }

          const nodes = await loadProjectWorkflowNodes(db, resolved, transaction);
          if (nodes.length === 0) {
            throw new CapacityBaselineError(
              'NO_WORKFLOW_NODES_TO_FREEZE',
              400,
              `项目「${resolved.name}」当前无可冻结的流程阶段节点`,
              { projectId: resolved.id },
            );
          }

          const milestones: BaselineMilestoneSnapshot[] = nodes.map((node) => ({
            nodeCode: String(node.code || node.node_key || `NODE-${node.id}`),
            nodeKey: String(node.node_key || node.code || `NODE-${node.id}`),
            nodeName: String(node.name || node.code || node.node_key || '未命名节点'),
            stageLabel: String(node.stage_label || node.stage_key || ''),
            baselinePlannedEnd: extractNodePlannedEnd(node),
            baselineStatus: String(node.status || 'not_started'),
          }));

          // 3. Deactivate previous active baselines without touching snapshot payload
          if (existingRows.some((r) => Boolean(r.is_active))) {
            await col.model.update(
              { is_active: false },
              { where: { project_id: resolved.id, is_active: true }, ...txOpt },
            );
          }

          // 4. Insert new immutable active baseline
          const now = new Date();
          const created = await col.model.create(
            {
              project_id: resolved.id,
              project_code: resolved.projectCode,
              baseline_tag: baselineTag,
              gate_code: input.gateCode,
              milestones_json: milestones,
              frozen_at: now,
              frozen_by_user_id: frozenByUserId,
              frozen_by_name: safeRoleTitle,
              is_active: true,
              notes: cleanNotes,
              created_at: now,
            },
            txOpt,
          );

          return mapBaselineRow(toPlainRow(created), resolved.name);
        },
        { requireTransaction: true },
      ),
    );
  } catch (err) {
    if (err instanceof CapacityBaselineError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new CapacityBaselineError(
        'BASELINE_IMMUTABLE_CONFLICT',
        409,
        '同项目计划基线并发冻结冲突或基线标签已存在，请刷新后重试',
      );
    }
    throw err;
  }
}

export async function listProjectBaselines(
  db: Database,
  filter: { projectId?: BigIntId; projectCode?: string } = {},
): Promise<ScheduleBaselinesListResponse> {
  const filterProjectIdStr =
    filter.projectId !== undefined
      ? String(parsePositiveBigIntId(filter.projectId, '项目 ID'))
      : undefined;
  const col = requireCapacityCollection(db, 'rd_project_schedule_baselines');
  const [baselineRows, projectRows] = await Promise.all([
    col.model.findAll().then((rows: any[]) => rows.map(toPlainRow)),
    readCollectionRowsSafe(db, 'rd_projects'),
  ]);

  const projectNameById = new Map<string, string>();
  const activeTagByProjectId = new Map<string, string>();

  for (const p of projectRows) {
    if (p.id !== undefined && p.id !== null) {
      projectNameById.set(String(p.id), String(p.name ?? p.work_item_id ?? `项目#${p.id}`));
    }
  }
  for (const b of baselineRows) {
    if (Boolean(b.is_active)) {
      activeTagByProjectId.set(String(b.project_id), String(b.baseline_tag ?? ''));
    }
  }

  const allMapped = baselineRows
    .map((row) => mapBaselineRow(row, projectNameById.get(String(row.project_id)) ?? ''))
    .filter((item) => {
      if (filterProjectIdStr !== undefined && String(item.projectId) !== filterProjectIdStr) {
        return false;
      }
      if (
        filter.projectCode &&
        item.projectCode !== filter.projectCode.trim() &&
        String(item.projectId) !== filter.projectCode.trim()
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.frozenAt.localeCompare(a.frozenAt) || compareBigIntIdDesc(a.id, b.id));

  const projects: BaselineProjectOption[] = projectRows
    .filter((p) => !Boolean(p.is_test))
    .map((p) => {
      const pid = toCanonicalBigIntId(p.id);
      const pidStr = String(pid);
      const code =
        String(p.planning_product_code ?? '').trim() ||
        String(p.work_item_id ?? '').trim() ||
        `PRJ-${pidStr}`;
      return {
        projectId: pid,
        projectCode: code,
        projectName: String(p.name ?? code),
        stage: String(p.stage ?? ''),
        activeBaselineTag: activeTagByProjectId.get(pidStr) ?? null,
      };
    });

  return {
    items: allMapped.map(toBaselineSummary),
    projects,
    total: allMapped.length,
  };
}

export async function compareProjectAgainstBaseline(
  db: Database,
  params: {
    projectId?: BigIntId;
    projectCode?: string;
    baselineId?: BigIntId;
    baselineTag?: string;
  },
): Promise<ScheduleBaselineComparisonResponse> {
  if (params.projectId === undefined && !params.projectCode?.trim()) {
    throw new CapacityBaselineError(
      'INVALID_COMPARE_REQUEST',
      400,
      '必须提供 projectId 或 projectCode 以执行基线偏差对比',
    );
  }
  const requestedBaselineIdStr =
    params.baselineId !== undefined
      ? String(parsePositiveBigIntId(params.baselineId, '基线 ID'))
      : undefined;

  const col = requireCapacityCollection(db, 'rd_project_schedule_baselines');
  const project = await resolveProjectOrThrow(db, {
    projectId: params.projectId,
    projectCode: params.projectCode,
  });

  const [baselineRows, liveNodes] = await Promise.all([
    col.model
      .findAll({ where: { project_id: project.id } })
      .then((rows: any[]) => rows.map(toPlainRow)),
    loadProjectWorkflowNodes(db, project),
  ]);

  const baselines = baselineRows
    .map((r) => mapBaselineRow(r, project.name))
    .sort(
      (a, b) =>
        Number(b.isActive) - Number(a.isActive) ||
        b.frozenAt.localeCompare(a.frozenAt) ||
        compareBigIntIdDesc(a.id, b.id),
    );

  let selectedBaseline: ProjectScheduleBaselineRecord | null = null;
  if (requestedBaselineIdStr !== undefined) {
    selectedBaseline =
      baselines.find((b) => String(b.id) === requestedBaselineIdStr) ?? null;
    if (!selectedBaseline) {
      throw new CapacityBaselineError(
        'BASELINE_NOT_FOUND',
        404,
        `未找到指定计划基线（baselineId=${requestedBaselineIdStr}）`,
      );
    }
  } else if (params.baselineTag?.trim()) {
    const tag = params.baselineTag.trim();
    selectedBaseline = baselines.find((b) => b.baselineTag === tag) ?? null;
    if (!selectedBaseline) {
      throw new CapacityBaselineError(
        'BASELINE_NOT_FOUND',
        404,
        `未找到指定计划基线（baselineTag=${tag}）`,
      );
    }
  } else {
    selectedBaseline = baselines.find((b) => b.isActive) ?? baselines[0] ?? null;
  }

  const liveByKey = new Map<string, Record<string, any>>();
  const liveByCode = new Map<string, Record<string, any>>();
  for (const node of liveNodes) {
    const nk = String(node.node_key ?? '').trim();
    const nc = String(node.code ?? '').trim();
    if (nk) liveByKey.set(nk, node);
    if (nc) liveByCode.set(nc, node);
  }

  const matchedLiveNodes = new Set<Record<string, any>>();
  const varianceNodes: ScheduleNodeVarianceItem[] = [];
  const hiddenSlipAlerts: HiddenSlipAlertItem[] = [];
  const baselineMilestones = selectedBaseline ? selectedBaseline.milestones : [];

  for (const snap of baselineMilestones) {
    const live =
      (snap.nodeKey ? liveByKey.get(snap.nodeKey) : undefined) ??
      (snap.nodeCode ? liveByCode.get(snap.nodeCode) : undefined);
    if (live) matchedLiveNodes.add(live);

    const status = String(live?.status ?? snap.baselineStatus ?? 'not_started');
    const currentPlannedEnd = live ? extractNodePlannedEnd(live) : null;
    const actualEnd = live ? extractNodeActualEnd(live) : null;
    const isCompleted = COMPLETED_NODE_STATUSES.has(status.toLowerCase());
    const effectiveCurrentDate =
      isCompleted && actualEnd ? actualEnd : currentPlannedEnd ?? actualEnd;

    const slipDays = diffCalendarDays(snap.baselinePlannedEnd, effectiveCurrentDate);
    const plannedRebaseDays = diffCalendarDays(snap.baselinePlannedEnd, currentPlannedEnd);
    const reportedDelayDays = extractNodeDelayDays(live);

    const isHiddenSlip = Boolean(
      plannedRebaseDays !== null && plannedRebaseDays > 0 && reportedDelayDays <= 0,
    );

    let varianceStatus: ScheduleVarianceStatus = 'unscheduled';
    if (slipDays !== null) {
      if (isHiddenSlip) varianceStatus = 'hidden_slip';
      else if (slipDays > 0) varianceStatus = 'delayed';
      else if (slipDays < 0) varianceStatus = 'ahead';
      else varianceStatus = 'on_time';
    }

    if (isHiddenSlip && snap.baselinePlannedEnd && currentPlannedEnd && plannedRebaseDays !== null) {
      hiddenSlipAlerts.push({
        nodeCode: snap.nodeCode,
        nodeName: String(live?.name ?? snap.nodeName),
        slipDays: plannedRebaseDays,
        baselinePlannedEnd: snap.baselinePlannedEnd,
        currentPlannedEnd,
        reason: `计划完成日较基线承诺推迟 ${plannedRebaseDays} 天，但节点当前延期天数为 0（存在静默改期/隐藏滑坡风险）`,
      });
    }

    varianceNodes.push({
      nodeCode: snap.nodeCode,
      nodeKey: snap.nodeKey,
      nodeName: String(live?.name ?? snap.nodeName),
      stageLabel: String(live?.stage_label ?? snap.stageLabel),
      status,
      baselinePlannedEnd: snap.baselinePlannedEnd,
      currentPlannedEnd,
      actualEnd,
      effectiveCurrentDate,
      slipDays,
      varianceStatus,
      isHiddenSlip,
    });
  }

  for (const live of liveNodes) {
    if (matchedLiveNodes.has(live)) continue;
    const currentPlannedEnd = extractNodePlannedEnd(live);
    const actualEnd = extractNodeActualEnd(live);
    const status = String(live.status ?? 'not_started');
    const effectiveCurrentDate =
      COMPLETED_NODE_STATUSES.has(status.toLowerCase()) && actualEnd
        ? actualEnd
        : currentPlannedEnd ?? actualEnd;
    varianceNodes.push({
      nodeCode: String(live.code || live.node_key || `NODE-${live.id}`),
      nodeKey: String(live.node_key || live.code || `NODE-${live.id}`),
      nodeName: String(live.name || live.code || '未命名节点'),
      stageLabel: String(live.stage_label || live.stage_key || ''),
      status,
      baselinePlannedEnd: null,
      currentPlannedEnd,
      actualEnd,
      effectiveCurrentDate,
      slipDays: null,
      varianceStatus: 'unscheduled',
      isHiddenSlip: false,
    });
  }

  let comparableMilestones = 0;
  let onTimeOrAheadCount = 0;
  let delayedCount = 0;
  let maxSlipDays = 0;
  let maxSlipNode: ScheduleBaselineComparisonResponse['summary']['maxSlipNode'] = null;

  for (const item of varianceNodes) {
    if (item.slipDays === null) continue;
    comparableMilestones += 1;
    if (item.slipDays <= 0) {
      onTimeOrAheadCount += 1;
    } else {
      delayedCount += 1;
      if (item.slipDays > maxSlipDays && item.baselinePlannedEnd && item.effectiveCurrentDate) {
        maxSlipDays = item.slipDays;
        maxSlipNode = {
          nodeCode: item.nodeCode,
          nodeName: item.nodeName,
          slipDays: item.slipDays,
          baselinePlannedEnd: item.baselinePlannedEnd,
          effectiveCurrentDate: item.effectiveCurrentDate,
        };
      }
    }
  }

  const commitmentAchievementRatePct =
    comparableMilestones > 0 ? roundTo1((onTimeOrAheadCount / comparableMilestones) * 100) : null;

  return {
    project: {
      projectId: project.id,
      projectCode: project.projectCode,
      projectName: project.name,
      stage: project.stage,
    },
    baseline: selectedBaseline,
    availableBaselines: baselines.map(toBaselineSummary),
    nodes: varianceNodes,
    summary: {
      totalMilestones: varianceNodes.length,
      comparableMilestones,
      onTimeOrAheadCount,
      delayedCount,
      commitmentAchievementRatePct,
      maxSlipDays,
      maxSlipNode,
      hiddenSlipCount: hiddenSlipAlerts.length,
      hasHiddenSlipAlert: hiddenSlipAlerts.length > 0,
      hiddenSlipAlerts,
    },
  };
}
