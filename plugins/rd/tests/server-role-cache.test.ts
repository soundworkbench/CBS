import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';

vi.mock('@nocobase/database', () => ({
  defineCollection: (opts: unknown) => opts,
}));
import {
  getAccessGeneration,
  invalidateRoleCache,
  queryCanonicalDbRoles,
  resolveTrustedAccessActor,
  ROLE_CACHE_TTL_MS,
} from '../src/server/access-control/auth-resolver';
import { resolveTrustedInsightActionsActor } from '../src/server/insight-actions/actions';
import { RdReadCache } from '../src/server/read-cache';

function createMockRoleDb(rolesByUser: Record<string, string[]>, opts?: { failAll?: boolean }) {
  const findAll = vi.fn(async ({ where }: { where: { userId?: string | number; user_id?: string | number } }) => {
    if (opts?.failAll) throw new Error('DB connection lost');
    const key = String(where.userId ?? where.user_id ?? '');
    const roles = rolesByUser[key] ?? [];
    return roles.map((roleName) => ({ roleName }));
  });
  const db = {
    getCollection: (name: string) =>
      name === 'rolesUsers' ? { model: { findAll } } : undefined,
  } as unknown as Database;
  return { db, findAll };
}

function makeCtx(userId: string, db?: Database): ActionContext {
  return {
    db,
    state: {
      currentUser: { id: userId, username: `user_${userId}` },
    },
    request: { method: 'GET', headers: {}, query: {} },
    action: { params: {} },
  } as unknown as ActionContext;
}

describe('Server Role Memoization (ctx.state + 10s TTL + Fail-Closed)', () => {
  it('memoizes repeated queryCanonicalDbRoles calls within the same request to 1 DB query', async () => {
    const { db, findAll } = createMockRoleDb({ '101': ['rd_pmo'] });
    const ctx = makeCtx('101', db);

    const r1 = await queryCanonicalDbRoles(db, '101', ctx);
    const r2 = await resolveTrustedAccessActor(ctx, db);
    const r3 = await resolveTrustedInsightActionsActor(ctx, db);

    expect(r1.roles).toEqual(['rd_pmo']);
    expect(r2.dbRoles).toEqual(['rd_pmo']);
    expect(r3.roles).toEqual(['rd_pmo']);
    expect(findAll).toHaveBeenCalledTimes(1);
  });

  it('serves subsequent requests within 10s TTL from memory and re-queries after expiry', async () => {
    let now = 1_000_000;
    const nowFn = () => now;
    const { db, findAll } = createMockRoleDb({ '202': ['rd_member'] });

    const first = await queryCanonicalDbRoles(db, '202', makeCtx('202', db), { nowFn });
    expect(first.roles).toEqual(['rd_member']);
    expect(findAll).toHaveBeenCalledTimes(1);

    // 5s later (within 10s TTL) -> cache hit
    now += 5_000;
    const second = await queryCanonicalDbRoles(db, '202', makeCtx('202', db), { nowFn });
    expect(second.roles).toEqual(['rd_member']);
    expect(findAll).toHaveBeenCalledTimes(1);

    // Past 10s TTL -> re-queries DB
    now += ROLE_CACHE_TTL_MS + 1;
    const third = await queryCanonicalDbRoles(db, '202', makeCtx('202', db), { nowFn });
    expect(third.roles).toEqual(['rd_member']);
    expect(findAll).toHaveBeenCalledTimes(2);
  });

  it('immediately invalidates role cache on invalidateRoleCache() and readCache.invalidateNamespaces(["access"])', async () => {
    const rolesByUser: Record<string, string[]> = { '303': ['rd_viewer'] };
    const { db, findAll } = createMockRoleDb(rolesByUser);

    const before = await queryCanonicalDbRoles(db, '303', makeCtx('303', db));
    expect(before.roles).toEqual(['rd_viewer']);
    expect(findAll).toHaveBeenCalledTimes(1);

    // Role changes in DB + invalidateRoleCache()
    rolesByUser['303'] = ['rd_builder'];
    const genBefore = getAccessGeneration();
    invalidateRoleCache();
    expect(getAccessGeneration()).toBe(genBefore + 1);

    const afterDirect = await queryCanonicalDbRoles(db, '303', makeCtx('303', db));
    expect(afterDirect.roles).toEqual(['rd_builder']);
    expect(findAll).toHaveBeenCalledTimes(2);

    // Role changes in DB + readCache.invalidateNamespaces(['access'])
    rolesByUser['303'] = ['rd_member'];
    const readCache = new RdReadCache();
    readCache.invalidateNamespaces(['access']);

    const afterReadCache = await queryCanonicalDbRoles(db, '303', makeCtx('303', db));
    expect(afterReadCache.roles).toEqual(['rd_member']);
    expect(findAll).toHaveBeenCalledTimes(3);
  });

  it('remains strictly fail-closed and never caches unverified DB failures', async () => {
    const state = { failAll: true };
    const findAll = vi.fn(async () => {
      if (state.failAll) throw new Error('ECONNRESET');
      return [{ roleName: 'rd_pmo' }];
    });
    const db = {
      getCollection: (name: string) =>
        name === 'rolesUsers' ? { model: { findAll } } : undefined,
    } as unknown as Database;

    const failed = await queryCanonicalDbRoles(db, '404', makeCtx('404', db));
    expect(failed.verifiedFromDb).toBe(false);
    expect(failed.roles).toEqual([]);

    // Once DB recovers, next call must NOT return cached failure
    state.failAll = false;
    const recovered = await queryCanonicalDbRoles(db, '404', makeCtx('404', db));
    expect(recovered.verifiedFromDb).toBe(true);
    expect(recovered.roles).toEqual(['rd_pmo']);
  });
});
