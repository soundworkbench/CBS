import { describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { registerWorkItemNotices } from '../src/server/ipd-ops/work-item-notices';
import { withAssignmentDirectory } from './assignment-directory-fixture';
import { ensureOrgDirectory } from '../src/server/plm/org-directory';
import { ProjectScope } from '../src/server/project-scope';
import { listIpdEmployeeDirectory } from '../src/server/ipd/employee-directory-service';
import { createIpdTask, updateIpdTask, listIpdTasks } from '../src/server/ipd-ops/tasks-service';
import { createIpdRisk, updateIpdRisk } from '../src/server/ipd-ops/risks-service';
import { createIpdIssue, updateIpdIssue } from '../src/server/ipd-ops/issues-service';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import { bulkEditWorkItems } from '../src/server/power-ux/bulk-edit-service';

vi.mock('@nocobase/database', () => ({ defineCollection: (spec: unknown) => spec }));
const actor = { name: '示例甲', userId: '1', ownerUserId: 1, roles: ['rd_member'] };
const base = { projectId: 'P-219', title: '验证样机' };
const selected = { ownerName: '示例乙', ownerUserId: '2' };
type Row = Record<string, any>;

function fixture(projects: Row[] = []) {
  const users = vi.fn(async () => [
    { id: 1, nickname: actor.name }, { id: 2, nickname: ' 示例乙 ' },
    { id: 3, nickname: '同名' }, { id: 4, nickname: '同名' },
    { id: 5, nickname: ['hidden', 'example.invalid'].join('@') },
  ]);
  const rows: Record<string, Row[]> = { rd_projects: projects, rd_workbox_audit_logs: [], rd_ipd_tasks: [], rd_ipd_issues: [], rd_ipd_risks: [] };
  const db: any = { getCollection(name: string) {
    if (name === 'users') return { model: { findAll: users } };
    const list = rows[name];
    if (!list) return;
    return { model: {
      findAll: async () => list,
      findOne: async ({ where }: Row) => list.find(r => r.id === where.id),
      async create(fields: Row) {
        const row = { id: list.length + 1, ...fields };
        list.push(row);
        return row;
      },
      async update(fields: Row, { where }: Row) {
        const match = list.find(row => Object.keys(where).every(k => row[k] === where[k]));
        if (match) Object.assign(match, fields);
        return [Number(Boolean(match))];
      },
    } };
  } };
  return { db, users, tasks: rows.rd_ipd_tasks, risks: rows.rd_ipd_risks, issues: rows.rd_ipd_issues };
}

describe('责任人目录与飞书同步', () => {
  it('searches and validates the same active directory, including namesakes without host accounts', async () => {
    const { db } = fixture();
    const pg = new PGlite();
    db.sequelize = { getDialect: () => 'postgres',
      query: async (sql: string) => [(await pg.query(sql)).rows] };
    try {
      await ensureOrgDirectory(db);
      await pg.exec(`CREATE TABLE users (id int, nickname text);
        INSERT INTO users VALUES (1, '示例甲'), (2, '示例乙'), (3, '同名');
      `);
      expect((await listIpdEmployeeDirectory(db)).items).toHaveLength(3);
      await pg.exec(`INSERT INTO rd_org_directory_members VALUES
        (repeat('a',64), '同名', '测试组', true, null),
        (repeat('b',64), '同名', '开发组', true, null),
        (repeat('c',64), '示例乙', '设计组', true, '2'),
        (repeat('d',64), '示例甲', '测试组', false, '1'),
        (repeat('e',64), '示例丙', '非法@部门', true, null)`);
      const options = await listIpdEmployeeDirectory(db, { search: '同名 测试' });
      expect(options.items).toEqual([{ name: '同名', departmentName: '测试组', source: 'directory' }]);
      expect((await listIpdEmployeeDirectory(db, { search: '设计' })).items)
        .toEqual([{ name: '示例乙', userId: '2', departmentName: '设计组', source: 'directory' }]);
      expect((await listIpdEmployeeDirectory(db)).total).toBe(3);
      const input = { assigneeName: '同名', assigneeDepartmentName: '测试组', assigneeUserId: null };
      const task = await createIpdTask(db, { ...base, ...input }, actor);
      expect(task).toMatchObject(input);
      expect((await listIpdTasks(db, { mine: true }, { userId: '3', name: '同名' })).total).toBe(0);
      const owner = { ownerName: '同名', ownerDepartmentName: '开发组', ownerUserId: null };
      expect(await createIpdRisk(db, { ...base, ...owner }, actor)).toMatchObject(owner);
      expect(await createIpdIssue(db, { ...base, ...owner }, actor)).toMatchObject(owner);
      for (const patch of [{ assigneeName: '同名' }, { ...input, assigneeDepartmentName: '设计组' },
        { ...input, assigneeUserId: '3' }, { assigneeName: '示例甲', assigneeUserId: '1' }]) {
        await expect(createIpdTask(db, { ...base, ...patch }, actor))
          .rejects.toMatchObject({ code: 'INVALID_RESPONSIBLE_PERSON' });
      }
      await pg.exec('UPDATE rd_org_directory_members SET active=false');
      expect((await listIpdEmployeeDirectory(db)).items).toEqual([]);
      await expect(createIpdRisk(db, { ...base, ...selected }, actor))
        .rejects.toMatchObject({ code: 'INVALID_RESPONSIBLE_PERSON' });
    } finally {
      await pg.close();
    }
  });

  it('offers the account of a colleague whose directory link is not synced yet, and accepts that choice', async () => {
    const { db } = fixture();
    const row = (displayName: string, linkedUserId: string | null = null, active = true) =>
      ({ displayName, departmentName: '测试组', active, linkedUserId });
    const directory = [row('示例乙'), row('同名')];
    db.sequelize = {
      getDialect: () => 'postgres',
      query: async (sql: string) => {
        if (sql.includes('to_regclass')) return [[{ directory: 'rd_org_directory_members' }]];
        return [sql.includes('FROM rd_org_directory_members') ? directory : []];
      },
    };
    const item = { departmentName: '测试组', source: 'directory' };
    const list = async () => (await listIpdEmployeeDirectory(db, { search: '示例乙' })).items;
    expect(await list()).toEqual([{ name: '示例乙', userId: '2', ...item }]);
    expect((await listIpdEmployeeDirectory(db, { search: '同名' })).items).toEqual([{ name: '同名', ...item }]);
    const input = { assigneeName: '示例乙', assigneeDepartmentName: '测试组', assigneeUserId: '2' };
    expect(await createIpdTask(db, { ...base, ...input }, actor)).toMatchObject(input);
    // Without a transaction a bare name still cannot claim the account.
    expect(await createIpdTask(db, { ...base, assigneeName: '示例乙' }, actor)).toMatchObject({ assigneeUserId: null });
    for (const other of [row('示例乙', null, false), row('示例丁', '2')]) {
      directory[2] = other;
      expect(await list()).toEqual([{ name: '示例乙', ...item }]);
    }
  });

  it('links on assignment only, filters mine by ID and logs skipped deliveries without directory details', async () => {
    const { db } = fixture();
    const app = { resourceManager: {} };
    const send = vi.fn(async (_input: Row) => ({ id: 'delivery', status: 'sent', retryCount: 0 }));
    const resolveUserChannelIdentity = vi.fn(async () => null);
    Object.assign(notificationBindings(app), { service: { send, resolveUserChannelIdentity } });
    registerWorkItemNotices(app, db);
    await withAssignmentDirectory(db, ['示例乙', '同名', '未登录'], async pg => {
      const links = async () => (await pg.query<{ linked_user_id: string | null }>(
        'SELECT linked_user_id FROM rd_org_directory_members ORDER BY member_key')).rows.map(row => row.linked_user_id);
      await listIpdEmployeeDirectory(db);
      expect(await links()).toEqual([null, null, null]);
      const task = await createIpdTask(db, { ...base, assigneeName: '示例乙' }, actor);
      expect(task.assigneeUserId).toBe('2');
      expect(await links()).toEqual(['2', null, null]);
      expect((await listIpdTasks(db, { mine: true }, { userId: '2', name: '新昵称' })).total).toBe(1);
      expect((await listIpdTasks(db, { mine: true }, { userId: '3', name: '示例乙' })).total).toBe(0);
      await pg.exec('UPDATE rd_org_directory_members SET linked_user_id=NULL');
      expect((await createIpdRisk(db, { ...base, ownerName: '示例乙' }, actor)).ownerUserId).toBe('2');
      expect(await links()).toEqual(['2', null, null]);
      await pg.exec('UPDATE rd_org_directory_members SET linked_user_id=NULL');
      send.mockResolvedValueOnce({ id: 'unbound', status: 'suppressed', retryCount: 0 });
      const issue = await createIpdIssue(db, { ...base, ownerUserId: '2' }, actor);
      expect(issue.ownerUserId).toBe('2');
      expect(await links()).toEqual(['2', null, null]);
      const missing = await createIpdRisk(db, { ...base, ownerName: '未登录' }, actor);
      const ambiguous = await createIpdTask(db, { ...base, assigneeName: '同名' }, actor);
      expect(missing.ownerUserId).toBeNull();
      expect(ambiguous.assigneeUserId).toBeNull();
      expect(await links()).toEqual(['2', null, null]);
      expect(send.mock.calls.map(([msg]) => msg.recipientUserId)).toEqual(['2', '2', '2']);
      expect(resolveUserChannelIdentity).toHaveBeenCalledWith('2', 'feishu');
      const logs = await db.getCollection('rd_workbox_audit_logs').model.findAll();
      const skipped = logs.filter((row: Row) => row.detail_json.result === 'skipped');
      expect(skipped).toMatchObject([
        { action: 'ipd_issue_delivery', detail_json: { issueId: issue.id, reason: 'feishu_unbound', deliveryId: 'unbound' } },
        { action: 'ipd_risk_delivery', detail_json: { riskId: missing.id, reason: 'missing_recipient_user_id' } },
        { action: 'ipd_task_delivery', detail_json: { taskId: ambiguous.id, reason: 'missing_recipient_user_id' } },
      ]);
      expect(JSON.stringify(skipped)).not.toMatch(/示例乙|同名|未登录|测试组/);
    });
  });

  it('keeps namesakes out of task, risk and issue projects after an unlinked employee is deactivated and synced again', async () => {
    const projects = ['P-T', 'P-R', 'P-I'].map(work_item_id => ({ work_item_id }));
    const { db, tasks, risks, issues } = fixture(projects);
    const employee = { displayName: '同名', departmentName: '测试组', active: true, linkedUserId: null as string | null };
    db.sequelize = {
      getDialect: () => 'postgres',
      query: async (sql: string) => {
        if (sql.includes('to_regclass')) return [[{ directory: 'rd_org_directory_members' }]];
        if (sql.includes('FROM rd_org_directory_members')) return [[employee]];
        return [[]];
      },
    };
    const sync = () => syncMeegleWorkItemsToDb(db, {
      tasks: [{ ...base, projectId: 'P-T', externalWorkItemId: 'T', assigneeName: '同名' }],
      risks: [{ ...base, projectId: 'P-R', externalWorkItemId: 'R', ownerName: '同名' }],
      issues: [{ ...base, projectId: 'P-I', externalWorkItemId: 'I', externalItemType: '06', ownerName: '同名' }],
    });
    const visible = async () => (await new ProjectScope(db, {
      userId: '3', displayName: '同名', roles: ['rd_member'],
    }).visible()).codes;
    const checkIsolation = async (version: number) => {
      expect(await visible()).toEqual(new Set());
      expect(tasks[0]).toMatchObject({ project_id: 'P-T', lock_version: version,
        assignee_name: '同名', assignee_user_id: null, assignee_department_name: '测试组' });
      for (const row of [risks[0], issues[0]]) {
        expect(row).toMatchObject({ lock_version: version, owner_name: '同名', owner_user_id: null, owner_department_name: '测试组' });
      }
    };
    await sync();
    await checkIsolation(1);
    employee.active = false;
    await sync();
    await checkIsolation(2);
    employee.active = true;
    employee.linkedUserId = '3';
    await sync();
    expect(await visible()).toEqual(new Set(['P-R', 'P-I']));
  });

  it('keeps namesakes out of task, risk and issue projects on first sync after a directory employee is deactivated', async () => {
    const projects = ['P-T2', 'P-R2', 'P-I2'].map(work_item_id => ({ work_item_id }));
    const { db, tasks, risks, issues } = fixture(projects);
    const employee = { displayName: '同名', departmentName: '测试组', active: false, linkedUserId: null as string | null };
    db.sequelize = {
      getDialect: () => 'postgres',
      query: async (sql: string) => {
        if (sql.includes('to_regclass')) return [[{ directory: 'rd_org_directory_members' }]];
        if (sql.includes('FROM rd_org_directory_members')) return [[employee]];
        return [[]];
      },
    };
    const sync = () => syncMeegleWorkItemsToDb(db, {
      tasks: [{ ...base, projectId: 'P-T2', externalWorkItemId: 'T2', assigneeName: '同名' }],
      risks: [{ ...base, projectId: 'P-R2', externalWorkItemId: 'R2', ownerName: '同名' }],
      issues: [{ ...base, projectId: 'P-I2', externalWorkItemId: 'I2', externalItemType: '06', ownerName: '同名' }],
    });
    const visible = async () => (await new ProjectScope(db, {
      userId: '3', displayName: '同名', roles: ['rd_member'],
    }).visible()).codes;
    await sync();
    expect(await visible()).toEqual(new Set());
    expect(tasks[0]).toMatchObject({ project_id: 'P-T2', lock_version: 1, assignee_name: '' });
    expect(tasks[0].assignee_user_id ?? null).toBeNull();
    expect(tasks[0].assignee_department_name ?? null).toBeNull();
    for (const row of [risks[0], issues[0]]) {
      expect(row).toMatchObject({ lock_version: 1, owner_name: '' });
      expect(row.owner_user_id ?? null).toBeNull();
      expect(row.owner_department_name ?? null).toBeNull();
    }
    employee.active = true;
    employee.linkedUserId = '3';
    await sync();
    expect(await visible()).toEqual(new Set(['P-R2', 'P-I2']));
  });

  it.each([
    { name: '', id: null },
    { name: '', id: undefined },
    { name: undefined, id: null },
    { name: null, id: undefined },
    { name: undefined, id: '' },
  ])('revokes task, risk and issue project access immediately on a sync clear ($name, $id)', async ({ name, id }) => {
    const codes = ['P-T', 'P-R', 'P-I'];
    const { db, tasks, risks, issues } = fixture(codes.map(work_item_id => ({ work_item_id })));
    const visible = async () => (await new ProjectScope(db, {
      userId: selected.ownerUserId, displayName: selected.ownerName, roles: ['rd_member'],
    }).visible()).codes;
    const sync = (task: Row, owner: Row) => syncMeegleWorkItemsToDb(db, {
      tasks: [{ ...base, projectId: 'P-T', externalWorkItemId: 'T', ...task }],
      risks: [{ ...base, projectId: 'P-R', externalWorkItemId: 'R', ...owner }],
      issues: [{ ...base, projectId: 'P-I', externalWorkItemId: 'I', externalItemType: '06', ...owner }],
    });
    await sync({ assigneeName: selected.ownerName, assigneeUserId: selected.ownerUserId }, selected);
    tasks[0].assignee_department_name = '测试组';
    risks[0].owner_department_name = issues[0].owner_department_name = '测试组';
    await sync({}, {});
    expect(await visible()).toEqual(new Set(['P-R', 'P-I']));
    expect(tasks[0]).toMatchObject({ assignee_name: '示例乙', assignee_user_id: '2', assignee_department_name: '测试组' });
    for (const row of [risks[0], issues[0]]) {
      expect(row).toMatchObject({ owner_name: '示例乙', owner_user_id: '2', owner_department_name: '测试组' });
    }

    await sync({ assigneeName: name, assigneeUserId: id }, { ownerName: name, ownerUserId: id });
    expect(await visible()).toEqual(new Set());
    expect(tasks[0]).toMatchObject({ project_id: 'P-T', assignee_name: '', assignee_user_id: null, assignee_department_name: null });
    for (const row of [risks[0], issues[0]]) {
      expect(row).toMatchObject({ owner_name: '', owner_user_id: null, owner_department_name: null });
    }
  });

  it('keeps local risk and issue reassignments across sync without enabling other issue writes', async () => {
    const { db, risks, issues } = fixture();
    const sync = () => syncMeegleWorkItemsToDb(db, {
      risks: [{ ...base, externalWorkItemId: 'R', ownerName: actor.name }],
      issues: [{ ...base, externalWorkItemId: 'I', externalItemType: '06', ownerName: actor.name }],
    });
    await sync();
    await expect(updateIpdIssue(db, 1, { lockVersion: 1, ...selected, title: '改标题' }, actor))
      .rejects.toMatchObject({ code: 'MEEGLE_RECORD_READONLY' });
    for (const update of [updateIpdRisk, updateIpdIssue]) {
      expect(await update(db, 1, { lockVersion: 1, ...selected }, actor)).toMatchObject(selected);
      await expect(update(db, 1, { lockVersion: 1, ownerName: '' }, actor))
        .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    }
    await sync();
    for (const row of [risks[0], issues[0]]) {
      expect(row).toMatchObject({ owner_name: '示例乙', owner_user_id: '2',
        local_edited_fields: ['owner_name', 'owner_user_id'], local_edited_by: actor.userId, lock_version: 3 });
    }
    await updateIpdRisk(db, 1, { lockVersion: 3, ownerName: '', ownerUserId: null }, actor);
    await bulkEditWorkItems(db, { entityType: 'issues', ids: [1], patch: { assigneeUserId: '4' } }, actor);
    await sync();
    expect(risks[0]).toMatchObject({ owner_name: '', owner_user_id: null });
    expect(issues[0]).toMatchObject({ owner_name: '同名', owner_user_id: '4' });
  });

  it('searches beyond the first 500 nicknames, exposing only sanitized display fields', async () => {
    const { db, users } = fixture();
    const result = await listIpdEmployeeDirectory(db);
    expect(result.items).toHaveLength(4);
    expect(users).toHaveBeenCalledWith(expect.objectContaining({ attributes: ['id', 'nickname'] }));
    const sql = vi.fn(async (query: string) => {
      if (query.includes('information_schema')) return [[{ column_name: 'id' }, { column_name: 'nickname' }]];
      expect(query).not.toMatch(/LIMIT 500/i);
      return [[...Array.from({ length: 500 }, (_, i) => ({ id: i + 1, nickname: '样例' + i })),
        { id: 501, nickname: '跨组成员' }]];
    });
    db.sequelize = { getDialect: () => 'postgres', query: sql };
    expect((await listIpdEmployeeDirectory(db, { search: '跨组' })).items)
      .toEqual([{ name: '跨组成员', userId: '501', source: 'directory' }]);
  });

  it('resolves tasks by ID or unique nickname, isolates mine and clears both columns', async () => {
    const { db } = fixture();
    const task = await createIpdTask(db, { ...base, assigneeName: '示例乙' }, actor);
    expect(task).toMatchObject({ assigneeName: '示例乙', assigneeUserId: '2' });
    expect((await listIpdTasks(db, { mine: true }, { ...actor, name: '示例乙' })).total).toBe(0);
    expect((await listIpdTasks(db, { mine: true }, { userId: '2', name: '改名' })).total).toBe(1);
    const next = await updateIpdTask(db, task.id, { assigneeUserId: '4', lockVersion: 1 }, actor);
    expect(next).toMatchObject({ assigneeName: '同名', assigneeUserId: '4' });
    await expect(updateIpdTask(db, task.id, { assigneeName: '', lockVersion: 1 }, actor))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(await updateIpdTask(db, task.id, { assigneeName: '', lockVersion: 2 }, actor))
      .toMatchObject({ assigneeName: '', assigneeUserId: null });
  });

  it('intersects the selected product line with the assigned account before building the WBS', async () => {
    const { db, tasks } = fixture();
    const lookup = db.getCollection;
    db.getCollection = (name: string) => name === 'rd_projects' ? { model: { findAll: async () => [
      { work_item_id: 'A', line_name: '甲线' }, { work_item_id: 'B', line_name: '乙线' },
    ] } } : lookup(name);
    const row = { project_id: 'A', assignee_name: actor.name, assignee_user_id: actor.userId, status: 'todo' };
    tasks.push(
      { ...row, id: 1, task_code: 'A1' },
      { ...row, id: 2, task_code: 'A2', assignee_user_id: '2' },
      { ...row, id: 3, task_code: 'A3', assignee_user_id: null, assignee_department_name: '测试组' },
      { ...row, id: 4, task_code: 'B1', project_id: 'B' },
    );
    const result = await listIpdTasks(db, { mine: true, productLines: ['甲线'] }, actor);
    expect(result.flat.map(t => t.taskCode)).toEqual(['A1']);
    expect(result.tree.map(t => t.taskCode)).toEqual(['A1']);
    expect(result.summary).toMatchObject({ total: 1, todo: 1 });
  });

  it('rejects ambiguous, forged and sensitive assignments without writing', async () => {
    const { db, tasks } = fixture();
    for (const data of [{ assigneeName: '同名' }, { assigneeUserId: '900' },
      { assigneeName: '示例甲', assigneeUserId: '2' }]) {
      await expect(createIpdTask(db, { ...base, ...data }, actor)).rejects.toMatchObject({ code: 'INVALID_RESPONSIBLE_PERSON' });
    }
    await expect(createIpdTask(db, { ...base, assigneeName: ['hidden', 'example.invalid'].join('@') }, actor))
      .rejects.toMatchObject({ code: 'PII_REJECTED' });
    expect(tasks).toHaveLength(0);
  });

  it('persists risk and issue owner IDs through edits and bulk changes', async () => {
    const { db, issues } = fixture();
    const risk = await createIpdRisk(db, { ...base, ...selected }, actor);
    const issue = await createIpdIssue(db, { ...base, ...selected }, actor);
    expect(risk).toMatchObject(selected);
    expect(issue).toMatchObject(selected);
    const change = { ownerUserId: '4', lockVersion: 1 };
    expect(await updateIpdRisk(db, risk.id, change, actor)).toMatchObject({ ownerName: '同名', ownerUserId: '4' });
    expect(await updateIpdIssue(db, issue.id, change, actor)).toMatchObject({ ownerName: '同名', ownerUserId: '4' });
    await bulkEditWorkItems(db, { entityType: 'issues', ids: [issue.id], patch: { assigneeUserId: '2' } }, actor);
    expect(issues[0]).toMatchObject({ owner_name: '示例乙', owner_user_id: '2' });
  });

  it('imports one directory snapshot per batch and protects name and ID as a pair across partial refreshes', async () => {
    const { db, users, tasks, risks, issues } = fixture();
    const sync = (name?: string) => syncMeegleWorkItemsToDb(db, {
      tasks: [{ ...base, externalWorkItemId: 'T', assigneeName: name }],
      risks: [{ ...base, externalWorkItemId: 'R', ownerName: name }],
      issues: [{ ...base, externalWorkItemId: 'I', externalItemType: '10', ownerName: name }],
    });
    await sync('示例乙');
    expect(users).toHaveBeenCalledTimes(1);
    await sync();
    await sync('硬件工程师');
    await sync('同名');
    expect(tasks[0]).toMatchObject({ assignee_name: '示例乙', assignee_user_id: '2' });
    for (const row of [risks[0], issues[0]]) expect(row).toMatchObject({ owner_name: '示例乙', owner_user_id: '2' });
    await updateIpdTask(db, tasks[0].id, { assigneeUserId: '4', lockVersion: 4 }, actor);
    risks[0].local_edited_fields = ['owner_user_id'];
    issues[0].local_edited_fields = ['owner_name'];
    await sync('示例甲');
    expect(tasks[0]).toMatchObject({ assignee_name: '同名', assignee_user_id: '4' });
    for (const row of [risks[0], issues[0]]) expect(row).toMatchObject({ owner_name: '示例乙', owner_user_id: '2' });
    await sync('');
    expect(tasks[0]).toMatchObject({ assignee_name: '同名', assignee_user_id: '4' });
    for (const row of [risks[0], issues[0]]) expect(row).toMatchObject({ owner_name: '示例乙', owner_user_id: '2' });
    risks[0].local_edited_fields = [];
    await sync('示例甲');
    expect(risks[0]).toMatchObject({ owner_name: '示例甲', owner_user_id: '1' });
  });

  it('supports limit up to 1000 and searches active directory members ranked beyond 200 without linked_user_id', async () => {
    const { db } = fixture();
    const pg = new PGlite();
    db.sequelize = {
      getDialect: () => 'postgres',
      query: async (sql: string) => [(await pg.query(sql)).rows],
    };
    try {
      await ensureOrgDirectory(db);
      await pg.exec('CREATE TABLE users (id int, nickname text);');
      const surnames = ['安', '白', '陈', '丁', '范', '高', '何', '江', '康', '李', '马', '倪', '欧', '潘', '钱'];
      const given = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '甲', '乙', '丙', '丁', '戊', '己'];
      const values: string[] = [];
      for (let i = 0; i < 230; i++) {
        const key = `a${i.toString(16).padStart(63, '0')}`;
        const name = `${surnames[i % surnames.length]}${given[Math.floor(i / surnames.length) % given.length]}`;
        values.push(`('${key}', '${name}', '研发部', true, null)`);
      }
      values.push(`('${'f'.repeat(64)}', '赵远舟', '市场部', true, null)`);
      await pg.exec(`INSERT INTO rd_org_directory_members VALUES ${values.join(', ')};`);

      const firstPage = await listIpdEmployeeDirectory(db, { limit: 200 });
      expect(firstPage.items).toHaveLength(200);
      expect(firstPage.total).toBe(231);
      expect(firstPage.items.some((item) => item.name === '赵远舟')).toBe(false);

      const fullPage = await listIpdEmployeeDirectory(db, { limit: 1000 });
      expect(fullPage.items).toHaveLength(231);
      expect(fullPage.items.some((item) => item.name === '赵远舟')).toBe(true);

      const byName = await listIpdEmployeeDirectory(db, { search: '赵远舟', limit: 200 });
      expect(byName.items).toEqual([{ name: '赵远舟', departmentName: '市场部', source: 'directory' }]);

      const byDept = await listIpdEmployeeDirectory(db, { search: '市场部', limit: 200 });
      expect(byDept.items).toEqual([{ name: '赵远舟', departmentName: '市场部', source: 'directory' }]);
    } finally {
      await pg.close();
    }
  });
});
