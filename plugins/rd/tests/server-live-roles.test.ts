import { describe, expect, it, vi } from 'vitest';
import { requireWorkbenchWriteAccess } from '../src/server/auth-helpers';
import { createDraftEbomActions } from '../src/server/draft-ebom/actions';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { createMockDb } from './ipd-ops-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

const next = async () => {};
const entry = {
  entryDate: '2026-12-10', projectId: 'PRJ-1', projectName: '项目 1', department: '硬件研发部',
  workType: 'design', hours: 8, summary: '原理图评审',
};

function request(db: any, role = 'rd_member', isGuest = false) {
  return {
    db, status: 200, body: undefined, headers: {}, set: vi.fn(),
    state: { currentUser: { id: '17', roles: [role], isGuest }, currentRole: role },
    request: { method: 'POST', body: entry, headers: {}, query: {} },
    action: { params: {} },
  };
}

describe('live roles on workbench actions', () => {
  it.each(['rd_admin', 'rd_member'])('rejects a stale %s session on the first request after revocation', async role => {
    const db = createMockDb(['rolesUsers']);
    const assignments = db.getCollection('rolesUsers').model;
    await assignments.create({ userId: '17', roleName: role });
    expect((await requireWorkbenchWriteAccess(request(db, role), db, '写入')).ok).toBe(true);
    await assignments.destroy({ where: { userId: '17' } });

    const ctx = request(db, role);
    expect((await requireWorkbenchWriteAccess(ctx, db, '写入')).ok).toBe(false);
    expect(ctx.status).toBe(403);
    const ops = createIpdOpsActions(db);
    const actions = {
      ipdProjectCreate: createIpdEngineActions(db, {}).ipdProjectCreate,
      draftBomsCreate: createDraftEbomActions(db).draftBomsCreate,
      ipdTimesheetList: ops.ipdTimesheetList,
      ipdTimesheetCreate: ops.ipdTimesheetCreate,
      ipdTimesheetUpdate: ops.ipdTimesheetUpdate,
      ipdTimesheetDelete: ops.ipdTimesheetDelete,
      ipdTimesheetSummary: ops.ipdTimesheetSummary,
    };
    for (const [name, action] of Object.entries(actions)) {
      const stale = request(db, role);
      await action(stale, next);
      expect(stale.status, name).toBe(403);
      if (name === 'ipdProjectCreate') expect(stale.body).toMatchObject({ code: 'ACTOR_UNAUTHORIZED' });
    }
    expect(db.txCount).toBe(0);
  });

  it('does not trust a cached role when the role query fails', async () => {
    const db = createMockDb(['rolesUsers']);
    vi.spyOn(db.getCollection('rolesUsers').model, 'findAll').mockRejectedValue(new Error('unavailable'));
    const ctx = request(db, 'rd_admin');
    expect((await requireWorkbenchWriteAccess(ctx, db, '写入')).ok).toBe(false);
    expect(ctx.status).toBe(403);
  });

  it.each([
    { role: 'rd_viewer', isGuest: false },
    { role: 'rd_member', isGuest: true },
    { role: '', isGuest: false },
  ])('blocks timesheet creation before any write for $role guest=$isGuest', async ({ role, isGuest }) => {
    const db = createMockDb(['rolesUsers']);
    if (role) await db.getCollection('rolesUsers').model.create({ userId: '17', roleName: role });
    const model = db.getCollection('rd_ipd_timesheets').model;
    const create = vi.spyOn(model, 'create');
    const ctx = request(db, role || 'rd_member', isGuest);
    await createIpdOpsActions(db).ipdTimesheetCreate(ctx, next);
    expect(ctx.status).toBe(403);
    expect(ctx.body).toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    expect(create).not.toHaveBeenCalled();
    expect(db.txCount).toBe(0);
    expect(await model.findAll()).toEqual([]);
  });

  it('rejects malformed and missing export months before reading entries or setting headers', async () => {
    const db = createMockDb(['rolesUsers']);
    await db.getCollection('rolesUsers').model.create({ userId: '17', roleName: 'rd_member' });
    const read = vi.spyOn(db.getCollection('rd_ipd_timesheets').model, 'findAll');
    const actions = createIpdOpsActions(db);
    for (const month of [undefined, '2026-1', '2026-00', '2026-13', '2026-12\r\nX: bad', ['2026-12', 'bad']]) {
      const ctx = request(db);
      ctx.request.query = { month };
      await actions.ipdTimesheetExport(ctx, next);
      expect(ctx.status).toBe(400);
      expect(ctx.body).toMatchObject({ code: 'INVALID_MONTH' });
      expect(ctx.set).not.toHaveBeenCalled();
    }
    expect(read).not.toHaveBeenCalled();
  });
});
