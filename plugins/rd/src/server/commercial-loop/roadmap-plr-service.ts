import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  ROADMAP_DEPENDENCY_STATUSES,
  ROADMAP_DEPENDENCY_TYPES,
  ROADMAP_RISK_LEVELS,
  type RoadmapDelayPropagationAlert,
  type RoadmapDependencyRecord,
  type RoadmapDepsListFilter,
  type RoadmapDepsListResponse,
} from '../../shared/commercial-loop/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertCasAffectedOne,
  assertNoContactPii,
  assertProjectsExist,
  buildLockTxOpts,
  buildTxOpts,
  CommercialLoopError,
  isUniqueConstraintError,
  requireCommercialCollection,
  runInTransaction,
  sanitizePlainText,
  type CommercialLoopActor,
} from './errors';
import {
  applyDependencyDelayTransmission,
  computeRoadmapDelayPropagation,
  detectDependencyCycle,
  mapRoadmapDepRecord,
  resolveMilestoneRank,
  type DirectedEdgeLike,
} from './roadmap-graph';

export {
  applyDependencyDelayTransmission,
  computeRoadmapDelayPropagation,
  detectDependencyCycle,
  mapRoadmapDepRecord,
  resolveMilestoneRank,
  type DirectedEdgeLike,
};

export {
  createPostLaunchReview,
  listPostLaunchReviews,
  mapPostLaunchReviewRecord,
  updatePostLaunchReview,
} from './plr-service';

/**
 * Dedicated 64-bit PostgreSQL advisory transaction lock key serializing all DAG edge mutations
 * so two concurrent transactions cannot insert opposite edges on an empty or disjoint graph.
 */
export const ROADMAP_DAG_ADVISORY_LOCK_KEY = 734918201;

const SafePositiveIdSchema = z.coerce
  .number()
  .int()
  .min(1, '项目 ID 必须为正整数')
  .max(Number.MAX_SAFE_INTEGER, '项目 ID 超出安全整数范围');

const CreateRoadmapDepSchema = z.object({
  upstream_project_id: SafePositiveIdSchema,
  upstream_milestone: z.string().trim().min(1, '上游里程碑不能为空').max(128),
  downstream_project_id: SafePositiveIdSchema,
  downstream_milestone: z.string().trim().min(1, '下游里程碑不能为空').max(128),
  dependency_type: z.enum(ROADMAP_DEPENDENCY_TYPES).default('finish_to_start'),
  lag_days: z.coerce.number().int().min(-365).max(3650).default(0),
  risk_level: z.enum(ROADMAP_RISK_LEVELS).default('medium'),
  status: z.enum(ROADMAP_DEPENDENCY_STATUSES).default('active'),
  notes: z.string().max(2000).nullable().optional(),
});

const UpdateRoadmapDepSchema = z.object({
  upstream_project_id: SafePositiveIdSchema.optional(),
  upstream_milestone: z.string().trim().min(1).max(128).optional(),
  downstream_project_id: SafePositiveIdSchema.optional(),
  downstream_milestone: z.string().trim().min(1).max(128).optional(),
  dependency_type: z.enum(ROADMAP_DEPENDENCY_TYPES).optional(),
  lag_days: z.coerce.number().int().min(-365).max(3650).optional(),
  risk_level: z.enum(ROADMAP_RISK_LEVELS).optional(),
  status: z.enum(ROADMAP_DEPENDENCY_STATUSES).optional(),
  notes: z.string().max(2000).nullable().optional(),
  lock_version: z.coerce.number().int().min(1, '更新依赖红线必须提供有效的 lock_version'),
});

async function acquireRoadmapDagTxLock(db: Database, tx: unknown): Promise<void> {
  if (!isPostgresDb(db)) return;
  if (!db.sequelize || typeof db.sequelize.query !== 'function') {
    throw new CommercialLoopError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '无法获取路标 DAG 事务级串行锁，拒绝执行图变更',
    );
  }
  await db.sequelize.query(`SELECT pg_advisory_xact_lock(${ROADMAP_DAG_ADVISORY_LOCK_KEY})`, {
    transaction: tx,
  } as any);
}

export async function listRoadmapDependencies(
  db: Database,
  filter: RoadmapDepsListFilter = {},
): Promise<RoadmapDepsListResponse> {
  const col = requireCommercialCollection(db, 'rd_roadmap_dependencies');
  const allRows = await col.model.findAll({ order: [['id', 'ASC']] });
  const allDeps = allRows.map(mapRoadmapDepRecord);
  const allAlerts = await computeRoadmapDelayPropagation(db, allDeps);
  const alertByDepId = new Map(allAlerts.map((a) => [a.dependency_id, a]));

  const filtered = allDeps.filter((dep) => {
    if (
      filter.project_id !== undefined &&
      dep.upstream_project_id !== filter.project_id &&
      dep.downstream_project_id !== filter.project_id
    ) {
      return false;
    }
    if (
      filter.upstream_project_id !== undefined &&
      dep.upstream_project_id !== filter.upstream_project_id
    ) {
      return false;
    }
    if (
      filter.downstream_project_id !== undefined &&
      dep.downstream_project_id !== filter.downstream_project_id
    ) {
      return false;
    }
    if (filter.risk_level && dep.risk_level !== filter.risk_level) return false;
    if (filter.status && dep.status !== filter.status) return false;
    return true;
  });

  const alerts = filtered
    .map((dep) => alertByDepId.get(dep.id))
    .filter((a): a is RoadmapDelayPropagationAlert => Boolean(a));

  const activeCount = filtered.filter((d) => d.status === 'active').length;
  const redlineCount = alerts.filter((a) => a.redline_alert).length;
  const maxPropagatedDelayDays = alerts.reduce(
    (max, a) => Math.max(max, a.propagated_delay_days),
    0,
  );

  return {
    items: filtered,
    alerts,
    summary: {
      total: filtered.length,
      activeCount,
      redlineCount,
      maxPropagatedDelayDays,
    },
  };
}

export async function createRoadmapDependency(
  db: Database,
  rawInput: unknown,
  actor: CommercialLoopActor,
): Promise<RoadmapDependencyRecord> {
  const parsed = CreateRoadmapDepSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '跨项目依赖红线参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const input = parsed.data;
  const upMs = sanitizePlainText(input.upstream_milestone);
  const downMs = sanitizePlainText(input.downstream_milestone);
  const notes = input.notes ? sanitizePlainText(input.notes) : null;

  assertNoContactPii(upMs, '上游里程碑');
  assertNoContactPii(downMs, '下游里程碑');
  assertNoContactPii(notes, '依赖备注');
  assertNoContactPii(actor.name, '创建人称谓');

  const col = requireCommercialCollection(db, 'rd_roadmap_dependencies');

  try {
    return await runInTransaction(db, async (tx) => {
      // Acquire transaction-scoped advisory lock BEFORE reading graph so empty/disjoint concurrent writes serialize!
      await acquireRoadmapDagTxLock(db, tx);
      await assertProjectsExist(
        db,
        [input.upstream_project_id, input.downstream_project_id],
        tx,
      );

      const existingRows = await col.model.findAll({ ...buildLockTxOpts(tx) });
      const existingEdges = existingRows.map(mapRoadmapDepRecord);

      if (input.status !== 'resolved') {
        const cycle = detectDependencyCycle(existingEdges, {
          upstream_project_id: input.upstream_project_id,
          downstream_project_id: input.downstream_project_id,
        });
        if (cycle.hasCycle) {
          throw new CommercialLoopError(
            'DEPENDENCY_CYCLE',
            409,
            `检测到跨项目依赖环路（${cycle.cyclePath.join(' → ')}），禁止建立循环依赖`,
            { cyclePath: cycle.cyclePath },
          );
        }
      }

      const duplicate = existingEdges.find(
        (e) =>
          e.upstream_project_id === input.upstream_project_id &&
          e.upstream_milestone === upMs &&
          e.downstream_project_id === input.downstream_project_id &&
          e.downstream_milestone === downMs,
      );
      if (duplicate) {
        throw new CommercialLoopError(
          'DEPENDENCY_DUPLICATE',
          409,
          '相同的上下游项目与里程碑依赖关系已存在',
        );
      }

      const now = new Date();
      const created = await col.model.create(
        {
          upstream_project_id: input.upstream_project_id,
          upstream_milestone: upMs,
          downstream_project_id: input.downstream_project_id,
          downstream_milestone: downMs,
          dependency_type: input.dependency_type,
          lag_days: input.lag_days,
          risk_level: input.risk_level,
          status: input.status,
          notes,
          lock_version: 1,
          created_by_name: actor.name,
          created_at: now,
          updated_at: now,
        },
        buildTxOpts(tx),
      );
      return mapRoadmapDepRecord(created);
    });
  } catch (err) {
    if (err instanceof CommercialLoopError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new CommercialLoopError(
        'DEPENDENCY_DUPLICATE',
        409,
        '相同的上下游项目与里程碑依赖关系已存在',
      );
    }
    throw err;
  }
}

export async function updateRoadmapDependency(
  db: Database,
  id: number,
  rawPatch: unknown,
  _actor: CommercialLoopActor,
): Promise<RoadmapDependencyRecord> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CommercialLoopError('INVALID_ID', 400, '依赖红线 ID 无效');
  }
  const parsed = UpdateRoadmapDepSchema.safeParse(rawPatch);
  if (!parsed.success) {
    throw new CommercialLoopError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '更新依赖红线参数校验失败',
      { issues: parsed.error.issues },
    );
  }
  const patch = parsed.data;
  if (patch.upstream_milestone !== undefined) {
    assertNoContactPii(patch.upstream_milestone, '上游里程碑');
  }
  if (patch.downstream_milestone !== undefined) {
    assertNoContactPii(patch.downstream_milestone, '下游里程碑');
  }
  if (patch.notes !== undefined) assertNoContactPii(patch.notes, '依赖备注');

  const col = requireCommercialCollection(db, 'rd_roadmap_dependencies');

  return runInTransaction(db, async (tx) => {
    await acquireRoadmapDagTxLock(db, tx);

    const allRows = await col.model.findAll({ ...buildLockTxOpts(tx) });
    const allEdges = allRows.map(mapRoadmapDepRecord);
    const existing = allEdges.find((e) => e.id === id);
    if (!existing) {
      throw new CommercialLoopError('DEPENDENCY_NOT_FOUND', 404, `未找到依赖红线 #${id}`);
    }
    if (existing.lock_version !== patch.lock_version) {
      throw new CommercialLoopError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `依赖红线 #${id} 已被并发修改，请刷新后重试`,
        { id, currentLockVersion: existing.lock_version, expectedLockVersion: patch.lock_version },
      );
    }

    const nextUp = patch.upstream_project_id ?? existing.upstream_project_id;
    const nextDown = patch.downstream_project_id ?? existing.downstream_project_id;
    const nextStatus = patch.status ?? existing.status;

    if (patch.upstream_project_id !== undefined || patch.downstream_project_id !== undefined) {
      await assertProjectsExist(db, [nextUp, nextDown], tx);
    }

    if (nextStatus !== 'resolved') {
      const cycle = detectDependencyCycle(allEdges, {
        upstream_project_id: nextUp,
        downstream_project_id: nextDown,
        excludeId: id,
      });
      if (cycle.hasCycle) {
        throw new CommercialLoopError(
          'DEPENDENCY_CYCLE',
          409,
          `更新后将形成跨项目依赖环路（${cycle.cyclePath.join(' → ')}），已拦截`,
          { cyclePath: cycle.cyclePath },
        );
      }
    }

    const updateRes = await col.model.update(
      {
        upstream_project_id: nextUp,
        upstream_milestone:
          patch.upstream_milestone !== undefined
            ? sanitizePlainText(patch.upstream_milestone)
            : existing.upstream_milestone,
        downstream_project_id: nextDown,
        downstream_milestone:
          patch.downstream_milestone !== undefined
            ? sanitizePlainText(patch.downstream_milestone)
            : existing.downstream_milestone,
        dependency_type: patch.dependency_type ?? existing.dependency_type,
        lag_days: patch.lag_days ?? existing.lag_days,
        risk_level: patch.risk_level ?? existing.risk_level,
        status: nextStatus,
        notes:
          patch.notes !== undefined
            ? patch.notes
              ? sanitizePlainText(patch.notes)
              : null
            : existing.notes,
        lock_version: existing.lock_version + 1,
        updated_at: new Date(),
      },
      { where: { id, lock_version: patch.lock_version }, ...buildTxOpts(tx) },
    );
    assertCasAffectedOne(updateRes, `依赖红线 #${id}`, patch.lock_version);

    const updated = await col.model.findOne({ where: { id }, ...buildTxOpts(tx) });
    return mapRoadmapDepRecord(updated);
  });
}

export async function deleteRoadmapDependency(
  db: Database,
  id: number,
): Promise<{ deleted: boolean; id: number }> {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new CommercialLoopError('INVALID_ID', 400, '依赖红线 ID 无效');
  }
  const col = requireCommercialCollection(db, 'rd_roadmap_dependencies');
  return runInTransaction(db, async (tx) => {
    await acquireRoadmapDagTxLock(db, tx);
    const existing = await col.model.findOne({ where: { id }, ...buildLockTxOpts(tx) });
    if (!existing) {
      throw new CommercialLoopError('DEPENDENCY_NOT_FOUND', 404, `未找到依赖红线 #${id}`);
    }
    await col.model.destroy({ where: { id }, ...buildTxOpts(tx) });
    return { deleted: true, id };
  });
}
