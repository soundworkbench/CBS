import { expect, it } from 'vitest';
import { EVIDENCE_GRADE, type MetricQueryRow } from '../src/contracts';
import { TABLE } from '../src/server/collections';
import { verifyAudit } from '../src/server/integrity';
import { KnowledgeService } from '../src/server/knowledge';
import { MetricQueryRegistry, MetricService } from '../src/server/metrics';
import { PolicyGateRegistry } from '../src/server/policy-gate';
import { OntologyService } from '../src/server/service';
import { evidence, maker, MemoryStore, SELECTED_ID } from './fixtures';

const forged = { evidence_grade: 'constitution_proved' };
const metric = { metric_code: 'count', display_name: 'Count', domain_id: 'catalog', source_view_key: 'ontology_entity_counts' };

it('derives knowledge grades from the approved layer independently of stored and submitted claims', async () => {
  expect(EVIDENCE_GRADE).toEqual(['constitution_proved', 'certified_rule', 'empirical_estimate']);
  const store = new MemoryStore();
  const knowledge = new KnowledgeService(store);
  const draft = { snippet_key: 'key', title: 'Title', domain_id: 'catalog', content: 'Content' };
  await expect(knowledge.proposeDraft(maker, { ...draft, ...forged })).rejects.toMatchObject({ status: 400 });
  const snippet = { ...draft, ...forged, provenance_json: forged, visibility_roles_json: [], status: 'approved' };
  store.tables.set(TABLE.snippets, [
    { ...snippet, id: 'a', layer: 'modeled' },
    { ...snippet, id: 'b', snippet_key: 'learned', layer: 'learned' },
  ]);
  store.tables.set(TABLE.entities, [{ ...forged, id: 'e', entity_id: SELECTED_ID, expired_at: null }]);
  store.tables.set(TABLE.metrics, [{ ...metric, ...forged, id: 'm', visibility_roles_json: [], status: 'active' }]);
  const hits = await knowledge.searchKnowledge(maker, {});
  expect(hits.snippets.map(row => row.evidence_grade)).toEqual(['certified_rule', 'empirical_estimate']);
  expect(hits.metrics[0]?.evidence_grade).toBe('certified_rule');
  expect(hits.entities[0]?.evidence_grade).toBe('certified_rule');
});

it('grades active views, query results and individual rows without accepting executor claims', async () => {
  const registry = new MetricQueryRegistry();
  const metrics = new MetricService(new MemoryStore(), registry);
  const query = { metric_code: metric.metric_code };
  await expect(metrics.upsertMetricView(maker, { ...metric, ...forged })).rejects.toMatchObject({ status: 400 });
  await expect(metrics.queryMetric(maker, { ...query, ...forged })).rejects.toMatchObject({ status: 400 });
  registry.registerView({ ...metric, measure_spec_json: forged });
  expect(await metrics.queryMetric(maker, query)).toMatchObject({
    evidence_grade: 'certified_rule', rows: [{ evidence_grade: 'certified_rule', value: 0 }],
  });
  const rows: (MetricQueryRow & typeof forged)[] = [
    { ...forged, dimensions: {}, value: 1 },
    { ...forged, dimensions: {}, value: 0, source_state: 'pending_data' },
    { ...forged, dimensions: { source_state: 'degraded' }, value: 0 },
    { ...forged, dimensions: {}, source_state: 'placeholder', value: 0 },
  ];
  registry.register('mixed', [], async () => rows);
  registry.registerView({ ...metric, metric_code: 'mixed', source_view_key: 'mixed' });
  const mixed = await metrics.queryMetric(maker, { metric_code: 'mixed' });
  expect(mixed.evidence_grade).toBe('empirical_estimate');
  expect(mixed.rows.map(row => row.evidence_grade)).toEqual([
    'certified_rule', 'empirical_estimate', 'empirical_estimate', 'empirical_estimate',
  ]);
  registry.registerView({ ...metric, metric_code: 'pending', measure_spec_json: { ...forged, source_state: 'pending_data' } });
  expect((await metrics.listMetrics(maker, {})).items.map(row => row.evidence_grade))
    .toEqual(['certified_rule', 'certified_rule', 'empirical_estimate']);
  expect(await metrics.queryMetric(maker, { metric_code: 'pending' })).toMatchObject({
    evidence_grade: 'empirical_estimate', rows: [{ evidence_grade: 'empirical_estimate' }],
  });
});

it('requires an actual policy decision for constitution_proved and audits both allow and deny', async () => {
  const gate = new PolicyGateRegistry();
  const service = new OntologyService(new MemoryStore(), false, undefined, gate);
  const payload = { ...evidence, provenance_json: forged };
  const input = { actor: maker, actionType: 'submitConflict', entityType: 'conflict', entityId: SELECTED_ID, payload };
  expect((await gate.evaluate(input)).evidence_grade).toBe('certified_rule');
  await expect(service.execute('submitConflict', maker, { payload, ...forged })).rejects.toMatchObject({ status: 400 });
  await expect(service.execute('submitConflict', maker, { payload })).resolves.toMatchObject({ evidence_grade: 'certified_rule' });
  const allow = { passed: true, violatedRules: [], proofHash: 'proof' };
  const unregister = gate.register(() => ({ ...allow, ...forged }));
  await expect(gate.evaluate(input)).rejects.toMatchObject({ status: 503 });
  unregister();
  gate.register(() => allow);
  await expect(service.execute('submitConflict', maker, { payload })).resolves.toMatchObject({ evidence_grade: 'constitution_proved' });
  gate.register(() => ({ passed: false, violatedRules: ['rule'], proofHash: 'denied' }));
  expect(await gate.evaluate(input)).toMatchObject({ passed: false, evidence_grade: 'constitution_proved' });
  await expect(service.execute('submitConflict', maker, { payload }))
    .rejects.toMatchObject({ status: 409, evidence_grade: 'constitution_proved' });
  const audit = (await service.listAudit(maker, {})).items.reverse();
  expect(audit.map(row => row.decision_trace_json.evidence_grade))
    .toEqual(['certified_rule', 'constitution_proved', 'constitution_proved']);
  expect(verifyAudit(audit)).toBe(true);
});
