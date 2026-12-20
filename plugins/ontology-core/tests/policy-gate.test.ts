import { expect, it, vi } from 'vitest';
import { ENTITY_TYPES, type Conflict } from '../src/contracts';
import { ROLE } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { digest, verifyAudit } from '../src/server/integrity';
import { PolicyGateRegistry, type PolicyGateEvaluator } from '../src/server/policy-gate';
import { OntologyService } from '../src/server/service';
import { evidence, maker, MemoryStore, SELECTED_ID } from './fixtures';

const integration = { id: 'fixture-source', roles: [ROLE.integration] };
const owner = { id: 'fixture-owner', roles: [ROLE.admin] };
const operation = 'upsertEntity';
const payload = {
  entity_type: 'organization', entity_id: SELECTED_ID, canonical_code: 'sample', display_name: 'Sample',
  valid_at: '2026-01-01T00:00:00.000Z',
};
const failed = { passed: false, violatedRules: ['missing_evidence'], proofHash: digest('failed') };
const passed = { passed: true, violatedRules: [], proofHash: digest('passed') };
const ownerOverride = { reason: 'Verified against the source record' };

function setup(required = true) {
  const store = new MemoryStore();
  const gate = new PolicyGateRegistry();
  const service = new OntologyService(store, required, undefined, gate);
  const audit = async () => (await service.listAudit(owner, {})).items.reverse();
  return { service, store, gate, audit };
}

it.each(['rd_project', 'business_case', 'hardware_baseline', 'test_station', 'failure_case'])(
  'projects %s through ingestion and prevents manual writes and reclassification', async entity_type => {
    expect(ENTITY_TYPES).toContain(entity_type);
    const { service } = setup(false);
    const batch = {
      source_system: 'fixture', entity_type,
      items: [{ urn: 'urn:fixture:sample', native_id: 'sample', canonical_code: 'sample', display_name: 'Sample' }],
    };
    await expect(service.ingestBatch(maker, batch)).rejects.toMatchObject({ status: 403 });
    await service.ingestBatch(integration, batch);
    const { items } = await service.listEntities(maker, { entity_type });
    expect(items).toMatchObject([{ entity_type, display_name: 'Sample' }]);
    const entity_id = items[0]!.entity_id;
    expect((await service.listCrosswalk(maker, { entity_type })).items).toMatchObject([{ entity_id }]);
    await expect(service.execute(operation, owner, { payload: { ...payload, entity_type } }))
      .rejects.toThrow('read-only');
    await expect(service.execute(operation, owner, { payload: { ...payload, entity_id } }))
      .rejects.toThrow('read-only');
    expect((await service.listEntities(maker, { entity_type })).items).toEqual(items);
  },
);

it('prevents implicit creation of a projection through conflict resolution', async () => {
  const { service, store } = setup(false);
  const row = await service.execute('submitConflict', integration, {
    payload: { ...evidence, entity_type: 'rd_project' },
  }) as Conflict;
  await expect(service.execute('applyConflictAction', owner, { payload: {
    id: row.id, transition: 'resolve', statement_hash: row.statement_hash, lock_version: 0,
    resolution_payload_json: {
      action: 'create_master_entity', reason: 'Check source',
      entity: { canonical_code: 'sample', display_name: 'Sample' },
    },
  } })).rejects.toThrow('read-only');
  expect(store.tables.has(TABLE.entities)).toBe(false);
  expect(store.tables.get(TABLE.conflicts)?.[0]?.state).toBe('new');
});

it('keeps the existing confirmation and audit format with no evaluator', async () => {
  const { service, audit } = setup();
  const { token } = await service.issue(maker, { operation, payload });
  await expect(service.execute(operation, maker, { payload, confirmation: token })).resolves.toMatchObject(payload);
  const entries = await audit();
  expect(entries[1]!.decision_trace_json).not.toHaveProperty('policyGate');
  expect(verifyAudit(entries)).toBe(true);
});

it('checks the owner and binding before evaluation, commits only denial evidence and keeps the token pending', async () => {
  const { service, store, gate, audit } = setup();
  const evaluate = vi.fn<PolicyGateEvaluator>(async () => ({ ...failed, summary: 'local engine output' }));
  const unregister = gate.register(evaluate);
  const { token } = await service.issue(maker, { operation, payload });
  const request = { payload, confirmation: token };
  await expect(service.execute(operation, owner, request)).rejects.toMatchObject({ status: 409 });
  await expect(service.execute(operation, maker, { ...request, payload: { ...payload, display_name: 'Other' } }))
    .rejects.toMatchObject({ status: 409 });
  expect(evaluate).not.toHaveBeenCalled();
  await expect(service.execute(operation, maker, request)).rejects.toThrow('Policy gate blocked');
  expect(evaluate).toHaveBeenCalledWith({
    actionType: operation, entityType: payload.entity_type, entityId: SELECTED_ID, actor: maker,
    payload: expect.objectContaining(payload),
  });
  expect(store.tables.has(TABLE.entities)).toBe(false);
  expect(store.tables.get(TABLE.confirmations)?.[0]?.status).toBe('pending');
  const entries = await audit();
  expect(entries[1]).toMatchObject({
    action_name: 'policyGateBlocked', actor_user_id: maker.id, before_json: null, after_json: null,
    decision_trace_json: { operation, policyGate: failed },
  });
  expect(JSON.stringify(entries)).not.toContain(token);
  expect(JSON.stringify(entries)).not.toContain('local engine output');
  expect(verifyAudit(entries)).toBe(true);
  unregister();
  await expect(service.execute(operation, maker, request)).resolves.toMatchObject(payload);
});

it('requires a privileged token owner and binds the explicit reason to issuance and execution', async () => {
  const { service, store, gate, audit } = setup();
  gate.register(() => failed);
  await expect(service.issue(maker, { operation, payload, ownerOverride })).rejects.toMatchObject({ status: 403 });
  await expect(service.issue(owner, { operation, payload, ownerOverride: { reason: ' ' } }))
    .rejects.toMatchObject({ status: 400 });
  const { token } = await service.issue(owner, { operation, payload, ownerOverride });
  const request = { payload, ownerOverride, confirmation: token };
  await expect(service.execute(operation, { ...maker, id: owner.id }, request)).rejects.toMatchObject({ status: 403 });
  await expect(service.execute(operation, owner, { ...request, ownerOverride: { reason: 'Changed' } }))
    .rejects.toMatchObject({ status: 409 });
  store.failAudit = true;
  await expect(service.execute(operation, owner, request)).rejects.toThrow('fixture transaction failure');
  expect(store.tables.has(TABLE.entities)).toBe(false);
  expect(store.tables.get(TABLE.confirmations)?.[0]?.status).toBe('pending');
  store.failAudit = false;
  await expect(service.execute(operation, owner, request)).resolves.toMatchObject({ ...payload, evidence_grade: 'certified_rule' });
  const entries = await audit();
  expect(entries[1]).toMatchObject({
    action_name: operation, actor_user_id: owner.id, decision_trace_json: { ownerOverride, policyGate: { ...failed, evidence_grade: 'constitution_proved' } },
  });
  expect(verifyAudit(entries)).toBe(true);
  await expect(service.execute(operation, owner, request)).rejects.toMatchObject({ status: 409 });
});

it('isolates evaluator inputs and retains all proofs even when confirmation is optional', async () => {
  const { service, gate, audit } = setup(false);
  gate.register(input => {
    Object.assign(input.payload, { display_name: 'Changed' });
    Object.assign(input.actor, { id: 'Changed' });
    return passed;
  });
  gate.register(input => input.actor.id === maker.id && input.payload.display_name === 'Sample' ? failed : passed);
  await expect(service.execute(operation, maker, { payload })).rejects.toThrow('Policy gate blocked');
  expect((await audit())[0]!.decision_trace_json.policyGate).toEqual({
    ...failed, evidence_grade: 'constitution_proved', proofHash: digest([passed, failed]), proofs: [passed, failed],
  });
  await expect(service.execute(operation, owner, { payload, ownerOverride })).rejects.toMatchObject({ status: 409 });
});

it('rejects unavailable or invalid evaluations even with an override', async () => {
  const { service, gate, store } = setup();
  const { token } = await service.issue(owner, { operation, payload, ownerOverride });
  for (const evaluator of [() => { throw new Error('engine error'); }, () => ({ ...passed, proofHash: '' })]) {
    const unregister = gate.register(evaluator);
    await expect(service.execute(operation, owner, { payload, confirmation: token, ownerOverride }))
      .rejects.toMatchObject({ status: 503 });
    unregister();
  }
  expect(store.tables.has(TABLE.entities)).toBe(false);
  expect(store.tables.get(TABLE.confirmations)?.[0]?.status).toBe('pending');
});

it('rechecks concurrent approvals in the transaction and records the successful proof once', async () => {
  const { service, gate, audit } = setup();
  gate.register(async () => passed);
  const { token } = await service.issue(maker, { operation, payload });
  const run = () => service.execute(operation, maker, { payload, confirmation: token });
  const results = await Promise.allSettled([run(), run()]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409 } });
  const entries = await audit();
  expect(entries).toHaveLength(2);
  expect(entries[1]!.decision_trace_json.policyGate).toEqual({ ...passed, evidence_grade: 'constitution_proved' });
  expect(verifyAudit(entries)).toBe(true);
});
