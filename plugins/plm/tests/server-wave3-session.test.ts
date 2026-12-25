import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { describe, expect, it, vi } from 'vitest';
import { createBomSubstituteActions } from '../src/server/bom-substitute/actions';
import { createCollabOpsActions } from '../src/server/collab-ops/actions';
import type { ResourcerActionHandler } from '../src/server/plugin-action-helpers';
import { createWave3Actions, WAVE3_LOGGED_IN_ACTION_NAMES } from '../src/server/plugin-wave3-actions';

vi.mock('@nocobase/database', () => ({ defineCollection: (collection: unknown) => collection }));

const lists = ['bomSubstitutesList', 'exGuardLocksList', 'bomSubstituteAuditsList', 'escalationLogsList'];

function fixture(roles: string[], standalone = false) {
  const readData = vi.fn(async () => []);
  const db = {
    getCollection(name: string) {
      if (name === 'rolesUsers') return { model: { findAll: async () => [] } };
      return { model: { findAll: readData } };
    },
    getRepository(name: string) {
      if (name === 'users') return { findOne: async () => ({ id: 17, roles }) };
    },
  } as unknown as Database;
  const actions: Record<string, ResourcerActionHandler> = standalone
    ? { ...createBomSubstituteActions(db), ...createCollabOpsActions(db, { env: {} }) }
    : createWave3Actions({ db }, { env: {} });

  async function invoke(name: string, user: Record<string, unknown> | null) {
    const ctx = {
      state: { currentUser: user, currentRole: 'root' },
      headers: { 'x-role': 'root' },
      request: { query: {} },
      action: { params: {} },
      status: 200,
    } as unknown as ActionContext;
    const next = vi.fn(async () => {});
    await actions[name](ctx, next);
    expect(next).toHaveBeenCalledOnce();
    return ctx;
  }
  return { invoke, readData };
}

describe('Wave 3 DB role gate', () => {
  it.each(WAVE3_LOGGED_IN_ACTION_NAMES)('rejects anonymous and revoked callers before %s runs', async name => {
    const { invoke, readData } = fixture([]);
    expect((await invoke(name, null)).status).toBe(401);
    expect(await invoke(name, { id: 17, roles: ['root'] })).toMatchObject({
      status: 403, body: { code: 'FORBIDDEN_WORKBENCH_ROLE' },
    });
    expect(readData).not.toHaveBeenCalled();
  });

  for (const standalone of [true, false]) {
    describe(standalone ? 'module factories' : 'createWave3Actions', () => {
      it.each(lists)('enforces DB membership on %s', async name => {
        const user = { id: 17, roles: [] };
        for (const roles of [[], ['unrelated']]) {
          const { invoke, readData } = fixture(roles, standalone);
          expect((await invoke(name, null)).status).toBe(401);
          expect(await invoke(name, user)).toMatchObject({
            status: 403, body: { code: 'FORBIDDEN_WORKBENCH_ROLE' },
          });
          expect(readData).not.toHaveBeenCalled();
        }
        for (const role of ['rd_member', 'rd_viewer']) {
          const { invoke, readData } = fixture([role], standalone);
          expect(await invoke(name, user)).toMatchObject({ status: 200, body: { data: expect.any(Object) } });
          expect(readData).toHaveBeenCalled();
        }
      });
    });
  }

  it('keeps write permissions separate from workbench membership', async () => {
    const { invoke } = fixture(['rd_viewer']);
    for (const action of ['exGuardLockUpsert', 'bomSubstituteAdd', 'escalationScanRun']) {
      expect(await invoke(action, { id: 17, roles: ['root'] })).toMatchObject({
        status: 403, body: { code: 'FORBIDDEN' },
      });
    }
  });
});
