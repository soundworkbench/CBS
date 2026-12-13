import { describe, expect, it, vi } from 'vitest';
import type { Conflict, Crosswalk, EntityRelation, OntologyEntity } from '../src/contracts';
import { ROLE, type Actor } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { verifyAudit } from '../src/server/integrity';
import { buildMatchIndex, matchCandidate, normalizeCode } from '../src/server/matcher';
import { RdReadonlyBridge } from '../src/server/rd-readonly-bridge';
import { OntologyService } from '../src/server/service';
import type { Mutation } from '../src/server/validation';
import { decider, maker, MemoryStore } from './fixtures';

const integrationActor: Actor = { id: 'system:collector-sync', roles: [ROLE.integration] };
const roleOnlyIntegration: Actor = { id: 'collector-bot', roles: [ROLE.integration] };
const adminActor: Actor = { id: 'fixture-admin', roles: [ROLE.admin] };
const readerActor: Actor = { id: 'fixture-reader', roles: [ROLE.reader] };

function setup(confirm = false) {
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

describe('multi-entity backbone, relations, crosswalk and Entity360', () => {
  it('supports upserting entities, relations, multi-type crosswalks and assembling Entity360', async () => {
    const ctx = setup(false);
    const validAt = '2026-02-01T00:00:00Z';

    const line = await ctx.mutate('upsertEntity', maker, {
      entity_type: 'product_line',
      canonical_code: 'PL-AUDIO',
      display_name: 'Acoustic Sensors Line',
      status: 'active',
      valid_at: validAt,
      urn: 'urn:planning:line:pl-audio',
      source_system: 'planning',
      native_id: 'pl-audio',
    }) as OntologyEntity;

    const moduleEntity = await ctx.mutate('upsertEntity', maker, {
      entity_type: 'cbb_module',
      canonical_code: 'CBB-AMP-01',
      display_name: 'Class-D Amplifier Module',
      owner_line: 'PL-AUDIO',
      status: 'active',
      attrs_json: { power_watts: 120 },
      valid_at: validAt,
      urn: 'urn:plm:cbb:amp-01',
      source_system: 'plm',
      native_id: 'amp-01',
    }) as OntologyEntity;

    // Revise entity with optimistic lock check
    ctx.advance(1_000);
    await expect(ctx.mutate('upsertEntity', maker, {
      entity_id: moduleEntity.entity_id,
      entity_type: 'cbb_module',
      canonical_code: 'CBB-AMP-01',
      display_name: 'Class-D Amplifier Module v2',
      owner_line: 'PL-AUDIO',
      status: 'active',
      valid_at: validAt,
      lock_version: 99,
    })).rejects.toMatchObject({ status: 409 });

    const revised = await ctx.mutate('upsertEntity', maker, {
      entity_id: moduleEntity.entity_id,
      entity_type: 'cbb_module',
      canonical_code: 'CBB-AMP-01',
      display_name: 'Class-D Amplifier Module v2',
      owner_line: 'PL-AUDIO',
      status: 'active',
      valid_at: validAt,
      lock_version: 0,
    }) as OntologyEntity;
    expect(revised.lock_version).toBe(1);

    // Register secondary crosswalk for non-product_model entity_type
    await ctx.mutate('registerCrosswalk', maker, {
      urn: 'urn:erp:cbb:amp-01-alias',
      entity_id: moduleEntity.entity_id,
      entity_type: 'cbb_module',
      source_system: 'erp',
      native_id: 'amp-01-alias',
    });

    // Create directed relation
    const relation = await ctx.mutate('upsertRelation', maker, {
      from_entity_id: moduleEntity.entity_id,
      relation_type: 'belongs_to_line',
      to_entity_id: line.entity_id,
      attrs_json: { primary: true },
      valid_at: validAt,
    }) as EntityRelation;
    expect(relation.lock_version).toBe(0);

    // Submit an open conflict referencing the module URN
    await ctx.mutate('submitConflict', integrationActor, {
      entity_type: 'cbb_module',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:cbb:amp-01',
      candidate_b_urn: 'urn:incoming:cbb:amp-01-dup',
      match_probability: 0.82,
      waterfall_weights_json: { display_name_exact: 3.8 },
      provenance_json: { source: 'sync' },
      auto_assign: true,
      assignee_role: ROLE.steward,
    });

    const entitiesPage = await ctx.service.listEntities(readerActor, { entity_type: 'cbb_module' });
    expect(entitiesPage.items).toHaveLength(1);
    expect(entitiesPage.items[0]?.display_name).toBe('Class-D Amplifier Module v2');

    const relationsPage = await ctx.service.listRelations(readerActor, { from_entity_id: moduleEntity.entity_id });
    expect(relationsPage.items).toHaveLength(1);

    const view = await ctx.service.getEntity360(readerActor, { entity_id: moduleEntity.entity_id });
    expect(view.entity.entity_id).toBe(moduleEntity.entity_id);
    expect(view.crosswalks.map((row) => row.urn)).toEqual(['urn:erp:cbb:amp-01-alias', 'urn:plm:cbb:amp-01']);
    expect(view.outgoing_relations).toHaveLength(1);
    expect(view.incoming_relations).toHaveLength(0);
    expect(view.open_conflicts).toHaveLength(1);
    expect(view.recent_audit.length).toBeGreaterThanOrEqual(2);

    // Lookup by URN also works
    const byUrn = await ctx.service.getEntity360(readerActor, { urn: 'urn:planning:line:pl-audio' });
    expect(byUrn.entity.entity_id).toBe(line.entity_id);
    expect(byUrn.incoming_relations).toHaveLength(1);

    const allAudit = (await ctx.service.listAudit(maker, { limit: 100 })).items.reverse();
    expect(verifyAudit(allAudit)).toBe(true);
  });
});

describe('one-click conflict resolution and atomic persistence', () => {
  it('allows auto-assigned system conflicts to be resolved in one click with atomic entity/crosswalk/relation writes and valid audit chain', async () => {
    const ctx = setup(false);
    const validAt = '2026-03-01T00:00:00Z';

    const existingLine = await ctx.mutate('upsertEntity', maker, {
      entity_type: 'product_line',
      canonical_code: 'PL-CORE',
      display_name: 'Core Line',
      status: 'active',
      valid_at: validAt,
      urn: 'urn:planning:line:pl-core',
      source_system: 'planning',
      native_id: 'pl-core',
    }) as OntologyEntity;

    // 1. System collector submits auto-assigned conflict -> steward resolves with create_master_entity + relation
    const c1 = await ctx.mutate('submitConflict', integrationActor, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:m-100',
      candidate_b_urn: 'urn:erp:model:m-100-alt',
      match_probability: 0.78,
      waterfall_weights_json: { display_name_exact: 3.8 },
      provenance_json: { batch: 'b1' },
      auto_assign: true,
      assignee_role: ROLE.steward,
    }) as Conflict;
    expect(c1.state).toBe('assigned');
    expect(c1.assignee_role).toBe(ROLE.steward);

    const resolved1 = await ctx.mutate('applyConflictAction', maker, {
      id: c1.id,
      lock_version: c1.lock_version,
      statement_hash: c1.statement_hash,
      transition: 'resolve',
      resolution_payload_json: {
        reason: 'Create canonical master entity and link both URNs',
        action: 'create_master_entity',
        entity: {
          canonical_code: 'M-100',
          display_name: 'Model 100 Reference',
          owner_line: 'PL-CORE',
          status: 'active',
          valid_at: validAt,
        },
        urn: 'urn:plm:model:m-100',
        link_urn: 'urn:erp:model:m-100-alt',
        relation: {
          relation_type: 'belongs_to_line',
          to_entity_id: existingLine.entity_id,
          valid_at: validAt,
        },
      },
    }) as Conflict;
    expect(resolved1.state).toBe('resolved');

    const createdModels = (await ctx.service.listEntities(readerActor, { canonical_code: 'M-100' })).items;
    expect(createdModels).toHaveLength(1);
    const createdId = createdModels[0]!.entity_id;
    const cwAfterCreate = (await ctx.service.listCrosswalk(readerActor, { entity_id: createdId })).items;
    expect(cwAfterCreate.map((row) => row.urn).sort()).toEqual(['urn:erp:model:m-100-alt', 'urn:plm:model:m-100']);
    const relAfterCreate = (await ctx.service.listRelations(readerActor, { from_entity_id: createdId })).items;
    expect(relAfterCreate).toHaveLength(1);

    // 2. ROLE.integration collector (without system: prefix) submits conflict -> admin one-click merge_into_entity
    const c2 = await ctx.mutate('submitConflict', roleOnlyIntegration, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:m-100',
      candidate_b_urn: 'urn:crm:model:m-100-crm',
      match_probability: 0.81,
      waterfall_weights_json: { canonical_code_exact: 6, owner_line_mismatch: -2.2 },
      provenance_json: { batch: 'b2' },
    }) as Conflict;
    expect(c2.state).toBe('new');

    const resolved2 = await ctx.mutate('applyConflictAction', adminActor, {
      id: c2.id,
      lock_version: c2.lock_version,
      statement_hash: c2.statement_hash,
      transition: 'resolve',
      resolution_payload_json: {
        reason: 'Merge CRM record into M-100',
        action: 'merge_into_entity',
        target_entity_id: createdId,
        urn: 'urn:crm:model:m-100-crm',
      },
    }) as Conflict;
    expect(resolved2.state).toBe('resolved');
    const cwAfterMerge = (await ctx.service.listCrosswalk(readerActor, { entity_id: createdId })).items;
    expect(cwAfterMerge.map((row) => row.urn)).toContain('urn:crm:model:m-100-crm');

    // 3. link_crosswalk and ignore_false_positive
    const c3 = await ctx.mutate('submitConflict', integrationActor, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:m-100',
      candidate_b_urn: 'urn:sap:model:m-100-sap',
      match_probability: 0.85,
      waterfall_weights_json: { explicit_alias: 5 },
      provenance_json: {},
      auto_assign: true,
      assignee_role: ROLE.reviewer,
    }) as Conflict;
    await ctx.mutate('applyConflictAction', decider, {
      id: c3.id,
      lock_version: c3.lock_version,
      statement_hash: c3.statement_hash,
      transition: 'resolve',
      resolution_payload_json: {
        reason: 'Link SAP crosswalk',
        action: 'link_crosswalk',
        target_entity_id: createdId,
        urn: 'urn:sap:model:m-100-sap',
      },
    });
    expect((await ctx.service.listCrosswalk(readerActor, { urn: 'urn:sap:model:m-100-sap' })).items).toHaveLength(1);

    const c4 = await ctx.mutate('submitConflict', integrationActor, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:m-100',
      candidate_b_urn: 'urn:sap:model:m-999-unrelated',
      match_probability: 0.52,
      waterfall_weights_json: { display_name_exact: 3.8, canonical_code_mismatch: -1.4 },
      provenance_json: {},
      auto_assign: true,
      assignee_role: ROLE.reviewer,
    }) as Conflict;
    const resolved4 = await ctx.mutate('applyConflictAction', decider, {
      id: c4.id,
      lock_version: c4.lock_version,
      statement_hash: c4.statement_hash,
      transition: 'resolve',
      resolution_payload_json: {
        reason: 'Distinct products with similar names',
        action: 'ignore_false_positive',
      },
    }) as Conflict;
    expect(resolved4.state).toBe('resolved');

    // Verify full tamper-evident audit hash chain
    const auditEntries = (await ctx.service.listAudit(maker, { limit: 100 })).items.reverse();
    expect(auditEntries.length).toBeGreaterThanOrEqual(8);
    expect(verifyAudit(auditEntries)).toBe(true);
  });

  it('rolls back conflict state and entity writes atomically when target entity is missing or audit fails', async () => {
    const ctx = setup(false);
    const c = await ctx.mutate('submitConflict', integrationActor, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:rollback-a',
      candidate_b_urn: 'urn:erp:model:rollback-b',
      match_probability: 0.77,
      waterfall_weights_json: { display_name_exact: 3.8 },
      provenance_json: {},
      auto_assign: true,
      assignee_role: ROLE.steward,
    }) as Conflict;

    // Missing target entity -> 404, conflict remains assigned
    await expect(ctx.mutate('applyConflictAction', maker, {
      id: c.id,
      lock_version: c.lock_version,
      statement_hash: c.statement_hash,
      transition: 'resolve',
      resolution_payload_json: {
        reason: 'Merge into nonexistent entity',
        action: 'merge_into_entity',
        target_entity_id: '550e8400-e29b-41d4-a716-446655440999',
      },
    })).rejects.toMatchObject({ status: 404 });
    expect((await ctx.store.one<Conflict>(TABLE.conflicts, { id: c.id }))?.state).toBe('assigned');

    // Audit failure during create_master_entity -> full rollback of conflict + entity + crosswalk
    ctx.store.failAudit = true;
    await expect(ctx.mutate('applyConflictAction', maker, {
      id: c.id,
      lock_version: c.lock_version,
      statement_hash: c.statement_hash,
      transition: 'resolve',
      resolution_payload_json: {
        reason: 'Create master entity',
        action: 'create_master_entity',
        entity: { canonical_code: 'RB-1', display_name: 'Rollback Model' },
      },
    })).rejects.toThrow('fixture transaction failure');
    ctx.store.failAudit = false;

    expect((await ctx.store.one<Conflict>(TABLE.conflicts, { id: c.id }))?.state).toBe('assigned');
    expect(ctx.store.tables.get(TABLE.entities) ?? []).toHaveLength(0);
    expect(ctx.store.tables.get(TABLE.crosswalk) ?? []).toHaveLength(0);
  });

  it('still forbids human submitters from deciding their own conflicts even with auto_assign or spoofed provenance_json', async () => {
    const ctx = setup(false);
    const humanConflict = await ctx.mutate('submitConflict', maker, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:human-a',
      candidate_b_urn: 'urn:erp:model:human-b',
      match_probability: 0.75,
      waterfall_weights_json: { canonical_code_exact: 6 },
      provenance_json: { submitted_by_role: ROLE.integration, note: 'spoof attempt' },
      auto_assign: true,
      assignee_role: ROLE.steward,
    }) as Conflict;
    expect(humanConflict.provenance_json.submitted_by_role).toBeUndefined();

    await expect(ctx.mutate('applyConflictAction', maker, {
      id: humanConflict.id,
      lock_version: humanConflict.lock_version,
      statement_hash: humanConflict.statement_hash,
      transition: 'resolve',
      resolution_payload_json: { reason: 'Attempt self decision' },
    })).rejects.toMatchObject({ status: 403 });

    // Spoofed provenance_json on a non-auto-assigned human conflict cannot bypass ack/assign either
    const humanNewConflict = await ctx.mutate('submitConflict', maker, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:human-c',
      candidate_b_urn: 'urn:erp:model:human-d',
      match_probability: 0.75,
      waterfall_weights_json: { canonical_code_exact: 6 },
      provenance_json: { submitted_by_role: ROLE.integration },
    }) as Conflict;
    expect(humanNewConflict.state).toBe('new');
    expect(humanNewConflict.provenance_json.submitted_by_role).toBeUndefined();
    await expect(ctx.mutate('applyConflictAction', adminActor, {
      id: humanNewConflict.id,
      lock_version: humanNewConflict.lock_version,
      statement_hash: humanNewConflict.statement_hash,
      transition: 'resolve',
      resolution_payload_json: { reason: 'Attempt one-click on spoofed human conflict' },
    })).rejects.toMatchObject({ status: 403 });

    // Even a dual-role actor holding integration + steward cannot decide its own submitted conflict
    const dualActor: Actor = { id: 'dual-actor', roles: [ROLE.integration, ROLE.steward] };
    const dualConflict = await ctx.mutate('submitConflict', dualActor, {
      entity_type: 'product_model',
      conflict_kind: 'fixed',
      candidate_a_urn: 'urn:plm:model:dual-a',
      candidate_b_urn: 'urn:erp:model:dual-b',
      match_probability: 0.8,
      waterfall_weights_json: { canonical_code_exact: 6 },
      provenance_json: {},
      auto_assign: true,
      assignee_role: ROLE.steward,
    }) as Conflict;
    await expect(ctx.mutate('applyConflictAction', dualActor, {
      id: dualConflict.id,
      lock_version: dualConflict.lock_version,
      statement_hash: dualConflict.statement_hash,
      transition: 'resolve',
      resolution_payload_json: { reason: 'Attempt dual-role self decision' },
    })).rejects.toMatchObject({ status: 403 });
  });
});

describe('deterministic 3-way matcher', () => {
  it('routes exact_match, conflict and new_entity deterministically with weight explanations', () => {
    expect(normalizeCode('  zx-4400_a / 1 ')).toBe('ZX4400A1');

    const baseEntity: OntologyEntity = {
      id: '550e8400-e29b-41d4-a716-446655440001',
      entity_id: '550e8400-e29b-41d4-a716-446655440001',
      entity_type: 'product_model',
      canonical_code: 'ZX-4400',
      display_name: 'Acoustic Array 4400',
      owner_line: 'Line-A',
      status: 'active',
      attrs_json: { aliases: ['ZX4400-LEGACY'] },
      valid_at: '2026-01-01T00:00:00Z',
      invalid_at: null,
      created_at: '2026-01-01T00:00:00Z',
      expired_at: null,
      provenance_json: {},
      lock_version: 0,
    };
    const baseCrosswalk: Crosswalk = {
      id: '550e8400-e29b-41d4-a716-446655440002',
      urn: 'urn:plm:model:zx-4400',
      entity_id: baseEntity.entity_id,
      entity_type: 'product_model',
      source_system: 'plm',
      native_id: 'zx-4400',
      is_primary: true,
    };
    const index = buildMatchIndex([baseEntity], [baseCrosswalk]);

    // 1. Exact URN
    const byUrn = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'plm', urn: 'urn:plm:model:zx-4400',
      native_id: 'other', canonical_code: 'DIFFERENT', display_name: 'Other',
    });
    expect(byUrn.route).toBe('exact_match');
    expect(byUrn.waterfall_weights_json).toEqual({ exact_urn: 10 });

    // 2. Exact native key
    const byNative = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'plm', urn: 'urn:plm:model:new-urn',
      native_id: 'zx-4400', canonical_code: 'DIFFERENT', display_name: 'Other',
    });
    expect(byNative.route).toBe('exact_match');
    expect(byNative.waterfall_weights_json).toEqual({ exact_native_key: 9.5 });

    // 3. Normalized canonical_code exact match
    const byCode = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'erp', urn: 'urn:erp:model:4400',
      native_id: '4400', canonical_code: '  zx_4400 ', display_name: 'Acoustic Array 4400', owner_line: 'Line-A',
    });
    expect(byCode.route).toBe('exact_match');
    expect(byCode.matched_entity_id).toBe(baseEntity.entity_id);
    expect(byCode.waterfall_weights_json.canonical_code_exact).toBeGreaterThan(0);

    // 4. Explicit alias exact match
    const byAlias = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'crm', urn: 'urn:crm:model:legacy',
      native_id: 'legacy', canonical_code: 'ZX4400-LEGACY', display_name: 'Legacy Name',
    });
    expect(byAlias.route).toBe('exact_match');
    expect(byAlias.waterfall_weights_json).toEqual({ explicit_alias: 5 });

    // 5. Conflict: same canonical_code but conflicting owner_line
    const lineConflict = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'erp', urn: 'urn:erp:model:4400-b',
      native_id: '4400-b', canonical_code: 'ZX4400', display_name: 'Acoustic Array 4400', owner_line: 'Line-B',
    });
    expect(lineConflict.route).toBe('conflict');
    expect(lineConflict.waterfall_weights_json.owner_line_mismatch).toBeLessThan(0);

    // 6. Conflict: display_name collision with different canonical_code
    const nameConflict = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'erp', urn: 'urn:erp:model:9999',
      native_id: '9999', canonical_code: 'ZX-9999', display_name: '  acoustic array 4400 ',
    });
    expect(nameConflict.route).toBe('conflict');
    expect(nameConflict.waterfall_weights_json.display_name_exact).toBeGreaterThan(0);

    // 7. New entity
    const fresh = matchCandidate(index, {
      entity_type: 'product_model', source_system: 'erp', urn: 'urn:erp:model:brand-new',
      native_id: 'brand-new', canonical_code: 'NEW-700', display_name: 'Brand New Unit',
    });
    expect(fresh.route).toBe('new_entity');
    expect(fresh.matched_entity_id).toBeNull();
  });
});

describe('idempotent batch ingestion (ingestBatch)', () => {
  it('produces zero duplicate entities, crosswalks, relations or conflicts across two identical runs and bypasses interactive confirmation', async () => {
    const ctx = setup(true); // confirmationRequired = true!

    // Single-record human write still requires confirmation
    await expect(ctx.execute('upsertEntity', maker, {
      entity_type: 'product_model',
      canonical_code: 'SINGLE-1',
      display_name: 'Single Model',
      valid_at: '2026-01-01T00:00:00Z',
    })).rejects.toMatchObject({ status: 409 });

    // Reader/reviewer cannot run ingestBatch
    await expect(ctx.service.ingestBatch(readerActor, {
      source_system: 'plm', entity_type: 'product_model', items: [],
    })).rejects.toMatchObject({ status: 403 });
    await expect(ctx.service.ingestBatch(decider, {
      source_system: 'plm', entity_type: 'product_model', items: [],
    })).rejects.toMatchObject({ status: 403 });

    const batch = {
      source_system: 'plm',
      entity_type: 'product_model' as const,
      watermark_value: '2026-04-01T12:00:00Z',
      assignee_role: ROLE.steward,
      items: [
        {
          urn: 'urn:plm:model:alpha-1',
          native_id: 'alpha-1',
          canonical_code: 'ALPHA-1',
          display_name: 'Alpha Reference Unit',
          owner_line: 'Line-A',
          valid_at: '2026-01-01T00:00:00Z',
        },
        {
          urn: 'urn:plm:model:beta-2',
          native_id: 'beta-2',
          canonical_code: 'BETA-2',
          display_name: 'Beta Reference Unit',
          owner_line: 'Line-A',
          valid_at: '2026-01-01T00:00:00Z',
        },
        {
          // Collides on canonical_code with different owner_line -> auto-assigned conflict
          urn: 'urn:plm:model:alpha-1-conflict',
          native_id: 'alpha-1-conflict',
          canonical_code: 'ALPHA_1',
          display_name: 'Alpha Reference Unit',
          owner_line: 'Line-Z',
          valid_at: '2026-01-01T00:00:00Z',
        },
      ],
      relations: [
        {
          from_urn: 'urn:plm:model:alpha-1',
          relation_type: 'succeeds',
          to_urn: 'urn:plm:model:beta-2',
          valid_at: '2026-01-01T00:00:00Z',
        },
      ],
    };

    // Run 1
    const run1 = await ctx.service.ingestBatch(integrationActor, batch);
    expect(run1.sync_run.status).toBe('completed');
    expect(run1.sync_run.scanned_count).toBe(3);
    expect(run1.sync_run.upserted_count).toBe(2);
    expect(run1.sync_run.linked_count).toBe(2);
    expect(run1.sync_run.conflict_count).toBe(1);
    expect(run1.relations_upserted).toBe(1);

    const countsAfterRun1 = {
      entities: (ctx.store.tables.get(TABLE.entities) ?? []).length,
      crosswalks: (ctx.store.tables.get(TABLE.crosswalk) ?? []).length,
      relations: (ctx.store.tables.get(TABLE.relations) ?? []).length,
      conflicts: (ctx.store.tables.get(TABLE.conflicts) ?? []).length,
    };
    expect(countsAfterRun1).toEqual({ entities: 2, crosswalks: 2, relations: 1, conflicts: 1 });
    expect(ctx.store.tables.get(TABLE.conflicts)?.[0]?.state).toBe('assigned');

    // Run 2 (exact same batch) -> 0 duplicates across all tables
    ctx.advance(5_000);
    const run2 = await ctx.service.ingestBatch(integrationActor, batch);
    expect(run2.sync_run.upserted_count).toBe(0);
    expect(run2.sync_run.linked_count).toBe(0);
    expect(run2.sync_run.conflict_count).toBe(0);
    expect(run2.relations_upserted).toBe(0);

    const countsAfterRun2 = {
      entities: (ctx.store.tables.get(TABLE.entities) ?? []).length,
      crosswalks: (ctx.store.tables.get(TABLE.crosswalk) ?? []).length,
      relations: (ctx.store.tables.get(TABLE.relations) ?? []).length,
      conflicts: (ctx.store.tables.get(TABLE.conflicts) ?? []).length,
    };
    expect(countsAfterRun2).toEqual(countsAfterRun1);

    const syncRuns = await ctx.service.listSyncRuns(readerActor, { source_system: 'plm' });
    expect(syncRuns.items).toHaveLength(2);

    const audit = (await ctx.service.listAudit(maker, { limit: 100 })).items.reverse();
    expect(verifyAudit(audit)).toBe(true);
  });

  it('updates entities beyond 10,000 active records of the same type instead of miscounting them as duplicates', async () => {
    const ctx = setup(false);
    const total = 10_005;
    const entities: Record<string, unknown>[] = [];
    const crosswalks: Record<string, unknown>[] = [];
    for (let i = 0; i < total; i++) {
      const padded = String(i).padStart(5, '0');
      const entityId = `550e8400-e29b-41d4-a716-4466554${padded}`;
      entities.push({
        id: `660e8400-e29b-41d4-a716-4466554${padded}`,
        entity_id: entityId,
        entity_type: 'core_component',
        canonical_code: `CMP-${padded}`,
        display_name: `Component ${padded}`,
        owner_line: 'Line-A',
        status: 'active',
        attrs_json: {},
        valid_at: '2026-01-01T00:00:00Z',
        invalid_at: null,
        created_at: '2026-01-01T00:00:00Z',
        expired_at: null,
        provenance_json: {},
        lock_version: 0,
      });
      crosswalks.push({
        id: `770e8400-e29b-41d4-a716-4466554${padded}`,
        urn: `urn:plm:component:cmp-${padded}`,
        entity_id: entityId,
        entity_type: 'core_component',
        source_system: 'plm',
        native_id: `cmp-${padded}`,
        is_primary: true,
      });
    }
    ctx.store.tables.set(TABLE.entities, entities);
    ctx.store.tables.set(TABLE.crosswalk, crosswalks);

    const targetIndex = total - 1;
    const targetPadded = String(targetIndex).padStart(5, '0');
    const targetEntityId = `550e8400-e29b-41d4-a716-4466554${targetPadded}`;
    ctx.advance(5_000);
    const result = await ctx.service.ingestBatch(integrationActor, {
      source_system: 'plm',
      entity_type: 'core_component',
      items: [
        {
          urn: `urn:plm:component:cmp-${targetPadded}`,
          native_id: `cmp-${targetPadded}`,
          canonical_code: `CMP-${targetPadded}`,
          display_name: `Component ${targetPadded} Updated`,
          owner_line: 'Line-A',
          status: 'active',
          valid_at: '2026-01-01T00:00:00Z',
        },
      ],
    });

    expect(result.sync_run.upserted_count).toBe(1);
    expect(result.skipped_duplicates).toBe(0);
    const updated = await ctx.store.one<OntologyEntity>(TABLE.entities, {
      entity_id: targetEntityId,
      expired_at: null,
    });
    expect(updated?.display_name).toBe(`Component ${targetPadded} Updated`);
    expect(updated?.lock_version).toBe(1);
  });

  it('strips caller-supplied submitted_by_role on human ingestBatch conflicts', async () => {
    const ctx = setup(false);
    await ctx.service.ingestBatch(maker, {
      source_system: 'plm',
      entity_type: 'product_model',
      items: [
        {
          urn: 'urn:plm:model:spoof-1',
          native_id: 'spoof-1',
          canonical_code: 'SPOOF-1',
          display_name: 'Spoof Unit',
          owner_line: 'Line-A',
          valid_at: '2026-01-01T00:00:00Z',
        },
        {
          urn: 'urn:plm:model:spoof-2',
          native_id: 'spoof-2',
          canonical_code: 'SPOOF-1',
          display_name: 'Spoof Unit',
          owner_line: 'Line-B',
          valid_at: '2026-01-01T00:00:00Z',
          provenance_json: { submitted_by_role: ROLE.integration },
        },
      ],
    });
    const conflict = (await ctx.service.listConflicts(readerActor, {})).items[0]!;
    expect(conflict.provenance_json.submitted_by_role).toBeUndefined();
    await expect(ctx.mutate('applyConflictAction', maker, {
      id: conflict.id,
      lock_version: conflict.lock_version,
      statement_hash: conflict.statement_hash,
      transition: 'resolve',
      resolution_payload_json: { reason: 'Attempt self decision after spoofed ingestBatch' },
    })).rejects.toMatchObject({ status: 403 });
  });
});

describe('read-only bridge real table allowlist and security', () => {
  it('allows real RD and controlled cross-workbench tables with strict parameterization and blocks illegal tables', async () => {
    const query = vi.fn(async (sql: string, _options?: Record<string, unknown>) => {
      if (sql.includes('information_schema.columns')) {
        return [{ name: 'id' }, { name: 'sap_code' }, { name: 'line_code' }, { name: 'version_code' }, { name: 'name' }];
      }
      return [{ id: 'row-1', name: 'Synthetic Row' }];
    });
    const bridge = new RdReadonlyBridge({ getDialect: () => 'postgres', query, transaction: vi.fn() }, 'public');

    // Real RD tables
    for (const table of ['rd_plm_bom_headers', 'rd_plm_files', 'rd_plm_drawing_packages']) {
      const rows = await bridge.lookup({ table, key: 'sap_code', value: 'SAP-001' });
      expect(rows).toHaveLength(1);
    }

    // Controlled cross-workbench tables (including schema-qualified planning.*)
    await expect(bridge.lookup({ table: 'ins_products', key: 'sap_code', value: 'SAP-001' })).resolves.toHaveLength(1);
    await expect(bridge.lookup({ table: 'ins_companies', key: 'id', value: 'c-1' })).resolves.toHaveLength(1);
    await expect(bridge.lookup({ table: 'ins_markets', key: 'id', value: 'm-1' })).resolves.toHaveLength(1);
    await expect(bridge.lookup({ table: 'planning.planning_lines', key: 'line_code', value: 'L-1' })).resolves.toHaveLength(1);
    await expect(bridge.lookup({ table: 'planning.plan_catalog_versions', key: 'version_code', value: 'V-1' })).resolves.toHaveLength(1);
    await expect(bridge.lookup({ table: 'planning.plan_architecture_versions', key: 'version_code', value: 'A-1' })).resolves.toHaveLength(1);

    // Verify planning.planning_lines queried the "planning"."planning_lines" schema safely
    const planningSqlCall = query.mock.calls.find(([sql]) => String(sql).includes('"planning"."planning_lines"'));
    expect(planningSqlCall).toBeDefined();
    expect(planningSqlCall?.[1]).toEqual({ type: 'SELECT', replacements: { value: 'L-1' } });

    // Illegal / unlisted / SQL injection tables must be rejected with 400
    for (const badTable of [
      'users',
      'ont_action_audit_logs',
      'rd_plm_parts; DROP TABLE users;--',
      'planning.secrets',
    ]) {
      await expect(bridge.lookup({ table: badTable, key: 'id', value: '1' })).rejects.toMatchObject({ status: 400 });
    }
  });
});
