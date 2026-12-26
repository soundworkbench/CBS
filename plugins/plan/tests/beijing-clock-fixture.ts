import { onTestFinished, vi } from 'vitest';
import { createPlanningMcpProvider } from '../src/server/mcp/provider';
import { unavailableReferences } from '../src/server/ontology';
import { createWorkbenchActions, type WorkbenchAction } from '../src/server/workbench/routes';
import type { AnnualOperation } from '../src/shared/annual-review';
import type { WorkbenchApi } from '../src/shared/panels';
import { postgresFixture } from './postgres-fixture';

export const BEIJING_WORKDAY_MORNING = '2026-12-28T10:00:00+08:00';
export const BEIJING_SUNDAY_LAST_SECOND = '2026-12-27T23:59:59+08:00';
export const BEIJING_MONDAY_FIRST_SECOND = '2026-12-28T00:00:01+08:00';

const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function formatBeijing(value: string | number | Date) {
  return formatter.format(new Date(value));
}

export async function withBeijingClock<T>(iso: string, run: () => T | Promise<T>) {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(iso));
    return await run();
  } finally {
    vi.useRealTimers();
  }
}

const roles = {
  owner: 'planning_editor', helper: 'planning_editor', reader: 'planning_reader',
  approver: 'planning_approver', admin: 'planning_admin', root: 'root', member: 'member',
};
export type User = keyof typeof roles;
const writes = new Set(['saveTable', 'confirmChapter', 'saveBudgetVersion', 'annualTransition']);
export const address = { line: 'P1', section: '5.6' };
export const cells = (value: string) => ({ operation: 'set_cells', cells: [{ row: 't0', col: 1, value }] });

// One database per scenario. HTTP and MCP resolve the same synthetic identities.
export async function planningFixture() {
  const { db, pg, close } = await postgresFixture();
  onTestFinished(close);
  await pg.exec(`
    INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,mcp_plan)
      VALUES ('P1','PLAN-2027-P1','L1','甲线','active',1,
        '{"line_id":"P1","scope":"product_line","record_id":"PLAN-2027-P1","product_line_id":"L1",
          "growth_paths":[{"id":"A1","name":"产品甲","state":"承诺","revenue_role":"产品与服务",
            "target_markets":["M1"],"target_customers":["客户甲"],"products":["产品甲"],"technologies":[{"id":"T1"}],
            "y1_revenue":{"base":150,"unit":"万元"},"y1_margin":30}]}');
    INSERT INTO planning.plan_line_owners(product_line_id,union_id) VALUES ('L1','owner');
    INSERT INTO planning.plan_provider_editors(provider,union_id) VALUES ('协作组','helper');
    INSERT INTO planning.plan_assets(kind,legacy_key,title,projection)
      VALUES ('compatibility','line-extra-P1','甲线','{"check":{"validation":{"ok":true},"checks":[]}}');
    INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,providers,tables,guidance_markdown,status,source_type,source_path,source_hash)
      SELECT 'product_line',num,title,'table','draft',title,pos,providers::jsonb,tables::jsonb,'','待填','fixture','fixture','fixture'
      FROM (VALUES
        ('2.4','问题',1,'[]','[{"key":"issues","columns":["类型","问题"],"templateRows":[]}]'),
        ('3.1','目标',2,'[]','[{"key":"targets","columns":["指标","基准年","2027","增长率","2028","增长率","2029"],
          "templateRows":[["达标","","","","","",""],["挑战","","","","","",""]]}]'),
        ('3.15','预测',3,'[]','[{"key":"base","columns":["指标"],"templateRows":[["分类"]]},
          {"key":"forecast","columns":["年","来源","存量","机会额","加权","预测收入合计"],
            "templateRows":[["2027","","","","",""],["合计","","","","",""]]}]'),
        ('5.1','协作',4,'["协作组"]','[{"key":"shared","columns":["名称","金额"],"templateRows":[["费用",""]]}]'),
        ('5.6','预算',5,'[]','[{"key":"budget","columns":["名称","金额"],"templateRows":[["费用",""]]}]')
      ) AS sections(num,title,pos,providers,tables);
    INSERT INTO planning.plan_table_contents(line_id,scope,section_number,table_index,revision,rows) VALUES
      ('P1','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"},
        "4":{"v":"110","src":"owner"},"6":{"v":"120","src":"owner"}}},{"key":"t1","cells":{"2":{"v":"120","src":"owner"}}}]'),
      ('P1','product_line','3.15',1,1,'[{"key":"t1","cells":{"5":{"v":"100","src":"owner"}}}]');
  `);
  const actions = createWorkbenchActions(db, unavailableReferences, async id => [roles[id as User]]);
  const provider = createPlanningMcpProvider(db, unavailableReferences, async id => ({ unionId: id }));
  type Action = keyof WorkbenchApi | 'search';
  type Result<K extends Action> = K extends keyof WorkbenchApi ? WorkbenchApi[K]['output'] : unknown;

  async function http<K extends Action>(name: K, user: User | null, values: object = {},
    method = writes.has(name) ? 'POST' : 'GET'): Promise<Result<K>> {
    const ctx: Parameters<WorkbenchAction>[0] = {
      state: user ? { currentUser: { id: user, unionId: user }, currentRole: roles[user] } : {},
      request: { method }, query: values, action: { params: { values } }, body: null, set() {},
      throw(status, message): never { throw Object.assign(new Error(message), { status }); },
    };
    await actions[name](ctx, async () => {});
    return (ctx.body as { data: Result<K> }).data;
  }

  function mcp(name: string, user: User, args: Record<string, unknown>) {
    const actor = { userId: user, numericUserId: Object.keys(roles).indexOf(user) + 1, displayName: user,
      roles: [roles[user]], keyId: 'fixture', keyPrefix: 'unit', keyName: 'unit' };
    return provider.tools.find(tool => tool.name === name)!.execute(args, { actor, signal: new AbortController().signal });
  }

  const transition = (user: User, operation: AnnualOperation, revision: number, line = 'P1') =>
    http('annualTransition', user, { line, operation, revision, reason: '调整费用' });
  const save = (user: User, revision: number, value: string, section = '5.6', line = 'P1') =>
    http('saveTable', user, { line, section, table: 0, revision, edit: cells(value) });
  const write = (user: User, revision: number, section = '5.6', line = 'P1') =>
    mcp('plan_write_cells', user, { line_id: line, section, table: 0, expected_revision: revision, ...cells('28') });

  return { db, pg, http, mcp, transition, save, write, roles };
}
