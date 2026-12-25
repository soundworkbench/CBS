import type { Database } from '@nocobase/database';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { signedAttachmentMiddleware } from '../src/server/mcp/signed-attachments';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { LocalAttachmentStorage } from '../../workbench-shell/src/server/attachment-storage';
import { describe, expect, it, vi } from 'vitest';
import { activeRoleScope, resolveGrantedRoles } from '../../workbench-shell/src/server/roles';
import { attachmentBindings, type AttachmentMetadata } from '../../workbench-shell/src/shared/server-registry';
import { READONLY_REST_COLLECTION_NAMES, RESTRICTED_REST_COLLECTION_NAMES } from '../src/server/collections';
import { IPD_AGENT_COLLECTIONS } from '../src/server/ipd/agent-collections';
import { registerDeliverableDomain } from '../src/server/ipd/deliverable-attachments';
import { createCollabOpsActions } from '../src/server/collab-ops/actions';
import { rdCommentsCollection } from '../src/server/collab-ops/collections';
import { executeMcpTool } from '../src/server/mcp/tools';
import { RdReadCache } from '../src/server/read-cache';
import bomHeaders from '../src/server/collections/rd_plm_bom_headers';
import bomRows from '../src/server/collections/rd_plm_bom_rows';
import cadFiles from '../src/server/collections/rd_plm_cad_files';
import ecns from '../src/server/collections/rd_plm_ecns';
import parts from '../src/server/collections/rd_plm_parts';
import sapJobs from '../src/server/collections/rd_plm_sap_jobs';
import { DRAFT_EBOM_COLLECTIONS } from '../src/server/draft-ebom/collections';
import { rdIpdIssuesCollection, rdIpdRequirementsCollection, rdIpdRisksCollection } from '../src/server/ipd-ops/collections';
import { createEcn, transitionEcn } from '../src/server/plm/ecn-service';
import { TEST_MGMT_COLLECTIONS } from '../src/server/test-mgmt/collections';
import { IPD_ADDITIVE_MIGRATION_SQL } from '../src/server/ipd/collections';
import { mapDeliverableRow } from '../src/server/ipd/ipd-mappers';
import { buildCreateTableIfNotExistsStatements } from '../src/server/plugin-schema-bootstrap';
import {
  computeMcpCapabilitiesFromRoles, getMcpToolByName, listVisibleMcpToolsForContext, rdMcpAuditLogsCollection,
} from '../src/server/mcp';
import { createAiPrereviewActions } from '../src/server/ai-prereview/index';
import { rdAiPrereviewRunsCollection } from '../src/server/ai-prereview/collections';
import { togglePreReviewItem } from '../src/server/ipd/checklist-service';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const agent = ['rd_ipd_agent'];
const reviews = ['node_1_13', 'node_2_17', 'node_3_22', 'node_4_17', 'node_5_24', 'node_6_15'];
const rounds = 'rd_ipd_formal_review_rounds';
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
  for (const def of [rdMcpAuditLogsCollection, rdCommentsCollection, bomHeaders, bomRows, cadFiles, ecns, parts, sapJobs,
    ...DRAFT_EBOM_COLLECTIONS, rdIpdIssuesCollection, rdIpdRequirementsCollection, rdIpdRisksCollection, ...TEST_MGMT_COLLECTIONS]) db.collection(def);
  const model = (name: string) => db.getCollection(name).model;
  for (const project of ['A', 'B']) {
    await model('rd_projects').create({
      work_item_id: project, name: '项目' + project, template_key: 'flow-a', source: 'native',
      planning_product_code: 'MAT-1', line_name: '甲线',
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
  return { db, model, call, rows: (table: string) => db._tables.get(table)! };
}

describe('IPD 节点 MCP', () => {
  it('limits review and event tools to their dedicated roles independently of deliverable access', async () => {
    const { call, model, rows } = await setup();
    const reviewEventTools = [
      'ipd_events_poll', 'ipd_event_ack', 'ipd_review_findings_submit',
      'ipd_prereview_checklist_toggle', 'ipd_node_attachment_read', 'ipd_node_comment_create', 'ipd_node_comments_list',
    ];
    for (const role of ['rd_member', 'rd_viewer', 'member']) {
      const visible = listVisibleMcpToolsForContext(actor([role])).map(t => t.name);
      for (const name of reviewEventTools) {
        expect(visible).not.toContain(name);
        await expect(call(name, {}, [role])).rejects.toMatchObject({ status: 403 });
      }
    }
    const evt = await model('rd_ipd_agent_events').create({
      ...node, event_type: 'deliverable_submitted', payload_json: {}, created_at: new Date(), acked_at: null,
    });
    for (const roles of [
      ['rd_line_owner'], ['rd_pmo'], ['rd_admin'], ['admin'], ['root'],
      ['rd_member', 'rd_line_owner'], ['rd_member', 'rd_pmo'], ['rd_member', 'rd_admin'],
    ]) {
      const visible = listVisibleMcpToolsForContext(actor(roles)).map(t => t.name);
      for (const name of reviewEventTools) expect(visible).toContain(name);
      expect(await call('ipd_events_poll', { project_id: 'A' }, roles)).toHaveProperty('items');
      expect(await call('ipd_event_ack', { event_id: evt.id, ack_summary: '已确认' }, roles))
        .toMatchObject({ event_id: evt.id, ack_summary: '已确认' });
      expect(await call('ipd_review_findings_submit', {
        ...node, run_id: 'run-' + roles.join('-'), verdict_suggestion: 'ready', summary_markdown: '复核', findings: [],
      }, roles)).toMatchObject({ project_id: 'A', node_key: 'start' });
    }
    expect(rows('rd_node_deliverables')).toHaveLength(0);
  });

  it.each(['rd_member', 'rd_line_owner', 'rd_pmo', 'rd_admin', 'admin', 'root'])(
    'uses the same deliverable statuses for authorized personal key %s', async role => {
      const { call, rows } = await setup();
      for (const status of ['pending', 'submitted', 'verified', 'blocked']) {
        const input = { ...draft, deliverable_name: status, status };
        expect(await call('ipd_deliverable_upsert', input, [role])).toMatchObject({ ...input, lock_version: 1 });
      }
      expect(rows('rd_ipd_agent_events')).toMatchObject([{
        ...node, event_type: 'deliverable_submitted', payload_json: { deliverable_name: 'submitted', lock_version: 1 },
      }]);
    },
  );

  it('defaults new documents to draft and preserves submitted status on a personal key content edit', async () => {
    const { call, rows } = await setup();
    const name = 'ipd_deliverable_upsert';
    const first = await call(name, { ...node, deliverable_name: draft.deliverable_name });
    expect(first.status).toBe('draft');
    await call(name, { ...draft, lock_version: 1, status: 'submitted' }, agent);
    expect(await call(name, { ...node, deliverable_id: first.deliverable_id, lock_version: 2, content_markdown: '新稿' }))
      .toMatchObject({ status: 'submitted', lock_version: 3, content_markdown: '新稿' });
    expect(rows('rd_node_deliverables')[0].status).toBe('submitted');
    expect(rows('rd_ipd_agent_events')).toMatchObject([{ event_type: 'deliverable_submitted', payload_json: { lock_version: 2 } }]);
  });

  it.each([
    { roles: ['rd_member'] }, { roles: ['rd_pmo'] }, { roles: ['rd_viewer', 'rd_member'] },
  ])('syncs submitted Markdown with verified shell roles $roles', async ({ roles }) => {
    const { db, rows, call } = await setup();
    const files = db.collection({ name: 'sw_attachments', fields:
      ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })) }).model;
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db as unknown as Database);
    const bindings = attachmentBindings(app);
    const policy = bindings.domains.get('rd_deliverables')!;
    const register = vi.fn(async (ctx, input) => {
      const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
      const granted = resolveGrantedRoles(activeRole, activeRoles, [...roles, 'admin'], isApiKey);
      expect(granted).toEqual(roles);
      const userId = ctx.state.currentUser.id;
      expect(await policy.canAccess({ source: 'session', action: 'register', userId, roles: granted }, input)).toBe(true);
      const id = randomUUID();
      await files.create({ id, filename: input.filename, entity_id: input.entityId, entity_type: input.entityType,
        domain: input.domain, visibility: input.visibility, deleted_at: null });
      return { ...input, id };
    });
    const remove = vi.fn();
    bindings.service = { register, delete: remove, list: vi.fn(), thumbnail: vi.fn(), get: vi.fn() };
    try {
      const name = 'ipd_deliverable_upsert';
      const input = { ...draft, status: 'submitted' };
      const first = await call(name, input, roles);
      const filename = '说明书.md';
      expect(first).toMatchObject({ status: 'submitted', lock_version: 1, attachments: [{ filename }] });
      const firstId = first.attachments[0].id;
      expect(rows('rd_node_deliverables')[0].active_attachment_ids).toEqual([firstId]);
      const second = await call(name, { ...input, lock_version: 1, content_markdown: '新稿' }, roles);
      const secondId = second.attachments[0].id;
      expect(secondId).not.toBe(firstId);
      expect(second).toMatchObject({ deliverable_id: first.deliverable_id, lock_version: 2, attachments: [{ filename }] });
      expect(rows('sw_attachments')).toMatchObject([firstId, secondId].map(id => ({
        id, filename, entity_id: String(first.deliverable_id), domain: 'rd_deliverables',
      })));
      expect(rows('rd_node_deliverables')).toMatchObject([{
        status: 'submitted', lock_version: 2, content_markdown: '新稿', active_attachment_ids: [secondId],
      }]);
      expect(remove).toHaveBeenCalledWith(register.mock.calls[1][0], { id: firstId });
      expect(rows('rd_ipd_agent_events')).toMatchObject([1, 2].map(lock_version => ({
        ...node, event_type: 'deliverable_submitted', payload_json: { deliverable_id: first.deliverable_id, lock_version },
      })));
    } finally {
      unregister();
    }
  });

  it('requires the latest human approvals for all preceding stages and for each finalized slot', async () => {
    const { call, model, rows } = await setup();
    for (const [index, key] of reviews.entries()) {
      const slot = { ...context, slot_key: 'C' + (index + 1) };
      const target = { ...draft, node_key: 'node_' + (index + 2) + '_1' };
      await model('rd_workflow_nodes').create({ project_work_item_id: 'A', node_key: target.node_key });
      await model(rounds).create({ project_id: 'B', node_key: key, status: 'passed', round_no: 1 });
      await model(rounds).create({ project_id: 'A', node_key: key, status: 'pending', round_no: 1 });
      const write = () => call('ipd_project_context_upsert', slot);
      const submit = () => call('ipd_deliverable_upsert', { ...target, status: 'submitted', lock_version: 1 }, agent);
      await call('ipd_deliverable_upsert', target);
      const error = { status: 409, message: '缺少上游评审正式签批：' + key };
      await expect(write()).rejects.toMatchObject(error);
      await expect(submit()).rejects.toMatchObject(error);
      expect(rows('rd_ipd_agent_events')).toHaveLength(index);
      await model(rounds).create({ project_id: 'A', node_key: key, status: 'passed', round_no: 2 });
      expect(await write()).toMatchObject({ version: 1 });
      expect(await submit()).toMatchObject({ status: 'submitted' });
    }
    await model(rounds).create({ project_id: 'A', node_key: reviews[0], status: 'returned', round_no: 3 });
    await expect(call('ipd_project_context_upsert', { ...context, slot_key: 'C6', version: 1 }))
      .rejects.toMatchObject({ status: 409, details: { missing: [reviews[0]] } });
  });

  it('routes findings once per run without granting approval', async () => {
    const { call, rows } = await setup();
    const submit = (run_id: string, severity: string) => call('ipd_review_findings_submit', {
      ...node, run_id, verdict_suggestion: 'ready', summary_markdown: '复核', findings: [{ severity }],
    }, agent);
    const blocked = await submit('one', 'P0');
    expect(blocked.status).toBe('returned_for_fix');
    expect((await submit('two', 'P1')).status).toBe('pending_ipmt_review');
    expect(await submit('one', 'P1')).toEqual(blocked);
    expect(rows('rd_ipd_review_findings').map(r => r.status)).toEqual(['returned_for_fix', 'pending_ipmt_review']);
    expect(rows(rounds)).toHaveLength(0);
  });

  it('checks project roles and separates charter and effective progress', async () => {
    const { call, model, rows } = await setup();
    const ref = { project_work_item_id: 'A', node_key: 'node_1_13' };
    await model('rd_workflow_nodes').create({ ...ref, stage_label: '概念', node_type: 'gate', status: 'done' });
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'crit_charter_04', sort_order: 4, criteria_prompt: '复核' });
    const patch = { projectId: 'A', nodeKey: 'next', expectedLockVersion: 1, isTailoredOut: true };
    await expect(call('ipd_node_update', patch)).rejects.toMatchObject({ status: 403 });
    await expect(call('ipd_node_update', { ...patch, projectId: 'B' }, ['rd_line_owner'])).rejects.toMatchObject({ status: 403 });
    expect((await call('ipd_node_update', patch, ['rd_line_owner'])).node.isTailoredOut).toBe(true);
    const detail = await call('ipd_project_detail', { projectId: 'A' });
    expect(detail.project).toMatchObject({ totalCompletionRate: 33, effectiveCompletionRate: 50 });
    expect(detail.nodes[2]).toMatchObject({ stageLabel: '立项', stageKey: 'charter' });
    const criteria = await call('ipd_review_criteria_get', { ...node, node_key: '1.13' });
    expect(criteria.items[0].criteria_prompt).toContain('跨境双轨');
    expect((await call('ipd_reviews_list', { projectId: 'A', stage: '立项' })).flows.items)
      .toMatchObject([{ nodeKey: 'node_1_13', stage: '立项' }]);
    rows('rd_projects')[0].project_members = [{ userId: '7', role: '项目经理' }];
    expect((await call('ipd_node_update', { ...patch, expectedLockVersion: 2, isTailoredOut: false })).node.isTailoredOut)
      .toBe(false);
  });

  it('keeps names out of risk responses and projects only scoped summaries', async () => {
    const { call, model } = await setup();
    const risk = { projectId: 'A', title: '延期', ownerRole: '采购工程师', verificationNode: 'node_2_17' };
    await expect(call('ipd_risk_upsert', { ...risk, owner: 'test' })).rejects.toMatchObject({ code: 'ZERO_PII_VIOLATION' });
    const saved = await call('ipd_risk_upsert', risk);
    expect(saved).toMatchObject({ ...risk, ownerUserId: '7' });
    expect(saved).not.toHaveProperty('owner');
    expect(saved).not.toHaveProperty('ownerName');
    const patch = { id: saved.id, lockVersion: 1, ownerRole: '项目经理', verificationNode: 'node_3_22' };
    expect(await call('ipd_risk_upsert', patch)).toMatchObject({ ...patch, lockVersion: 2 });
    const list = await call('ipd_risks_list', { projectId: 'A' });
    expect(list.items[0]).toMatchObject({ ...patch, lockVersion: 2 });
    expect(list.items[0]).not.toHaveProperty('ownerName');
    for (const project_id of ['A', 'B']) {
      await model('rd_ipd_requirements').create({
        project_id, req_code: 'req-' + project_id, title: '需求 ' + project_id, owner_name: '隐去', description: '隐去',
        external_work_item_id: project_id,
      });
    }
    await model('rd_ipd_risks').create({ project_id: 'B', title: '隐去', risk_code: 'R-B', external_work_item_id: 'B' });
    const pack = await call('ipd_node_task_pack_get', node, ['admin']);
    expect(pack.risks).toMatchObject([{ title: risk.title, verification_node: patch.verificationNode }]);
    expect(pack.requirements).toMatchObject([{ req_code: 'req-A', title: '需求 A' }]);
    expect(JSON.stringify([pack.risks, pack.requirements])).not.toMatch(/隐去|owner|description/);
  });

  it('matches normalized slots and exposes only active shell attachments', async () => {
    const { db, call, rows } = await setup();
    rows('rd_workflow_nodes')[0].raw_json = { deliverables: ['说明 书', '说明书'], dv: [{ n: '说明　书' }] };
    const saved = await call('ipd_deliverable_upsert', draft);
    const id = '00000000-0000-4000-8000-000000000001';
    Object.assign(rows('rd_node_deliverables')[0], { active_attachment_ids: [id], artifact_url: '/private/report' });
    const files = db.collection({ name: 'sw_attachments', fields:
      ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at', 'storage_path']
        .map(name => ({ name, type: 'string' })) }).model;
    for (const file of [id, '00000000-0000-4000-8000-000000000002']) {
      await files.create({ id: file, entity_id: String(saved.deliverable_id), filename: '报告.pdf', entity_type: 'node_deliverable',
        visibility: 'domain', domain: 'rd_deliverables', deleted_at: null, storage_path: '/private/report' });
    }
    const list = await call('ipd_deliverables_list', node);
    expect(list).toMatchObject({ total: 1, items: [{ attachments: [{ id, download_path: '/api/workbenchShell:attachmentsGet?id=' + id }] }] });
    expect(JSON.stringify(list)).not.toContain('/private/');
    expect((await call('ipd_node_task_pack_get', node)).deliverables).toEqual(list.items);
  });

  it.each(['1.13', '4.10.2'])('uses the same node for %s and its canonical key across the agent tools', async number => {
    const { call, model } = await setup();
    const node_key = 'node_' + number.replaceAll('.', '_');
    const ref = { project_work_item_id: 'A', node_key };
    await model('rd_workflow_nodes').create(ref);
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'check', title: '核验', sort_order: 1 });
    const input = { project_id: 'A', node_key: number };
    for (const key of reviews.slice(0, Number(number[0]) - 1)) {
      await model(rounds).create({ project_id: 'A', node_key: key, round_no: 1, status: 'passed' });
    }
    await call('ipd_node_skill_upsert', { ...skill, node_key: number }, ['rd_pmo']);
    expect(await call('ipd_node_skills_list', { node_key: number })).toMatchObject({ items: [{ node_key }] });
    const doc = await call('ipd_deliverable_upsert', { ...draft, ...input, status: 'submitted' }, agent);
    expect(doc.node_key).toBe(node_key);
    expect(await call('ipd_deliverables_list', input)).toMatchObject({ items: [doc] });
    expect(await call('ipd_review_criteria_get', input)).toMatchObject({ items: [{ title: '核验' }] });
    expect(await call('ipd_node_task_pack_get', input)).toMatchObject({
      node_key, deliverables: [doc], node_skills: [{ node_key }], review_criteria: [{ title: '核验' }],
    });
    const review = { ...input, run_id: 'run', verdict_suggestion: 'ready', summary_markdown: '完成', findings: [] };
    const saved = await call('ipd_review_findings_submit', review, agent);
    expect(saved.node_key).toBe(node_key);
    expect(await call('ipd_review_findings_submit', { ...review, node_key }, agent)).toEqual(saved);
    await call('ipd_deliverable_upsert', { ...draft, status: 'submitted' }, agent);
    expect(await call('ipd_events_poll', input, agent)).toMatchObject({ items: [{ node_key }] });
    await expect(call('ipd_node_task_pack_get', { ...input, node_key: '1.13x' }))
      .rejects.toMatchObject({ status: 404, code: 'NODE_NOT_FOUND' });
  });

  it('updates numeric and bigint document ids without changing their project, node or name', async () => {
    const { call, rows } = await setup();
    const name = 'ipd_deliverable_upsert';
    const saved = await call(name, draft);
    const update = { ...node, deliverable_id: String(saved.deliverable_id), lock_version: 1, content_markdown: '修订' };
    expect(await call(name, update)).toMatchObject({ ...saved, content_markdown: '修订', lock_version: 2 });
    await expect(call(name, update)).rejects.toMatchObject({ status: 409 });
    const large = '9007199254740993';
    rows('rd_node_deliverables')[0].id = large;
    await expect(call(name, { ...update, deliverable_id: '9007199254740992', lock_version: 2 }))
      .rejects.toMatchObject({ status: 404, code: 'DELIVERABLE_NOT_FOUND' });
    expect(await call(name, { ...update, deliverable_id: large, lock_version: 2 }))
      .toMatchObject({ deliverable_id: large, lock_version: 3, deliverable_name: draft.deliverable_name });
    await expect(call(name, { ...update, deliverable_id: '9223372036854775808' }))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_INPUT' });
    expect(rows('rd_node_deliverables')).toHaveLength(1);
  });

  it('increments an omitted context version under lock and detects stale writes', async () => {
    const { call, rows, model } = await setup();
    const name = 'ipd_project_context_upsert';
    const first = await call(name, context);
    expect(first.version).toBe(1);
    const patch = { ...context, content_markdown: '新范围' };
    expect(await call(name, patch)).toMatchObject({ ...patch, id: first.id, version: 2 });
    for (const version of [0, 1]) {
      await expect(call(name, { ...context, version })).rejects.toMatchObject({ status: 409 });
    }
    const update = vi.spyOn(model('rd_ipd_project_contexts'), 'update').mockResolvedValueOnce([0]);
    await expect(call(name, context)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(update.mock.calls[0][1]).toMatchObject({
      where: { id: first.id, project_id: 'A', slot_key: 'scope', version: 2 }, transaction: expect.anything(),
    });
    expect(rows('rd_ipd_project_contexts')).toMatchObject([{ ...patch, version: 2 }]);
  });

  it('paginates ECNs after membership filtering for both names with no selectors', async () => {
    const { call, model } = await setup();
    for (let i = 1; i <= 21; i++) {
      await model('rd_plm_ecns').create({ ecn_no: 'E' + i, feishu_proj_id: 'A', title: '修订' });
    }
    await model('rd_plm_ecns').create({ ecn_no: 'hidden', feishu_proj_id: 'B', title: '其他项目' });
    await model('rd_plm_ecns').create({ ecn_no: 'unassigned', title: '未分配' });
    const page = await call('eng_ecn_list', {});
    expect(page).toMatchObject({ page: 1, limit: 20, total: 21 });
    expect(page.items.map((e: { ecn_no: string }) => e.ecn_no)).toEqual(Array.from({ length: 20 }, (_, i) => 'E' + (21 - i)));
    expect(await call('rd_eng_ecn_list', {})).toEqual(page);
    expect(await call('eng_ecn_list', { page: 2 })).toMatchObject({ total: 21, items: [{ ecn_no: 'E1' }] });
    expect(await call('eng_ecn_list', { limit: 1 }, ['admin'])).toMatchObject({ total: 23, items: [{ ecn_no: 'unassigned' }] });
    await expect(call('eng_ecn_list', { project_id: 'A', product_code: 'MAT-1' })).rejects.toMatchObject({ status: 400 });
  });

  it('records one independent review per run without changing the document, human decision or checklist', async () => {
    const { call, rows, model } = await setup();
    await call('ipd_deliverable_upsert', draft);
    const where = { project_work_item_id: 'A', node_key: 'start' };
    await model('rd_workflow_nodes').update({ status: 'done', lock_version: 9 }, { where });
    await model('rd_prereview_checklists').update({
      is_veto: true, is_checked: true, verdict: 'pass', criteria_prompt: '复核用例',
    }, { where });
    const criteria = await call('ipd_review_criteria_get', node);
    expect(criteria.items).toMatchObject([{ criterion_id: expect.any(Number), title: 'Astart',
      criterion_type: 'veto', criteria_prompt: '复核用例', is_checked: true, verdict: 'pass' }]);
    const before = structuredClone([rows('rd_node_deliverables'), rows('rd_workflow_nodes'), rows('rd_prereview_checklists')]);
    const input = { ...node, run_id: 'run-1', verdict_suggestion: 'veto_blocked', summary_markdown: '需复核',
      findings: [{ criterion_id: criteria.items[0].criterion_id, reason: '缺少记录' }] };
    const name = 'ipd_review_findings_submit';
    const saved = await call(name, input, agent);
    expect(saved).toMatchObject(input);
    expect(await call(name, { ...input, summary_markdown: '重放' }, agent)).toEqual(saved);
    expect(rows('rd_ipd_review_findings')).toHaveLength(1);
    await expect(call(name, { ...input, content_markdown: '改写' }, agent)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(call(name, { ...input, status: 'blocked' }, agent)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(call(name, { ...input, project_id: 'B' }, agent)).rejects.toMatchObject({ status: 403 });
    await expect(call(name, input, ['readonly'])).rejects.toMatchObject({ code: 'FORBIDDEN_WRITE_ROLE' });
    expect(rows('rd_node_deliverables')[0].content_markdown).toBe(before[0][0].content_markdown);
    expect(rows('rd_workflow_nodes')[0].status).toBe(before[1][0].status);
    expect([rows('rd_node_deliverables'), rows('rd_workflow_nodes'), rows('rd_prereview_checklists')]).toEqual(before);
  });

  it('polls pending events in order, scopes both operations and preserves the first acknowledgement', async () => {
    const { call, model, rows } = await setup();
    const poll = 'ipd_events_poll';
    const ack = 'ipd_event_ack';
    await call('ipd_deliverable_upsert', { ...draft, status: 'submitted' }, agent);
    for (const project_id of ['B', 'A', 'A']) {
      await model('rd_ipd_agent_events').create({ ...node, project_id, event_type: 'gate_decided',
        payload_json: { decision: 'approve' }, created_at: new Date(), acked_at: null });
    }
    const [first, foreign, second, third] = rows('rd_ipd_agent_events');
    const page = await call(poll, { limit: 1 }, agent);
    expect(page).toMatchObject({ items: [{ event_id: first.id }], next_cursor: first.id });
    expect(await call(poll, { since_cursor: page.next_cursor }, agent)).toMatchObject({
      items: [{ event_id: second.id }, { event_id: third.id }], next_cursor: third.id,
    });
    expect(await call(poll, { event_types: ['gate_decided'], project_id: 'A' }, ['admin', ...agent]))
      .toMatchObject({ items: [{ event_id: second.id }, { event_id: third.id }] });
    await expect(call(poll, { project_id: 'B' }, agent)).rejects.toMatchObject({ status: 403 });
    await expect(call(ack, { event_id: foreign.id }, agent)).rejects.toMatchObject({ status: 403 });
    const saved = await call(ack, { event_id: second.id, ack_summary: '已处理' }, agent);
    expect(saved).toMatchObject({ ack_summary: '已处理', acked_at: expect.any(Date) });
    expect(await call(ack, { event_id: second.id, ack_summary: '重放' }, agent)).toEqual(saved);
    expect((await call(poll, { event_types: ['gate_decided'] }, agent)).items).toMatchObject([{ event_id: third.id }]);
    expect(await call(poll, { since_cursor: third.id }, agent)).toEqual({ next_cursor: third.id, items: [] });
  });

  it('selects only authorized material fields, even if the storage driver returns extra prices', async () => {
    const { db, call } = await setup();
    const query = vi.spyOn(db.sequelize, 'query').mockResolvedValue([[{
      sap_code: 'MAT-1', name: '组件', spec: '标准', lifecycle: '已发布', stagnant: true, lead_time: '3 周',
      unit_cost: 99, purchase_price: 88, floor_price: 77, plant_summary_json: [{ plant: 'P1', total_stock_qty: 2, unit_cost: 99 }],
    }], {}]);
    const args = { query: '组件', material_codes: ['MAT-1'], only_stagnant: true, limit: 1 };
    const result = await call('eng_materials_search', args);
    expect(query).toHaveBeenCalledWith(expect.not.stringContaining('i.unit_cost'),
      { bind: [['MAT-1'], '组件', true, 1] });
    expect(result.items).toMatchObject([{ material_code: 'MAT-1', is_stagnant: true, lead_time: '3 周',
      plants: [{ plant: 'P1', total_stock_qty: 2 }] }]);
    expect(JSON.stringify(result)).not.toMatch(/price|cost|99|88|77/);
    expect((await call('eng_materials_search', args, ['admin'])).items[0].unit_cost).toBe(99);
  });

  it('keeps both SAP BOM tools in plant 1101 without borrowing J from 1102', async () => {
    const { model, call } = await setup();
    for (const [material, plant, child_material] of [['F', '1101', 'J'], ['J', '1102', 'S']]) {
      const bom_key = material + '|' + plant;
      await model('rd_plm_bom_headers').create({ bom_key, material, plant });
      await model('rd_plm_bom_rows').create({ data_source: 'sap_live', plant, bom_key,
        parent_material: material, child_material, qty: material === 'J' ? 17 : 1, unit: 'EA' });
    }
    const sap = { parent_material_code: 'F', bom_mode: 'sap' };
    for (const args of [sap, { ...sap, plant: '1101' }]) {
      expect((await call('eng_bom_get', args)).rows).toMatchObject([{ material_code: 'F' }, { material_code: 'J' }]);
    }
    await expect(call('eng_bom_get', { ...sap, plant: '1102' })).rejects.toMatchObject({ code: 'BOM_NOT_FOUND' });
    expect((await call('plm_ebom_query', { productId: 'F', plant: '1101' })).rows)
      .toMatchObject([{ sap: 'F' }, { sap: 'J' }]);
  });

  it('expands SAP levels and compares only accessible drafts with the same product', async () => {
    const { model, call } = await setup();
    for (const project_id of ['A', 'B']) {
      const header = await model('rd_plm_draft_boms').create({
        project_id, planning_model_code: 'MAT-1', draft_code: 'D-' + project_id,
      });
      await model('rd_plm_draft_bom_rows').create({
        draft_bom_id: header.toJSON().id, sap_code: 'MAT-2', qty: 4, unit: 'EA',
      });
    }
    for (const [material, child] of [['MAT-1', 'MAT-2'], ['MAT-2', 'MAT-3']]) {
      await model('rd_plm_bom_headers').create({ bom_key: material, material, plant: 'P1' });
      await model('rd_plm_bom_rows').create({ data_source: 'sap_live', bom_key: material,
        parent_material: material, child_material: child, qty: 2, unit: 'EA' });
    }
    const name = 'eng_bom_get';
    expect(await call(name, { project_id: 'A', bom_mode: 'draft' })).toMatchObject({
      items: [{ draft_code: 'D-A', rows: [{ material_code: 'MAT-2', qty: 4 }] }],
    });
    expect(await call(name, { parent_material_code: 'MAT-1', bom_mode: 'sap' })).toMatchObject({
      rows: [{ level: 0 }, { level: 1 }, { level: 2, material_code: 'MAT-3' }],
    });
    expect(await call(name, { product_code: 'MAT-1', bom_mode: 'diff' })).toMatchObject({
      total: 1, items: [{ differences: [{ change: 'modified', draft_qty: 4, sap_qty: 2 }, { change: 'removed' }] }],
    });
    await expect(call(name, { project_id: 'B', bom_mode: 'sap' })).rejects.toMatchObject({ status: 403 });
    await expect(call(name, { parent_material_code: 'MAT-MISSING-404', bom_mode: 'sap' })).rejects.toMatchObject({
      name: 'McpServiceError',
      status: 404,
      code: 'BOM_NOT_FOUND',
    });
    await expect(call(name, { product_code: 'MAT-1', bom_mode: 'draft' }, ['readonly']))
      .rejects.toMatchObject({ code: 'FORBIDDEN_DOMAIN_ROLE' });
  });

  it('records both ECN submit paths transactionally and filters by project, product and status', async () => {
    const { db, call, rows, model } = await setup();
    const database = db as unknown as Database;
    const author = { name: '测试成员', userId: '7' };
    const input = { title: '修正规格', tool: '工程', switchMode: '同步', feishuProjId: 'A',
      changes: [{ sap: 'MAT-1', op: '升版', desc: '修正', fromRev: 'A', toRev: 'B' }] };
    const saved = await createEcn(database, { ...input, submitImmediately: false }, author);
    expect(rows('rd_ipd_agent_events')).toHaveLength(0);
    await transitionEcn(database, saved.id, 'submit', author);
    await createEcn(database, { ...input, feishuProjId: 'B' }, author);
    expect(rows('rd_ipd_agent_events')).toMatchObject([
      { project_id: 'A', event_type: 'ecn_submitted', payload_json: { ecn_no: saved.id } },
      { project_id: 'B', event_type: 'ecn_submitted' },
    ]);
    const name = 'eng_ecn_list';
    const result = await call(name, { project_id: 'A' });
    expect(result.items).toMatchObject([{ ecn_no: saved.id, reason: input.title, status: '评审中',
      changes: [{ before: 'A', after: 'B' }], signoffs: expect.any(Array) }]);
    expect(await call(name, { product_code: 'MAT-1', status: '评审中' })).toEqual(result);
    expect((await call(name, { project_id: 'A', status: '草稿' })).items).toEqual([]);
    await expect(call(name, { project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    vi.spyOn(model('rd_ipd_agent_events'), 'create').mockRejectedValueOnce(new Error('event failure'));
    await expect(createEcn(database, input, author)).rejects.toThrow('event failure');
    expect(rows('rd_plm_ecns')).toHaveLength(2);
  });

  it('keeps failed and pending runs out of MCP coverage while preserving links', async () => {
    const { model, call } = await setup();
    const project_id = 'A';
    const report = () => call('ipd_rtm_and_complaints_get', { project_id });
    const plan = await model('rd_test_plans').create({ project_id, plan_code: 'TP' });
    for (const code of ['R1', 'R2', 'R3']) {
      await model('rd_ipd_requirements').create({ project_id, req_code: code, external_work_item_id: code });
      if (code === 'R3') continue;
      const tc = await model('rd_test_cases').create({ case_code: code, linked_req_ids: [code] });
      await model('rd_test_plan_runs').create({ case_id: tc.id, plan_id: plan.id, result: 'fail' });
    }
    expect(await report()).toMatchObject({
      coverage_rate: 0, linked_rate: 66.7, total_requirements: 3, linked_count: 2, covered_count: 0,
      rtm: [{ status: 'failed' }, { status: 'failed' }, { status: 'uncovered' }], uncovered: [{ code: 'R3' }],
    });
    const extra = await model('rd_test_cases').create({ case_code: 'T3', linked_req_ids: ['R3'] });
    expect((await report()).rtm[2].status).toBe('untested');
    await model('rd_test_plan_runs').create({ case_id: extra.id, plan_id: plan.id, result: 'retest_needed' });
    const pending = await report();
    expect(pending.rtm[2]).toMatchObject({ latest_result: 'retest_needed', status: 'pending_retest' });
    expect(pending).toMatchObject({ linked_count: 3, covered_count: 0, coverage_rate: 0, uncovered: [] });
  });

  it('counts legacy runs as round one and excludes deleted cases and previous rounds', async () => {
    const { model, call } = await setup();
    const project_id = 'A';
    await model('rd_ipd_requirements').create({ project_id, req_code: 'R1', external_work_item_id: 'R1' });
    const plan = await model('rd_test_plans').create({ project_id, plan_code: 'TP', current_round: undefined });
    const tc = await model('rd_test_cases').create({ case_code: 'T1', linked_req_ids: ['R1'], deleted_at: null });
    await model('rd_test_cases').create({ case_code: 'T2', linked_req_ids: ['R1'], deleted_at: new Date() });
    await model('rd_test_plan_runs').create({ case_id: tc.id, plan_id: plan.id, result: 'pass', round_no: undefined });
    const report = () => call('ipd_rtm_and_complaints_get', { project_id });
    expect(await report()).toMatchObject({ coverage_rate: 100, rtm: [{ case_count: 1, status: 'covered' }] });
    await model('rd_test_plans').update({ current_round: 2 }, { where: { id: plan.id } });
    expect(await report()).toMatchObject({ coverage_rate: 0, rtm: [{ case_count: 1, status: 'untested' }] });
  });

  it('reports zero-case requirements and same-line corrective actions within the viewer scope', async () => {
    const { call, model } = await setup();
    for (const req_code of ['R1', 'R2']) {
      await model('rd_ipd_requirements').create({
        project_id: 'A', req_code, title: req_code, external_work_item_id: req_code,
      });
    }
    await model('rd_test_cases').create({ case_code: 'T1', linked_req_ids: ['R1'] });
    for (const [project_id, product_line] of [['A', '甲线'], ['B', '甲线'], ['A', '乙线']]) {
      await model('rd_ipd_issues').create({ project_id, product_line, source_type: 'customer_complaint',
        external_work_item_id: project_id + product_line,
        issue_code: project_id + product_line, root_cause: '尺寸偏差', corrective_action: '校准', customer_alias: '内部' });
    }
    const name = 'ipd_rtm_and_complaints_get';
    const result = await call(name, { project_id: 'A', keyword: '尺寸' });
    expect(result).toMatchObject({ coverage_rate: 0, linked_rate: 50, linked_count: 1, covered_count: 0,
      rtm: [{ code: 'R1', status: 'untested' }, { code: 'R2', status: 'uncovered' }], uncovered: [{ code: 'R2' }],
      complaints: [{ issue_code: 'A甲线', root_cause: '尺寸偏差', corrective_action: '校准' }] });
    expect(result.complaints[0]).not.toHaveProperty('customer_alias');
    expect((await call(name, { project_id: 'A', keyword: '其他' })).complaints).toEqual([]);
    await expect(call(name, { project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    await expect(call(name, { project_id: 'A', product_line: '乙线' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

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
    const submitted = await call('ipd_deliverable_upsert', submit, agent);
    expect(submitted).toMatchObject({ ...submit, lock_version: 2, content_markdown: '初稿', ai_draft_meta: { revision: 2 } });
    await expect(call('ipd_deliverable_upsert', submit, agent)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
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
    await expect(call('ipd_deliverable_upsert', { ...draft, status: 'submitted' }, agent)).rejects.toThrow('audit failed');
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
      lock_version: 1, status: 'submitted' }, agent)).rejects.toMatchObject({ status: 404 });
    vi.spyOn(model('rd_node_deliverables'), 'update').mockResolvedValueOnce([0]);
    await expect(call('ipd_deliverable_upsert', { ...draft, lock_version: 1, status: 'submitted' }, agent))
      .rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(rows('rd_ipd_agent_events')).toHaveLength(0);
  });

  it('syncs ipd_review_findings_submit into aiPrereviewHistoryList and aiPrereviewBriefGet without single-tilde strikethrough', async () => {
    const { db, call, model, rows } = await setup();
    db.collection(rdAiPrereviewRunsCollection);
    db.collection({ name: 'rolesUsers', fields: [{ name: 'userId', type: 'bigInt' }, { name: 'roleName', type: 'string' }] });
    const ref = { project_work_item_id: 'A', node_key: 'node_3_10' };
    await model('rd_workflow_nodes').create(ref);
    await model('rolesUsers').create({ userId: 7, roleName: 'rd_member' });

    const input = {
      project_id: 'A',
      node_key: '3.10',
      run_id: 'run-sync-01',
      verdict_suggestion: 'veto_blocked',
      summary_markdown: '实测温升 85~105C，超出 ~95C 限值，建议先闭环热设计风险。',
      findings: [
        {
          severity: 'S0',
          domain: '热设计',
          title: '功放芯片结温 85~105C 偏高',
          quantitative_evidence: '满载 60min 温升 ~105C',
          remediation: '增加铜箔面积并补测热成像',
        },
      ],
    };

    const saved = await call('ipd_review_findings_submit', input, agent);
    expect(saved.node_key).toBe('node_3_10');
    expect(rows('rd_ai_prereview_runs')).toHaveLength(1);

    // Idempotent replay must not duplicate rd_ai_prereview_runs
    await call('ipd_review_findings_submit', input, agent);
    expect(rows('rd_ai_prereview_runs')).toHaveLength(1);

    const actions = createAiPrereviewActions(db as unknown as Database);
    const historyCtx: any = {
      db,
      state: { currentUser: { id: 7 } },
      action: { params: { project_code: 'A', limit: '20' } },
      request: { query: { project_code: 'A', limit: '20' }, body: {} },
      query: { project_code: 'A', limit: '20' },
      status: 200,
      body: null,
    };
    await actions.aiPrereviewHistoryList(historyCtx, async () => {});
    expect(historyCtx.status).toBe(200);
    const historyRows = historyCtx.body.data.rows;
    expect(historyRows).toHaveLength(1);
    expect(historyRows[0]).toMatchObject({
      project_code: 'A',
      stage_code: 'node_3_10',
      run_mode: 'ai_assisted',
      overall_verdict: 'veto_blocked',
      veto_fail_count: 1,
    });
    expect(historyRows[0].findings_json[0].title).toContain('功放芯片结温 85～105C 偏高');
    expect(historyRows[0].brief_markdown).toContain('实测温升 85～105C');
    expect(historyRows[0].brief_markdown).not.toMatch(/(?<!~)~(?!~)/);

    const briefCtx: any = {
      db,
      state: { currentUser: { id: 7 } },
      action: { params: { run_id: String(historyRows[0].id), project_code: 'A' } },
      request: { query: { run_id: String(historyRows[0].id), project_code: 'A' }, body: {} },
      query: { run_id: String(historyRows[0].id), project_code: 'A' },
      status: 200,
      body: null,
    };
    await actions.aiPrereviewBriefGet(briefCtx, async () => {});
    expect(briefCtx.status).toBe(200);
    expect(briefCtx.body.data.briefMarkdown).toContain('AI 预审结论摘要');
    expect(briefCtx.body.data.briefMarkdown).toContain('85～105C');
    expect(briefCtx.body.data.briefMarkdown).not.toMatch(/(?<!~)~(?!~)/);
    expect(briefCtx.body.data.snapshotStatus).toBe('persisted');
  });

  it('prechecks passed regular criteria in single and batch mode with MCP audit and without touching formal review', async () => {
    const { call, model, rows } = await setup();
    const ref = { project_work_item_id: 'A', node_key: 'start' };
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'reg_1', title: '常规项1', is_veto: false, sort_order: 2 });
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'reg_2', title: '常规项2', is_veto: false, sort_order: 3 });
    await call('ipd_review_findings_submit', {
      ...node, run_id: 'run-pass-1', verdict_suggestion: 'ready', summary_markdown: '本轮常规要素全部通过预审',
      findings: [
        { item_key: 'start', status: 'pass' },
        { item_key: 'reg_1', verdict: 'pass' },
        { item_key: 'reg_2', passed: true },
      ],
    }, agent);

    const single = await call('ipd_prereview_checklist_toggle', {
      ...node, run_id: 'run-pass-1', item_key: 'start', status: 'pass', note: '预审通过自动预勾',
    }, agent);
    expect(single).toMatchObject({
      project_id: 'A', node_key: 'start', run_id: 'run-pass-1', updated_count: 1, node_lock_version: 2,
      items: [{ item_key: 'start', verdict: 'pass', is_checked: true, checked_by_role: 'mcp_prereview', evidence_note: '预审通过自动预勾', replayed: false }],
    });

    const batch = await call('ipd_prereview_checklist_toggle', {
      ...node, run_id: 'run-pass-1',
      items: [
        { item_key: 'reg_1', status: 'pass', note: '批量1' },
        { item_key: 'reg_2', status: 'pass', note: '批量2' },
      ],
    }, ['rd_pmo']);
    expect(batch).toMatchObject({
      project_id: 'A', node_key: 'start', updated_count: 2, node_lock_version: 3,
      items: [
        { item_key: 'reg_1', verdict: 'pass', is_checked: true, checked_by_role: 'mcp_prereview', replayed: false },
        { item_key: 'reg_2', verdict: 'pass', is_checked: true, checked_by_role: 'mcp_prereview', replayed: false },
      ],
    });

    // Idempotent replay on MCP-prechecked item succeeds without duplicating mutations
    const replay = await call('ipd_prereview_checklist_toggle', {
      ...node, item_key: 'reg_1', status: 'pass', note: '批量1',
    }, agent);
    expect(replay).toMatchObject({ updated_count: 0, node_lock_version: 3, items: [{ item_key: 'reg_1', replayed: true }] });

    expect(rows('rd_node_audit_logs')).toHaveLength(3);
    expect(rows('rd_node_audit_logs').every(r => r.source_channel === 'mcp' && r.action === 'checklist_toggled')).toBe(true);
    expect(rows(rounds)).toHaveLength(0);
  });

  it('hard-rejects any veto item mutation via MCP with 403 for every role including admin and root', async () => {
    const { call, model, rows } = await setup();
    const ref = { project_work_item_id: 'A', node_key: 'start' };
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'veto_1', title: '一票否决项', is_veto: true, sort_order: 2 });
    await call('ipd_review_findings_submit', {
      ...node, run_id: 'run-veto-1', verdict_suggestion: 'ready', summary_markdown: '预审记录',
      findings: [{ item_key: 'veto_1', status: 'pass' }],
    }, agent);

    const before = structuredClone(rows('rd_prereview_checklists'));
    for (const roles of [agent, ['rd_line_owner'], ['rd_pmo'], ['rd_admin'], ['admin'], ['root']]) {
      for (const attempt of [
        { item_key: 'veto_1', status: 'pass' },
        { item_key: 'veto_1', status: 'pass', is_veto: false, criterion_type: 'review' },
        { item_key: 'veto_1', status: 'pending', is_checked: false },
        { item_key: 'veto_1', status: 'na' },
        { item_key: 'veto_1', status: 'fail' },
      ]) {
        await expect(call('ipd_prereview_checklist_toggle', { ...node, ...attempt }, roles))
          .rejects.toMatchObject({ status: 403, code: 'VETO_ITEM_FORBIDDEN' });
      }
    }
    expect(rows('rd_prereview_checklists')).toEqual(before);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });

  it('atomically rejects mixed batches with zero partial writes when any item is disallowed', async () => {
    const { call, model, rows } = await setup();
    const ref = { project_work_item_id: 'A', node_key: 'start' };
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'reg_ok', title: '常规通过', is_veto: false, sort_order: 2 });
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'veto_bad', title: '否决项', is_veto: true, sort_order: 3 });
    await model('rd_prereview_checklists').create({ ...ref, item_key: 'reg_fail', title: '预审未过', is_veto: false, sort_order: 4 });
    await model('rd_prereview_checklists').create({
      ...ref, item_key: 'reg_human', title: '人工已判', is_veto: false, sort_order: 5,
      verdict: 'fail', is_checked: false, checked_by_role: 'PMO', checked_by_user_id: '8', checked_at: new Date(),
    });
    await call('ipd_review_findings_submit', {
      ...node, run_id: 'run-mix-1', verdict_suggestion: 'conditional_pass', summary_markdown: '部分通过',
      findings: [
        { item_key: 'reg_ok', status: 'pass' },
        { item_key: 'reg_fail', severity: 'P1', status: 'fail', reason: '证据不足' },
      ],
    }, agent);

    const beforeChecklist = structuredClone(rows('rd_prereview_checklists'));
    const beforeNodes = structuredClone(rows('rd_workflow_nodes'));

    await expect(call('ipd_prereview_checklist_toggle', {
      ...node, items: [{ item_key: 'reg_ok', status: 'pass' }, { item_key: 'veto_bad', status: 'pass' }],
    }, ['admin'])).rejects.toMatchObject({ status: 403, code: 'VETO_ITEM_FORBIDDEN' });

    await expect(call('ipd_prereview_checklist_toggle', {
      ...node, items: [{ item_key: 'reg_ok', status: 'pass' }, { item_key: 'unknown_key', status: 'pass' }],
    }, agent)).rejects.toMatchObject({ status: 404, code: 'CHECKLIST_ITEM_NOT_FOUND' });

    await expect(call('ipd_prereview_checklist_toggle', {
      ...node, items: [{ item_key: 'reg_ok', status: 'pass' }, { item_key: 'reg_fail', status: 'pass' }],
    }, agent)).rejects.toMatchObject({ status: 409, code: 'PREREVIEW_NOT_PASSED' });

    await expect(call('ipd_prereview_checklist_toggle', {
      ...node, items: [{ item_key: 'reg_ok', status: 'pass' }, { item_key: 'reg_human', status: 'pass' }],
    }, agent)).rejects.toMatchObject({ status: 409, code: 'HUMAN_DECISION_PROTECTED' });

    expect(rows('rd_prereview_checklists')).toEqual(beforeChecklist);
    expect(rows('rd_workflow_nodes')).toEqual(beforeNodes);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });

  it('protects human web edits and prevents MCP replay from overwriting or reversing human decisions', async () => {
    const { db, call, rows } = await setup();
    await call('ipd_review_findings_submit', {
      ...node, run_id: 'run-human-1', verdict_suggestion: 'ready', summary_markdown: '预审通过', findings: [],
    }, agent);

    // Step 1: MCP prechecks regular item
    await call('ipd_prereview_checklist_toggle', { ...node, item_key: 'start', status: 'pass' }, agent);
    expect(rows('rd_prereview_checklists').find(r => r.project_work_item_id === 'A' && r.item_key === 'start'))
      .toMatchObject({ verdict: 'pass', is_checked: true, checked_by_role: 'mcp_prereview' });

    // Step 2: Human unchecks / changes it in web UI
    await togglePreReviewItem(
      db as unknown as Database,
      { projectId: 'A', nodeKey: 'start', itemKey: 'start', isChecked: false, verdict: 'pending', evidenceNote: '人工退回待核' },
      { userId: '7', role: 'PMO', authorizedRoles: ['PMO'] },
    );
    const afterHuman = structuredClone(
      rows('rd_prereview_checklists').find(r => r.project_work_item_id === 'A' && r.item_key === 'start'),
    );
    expect(afterHuman).toMatchObject({ verdict: 'pending', is_checked: false, checked_by_role: 'PMO' });

    // Step 3: MCP replay MUST NOT overwrite or reverse human decision
    await expect(call('ipd_prereview_checklist_toggle', { ...node, item_key: 'start', status: 'pass' }, ['admin']))
      .rejects.toMatchObject({ status: 409, code: 'HUMAN_DECISION_PROTECTED' });
    expect(rows('rd_prereview_checklists').find(r => r.project_work_item_id === 'A' && r.item_key === 'start'))
      .toEqual(afterHuman);
  });

  it('rejects project/node mismatch, unknown criterion type, unpassed or stale prereview, and non-pass status', async () => {
    const { call, model, rows } = await setup();
    const ref = { project_work_item_id: 'A', node_key: 'start' };

    // No prereview record yet
    await expect(call('ipd_prereview_checklist_toggle', { ...node, item_key: 'start', status: 'pass' }, agent))
      .rejects.toMatchObject({ status: 409, code: 'PREREVIEW_REQUIRED' });

    // Foreign project B forbidden for scoped agent
    await expect(call('ipd_prereview_checklist_toggle', { project_id: 'B', node_key: 'start', item_key: 'start', status: 'pass' }, agent))
      .rejects.toMatchObject({ status: 403 });

    // Mismatched node (item_key 'next' does not belong to node 'start')
    await expect(call('ipd_prereview_checklist_toggle', { ...node, item_key: 'next', status: 'pass' }, agent))
      .rejects.toMatchObject({ status: 404, code: 'CHECKLIST_ITEM_NOT_FOUND' });

    // Unknown criterion type (is_veto is null)
    const unknownRow = await model('rd_prereview_checklists').create({ ...ref, item_key: 'mystery', title: '未知类型', sort_order: 2 });
    const rawUnknown = rows('rd_prereview_checklists').find(r => r.id === unknownRow.id)!;
    rawUnknown.is_veto = null;
    await expect(call('ipd_prereview_checklist_toggle', { ...node, item_key: 'mystery', status: 'pass', is_veto: false }, agent))
      .rejects.toMatchObject({ status: 409, code: 'CRITERION_TYPE_UNKNOWN' });

    // Non-pass status rejected
    for (const bad of [{ status: 'fail' }, { status: 'pending' }, { status: 'na' }, { status: 'pass', is_checked: false }]) {
      await expect(call('ipd_prereview_checklist_toggle', { ...node, item_key: 'start', ...bad }, agent))
        .rejects.toMatchObject({ status: 400, code: 'INVALID_CHECKLIST_STATUS' });
    }

    // Veto-blocked prereview rejected
    const t1 = new Date(Date.now() - 10_000);
    await model('rd_ipd_review_findings').create({
      ...node, run_id: 'run-blocked', status: 'returned_for_fix', verdict_suggestion: 'veto_blocked',
      summary_markdown: '存在否决项阻断', findings_json: [{ severity: 'P0', reason: '阻断' }], created_by: '7', created_at: t1,
    });
    await expect(call('ipd_prereview_checklist_toggle', { ...node, item_key: 'start', status: 'pass' }, agent))
      .rejects.toMatchObject({ status: 409, code: 'PREREVIEW_NOT_PASSED' });

    // Newer ready run supersedes older run_id
    const t2 = new Date(Date.now() - 5_000);
    await model('rd_ipd_review_findings').create({
      ...node, run_id: 'run-ready-new', status: 'pending_ipmt_review', verdict_suggestion: 'ready',
      summary_markdown: '新一轮通过', findings_json: [], created_by: '7', created_at: t2,
    });
    await expect(call('ipd_prereview_checklist_toggle', { ...node, run_id: 'run-blocked', item_key: 'start', status: 'pass' }, agent))
      .rejects.toMatchObject({ status: 409, code: 'PREREVIEW_STALE' });

    // Deliverable resubmitted after prereview makes prereview stale
    await model('rd_ipd_agent_events').create({
      ...node, event_type: 'deliverable_submitted', payload_json: { lock_version: 2 },
      created_at: new Date(Date.now() - 1_000), acked_at: null,
    });
    await expect(call('ipd_prereview_checklist_toggle', { ...node, run_id: 'run-ready-new', item_key: 'start', status: 'pass' }, agent))
      .rejects.toMatchObject({ status: 409, code: 'PREREVIEW_STALE' });
  });

  async function attachmentSetup(source: string) {
    const { db, model, rows, call } = await setup();
    const { deliverable_id } = await call('ipd_deliverable_upsert', draft);
    await model('rd_projects').update({ source }, { where: { work_item_id: 'A' } });
    const files = db.collection({ name: 'sw_attachments', fields:
      ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'mime_type', 'size_bytes', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })) }).model;
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db as unknown as Database);
    const bindings = attachmentBindings(app);
    const policy = bindings.domains.get('rd_deliverables')!;
    const root = await mkdtemp(join(tmpdir(), 'plm-attachment-'));
    const storage = new LocalAttachmentStorage(root);
    const records = new Map<string, AttachmentMetadata>();
    const register = vi.fn(async (ctx, input) => {
      const userId = ctx.state.currentUser.id;
      expect(await policy.canAccess({ source: 'session', action: 'register', userId, roles: ctx.state.currentRoles }, input)).toBe(true);
      const id = randomUUID();
      const bytes = Buffer.from(input.contentBase64, 'base64');
      expect(await storage.putIfAbsent('file-' + id, bytes)).toBe(true);
      await files.create({ id, filename: input.filename, entity_id: input.entityId, entity_type: input.entityType,
        domain: input.domain, visibility: input.visibility, mime_type: input.mimeType, size_bytes: bytes.length, deleted_at: null });
      const record: AttachmentMetadata = {
        id, filename: input.filename, domain: input.domain, entityId: input.entityId, entityType: input.entityType,
        mimeType: input.mimeType, visibility: input.visibility, sizeBytes: bytes.length, uploadedBy: userId,
        encryptedFlag: input.mimeType === 'application/octet-stream', thumbnailStatus: 'unsupported',
        sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: new Date().toISOString(),
      };
      records.set(id, record);
      return record;
    });
    const get = vi.fn(async (ctx, { id }) => {
      const record = records.get(id);
      if (!record) throw new Error('Missing attachment');
      expect(await policy.canAccess({ source: 'session', action: 'get',
        userId: ctx.state.currentUser.id, roles: ctx.state.currentRoles }, record)).toBe(true);
      return { record, content: (await storage.read('file-' + id))! };
    });
    const remove = vi.fn(async (_ctx, { id }) => {
      await storage.remove('file-' + id);
      records.delete(id);
      return { id };
    });
    bindings.service = { register, get, delete: remove, list: vi.fn(), thumbnail: vi.fn() };
    return { db, model, rows, call, deliverable_id, register, remove, storage, records,
      async close() {
        unregister();
        await rm(root, { recursive: true, force: true });
      } };
  }

  const initUpload = 'ipd_node_attachment_upload_init';
  function transferFor(db: Awaited<ReturnType<typeof setup>>['db']) {
    const handler = signedAttachmentMiddleware(db as unknown as Database, new RdReadCache());
    return async (url: string, chunks?: Buffer[]) => {
      const [path, query] = url.split('?');
      const headers: Record<string, string> = {};
      const ctx = {
        method: chunks ? 'PUT' : 'GET', path, query: Object.fromEntries(new URLSearchParams(query)),
        get: (name: string) => name === 'Content-Type' ? 'application/octet-stream' : '',
        set: (name: string, value: string) => { headers[name] = value; },
        status: 0, req: Readable.from(chunks ?? []), body: undefined as any,
      };
      await handler(ctx, async () => { throw new Error('unexpected fallthrough'); });
      return { status: ctx.status, headers, body: ctx.body };
    };
  }

  it('requires personal write access, valid size, extension and upstream review for signed submissions', async () => {
    const { db, call, model, rows } = await setup();
    const node_key = 'node_2_1';
    await model('rd_workflow_nodes').create({ project_work_item_id: 'A', node_key, node_type: 'activity',
      raw_json: { deliverables: [draft.deliverable_name] } });
    const { deliverable_id } = await call('ipd_deliverable_upsert', { ...draft, node_key });
    const args = { ...node, node_key, deliverable_id, file_name: 'model.stp', file_size: 209715200 };
    for (const roles of [['rd_viewer'], agent, [...agent, 'rd_member']]) {
      await expect(call(initUpload, args, roles)).rejects.toMatchObject({ status: 403 });
    }
    await expect(call(initUpload, { ...args, project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    for (const patch of [{ file_size: 0 }, { file_size: 209715201 }, { file_size: 1.5 }, { status: 'verified' },
      { file_name: 'bad.exe' }, { file_name: '../bad.pdf' }]) {
      await expect(call(initUpload, { ...args, ...patch })).rejects.toMatchObject({ status: 400 });
    }
    await expect(call(initUpload, args)).rejects.toMatchObject({ status: 409, code: 'UPSTREAM_REVIEW_REQUIRED' });
    const init = await call(initUpload, { ...args, status: 'draft' });
    expect(init).toMatchObject({ method: 'PUT', max_bytes: 209715200, status: 'draft',
      required_headers: { 'Content-Type': 'application/octet-stream' } });
    expect(rows('rd_node_deliverables')[0].lock_version).toBe(1);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(init.expires_at));
    try {
      expect((await transferFor(db)(init.upload_url, [])).status).toBe(401);
    } finally { now.mockRestore(); }
  });

  it('discards invalid streams and rejects tampering, stale slots, role loss and replay', async () => {
    const { db, call, rows, model, deliverable_id, register, close } = await attachmentSetup('native');
    const transfer = transferFor(db);
    const init = async (file_size = 5, file_name = 'test.pdf') =>
      (await call(initUpload, { ...node, deliverable_id, file_name, file_size, status: 'draft' })).upload_url;
    const dirs = async () => (await readdir(tmpdir())).filter(name => name.startsWith('plm-transfer-')).sort();
    const before = await dirs();
    try {
      await model('rolesUsers').create({ userId: '7', roleName: 'rd_member' });
      const content = Buffer.from('%PDF-');
      const invalid = await init();
      expect((await transfer(invalid, [Buffer.from('wrong')])).status).toBe(400);
      expect((await transfer(invalid, [content])).status).toBe(401);
      expect((await transfer(await init(), [content, Buffer.of(0)])).status).toBe(413);
      expect((await transfer(await init(), [content.subarray(0, 4)])).status).toBe(400);
      const cad = Buffer.alloc(200010, 32);
      cad.write('ISO-10303-21;');
      cad.write('<script>', 199997);
      expect((await transfer(await init(cad.length, 'part.step'), [cad])).status).toBe(400);
      expect(await dirs()).toEqual(before);
      expect(register).not.toHaveBeenCalled();
      const url = await init();
      const stale = await init();
      const forged = url.slice(0, -1) + (url.endsWith('0') ? '1' : '0');
      expect((await transfer(forged, [content])).status).toBe(401);
      const [saved, replay] = await Promise.all([transfer(url, [content]), transfer(url, [content])]);
      expect(saved).toMatchObject({ status: 200, body: { status: 'draft', file_name: 'test.pdf' } });
      expect(replay.status).toBe(401);
      expect((await transfer(stale, [content])).status).toBe(409);
      expect(rows('rd_ipd_agent_events')).toHaveLength(0);
      const revoked = await init();
      rows('rolesUsers')[0].roleName = 'rd_viewer';
      expect((await transfer(revoked, [content])).status).toBe(403);
      expect(register).toHaveBeenCalledTimes(1);
      expect(await dirs()).toEqual(before);
    } finally { await close(); }
  });

  it.each([3 * 1024 * 1024, 3 * 1024 * 1024 + 1, 5 * 1024 * 1024 + 71])(
    'streams signed uploads and downloads with intact bytes and active slot checks (%i)', async size => {
      const { db, call, model, rows, deliverable_id, records, close } = await attachmentSetup('meegle');
      const transfer = transferFor(db);
      try {
        for (const roleName of ['rd_member', 'rd_line_owner']) await model('rolesUsers').create({ userId: '7', roleName });
        const data = Buffer.alloc(size, 32);
        data.write('%PDF-1.7');
        data.write('%%EOF', size - 5);
        const sha256 = createHash('sha256').update(data).digest('hex');
        const start = Date.now();
        const init = await call(initUpload, { ...node, deliverable_id, file_name: '样例.pdf', file_size: size });
        expect(init.status).toBe('submitted');
        expect(init.upload_url).toContain('/api/rdWorkbench:nodeAttachmentSignedUpload?');
        expect(Date.parse(init.expires_at)).toBeGreaterThanOrEqual(start + 600000);
        expect(Date.parse(init.expires_at)).toBeLessThanOrEqual(Date.now() + 600000);
        const saved = await transfer(init.upload_url, [data.subarray(0, 3), data.subarray(3, 65536), data.subarray(65536)]);
        expect(saved).toMatchObject({ status: 200, body: { deliverable_id, file_name: '样例.pdf',
          status: 'submitted', size_bytes: size, sha256 } });
        const { attachment_id } = saved.body;
        expect(rows('rd_node_deliverables')[0].active_attachment_ids).toEqual([attachment_id]);
        expect(rows('rd_workflow_nodes')[0].local_edited_fields).toEqual(['progress_done', 'progress_total']);
        expect(rows('rd_node_audit_logs').at(-1)?.after_json).toMatchObject({ sha256, attachmentId: attachment_id });
        expect([...records.values()].every(record => record.sizeBytes <= 5 * 1024 * 1024)).toBe(true);
        const read = () => call('ipd_node_attachment_read', { ...node, deliverable_id, attachment_id }, ['rd_line_owner']);
        const link = await read();
        expect(link.download_url).toContain('/api/rdWorkbench:nodeAttachmentSignedDownload?');
        expect(link).toMatchObject({ size_bytes: size, sha256 });
        if (size <= 3 * 1024 * 1024) expect(link.content_base64).toBe(data.toString('base64'));
        else {
          expect(link).not.toHaveProperty('content_base64');
          expect(link.inline_omitted_reason).toBeTruthy();
        }
        const output = await transfer(link.download_url);
        expect(output.status).toBe(200);
        expect(output.headers['Content-Disposition']).toMatch(/^attachment;/);
        expect(output.headers['X-Content-Type-Options']).toBe('nosniff');
        expect(output.body).toBeInstanceOf(Readable);
        const digest = createHash('sha256');
        for await (const bytes of output.body) digest.update(bytes);
        expect(digest.digest('hex')).toBe(sha256);
        expect(rows('rd_mcp_audit_logs').at(-1)).toMatchObject({ tool_name: 'nodeAttachmentSignedDownload', target_id: attachment_id });
        expect((await transfer(link.download_url + 'x')).status).toBe(401);
        rows('rd_node_deliverables')[0].artifact_kind = 'vault_file_3d';
        await expect(read()).rejects.toMatchObject({ status: 403 });
        expect((await transfer(link.download_url)).status).toBe(403);
        rows('rd_node_deliverables')[0].artifact_kind = 'document';
        rows('rd_node_deliverables')[0].active_attachment_ids = [];
        expect((await transfer(link.download_url)).status).toBe(404);
      } finally { await close(); }
    });

  it.each(['native', 'meegle'])('stores scoped PDF and PPTX uploads on disk and reads them via the review tool (%s)', async source => {
    const { model, rows, call, deliverable_id, register, remove, storage, close } = await attachmentSetup(source);
    try {
      const ids: string[] = [];
      const upload = 'ipd_node_attachment_upload';
      for (const [filename, bytes] of [
        ['spec.pdf', Buffer.from('%PDF-1.7\n%%EOF')],
        ['slides.pptx', Buffer.from([0x50, 0x4b, 3, 4, 0xff, 0x80, 0])],
      ] as const) {
        const content = bytes.toString('base64');
        const out = await call(upload, ids.length ? {
          ...node, deliverable_id, file_name: filename, content_base64: content, lock_version: 2,
        } : {
          projectId: 'A', nodeKey: 'start', deliverableId: String(deliverable_id), fileName: filename,
          contentBase64: 'data:application/pdf;base64,' + content, mimeType: 'application/pdf', note: '测试版本',
        });
        expect(out).toMatchObject({ ...node, deliverable_id, filename, size_bytes: bytes.length, status: 'submitted',
          progress_done: 1, progress_total: 1, lock_version: ids.length + 2 });
        ids.push(out.attachment_id);
        expect(rows('rd_node_deliverables')[0]).toMatchObject({ active_attachment_ids: ids, status: 'submitted',
          last_verified_status: 'pending', last_verified_at: null, note: '测试版本', bound_by_user_id: '7' });
        expect(rows('sw_attachments').at(-1)).toMatchObject({ entity_type: 'node_deliverable', entity_id: String(deliverable_id),
          domain: 'rd_deliverables', visibility: 'domain' });
        const read = await call('ipd_node_attachment_read', { ...node, deliverable_id, attachment_id: out.attachment_id }, ['rd_line_owner']);
        expect(read).toMatchObject({ filename, content_base64: content, encoding: 'base64' });
        expect(rows('rd_node_audit_logs').at(-1)).toMatchObject({
          actor_user_id: '7', source_channel: 'mcp', project_work_item_id: 'A', node_key: 'start',
          after_json: { attachmentId: out.attachment_id, deliverableId: deliverable_id, filename,
            sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
        });
        expect(JSON.stringify(rows('rd_node_audit_logs'))).not.toContain(content);
      }
      expect(rows('rd_mcp_audit_logs').filter(r => r.tool_name === upload)).toHaveLength(2);
      expect(rows('rd_ipd_agent_events')).toHaveLength(2);
      expect(rows('rd_workflow_nodes')[0]).toMatchObject({ progress_done: 1, progress_total: 1, lock_version: 3 });
      expect(rows('rd_projects')[0].missing_deliverables_count).toBe(0);
      if (source === 'meegle') {
        expect(rows('rd_workflow_nodes')[0].local_edited_fields).toEqual(['progress_done', 'progress_total']);
        expect(rows('rd_projects')[0].local_edited_fields).toContain('missing_deliverables_count');
      }
      const replacement = { ...node, deliverable_id, file_name: 'spec.pdf', content_base64: Buffer.from('%PDF-2.0').toString('base64') };
      await expect(call(upload, { ...replacement, lock_version: 1 })).rejects.toMatchObject({ status: 409 });
      expect(register).toHaveBeenCalledTimes(2);
      vi.spyOn(model('rd_mcp_audit_logs'), 'create').mockRejectedValueOnce(new Error('audit unavailable'));
      await expect(call(upload, replacement)).rejects.toThrow('audit unavailable');
      expect(remove).toHaveBeenCalledTimes(1);
      expect(rows('rd_node_deliverables')[0].active_attachment_ids).toEqual(ids);
      expect(rows('rd_node_audit_logs')).toHaveLength(2);
      const next = await call(upload, replacement);
      expect(rows('rd_node_deliverables')[0].active_attachment_ids).toEqual([ids[1], next.attachment_id]);
      expect(await storage.read('file-' + ids[0])).toBeUndefined();
    } finally {
      await close();
    }
  });

  it('rejects foreign projects, unrelated slots, read-only and service keys before attachment registration', async () => {
    const { call, rows } = await setup();
    const { deliverable_id } = await call('ipd_deliverable_upsert', draft);
    const upload = 'ipd_node_attachment_upload';
    const input = { ...node, deliverable_id, file_name: 'spec.pdf', content_base64: Buffer.from('%PDF-').toString('base64') };
    for (const roles of [['rd_viewer'], agent, [...agent, 'rd_member']]) {
      await expect(call(upload, input, roles)).rejects.toMatchObject({ status: 403 });
    }
    await expect(call(upload, { ...input, project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    await expect(call(upload, { ...input, project_id: 'B' }, ['rd_pmo'])).rejects.toMatchObject({ status: 404 });
    await expect(call(upload, { ...input, node_key: 'next' })).rejects.toMatchObject({ status: 404 });
    await expect(call(upload, { ...input, deliverable_id: 999 })).rejects.toMatchObject({ status: 404 });
    expect(rows('rd_node_deliverables')[0].lock_version).toBe(1);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });

  it('keeps a downstream draft out of required progress, while implicit and explicit submission need sign-off', async () => {
    const { db, call, rows, model } = await setup();
    const node_key = 'node_2_1';
    await model('rd_workflow_nodes').create({ project_work_item_id: 'A', node_key, node_type: 'activity',
      raw_json: { deliverables: [draft.deliverable_name] } });
    const { deliverable_id } = await call('ipd_deliverable_upsert', { ...draft, node_key });
    await model('rd_node_deliverables').update({ artifact_ref_id: 'previous-binding', last_verified_status: 'pass' },
      { where: { id: deliverable_id } });
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db as unknown as Database);
    const register = vi.fn(async (_ctx, input) => ({ ...input, id: randomUUID() }));
    attachmentBindings(app).service = { register, delete: vi.fn(), get: vi.fn(), list: vi.fn(), thumbnail: vi.fn() };
    const upload = 'ipd_node_attachment_upload';
    const input = { ...node, node_key, deliverable_id, file_name: 'part.step',
      content_base64: Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;').toString('base64') };
    try {
      for (const patch of [{}, { status: 'submitted' }]) {
        await expect(call(upload, { ...input, ...patch })).rejects.toMatchObject({ code: 'UPSTREAM_REVIEW_REQUIRED', status: 409 });
      }
      expect(register).not.toHaveBeenCalled();
      const saved = await call(upload, { ...input, status: 'draft', lock_version: 1 });
      expect(saved).toMatchObject({ status: 'draft', progress_done: 0, progress_total: 1, lock_version: 2,
        quick_precheck: { passed: true } });
      expect(rows('rd_node_deliverables')[0]).toMatchObject({ status: 'draft', last_verified_status: 'pending',
        last_verified_at: null, active_attachment_ids: [saved.attachment_id] });
      expect(rows('rd_projects')[0].missing_deliverables_count).toBe(1);
      expect(rows('rd_ipd_agent_events')).toHaveLength(0);
      expect(rows('rd_node_audit_logs').at(-1)?.after_json).toMatchObject({ status: 'draft', progressDone: 0 });
      await expect(call(upload, { ...input, status: 'draft', lock_version: 1 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(register).toHaveBeenCalledTimes(1);
    } finally { unregister(); }
  });

  it('accepts 3D signatures and caps decoded inline data at 3670016 bytes including data URIs', async () => {
    const { db, call } = await setup();
    const { deliverable_id } = await call('ipd_deliverable_upsert', draft);
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db as unknown as Database);
    const register = vi.fn(async (_ctx, input) => ({ ...input, id: randomUUID() }));
    attachmentBindings(app).service = { register, delete: vi.fn(), get: vi.fn(), list: vi.fn(), thumbnail: vi.fn() };
    const upload = (ext: string, bytes: Buffer) => call('ipd_node_attachment_upload', {
      ...node, deliverable_id, file_name: 'part.' + ext, content_base64: 'data:application/octet-stream;base64,' + bytes.toString('base64'),
    });
    const step = Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;');
    const iges = Buffer.from('Example'.padEnd(72) + 'S      1\n');
    const stl = Buffer.alloc(134);
    stl.writeUInt32LE(1, 80);
    const limit = Buffer.alloc(3670016, 32);
    limit.write('%PDF-');
    try {
      for (const [ext, bytes] of [['step', step], ['STP', step], ['iges', iges], ['igs', iges],
        ['stl', Buffer.from('solid example\nendsolid example\n')], ['stl', stl], ['pdf', limit]] as const) {
        await expect(upload(ext, bytes)).resolves.toMatchObject({ status: 'submitted', size_bytes: bytes.length });
      }
      await expect(upload('pdf', Buffer.concat([limit, Buffer.of(0)]))).rejects.toMatchObject({
        code: 'ATTACHMENT_TOO_LARGE', status: 413, message: expect.stringMatching(/3\.5 MB.*网页.*ipd_node_attachment_upload_init.*签名直传/),
      });
      for (const [ext, bytes] of [['step', iges], ['igs', step], ['stp', Buffer.from('ISO-10303-21;\n<script>')],
        ['iges', Buffer.from('<svg>'.padEnd(72) + 'S      1')], ['stl', stl.subarray(0, 133)],
        ['stl', Buffer.from('solid\n<html>\nendsolid')], ['stl', Buffer.from('solid fake')],
        ['stl', Buffer.concat([Buffer.from('MZ'), stl.subarray(2)])]] as const) {
        await expect(upload(ext, bytes)).rejects.toMatchObject({ status: 400 });
      }
      expect(register).toHaveBeenCalledTimes(7);
    } finally { unregister(); }
  });

  it('checks file metadata, canonical base64, size and magic bytes before writing', async () => {
    const { call, rows } = await setup();
    const { deliverable_id } = await call('ipd_deliverable_upsert', draft);
    const upload = 'ipd_node_attachment_upload';
    const input = { ...node, deliverable_id, file_name: 'spec.pdf', content_base64: Buffer.from('%PDF-').toString('base64') };
    for (const file_name of ['spec.pdf', 'spec.pptx', 'x.xlsx', 'x.docx', 'x.zip', 'x.png', 'x.jpg', 'x.jpeg',
      'x.html', 'x.svg', 'x.js', 'x.mjs', 'x.exe', 'x.bat', 'x.sh', 'x.php', 'x.htm']) {
      await expect(call(upload, { ...input, file_name, content_base64: Buffer.from('<html>').toString('base64') }))
        .rejects.toMatchObject({ status: 400 });
    }
    for (const file_name of ['x.csv', 'x.md', 'x.txt']) {
      await expect(call(upload, { ...input, file_name, content_base64: 'YQBi' })).rejects.toMatchObject({ status: 400 });
    }
    const contact = ['sample', '@', 'example', '.', 'invalid'].join('');
    for (const patch of [{ note: contact }, { mime_type: contact }, { file_name: contact + '.pdf' },
      { file_name: '../spec.pdf' }, { file_name: 'x'.repeat(180) + '.pdf' }, { fileName: 'other.pdf' },
      { content_base64: '' }, { content_base64: 'JVBERi0=!!!!' }, { status: 'verified' }]) {
      await expect(call(upload, { ...input, ...patch })).rejects.toMatchObject({ status: 400 });
    }
    await expect(call(upload, { ...input, content_base64: 'A'.repeat(40 * 1024 * 1024 + 4) }))
      .rejects.toMatchObject({ status: 413, code: 'ATTACHMENT_TOO_LARGE' });
    expect(rows('rd_node_deliverables')[0].lock_version).toBe(1);
    expect(rows('rd_node_audit_logs')).toHaveLength(0);
  });

  it('reads node deliverable attachments (UTF-8 & base64) for authorized review roles with strict project/node/domain binding and audit', async () => {
    const { db, model, call, rows } = await setup();
    const filesModel = db.collection({
      name: 'sw_attachments',
      fields: ['id', 'entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'mime_type', 'size_bytes', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })),
    }).model;

    const delivAStart = await model('rd_node_deliverables').create({
      project_work_item_id: 'A', node_key: 'start', deliverable_name: '方案文档',
      artifact_kind: 'document', artifact_ref_id: 'doc:a-start', status: 'submitted',
      active_attachment_ids: ['att-md-1', 'att-pdf-1'],
    });
    const delivANext = await model('rd_node_deliverables').create({
      project_work_item_id: 'A', node_key: 'next', deliverable_name: '下阶段文档',
      artifact_kind: 'document', artifact_ref_id: 'doc:a-next', status: 'submitted',
      active_attachment_ids: ['att-next-1'],
    });
    const delivBStart = await model('rd_node_deliverables').create({
      project_work_item_id: 'B', node_key: 'start', deliverable_name: '项目B文档',
      artifact_kind: 'document', artifact_ref_id: 'doc:b-start', status: 'submitted',
      active_attachment_ids: ['att-b-1'],
    });

    const mdContent = Buffer.from('# 声学设计草稿\n\n参数 A=1.2', 'utf8');
    const maxBytes = 200 * 1024 * 1024;
    const pdfContent = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const contentById = new Map<string, { record: Record<string, unknown>; content: Buffer }>([
      ['att-md-1', {
        record: { id: 'att-md-1', domain: 'rd_deliverables', entityType: 'node_deliverable', entityId: String(delivAStart.id), filename: 'spec.md', mimeType: 'text/markdown', sizeBytes: mdContent.length },
        content: mdContent,
      }],
      ['att-pdf-1', {
        record: { id: 'att-pdf-1', domain: 'rd_deliverables', entityType: 'node_deliverable', entityId: String(delivAStart.id), filename: 'drawing.pdf', mimeType: 'application/pdf', sizeBytes: pdfContent.length },
        content: pdfContent,
      }],
      ['att-oversize', {
        record: { id: 'att-oversize', domain: 'rd_deliverables', entityType: 'node_deliverable', entityId: String(delivAStart.id), filename: 'huge.pdf', mimeType: 'application/pdf', sizeBytes: maxBytes + 1 },
        content: pdfContent,
      }],
    ]);

    await filesModel.create({
      id: 'att-md-1', domain: 'rd_deliverables', entity_type: 'node_deliverable', entity_id: String(delivAStart.id),
      filename: 'spec.md', mime_type: 'text/markdown', size_bytes: mdContent.length, visibility: 'domain', deleted_at: null, created_at: new Date(),
    });
    await filesModel.create({
      id: 'att-pdf-1', domain: 'rd_deliverables', entity_type: 'node_deliverable', entity_id: String(delivAStart.id),
      filename: 'drawing.pdf', mime_type: 'application/pdf', size_bytes: pdfContent.length, visibility: 'domain', deleted_at: null, created_at: new Date(),
    });
    await filesModel.create({
      id: 'att-retired', domain: 'rd_deliverables', entity_type: 'node_deliverable', entity_id: String(delivAStart.id),
      filename: 'old.md', mime_type: 'text/markdown', size_bytes: 10, visibility: 'domain', deleted_at: null, created_at: new Date(),
    });
    await filesModel.create({
      id: 'att-next-1', domain: 'rd_deliverables', entity_type: 'node_deliverable', entity_id: String(delivANext.id),
      filename: 'next.md', mime_type: 'text/markdown', size_bytes: 10, visibility: 'domain', deleted_at: null, created_at: new Date(),
    });
    await filesModel.create({
      id: 'att-b-1', domain: 'rd_deliverables', entity_type: 'node_deliverable', entity_id: String(delivBStart.id),
      filename: 'foreign.md', mime_type: 'text/markdown', size_bytes: 10, visibility: 'domain', deleted_at: null, created_at: new Date(),
    });
    await filesModel.create({
      id: 'att-vault-1', domain: 'plm_vault', entity_type: 'vault_file', entity_id: String(delivAStart.id),
      filename: 'cad.step', mime_type: 'application/octet-stream', size_bytes: 10, visibility: 'domain', deleted_at: null, created_at: new Date(),
    });

    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db as unknown as Database);
    const bindings = attachmentBindings(app);
    const policy = bindings.domains.get('rd_deliverables')!;
    const get = vi.fn(async (ctx, { id }: { id: string }) => {
      const entry = contentById.get(id);
      if (!entry) throw new Error('missing');
      const ok = await policy.canAccess(
        { source: 'session', action: 'get', userId: String(ctx.state.currentUser.id), roles: ctx.state.currentRoles ?? [] },
        entry.record as any,
      );
      expect(ok).toBe(true);
      return entry;
    });
    bindings.service = { get } as unknown as typeof bindings.service;

    try {
      // 1. Authorized review roles (rd_ipd_agent / rd_pmo / rd_line_owner / admin) can read UTF-8 text and binary base64
      for (const roles of [agent, ['rd_pmo'], ['rd_line_owner'], ['admin']]) {
        const mdRes = await call('ipd_node_attachment_read', {
          project_id: 'A', node_key: 'start', deliverable_id: delivAStart.id, attachment_id: 'att-md-1',
        }, roles);
        expect(mdRes).toMatchObject({
          project_id: 'A', node_key: 'start', deliverable_id: delivAStart.id,
          attachment_id: 'att-md-1', filename: 'spec.md', mime_type: 'text/markdown',
          size_bytes: mdContent.length, encoding: 'utf-8', content_text: '# 声学设计草稿\n\n参数 A=1.2',
        });
        expect(mdRes).not.toHaveProperty('content_base64');
      }

      const pdfRes = await call('ipd_node_attachment_read', {
        project_id: 'A', node_key: 'start', attachment_id: 'att-pdf-1',
      }, agent);
      expect(pdfRes).toMatchObject({
        project_id: 'A', node_key: 'start', deliverable_id: delivAStart.id,
        attachment_id: 'att-pdf-1', filename: 'drawing.pdf', mime_type: 'application/pdf',
        size_bytes: pdfContent.length, encoding: 'base64', content_base64: pdfContent.toString('base64'),
      });
      expect(pdfRes).not.toHaveProperty('content_text');

      // Audit logs recorded for attachment reads
      expect(rows('rd_mcp_audit_logs').filter(r => r.tool_name === 'ipd_node_attachment_read')).toHaveLength(5);

      // 2. Regular rd_member and rd_viewer are strictly denied with 403
      for (const role of ['rd_member', 'rd_viewer']) {
        await expect(call('ipd_node_attachment_read', {
          project_id: 'A', node_key: 'start', attachment_id: 'att-md-1',
        }, [role])).rejects.toMatchObject({ status: 403 });
      }

      // 3. Cross-project, cross-node, retired, and non-deliverable/vault attachment IDs are rejected
      await expect(call('ipd_node_attachment_read', {
        project_id: 'B', node_key: 'start', attachment_id: 'att-b-1',
      }, agent)).rejects.toMatchObject({ status: 403 });
      await expect(call('ipd_node_attachment_read', {
        project_id: 'A', node_key: 'start', attachment_id: 'att-b-1',
      }, agent)).rejects.toMatchObject({ status: 404, code: 'ATTACHMENT_NOT_FOUND' });
      await expect(call('ipd_node_attachment_read', {
        project_id: 'A', node_key: 'start', attachment_id: 'att-next-1',
      }, agent)).rejects.toMatchObject({ status: 404, code: 'ATTACHMENT_NOT_FOUND' });
      await expect(call('ipd_node_attachment_read', {
        project_id: 'A', node_key: 'start', attachment_id: 'att-retired',
      }, agent)).rejects.toMatchObject({ status: 404, code: 'ATTACHMENT_NOT_FOUND' });
      await expect(call('ipd_node_attachment_read', {
        project_id: 'A', node_key: 'start', attachment_id: 'att-vault-1',
      }, agent)).rejects.toMatchObject({ status: 404, code: 'ATTACHMENT_NOT_FOUND' });

      // 4. Direct session access to deliverablePolicy without MCP grant stays denied for rd_ipd_agent
      expect(await policy.canAccess(
        { source: 'session', action: 'get', userId: '7', roles: agent },
        { id: 'att-md-1', domain: 'rd_deliverables', entityType: 'node_deliverable', entityId: String(delivAStart.id) },
      )).toBe(false);

      // Reject oversized metadata before fetching any bytes.
      const rawDeliv = rows('rd_node_deliverables').find(r => r.id === delivAStart.id)!;
      rawDeliv.active_attachment_ids = ['att-md-1', 'att-pdf-1', 'att-oversize'];
      await filesModel.create({
        id: 'att-oversize', domain: 'rd_deliverables', entity_type: 'node_deliverable', entity_id: String(delivAStart.id),
        filename: 'huge.pdf', mime_type: 'application/pdf', size_bytes: maxBytes + 1, visibility: 'domain', deleted_at: null, created_at: new Date(),
      });
      get.mockClear();
      await expect(call('ipd_node_attachment_read', {
        project_id: 'A', node_key: 'start', attachment_id: 'att-oversize',
      }, agent)).rejects.toMatchObject({ status: 413, code: 'ATTACHMENT_TOO_LARGE' });
      expect(get).not.toHaveBeenCalled();

      const file = contentById.get('att-md-1')!;
      const inlineLimit = 3 * 1024 * 1024;
      const bytes = Buffer.alloc(inlineLimit + 1, 'a');
      const metadata = rows('sw_attachments').find(row => row.id === 'att-md-1')!;
      metadata.size_bytes = file.record.sizeBytes = inlineLimit;
      file.content = bytes.subarray(0, inlineLimit);
      const read = () => call('ipd_node_attachment_read', { ...node, attachment_id: 'att-md-1' }, agent);
      const atLimit = await read();
      expect(atLimit.size_bytes).toBe(inlineLimit);
      expect(atLimit.content_text.length).toBe(inlineLimit);
      metadata.size_bytes = file.record.sizeBytes = bytes.length;
      file.content = bytes;
      const link = await read();
      expect(link.inline_omitted_reason).toBeTruthy();
      expect(link).not.toHaveProperty('content_text');
      expect(link).not.toHaveProperty('content_base64');
      expect(link.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      metadata.size_bytes = file.record.sizeBytes = maxBytes;
      file.content = Buffer.alloc(maxBytes + 1);
      await expect(read()).rejects.toMatchObject({ status: 413, code: 'ATTACHMENT_TOO_LARGE' });
    } finally {
      unregister();
    }
  });

  it('refreshes the cached drawer and MCP thread immediately after a review comment is committed', async () => {
    const { db, model, rows, call } = await setup();
    const database = db as unknown as Database;
    const cache = new RdReadCache();
    const list = cache.wrap('commentsList', createCollabOpsActions(database).commentsList, database);
    const entityId = JSON.stringify(['A', 'node_2_17']);
    await model('rd_workflow_nodes').create({ project_work_item_id: 'A', node_key: 'node_2_17' });
    const drawer = async () => {
      const ctx = {
        state: { currentUser: { id: 7 } }, request: { query: { entityType: 'review_node', entityId } },
        status: 200, body: undefined as unknown,
      };
      await list(ctx as any, async () => {});
      return ctx.body;
    };
    expect(await drawer()).toMatchObject({ data: { items: [] } });
    expect(cache.getStats().size).toBe(1);
    const result = await executeMcpTool(getMcpToolByName('ipd_node_comment_create')!, database, {
      project_id: 'A', node_key: '2.17', body: '<b>复核通过</b>',
    }, actor(agent), new AbortController().signal, cache);
    const saved = rows('rd_comments')[0]!;
    expect(saved).toMatchObject({
      entity_type: 'review_node', entity_id: entityId, project_id: 'A', author_user_id: 7,
      author_name: '研发评审成员', body: '[AI 评审意见] 复核通过', created_at: expect.any(Date), is_deleted: false,
    });
    const createdAt = (saved.created_at as Date).toISOString();
    expect(result).toMatchObject({
      targetEntity: 'rd_comments', data: { comment_id: saved.id, body: saved.body, created_at: createdAt },
    });
    expect(await drawer()).toMatchObject({ data: { items: [{
      id: saved.id, entityType: 'review_node', entityId, body: saved.body, createdAt,
    }] } });
    const page = await call('ipd_node_comments_list', { project_id: 'A', node_key: 'node_2_17' }, agent);
    expect(page.items).toEqual([{
      comment_id: saved.id, parent_comment_id: null, body: saved.body, created_at: createdAt, is_deleted: false,
    }]);
  });

  it('pages only the requested discussion, redacts identities and never exposes withdrawn text', async () => {
    const { call, model } = await setup();
    const comments = model('rd_comments');
    const base = {
      entity_type: 'review_node', entity_id: JSON.stringify(['A', 'start']), project_id: 'A',
      author_user_id: 42, author_name: '隐藏作者', mentions_json: [{ userId: '43', displayName: '隐藏成员' }],
      created_at: new Date('2026-01-02T00:00:00Z'), body: '撤回前正文', is_deleted: true,
    };
    await comments.create(base);
    const contact = ['fixture', '@', 'example', '.', 'invalid'].join('');
    await comments.create({
      ...base, created_at: new Date('2026-01-01T00:00:00Z'), is_deleted: false, body: '@隐藏成员 请复核 ' + contact,
    });
    await comments.create({ ...base, entity_type: 'task' });
    await comments.create({ ...base, entity_id: JSON.stringify(['A', 'next']) });
    await comments.create({ ...base, project_id: 'B', entity_id: JSON.stringify(['B', 'start']) });
    const list = (args = {}) => call('ipd_node_comments_list', { ...node, limit: 1, ...args }, agent);
    const first = await list();
    expect(first).toMatchObject({ total: 2, page: 1, limit: 1, has_more: true, items: [{ is_deleted: false }] });
    expect(first.items[0].body).toContain('请复核');
    for (const field of [contact, '隐藏作者', '隐藏成员', 'author', 'mentions']) {
      expect(JSON.stringify(first)).not.toContain(field);
    }
    expect(await list({ page: 2 })).toMatchObject({
      total: 2, has_more: false, items: [{ is_deleted: true, body: '该评论已撤回' }],
    });
    await expect(list({ project_id: 'B' })).rejects.toMatchObject({ status: 403 });
    await expect(list({ node_key: 'missing' })).rejects.toMatchObject({ status: 404 });
    await expect(list({ limit: 101 })).rejects.toMatchObject({ status: 400 });
    await expect(list({ entity_id: base.entity_id })).rejects.toMatchObject({ status: 400 });
  });

  it('writes node comments with explicit source tag, zero-PII guard, role auth, project scope, and audit logs', async () => {
    const { call, rows } = await setup();

    // 1. Authorized review roles succeed and auto-prepend explicit [AI 评审意见] prefix
    const c1 = await call('ipd_node_comment_create', {
      project_id: 'A', node_key: 'start', body: '建议补充温升测试曲线与极限工况说明。', mention_roles: ['PMO'],
    }, ['rd_pmo']);
    expect(c1).toMatchObject({
      project_id: 'A', node_key: 'start', author_user_id: '7', author_role: 'rd_pmo',
      mention_roles: ['PMO'], source_channel: 'mcp',
      body: '[AI 评审意见] 建议补充温升测试曲线与极限工况说明。',
    });

    // Does not double-prefix if body already starts with [AI 评审意见]
    const c2 = await call('ipd_node_comment_create', {
      project_id: 'A', node_key: 'start', body: '[AI 评审意见] 图纸公差标注完整，待补充 BOM 版本号。',
    }, ['rd_line_owner']);
    expect(c2.body).toBe('[AI 评审意见] 图纸公差标注完整，待补充 BOM 版本号。');

    const c3 = await call('ipd_node_comment_create', {
      project_id: 'A', node_key: 'start', body: '预检通过，无阻断项。',
    }, agent);
    expect(c3.body).toBe('[AI 评审意见] 预检通过，无阻断项。');

    expect(rows('rd_comments')).toHaveLength(3);
    expect(rows('rd_node_comments')).toHaveLength(0);
    expect(rows('rd_node_audit_logs').filter(r => r.action === 'comment_added' && r.source_channel === 'mcp')).toHaveLength(3);
    expect(rows('rd_mcp_audit_logs').filter(r => r.tool_name === 'ipd_node_comment_create')).toHaveLength(3);

    // 2. Regular rd_member and rd_viewer receive 403
    for (const role of ['rd_member', 'rd_viewer']) {
      await expect(call('ipd_node_comment_create', {
        project_id: 'A', node_key: 'start', body: '普通成员尝试评论',
      }, [role])).rejects.toMatchObject({ status: 403 });
    }

    // 3. Cross-project forbidden for scoped role (rd_line_owner / rd_ipd_agent without access to project B)
    await expect(call('ipd_node_comment_create', {
      project_id: 'B', node_key: 'start', body: '跨项目评论尝试',
    }, agent)).rejects.toMatchObject({ status: 403 });
    await expect(call('ipd_node_comment_create', {
      project_id: 'A', node_key: 'nonexistent', body: '不存在节点',
    }, ['rd_pmo'])).rejects.toMatchObject({ status: 404, code: 'NODE_NOT_FOUND' });

    // 4. Zero-PII check blocks email/phone payloads (constructed via .join('') without literal PII)
    const piiEmail = ['review', '@', 'example', '.', 'invalid'].join('');
    await expect(call('ipd_node_comment_create', {
      project_id: 'A', node_key: 'start', body: ['请联系 ', piiEmail, ' 核对参数'].join(''),
    }, ['rd_pmo'])).rejects.toMatchObject({ code: 'ZERO_PII_VIOLATION' });

    // 5. Length check rejects content exceeding 2000 chars after prefix
    await expect(call('ipd_node_comment_create', {
      project_id: 'A', node_key: 'start', body: '测'.repeat(1995),
    }, ['rd_pmo'])).rejects.toMatchObject({ status: 400, code: 'COMMENT_TOO_LONG' });

    rows('rd_projects').find(row => row.work_item_id === 'A')!.source = 'meegle';
    await expect(call('ipd_node_comment_create', { ...node, body: '同步项目只读' }, agent))
      .rejects.toMatchObject({ status: 409, code: 'PROJECT_READONLY_MEEGLE' });

    // No extra comments written on rejected calls
    expect(rows('rd_comments')).toHaveLength(3);
    expect(rows('rd_node_comments')).toHaveLength(0);
  });
});
