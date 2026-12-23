import type { Database } from '@nocobase/database';
import {
  scopesConflict,
  type DelegationStatus,
  type WorkboxAuditLogRecord,
  type WorkboxDelegationRecord,
  type WorkboxDelegationsListResponse,
} from '../../shared/workbox/index.js';
import {
  assertAuthenticatedActor,
  buildLockTxOpts,
  buildTxOpts,
  extractAffectedCount,
  getAuditLogsModel,
  getDelegationsModel,
  isDelegationEffectiveAt,
  isWorkboxAdmin,
  mapDelegationRow,
  RevokeDelegationSchema,
  runInWorkboxTx,
  toIsoString,
  UpsertDelegationSchema,
  writeWorkboxAuditLog,
} from './delegation-helpers.js';
import {
  assertNoPiiText,
  normalizeIsoTimestamp,
  parseBigIntUserId,
  sanitizeWorkboxActorName,
  toPlain,
  WorkboxServiceError,
  type WorkboxActor,
} from './errors.js';

export { isDelegationEffectiveAt, isWorkboxAdmin, mapDelegationRow } from './delegation-helpers.js';

/**
 * Lists delegations for the logged-in user (both outgoing and incoming) using indexed
 * `delegator_user_id` / `delegate_user_id` queries (no full-table scan).
 * Non-admin users are strictly restricted to their own userId (403 otherwise).
 */
export async function listDelegations(
  db: Database,
  actor: WorkboxActor,
  options: { delegatorUserId?: string; status?: DelegationStatus; now?: Date } = {},
): Promise<WorkboxDelegationsListResponse> {
  const actorUserId = assertAuthenticatedActor(actor);
  const nowMs = (options.now ?? new Date()).getTime();
  const requestedUserId = options.delegatorUserId
    ? parseBigIntUserId(options.delegatorUserId, 'delegatorUserId')
    : actorUserId;

  if (requestedUserId !== actorUserId && !isWorkboxAdmin(actor.roles)) {
    throw new WorkboxServiceError(
      'FORBIDDEN_DELEGATION_ACCESS',
      403,
      '无权查看他人的出差代理转签配置',
    );
  }

  const col = db.getCollection?.('rd_approval_delegations');
  if (!col?.model) {
    return { items: [], incoming: [], total: 0 };
  }

  const [outgoingRaw, incomingRaw] = await Promise.all([
    col.model.findAll({
      where: { delegator_user_id: requestedUserId },
      order: [['id', 'DESC']],
    }),
    col.model.findAll({
      where: { delegate_user_id: requestedUserId, status: 'active' },
      order: [['id', 'DESC']],
    }),
  ]);

  let items = outgoingRaw.map((r: unknown) => mapDelegationRow(r, nowMs));
  if (options.status) {
    items = items.filter((r) => r.effective_status === options.status);
  }

  const incoming = incomingRaw
    .map((r: unknown) => mapDelegationRow(r, nowMs))
    .filter((r) => r.delegate_user_id === requestedUserId && isDelegationEffectiveAt(r, nowMs));

  return { items, incoming, total: items.length };
}

/**
 * Returns currently effective (status='active' AND valid_from <= now < valid_to)
 * delegations granted TO `delegateUserId`. Expired or revoked rows are never returned.
 */
export async function listActiveIncomingDelegations(
  db: Database,
  delegateUserId: string,
  now: Date = new Date(),
): Promise<WorkboxDelegationRecord[]> {
  const col = db.getCollection?.('rd_approval_delegations');
  if (!col?.model) return [];
  const targetId = parseBigIntUserId(delegateUserId, 'delegate_user_id');
  const nowMs = now.getTime();
  const rows = await col.model.findAll({
    where: { delegate_user_id: targetId, status: 'active' },
    order: [['id', 'DESC']],
  });
  return rows
    .map((r: unknown) => mapDelegationRow(r, nowMs))
    .filter((r) => r.delegate_user_id === targetId && isDelegationEffectiveAt(r, nowMs));
}

/**
 * Creates or updates a business-trip approval delegation with:
 * - P0-3: On update (`id` provided), preserves the original record's `delegator_user_id`,
 *   forbids mutating delegator (400 IMMUTABLE_DELEGATOR), and enforces BOTH self-delegation
 *   (400) and `FOR UPDATE` overlap checks (409) against that original delegator.
 * - P1-1: Uses per-delegator PG advisory xact lock (`pg_advisory_xact_lock`) + local mutex
 *   to eliminate 0-row empty-set TOCTOU races, and stores exact decimal BIGINT strings.
 * - CAS `lock_version` check (409) and transactional zero-PII audit log.
 */
export async function upsertDelegation(
  db: Database,
  rawInput: unknown,
  actor: WorkboxActor,
  now: Date = new Date(),
): Promise<WorkboxDelegationRecord> {
  const actorUserId = assertAuthenticatedActor(actor);
  const parsed = UpsertDelegationSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new WorkboxServiceError(
      'INVALID_DELEGATION_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '代理转签参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const input = parsed.data;
  const delegateUserId = parseBigIntUserId(input.delegate_user_id, 'delegate_user_id');
  const requestedDelegatorUserId =
    input.delegator_user_id !== undefined
      ? parseBigIntUserId(input.delegator_user_id, 'delegator_user_id')
      : undefined;

  const validFromIso = normalizeIsoTimestamp(input.valid_from, 'valid_from');
  const validToIso = normalizeIsoTimestamp(input.valid_to, 'valid_to');
  const validFromMs = new Date(validFromIso).getTime();
  const validToMs = new Date(validToIso).getTime();

  if (validToMs <= validFromMs) {
    throw new WorkboxServiceError(
      'INVALID_TIME_RANGE',
      400,
      '代理截止时间（valid_to）必须晚于开始时间（valid_from）',
    );
  }

  assertNoPiiText(input.delegate_name, 'delegate_name');
  if (input.reason) assertNoPiiText(input.reason, 'reason');
  if (input.delegator_name) assertNoPiiText(input.delegator_name, 'delegator_name');

  const safeActorName = sanitizeWorkboxActorName(actor.name, actorUserId, actor.roles);
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const model = getDelegationsModel(db);

  // Determine canonical delegator BEFORE entering advisory lock so updates always lock the original delegator
  let lockDelegatorUserId: string;
  if (input.id !== undefined) {
    if (input.expected_lock_version === undefined) {
      throw new WorkboxServiceError(
        'MISSING_LOCK_VERSION',
        400,
        '更新代理转签配置必须携带 expected_lock_version 乐观锁版本号',
      );
    }
    const peekRaw = await model.findOne({ where: { id: input.id } });
    if (!peekRaw) {
      throw new WorkboxServiceError('DELEGATION_NOT_FOUND', 404, `未找到代理转签配置 #${input.id}`);
    }
    lockDelegatorUserId = mapDelegationRow(peekRaw, nowMs).delegator_user_id;
  } else {
    lockDelegatorUserId = requestedDelegatorUserId ?? actorUserId;
    if (lockDelegatorUserId !== actorUserId && !isWorkboxAdmin(actor.roles)) {
      throw new WorkboxServiceError(
        'FORBIDDEN_DELEGATION_OWNER',
        403,
        '仅本人或研发管理员（rd_builder / root）可配置该用户的代理转签',
      );
    }
    if (lockDelegatorUserId === delegateUserId) {
      throw new WorkboxServiceError(
        'SELF_DELEGATION_FORBIDDEN',
        400,
        '不允许将审批权限代理给自己（delegator_user_id 与 delegate_user_id 不可相同）',
      );
    }
  }

  const advisoryLockKey = `rd_approval_delegations:${lockDelegatorUserId}`;

  return runInWorkboxTx(db, advisoryLockKey, async (tx) => {
    const lockOpts = buildLockTxOpts(tx);

    let existingTarget: WorkboxDelegationRecord | null = null;
    let effectiveDelegatorUserId = lockDelegatorUserId;

    if (input.id !== undefined) {
      const foundRaw = await model.findOne({ where: { id: input.id }, ...lockOpts });
      if (!foundRaw) {
        throw new WorkboxServiceError('DELEGATION_NOT_FOUND', 404, `未找到代理转签配置 #${input.id}`);
      }
      existingTarget = mapDelegationRow(foundRaw, nowMs);
      effectiveDelegatorUserId = existingTarget.delegator_user_id;

      // P0-3: Reject any attempt to mutate delegator_user_id of an existing record
      if (
        requestedDelegatorUserId !== undefined &&
        requestedDelegatorUserId !== effectiveDelegatorUserId
      ) {
        throw new WorkboxServiceError(
          'IMMUTABLE_DELEGATOR',
          400,
          '不允许修改既有代理转签配置的委托人（delegator_user_id）',
          {
            existingDelegatorUserId: effectiveDelegatorUserId,
            requestedDelegatorUserId,
          },
        );
      }

      if (effectiveDelegatorUserId !== actorUserId && !isWorkboxAdmin(actor.roles)) {
        throw new WorkboxServiceError(
          'FORBIDDEN_DELEGATION_OWNER',
          403,
          '无权修改他人的出差代理转签配置',
        );
      }

      // P0-3: Self-delegation guard MUST check against the record's real delegator
      if (effectiveDelegatorUserId === delegateUserId) {
        throw new WorkboxServiceError(
          'SELF_DELEGATION_FORBIDDEN',
          400,
          '不允许将审批权限代理给委托人本人（delegator_user_id 与 delegate_user_id 不可相同）',
        );
      }

      if (existingTarget.effective_status !== 'active') {
        throw new WorkboxServiceError(
          'DELEGATION_NOT_ACTIVE',
          409,
          `代理配置 #${input.id} 当前为「${existingTarget.effective_status}」状态，不可编辑`,
        );
      }
      if (existingTarget.lock_version !== input.expected_lock_version) {
        throw new WorkboxServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `代理配置 #${input.id} 已被并发修改（期望 v${input.expected_lock_version}，当前 v${existingTarget.lock_version}），请刷新后重试`,
          { expected: input.expected_lock_version, actual: existingTarget.lock_version },
        );
      }
    }

    // Lock all active rows belonging to the REAL delegator (`FOR UPDATE`) using exact decimal string
    const existingActiveRaw = await model.findAll({
      where: { delegator_user_id: effectiveDelegatorUserId, status: 'active' },
      ...lockOpts,
    });
    const existingActive = existingActiveRaw.map((r: unknown) => mapDelegationRow(r, nowMs));

    for (const row of existingActive) {
      if (row.effective_status === 'expired') {
        await model.update(
          { status: 'expired', updated_at: nowIso },
          { where: { id: row.id, status: 'active' }, ...buildTxOpts(tx) },
        );
      }
    }

    const liveActive = existingActive.filter(
      (r) => r.effective_status === 'active' && r.id !== input.id,
    );
    for (const other of liveActive) {
      if (!scopesConflict(other.scope, input.scope)) continue;
      const otherStart = new Date(other.valid_from).getTime();
      const otherEnd = new Date(other.valid_to).getTime();
      if (otherStart < validToMs && validFromMs < otherEnd) {
        throw new WorkboxServiceError(
          'DELEGATION_SCOPE_OVERLAP',
          409,
          `与现有生效代理 #${other.id}（范围：${other.scope}）存在时间段重叠，请调整有效期或先撤销原配置`,
          { conflictingDelegationId: other.id, conflictingScope: other.scope },
        );
      }
    }

    if (existingTarget && input.id !== undefined) {
      const expectedLock = input.expected_lock_version!;
      const nextLock = expectedLock + 1;
      const updateRes = await model.update(
        {
          delegate_user_id: delegateUserId,
          delegate_name: input.delegate_name,
          scope: input.scope,
          valid_from: validFromIso,
          valid_to: validToIso,
          reason: input.reason ?? '',
          lock_version: nextLock,
          updated_at: nowIso,
        },
        {
          where: { id: input.id, lock_version: expectedLock, status: 'active' },
          ...buildTxOpts(tx),
        },
      );
      if (extractAffectedCount(updateRes) !== 1) {
        throw new WorkboxServiceError(
          'OPTIMISTIC_LOCK_CONFLICT',
          409,
          `代理配置 #${input.id} 更新冲突，请刷新后重试`,
        );
      }

      const refreshed = await model.findOne({ where: { id: input.id }, ...buildTxOpts(tx) });
      const saved = mapDelegationRow(refreshed, nowMs);

      await writeWorkboxAuditLog(
        db,
        {
          delegation_id: saved.id,
          action: 'delegation_update',
          actor_user_id: actorUserId,
          actor_name: safeActorName,
          detail_json: {
            delegator_user_id: saved.delegator_user_id,
            delegate_user_id: saved.delegate_user_id,
            scope: saved.scope,
            valid_from: saved.valid_from,
            valid_to: saved.valid_to,
            lock_version_before: expectedLock,
            lock_version_after: nextLock,
          },
          created_at: nowIso,
        },
        tx,
      );
      return saved;
    }

    const safeDelegatorName =
      effectiveDelegatorUserId === actorUserId
        ? safeActorName
        : sanitizeWorkboxActorName(input.delegator_name, effectiveDelegatorUserId, []);

    const created = await model.create(
      {
        delegator_user_id: effectiveDelegatorUserId,
        delegator_name: safeDelegatorName,
        delegate_user_id: delegateUserId,
        delegate_name: input.delegate_name,
        scope: input.scope,
        valid_from: validFromIso,
        valid_to: validToIso,
        reason: input.reason ?? '',
        status: 'active',
        lock_version: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
      buildTxOpts(tx),
    );
    const saved = mapDelegationRow(created, nowMs);

    await writeWorkboxAuditLog(
      db,
      {
        delegation_id: saved.id,
        action: 'delegation_create',
        actor_user_id: actorUserId,
        actor_name: safeActorName,
        detail_json: {
          delegator_user_id: saved.delegator_user_id,
          delegate_user_id: saved.delegate_user_id,
          scope: saved.scope,
          valid_from: saved.valid_from,
          valid_to: saved.valid_to,
          lock_version: 1,
        },
        created_at: nowIso,
      },
      tx,
    );
    return saved;
  });
}

/**
 * Revokes an approval delegation with ownership check, per-delegator advisory lock +
 * `FOR UPDATE` row lock, CAS `lock_version` validation, and zero-PII audit logging.
 */
export async function revokeDelegation(
  db: Database,
  rawInput: unknown,
  actor: WorkboxActor,
  now: Date = new Date(),
): Promise<WorkboxDelegationRecord> {
  const actorUserId = assertAuthenticatedActor(actor);
  const parsed = RevokeDelegationSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new WorkboxServiceError(
      'INVALID_REVOKE_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '撤销代理参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const input = parsed.data;
  if (input.reason) assertNoPiiText(input.reason, 'reason');

  const safeActorName = sanitizeWorkboxActorName(actor.name, actorUserId, actor.roles);
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const model = getDelegationsModel(db);

  const peekRaw = await model.findOne({ where: { id: input.id } });
  if (!peekRaw) {
    throw new WorkboxServiceError('DELEGATION_NOT_FOUND', 404, `未找到代理转签配置 #${input.id}`);
  }
  const advisoryLockKey = `rd_approval_delegations:${mapDelegationRow(peekRaw, nowMs).delegator_user_id}`;

  return runInWorkboxTx(db, advisoryLockKey, async (tx) => {
    const foundRaw = await model.findOne({ where: { id: input.id }, ...buildLockTxOpts(tx) });
    if (!foundRaw) {
      throw new WorkboxServiceError('DELEGATION_NOT_FOUND', 404, `未找到代理转签配置 #${input.id}`);
    }

    const existing = mapDelegationRow(foundRaw, nowMs);
    if (existing.delegator_user_id !== actorUserId && !isWorkboxAdmin(actor.roles)) {
      throw new WorkboxServiceError(
        'FORBIDDEN_DELEGATION_OWNER',
        403,
        '仅本人或研发管理员（rd_builder / root）可撤销该代理转签配置',
      );
    }

    if (existing.status === 'revoked') {
      throw new WorkboxServiceError(
        'DELEGATION_ALREADY_REVOKED',
        409,
        `代理转签配置 #${input.id} 已处于撤销状态`,
      );
    }

    if (
      input.expected_lock_version !== undefined &&
      input.expected_lock_version !== existing.lock_version
    ) {
      throw new WorkboxServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `代理配置 #${input.id} 版本冲突（期望 v${input.expected_lock_version}，当前 v${existing.lock_version}），请刷新后重试`,
        { expected: input.expected_lock_version, actual: existing.lock_version },
      );
    }

    const nextLock = existing.lock_version + 1;
    const updateRes = await model.update(
      { status: 'revoked', lock_version: nextLock, updated_at: nowIso },
      { where: { id: existing.id, lock_version: existing.lock_version }, ...buildTxOpts(tx) },
    );
    if (extractAffectedCount(updateRes) !== 1) {
      throw new WorkboxServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `代理配置 #${existing.id} 撤销冲突，请刷新后重试`,
      );
    }

    const refreshed = await model.findOne({ where: { id: existing.id }, ...buildTxOpts(tx) });
    const saved = mapDelegationRow(refreshed, nowMs);

    await writeWorkboxAuditLog(
      db,
      {
        delegation_id: saved.id,
        action: 'delegation_revoke',
        actor_user_id: actorUserId,
        actor_name: safeActorName,
        detail_json: {
          delegator_user_id: saved.delegator_user_id,
          delegate_user_id: saved.delegate_user_id,
          scope: saved.scope,
          revoke_reason: input.reason ?? '',
          lock_version_before: existing.lock_version,
          lock_version_after: nextLock,
        },
        created_at: nowIso,
      },
      tx,
    );
    return saved;
  });
}

export async function listWorkboxAuditLogs(
  db: Database,
  delegationId?: number,
): Promise<WorkboxAuditLogRecord[]> {
  const model = getAuditLogsModel(db);
  if (!model) return [];
  const rows = await model.findAll({
    ...(delegationId !== undefined ? { where: { delegation_id: delegationId } } : {}),
    order: [['id', 'DESC']],
  });
  return rows.filter((r: unknown) => toPlain(r).action !== 'sunset_control').map((r: unknown) => {
    const p = toPlain(r);
    return {
      id: Number(p.id),
      delegation_id: p.delegation_id != null ? Number(p.delegation_id) : null,
      action: String(p.action ?? ''),
      actor_user_id: String(p.actor_user_id ?? ''),
      actor_name: String(p.actor_name ?? ''),
      detail_json:
        p.detail_json && typeof p.detail_json === 'object'
          ? (p.detail_json as Record<string, unknown>)
          : {},
      created_at: toIsoString(p.created_at ?? p.createdAt),
    };
  });
}
