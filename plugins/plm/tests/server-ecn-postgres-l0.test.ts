import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOM_SUBSTITUTE_COLLECTIONS } from '../src/server/bom-substitute/collections';
import { DRAFT_EBOM_COLLECTIONS } from '../src/server/draft-ebom/collections';
import { ECN_IMPACT_COLLECTIONS, executeMassReplace, runMassReplacePreview } from '../src/server/ecn-impact';
import parts from '../src/server/collections/rd_plm_parts';
import bom from '../src/server/collections/rd_plm_bom_rows';
import baselines from '../src/server/collections/rd_plm_bom_baselines';
import certs from '../src/server/collections/rd_plm_compliance_certs';
import ecns from '../src/server/collections/rd_plm_ecns';
import ecrs from '../src/server/collections/rd_plm_ecrs';
import { sample } from './fixtures/engineering-sample';
import { actors, pgFixture } from './helpers/cbs2-l0-fixture';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const pg = new PGlite();
const definitions = [parts, bom, baselines, certs, ecns, ecrs,
  ...DRAFT_EBOM_COLLECTIONS, ...BOM_SUBSTITUTE_COLLECTIONS, ...ECN_IMPACT_COLLECTIONS];
let fixture: Awaited<ReturnType<typeof pgFixture>>;
const { partA: X, partB: Y, sharedAssembly: shared, exA: ex, standardProduct: ordinary } = sample;
const actor = { userId: actors.admin.userId, name: 'admin' };
const roles = ['plm_admin'];
const pair = { old_sap_code: X, new_sap_code: Y };
const input = { ...pair, target_parents: [ex], ecn_no: 'ECN-EX' };
const headers = 'rd_plm_draft_boms';
const lines = 'rd_plm_draft_bom_rows';
const subs = 'rd_plm_bom_substitutes';
const audits = 'rd_plm_substitute_audits';
const jobs = 'rd_plm_mass_replace_jobs';
const read = (table: string) => fixture.model(table).findAll();
const snapshot = () => Promise.all([headers, lines, subs, audits, jobs, bom.name, baselines.name, parts.name].map(read));

beforeAll(async () => {
  fixture = await pgFixture(pg, definitions);
});

beforeEach(async () => {
  await pg.exec('TRUNCATE ' + definitions.map(d => d.name).join(',') + ' RESTART IDENTITY');
  const { model } = fixture;
  for (const [sap_code, product_type] of [
    [X, sample.partGroup], [Y, sample.partGroup], [shared, sample.assemblyGroup],
    [ex, sample.finishedGroup], [ordinary, sample.finishedGroup],
  ]) {
    await model(parts.name).create({ sap_code, name: sap_code, product_type, tool: 'SAP' });
  }
  for (const [parent_material, child_material] of [[shared, X], [ex, shared], [ordinary, shared]]) {
    await model(bom.name).create({ product_id: parent_material, product_name: parent_material,
      parent_material, child_material, sap_code: child_material, data_source: 'sap_live' });
  }
  await model(certs.name).create({ material: ex, cert_type: '防爆Ex', cert_no: 'EX-L0', status: 'valid' });
  await model(baselines.name).create({ baseline_no: 'BL-L0', name: '冻结基线', material: ex, stage_tag: 'DVT' });
  for (const [draft_code, planning_model_code, status] of [
    ['D-A', ex, 'draft'], ['D-B', ordinary, 'draft'], ['D-F', ex, 'frozen'],
  ]) {
    const draft = await model(headers).create({ draft_code, planning_model_code, product_name: draft_code, status });
    await model(lines).create({ draft_bom_id: draft.id, sap_code: X, part_name: X });
  }
  // Keep the impact list broad so only explicit, directional approval can authorize each parent.
  const affected = [ex, ordinary];
  for (const [suffix, target_parents] of [
    ['EX', affected], ['OTHER', [ordinary]], ['PARTIAL', [ex]],
  ] as const) {
    const ecn_no = 'ECN-' + suffix;
    const ecr_no = 'ECR-' + suffix;
    await model(ecns.name).create({ ecn_no, title: suffix, status: '已生效', source_ecr_no: ecr_no,
      changes_json: [{ op: '替换', ...pair, target_parents }], impact_json: affected });
    await model(ecrs.name).create({ ecr_no, title: suffix, reason_type: '替换', status: 'converted',
      converted_ecn_no: ecn_no, target_materials_json: [X, Y], affected_products_json: affected.map(material => ({ material })) });
  }
});

afterAll(async () => { await pg.close(); });

describe('P0-R06 / L0-P46 / L0-P49 PostgreSQL 共用子装配替料', () => {
  it('只批准防爆成品时，允许其草稿替料但跳过波及普通成品的共享行', async () => {
    const result = await executeMassReplace(fixture.db, { ...input, ecn_no: 'ECN-PARTIAL' }, actor, roles);
    expect(result).toMatchObject({
      total_draft_rows_updated: 1, total_local_substitutes_written: 0,
      applied_parents: [{ parent_sap_code: ex, draft_bom_ids: [1], local_substitute_action: 'skipped',
        local_substitute_skip_reason: expect.stringContaining(ordinary) }],
    });
    expect(await read(subs)).toEqual([]);
    expect(await read(audits)).toEqual([]);
  });

  it('错误父件不获放行，精确批准只改指定草稿和共用行的局部替代', async () => {
    const { db } = fixture;
    const wrong = { ...input, ecn_no: 'ECN-OTHER' };
    const before = await snapshot();
    const preview = await runMassReplacePreview(db, wrong, actor, roles);
    expect(preview.ex_blocked_parents).toMatchObject([{ parent_sap_code: ex }]);
    expect(preview.eligible_parents).toEqual([]);
    expect(await executeMassReplace(db, wrong, actor, roles)).toMatchObject({
      status: 'partial_blocked', applied_parents: [], total_draft_rows_updated: 0, total_local_substitutes_written: 0,
    });
    expect((await snapshot()).slice(0, 4)).toEqual(before.slice(0, 4));
    const ok = await runMassReplacePreview(db, input, actor, roles);
    expect(ok.eligible_parents).toMatchObject([{ parent_sap_code: ex, draft_rows_matched: 1, override_ecr_no: 'ECR-EX' }]);
    expect(await executeMassReplace(db, input, actor, roles)).toMatchObject({
      status: 'executed', total_draft_rows_updated: 1, total_local_substitutes_written: 1,
      applied_parents: [{ parent_sap_code: ex, draft_bom_ids: [1], local_substitute_action: 'created' }],
    });
    const after = await snapshot();
    expect(after[0][0]).toMatchObject({ draft_code: 'D-A', lock_version: 2, status: 'draft' });
    expect(after[1][0]).toMatchObject({ draft_bom_id: 1, sap_code: Y, lock_version: 2 });
    expect(after[0].slice(1)).toEqual(before[0].slice(1));
    expect(after[1].slice(1)).toEqual(before[1].slice(1));
    expect(after[2]).toMatchObject([{ scope: 'local_row', bom_row_id: 1, parent_sap_code: shared,
      primary_sap_code: X, substitute_sap_code: Y, approval_ecr_no: 'ECR-EX', lock_version: 1 }]);
    expect(after[3]).toMatchObject([{ action: 'add_substitute', result: 'allowed', parent_sap_code: shared }]);
    expect(after.slice(5)).toEqual(before.slice(5));
  });

  it('执行侧候选过期时，加锁复查识别预演后提交的冻结', async () => {
    const { db, model } = fixture;
    const preview = await runMassReplacePreview(db, input, actor, roles);
    expect(preview.eligible_parents).toMatchObject([{ draft_rows_matched: 1 }]);
    const candidates = await model(headers).findAll({ where: { status: 'draft' } });
    await pg.transaction(async tx => {
      await tx.query("UPDATE rd_plm_draft_boms SET status='frozen', lock_version=2 WHERE id=1");
    });
    const frozen = await snapshot();
    // PGlite has one connection. Replay only the stale candidate scan, keeping FOR UPDATE live.
    const scan = vi.spyOn(model(headers), 'findAll').mockResolvedValueOnce(candidates);
    const lock = vi.spyOn(model(headers), 'findOne');
    try {
      await expect(executeMassReplace(db, input, actor, roles))
        .rejects.toMatchObject({ status: 409, code: 'DRAFT_BOM_CONCURRENTLY_FROZEN' });
      expect(lock).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 1 }, lock: 'UPDATE' }));
    } finally {
      scan.mockRestore();
      lock.mockRestore();
    }
    expect(await snapshot()).toEqual(frozen);
  });

  it('替代已写入后审计失败，草稿、替代、审计和执行记录一起回滚', async () => {
    const { db } = fixture;
    await runMassReplacePreview(db, input, actor, roles);
    const before = await snapshot();
    await pg.exec(`
      CREATE FUNCTION fail_l0_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM rd_plm_bom_substitutes WHERE bom_row_id=1)
          AND EXISTS (SELECT 1 FROM rd_plm_draft_bom_rows WHERE id=1 AND lock_version=2)
        THEN RAISE EXCEPTION 'l0 audit insert failed';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER l0_audit BEFORE INSERT ON rd_plm_substitute_audits
        FOR EACH ROW EXECUTE FUNCTION fail_l0_audit();
    `);
    try {
      await expect(executeMassReplace(db, input, actor, roles)).rejects.toThrow('l0 audit insert failed');
    } finally {
      await pg.exec('DROP TRIGGER l0_audit ON rd_plm_substitute_audits; DROP FUNCTION fail_l0_audit()');
    }
    expect(await snapshot()).toEqual(before);
    expect(await read(audits)).toEqual([]);
    expect(await read(jobs)).toMatchObject([{ status: 'previewed' }]);
  });
});
