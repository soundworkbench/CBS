import { describe, expect, it, vi } from 'vitest';
import type { Conflict, MetricQueryRow, OntologyEntity, Transition } from '../src/contracts';
import { ROLE, type Actor } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { statementHash } from '../src/server/conflict-workflow';
import { digest, verifyAudit } from '../src/server/integrity';
import { MetricQueryRegistry, MetricService } from '../src/server/metrics';
import { OntologyService } from '../src/server/service';
import { decider, evidence, maker, MemoryStore } from './fixtures';

// Legacy bridge difference: native.test.ts calls SQLite project lookup without an actor
// or team table. Actor-scoped reads require membership or the full-access exception.
// The bridge suites own that distinction. These scenarios use only synthetic store rows.
const collector = { id: 'system:collector-sync', roles: [ROLE.integration] };
const admin = { id: 'fixture-admin', roles: [ROLE.admin] };
const reader = { id: 'fixture-reader', roles: [ROLE.reader] };
const recordedAt = '2026-04-01T12:00:00.000Z';
const window = { valid_at: '2026-01-01T00:00:00.000Z', invalid_at: '2027-01-01T00:00:00.000Z' };

function setup() {
  const store = new MemoryStore();
  let time = Date.parse(recordedAt);
  const service = new OntologyService(store, false, () => new Date(time));
  const advance = () => { time += 5_000; };
  async function audit() {
    const entries = (await service.listAudit(maker, { limit: 100 })).items.reverse();
    expect(verifyAudit(entries)).toBe(true);
    expect(entries.map(entry => entry.seq_id)).toEqual(entries.map((_, i) => String(i + 1)));
    return entries;
  }
  async function refused(run: () => Promise<unknown>, error: { status: number; message?: string } | { message: string }) {
    const before = structuredClone(store.tables);
    await expect(run()).rejects.toMatchObject(error);
    expect(store.tables).toEqual(before);
  }
  return { store, service, advance, audit, refused };
}

const model = {
  urn: 'urn:plm:model:alpha', native_id: 'alpha', canonical_code: 'ALPHA', display_name: 'Alpha',
  ...window, provenance_json: { record: 'alpha-v1' },
};
const alias = { ...model, urn: 'urn:plm:model:alternate', native_id: 'alternate' };
const predecessor = {
  urn: 'urn:plm:model:beta', native_id: 'beta', canonical_code: 'BETA', display_name: 'Beta',
  ...window, provenance_json: { record: 'beta-v1' },
};
const edge = {
  from_urn: alias.urn, relation_type: 'succeeds', to_urn: predecessor.urn,
  ...window, attrs_json: { revision: 1 }, provenance_json: { record: 'edge-v1' },
};
const batch = {
  source_system: 'plm', entity_type: 'product_model', watermark_value: recordedAt,
  items: [model, alias, predecessor], relations: [edge],
};

describe('L0 ingestion and Entity360', () => {
  it('replays one source without changing identity, directed edges, temporal windows or lineage', async () => {
    const { service, store, advance, refused, audit } = setup();
    await refused(() => service.ingestBatch(reader, batch), { status: 403 });
    const first = await service.ingestBatch(collector, batch);
    expect(first).toMatchObject({
      sync_run: { status: 'completed', scanned_count: 3, upserted_count: 2, linked_count: 3, conflict_count: 0 },
      relations_upserted: 1, skipped_duplicates: 0,
    });
    const alpha = await service.getEntity360(reader, { urn: model.urn });
    const beta = await service.getEntity360(reader, { urn: predecessor.urn });
    const entity_id = alpha.entity.entity_id;
    expect(entity_id).not.toBe(beta.entity.entity_id);
    const temporal = { ...window, created_at: recordedAt, expired_at: null, lock_version: 0 };
    expect(alpha.entity).toMatchObject({
      ...temporal, canonical_code: model.canonical_code, status: 'active',
      provenance_json: { record: 'alpha-v1', source_system: 'plm' },
    });
    expect(alpha.crosswalks).toMatchObject([
      { entity_id, urn: model.urn, native_id: model.native_id, source_system: 'plm', is_primary: true },
      { entity_id, urn: alias.urn, native_id: alias.native_id, source_system: 'plm', is_primary: false },
    ]);
    expect(beta.crosswalks).toMatchObject([{ entity_id: beta.entity.entity_id, urn: predecessor.urn, is_primary: true }]);
    expect(alpha.outgoing_relations).toMatchObject([{
      ...temporal, from_entity_id: entity_id, to_entity_id: beta.entity.entity_id, relation_type: 'succeeds',
      from_canonical_code: 'ALPHA', to_canonical_code: 'BETA', attrs_json: edge.attrs_json,
      provenance_json: { record: 'edge-v1', source_system: 'plm' },
    }]);
    expect(beta.incoming_relations).toEqual(alpha.outgoing_relations);
    expect(alpha.incoming_relations).toEqual([]);
    expect(beta.outgoing_relations).toEqual([]);
    const before = structuredClone(store.tables);
    advance();
    const replay = await service.ingestBatch(collector, batch);
    expect(replay).toMatchObject({
      sync_run: { status: 'completed', scanned_count: 3, upserted_count: 0, linked_count: 0, conflict_count: 0 },
      relations_upserted: 0, skipped_duplicates: 4,
    });
    expect(replay.sync_run.id).not.toBe(first.sync_run.id);
    for (const table of [TABLE.entities, TABLE.crosswalk, TABLE.relations, TABLE.conflicts]) {
      expect(store.tables.get(table)).toEqual(before.get(table));
    }
    expect(await service.getEntity360(reader, { entity_id })).toEqual(alpha);
    expect(await service.getEntity360(reader, { urn: model.urn })).toEqual(alpha);
    expect(await service.getEntity360(reader, { urn: alias.urn })).toEqual(alpha);
    expect(await service.getEntity360(reader, { entity_id: beta.entity.entity_id })).toEqual(beta);
    expect((await service.listSyncRuns(reader, { source_system: 'plm' })).items).toEqual([replay.sync_run, first.sync_run]);
    expect(await audit()).toMatchObject([first, replay].map(run => ({
      action_name: 'ingestBatch', actor_user_id: collector.id, target_entity_id: run.sync_run.id,
      after_json: run.sync_run, decision_trace_json: {
        source_system: 'plm', watermark_value: recordedAt,
        skipped_duplicates: run.skipped_duplicates, relations_upserted: run.relations_upserted,
      },
    })));
  });

  it('closes only the old transaction windows when a source revises a model and edge', async () => {
    const { service, store, advance } = setup();
    await service.ingestBatch(collector, batch);
    const original = await service.getEntity360(reader, { urn: model.urn });
    const entity_id = original.entity.entity_id;
    const valid_at = '2026-03-01T00:00:00.000Z';
    advance();
    const next = await service.ingestBatch(collector, {
      ...batch,
      items: [{ ...model, valid_at, display_name: 'Alpha II', provenance_json: { record: 'alpha-v2' } }],
      relations: [{ ...edge, valid_at, attrs_json: { revision: 2 }, provenance_json: { record: 'edge-v2' } }],
    });
    expect(next).toMatchObject({ sync_run: { upserted_count: 1, linked_count: 0 }, relations_upserted: 1 });
    const created_at = next.sync_run.started_at;
    expect(created_at).toBe('2026-04-01T12:00:05.000Z');
    const current = await service.getEntity360(reader, { urn: alias.urn });
    const revised = { valid_at, invalid_at: window.invalid_at, created_at, expired_at: null, lock_version: 1 };
    expect(current.entity).toMatchObject({
      ...revised, entity_id, display_name: 'Alpha II', provenance_json: { record: 'alpha-v2', source_system: 'plm' },
    });
    expect(current.crosswalks).toEqual(original.crosswalks);
    expect(current.outgoing_relations).toMatchObject([{
      ...revised, from_entity_id: entity_id, to_entity_id: original.outgoing_relations[0]!.to_entity_id,
      attrs_json: { revision: 2 }, provenance_json: { record: 'edge-v2', source_system: 'plm' },
    }]);
    expect(store.tables.get(TABLE.entities)?.filter(row => row.entity_id === entity_id)).toEqual([
      { ...original.entity, expired_at: created_at }, current.entity,
    ]);
    expect(store.tables.get(TABLE.relations)).toMatchObject([
      { id: original.outgoing_relations[0]!.id, ...window, created_at: recordedAt, expired_at: created_at,
        lock_version: 0, provenance_json: { record: 'edge-v1', source_system: 'plm' } },
      { id: current.outgoing_relations[0]!.id, ...revised },
    ]);
  });
});

async function change(service: OntologyService, actor: Actor, row: Conflict, transition: Transition, extra: object = {}) {
  const { id, lock_version, statement_hash } = row;
  return await service.execute('applyConflictAction', actor, {
    payload: { id, lock_version, statement_hash, transition, ...extra },
  }) as Conflict;
}

async function assign(service: OntologyService, probability = evidence.match_probability) {
  const fresh = await service.execute('submitConflict', maker, {
    payload: { ...evidence, match_probability: probability },
  }) as Conflict;
  expect(fresh).toMatchObject({ state: 'new', assignee_role: null, created_by_user_id: maker.id });
  const hash = statementHash(fresh);
  expect(fresh.statement_hash).toBe(hash);
  const ack = await change(service, maker, fresh, 'ack');
  expect(ack).toMatchObject({ id: fresh.id, state: 'ack', lock_version: fresh.lock_version + 1, statement_hash: hash });
  const assigned = await change(service, maker, ack, 'assign', { assignee_role: ROLE.reviewer });
  expect(assigned).toMatchObject({
    id: fresh.id, state: 'assigned', assignee_role: ROLE.reviewer,
    lock_version: fresh.lock_version + 2, statement_hash: hash,
  });
  return assigned;
}

describe('L0 conflict decisions', () => {
  it('rejects superseded evidence even with the current version and commits the reviewed links and edge atomically', async () => {
    const { service, store, refused, audit } = setup();
    const line = await service.execute('upsertEntity', maker, { payload: {
      entity_type: 'product_line', canonical_code: 'LINE', display_name: 'Fixture line', ...window,
    } }) as OntologyEntity;
    const prior = await assign(service);
    const row = await assign(service, 0.81);
    expect(row.id).toBe(prior.id);
    expect(row.lock_version).toBe(5);
    expect(row.statement_hash).not.toBe(prior.statement_hash);
    const resolution = { resolution_payload_json: {
      action: 'create_master_entity', reason: 'Matched both source records',
      entity: { canonical_code: 'MATCH', display_name: 'Matched model' },
      urn: row.candidate_a_urn, link_urn: row.candidate_b_urn,
      relation: { relation_type: 'belongs_to_line', to_entity_id: line.entity_id },
    } };
    const resolve = (actor: Actor, extra = {}) => change(service, actor, row, 'resolve', { ...resolution, ...extra });
    await refused(() => resolve(decider, { statement_hash: prior.statement_hash }), { status: 409 });
    await refused(() => resolve(decider, { lock_version: prior.lock_version }), { status: 409 });
    await refused(() => resolve({ ...maker, roles: [ROLE.reviewer] }), { status: 403 });
    await refused(() => resolve(admin), { status: 403 });
    store.failAudit = true;
    await refused(() => resolve(decider), { message: 'fixture transaction failure' });
    store.failAudit = false;
    const resolved = await resolve(decider);
    expect(resolved).toMatchObject({
      id: row.id, state: 'resolved', lock_version: 6, statement_hash: row.statement_hash,
      decision_action: 'resolve', decided_by_user_id: decider.id, ...resolution,
    });
    expect((await service.listConflicts(reader, {})).items).toMatchObject([{ id: row.id, state: 'resolved', lock_version: 6 }]);
    const view = await service.getEntity360(reader, { urn: row.candidate_a_urn });
    expect(await service.getEntity360(reader, { urn: row.candidate_b_urn })).toEqual(view);
    const entity_id = view.entity.entity_id;
    expect(view.entity).toMatchObject({ canonical_code: 'MATCH', lock_version: 0, provenance_json: { conflict_id: row.id } });
    expect(view.crosswalks).toMatchObject([
      { entity_id, urn: row.candidate_a_urn, is_primary: true },
      { entity_id, urn: row.candidate_b_urn, is_primary: false },
    ]);
    expect(view.outgoing_relations).toMatchObject([{
      from_entity_id: entity_id, to_entity_id: line.entity_id, relation_type: 'belongs_to_line',
      provenance_json: { conflict_id: row.id }, lock_version: 0,
    }]);
    expect(view.open_conflicts).toEqual([]);
    const entries = await audit();
    expect(entries).toHaveLength(9);
    expect(entries.slice(-2)).toMatchObject([
      { action_name: 'resolveConflict.createMasterEntity', actor_user_id: decider.id, target_entity_id: entity_id,
        decision_trace_json: { conflict_id: row.id, action: 'create_master_entity' } },
      { action_name: 'applyConflictAction', actor_user_id: decider.id, target_entity_id: row.id,
        before_json: { state: 'assigned', lock_version: 5 }, after_json: { state: 'resolved', lock_version: 6 },
        decision_trace_json: { transition: 'resolve', statement_hash: row.statement_hash, created_entity_id: entity_id,
          relation_id: view.outgoing_relations[0]!.id, crosswalk_id: view.crosswalks[0]!.id } },
    ]);
    expect(view.recent_audit).toEqual([entries.at(-2)]);
  });

  it('records one concurrent winner and allows only that reviewer to undo the decision', async () => {
    const { service, store, audit, refused } = setup();
    await service.ingestBatch(collector, {
      source_system: 'reference', entity_type: evidence.entity_type,
      items: [{ ...model, urn: evidence.candidate_a_urn, native_id: 'sample-a' }],
    });
    const lookup = () => service.getEntity360(reader, { urn: evidence.candidate_a_urn });
    const row = await assign(service);
    expect(row.lock_version).toBe(2);
    const assigned = await lookup();
    expect(assigned.open_conflicts).toMatchObject([{ id: row.id, state: 'assigned', lock_version: 2 }]);
    const reviewers = [decider, { ...decider, id: 'fixture-alternate' }];
    const resolution = { resolution_payload_json: { action: 'ignore_false_positive', reason: 'Distinct models' } };
    const results = await Promise.allSettled(reviewers.map(actor => change(service, actor, row, 'resolve', resolution)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toMatchObject([{ reason: { status: 409 } }]);
    const index = results.findIndex(result => result.status === 'fulfilled');
    const winner = reviewers[index]!;
    const loser = reviewers[1 - index]!;
    const resolved = (await store.one<Conflict>(TABLE.conflicts, { id: row.id }))!;
    expect(resolved).toMatchObject({
      state: 'resolved', decision_action: 'resolve', lock_version: 3, decided_by_user_id: winner.id, ...resolution,
    });
    expect(results[index]).toMatchObject({ status: 'fulfilled', value: resolved });
    expect(await lookup()).toEqual({ ...assigned, open_conflicts: [] });
    await refused(() => change(service, loser, resolved, 'undo'), { status: 403 });
    const undone = await change(service, winner, resolved, 'undo');
    expect(undone).toMatchObject({
      id: row.id, state: 'assigned', lock_version: 4, statement_hash: row.statement_hash, assignee_role: ROLE.reviewer,
      decision_action: null, decided_by_user_id: null, resolution_payload_json: null,
    });
    expect((await service.listConflicts(reader, { state: 'assigned' })).items).toMatchObject([{ id: row.id, lock_version: 4 }]);
    const restored = await lookup();
    expect(restored.open_conflicts).toEqual([{ ...assigned.open_conflicts[0], lock_version: 4 }]);
    const entries = await audit();
    expect(entries).toHaveLength(6);
    expect(entries[0]?.action_name).toBe('ingestBatch');
    const events = entries.slice(1);
    expect(events.map(event => event.decision_trace_json.transition ?? event.action_name))
      .toEqual(['submitConflict', 'ack', 'assign', 'resolve', 'undo']);
    expect(events.map(event => event.actor_user_id)).toEqual([maker.id, maker.id, maker.id, winner.id, winner.id]);
    expect(events).toMatchObject(['new', 'ack', 'assigned', 'resolved', 'assigned'].map((state, lock_version) => ({
      target_entity_id: row.id, after_json: { state, lock_version, statement_hash: row.statement_hash },
    })));
    expect(events.at(-1)?.before_json).toEqual(resolved);
  });
});

const metric = {
  metric_code: 'catalog_size', domain_id: 'catalog', display_name: 'Catalog size',
  source_view_key: 'ontology_entity_counts', allowed_dimensions_json: ['owner_line'],
};
const target = { target_kind: 'metric', target_key: metric.metric_code };
const lock = { ...target, active: true, lock_reason: 'Source under review' };
const query = { metric_code: metric.metric_code, dimensions: ['owner_line'] };

describe('L0 locked metrics and evidence', () => {
  it('reads a locked view with missing source fields and keeps its visibility over the public registry default', async () => {
    const { store, service, refused } = setup();
    const registry = new MetricQueryRegistry();
    const metrics = new MetricService(store, registry);
    registry.registerView(metric);
    await service.ingestBatch(collector, batch);
    const spec = { source_state: 'pending_data', source_table: 'catalog', missing_fields: ['owner_line'] };
    const view = await metrics.upsertMetricView(maker, {
      ...metric, display_name: 'Pending catalog size', measure_spec_json: spec, visibility_roles_json: [ROLE.steward],
    });
    expect(view).toMatchObject({ source_view_key: metric.source_view_key, measure_spec_json: spec, lock_version: 0 });
    const locked = await service.setNodeLock(admin, lock);
    const before = structuredClone(store.tables);
    expect((await service.listLockedNodes(maker, target)).items).toEqual([locked]);
    expect((await metrics.listMetrics(maker, {})).items).toEqual([{ ...view, evidence_grade: 'empirical_estimate' }]);
    expect(await metrics.queryMetric(maker, query)).toEqual({
      ...query, display_name: view.display_name, evidence_grade: 'empirical_estimate',
      rows: [{ dimensions: { owner_line: null }, value: 2, evidence_grade: 'empirical_estimate' }],
    });
    expect((await metrics.listMetrics(reader, {})).items).toEqual([]);
    await refused(() => metrics.queryMetric(reader, query), { status: 403 });
    await refused(() => metrics.queryMetric(maker, { ...query, dimensions: ['status'] }), { status: 400 });
    expect(store.tables).toEqual(before);
  });

  it('preserves adapter source details and distinguishes zero from an absent measure despite claimed grades', async () => {
    const { store, service, refused } = setup();
    const registry = new MetricQueryRegistry();
    const metrics = new MetricService(store, registry);
    // An external adapter can omit the measure at runtime even though the typed contract requires it.
    const missing: Pick<MetricQueryRow, 'dimensions'> = { dimensions: { owner_line: 'missing' } };
    const rows: MetricQueryRow[] = [
      { dimensions: { owner_line: 'known' }, value: 0 },
      missing as MetricQueryRow,
      { dimensions: { owner_line: 'partial', source_state: 'degraded' }, value: 3 },
      { dimensions: { owner_line: 'backup' }, source_state: 'fallback', value: 1 },
      { dimensions: { owner_line: null }, source_state: 'placeholder', value: 0 },
    ];
    const execute = vi.fn(async () => rows.map(row => ({ ...row, evidence_grade: 'constitution_proved' })));
    registry.register('sample_source', ['owner_line'], execute);
    registry.registerView({ ...metric, source_view_key: 'sample_source', visibility_roles_json: [ROLE.steward] });
    await service.setNodeLock(admin, lock);
    const before = structuredClone(store.tables);
    await refused(() => metrics.queryMetric(reader, query), { status: 403 });
    expect(execute).not.toHaveBeenCalled();
    const result = await metrics.queryMetric(maker, query);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.evidence_grade).toBe('empirical_estimate');
    expect(result.rows).toEqual(rows.map((row, index) => ({
      ...row, evidence_grade: index === 0 ? 'certified_rule' : 'empirical_estimate',
    })));
    expect(result.rows[1]).not.toHaveProperty('value');
    expect(store.tables).toEqual(before);
  });

  it('requires an explicit admin override, checks the metric version and audits only committed changes', async () => {
    const { service, store, audit, refused } = setup();
    const metrics = new MetricService(store);
    const view = await metrics.upsertMetricView(maker, metric);
    expect(view.lock_version).toBe(0);
    await refused(() => service.setNodeLock(maker, lock), { status: 403 });
    const locked = await service.setNodeLock(admin, lock);
    expect(locked).toMatchObject({ ...lock, locked_by: admin.id, lock_version: 0 });
    const update = { ...metric, display_name: 'Revised catalog size', lock_version: view.lock_version };
    const override = { ...update, override_lock: true };
    await refused(() => metrics.upsertMetricView(reader, override), { status: 403 });
    for (const [actor, input] of [[maker, update], [maker, override], [admin, update]] as const) {
      await refused(() => metrics.upsertMetricView(actor, input), {
        status: 409, message: 'Locked metric catalog_size: Source under review',
      });
    }
    await refused(() => metrics.upsertMetricView(admin, { ...override, lock_version: 1 }), {
      status: 409, message: 'Metric changed. Reload before editing',
    });
    store.failAudit = true;
    await refused(() => metrics.upsertMetricView(admin, override), { message: 'fixture transaction failure' });
    store.failAudit = false;
    const revised = await metrics.upsertMetricView(admin, override);
    expect(revised).toMatchObject({ id: view.id, created_at: view.created_at, display_name: update.display_name, lock_version: 1 });
    expect(revised).not.toHaveProperty('override_lock');
    expect(store.tables.get(TABLE.metrics)).toEqual([revised]);
    await refused(() => metrics.upsertMetricView(admin, override), { status: 409 });
    expect((await service.listLockedNodes(reader, target)).items).toEqual([locked]);
    expect(await metrics.queryMetric(reader, { metric_code: metric.metric_code })).toMatchObject({
      display_name: update.display_name, evidence_grade: 'certified_rule',
      rows: [{ value: 0, dimensions: {}, evidence_grade: 'certified_rule' }],
    });
    expect(await audit()).toMatchObject([
      { action_name: 'upsertMetricView', actor_user_id: maker.id, target_entity_id: view.id,
        before_json: null, after_json: digest(view), decision_trace_json: { lock_version: 0 } },
      { action_name: 'setNodeLock', actor_user_id: admin.id, target_entity_id: locked.id,
        after_json: digest(locked), decision_trace_json: { ...target, active: true, lock_version: 0 } },
      { action_name: 'upsertMetricView', actor_user_id: admin.id, target_entity_id: view.id,
        before_json: digest(view), after_json: digest(revised),
        decision_trace_json: { lock_version: 1, override_lock: true, locked_targets: [target] } },
    ]);
  });
});
