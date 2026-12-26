import type { Database } from '@nocobase/database';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import * as guard from '../src/server/mcp/auth-guard';
import {
  MCP_DOMAIN_COVERAGE_MANIFEST, MCP_READ_ALLOWED_ROLES, MCP_TOOLS, getMcpToolByName, handleMcpProtocolRequest,
  type McpAuthenticatedContext, type McpProtocolHandlerOptions,
} from '../src/server/mcp';
import * as catalog from '../src/server/product-workbench/product-catalog-service';
import * as insights from '../src/server/insights-service';
import { RdReadCache } from '../src/server/read-cache';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

it('permanently excludes project soft deletion, batch deletion and recycle bin restoration', () => {
  expect(MCP_DOMAIN_COVERAGE_MANIFEST.permanentlyForbidden).toContain('项目软删除、批量删除与回收站恢复');
  expect(MCP_DOMAIN_COVERAGE_MANIFEST.permanentlyForbidden).toContain('计划变更提交、审批、驳回、特批');
  expect(MCP_TOOLS.filter(t => t.name.startsWith('ipd_plan_change')).map(t => [t.name, t.actionKind])).toEqual([
    ['ipd_plan_changes_list', 'read'], ['ipd_plan_change_detail', 'read'], ['ipd_plan_change_draft_create', 'write'],
  ]);
  for (const tool of MCP_TOOLS) {
    expect(tool.name).not.toMatch(/project.*(?:delete|restore|recycle)/i);
    expect(tool.policyAction).not.toBe('ipd.project_delete');
  }
});

const modules = {
  'biz-overview': 'biz_overview_summary',
  'biz-products': 'product_catalog_list',
  'biz-growth': 'gtm_launches_list',
  insights: 'insight_actions_list',
  'plan-portfolio': 'portfolio_matrix_list',
  'plan-roadmap': 'roadmap_list',
  'plan-business-case': 'biz_cases_list',
  'rd-dashboard': 'plm_get_rd_dashboard',
  projects: 'ipd_projects_list',
  weekly: 'plm_standup_board_get',
  tasks: 'ipd_tasks_list',
  risks: 'ipd_risks_list',
  issues: 'ipd_issues_list',
  tests: 'test_plans_list',
  reviews: 'ipd_reviews_list',
  'plan-changes': 'ipd_plan_changes_list',
  schedule: 'schedule_capacity_list',
  timesheet: 'ipd_timesheet_list',
  'plm-parts': 'plm_parts_search',
  'plm-bom': 'plm_ebom_query',
  'plm-cad': 'plm_vault_files_list',
  'plm-ecn': 'plm_changes_list',
  'eng-prototypes': 'plm_prototypes_list',
  'eng-certs': 'plm_certs_avl_list',
  'eng-reuse': 'plm_reuse_list',
};

const writes = {
  test_run_record: { runId: 11, result: 'pass', expectedLockVersion: 1 },
  insight_idea_create: { title: '模块复用', category: 'cbb_opportunity', severity: 'info' },
  plm_ecr_draft_create: { title: '试制变更', targetMaterials: ['DEMO-A'] },
  plm_pilot_rma_log: {
    product_sap_code: 'DEMO-A', product_model: 'Demo', root_cause_category: 'design',
    severity: 'minor', failure_symptom: '样机外壳出现裂纹',
  },
};

function actor(role: string, keyId = 'key-a'): McpAuthenticatedContext {
  return {
    keyId, keyPrefix: '', keyName: 'fixture', userId: '7', numericUserId: 7, displayName: '测试成员',
    roles: [role], ...guard.computeMcpCapabilitiesFromRoles([role], true),
  };
}

type Row = Record<string, any>;
function fixture() {
  const tables: Record<string, Row[]> = {
    rd_projects: [{ id: 1, work_item_id: 'A', owner_user_id: '7' }, { id: 2, work_item_id: 'B', owner_user_id: '8' }],
    rd_test_plans: [{ id: 1, project_id: 'A' }, { id: 2, project_id: 'B' }],
    rd_test_plan_runs: [1, 2].map(n => ({ id: 10 + n, plan_id: n, lock_version: 1, result: 'untested' })),
    rd_plm_parts: [{ id: 1, sap_code: 'DEMO-A', name: '复用部件' }],
    rd_plm_files: [
      { file_id: 'A', file_name: 'public.pdf', note: JSON.stringify({ archivePath: 'private-path' }),
        storage_path: 'private-path', download_url: 'private-url', sha256: 'private-hash' },
      { file_id: 'B', file_name: 'hidden.pdf', note: JSON.stringify({ confidentiality: 'secret' }) },
    ],
    rd_gtm_launch_plans: [{ id: 1, project_id: 1 }, { id: 2, project_id: 2 }],
    rd_plm_requirements: [{ id: 1, record_type: 'rtm' }, { id: 2, record_type: 'avl_qual' }],
    rd_mcp_audit_logs: [],
  };
  const mutations: { table: string; transaction: unknown }[] = [];
  const db = {
    sequelize: {
      getDialect: () => 'sqlite',
      transaction: async (fn: (tx: object) => Promise<unknown>) => fn({}),
    },
    getCollection(table: string) {
      const rows = tables[table] ??= [];
      const select = ({ where = {} }: Row = {}) => rows.filter(row =>
        Object.entries(where).every(([k, v]) => Array.isArray(v) ? v.includes(row[k]) : row[k] === v));
      return { model: {
        findAll: async (opts: Row) => select(opts),
        count: async () => rows.length,
        findOne: async (opts: Row) => select(opts)[0] ?? null,
        create: async (values: Row, opts: Row = {}) => {
          mutations.push({ table, transaction: opts.transaction });
          const row = { id: rows.length + 1, ...values };
          rows.push(row);
          return row;
        },
        update: async (values: Row, opts: Row) => {
          mutations.push({ table, transaction: opts.transaction });
          const matches = select(opts);
          for (const row of matches) Object.assign(row, values);
          return [matches.length];
        },
      } };
    },
  } as unknown as Database;
  const auth = vi.spyOn(guard, 'authenticateMcpBearerRequest').mockResolvedValue(actor('rd_member'));
  const readCache = new RdReadCache();
  const invalidate = vi.spyOn(readCache, 'invalidateNamespaces');
  async function call(name: string, args: Row = {}, options: McpProtocolHandlerOptions = {}) {
    const ctx: any = { request: { method: 'POST', body: {
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
    } } };
    await handleMcpProtocolRequest(ctx, db, { readCache, ...options });
    return { status: ctx.status, body: ctx.body, data: ctx.body.result?.structuredContent };
  }
  return { tables, auth, call, invalidate, mutations };
}

afterEach(() => vi.restoreAllMocks());

describe('MCP coverage and access guard', () => {
  it('refuses personal service calls for regular members, allows governance roles on review/event tools, and preserves upstream conflict', async () => {
    const { call, auth, tables } = fixture();
    for (const role of ['rd_member', 'rd_viewer', 'member']) {
      auth.mockResolvedValue(actor(role));
      for (const name of [
        'ipd_events_poll', 'ipd_event_ack', 'ipd_review_findings_submit',
        'ipd_prereview_checklist_toggle', 'ipd_node_attachment_read', 'ipd_node_comment_create', 'ipd_node_comments_list',
      ]) {
        expect((await call(name)).status).toBe(403);
      }
    }
    tables.rd_projects[0].source = 'native';
    tables.rd_workflow_nodes = [{ project_work_item_id: 'A', node_key: 'node_2_1' }];
    tables.rd_ipd_agent_events = [
      { id: 1, project_id: 'A', node_key: 'node_2_1', event_type: 'deliverable_submitted', acked_at: null },
    ];
    for (const role of ['rd_line_owner', 'rd_pmo', 'rd_admin', 'admin', 'root']) {
      auth.mockResolvedValue(actor(role));
      expect((await call('ipd_events_poll', { project_id: 'A' })).status).toBe(200);
      expect((await call('ipd_event_ack', { event_id: 1, ack_summary: '已确认' })).status).toBe(200);
      expect((await call('ipd_review_findings_submit', {
        project_id: 'A', node_key: '2.1', run_id: 'run-' + role, verdict_suggestion: 'ready',
        summary_markdown: '独立质询摘要', findings: [],
      })).status).toBe(200);
    }
    const input = { project_id: 'A', node_key: '2.1', deliverable_name: '方案', status: 'submitted' };
    for (const role of ['rd_member', 'rd_pmo', 'admin', 'rd_ipd_agent']) {
      auth.mockResolvedValue(actor(role));
      expect(await call('ipd_deliverable_upsert', input)).toMatchObject({
        status: 409, body: { error: { message: '缺少上游评审正式签批：node_1_13' } },
      });
    }
    expect(tables.rd_ipd_agent_events).toHaveLength(1);
  });

  it.each(['rd_member', 'rd_line_owner', 'rd_pmo', 'rd_admin', 'admin', 'root', 'rd_ipd_agent'])(
    'returns HTTP 200 and records each submitted version for %s', async role => {
      const { call, auth, tables } = fixture();
      auth.mockResolvedValue(actor(role));
      tables.rd_projects[0].source = 'native';
      tables.rd_workflow_nodes = [{ project_work_item_id: 'A', node_key: 'node_1_13' }];
      const write = 'ipd_deliverable_upsert';
      const input = { project_id: 'A', node_key: '1.13', deliverable_name: '方案', status: 'submitted' };
      const first = await call(write, input);
      expect(first).toMatchObject({ status: 200, data: { status: 'submitted', lock_version: 1 } });
      const deliverable_id = first.data.deliverable_id;
      const update = { ...input, lock_version: 1, content_markdown: '修订' };
      expect(await call(write, update)).toMatchObject({
        status: 200, data: { deliverable_id, status: 'submitted', lock_version: 2, content_markdown: '修订' },
      });
      expect(await call(write, update)).toMatchObject({
        status: 409, body: { error: { data: { code: 'VERSION_CONFLICT' } } },
      });
      expect(tables.rd_ipd_agent_events).toMatchObject([1, 2].map(lock_version => ({
        project_id: 'A', node_key: 'node_1_13', event_type: 'deliverable_submitted',
        payload_json: { deliverable_id, lock_version },
      })));
    },
  );

  it('denies read-only roles before writing a deliverable or event', async () => {
    const { call, auth, tables } = fixture();
    auth.mockResolvedValue(actor('rd_viewer'));
    const input = { project_id: 'A', node_key: '1.13', deliverable_name: '方案', status: 'submitted' };
    expect((await call('ipd_deliverable_upsert', input)).status).toBe(403);
    expect(tables.rd_node_deliverables ?? []).toHaveLength(0);
    expect(tables.rd_ipd_agent_events ?? []).toHaveLength(0);
  });

  it('returns HTTP 200 for valid agent updates and preserves missing record and version errors', async () => {
    const { call, tables } = fixture();
    tables.rd_projects[0].source = 'native';
    tables.rd_workflow_nodes = [{ id: 1, project_work_item_id: 'A', node_key: 'node_1_13' }];
    const node = { project_id: 'A', node_key: '1.13' };
    const write = 'ipd_deliverable_upsert';
    const saved = await call(write, { ...node, deliverable_name: '说明书' });
    expect(saved).toMatchObject({ status: 200, data: { node_key: 'node_1_13', lock_version: 1 } });
    const update = { ...node, deliverable_id: String(saved.data.deliverable_id), lock_version: 1, content_markdown: '修订' };
    expect(await call(write, update)).toMatchObject({ status: 200, data: { lock_version: 2, content_markdown: '修订' } });
    expect(await call(write, { ...update, deliverable_id: 99 })).toMatchObject({
      status: 404, body: { error: { data: { code: 'DELIVERABLE_NOT_FOUND' } } },
    });
    expect(await call('ipd_deliverables_list', { ...node, node_key: '4.10.2' })).toMatchObject({
      status: 404, body: { error: { data: { code: 'NODE_NOT_FOUND' } } },
    });
    const upsert = 'ipd_project_context_upsert';
    const slot = { project_id: 'A', slot_key: 'scope', content_markdown: '范围' };
    expect(await call(upsert, slot)).toMatchObject({ status: 200, data: { version: 1 } });
    expect(await call(upsert, slot)).toMatchObject({ status: 200, data: { version: 2 } });
    expect(await call(upsert, { ...slot, version: 1 })).toMatchObject({
      status: 409, body: { error: { data: { code: 'VERSION_CONFLICT' } } },
    });
  });

  it('covers every L2 entry and keeps the tool catalog unique and restricted', () => {
    const keys = RD_SHELL_DOMAIN.menus.flatMap(group => group.children.map(child => child.key));
    expect(keys).toHaveLength(25);
    expect(keys.sort()).toEqual(Object.keys(modules).sort());
    const { domains } = MCP_DOMAIN_COVERAGE_MANIFEST;
    expect(Object.keys(domains)).toHaveLength(26);
    expect(Object.keys(domains).sort()).toEqual([...keys, 'pre-research'].sort());
    expect(Object.values(domains).flat().sort()).toEqual(MCP_TOOLS.map(tool => tool.name).sort());
    expect(MCP_TOOLS).toHaveLength(76);
    expect(new Set(MCP_TOOLS.map(t => t.name)).size).toBe(76);
    for (const name of Object.values(modules)) expect(getMcpToolByName(name)?.actionKind).toBe('read');
    for (const tool of MCP_TOOLS) {
      expect(tool.name).not.toMatch(/delete|drop|remove|purge|destroy|access|role|permission|allowlist|whitelist|acl|config|sunset|key|secret|baseline|freeze|download/i);
    }
    expect(MCP_READ_ALLOWED_ROLES.has('planning_reader')).toBe(false);
    expect(actor('planning_reader').canRead).toBe(false);
  });

  it('executes all 14 domain reads with scoped projects and safe file metadata', async () => {
    const { call, auth } = fixture();
    const reads = [
      'biz_overview_summary', 'gtm_launches_list', 'insight_actions_list', 'portfolio_matrix_list',
      'roadmap_list', 'test_plans_list', 'schedule_capacity_list', 'plm_parts_search', 'plm_ebom_query',
      'plm_vault_files_list', 'plm_changes_list', 'plm_prototypes_list', 'plm_certs_avl_list', 'plm_reuse_list',
    ];
    const results: Record<string, any> = {};
    for (const name of reads) {
      const res = await call(name);
      expect(res.body.result, name).toMatchObject({ isError: false });
      results[name] = res.data;
    }
    expect(results.biz_overview_summary.financialsRestricted).toBe(true);
    expect(results.biz_overview_summary).not.toHaveProperty('portfolioNetRevenueK');
    expect(results.gtm_launches_list.items.map((row: Row) => row.id)).toEqual([1]);
    expect(results.test_plans_list).toMatchObject({ total: 1, items: [{ projectId: 'A' }] });
    expect(results.plm_parts_search.items[0].sap).toBe('DEMO-A');
    expect(results.plm_certs_avl_list.avl.total).toBe(1);
    expect((await call('test_plans_list', { projectId: 'B' })).status).toBe(403);
    expect((await call('test_plans_list', { planId: 2 })).status).toBe(403);
    auth.mockResolvedValue(actor('admin'));
    const vault = await call('plm_vault_files_list');
    expect(vault.data.items).toMatchObject([{ fileId: 'A', fileName: 'public.pdf' }]);
    expect(JSON.stringify(vault.body)).not.toMatch(/hidden|secret|private-|sha256|download|archivePath/i);
  });

  it.each(Object.entries(writes))('%s rejects read-only callers and PII before changes', async (name, args) => {
    const { call, auth, invalidate, mutations } = fixture();
    expect(getMcpToolByName(name)?.accessTier).toBe('write');
    auth.mockResolvedValue(actor('rd_viewer'));
    expect((await call(name, args)).status).toBe(403);
    auth.mockResolvedValue(actor('rd_member'));
    const pii = ['synthetic', 'invalid.test'].join('@');
    const res = await call(name, { ...args, extra: [{ value: pii }] });
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.content[0].text).toContain('ZERO_PII_VIOLATION');
    expect(JSON.stringify(res.body)).not.toContain(pii);
    expect(invalidate).not.toHaveBeenCalled();
    expect(mutations.map(m => m.table)).toEqual(['rd_mcp_audit_logs', 'rd_mcp_audit_logs']);
  });

  it.each(Object.entries(writes))('%s writes under one transaction and invalidates its cache', async (name, args) => {
    const { tables, call, invalidate, mutations } = fixture();
    const result = await call(name, args);
    expect(result.body.result).toMatchObject({ isError: false });
    expect(tables.rd_mcp_audit_logs).toMatchObject([{ tool_name: name, status: 'ok', action_kind: 'write' }]);
    const tool = getMcpToolByName(name)!;
    expect(invalidate).toHaveBeenCalledWith(tool.invalidateNamespaces);
    const tx = mutations.find(m => m.table === tool.targetEntity)?.transaction;
    expect(tx).toBeDefined();
    expect(mutations.at(-1)?.transaction).toBe(tx);
    if (name === 'plm_ecr_draft_create') expect(result.data.status).toBe('draft');
    if (name === 'test_run_record') expect(result.data.run).toMatchObject({ result: 'pass', lockVersion: 2 });
  });

  it('prevents submission, existing feedback edits, foreign runs and stale updates', async () => {
    const { call, tables, invalidate } = fixture();
    for (const extra of [{ status: 'evaluating' }, { submitImmediately: true }, { applicantName: 'other' }]) {
      expect((await call('plm_ecr_draft_create', { ...writes.plm_ecr_draft_create, ...extra })).body.result.isError).toBe(true);
    }
    expect((await call('plm_pilot_rma_log', { ...writes.plm_pilot_rma_log, id: 1 })).body.result.isError).toBe(true);
    expect((await call('test_run_record', { ...writes.test_run_record, runId: 12 })).status).toBe(403);
    const stale = await call('test_run_record', { ...writes.test_run_record, expectedLockVersion: 2 });
    expect(stale.body.result.content[0].text).toContain('VERSION_CONFLICT');
    expect(tables.rd_test_plan_runs.map(row => row.result)).toEqual(['untested', 'untested']);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('sanitizes nested output for write and product_write in both response formats', async () => {
    const { call, auth } = fixture();
    auth.mockResolvedValue(actor('admin'));
    const payload = { id: 1, issueCode: 'IDEA', nested: { files: [
      { fileName: 'hidden', metadata: { confidentiality: 'secret' } },
      { fileName: 'public', downloadUrl: 'private', storage_path: 'private', objectHash: 'private' },
    ] } };
    vi.spyOn(catalog, 'updateProduct').mockResolvedValue(payload as any);
    vi.spyOn(insights, 'createInsightIssue').mockResolvedValue(payload as any);
    for (const res of [await call('product_update', { id: 1, expected_lock_version: 1 }),
      await call('insight_idea_create', writes.insight_idea_create)]) {
      expect(res.data.nested.files).toEqual([{ fileName: 'public' }]);
      expect(JSON.parse(res.body.result.content[0].text)).toEqual(res.data);
    }
  });

  it('throttles upload attempts across personal keys for the same account and audits the denial', async () => {
    const { call, auth, tables } = fixture();
    const name = 'ipd_node_attachment_upload';
    let now = 1000;
    const attempt = () => call(name, {}, { nowMs: () => now });
    for (let i = 0; i < 20; i++) expect((await attempt()).status).toBe(400);
    auth.mockResolvedValue(actor('rd_member', 'key-b'));
    expect(await call('ipd_node_attachment_upload_init', {}, { nowMs: () => now })).toMatchObject({
      status: 429, body: { error: { data: { code: 'RATE_LIMITED' } } },
    });
    expect(await attempt()).toMatchObject({ status: 429, body: { error: { data: { code: 'RATE_LIMITED' } } } });
    expect(tables.rd_mcp_audit_logs.at(-1)).toMatchObject({ tool_name: name, action_kind: 'write', status: 'denied',
      denied_reason: 'RATE_LIMITED', key_id: 'key-b' });
    now += 60000;
    expect((await attempt()).status).toBe(400);
  });

  it('shares sliding windows across tools while separating keys and call kinds', async () => {
    const { call, auth, tables } = fixture();
    let now = 1000;
    const opts = { nowMs: () => now, rateLimits: { read: 2, write: 1 } };
    const read = () => call('test_plans_list', {}, opts);
    const write = () => call('insight_idea_create', writes.insight_idea_create, opts);
    expect((await read()).status).toBe(200);
    now += 30000;
    expect((await call('plm_parts_search', {}, opts)).status).toBe(200);
    expect((await write()).body.result.isError).toBe(false);
    for (const res of [await read(), await write()]) {
      expect(res.status).toBe(429);
      expect(res.body.error.data.code).toBe('RATE_LIMITED');
    }
    expect(tables.rd_mcp_audit_logs.slice(-2)).toMatchObject(['read', 'write'].map(action_kind =>
      ({ key_id: 'key-a', action_kind, status: 'denied', denied_reason: 'RATE_LIMITED' })));
    expect(tables.rd_insights_issues).toHaveLength(1);
    auth.mockResolvedValue(actor('rd_member', 'key-b'));
    expect((await read()).status).toBe(200);
    auth.mockResolvedValue(actor('rd_member'));
    now += 30000;
    expect((await read()).status).toBe(200);
    expect((await read()).status).toBe(429);
    expect((await write()).status).toBe(429);
    now += 30000;
    expect((await write()).status).toBe(200);
  });
});
