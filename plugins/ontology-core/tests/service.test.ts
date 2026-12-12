import { describe, expect, it, vi } from 'vitest';
import type { AuditEntry, Conflict } from '../src/contracts';
import { ROLE, resolveActor, type Actor } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { anchorAudit, verifyAnchor, verifyAudit } from '../src/server/integrity';
import { OntologyService } from '../src/server/service';
import type { Mutation } from '../src/server/validation';
import { decider, evidence, maker, MemoryStore } from './fixtures';

function context(confirm = true) {
  const store = new MemoryStore();
  let time = 1_800_000_000_000;
  const service = new OntologyService(store, confirm, () => new Date(time));
  const issue = (name: Mutation, actor: Actor, payload: unknown) => service.issue(actor, { operation: name, payload });
  const execute = (name: Mutation, actor: Actor, payload: unknown, confirmation?: string) =>
    service.execute(name, actor, { payload, confirmation });
  const mutate = async (name: Mutation, actor: Actor, payload: unknown) =>
    execute(name, actor, payload, confirm ? (await issue(name, actor, payload)).token : undefined);
  return { store, service, issue, execute, mutate, advance: (ms: number) => { time += ms; } };
}
function transition(row: Conflict, action: string, extra: object = {}) {
  return { id: row.id, lock_version: row.lock_version, statement_hash: row.statement_hash, transition: action, ...extra };
}

async function assigned(ctx: ReturnType<typeof context>) {
  const fresh = await ctx.mutate('submitConflict', maker, evidence) as Conflict;
  const acknowledged = await ctx.mutate('applyConflictAction', maker, transition(fresh, 'ack')) as Conflict;
  return await ctx.mutate('applyConflictAction', maker, transition(acknowledged, 'assign', {
    assignee_role: ROLE.reviewer,
  })) as Conflict;
}
const resolution = { resolution_payload_json: { reason: 'Compared synthetic sources' } };

it('intersects host roles with verified grants and never widens a token-scoped actor', () => {
  const grants = [ROLE.admin, 'planning_admin'];
  expect(resolveActor('fixture', 'member', undefined, grants).roles).toEqual([]);
  expect(resolveActor('fixture', 'planning_admin', [ROLE.admin], grants).roles).toEqual(['planning_admin']);
  expect(resolveActor('fixture', '__union__', grants, grants).roles).toEqual(grants);
  expect(resolveActor('fixture', '__union__', ['member'], grants).roles).toEqual([]);
  expect(resolveActor('fixture', '__union__', ['member', 'planning_admin'], grants).roles).toEqual(['planning_admin']);
  expect(resolveActor('fixture', 'member', undefined, grants, true).roles).toEqual([]);
  expect(resolveActor('fixture', '__union__', grants, grants, true).roles).toEqual([]);
  expect(resolveActor('fixture', 'planning_admin', grants, grants, true).roles).toEqual(['planning_admin']);
  expect(resolveActor('fixture', 'member', undefined, []).roles).toEqual([]);
  expect(resolveActor('fixture', 'anonymous', undefined, grants).roles).toEqual([]);
});

describe('authorized conflict review', () => {
  it('requires active membership and follows the four-state workflow', async () => {
    const ctx = context();
    const row = await ctx.mutate('submitConflict', maker, evidence) as Conflict;
    expect(row.state).toBe('new');
    await expect(ctx.mutate('applyConflictAction', decider, transition(row, 'assign', { assignee_role: ROLE.reviewer }))).rejects.toMatchObject({ status: 403 });
    await expect(ctx.mutate('applyConflictAction', maker, transition(row, 'assign', { assignee_role: ROLE.reviewer }))).rejects.toMatchObject({ status: 409 });
    const item = await assigned(ctx);
    expect(item.state).toBe('assigned');
    expect(item.lock_version).toBe(2);
    expect(resolveActor(maker.id, ROLE.admin, [ROLE.admin], maker.roles).roles).toEqual([]);
    expect(resolveActor(maker.id, '__union__', [ROLE.reviewer, ROLE.steward], maker.roles).roles).toEqual([ROLE.steward]);
    expect(() => ctx.service.listConflicts({ id: maker.id, roles: [] }, {})).toThrow('active role');
  });

  it('enforces separation of duties, assigned role, stale version and statement proof', async () => {
    const ctx = context(false);
    const row = await assigned(ctx);
    await expect(ctx.mutate('applyConflictAction', { ...maker, roles: [ROLE.reviewer] }, transition(row, 'resolve', resolution))).rejects.toMatchObject({ status: 403 });
    await expect(ctx.mutate('applyConflictAction', { id: 'fixture-admin', roles: [ROLE.admin] }, transition(row, 'resolve', resolution))).rejects.toMatchObject({ status: 403 });
    await expect(ctx.mutate('applyConflictAction', decider, transition(row, 'resolve', { ...resolution, lock_version: 1 }))).rejects.toMatchObject({ status: 409 });
    await expect(ctx.mutate('applyConflictAction', decider, transition(row, 'resolve', { ...resolution, statement_hash: 'a'.repeat(64) }))).rejects.toMatchObject({ status: 409 });
    const refreshed = await ctx.mutate('submitConflict', maker, { ...evidence, match_probability: 0.81 }) as Conflict;
    expect(refreshed.statement_hash).not.toBe(row.statement_hash);
    expect(refreshed.state).toBe('new');
    await expect(ctx.mutate('applyConflictAction', decider, transition(row, 'resolve', resolution))).rejects.toMatchObject({ status: 409 });
  });

  it('rejects a statement whose stored evidence no longer matches its hash', async () => {
    const ctx = context(false);
    const row = await assigned(ctx);
    const stored = ctx.store.tables.get(TABLE.conflicts)![0]!;
    stored.match_probability = 0.81;
    await expect(ctx.mutate('applyConflictAction', decider, transition(row, 'resolve', resolution)))
      .rejects.toMatchObject({ status: 409 });
  });

  it('allows one concurrent reviewer and supports an auditable undo', async () => {
    const ctx = context(false);
    const row = await assigned(ctx);
    const payload = transition(row, 'reject', resolution);
    const outcomes = await Promise.allSettled([
      ctx.mutate('applyConflictAction', decider, payload),
      ctx.mutate('applyConflictAction', { ...decider, id: 'fixture-alternate' }, payload),
    ]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected']);
    const rejected = (outcomes[0] as PromiseFulfilledResult<Conflict>).value;
    expect(rejected.decision_action).toBe('reject');
    await expect(ctx.mutate('applyConflictAction', { ...decider, id: 'fixture-alternate' }, transition(rejected, 'undo'))).rejects.toMatchObject({ status: 403 });
    expect(await ctx.mutate('applyConflictAction', decider, transition(rejected, 'undo'))).toMatchObject({
      state: 'assigned', decided_by_user_id: null, resolution_payload_json: null, lock_version: 4,
    });
  });
});

describe('confirmation and audit integrity', () => {
  it('binds owner, operation, target and exact payload, then rejects replay', async () => {
    const ctx = context();
    const issued = await ctx.issue('submitConflict', maker, evidence);
    const other = { ...maker, id: 'fixture-other' };
    await expect(ctx.execute('submitConflict', other, evidence, issued.token)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.execute('submitConflict', maker, { ...evidence, match_probability: 0.8 }, issued.token)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.execute('submitConflict', maker, { ...evidence, candidate_b_urn: 'urn:incoming:other' }, issued.token)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.execute('submitConflict', maker, evidence)).rejects.toMatchObject({ status: 409 });
    await expect(ctx.execute('submitConflict', maker, evidence, issued.token)).resolves.toMatchObject({ state: 'new' });
    await expect(ctx.execute('submitConflict', maker, evidence, issued.token)).rejects.toMatchObject({ status: 409 });
    expect(JSON.stringify([...ctx.store.tables])).not.toContain(issued.token);
  });

  it('rejects expired tokens and rolls back consumption if audit append fails', async () => {
    const ctx = context();
    const expired = await ctx.issue('submitConflict', maker, evidence);
    ctx.advance(300_000);
    await expect(ctx.execute('submitConflict', maker, evidence, expired.token)).rejects.toMatchObject({ status: 409 });
    const valid = await ctx.issue('submitConflict', maker, evidence);
    ctx.store.failAudit = true;
    await expect(ctx.execute('submitConflict', maker, evidence, valid.token)).rejects.toThrow('fixture transaction failure');
    expect(ctx.store.tables.get(TABLE.conflicts)).toBeUndefined();
    ctx.store.failAudit = false;
    await expect(ctx.execute('submitConflict', maker, evidence, valid.token)).resolves.toMatchObject({ state: 'new' });
  });

  it('consumes a confirmation exactly once across concurrent requests', async () => {
    const ctx = context();
    const { token } = await ctx.issue('submitConflict', maker, evidence);
    const outcomes = await Promise.allSettled([
      ctx.execute('submitConflict', maker, evidence, token), ctx.execute('submitConflict', maker, evidence, token),
    ]);
    expect(outcomes).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: { status: 409 } }]);
    expect(ctx.store.tables.get(TABLE.confirmations)).toMatchObject([{ status: 'consumed' }]);
    expect(verifyAudit((await ctx.service.listAudit(maker, {})).items.reverse())).toBe(true);
  });

  it('chains sequence and payload hashes, and verifies an external HMAC anchor', async () => {
    const ctx = context();
    const row = await assigned(ctx);
    await ctx.mutate('applyConflictAction', decider, transition(row, 'resolve', resolution));
    const entries = (await ctx.service.listAudit(maker, {})).items.reverse();
    expect(verifyAudit(entries)).toBe(true);
    expect(verifyAudit(entries.filter((_, index) => index !== 2))).toBe(false);
    const changed = structuredClone(entries);
    changed[1]!.decision_trace_json.confirmed = false;
    expect(verifyAudit(changed)).toBe(false);
    const head: AuditEntry = entries.at(-1)!;
    const key = Buffer.alloc(32, 6);
    try {
      vi.stubEnv('ONTOLOGY_AUDIT_ANCHOR_KEY', undefined);
      expect(() => anchorAudit(head)).toThrow('ONTOLOGY_AUDIT_ANCHOR_KEY');
      vi.stubEnv('ONTOLOGY_AUDIT_ANCHOR_KEY', 'invalid');
      expect(() => anchorAudit(head)).toThrow('ONTOLOGY_AUDIT_ANCHOR_KEY');
      vi.stubEnv('ONTOLOGY_AUDIT_ANCHOR_KEY', key.toString('hex'));
      const anchor = anchorAudit(head);
      expect(verifyAnchor(head, key, anchor)).toBe(true);
      expect(verifyAnchor(head, Buffer.alloc(32, 7), anchor)).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

it('preserves logical identities and effective windows across model and SKU revisions', async () => {
  const ctx = context(false);
  const product = { model_code: 'ZX4400', product_line: 'Sensors', status: 'active', valid_at: '2026-01-10T00:00:00Z' };
  const registration = await ctx.mutate('registerModel', maker, {
    urn: 'urn:reference:model-zx', source_system: 'reference', native_id: 'model-zx', product,
  }) as { model: { entity_id: string } };
  const entity_id = registration.model.entity_id;
  ctx.advance(1_000);
  await ctx.mutate('reviseModel', maker, { entity_id, lock_version: 0, product: { ...product, status: 'retired' } });
  await expect(ctx.mutate('reviseModel', maker, { entity_id, lock_version: 0, product })).rejects.toMatchObject({ status: 409 });
  const revisions = ctx.store.tables.get(TABLE.models)!;
  expect(revisions[0]?.expired_at).toBe(revisions[1]?.created_at);
  expect(revisions[1]).toMatchObject({ entity_id, status: 'retired', lock_version: 1, expired_at: null });
  await ctx.mutate('registerCrosswalk', maker, { entity_id, urn: 'urn:source:alias', entity_type: 'product_model', source_system: 'incoming', native_id: 'alias' });
  expect((await ctx.service.listCrosswalk(maker, { entity_id })).items.map((row) => row.is_primary)).toEqual([true, false]);
  const link = { model_id: entity_id, source_system: 'incoming', source_sku: 'Z-44', match_confidence: 0.99, match_method: 'manual', valid_at: product.valid_at };
  await ctx.mutate('registerSkuLink', maker, link);
  await ctx.mutate('registerSkuLink', maker, { ...link, sap_code: 'ZX-4400' });
  const versions = ctx.store.tables.get(TABLE.links)!;
  expect(versions[0]?.expired_at).toBe(versions[1]?.created_at);
  expect(versions[1]?.model_id).toBe(entity_id);
  await expect(ctx.mutate('registerSkuLink', maker, { ...link, invalid_at: '2026-01-01T00:00:00Z' })).rejects.toMatchObject({ status: 400 });
});
