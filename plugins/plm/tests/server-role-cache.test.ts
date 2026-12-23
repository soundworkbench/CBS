import { describe, expect, it, vi } from 'vitest';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';

vi.mock('@nocobase/database', () => ({
  defineCollection: (opts: unknown) => opts,
}));
import {
  queryCanonicalDbRoles,
  requireAccessAdminActor,
  resolveTrustedAccessActor,
} from '../src/server/access-control/auth-resolver';
import { AccessControlError } from '../src/server/access-control/errors';
import { resolveTrustedInsightActionsActor } from '../src/server/insight-actions/actions';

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

describe('Server Role Memoization (Strict Same-Request ctx.state + Zero Cross-Request Window)', () => {
  it('memoizes repeated role resolutions within the same request to 1 DB query', async () => {
    const { db, findAll } = createMockRoleDb({ '101': ['rd_builder'] });
    const ctx = makeCtx('101', db);

    const r1 = await queryCanonicalDbRoles(db, '101', ctx);
    const r2 = await resolveTrustedAccessActor(ctx, db);
    const r3 = await resolveTrustedInsightActionsActor(ctx, db);
    const r4 = await requireAccessAdminActor(ctx, db, '测试同请求复核');

    expect(r1.roles).toEqual(['rd_builder']);
    expect(r2.dbRoles).toEqual(['rd_builder']);
    expect(r3.roles).toEqual(['rd_builder']);
    expect(r4.effectiveRoles).toEqual(['rd_builder']);
    expect(findAll).toHaveBeenCalledTimes(1);
  });

  it('immediately enforces DB role downgrade/revocation on the very next request with zero manual invalidation (403, 0 ms lag)', async () => {
    const rolesByUser: Record<string, string[]> = { '202': ['admin'] };
    const { db, findAll } = createMockRoleDb(rolesByUser);

    // Request 1: admin succeeds
    const req1 = makeCtx('202', db);
    const adminActor = await requireAccessAdminActor(req1, db, '查看敏感治理数据');
    expect(adminActor.effectiveRoles).toEqual(['admin']);
    expect(findAll).toHaveBeenCalledTimes(1);

    // Direct DB / NocoBase native UI downgrade without calling any invalidation helper
    rolesByUser['202'] = ['rd_member'];

    // Request 2 (new ctx): immediately queries DB live -> downgraded roles & 403
    const req2 = makeCtx('202', db);
    const resolvedAfterDowngrade = await queryCanonicalDbRoles(db, '202', req2);
    expect(resolvedAfterDowngrade.roles).toEqual(['rd_member']);
    expect(findAll).toHaveBeenCalledTimes(2);

    await expect(requireAccessAdminActor(req2, db, '查看敏感治理数据')).rejects.toThrow(
      AccessControlError,
    );
    try {
      await requireAccessAdminActor(req2, db, '查看敏感治理数据');
      expect.unreachable('expected 403 AccessControlError');
    } catch (err) {
      expect(err).toBeInstanceOf(AccessControlError);
      expect((err as AccessControlError).status).toBe(403);
    }
    // Same req2 reused ctx.state memoization from resolvedAfterDowngrade
    expect(findAll).toHaveBeenCalledTimes(2);

    // Direct DB full revocation (empty roles) -> Request 3 immediately returns [] and 403
    rolesByUser['202'] = [];
    const req3 = makeCtx('202', db);
    try {
      await requireAccessAdminActor(req3, db, '查看敏感治理数据');
      expect.unreachable('expected 403 AccessControlError');
    } catch (err) {
      expect(err).toBeInstanceOf(AccessControlError);
      expect((err as AccessControlError).status).toBe(403);
    }
    const resolvedEmpty = await queryCanonicalDbRoles(db, '202', req3);
    expect(resolvedEmpty.roles).toEqual([]);
    expect(resolvedEmpty.verifiedFromDb).toBe(true);
  });

  it('remains strictly fail-closed and never memoizes unverified DB failures', async () => {
    const state = { failAll: true };
    const findAll = vi.fn(async () => {
      if (state.failAll) throw new Error('ECONNRESET');
      return [{ roleName: 'rd_pmo' }];
    });
    const db = {
      getCollection: (name: string) =>
        name === 'rolesUsers' ? { model: { findAll } } : undefined,
    } as unknown as Database;

    const ctx = makeCtx('404', db);
    const failed = await queryCanonicalDbRoles(db, '404', ctx);
    expect(failed.verifiedFromDb).toBe(false);
    expect(failed.dbQueryFailed).toBe(true);
    expect(failed.roles).toEqual([]);

    // Once DB recovers, even on the same ctx, it must NOT return a cached failure
    state.failAll = false;
    const recovered = await queryCanonicalDbRoles(db, '404', ctx);
    expect(recovered.verifiedFromDb).toBe(true);
    expect(recovered.roles).toEqual(['rd_pmo']);
  });
});
