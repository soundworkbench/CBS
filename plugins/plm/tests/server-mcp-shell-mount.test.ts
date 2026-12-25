import type { Application } from '@nocobase/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMcpGateway } from '../../workbench-shell/src/server/mcp-gateway';
import * as shellKeys from '../../workbench-shell/src/server/mcp-keys';
import { serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/mcp-registry';
import { notificationBindings } from '../../workbench-shell/src/shared/server-registry';
import { MCP_TOOLS, rdMcpAuditLogsCollection } from '../src/server/mcp';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import * as catalog from '../src/server/product-workbench/product-catalog-service';
import { RdReadCache, WRITE_INVALIDATION_NAMESPACES } from '../src/server/read-cache';
import { createWiringMockApp, createWiringMockDb } from './fixtures/serverWiring';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));
vi.mock('@nocobase/server', () => ({
  Plugin: class {
    constructor(public app: Application) {}
    get db() { return this.app.db; }
  },
}));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

function actor(role: string, id = 7): McpToolActor {
  return {
    userId: String(id), numericUserId: id, displayName: '测试成员', roles: Object.freeze([role]),
    keyId: 'fixture', keyPrefix: '', keyName: 'fixture',
  };
}

async function mount() {
  const db = createWiringMockDb();
  // The in-memory host uses a model for the audit table created by SQL on PostgreSQL.
  db.collection(rdMcpAuditLogsCollection);
  const app = { ...createWiringMockApp(db), resourceManager: {}, use: vi.fn() };
  const plugin = new PluginRdWorkbenchServer(app);
  await plugin.load();
  const registry = serverMcpRegistry({ resourceManager: app.resourceManager });
  const shellDb = db as unknown as shellKeys.McpDatabase;
  const keys = shellKeys.createMcpKeys(shellDb);
  const authenticate = vi.spyOn(keys, 'authenticate');
  vi.spyOn(shellKeys, 'createMcpKeys').mockReturnValue(keys);
  const gateway = createMcpGateway(shellDb, registry);
  async function call(as: McpToolActor, name: string, args: Record<string, unknown> = {}) {
    authenticate.mockResolvedValueOnce(as);
    const response = await gateway(undefined, {
      jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args },
    });
    if (!response.body || typeof response.body !== 'object' || !('result' in response.body)) {
      throw new Error(JSON.stringify(response.body));
    }
    const result = response.body.result as { content: { text: string }[] };
    return JSON.parse(result.content[0].text);
  }
  return { app, db, plugin, registry, call };
}

describe('RD tools in the shared MCP gateway', () => {
  it('accepts empty ECN filters through the qualified name and alias without leaking foreign projects', async () => {
    const { db, call } = await mount();
    db._tables.set('rd_projects', [{ id: 1, work_item_id: 'A', owner_user_id: '7' }]);
    db._tables.set('rd_plm_ecns', [
      { id: 1, ecn_no: 'E1', feishu_proj_id: 'A' }, { id: 2, ecn_no: 'E2', feishu_proj_id: 'B' },
    ]);
    for (const name of ['rd_eng_ecn_list', 'eng_ecn_list']) {
      expect(await call(actor('rd_member'), name, {})).toMatchObject({
        total: 1, page: 1, limit: 20, items: [{ ecn_no: 'E1' }],
      });
    }
  });

  it('mounts once, resolves every original name and unregisters on disable and removal', async () => {
    const { app, plugin, registry } = await mount();
    expect(app.use).toHaveBeenCalledWith(expect.any(Function), {
      tag: 'plm-signed-upload', before: ['logger', 'bodyParser', 'dataWrapping'],
    });
    expect(app._resources.get('plmWorkbench')?.mcp).toBeTypeOf('function');
    plugin.afterLoad();
    plugin.beforeStart();
    const admin = actor('admin');
    vi.stubEnv('RD_PRE_RESEARCH_OWNER_IDENTIFIERS', '8');
    const tools = registry.listToolsForActor(admin);
    expect(tools).toHaveLength(69);
    expect(tools.map(t => t.name)).toContain('ipd_member_directory_list');
    expect(tools.filter(t => t.tier === 'read')).toHaveLength(44);
    expect(tools.filter(t => t.tier === 'controlled_write')).toHaveLength(25);
    expect(tools.some(t => t.name.startsWith('rd_pre_research_'))).toBe(false);
    expect(registry.resolveTool('rd_pre_research_get_document', admin).status).toBe('denied');
    vi.stubEnv('RD_PRE_RESEARCH_OWNER_IDENTIFIERS', '7');
    const all = registry.listToolsForActor(admin);
    expect(all).toHaveLength(73);
    expect(all.filter(t => t.tier === 'read')).toHaveLength(47);
    expect(all.filter(t => t.tier === 'controlled_write')).toHaveLength(26);
    const agent = actor('rd_ipd_agent', 9);
    expect(registry.resolveTool('ipd_node_attachment_upload', actor('rd_member')).status).toBe('ok');
    expect(registry.resolveTool('ipd_node_attachment_upload', actor('rd_viewer')).status).toBe('denied');
    expect(registry.resolveTool('ipd_node_attachment_upload', agent).status).toBe('denied');
    expect(registry.resolveTool('ipd_node_attachment_upload_init', actor('rd_member')).status).toBe('ok');
    expect(registry.resolveTool('ipd_node_attachment_upload_init', actor('rd_viewer')).status).toBe('denied');
    expect(registry.resolveTool('ipd_node_attachment_upload_init', agent).status).toBe('denied');
    const restricted = [
      'ipd_review_findings_submit',
      'ipd_prereview_checklist_toggle',
      'ipd_events_poll',
      'ipd_event_ack',
      'ipd_node_attachment_read',
      'ipd_node_comment_create',
      'ipd_node_comments_list',
    ];
    for (const name of restricted) {
      expect(registry.resolveTool(name, admin).status).toBe('ok');
      expect(registry.resolveTool(name, actor('rd_member')).status).toBe('denied');
      expect(registry.listToolsForActor(agent).map(t => t.name)).toContain(name);
    }
    expect(registry.resolveTool('ipd_project_update', agent).status).toBe('denied');
    for (const original of MCP_TOOLS) {
      const caller = restricted.includes(original.name) ? agent : admin;
      const resolved = registry.resolveTool(original.name, caller);
      if (resolved.status !== 'ok') throw new Error(original.name);
      const { tool } = resolved;
      expect(tool.domainId).toBe('rd');
      expect(tool.name).toMatch(/^(rd|plm|ipd)_/);
      expect(tool.tier).toBe(original.actionKind === 'read' ? 'read' : 'controlled_write');
      expect(tool.inputSchema).toBe(original.inputSchema);
      expect(registry.resolveTool(tool.name, caller)).toEqual(resolved);
    }
    await plugin.afterDisable();
    plugin.beforeStart();
    expect(registry.listToolsForActor(admin)).toEqual([]);
    expect(registry.resolveTool('test_run_record', admin).status).toBe('not_found');
    const replacement = new PluginRdWorkbenchServer(app);
    await replacement.load();
    await plugin.remove();
    expect(registry.listToolsForActor(admin)).toHaveLength(73);
    vi.stubEnv('RD_PRE_RESEARCH_OWNER_IDENTIFIERS', '');
    expect(registry.listToolsForActor(admin)).toHaveLength(69);
    await replacement.remove();
    replacement.afterLoad();
    expect(registry.listToolsForActor(admin)).toEqual([]);
  });

  it('rechecks current grants on lookup and execution, including aliases and restricted domains', async () => {
    const { registry } = await mount();
    for (const role of ['member', 'planning_reader']) {
      expect(registry.listToolsForActor(actor(role))).toEqual([]);
      expect(registry.resolveTool('ipd_projects_list', actor(role)).status).toBe('denied');
    }
    const member = actor('rd_member');
    const reader = actor('rd_viewer');
    expect(registry.resolveTool('biz_cases_list', member).status).toBe('denied');
    expect(registry.resolveTool('product_update', member).status).toBe('denied');
    expect(registry.resolveTool('plm_ebom_query', reader).status).toBe('denied');
    expect(registry.resolveTool('ipd_projects_list', reader).status).toBe('ok');
    expect(registry.listToolsForActor(reader).every(t => t.tier === 'read')).toBe(true);
    const write = registry.resolveTool('test_run_record', member);
    if (write.status !== 'ok') throw new Error('Missing member tool');
    expect(write.tool.name).toBe('rd_test_run_record');
    for (const name of [write.tool.name, 'test_run_record']) {
      expect(registry.resolveTool(name, reader).status).toBe('denied');
    }
    await expect(write.tool.execute({}, { actor: reader, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
  });

  it('scopes projects per actor and blocks foreign or sensitive writes before mutation', async () => {
    const { db, call, registry } = await mount();
    const tables = db._tables;
    tables.set('rd_projects', [
      { id: 1, work_item_id: 'A', owner_user_id: '7' }, { id: 2, work_item_id: 'B', owner_user_id: '8' },
    ]);
    tables.set('rd_test_plans', [{ id: 1, project_id: 'A' }, { id: 2, project_id: 'B' }]);
    tables.set('rd_test_plan_runs', [1, 2].map(id => ({ id, plan_id: id, lock_version: 1, result: 'untested' })));
    const member = actor('rd_member');
    expect(await call(member, 'test_plans_list')).toMatchObject({ total: 1, items: [{ projectId: 'A' }] });
    expect(await call(actor('rd_viewer', 8), 'rd_test_plans_list'))
      .toMatchObject({ total: 1, items: [{ projectId: 'B' }] });
    const invalidate = vi.spyOn(RdReadCache.prototype, 'invalidateNamespaces');
    const args = { runId: 1, result: 'pass', expectedLockVersion: 1 };
    const write = registry.resolveTool('test_run_record', member);
    if (write.status !== 'ok') throw new Error('Missing member tool');
    const ctx = { actor: member, signal: new AbortController().signal };
    await expect(write.tool.execute({ ...args, runId: 2 }, ctx)).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    await expect(write.tool.execute({ ...args, actualNote: ['fixture', 'invalid.test'].join('@') }, ctx))
      .rejects.toMatchObject({ code: 'ZERO_PII_VIOLATION' });
    expect(invalidate).not.toHaveBeenCalled();
    expect(tables.get('rd_test_plan_runs')?.map(row => row.result)).toEqual(['untested', 'untested']);
    expect(await call(member, 'test_run_record', args)).toMatchObject({ run: { result: 'pass', lockVersion: 2 } });
    expect(tables.get('rd_test_plan_runs')?.[0].executed_by).toBe('7');
    expect(tables.get('rd_mcp_audit_logs')).toMatchObject([{ key_id: member.keyId, user_id: 7, action_kind: 'write' }]);
    expect(invalidate).toHaveBeenCalledWith(WRITE_INVALIDATION_NAMESPACES.testPlanRunRecord);
  });

  it('passes the host app to task tools so assignment reminders use the shared Feishu channel', async () => {
    const { app, db, call } = await mount();
    db.collection({ name: 'users' });
    db._tables.set('users', [{ id: 7, nickname: '测试成员' }, { id: 8, nickname: '示例乙' }]);
    db._tables.set('rd_projects', [{ id: 1, work_item_id: 'A', owner_user_id: '7' }]);
    const send = vi.fn(async () => ({ id: 'receipt', status: 'suppressed', retryCount: 0 }));
    Object.assign(notificationBindings(app), { service: { send } });
    const task = await call(actor('rd_member'), 'ipd_task_create', { projectId: 'A', title: '检查布线', assigneeName: '示例乙' });
    expect(task).toMatchObject({ assigneeUserId: '8', assigneeName: '示例乙' });
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ channel: 'feishu', recipientUserId: '8' }));
  });

  it('returns recursively sanitized business data for both reads and writes', async () => {
    const { call } = await mount();
    const payload = { id: 1, nested: { files: [
      { fileName: 'hidden', metadata: { confidentiality: 'secret' } },
      { fileName: 'visible', downloadUrl: 'internal', storage_path: 'internal', objectHash: 'internal' },
    ] } };
    vi.spyOn(catalog, 'getProductDetail').mockResolvedValue(payload as unknown as Awaited<ReturnType<typeof catalog.getProductDetail>>);
    vi.spyOn(catalog, 'updateProduct').mockResolvedValue(payload as unknown as Awaited<ReturnType<typeof catalog.updateProduct>>);
    const safe = { id: 1, nested: { files: [{ fileName: 'visible' }] } };
    expect(await call(actor('rd_member'), 'product_detail_get', { id: 1 })).toEqual(safe);
    expect(await call(actor('admin'), 'rd_product_update', { id: 1, expected_lock_version: 1 })).toEqual(safe);
  });
});
