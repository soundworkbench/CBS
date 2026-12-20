import { expect, it } from 'vitest';
import type { AuditEntry } from '../src/contracts';
import { ROLE } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { verifyAudit } from '../src/server/integrity';
import { KnowledgeService } from '../src/server/knowledge';
import { createMcp } from '../src/server/mcp';
import { MetricQueryRegistry, MetricService } from '../src/server/metrics';
import { OntologyService } from '../src/server/service';
import { decider, maker, MemoryStore, SELECTED_ID } from './fixtures';

const admin = { id: 'fixture-admin', roles: [ROLE.admin] };
const reader = { id: 'fixture-reader', roles: [ROLE.reader] };
const draft = { domain_id: 'catalog', snippet_key: 'lifecycle', title: 'Cycle', content: 'Draft text' };
const rule = { target_kind: 'rule', target_key: draft.snippet_key };
const lock = { ...rule, active: true, lock_reason: 'In review' };
const metric = {
  domain_id: 'catalog', metric_code: 'size', display_name: 'Size', source_view_key: 'ontology_entity_counts',
};
const entity = { id: 'a', entity_id: SELECTED_ID, owner_line: draft.domain_id, canonical_code: 'part', expired_at: null };
const urn = 'urn:fixture:part';

function setup() {
  const store = new MemoryStore();
  const registry = new MetricQueryRegistry();
  const metrics = new MetricService(store, registry);
  const knowledge = new KnowledgeService(store, metrics);
  const service = new OntologyService(store, false);
  const rpc = createMcp(service, knowledge, metrics);
  const preview = (args: object) => rpc(reader, {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'preview_draft_impact', arguments: args },
  });
  const audit = () => store.list<AuditEntry>(TABLE.audit, {}, [['seq_id', 'ASC']], 100, 0);
  return { store, registry, metrics, knowledge, service, preview, audit };
}

it('limits lock changes to administrators and commits each version with an immutable audit entry', async () => {
  const { service, store, audit } = setup();
  for (const actor of [maker, decider, reader]) {
    await expect(service.setNodeLock(actor, lock)).rejects.toMatchObject({ status: 403 });
  }
  await expect(service.listLockedNodes({ id: '', roles: [] }, {})).rejects.toMatchObject({ status: 401 });
  for (const change of [{ lock_reason: ' ' }, { lock_reason: 'x'.repeat(501) }, { target_kind: 'other' },
    { active: 'false' }, { locked_by: maker.id }]) {
    await expect(service.setNodeLock(admin, { ...lock, ...change })).rejects.toMatchObject({ status: 400 });
  }
  const row = await service.setNodeLock(admin, lock);
  expect(row).toMatchObject({ ...lock, lock_version: 0, locked_by: admin.id });
  expect(await service.listLockedNodes(reader, rule)).toEqual({ items: [row], nextOffset: null });
  const unlock = { ...rule, active: false, lock_version: 0 };
  await expect(service.setNodeLock(maker, unlock)).rejects.toMatchObject({ status: 403 });
  store.failAudit = true;
  await expect(service.setNodeLock(admin, unlock)).rejects.toThrow('transaction failure');
  expect(await store.one(TABLE.lockedNodes, rule)).toEqual(row);
  store.failAudit = false;
  const changes = await Promise.allSettled([service.setNodeLock(admin, unlock), service.setNodeLock(admin, unlock)]);
  expect(changes).toMatchObject([
    { status: 'fulfilled', value: { id: row.id, lock_version: 1, active: false } },
    { status: 'rejected', reason: { status: 409 } },
  ]);
  expect((await service.listLockedNodes(reader, {})).items).toEqual([]);
  expect((await service.listLockedNodes(reader, { active: false })).items).toHaveLength(1);
  expect(await service.setNodeLock(admin, { ...lock, lock_version: 1 })).toMatchObject({ id: row.id, lock_version: 2 });
  const entries = await audit();
  expect(entries.map(row => row.decision_trace_json.active)).toEqual([true, false, true]);
  expect(entries.every(row => row.action_name === 'setNodeLock')).toBe(true);
  expect(verifyAudit(entries)).toBe(true);
});

it('rechecks rule locks on approval and requires an explicit independent admin override', async () => {
  const { service, knowledge, store, audit } = setup();
  const { id } = await knowledge.proposeDraft(reader, draft);
  const request = { id, action: 'approve', lock_version: 0 };
  await service.setNodeLock(admin, lock);
  for (const [actor, override_lock] of [[decider, false], [maker, true], [admin, false]] as const) {
    await expect(knowledge.reviewDraft(actor, { ...request, override_lock })).rejects.toMatchObject({
      status: 409, message: expect.stringMatching(/lifecycle.*In review/),
    });
  }
  await expect(knowledge.reviewDraft(admin, { ...request, override_lock: 'true' })).rejects.toMatchObject({ status: 400 });
  expect(await store.one(TABLE.snippets, { id })).toMatchObject({ status: 'draft', lock_version: 0 });
  await expect(knowledge.reviewDraft(admin, { ...request, override_lock: true })).resolves.toMatchObject({ status: 'approved' });
  expect((await audit()).at(-1)).toMatchObject({
    action_name: 'reviewDraft', decision_trace_json: { override_lock: true, locked_targets: [rule] },
  });
  const next = await knowledge.proposeDraft(admin, draft);
  await expect(knowledge.reviewDraft(admin, { ...request, id: next.id, override_lock: true })).rejects.toMatchObject({ status: 403 });
  await expect(knowledge.reviewDraft(decider, { ...request, id: next.id, action: 'reject' })).resolves.toMatchObject({ status: 'rejected' });
  expect(verifyAudit(await audit())).toBe(true);
});

it('guards metric creation and changes without persisting override flags or bypassing version checks', async () => {
  const { service, metrics, audit } = setup();
  const target = { target_kind: 'metric', target_key: metric.metric_code };
  await service.setNodeLock(admin, { ...lock, ...target });
  await expect(metrics.upsertMetricView(maker, metric)).rejects.toMatchObject({ status: 409 });
  const view = await metrics.upsertMetricView(admin, { ...metric, override_lock: true });
  expect(view).not.toHaveProperty('override_lock');
  const update = { ...metric, display_name: 'Current size', lock_version: 0 };
  await expect(metrics.upsertMetricView(admin, update)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('In review') });
  await expect(metrics.upsertMetricView(maker, { ...update, override_lock: true })).rejects.toMatchObject({ status: 409 });
  await expect(metrics.upsertMetricView(admin, { ...update, override_lock: true, lock_version: 1 })).rejects.toThrow('Metric changed');
  await metrics.upsertMetricView(admin, { ...update, override_lock: true });
  expect((await audit()).at(-1)).toMatchObject({
    action_name: 'upsertMetricView', decision_trace_json: { override_lock: true, locked_targets: [target] },
  });
  await service.setNodeLock(admin, { ...target, active: false, lock_version: 0 });
  await expect(metrics.upsertMetricView(maker, { ...metric, lock_version: 1 })).resolves.toMatchObject({ lock_version: 2 });
  expect(verifyAudit(await audit())).toBe(true);
});

it('resolves entity aliases for both preview and approval and omits private fields from MCP', async () => {
  const { service, store, knowledge, preview } = setup();
  store.tables.set(TABLE.entities, [entity]);
  store.tables.set(TABLE.crosswalk, [{ id: 'link', urn, entity_id: SELECTED_ID }]);
  const { id } = await knowledge.proposeDraft(maker, { ...draft, target_entity_id: SELECTED_ID, scope: 'entity' });
  const args = { draft_id: id };
  expect(await knowledge.previewDraftImpact(reader, args)).toMatchObject({
    risk_level: 'low', affected_entities_count: 1, affected_relations_count: 0, locked_targets: [],
    summary: { scope: 'entity' },
  });
  await service.setNodeLock(admin, { ...lock, target_kind: 'entity', target_key: urn });
  const before = structuredClone(store.tables);
  const report = await knowledge.previewDraftImpact(reader, args);
  expect(report.risk_level).toBe('high');
  expect(report.locked_targets).toEqual([{ target_kind: 'entity', target_key: urn, lock_reason: lock.lock_reason }]);
  const response = await preview(args);
  expect(response).toMatchObject({ result: { content: [{ text: JSON.stringify(report) }] } });
  for (const field of [draft.content, admin.id, maker.id, 'visibility_roles_json', 'locked_by']) {
    expect(JSON.stringify(response)).not.toContain(field);
  }
  expect(store.tables).toEqual(before);
  await expect(knowledge.reviewDraft(decider, { id, action: 'approve', lock_version: 0 }))
    .rejects.toMatchObject({ status: 409, message: expect.stringContaining(urn) });
  await expect(preview({ ...args, domain_id: 'other' })).resolves.toMatchObject({ error: { code: -32602 } });
  const hidden = await knowledge.proposeDraft(maker, { ...draft, visibility_roles_json: [ROLE.steward] });
  await expect(preview({ draft_id: hidden.id })).rejects.toMatchObject({ status: 403 });
  await knowledge.reviewDraft(decider, { id, action: 'reject', lock_version: 0 });
  await expect(preview(args)).rejects.toMatchObject({ status: 403 });
});

it('counts unique current domain entities and edges and only visible active metrics, including linked codes', async () => {
  const { knowledge, store, registry, metrics, service } = setup();
  const { id } = await knowledge.proposeDraft(reader, draft);
  const args = { draft_id: id };
  store.tables.set(TABLE.entities, [
    entity, { ...entity, id: 'b', entity_id: 'b', canonical_code: 'second' },
    { ...entity, id: 'c', entity_id: 'c', owner_line: 'other' },
    { ...entity, id: 'd', entity_id: 'd', expired_at: 'past' },
  ]);
  const edge = { id: 'e', from_entity_id: SELECTED_ID, to_entity_id: 'b', expired_at: null };
  store.tables.set(TABLE.relations, [
    edge, { ...edge, id: 'f', from_entity_id: 'c' }, { ...edge, id: 'g', expired_at: 'past' },
  ]);
  registry.registerView({ ...metric, metric_code: 'private', visibility_roles_json: [ROLE.steward] });
  registry.registerView({ ...metric, metric_code: 'old', status: 'deprecated' });
  registry.registerView({ ...metric, metric_code: 'unrelated', domain_id: 'other' });
  await service.setNodeLock(admin, { ...lock, target_kind: 'metric', target_key: 'private' });
  expect(await knowledge.previewDraftImpact(reader, args)).toMatchObject({
    risk_level: 'low', affected_entities_count: 2, affected_relations_count: 2, affected_metrics: [], locked_targets: [],
  });
  await metrics.upsertMetricView(maker, metric);
  expect((await knowledge.previewDraftImpact(reader, args)).risk_level).toBe('medium');
  registry.registerView({ ...metric, metric_code: 'part', domain_id: 'other' });
  const report = await knowledge.previewDraftImpact(reader, args);
  expect(report.affected_metrics).toEqual([
    { metric_code: 'size', display_name: 'Size' }, { metric_code: 'part', display_name: 'Size' },
  ]);
  expect(report.summary).toMatchObject({ scope: 'domain', affected_metrics_count: 2 });
  expect((await knowledge.previewDraftImpact(maker, args)).risk_level).toBe('high');
});

it('counts visible same-domain approved overrides only for a modeled draft', async () => {
  const { knowledge, service, store } = setup();
  const row = await knowledge.proposeDraft(reader, draft);
  const args = { draft_id: row.id };
  const approved = { ...row, id: 'old', status: 'approved' };
  store.tables.set(TABLE.snippets, [
    row, approved, { ...approved, id: 'other', domain_id: 'other' },
    { ...approved, id: 'hidden', visibility_roles_json: [ROLE.admin] },
    { ...approved, id: 'different', snippet_key: 'different' },
  ]);
  expect(await knowledge.previewDraftImpact(reader, args)).toMatchObject({ risk_level: 'low', modeled_override_count: 0 });
  store.tables.get(TABLE.snippets)![0]!.layer = 'modeled';
  expect(await knowledge.previewDraftImpact(reader, args)).toMatchObject({ risk_level: 'medium', modeled_override_count: 1 });
  await service.setNodeLock(admin, lock);
  expect(await knowledge.previewDraftImpact(admin, args)).toMatchObject({
    risk_level: 'high', modeled_override_count: 2, locked_targets: [rule],
  });
});
