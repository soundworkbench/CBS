import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import {
  canQmsAction, computeQmsCapabilities, hasAnyQmsAccessRole, QMS_DEFAULT_RBAC_POLICY, resolveQmsRbacPolicy,
  type QmsPolicyAction,
} from '../src/shared/roles';
import { createQmsActions } from '../src/server/actions';
import { queryCanonicalDbRoles, requireQmsAction, requireQmsRole } from '../src/server/access-control';
import { setQmsBlueprintProvider } from '../src/server/blueprint';

function makeMockDb(roleMap: Record<string, string[]>, options?: { failRolesQuery?: boolean }) {
  const findAll = vi.fn(async ({ where }: { where: { userId?: string | number; user_id?: string | number } }) => {
    if (options?.failRolesQuery) throw new Error('db connection lost');
    const key = String(where.userId ?? where.user_id ?? '');
    return (roleMap[key] ?? []).map((roleName) => ({ roleName }));
  });
  const db = {
    getCollection: (name: string) => {
      if (name === 'rolesUsers') return { model: { findAll } };
      if (name === 'qms_audit_logs') return { model: { findAll: vi.fn(async () => []) } };
      return null;
    },
    getRepository: () => null,
  } as unknown as Database;
  return { db, findAll };
}

function makeCtx(overrides?: {
  method?: string;
  userId?: string | number | null;
  isGuest?: boolean;
  spoofedRoles?: string[];
  spoofedHeaderRole?: string;
}): ActionContext {
  const headers: Record<string, string> = {};
  if (overrides?.spoofedHeaderRole) {
    headers['x-role'] = overrides.spoofedHeaderRole;
  }
  return {
    method: overrides?.method ?? 'GET',
    request: { method: overrides?.method ?? 'GET', headers },
    state: {
      currentRole: overrides?.spoofedHeaderRole,
      currentUser:
        overrides?.userId === null || overrides?.userId === undefined
          ? undefined
          : {
              id: overrides.userId,
              isGuest: overrides.isGuest ?? false,
              roles: overrides.spoofedRoles ?? [],
            },
    },
    status: 200,
    body: undefined,
    set: vi.fn(),
  } as unknown as ActionContext;
}

describe('QMS Fail-Closed 6-role auth, access & systemBlueprint endpoints', () => {
  afterEach(() => {
    setQmsBlueprintProvider(null);
  });

  it('rejects anonymous and guest requests with 401 on both access and systemBlueprint', async () => {
    const { db } = makeMockDb({});
    const actions = createQmsActions(db);

    for (const ctx of [makeCtx(), makeCtx({ userId: '10', isGuest: true }), makeCtx({ userId: 'anonymous' })]) {
      await actions.access(ctx, async () => {});
      expect(ctx.status).toBe(401);

      const bpCtx = makeCtx({ userId: (ctx.state.currentUser as { id?: string } | undefined)?.id, isGuest: (ctx.state.currentUser as { isGuest?: boolean } | undefined)?.isGuest });
      await actions.systemBlueprint(bpCtx, async () => {});
      expect(bpCtx.status).toBe(401);
    }
  });

  it('never trusts client X-Role header or session currentUser.roles and fails closed with 403', async () => {
    const { db } = makeMockDb({ '42': [] });
    const actions = createQmsActions(db);
    const ctx = makeCtx({
      userId: '42',
      spoofedRoles: ['qms_admin', 'root'],
      spoofedHeaderRole: 'qms_admin',
    });

    await actions.access(ctx, async () => {});
    expect(ctx.status).toBe(403);
  });

  it('memoizes DB role lookup within a single HTTP request (ctx.state) and re-queries on next request', async () => {
    const roleMap: Record<string, string[]> = { '7': ['qms_qe'] };
    const { db, findAll } = makeMockDb(roleMap);

    const ctx1 = makeCtx({ userId: '7' });
    const r1 = await queryCanonicalDbRoles(db, '7', ctx1);
    const r2 = await queryCanonicalDbRoles(db, '7', ctx1);
    expect(r1.roles).toEqual(['qms_qe']);
    expect(r2.roles).toEqual(['qms_qe']);
    expect(findAll).toHaveBeenCalledTimes(1);

    // Revoke role in DB -> new request sees revocation immediately (0ms lag).
    roleMap['7'] = [];
    const ctx2 = makeCtx({ userId: '7' });
    await expect(requireQmsRole(ctx2, db)).rejects.toMatchObject({ status: 403 });
  });

  it('authorizes all 6 QMS roles with Chinese roleLabel and scoped capabilities', async () => {
    for (const role of ['qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe', 'qms_doc_ctrl', 'qms_viewer']) {
      const { db } = makeMockDb({ '100': [role] });
      const actions = createQmsActions(db);
      const ctx = makeCtx({ userId: '100' });

      await actions.access(ctx, async () => {});
      expect(ctx.status).toBe(200);
      const body = ctx.body as { roleLabel: string; canAccess: boolean; capabilities: Record<string, boolean> };
      expect(body.canAccess).toBe(true);
      expect(body.roleLabel).not.toContain('qms_');
      expect(body.capabilities.canAccessWorkbench).toBe(true);
      expect(body.capabilities.canViewBlueprint).toBe(true);
      expect(body.capabilities.canManageSettings).toBe(role === 'qms_admin');
      expect(body.capabilities.canReadAuditLogs).toBe(role === 'qms_admin' || role === 'qms_qa_mgr');
    }
  });

  it('fails closed with 403 when DB role verification throws', async () => {
    const { db } = makeMockDb({ '55': ['qms_admin'] }, { failRolesQuery: true });
    const actions = createQmsActions(db);
    const ctx = makeCtx({ userId: '55' });

    await actions.access(ctx, async () => {});
    expect(ctx.status).toBe(403);
  });

  it('serves systemBlueprint HTML to QMS readers, rejects non-GET and guards the private override hook', async () => {
    const { db } = makeMockDb({ '88': ['qms_viewer'], '89': [] });
    const actions = createQmsActions(db);

    const postCtx = makeCtx({ method: 'POST', userId: '88' });
    await actions.systemBlueprint(postCtx, async () => {});
    expect(postCtx.status).toBe(405);

    const getCtx = makeCtx({ method: 'GET', userId: '88' });
    await actions.systemBlueprint(getCtx, async () => {});
    expect(getCtx.status).toBe(200);
    expect(getCtx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect((getCtx.body as { html: string }).html).toContain('质量工作台系统蓝图');

    const provider = vi.fn(() => '<main><h1>定制质量蓝图</h1></main>');
    setQmsBlueprintProvider(provider);
    const denied = makeCtx({ userId: '89', spoofedHeaderRole: 'admin' });
    await actions.systemBlueprint(denied, async () => {});
    expect(denied.status).toBe(403);
    expect(provider).not.toHaveBeenCalled();

    const overrideCtx = makeCtx({ method: 'GET', userId: '88' });
    await actions.systemBlueprint(overrideCtx, async () => {});
    expect(overrideCtx.status).toBe(200);
    expect((overrideCtx.body as { html: string }).html).toContain('定制质量蓝图');
  });
});

describe('QMS access policy matrix', () => {
  // The permissions in force before policies became configurable, in the order of the roles below.
  const roles = ['root', 'admin', 'qms_admin', 'qms_qa_mgr', 'qms_qe', 'qms_sqe', 'qms_doc_ctrl', 'qms_viewer',
    'qms_engineer', 'qms_auditor', 'member'];
  const matrix: Record<QmsPolicyAction, string> = {
    'workbench.access': '11111111000',
    'inspection.read': '11100001110',
    'inspection.write': '11100000100',
    'ncr.write': '11111000000',
    'mrb.review': '11111100000',
    'ex.concession.approve': '11100000000',
    'ncr.void': '11110000000',
    'capa.write': '11111100000',
    'capa.ecr.launch': '11111000000',
    'scar.write': '11110100000',
    'training.manage': '11110010000',
    'plm.docs.sync': '11110010000',
    'supplier.freeze.approve': '11100000000',
    'controlled_doc.publish': '11100000000',
    'audit.read': '11110000000',
    'settings.manage': '11100000000',
    'mcp.read': '11100001110',
  };
  const actions = Object.keys(matrix) as QmsPolicyAction[];
  const row = (test: (role: string) => boolean) => roles.map(role => test(role) ? '1' : '0').join('');

  it('keeps the previous permissions of every role by default', async () => {
    expect(QMS_DEFAULT_RBAC_POLICY.rules.map(rule => rule.action).sort()).toEqual([...actions].sort());
    for (const action of actions) expect(row(role => canQmsAction([role], action)), action).toBe(matrix[action]);
    expect(row(role => computeQmsCapabilities([role]).canAccessWorkbench)).toBe('11111111110');
    expect(row(role => hasAnyQmsAccessRole([role]))).toBe(matrix['workbench.access']);

    const { db } = makeMockDb(Object.fromEntries(roles.map(role => [role, [role]])));
    for (const action of actions) for (const role of roles) {
      const result = requireQmsAction(makeCtx({ userId: role }), db, action);
      if (canQmsAction([role], action)) await expect(result).resolves.toMatchObject({ effectiveRoles: [role] });
      else await expect(result).rejects.toMatchObject({ status: 403 });
    }
  });

  it('replaces only the configured actions of its own domain', () => {
    const stored = { rules: [
      { domain: 'qms', action: 'ncr.write', allowedRoles: ['Local_Inspector'] },
      { domain: 'qms', action: 'mcp.read', allowedRoles: [] },
      { domain: 'other', action: 'scar.write', allowedRoles: ['member'] },
      { domain: 'qms', action: 'unknown', allowedRoles: ['member'] },
    ] };
    expect(canQmsAction(['local_inspector'], 'ncr.write', stored)).toBe(true);
    for (const role of roles) {
      expect(canQmsAction([role], 'ncr.write', stored)).toBe(false);
      expect(canQmsAction([role], 'mcp.read', stored)).toBe(false);
    }
    expect(row(role => canQmsAction([role], 'scar.write', stored))).toBe(matrix['scar.write']);
    expect(resolveQmsRbacPolicy(stored).rules).toHaveLength(actions.length);
    for (const invalid of [undefined, null, 'x', [], {}, { rules: [{ domain: 'qms' }] }]) {
      expect(resolveQmsRbacPolicy(invalid)).toEqual(QMS_DEFAULT_RBAC_POLICY);
    }
  });

  it('does not lose the grants of a user who also has an unusually named or repeated role', () => {
    expect(canQmsAction(['质量部 本地角色', ' QMS_QE ', 'qms_qe', ''], 'ncr.write')).toBe(true);
    expect(canQmsAction(['质量部 本地角色', 'guest', ''], 'ncr.write')).toBe(false);
    expect(computeQmsCapabilities(['qms_admin'], false).canManageNcr).toBe(false);
  });

  it('denies every action when the roles could not be verified', async () => {
    const { db } = makeMockDb({ '1': ['root'] }, { failRolesQuery: true });
    for (const action of actions) {
      await expect(requireQmsAction(makeCtx({ userId: '1' }), db, action)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('reads the policy once per request and again for the next one', async () => {
    const { db } = makeMockDb({ '1': ['qms_qe'] });
    let allowedRoles = ['qms_qe'];
    const query = vi.fn(async () => [[{ payload: { rules: [{ domain: 'qms', action: 'ncr.write', allowedRoles }] } }]]);
    db.sequelize = { query };
    const ctx = makeCtx({ userId: '1' });
    await requireQmsAction(ctx, db, 'ncr.write');
    await requireQmsAction(ctx, db, 'capa.write');
    expect(query).toHaveBeenCalledOnce();
    allowedRoles = [];
    await expect(requireQmsAction(makeCtx({ userId: '1' }), db, 'ncr.write')).rejects.toMatchObject({ status: 403 });
    expect(query).toHaveBeenCalledTimes(2);
  });
});
