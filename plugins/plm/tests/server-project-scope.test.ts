import type { Database } from '@nocobase/database';
import { describe, expect, it } from 'vitest';
import { forProjectViewer, projectScope } from '../src/server/project-scope';
import { RdProjectSchema } from '../src/server/snapshot-schemas';

function fixture() {
  const tables: Record<string, object[]> = {
    rd_projects: [
      { work_item_id: 'A', project_members: ['成员甲'] },
      { work_item_id: 'B', lpdt_role_code: '成员乙、成员甲' },
      { work_item_id: 'C', raw_json: { project: { product_manager: '成员甲' } } },
      ...['D', 'E', 'F', 'G', 'H', 'X'].map(work_item_id => ({ work_item_id })),
    ],
    rd_workflow_nodes: [
      { project_work_item_id: 'D', owner_name: '成员甲' },
      { project_work_item_id: 'X', owner_name: '成员甲', archived: true },
      { project_work_item_id: 'D', owner_name: '成员乙', archived: true },
    ],
    rd_ipd_tasks: [{ id: 1, project_id: 'E', assignee_user_id: '17' },
      { id: 2, project_id: 'E', assignee_user_id: '18' },
      { id: 3, project_id: 'X', assignee_name: '成员甲', assignee_department_name: '测试组' },
      { id: 4, project_id: 'X', assignee_user_id: '18', assignee_name: '成员甲' }],
    rd_ipd_risks: [{ project_id: 'F', owner_name: '成员甲' },
      { project_id: 'X', owner_name: '成员甲', owner_department_name: '开发组' }],
    rd_ipd_issues: [
      { project_id: 'G', collaborators: ['17'] },
      { project_id: 'X', owner_name: '成员甲乙' },
      { project_id: 'X', source_type: 'customer_complaint', owner_user_id: '17' },
      { project_id: '', source_type: 'customer_complaint', collaborators: ['17'] },
      { project_id: 'X', source_type: 'customer_complaint', owner_user_id: '18', owner_name: '成员甲' },
    ],
    rd_test_plans: [{ id: 1, project_id: 'H' }, { id: 2, project_id: 'X' }],
    rd_test_plan_runs: [{ plan_id: 1, executed_by: '17' }, { plan_id: 2, executed_by: '18' }],
  };
  for (const table of ['rd_ipd_requirements', 'rd_ipd_timesheets']) {
    tables[table] = [{ project_id: 'A' }, { project_id: 'X' }];
  }
  const db = {
    getCollection: (table: string) => ({ model: {
      findAll: async () => tables[table] ?? [],
      findOne: async (opts?: { where?: Record<string, unknown> }) =>
        opts?.where?.work_item_id
          ? (tables[table] as Array<Record<string, unknown>>)?.find(r => r.work_item_id === opts.where!.work_item_id)
          : tables[table]?.at(-1),
    } }),
  } as unknown as Database;
  return forProjectViewer(db, { userId: '17', roles: ['member'], displayName: '成员甲' });
}

describe('Project row authorization', () => {
  it('filters appended task fields by model metadata and keeps valid defaults without metadata', async () => {
    const scope = projectScope(fixture())!;
    const task = { id: 1, project_id: 'E', assignee_user_id: '17' };
    const requests: string[][] = [];
    const findAll = async ({ attributes }: { attributes: string[] }) => {
      requests.push(attributes);
      return [Object.fromEntries(attributes.map(key => [key, task[key as keyof typeof task]]))];
    };
    for (const rawAttributes of [{ id: {}, project_id: {}, assignee_user_id: {} }, undefined]) {
      const model = scope.model('rd_ipd_tasks', { rawAttributes, findAll });
      expect(await model.findAll({ attributes: ['id'] })).toMatchObject([task]);
    }
    expect(requests).toEqual([
      ['id', 'project_id', 'assignee_user_id'],
      ['id', 'project_id', 'deleted_at', 'assignee_user_id', 'assignee_name', 'assignee_department_name'],
    ]);
  });

  it('uses legacy snapshot members only until an explicit membership list replaces them', async () => {
    const raw_json = { project: { projectMembers: ['成员甲'] } };
    const projects = [
      { work_item_id: 'legacy', project_members: null, raw_json },
      { work_item_id: 'revoked', project_members: [], raw_json },
      { work_item_id: 'unassigned', project_members: null },
    ];
    const parts = [{ id: 1, name: '公共零件' }];
    const db = {
      getCollection: (table: string) => ({ model: {
        findAll: async () => table === 'rd_projects' ? projects : table === 'rd_plm_parts' ? parts : [],
      } }),
    } as unknown as Database;
    const viewer = forProjectViewer(db, { userId: '17', roles: ['rd_member'], displayName: '成员甲' });
    expect(await viewer.getCollection('rd_projects')!.model.findAll()).toEqual([projects[0]]);
    expect(await viewer.getCollection('rd_plm_parts')!.model.findAll()).toEqual(parts);
  });

  it('uses exact assignments and ignores complaint links, partial names and conflicting assignee IDs', async () => {
    const db = fixture();
    const visible = await projectScope(db)!.visible();
    expect(await db.getCollection('rd_workflow_nodes')!.model.findAll()).toEqual([
      { project_work_item_id: 'D', owner_name: '成员甲' },
    ]);
    expect([...visible.codes].sort()).toEqual(['A', 'B', 'C', 'D', 'F', 'G', 'H']);
    expect(await db.getCollection('rd_ipd_tasks')!.model.findAll()).toEqual([
      { id: 1, project_id: 'E', assignee_user_id: '17' },
    ]);
    await expect(db.getCollection('rd_projects')!.model.findOne({ where: { work_item_id: 'E' } }))
      .rejects.toMatchObject({ status: 403, code: 'PROJECT_FORBIDDEN' });
    expect(await db.getCollection('rd_ipd_issues')!.model.findAll()).toHaveLength(3);
    await expect(db.getCollection('rd_ipd_issues')!.model.findAll({ where: { project_id: 'X' } }))
      .rejects.toMatchObject({ status: 403, code: 'PROJECT_FORBIDDEN' });
    for (const table of ['rd_ipd_requirements', 'rd_ipd_timesheets', 'rd_test_plans', 'rd_test_plan_runs']) {
      const model = db.getCollection(table)!.model;
      expect(await model.findAll()).toHaveLength(1);
      await expect(model.findOne({ where: { id: 2 } })).rejects.toMatchObject({ status: 403 });
    }
  });

  it('accepts only display-name arrays from sync, retaining product manager assignments', () => {
    const project = { id: 'A', n: '项目', tpl: '流程', st: '开发', fin: 0, ln: '产线', lv: '产品线级',
      rt: 0, up: '2026-12-17', tst: 0, hasWf: 0, ws: null, rel: null, od: 0,
      role_owners: [{ role_name: '产品经理', owners: ['成员甲'] }] };
    expect(RdProjectSchema.parse({ ...project, project_members: [' 成员乙 ', '成员乙'] }))
      .toMatchObject({ projectMembers: ['成员乙'], managerNames: ['成员甲'] });
    expect(RdProjectSchema.parse({ ...project, project_members: ['成员乙'], field_90147d: '进度', field_9385be: '是' }))
      .toMatchObject({ projectMembers: ['成员乙'], managerNames: ['成员甲'], weekly: { completed: '进度', required: true } });
    for (const invalid of [[{ name: '成员乙' }], [['user', 'example.org'].join('@')], ['12345'], ['']]) {
      expect(RdProjectSchema.safeParse({ ...project, project_members: invalid }).success).toBe(false);
    }
  });
});
