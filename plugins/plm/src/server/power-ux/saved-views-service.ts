import type { Database } from '@nocobase/database';
import {
  MAX_SAVED_VIEWS_PER_USER_SCOPE,
  SAVED_VIEW_SCOPES,
  SAVED_VIEWS_READ_ROLES,
  SAVED_VIEWS_WRITE_ROLES,
  SavedViewDeleteSchema,
  SavedViewUpsertSchema,
  validateSavedViewFilters,
  validateSavedViewSort,
  type SavedViewDeleteResponse,
  type SavedViewFilters,
  type SavedViewListResponse,
  type SavedViewRecord,
  type SavedViewScope,
  type SavedViewSortSpec,
} from '../../shared/power-ux/index';
import {
  assertPowerUxHasRole,
  isUniqueConstraintError,
  PowerUxServiceError,
  runInPowerUxTransaction,
  toIso,
  toPlain,
  type PowerUxActor,
} from './errors';

function getSavedViewsModel(db: Database) {
  const col = db.getCollection('rd_saved_views');
  if (!col?.model) {
    throw new PowerUxServiceError(
      'SAVED_VIEWS_COLLECTION_MISSING',
      500,
      'rd_saved_views 数据表尚未注册',
    );
  }
  return col.model;
}

function parseJsonObjectField(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

function parseSortField(raw: unknown): SavedViewSortSpec | null {
  if (!raw) return null;
  const obj = parseJsonObjectField(raw);
  if (typeof obj.field === 'string' && (obj.direction === 'asc' || obj.direction === 'desc')) {
    return { field: obj.field, direction: obj.direction };
  }
  return null;
}

export function mapSavedViewRow(raw: Record<string, any>): SavedViewRecord {
  const ownerId = raw.owner_user_id !== undefined && raw.owner_user_id !== null
    ? String(raw.owner_user_id)
    : '0';
  return {
    id: Number(raw.id ?? 0),
    ownerUserId: ownerId,
    scope: (raw.scope || 'tasks') as SavedViewScope,
    name: String(raw.name ?? ''),
    filters: parseJsonObjectField(raw.filters_json) as SavedViewFilters,
    sort: parseSortField(raw.sort_json),
    isPinned: Boolean(raw.is_pinned),
    isDefault: Boolean(raw.is_default),
    lockVersion: Number(raw.lock_version ?? 1),
    createdAt: toIso(raw.created_at ?? raw.createdAt),
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt),
  };
}

function isSavedViewScope(value: string): value is SavedViewScope {
  return (SAVED_VIEW_SCOPES as readonly string[]).includes(value);
}

function sortViewsForDisplay(items: SavedViewRecord[]): SavedViewRecord[] {
  return [...items].sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    const tDiff = b.updatedAt.localeCompare(a.updatedAt);
    if (tDiff !== 0) return tDiff;
    return b.id - a.id;
  });
}

function ownerMatches(rowOwner: unknown, actorOwnerUserId: number): boolean {
  return Number(rowOwner) === actorOwnerUserId;
}

export interface ListSavedViewsOptions {
  scope?: string;
}

export async function listSavedViews(
  db: Database,
  actor: PowerUxActor,
  options: ListSavedViewsOptions = {},
): Promise<SavedViewListResponse> {
  assertPowerUxHasRole(actor, SAVED_VIEWS_READ_ROLES, '查看个人筛选视图');
  const scopeRaw = options.scope?.trim();
  let scopeFilter: SavedViewScope | null = null;
  if (scopeRaw && scopeRaw !== 'ALL') {
    if (!isSavedViewScope(scopeRaw)) {
      throw new PowerUxServiceError(
        'INVALID_SAVED_VIEW_SCOPE',
        400,
        `不支持的视图作用域：${scopeRaw}`,
        { allowedScopes: [...SAVED_VIEW_SCOPES] },
      );
    }
    scopeFilter = scopeRaw;
  }

  const col = db.getCollection('rd_saved_views');
  if (!col?.model) {
    return {
      scope: scopeFilter,
      total: 0,
      limitPerScope: MAX_SAVED_VIEWS_PER_USER_SCOPE,
      items: [],
    };
  }

  const where: Record<string, unknown> = {
    owner_user_id: actor.ownerUserId,
    ...(scopeFilter ? { scope: scopeFilter } : {}),
  };

  const rows = await col.model.findAll({ where });
  const mapped = rows
    .map((r: unknown) => toPlain(r))
    // Defense-in-depth owner isolation even on partial mock DBs
    .filter((r: Record<string, any>) => {
      if (!ownerMatches(r.owner_user_id, actor.ownerUserId)) return false;
      if (scopeFilter && String(r.scope) !== scopeFilter) return false;
      return true;
    })
    .map(mapSavedViewRow);

  const sorted = sortViewsForDisplay(mapped);
  return {
    scope: scopeFilter,
    total: sorted.length,
    limitPerScope: MAX_SAVED_VIEWS_PER_USER_SCOPE,
    items: sorted,
  };
}

async function clearOtherDefaultsInScope(
  model: any,
  ownerUserId: number,
  scope: SavedViewScope,
  excludeId: number | null,
  txOpts: Record<string, unknown>,
  now: Date,
): Promise<void> {
  const existingRows = await model.findAll({
    where: { owner_user_id: ownerUserId, scope, is_default: true },
    ...txOpts,
  });

  for (const row of existingRows) {
    const plain = toPlain(row);
    const rowId = Number(plain.id ?? 0);
    if (!ownerMatches(plain.owner_user_id, ownerUserId)) continue;
    if (String(plain.scope) !== scope) continue;
    if (!plain.is_default) continue;
    if (excludeId !== null && rowId === excludeId) continue;

    await model.update(
      {
        is_default: false,
        lock_version: Number(plain.lock_version ?? 1) + 1,
        updated_at: now,
      },
      {
        where: { id: rowId, owner_user_id: ownerUserId },
        ...txOpts,
      },
    );
  }
}

export async function upsertSavedView(
  db: Database,
  input: unknown,
  actor: PowerUxActor,
  nowMs = Date.now(),
): Promise<SavedViewRecord> {
  assertPowerUxHasRole(actor, SAVED_VIEWS_WRITE_ROLES, '保存个人筛选视图');
  const parsed = SavedViewUpsertSchema.safeParse(input);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? '个人视图参数校验失败';
    throw new PowerUxServiceError('INVALID_SAVED_VIEW_INPUT', 400, msg, {
      issues: parsed.error.issues.slice(0, 8),
    });
  }

  const data = parsed.data;
  const filtersCheck = validateSavedViewFilters(data.scope, data.filters);
  if (!filtersCheck.ok) {
    throw new PowerUxServiceError(filtersCheck.code, 400, filtersCheck.message);
  }
  const sortCheck = validateSavedViewSort(data.scope, data.sort);
  if (!sortCheck.ok) {
    throw new PowerUxServiceError(sortCheck.code, 400, sortCheck.message);
  }

  const model = getSavedViewsModel(db);
  const lockKey = `rd_saved_views:${actor.ownerUserId}:${data.scope}`;
  const now = new Date(nowMs);

  try {
    return await runInPowerUxTransaction(db, lockKey, async (transaction) => {
      const txOpts = transaction ? { transaction } : {};

      if (data.id !== undefined) {
        const found = await model.findOne({ where: { id: data.id }, ...txOpts });
        if (!found) {
          throw new PowerUxServiceError(
            'SAVED_VIEW_NOT_FOUND',
            404,
            `未找到个人视图 #${data.id}`,
          );
        }
        const existingPlain = toPlain(found);
        if (!ownerMatches(existingPlain.owner_user_id, actor.ownerUserId)) {
          throw new PowerUxServiceError(
            'FORBIDDEN_SAVED_VIEW_ACCESS',
            403,
            '无权修改他人的个人筛选视图',
          );
        }
        const existing = mapSavedViewRow(existingPlain);

        if (existing.scope !== data.scope) {
          throw new PowerUxServiceError(
            'SAVED_VIEW_SCOPE_IMMUTABLE',
            400,
            '不允许更改已有视图的作用域，请新建视图',
          );
        }
        if (data.lockVersion !== undefined && existing.lockVersion !== data.lockVersion) {
          throw new PowerUxServiceError(
            'VERSION_CONFLICT',
            409,
            `视图「${existing.name}」已被其他会话更新，请刷新后重试`,
            {
              currentLockVersion: existing.lockVersion,
              expectedLockVersion: data.lockVersion,
            },
          );
        }

        const scopeRows = (
          await model.findAll({
            where: { owner_user_id: actor.ownerUserId, scope: data.scope },
            ...txOpts,
          })
        ).map(toPlain);

        const dup = scopeRows.find(
          (r: Record<string, any>) =>
            ownerMatches(r.owner_user_id, actor.ownerUserId) &&
            String(r.scope) === data.scope &&
            String(r.name) === data.name &&
            Number(r.id) !== existing.id,
        );
        if (dup) {
          throw new PowerUxServiceError(
            'DUPLICATE_SAVED_VIEW_NAME',
            409,
            `当前分类下已存在同名视图「${data.name}」`,
          );
        }

        const nextIsDefault =
          data.isDefault !== undefined ? data.isDefault : existing.isDefault;
        const nextIsPinned =
          data.isPinned !== undefined ? data.isPinned : existing.isPinned;
        const nextFilters =
          data.filters !== undefined ? filtersCheck.value : existing.filters;
        const nextSort = data.sort !== undefined ? sortCheck.value : existing.sort;

        if (nextIsDefault) {
          await clearOtherDefaultsInScope(
            model,
            actor.ownerUserId,
            data.scope,
            existing.id,
            txOpts,
            now,
          );
        }

        const updates = {
          name: data.name,
          filters_json: nextFilters,
          sort_json: nextSort,
          is_pinned: nextIsPinned,
          is_default: nextIsDefault,
          lock_version: existing.lockVersion + 1,
          updated_at: now,
        };

        const updateRes = await model.update(updates, {
          where: {
            id: existing.id,
            owner_user_id: actor.ownerUserId,
            lock_version: existing.lockVersion,
          },
          ...txOpts,
        });
        const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
        if (affected === 0) {
          throw new PowerUxServiceError(
            'VERSION_CONFLICT',
            409,
            `视图「${existing.name}」发生并发更新冲突，请刷新后重试`,
          );
        }

        const refreshed = await model.findOne({ where: { id: existing.id }, ...txOpts });
        return refreshed
          ? mapSavedViewRow(toPlain(refreshed))
          : mapSavedViewRow({ ...existingPlain, ...updates });
      }

      // Create new saved view
      const existingInScope = (
        await model.findAll({
          where: { owner_user_id: actor.ownerUserId, scope: data.scope },
          ...txOpts,
        })
      )
        .map(toPlain)
        .filter(
          (r: Record<string, any>) =>
            ownerMatches(r.owner_user_id, actor.ownerUserId) && String(r.scope) === data.scope,
        );

      if (existingInScope.length >= MAX_SAVED_VIEWS_PER_USER_SCOPE) {
        throw new PowerUxServiceError(
          'SAVED_VIEW_LIMIT_EXCEEDED',
          400,
          `每个模块最多保存 ${MAX_SAVED_VIEWS_PER_USER_SCOPE} 个个人视图，请先删除不常用视图`,
          { limit: MAX_SAVED_VIEWS_PER_USER_SCOPE, scope: data.scope },
        );
      }

      if (existingInScope.some((r: Record<string, any>) => String(r.name) === data.name)) {
        throw new PowerUxServiceError(
          'DUPLICATE_SAVED_VIEW_NAME',
          409,
          `当前分类下已存在同名视图「${data.name}」`,
        );
      }

      const isDefault = data.isDefault === true;
      const isPinned = data.isPinned === true;

      if (isDefault) {
        await clearOtherDefaultsInScope(model, actor.ownerUserId, data.scope, null, txOpts, now);
      }

      const created = await model.create(
        {
          owner_user_id: actor.ownerUserId,
          scope: data.scope,
          name: data.name,
          filters_json: filtersCheck.value,
          sort_json: sortCheck.value,
          is_pinned: isPinned,
          is_default: isDefault,
          lock_version: 1,
          created_at: now,
          updated_at: now,
        },
        txOpts,
      );
      return mapSavedViewRow(toPlain(created));
    });
  } catch (err) {
    if (err instanceof PowerUxServiceError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new PowerUxServiceError(
        'DUPLICATE_SAVED_VIEW_NAME',
        409,
        `当前分类下已存在同名视图「${data.name}」`,
      );
    }
    throw err;
  }
}

export async function deleteSavedView(
  db: Database,
  input: unknown,
  actor: PowerUxActor,
): Promise<SavedViewDeleteResponse> {
  assertPowerUxHasRole(actor, SAVED_VIEWS_WRITE_ROLES, '删除个人筛选视图');
  const parsed = SavedViewDeleteSchema.safeParse(input);
  if (!parsed.success) {
    throw new PowerUxServiceError(
      'INVALID_SAVED_VIEW_ID',
      400,
      parsed.error.issues[0]?.message ?? '视图 ID 无效',
    );
  }
  const id = parsed.data.id;
  const model = getSavedViewsModel(db);

  return runInPowerUxTransaction(db, `rd_saved_views:${actor.ownerUserId}:delete:${id}`, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};
    const found = await model.findOne({ where: { id }, ...txOpts });
    if (!found) {
      throw new PowerUxServiceError('SAVED_VIEW_NOT_FOUND', 404, `未找到个人视图 #${id}`);
    }
    const plain = toPlain(found);
    if (!ownerMatches(plain.owner_user_id, actor.ownerUserId)) {
      throw new PowerUxServiceError(
        'FORBIDDEN_SAVED_VIEW_ACCESS',
        403,
        '无权删除他人的个人筛选视图',
      );
    }

    if (typeof model.destroy === 'function') {
      await model.destroy({
        where: { id, owner_user_id: actor.ownerUserId },
        ...txOpts,
      });
    } else if (typeof (found as any).destroy === 'function') {
      await (found as any).destroy(txOpts);
    } else {
      throw new PowerUxServiceError(
        'SAVED_VIEWS_DELETE_UNSUPPORTED',
        500,
        '数据模型不支持删除操作',
      );
    }

    return {
      deletedId: id,
      scope: (plain.scope || 'tasks') as SavedViewScope,
    };
  });
}
