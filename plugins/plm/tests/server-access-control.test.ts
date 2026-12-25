import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  ACCESS_CONTROL_ACTION_NAMES,
  ACCESS_CONTROL_COLLECTIONS,
  ACCESS_CONTROL_COLLECTION_NAMES,
  ACCESS_CONTROL_CONSTRAINT_NAMES,
  ACCESS_CONTROL_INDEX_NAMES,
  ACCESS_CONTROL_RESTRICTED_REST_COLLECTION_NAMES,
  ACCESS_CONTROL_TRIGGER_NAMES,
  ACCESS_ROLE_GOVERNANCE_LOCK_KEY,
  ACCESS_ROLE_GOVERNANCE_LOCK_NS,
  RESTRICTED_REST_COLLECTION_NAMES,
  buildAccessControlDdlStatements,
  createAccessControlActions,
  ensureAccessControlTables,
  registerAccessControlCollections,
} from '../src/server/access-control/index';

import { createMockAccessDb, makeAccessCtx as makeCtx } from './fixtures/access-control-db';
import { RdReadCache } from '../src/server/read-cache';
import { listAccessAuditLogs } from '../src/server/access-control/audit-log-service';

describe('Access Control collections, DDL & immutability triggers', () => {
  it('exports required collections, REST ACL literal alias, and <= 60 byte PG identifiers', () => {
    expect(ACCESS_CONTROL_COLLECTIONS).toHaveLength(2);
    expect(ACCESS_CONTROL_COLLECTION_NAMES).toEqual([
      'rd_access_allowlist',
      'rd_access_audit_logs',
    ]);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_access_allowlist',
      'rd_access_audit_logs',
    ]);
    expect(ACCESS_CONTROL_RESTRICTED_REST_COLLECTION_NAMES).toBe(
      RESTRICTED_REST_COLLECTION_NAMES,
    );

    for (const ident of [
      ...ACCESS_CONTROL_INDEX_NAMES,
      ...ACCESS_CONTROL_CONSTRAINT_NAMES,
      ...ACCESS_CONTROL_TRIGGER_NAMES,
    ]) {
      expect(Buffer.byteLength(ident, 'utf8')).toBeLessThanOrEqual(60);
    }

    const ddl = buildAccessControlDdlStatements().join('\n');
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS "rd_access_allowlist"');
    expect(ddl).toContain('CREATE TABLE IF NOT EXISTS "rd_access_audit_logs"');
    expect(ddl).toContain('CREATE OR REPLACE FUNCTION "fn_rd_acc_audit_immutable"');
    expect(ddl).toContain('BEFORE UPDATE OR DELETE ON "rd_access_audit_logs"');
    expect(ddl).toContain("ERRCODE = '42501'");
  });

  it('ensures tables idempotently on Postgres and skips non-Postgres dialects', async () => {
    const pgMock = createMockAccessDb({}, { dialect: 'postgres' });
    registerAccessControlCollections(pgMock.db);
    const pgRes = await ensureAccessControlTables(pgMock.db);
    expect(pgRes.executed).toBeGreaterThanOrEqual(10);
    expect(pgMock.executedSql.length).toBe(pgRes.executed);

    const sqliteMock = createMockAccessDb({}, { dialect: 'sqlite' });
    const sqliteRes = await ensureAccessControlTables(sqliteMock.db);
    expect(sqliteRes.executed).toBe(0);
  });

  it('enforces append-only immutability on rd_access_audit_logs', async () => {
    const { models } = createMockAccessDb();
    await expect(models.auditModel.update()).rejects.toThrow(/append-only/i);
    await expect(models.auditModel.destroy()).rejects.toThrow(/append-only/i);
  });
});

describe('Access Control auth, RBAC fail-closed & capabilities', () => {
  const adminActions = ACCESS_CONTROL_ACTION_NAMES.filter((n) => n !== 'accessProfileMe');

  it('returns 401 for anonymous and guest callers on every action', async () => {
    const { db } = createMockAccessDb({
      users: [{ id: 9, username: 'guest_only' }],
      rolesUsers: [{ userId: 9, roleName: 'guest' }],
    });
    const actions = createAccessControlActions(db);

    for (const actionName of ACCESS_CONTROL_ACTION_NAMES) {
      const anonCtx = makeCtx(db, { user: null });
      await actions[actionName](anonCtx, async () => {});
      expect(anonCtx.status, `${actionName} anon`).toBe(401);

      const guestFlagCtx = makeCtx(db, { user: { id: 8, username: 'guest', isGuest: true } });
      await actions[actionName](guestFlagCtx, async () => {});
      expect(guestFlagCtx.status, `${actionName} guest flag`).toBe(401);

      const guestRoleCtx = makeCtx(db, { user: { id: 9, username: 'guest_only' } });
      await actions[actionName](guestRoleCtx, async () => {});
      expect(guestRoleCtx.status, `${actionName} guest DB role`).toBe(401);
    }
  });

  it('rejects non-admin roles (including root, rd_pmo, plm_admin, doc_control, rd_member, rd_viewer) with 403', async () => {
    const nonAdminRoles = [
      'root',
      'rd_pmo',
      'pmo',
      'plm_admin',
      'doc_control',
      'rd_member',
      'rd_viewer',
    ];
    const users = nonAdminRoles.map((r, idx) => ({ id: idx + 10, username: `u_${r}` }));
    const rolesUsers = nonAdminRoles.map((r, idx) => ({ userId: idx + 10, roleName: r }));

    const { db } = createMockAccessDb({ users, rolesUsers });
    const actions = createAccessControlActions(db);

    for (let i = 0; i < nonAdminRoles.length; i += 1) {
      const role = nonAdminRoles[i];
      for (const actionName of adminActions) {
        const ctx = makeCtx(db, { user: { id: i + 10, username: `u_${role}` } });
        await actions[actionName](ctx, async () => {});
        expect(ctx.status, `${role} -> ${actionName}`).toBe(403);
      }
    }
  });

  it('keeps full and viewer-only accessProfileMe responses separate for the same member', async () => {
    const { db } = createMockAccessDb({
      rolesUsers: [
        { userId: 20, roleName: 'rd_member' },
        { userId: 20, roleName: 'rd_viewer' },
      ],
    });
    const profile = new RdReadCache().wrap('accessProfileMe', createAccessControlActions(db).accessProfileMe, db);
    const user = { id: 20, roles: ['rd_builder'] };
    const full = makeCtx(db, { user });
    await profile(full, async () => {});
    expect(full.body).toMatchObject({
      data: { roles: ['rd_member', 'rd_viewer'], capabilities: { canWriteWorkbench: true } },
    });

    const viewer = makeCtx(db, { user });
    // Host accessors need not be enumerable when the cache builds its role context.
    Object.defineProperty(viewer, 'headers', { enumerable: false, get: () => ({ 'X-Role': 'rd_viewer' }) });
    const stateOnly = makeCtx(db, { user, currentRole: 'rd_viewer' });
    for (const ctx of [viewer, stateOnly]) {
      await profile(ctx, async () => {});
      expect(ctx.body).toMatchObject({
        data: { roles: ['rd_viewer'], capabilities: { canWriteWorkbench: false } },
      });
    }
  });

  it('narrows active role via X-Role for dual-role user under only-use-union mode and blocks forged or root X-Role', async () => {
    const { db } = createMockAccessDb({
      rolesUsers: [
        { userId: 25, roleName: 'rd_member' },
        { userId: 25, roleName: 'rd_viewer' },
      ],
    });
    const actions = createAccessControlActions(db);
    const profile = new RdReadCache().wrap('accessProfileMe', actions.accessProfileMe, db);
    const user = { id: 25, roles: ['rd_member', 'rd_viewer'] };

    // 1. Union mode with currentRoles + X-Role: rd_viewer -> narrows to rd_viewer, canWriteWorkbench=false
    const unionViewer = makeCtx(db, {
      user,
      currentRole: '__union__',
      headers: { 'X-Role': 'rd_viewer' },
    });
    unionViewer.state.currentRoles = ['rd_member', 'rd_viewer'];
    await profile(unionViewer, async () => {});
    expect(unionViewer.body).toMatchObject({
      data: { roles: ['rd_viewer'], capabilities: { canWriteWorkbench: false } },
    });

    // 2. Union mode with currentRoles + X-Role: rd_member -> narrows to rd_member, canWriteWorkbench=true
    const unionMember = makeCtx(db, {
      user,
      currentRole: '__union__',
      headers: { 'X-Role': 'rd_member' },
    });
    unionMember.state.currentRoles = ['rd_member', 'rd_viewer'];
    await profile(unionMember, async () => {});
    expect(unionMember.body).toMatchObject({
      data: { roles: ['rd_member'], capabilities: { canWriteWorkbench: true } },
    });

    // 3. Union mode WITHOUT currentRoles + explicit X-Role: rd_viewer -> still narrows to rd_viewer
    const unionNoListViewer = makeCtx(db, {
      user,
      currentRole: '__union__',
      headers: { 'X-Role': 'rd_viewer' },
    });
    await profile(unionNoListViewer, async () => {});
    expect(unionNoListViewer.body).toMatchObject({
      data: { roles: ['rd_viewer'], capabilities: { canWriteWorkbench: false } },
    });

    // 4. Forged X-Role (rd_builder) or excluded X-Role (root) -> blocked fail-closed []
    for (const forged of ['rd_builder', 'admin', 'root']) {
      const ctx = makeCtx(db, {
        user,
        currentRole: '__union__',
        headers: { 'X-Role': forged },
      });
      ctx.state.currentRoles = ['rd_member', 'rd_viewer'];
      await profile(ctx, async () => {});
      expect(ctx.body, forged).toMatchObject({
        data: { roles: [], isAdmin: false, capabilities: { canWriteWorkbench: false, canManageAccess: false } },
      });
    }
  });

  it('rejects an unassigned X-Role from request headers even when ctx.headers is empty', async () => {
    const { db } = createMockAccessDb({ rolesUsers: [{ userId: 21, roleName: 'rd_viewer' }] });
    const ctx = makeCtx(db, { user: { id: 21, roles: ['rd_admin'] } });
    ctx.request.headers = { 'X-Role': 'rd_admin' };
    await createAccessControlActions(db).accessProfileMe(ctx, async () => {});
    expect(ctx.body).toMatchObject({
      data: { roles: [], isAdmin: false, capabilities: { canWriteWorkbench: false, canManageAccess: false } },
    });
  });

  it('blocks forged X-Role header & tampered session roles (403 on admin, fail-closed readonly on profileMe)', async () => {
    const { db } = createMockAccessDb({
      users: [{ id: 20, username: 'member_user' }],
      rolesUsers: [{ userId: 20, roleName: 'rd_member' }],
    });
    const actions = createAccessControlActions(db);

    // Forged X-Role: rd_builder + tampered currentUser.roles
    const profileCtx = makeCtx(db, {
      user: { id: 20, username: 'member_user', roles: ['rd_builder', 'admin'] },
      headers: { 'x-role': 'rd_builder' },
    });
    await actions.accessProfileMe(profileCtx, async () => {});
    expect(profileCtx.status).toBe(200);
    const data = (profileCtx.body as any).data;
    expect(data.roles).toEqual([]);
    expect(data.isAdmin).toBe(false);
    expect(data.capabilities.canManageAccess).toBe(false);
    expect(data.capabilities.canWriteWorkbench).toBe(false);

    const listCtx = makeCtx(db, {
      user: { id: 20, username: 'member_user', roles: ['rd_builder'] },
      headers: { 'x-role': 'rd_builder' },
    });
    await actions.accessMembersList(listCtx, async () => {});
    expect(listCtx.status).toBe(403);
  });

  it('fails closed (403) when DB role table is missing or role query errors', async () => {
    const missing = createMockAccessDb(
      { users: [{ id: 1, username: 'u1' }] },
      { omitRolesTable: true },
    );
    const ctx1 = makeCtx(missing.db, { user: { id: 1, username: 'u1', roles: ['rd_builder'] } });
    await createAccessControlActions(missing.db).accessMembersList(ctx1, async () => {});
    expect(ctx1.status).toBe(403);

    const errored = createMockAccessDb(
      { users: [{ id: 1, username: 'u1' }] },
      { failRolesQuery: true },
    );
    const ctx2 = makeCtx(errored.db, { user: { id: 1, username: 'u1', roles: ['rd_builder'] } });
    await createAccessControlActions(errored.db).accessMembersList(ctx2, async () => {});
    expect(ctx2.status).toBe(403);
  });

  it('returns only a safe current display name for form defaults', async () => {
    const { db } = createMockAccessDb({
      users: [{ id: 5, username: 'engineer' }],
      rolesUsers: [{ userId: 5, roleName: 'rd_member' }],
    });
    const actions = createAccessControlActions(db);
    for (const nickname of ['测试工程师', 'demo@example.com']) {
      const ctx = makeCtx(db, { user: { id: 5, nickname } });
      await actions.accessProfileMe(ctx, async () => {});
      expect(ctx.status).toBe(200);
      expect((ctx.body as any).data.displayName).toBe(nickname.includes('@') ? undefined : nickname);
    }
  });

  it('computes accurate role capabilities for accessProfileMe including pmo alias and narrow-only X-Role', async () => {
    const { db } = createMockAccessDb({
      users: [
        { id: 1, username: 'builder' },
        { id: 2, username: 'legacy_pmo' },
        { id: 3, username: 'plm_lead' },
        { id: 4, username: 'doc_lead' },
        { id: 5, username: 'engineer' },
        { id: 6, username: 'observer' },
      ],
      rolesUsers: [
        { userId: 1, roleName: 'rd_builder' },
        { userId: 1, roleName: 'rd_viewer' },
        { userId: 2, roleName: 'pmo' },
        { userId: 3, roleName: 'plm_admin' },
        { userId: 4, roleName: 'doc_control' },
        { userId: 5, roleName: 'rd_member' },
        { userId: 6, roleName: 'rd_viewer' },
      ],
    });
    const actions = createAccessControlActions(db);

    // Legacy `pmo` alias maps to `rd_pmo` capabilities
    const pmoCtx = makeCtx(db, { user: { id: 2, username: 'legacy_pmo' } });
    await actions.accessProfileMe(pmoCtx, async () => {});
    expect((pmoCtx.body as any).data.primaryRole).toBe('rd_pmo');
    expect((pmoCtx.body as any).data.capabilities).toEqual({
      canManageAccess: false,
      canManageVault: false,
      canDownloadVault: false,
      canViewConfidentialVault: false,
      canViewBom: true,
      canManageMcpKeys: false,
      canViewBlueprint: true,
      canViewBusinessFinancials: false,
      canDeleteProject: false,
      canFreezeBaseline: true,
      canManageCapacity: true,
      canManageTrl: true,
      canMassReplaceEcn: false,
      canManageExGuard: false,
      canManageTargetCost: false,
      canManageDocTemplates: false,
      canWriteWorkbench: true,
    });

    // `plm_admin` capabilities
    const plmCtx = makeCtx(db, { user: { id: 3, username: 'plm_lead' } });
    await actions.accessProfileMe(plmCtx, async () => {});
    expect((plmCtx.body as any).data.capabilities.canMassReplaceEcn).toBe(true);
    expect((plmCtx.body as any).data.capabilities.canManageExGuard).toBe(true);
    expect((plmCtx.body as any).data.capabilities.canManageTargetCost).toBe(true);
    expect((plmCtx.body as any).data.capabilities.canManageAccess).toBe(false);

    // `doc_control` capabilities
    const docCtx = makeCtx(db, { user: { id: 4, username: 'doc_lead' } });
    await actions.accessProfileMe(docCtx, async () => {});
    expect((docCtx.body as any).data.capabilities.canManageDocTemplates).toBe(true);
    expect((docCtx.body as any).data.capabilities.canWriteWorkbench).toBe(true);

    // `rd_viewer` is strictly read-only but retains independent blueprint view capability
    const viewerCtx = makeCtx(db, { user: { id: 6, username: 'observer' } });
    await actions.accessProfileMe(viewerCtx, async () => {});
    expect((viewerCtx.body as any).data.capabilities.canWriteWorkbench).toBe(false);
    expect((viewerCtx.body as any).data.capabilities.canManageAccess).toBe(false);
    expect((viewerCtx.body as any).data.capabilities.canViewBlueprint).toBe(true);

    // Legitimate X-Role narrowing (`rd_builder` narrows to `rd_viewer`)
    const narrowedCtx = makeCtx(db, {
      user: { id: 1, username: 'builder' },
      headers: { 'x-role': 'rd_viewer' },
    });
    await actions.accessProfileMe(narrowedCtx, async () => {});
    expect((narrowedCtx.body as any).data.roles).toEqual(['rd_viewer']);
    expect((narrowedCtx.body as any).data.isAdmin).toBe(false);
    expect((narrowedCtx.body as any).data.capabilities.canManageAccess).toBe(false);
    expect((narrowedCtx.body as any).data.capabilities.canViewBlueprint).toBe(true);
  });

  it('decouples canViewBlueprint from canManageAccess and denies non-blueprint roles', async () => {
    const { db } = createMockAccessDb({
      users: [
        { id: 10, username: 'root_user' },
        { id: 11, username: 'member_only' },
        { id: 12, username: 'insights_only' },
      ],
      rolesUsers: [
        { userId: 10, roleName: 'root' },
        { userId: 11, roleName: 'member' },
        { userId: 12, roleName: 'insights_viewer' },
      ],
    });
    const actions = createAccessControlActions(db);

    const rootCtx = makeCtx(db, { user: { id: 10, username: 'root_user' } });
    await actions.accessProfileMe(rootCtx, async () => {});
    expect((rootCtx.body as any).data.capabilities.canManageAccess).toBe(false);
    expect((rootCtx.body as any).data.capabilities.canViewBlueprint).toBe(true);

    for (const [id, username] of [[11, 'member_only'], [12, 'insights_only']] as const) {
      const deniedCtx = makeCtx(db, { user: { id, username } });
      await actions.accessProfileMe(deniedCtx, async () => {});
      expect((deniedCtx.body as any).data.capabilities.canManageAccess).toBe(false);
      expect((deniedCtx.body as any).data.capabilities.canViewBlueprint).toBe(false);
    }
  });
});

describe('Member governance, privileged-role guard & anti-self-lockout', () => {
  it('rejects normalized member names before changing roles or writing audit rows', async () => {
    const user = { id: 2, nickname: ' Ｑａ\u200b.Delta ' };
    const rolesUsers = [{ userId: 1, roleName: 'rd_builder' }, { userId: 2, roleName: 'rd_member' }];
    const { db, state, models } = createMockAccessDb({ users: [{ id: 1 }, user], rolesUsers });
    const actions = createAccessControlActions(db);

    for (const reason of [`业务交接 ${user.nickname}`, '甲'.repeat(500) + 'QA.DELTA']) {
      const ctx = makeCtx(db, { user: { id: 1 }, body: { userId: 2, roles: ['rd_viewer'], reason } });
      await actions.accessMemberRolesUpdate(ctx, async () => {});
      expect(ctx.status).toBe(400);
      expect(ctx.body).toMatchObject({
        code: 'PII_FORBIDDEN',
        error: { message: '操作原因严禁包含成员真实姓名，请仅说明业务职责或变更缘由' },
      });
    }
    expect(state.rolesUsers).toEqual(rolesUsers);
    expect(models.rolesUsersModel.create).not.toHaveBeenCalled();
    expect(models.rolesUsersModel.destroy).not.toHaveBeenCalled();
    expect(models.auditModel.create).not.toHaveBeenCalled();
  });

  it('pages audit events in SQL only without search and matches the redacted search order', async () => {
    const { db, models: { auditModel } } = createMockAccessDb({
      users: [{ id: 1, nickname: '示例甲' }],
      auditLogs: ['legacy', 'role_assigned', 'sensitive_action', null, 'role_assigned'].map((event_type, i) => ({
        id: i + 1, event_type, reason: '轮换 示例甲',
        created_at: i === 0 ? '2026-11-02T00:00:00Z' : '2026-11-01T00:00:00Z',
      })),
    });
    const filter = { page: 2, pageSize: 1, eventType: 'sensitive_action' };
    const page = await listAccessAuditLogs(db, { ...filter, search: '  ' });
    expect(page).toMatchObject({ total: 3, items: [{ id: '4', eventType: 'sensitive_action', reason: '轮换 [已脱敏]' }] });
    const query = auditModel.findAll.mock.calls[0][0]!;
    expect(query).toMatchObject({ limit: 1, offset: 1, order: [['created_at', 'DESC'], ['id', 'DESC']] });
    expect(auditModel.count).toHaveBeenCalledWith({ where: query.where });
    expect(await listAccessAuditLogs(db, { ...filter, search: '已脱敏' })).toEqual(page);
    expect(await listAccessAuditLogs(db, { search: '示例甲' })).toMatchObject({ total: 0, items: [] });
    expect(auditModel.findAll.mock.calls.slice(1)).toEqual([[], []]);
    expect(auditModel.count).toHaveBeenCalledTimes(1);
    expect(await listAccessAuditLogs(db, { ...filter, eventType: 'role_assigned' }))
      .toMatchObject({ total: 2, items: [{ id: '2' }] });
    expect(auditModel.count).toHaveBeenLastCalledWith({ where: { event_type: 'role_assigned' } });
    expect(await listAccessAuditLogs(db, { ...filter, eventType: 'unknown', page: 6 }))
      .toMatchObject({ total: 5, items: [] });
  });

  it('redacts member names from historical audit reasons and summary text without rewriting records', async () => {
    const name = '宁小树';
    const { db, state } = createMockAccessDb({
      users: [{ id: 1, nickname: '宁小' }, { id: 2, nickname: '宁\u200b小树' }, { id: 3, nickname: 'Qa.Delta' }],
      rolesUsers: [{ userId: 1, roleName: 'rd_builder' }],
      auditLogs: [{
        id: 902,
        event_type: 'role_assigned',
        actor_user_id: 1,
        actor_role_label: `系统管理员 ${name}`,
        target_user_id: 2,
        target_identifier: `成员 ${name}`,
        before_json: JSON.stringify({ description: `通知 ${name}` }),
        after_json: { labels: [{ [name]: '当前 QA.DELTA', code: 'RD-042' }] },
        reason: `由${name}发起角色轮换`,
        created_at: '2026-12-10T00:00:00Z',
      }],
    });
    const ctx = makeCtx(db, { user: { id: 1 } });
    await createAccessControlActions(db).accessAuditLogsList(ctx, async () => {});

    expect(ctx.status).toBe(200);
    expect(ctx.body).toMatchObject({ data: { items: [{
      actorRoleLabel: '系统管理员 [已脱敏]',
      targetIdentifier: '成员 [已脱敏]',
      beforeJson: { description: '通知 [已脱敏]' },
      afterJson: { labels: [{ '[已脱敏]': '当前 [已脱敏]', code: 'RD-042' }] },
      reason: '由[已脱敏]发起角色轮换',
    }] } });
    expect(JSON.stringify(ctx.body)).not.toContain(name);
    expect(state.auditLogs[0].reason).toContain(name);
  });

  it('searches safe host nicknames exclusively in the admin directory and keeps names out of audit', async () => {
    const name = '宁小树';
    const blocked = [
      ['１３８', '００００', '８０００'].join(''), 'fixture@example.org', ['1101', '0019990101', '123X'].join(''), ['ou', 'sample'].join('_'), '7' + '1'.repeat(18),
    ];
    const { db, state } = createMockAccessDb({
      users: [
        { id: 1, username: 'rd_admin_01', nickname: 'Anne-Marie O’Neil' },
        { id: 2, username: 'oidc_fixture_02', nickname: ' 宁\u200b小树\r\n ', employee_no: 'RD-042' },
        { id: 3, username: 'rd_empty', nickname: ' ' },
        { id: 4, username: 'rd_long', nickname: '宁'.repeat(80) },
        ...blocked.map((nickname, index) => ({ id: index + 5, username: `fixture_${String.fromCharCode(97 + index)}`, nickname })),
      ],
      rolesUsers: [{ userId: 1, roleName: 'rd_builder' }, { userId: 2, roleName: 'rd_member' }],
    });
    const actions = createAccessControlActions(db);
    const next = async () => {};
    const admin = { id: 1 };

    for (const search of ['小树', 'OIDC_FIXTURE_02', '2', 'RD-042']) {
      const ctx = makeCtx(db, { user: admin, query: { search } });
      await actions.accessMembersList(ctx, next);
      expect(ctx.status).toBe(200);
      expect(ctx.body).toMatchObject({ data: { items: [{ userId: '2', displayName: name, username: 'oidc_fixture_02' }] } });
    }

    const list = makeCtx(db, { user: admin });
    await actions.accessMembersList(list, next);
    expect((list.body as any).data.items.map((item: any) => item.displayName)).toEqual([
      'Anne-Marie O’Neil', name, 'rd_empty', '宁'.repeat(64), ...blocked.map((_, index) => `fixture_${String.fromCharCode(97 + index)}`),
    ]);
    for (const [user, status] of [[{ id: 2 }, 403], [undefined, 401]] as const) {
      const ctx = makeCtx(db, { user, query: { search: name } });
      await actions.accessMembersList(ctx, next);
      expect(ctx.status).toBe(status);
      expect(JSON.stringify(ctx.body)).not.toContain(name);
    }

    const update = makeCtx(db, { user: admin, body: { userId: 2, roles: ['rd_viewer'], reason: '角色轮换' } });
    await actions.accessMemberRolesUpdate(update, next);
    expect(update.status).toBe(200);
    expect(state.auditLogs).toHaveLength(1);
    const audit = makeCtx(db, { user: admin });
    await actions.accessAuditLogsList(audit, next);
    expect(audit.status).toBe(200);
    for (const payload of [update.body, state.auditLogs, audit.body]) {
      expect(JSON.stringify(payload)).not.toContain(name);
      expect(JSON.stringify(payload)).not.toContain('Anne-Marie');
    }
  });

  it('lists members with sanitized fields and never exposes password, token, phone, or raw email', async () => {
    const { db } = createMockAccessDb({
      users: [
        {
          id: 1,
          username: 'rd_admin_01',
          employee_no: 'RD-001',
          password: 'test-credential-355',
          token: 'secret-jwt-token',
          phone: ['138', '0000', '8000'].join(''),
          id_card: ['3101', '0019990101', '1234'].join(''),
          email: 'secret@example.com',
          status: 'active',
        },
        {
          id: 2,
          username: 'engineer@example.com',
          employee_no: 'RD-002',
          status: 'active',
        },
      ],
      rolesUsers: [
        { userId: 1, roleName: 'rd_builder' },
        { userId: 1, roleName: 'root' },
        { userId: 2, roleName: 'rd_member' },
      ],
    });
    const actions = createAccessControlActions(db);
    const ctx = makeCtx(db, { user: { id: 1, username: 'rd_admin_01' } });
    await actions.accessMembersList(ctx, async () => {});

    expect(ctx.status).toBe(200);
    const serialized = JSON.stringify(ctx.body);
    expect(serialized).not.toContain('test-credential-355');
    expect(serialized).not.toContain('secret-jwt-token');
    expect(serialized).not.toContain(['138', '0000', '8000'].join(''));
    expect(serialized).not.toContain(['3101', '0019990101', '1234'].join(''));
    expect(serialized).not.toContain('secret@example.com');
    expect(serialized).not.toContain('engineer@example.com');

    const data = (ctx.body as any).data;
    expect(data.items).toHaveLength(2);
    expect(data.items[0].hasProtectedHostRole).toBe(true);
    expect(data.items[0].roles).toEqual(['rd_builder']);
    expect(data.items[1].username).toBe('en***@e***');
  });

  it('masks synthetic CN mobile, 18-digit ID card, email, and Feishu ou_ IDs in member directory', async () => {
    const { db } = createMockAccessDb({
      users: [
        { id: 1, username: 'rd_sys_admin', employee_no: 'RD-001', status: 'active' },
        {
          id: 2,
          username: ['139', '0000', '5678'].join(''),
          employee_no: ['1101', '0019990101', '123X'].join(''),
          status: 'active',
        },
        {
          id: 3,
          username: ['1101', '0019990101', '5678'].join(''),
          employee_no: ['138', '0000', '4321'].join(''),
          status: 'active',
        },
        {
          id: 4,
          username: ['ou', 'fixture00008877'].join('_'),
          employee_no: 'member.pii@example.com',
          status: 'active',
        },
      ],
      rolesUsers: [
        { userId: 1, roleName: 'rd_builder' },
        { userId: 2, roleName: 'rd_member' },
        { userId: 3, roleName: 'rd_member' },
        { userId: 4, roleName: 'rd_viewer' },
      ],
    });
    const actions = createAccessControlActions(db);
    const ctx = makeCtx(db, { user: { id: 1, username: 'rd_sys_admin' } });
    await actions.accessMembersList(ctx, async () => {});

    expect(ctx.status).toBe(200);
    const serialized = JSON.stringify(ctx.body);
    expect(serialized).not.toContain(['139', '0000', '5678'].join(''));
    expect(serialized).not.toContain(['1101', '0019990101', '123X'].join(''));
    expect(serialized).not.toContain(['1101', '0019990101', '5678'].join(''));
    expect(serialized).not.toContain(['138', '0000', '4321'].join(''));
    expect(serialized).not.toContain(['ou', 'fixture00008877'].join('_'));
    expect(serialized).not.toContain('member.pii@example.com');

    const items = (ctx.body as any).data.items;
    expect(items[0].employeeNo).toBe('RD-001');
    expect(items[1].username).toBe('139****5678');
    expect(items[1].employeeNo).toBe('1101**********123X');
    expect(items[2].username).toBe('1101**********5678');
    expect(items[2].employeeNo).toBe('138****4321');
    expect(items[3].username).toBe('ou_****8877');
    expect(items[3].employeeNo).toBe('me***@e***');
  });

  it('serializes concurrent revocations of the last two rd_builder admins so only one succeeds', async () => {
    const { db, state, executedSql } = createMockAccessDb(
      {
        users: [
          { id: 1, username: 'builder_alpha' },
          { id: 2, username: 'builder_beta' },
        ],
        rolesUsers: [
          { userId: 1, roleName: 'rd_builder', default: true },
          { userId: 2, roleName: 'rd_builder', default: true },
        ],
      },
      { dialect: 'postgres', roleReadDelayMs: 25 },
    );
    const actions = createAccessControlActions(db);

    const ctxA = makeCtx(db, {
      user: { id: 1, username: 'builder_alpha' },
      body: { userId: 1, roles: ['rd_member'], reason: '并发降权甲' },
    });
    const ctxB = makeCtx(db, {
      user: { id: 2, username: 'builder_beta' },
      body: { userId: 2, roles: ['rd_member'], reason: '并发降权乙' },
    });

    await Promise.all([
      actions.accessMemberRolesUpdate(ctxA, async () => {}),
      actions.accessMemberRolesUpdate(ctxB, async () => {}),
    ]);

    const statuses = [ctxA.status, ctxB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const failedCtx = ctxA.status === 409 ? ctxA : ctxB;
    expect((failedCtx.body as any).code).toBe('LAST_RD_BUILDER_LOCKOUT');

    // Exactly 1 rd_builder remains and only the single succeeded revocation is audited
    const remainingBuilders = state.rolesUsers.filter((r) => r.roleName === 'rd_builder');
    expect(remainingBuilders).toHaveLength(1);
    expect(state.auditLogs).toHaveLength(1);

    // PostgreSQL transaction advisory lock was executed for both serialized transactions
    const expectedLockSql = `SELECT pg_advisory_xact_lock(${ACCESS_ROLE_GOVERNANCE_LOCK_NS}, ${ACCESS_ROLE_GOVERNANCE_LOCK_KEY})`;
    expect(executedSql.filter((s) => s === expectedLockSql)).toHaveLength(2);
  });

  it('forbids granting root or admin (403) and blocks last rd_builder self-lockout (409)', async () => {
    const { db, state } = createMockAccessDb({
      users: [
        { id: 1, username: 'only_builder' },
        { id: 2, username: 'trial_member' },
      ],
      rolesUsers: [
        { userId: 1, roleName: 'rd_builder', default: true },
        { userId: 1, roleName: 'root' },
        { userId: 2, roleName: 'rd_member', default: true },
      ],
    });
    const actions = createAccessControlActions(db);

    // 1. Granting `root` -> 403
    const grantRootCtx = makeCtx(db, {
      user: { id: 1, username: 'only_builder' },
      body: { userId: 2, roles: ['rd_member', 'root'] },
    });
    await actions.accessMemberRolesUpdate(grantRootCtx, async () => {});
    expect(grantRootCtx.status).toBe(403);
    expect((grantRootCtx.body as any).code).toBe('PRIVILEGED_ROLE_FORBIDDEN');

    // 2. Granting `admin` -> 403
    const grantAdminCtx = makeCtx(db, {
      user: { id: 1, username: 'only_builder' },
      body: { userId: 2, roles: ['admin'] },
    });
    await actions.accessMemberRolesUpdate(grantAdminCtx, async () => {});
    expect(grantAdminCtx.status).toBe(403);

    // 3. Last `rd_builder` attempting self-demotion -> 409
    const lockoutCtx = makeCtx(db, {
      user: { id: 1, username: 'only_builder' },
      body: { userId: 1, roles: ['rd_member'] },
    });
    await actions.accessMemberRolesUpdate(lockoutCtx, async () => {});
    expect(lockoutCtx.status).toBe(409);
    expect((lockoutCtx.body as any).code).toBe('LAST_RD_BUILDER_LOCKOUT');
    expect(state.auditLogs).toHaveLength(0);

    // 4. Promote user #2 to `rd_builder` -> succeeds & writes audit log
    const promoteCtx = makeCtx(db, {
      user: { id: 1, username: 'only_builder' },
      body: { userId: 2, roles: ['rd_builder', 'plm_admin'], reason: '补充第二管理员' },
    });
    await actions.accessMemberRolesUpdate(promoteCtx, async () => {});
    expect(promoteCtx.status).toBe(200);
    expect((promoteCtx.body as any).data.roles).toEqual(['rd_builder', 'plm_admin']);
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].event_type).toBe('role_assigned');

    // 5. Now user #1 can step down from rd_builder while `root` binding remains untouched
    const demoteCtx = makeCtx(db, {
      user: { id: 1, username: 'only_builder' },
      body: { userId: 1, roles: ['rd_pmo'], reason: '移交系统治理权' },
    });
    await actions.accessMemberRolesUpdate(demoteCtx, async () => {});
    expect(demoteCtx.status).toBe(200);
    const user1Bindings = state.rolesUsers
      .filter((r) => String(r.userId) === '1')
      .map((r) => r.roleName);
    expect(user1Bindings).toContain('root');
    expect(user1Bindings).toContain('rd_pmo');
    expect(user1Bindings).not.toContain('rd_builder');
  });
});

describe('Dynamic trial allowlist CRUD, CAS locking & audit logs', () => {
  it('rejects any named member reason before writing a batch or toggling an entry', async () => {
    const admin = { id: 1 };
    const existing = { id: 99, identifier_type: 'employee_no', identifier_value: 'RD-099', status: 'active', lock_version: 1 };
    const { db, state, models } = createMockAccessDb({
      users: [{ ...admin, nickname: '宁小树' }],
      rolesUsers: [{ userId: 1, roleName: 'rd_builder' }],
      allowlist: [existing],
    });
    const actions = createAccessControlActions(db);
    const batch = makeCtx(db, { user: admin, body: { entries: [
      { identifierType: 'employee_no', identifierValue: 'RD-101' },
      { identifierType: 'employee_no', identifierValue: 'RD-102', reason: '通知宁小树' },
    ] } });
    const toggle = makeCtx(db, { user: admin, body: {
      id: 99, status: 'disabled', expectedLockVersion: 1, reason: '通知宁小树',
    } });
    await actions.accessAllowlistUpsert(batch, async () => {});
    await actions.accessAllowlistToggle(toggle, async () => {});

    for (const ctx of [batch, toggle]) {
      expect(ctx.status).toBe(400);
      expect(ctx.body).toMatchObject({ code: 'PII_FORBIDDEN' });
    }
    expect(state.allowlist).toEqual([existing]);
    expect(models.allowlistModel.create).not.toHaveBeenCalled();
    expect(models.allowlistModel.update).not.toHaveBeenCalled();
    expect(models.auditModel.create).not.toHaveBeenCalled();
  });

  it('supports single/batch upsert, forbids root/admin defaultRole, enforces CAS 409, and logs audits', async () => {
    const { db, state } = createMockAccessDb({
      users: [{ id: 1, username: 'sys_builder' }],
      rolesUsers: [{ userId: 1, roleName: 'rd_builder' }],
    });
    const actions = createAccessControlActions(db);

    // Reject privileged defaultRole
    const badRoleCtx = makeCtx(db, {
      user: { id: 1, username: 'sys_builder' },
      body: {
        identifierType: 'email',
        identifierValue: 'trial1@example.com',
        defaultRole: 'admin',
      },
    });
    await actions.accessAllowlistUpsert(badRoleCtx, async () => {});
    expect(badRoleCtx.status).toBe(403);

    // Batch import 2 entries
    const batchCtx = makeCtx(db, {
      user: { id: 1, username: 'sys_builder' },
      body: {
        entries: [
          {
            identifierType: 'email',
            identifierValue: 'Trial.User@Example.com',
            displayLabel: '硬件研发组',
            defaultRole: 'rd_member',
          },
          {
            identifierType: 'employee_no',
            identifierValue: 'rd-2048',
            displayLabel: '观察员席位',
            defaultRole: 'rd_viewer',
          },
        ],
        reason: '首批试点导入',
      },
    });
    await actions.accessAllowlistUpsert(batchCtx, async () => {});
    expect(batchCtx.status).toBe(201);
    const createdItems = (batchCtx.body as any).data.items;
    expect(createdItems).toHaveLength(2);
    expect(createdItems[0].identifierValue).toBe('trial.user@example.com');
    expect(createdItems[1].identifierValue).toBe('RD-2048');
    expect(state.auditLogs).toHaveLength(2);

    // CAS conflict on stale expectedLockVersion -> 409
    const staleCtx = makeCtx(db, {
      user: { id: 1, username: 'sys_builder' },
      body: {
        id: createdItems[0].id,
        identifierType: 'email',
        identifierValue: 'trial.user@example.com',
        defaultRole: 'rd_pmo',
        expectedLockVersion: 99,
      },
    });
    await actions.accessAllowlistUpsert(staleCtx, async () => {});
    expect(staleCtx.status).toBe(409);
    expect((staleCtx.body as any).code).toBe('LOCK_VERSION_CONFLICT');

    // Toggle active -> disabled with valid CAS lockVersion
    const toggleCtx = makeCtx(db, {
      user: { id: 1, username: 'sys_builder' },
      body: {
        id: createdItems[0].id,
        status: 'disabled',
        expectedLockVersion: 1,
        reason: '试用期结束停用',
      },
    });
    await actions.accessAllowlistToggle(toggleCtx, async () => {});
    expect(toggleCtx.status).toBe(200);
    expect((toggleCtx.body as any).data.status).toBe('disabled');
    expect((toggleCtx.body as any).data.lockVersion).toBe(2);

    // List audit logs filtered by allowlist_disabled
    const auditCtx = makeCtx(db, {
      user: { id: 1, username: 'sys_builder' },
      query: { eventType: 'allowlist_disabled', page: '1', pageSize: '10' },
    });
    await actions.accessAuditLogsList(auditCtx, async () => {});
    expect(auditCtx.status).toBe(200);
    const auditData = (auditCtx.body as any).data;
    expect(auditData.total).toBe(1);
    expect(auditData.items[0].eventType).toBe('allowlist_disabled');
    expect(auditData.items[0].targetIdentifier).toBe(`allowlist#${createdItems[0].id}`);

    // Zero raw personal identifiers persisted in audit rows or returned by audit API
    const auditDbSerialized = JSON.stringify(state.auditLogs);
    const auditApiSerialized = JSON.stringify(auditCtx.body);
    expect(auditDbSerialized).not.toContain('trial.user@example.com');
    expect(auditDbSerialized).not.toContain('RD-2048');
    expect(auditApiSerialized).not.toContain('trial.user@example.com');
  });

  it('rejects PII in displayLabel/reason and redacts legacy raw PII in audit responses', async () => {
    const { db, state } = createMockAccessDb({
      users: [{ id: 1, username: 'sys_builder' }],
      rolesUsers: [{ userId: 1, roleName: 'rd_builder' }],
      auditLogs: [
        {
          id: 901,
          event_type: 'allowlist_added',
          actor_user_id: 1,
          actor_role_label: '系统管理员',
          target_user_id: null,
          target_identifier: 'email:legacy.pii@example.com',
          before_json: null,
          after_json: {
            displayLabel: '联络' + ['139', '0000', '7777'].join('') + ' / ' + ['1101', '0019990101', '1234'].join('') + '',
            ref: ['ou', 'fixture00008877'].join('_'),
          },
          reason: '通知 legacy.pii@example.com 开通',
          created_at: new Date().toISOString(),
        },
      ],
    });
    const actions = createAccessControlActions(db);

    // Reject email / ID card / phone / Feishu ID in displayLabel or reason
    for (const badField of [
      { displayLabel: 'contact@example.com' },
      { displayLabel: ['1101', '0019990101', '123X'].join('') },
      { reason: '联系 ' + ['138', '0000', '8000'].join('') + ' 开通' },
      { reason: '飞书 ' + ['ou', 'fixture00007890'].join('_') + '' },
    ]) {
      const badCtx = makeCtx(db, {
        user: { id: 1, username: 'sys_builder' },
        body: {
          identifierType: 'department',
          identifierValue: '光学算法组',
          ...badField,
        },
      });
      await actions.accessAllowlistUpsert(badCtx, async () => {});
      expect(badCtx.status).toBe(400);
      expect((badCtx.body as any).code).toBe('PII_FORBIDDEN');
    }
    expect(state.auditLogs).toHaveLength(1);

    // Historical audit row with raw PII MUST be redacted on read
    const auditCtx = makeCtx(db, { user: { id: 1, username: 'sys_builder' } });
    await actions.accessAuditLogsList(auditCtx, async () => {});
    expect(auditCtx.status).toBe(200);
    const serialized = JSON.stringify(auditCtx.body);
    expect(serialized).not.toContain('legacy.pii@example.com');
    expect(serialized).not.toContain(['139', '0000', '7777'].join(''));
    expect(serialized).not.toContain(['1101', '0019990101', '1234'].join(''));
    expect(serialized).not.toContain(['ou', 'fixture00008877'].join('_'));
    expect((auditCtx.body as any).data.items[0].targetIdentifier).toMatch(
      /^allowlist:email:sha256:[a-f0-9]{12}$/,
    );
  });

  it('returns 409 when atomic CAS SQL update affects 0 rows under concurrent modification', async () => {
    const { db } = createMockAccessDb(
      {
        users: [{ id: 1, username: 'sys_builder' }],
        rolesUsers: [{ userId: 1, roleName: 'rd_builder' }],
        allowlist: [
          {
            id: 101,
            identifier_type: 'department',
            identifier_value: '光学算法部',
            display_label: '光学算法部',
            default_role: 'rd_member',
            status: 'active',
            note: '',
            lock_version: 1,
            updated_by_name: '系统管理员',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
      },
      { forceCasZeroAffected: true },
    );
    const actions = createAccessControlActions(db);

    const ctx = makeCtx(db, {
      user: { id: 1, username: 'sys_builder' },
      body: { id: 101, status: 'disabled', expectedLockVersion: 1 },
    });
    await actions.accessAllowlistToggle(ctx, async () => {});
    expect(ctx.status).toBe(409);
    expect((ctx.body as any).code).toBe('LOCK_VERSION_CONFLICT');
  });
});
