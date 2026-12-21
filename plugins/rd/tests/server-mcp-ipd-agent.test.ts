import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { IPD_AGENT_COLLECTIONS } from '../src/server/ipd/agent-collections';
import { IPD_ADDITIVE_MIGRATION_SQL } from '../src/server/ipd/collections';
import { mapDeliverableRow } from '../src/server/ipd/ipd-mappers';
import { buildCreateTableIfNotExistsStatements } from '../src/server/plugin-schema-bootstrap';
import {
  computeMcpCapabilitiesFromRoles, getMcpToolByName, listVisibleMcpToolsForContext, rdMcpAuditLogsCollection,
} from '../src/server/mcp';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const node = { project_id: 'A', node_key: 'start' };
const draft = { ...node, deliverable_name: '说明书', content_markdown: '初稿', status: 'draft' };
const skill = {
  flow_template_code: 'flow-a', node_key: 'start', skill_kind: 'draft', skill_markdown: '起草说明',
  template_markdown: '## 目的', rules_json: { required: true },
};
const context = { project_id: 'A', slot_key: 'scope', content_markdown: '范围' };

function actor(roles: string[]) {
  return {
    keyId: 'fixture', keyPrefix: '', keyName: 'fixture', userId: '7', numericUserId: 7, displayName: '测试成员',
    roles, ...computeMcpCapabilitiesFromRoles(roles, true),
  };
}

async function setup() {
  const db = createSchemaEnforcingMockDb();
  for (const def of [...IPD_AGENT_COLLECTIONS, rdMcpAuditLogsCollection]) db.collection(def);
  const model = (name: string) => db.getCollection(name).model;
  for (const project of ['A', 'B']) {
    await model('rd_projects').create({
      work_item_id: project, name: '项目' + project, template_key: 'flow-a', source: 'native',
      project_members: [{ userId: project === 'A' ? '7' : '8' }], raw_json: { internal: true },
    });
    for (const key of ['start', 'next']) {
      const ref = { project_work_item_id: project, node_key: key };
      await model('rd_workflow_nodes').create({ ...ref, raw_json: { deliverables: ['说明书'] } });
      await model('rd_prereview_checklists').create({ ...ref, item_key: key, title: project + key, sort_order: 1 });
    }
  }
  async function call(name: string, args: Record<string, unknown>, roles = ['rd_member']) {
    const tool = getMcpToolByName(name)!;
    const result = await tool.execute(db as unknown as Database, args, actor(roles), new AbortController().signal);
    return result.data as Record<string, any>;
  }
  return { model, call, rows: (table: string) => db._tables.get(table)! };
}

describe('IPD 节点 MCP', () => {
  it('declares private native tables with short named indexes and upgrades existing documents', () => {
    const indexes = [
      'uq_rd_ipd_proj_ctx_slot', 'uq_rd_ipd_node_skill_key', 'uq_rd_ipd_rev_find_run', 'idx_rd_ipd_evt_proj_id',
    ];
    expect(IPD_AGENT_COLLECTIONS).toHaveLength(4);
    IPD_AGENT_COLLECTIONS.forEach((def, i) => {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(def.name);
      expect(READONLY_REST_COLLECTION_NAMES).not.toContain(def.name);
      const [table, index] = buildCreateTableIfNotExistsStatements(def);
      expect(table).toContain('"id" BIGSERIAL PRIMARY KEY');
      expect(def.indexes![0].name).toBe(indexes[i]);
      expect(Buffer.byteLength(indexes[i])).toBeLessThanOrEqual(55);
      expect(index).toContain((i < 3 ? 'CREATE UNIQUE' : 'CREATE') + ' INDEX IF NOT EXISTS "' + indexes[i] + '"');
    });
    for (const field of ['content_markdown', 'artifact_url', 'status', 'ai_draft_meta', 'lock_version']) {
      expect(IPD_ADDITIVE_MIGRATION_SQL.some(sql =>
        sql.startsWith('ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS ' + field + ' '))).toBe(true);
    }
  });

  it('lists pending template outputs, saves by name and submits by id exactly once under a version check', async () => {
    const { call, rows } = await setup();
    expect(await call('ipd_deliverables_list', { project_id: 'A' })).toMatchObject({
      total: 2, items: [{ node_key: 'start', lock_version: 0 }, { node_key: 'next', status: 'pending' }],
    });
    const saved = await call('ipd_deliverable_upsert', { ...draft, ai_draft_meta: { revision: 2 } });
    expect(saved).toMatchObject({ ...draft, lock_version: 1 });
    expect(mapDeliverableRow(rows('rd_node_deliverables')[0]).artifactRefId).toBe('');
    expect(rows('rd_ipd_agent_events')).toHaveLength(0);
    const submit = { ...node, deliverable_id: saved.deliverable_id, lock_version: 1, status: 'submitted',
      artifact_url: 'https://example.invalid/doc' };
    const submitted = await call('ipd_deliverable_upsert', submit);
    expect(submitted).toMatchObject({ ...submit, lock_version: 2, content_markdown: '初稿', ai_draft_meta: { revision: 2 } });
    await expect(call('ipd_deliverable_upsert', submit)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    await expect(call('ipd_deliverable_upsert', draft)).rejects.toMatchObject({ status: 409 });
    expect(await call('ipd_deliverables_list', node)).toEqual({ total: 1, items: [submitted] });
    expect(rows('rd_ipd_agent_events')).toMatchObject([{
      ...node, event_type: 'deliverable_submitted', payload_json: { deliverable_id: saved.deliverable_id, lock_version: 2 },
    }]);
    expect(rows('rd_mcp_audit_logs')).toHaveLength(2);
  });

  it('rolls back both the submitted record and its event when the transactional audit fails', async () => {
    const { model, call, rows } = await setup();
    const event = vi.spyOn(model('rd_ipd_agent_events'), 'create');
    const audit = vi.spyOn(model('rd_mcp_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit failed'));
    await expect(call('ipd_deliverable_upsert', { ...draft, status: 'submitted' })).rejects.toThrow('audit failed');
    expect(event.mock.calls[0][1]).toMatchObject({ transaction: expect.anything() });
    expect(event.mock.calls[0][1]).toEqual(audit.mock.calls[0][1]);
    expect(rows('rd_node_deliverables')).toHaveLength(0);
    expect(rows('rd_ipd_agent_events')).toHaveLength(0);
  });

  it('requires an explicit governance or line owner grant for shared skill writes', async () => {
    const { call, rows } = await setup();
    const name = 'ipd_node_skill_upsert';
    expect(listVisibleMcpToolsForContext(actor(['rd_member'])).map(t => t.name)).not.toContain(name);
    await expect(call(name, skill)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_DOMAIN_ROLE' });
    expect(rows('rd_ipd_node_skills')).toHaveLength(0);
    await call(name, skill, ['rd_pmo']);
    await call(name, { ...skill, skill_markdown: '修订', version: 1 }, ['rd_member', 'rd_line_owner']);
    await expect(call(name, { ...skill, version: 1 }, ['admin'])).rejects.toMatchObject({ status: 409 });
    expect(await call('ipd_node_skills_list', { skill_kind: 'draft' })).toMatchObject({
      total: 1, items: [{ ...skill, skill_markdown: '修订', version: 2, updated_by: '7' }],
    });
  });

  it('assembles all finalized slots, only matching skills, official criteria and current node documents', async () => {
    const { call } = await setup();
    await call('ipd_project_context_upsert', context);
    await call('ipd_project_context_upsert', { ...context, version: 1, payload_json: { active: true } });
    await expect(call('ipd_project_context_upsert', { ...context, version: 1 })).rejects.toMatchObject({ status: 409 });
    await call('ipd_project_context_upsert', { ...context, slot_key: 'target' });
    await call('ipd_project_context_upsert', { ...context, project_id: 'B' }, ['admin']);
    expect(await call('ipd_project_context_get', { project_id: 'A', slot_key: 'scope' })).toMatchObject({
      total: 1, items: [{ ...context, version: 2, payload_json: { active: true } }],
    });
    for (const extra of [{}, { skill_kind: 'review' }, { flow_template_code: 'flow-b' }, { node_key: 'next' }]) {
      await call('ipd_node_skill_upsert', { ...skill, ...extra }, ['admin']);
    }
    await call('ipd_deliverable_upsert', draft);
    const pack = await call('ipd_node_task_pack_get', node);
    expect(pack).toMatchObject({
      project_summary: { project_id: 'A', name: '项目A', flow_template_code: 'flow-a' },
      project_context: [{ ...context, version: 2 }, { ...context, slot_key: 'target' }],
      node_skills: [skill, { ...skill, skill_kind: 'review' }], skill_markdown: '起草说明', template_markdown: '## 目的',
      review_criteria: [{ title: 'Astart' }], deliverables: [draft],
    });
    expect(pack.project_summary).not.toHaveProperty('raw_json');
  });

  it('rejects foreign projects, mismatched nodes, malformed inputs and stale concurrent updates', async () => {
    const { call, model, rows } = await setup();
    await expect(call('ipd_node_task_pack_get', { ...node, project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    await expect(call('ipd_project_context_upsert', { ...context, project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    for (const args of [node, { ...draft, deliverable_id: 1 }, { ...draft, status: 'done' },
      { ...draft, artifact_url: 'file:///draft' }, { ...draft, last_verified_status: 'pass' }]) {
      await expect(call('ipd_deliverable_upsert', args)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    }
    const saved = await call('ipd_deliverable_upsert', draft);
    await expect(call('ipd_deliverable_upsert', { ...node, node_key: 'next', deliverable_id: saved.deliverable_id,
      lock_version: 1, status: 'submitted' })).rejects.toMatchObject({ status: 404 });
    vi.spyOn(model('rd_node_deliverables'), 'update').mockResolvedValueOnce([0]);
    await expect(call('ipd_deliverable_upsert', { ...draft, lock_version: 1, status: 'submitted' }))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(rows('rd_ipd_agent_events')).toHaveLength(0);
  });
});
