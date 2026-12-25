import type { Database } from '@nocobase/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import headers from '../src/server/collections/rd_plm_bom_headers';
import ecns from '../src/server/collections/rd_plm_ecns';
import {
  createNativeProject, evaluateTrGateReadiness, PRODUCT_DEV_FLOW_DELIVERABLES, PRODUCT_DEV_FLOW_NODES, seedIpdTemplatesAndPreReview,
} from '../src/server/ipd';
import { auditDeliverablesDimension, STAGE_MAPPING } from '../src/server/ai-prereview/audit-ipd-dimensions';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { createPlmVaultAndP3Actions } from '../src/server/plugin-vault-p3-actions';
import { createSchemaEnforcingMockDb, PDT_ACTOR } from './server-ipd-engine-test-helpers';
import type { PlmTrReadinessResponse } from '../src/shared/plm';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

describe('IPD review scope', () => {
  let db: Database;
  let projectId: string;
  const material = 'PART-REVIEW';
  const scope = (node_key: string) => ({ project_work_item_id: projectId, node_key });
  const model = (name: string) => db.getCollection(name)!.model;
  const outputs = (key: string) => PRODUCT_DEV_FLOW_NODES.find(n => n.nodeKey === key)!.deliverables!;

  beforeEach(async () => {
    const mock = createSchemaEnforcingMockDb();
    mock.collection(headers);
    mock.collection(ecns);
    db = mock as unknown as Database;
    await seedIpdTemplatesAndPreReview(db);
    const result = await createNativeProject(db, {
      name: '评审样机', lineName: '验证', grade: 'A', planningProductCode: material,
    }, PDT_ACTOR);
    projectId = result.project.workItemId;
  });

  async function card(nodeKey: string): Promise<PlmTrReadinessResponse> {
    const ctx: any = { action: { params: { projectId, nodeKey } } };
    await createPlmVaultAndP3Actions(db).trReadiness(ctx, async () => {});
    return ctx.body.data;
  }

  it('requires only the charter at review even when an activity already submitted it', async () => {
    const key = 'node_1_13';
    const names = outputs(key);
    expect(names).toEqual(['产品开发项目任务书', '任务书评审决议']);
    await model('rd_prereview_checklists').update({ verdict: 'pass' }, { where: scope(key) });
    const submit = (node: string, name: string) => model('rd_node_deliverables').create({
      ...scope(node), deliverable_name: name, artifact_kind: 'document',
      artifact_ref_id: node + name, last_verified_status: 'pass', is_required: true,
    });
    await submit('node_1_12', names[0]);
    const first = await evaluateTrGateReadiness(db, projectId, key);
    const required = ['必交交付件：产品开发项目任务书'];
    expect(first.checks.filter(c => c.source === 'deliverable').map(c => c.label)).toEqual(required);
    expect(first.blockers.filter(b => b.source === 'deliverable').map(b => b.label)).toEqual(required);
    await submit(key, names[0]);
    const ready = await evaluateTrGateReadiness(db, projectId, key);
    expect(ready.canPass).toBe(true);
    expect(ready.summary.failedChecks).toBe(0);
    const detail = await loadIpdProjectDetail(db, projectId);
    const review = detail.nodes.find(n => n.nodeKey === key)!;
    expect(review.deliverables.map(d => d.deliverableName)).toEqual([names[0]]);
    expect(review).toMatchObject({ progressDone: 1, progressTotal: 1 });
    expect(detail.nodes.find(n => n.nodeKey === 'node_1_1')?.progressDone).toBe(0);
  });

  it('honors an explicitly empty list without inheriting the stage catalog', async () => {
    const key = 'node_1_13';
    await model('rd_workflow_nodes').update({ raw_json: { preReviewStage: '立项', deliverables: [] } },
      { where: scope(key) });
    const result = await evaluateTrGateReadiness(db, projectId, key);
    expect(result.checks.filter(c => c.source === 'deliverable')).toEqual([]);
    expect(result.canPass).toBe(false);
  });

  it.each(['node_4_17', 'node_5_24'])('ignores legacy freeze rules at %s while retaining its required documents', async key => {
    const where = scope(key);
    const node = PRODUCT_DEV_FLOW_NODES.find(n => n.nodeKey === key)!;
    await model('rd_workflow_nodes').update({ raw_json: { ...node, autoRules: ['ebom_frozen', 'dvt_critical_zero'] } }, { where });
    await model('rd_prereview_checklists').update({ verdict: 'pass' }, { where });
    await model('rd_prereview_checklists').create({
      ...where, item_key: 'old_bom', stage: node.preReviewStage, title: '旧基线项',
      auto_rule: 'ebom_frozen', check_mode: 'auto_plm', verdict: 'fail', is_veto: true,
    });
    const before = await evaluateTrGateReadiness(db, projectId, key);
    expect(before.checks.filter(c => c.source === 'deliverable').map(c => c.label))
      .toEqual(outputs(key).map(name => '必交交付件：' + name));
    expect(before.blockers.some(b => b.label.includes('BOM清单'))).toBe(true);
    for (const name of outputs(key)) {
      const spec = PRODUCT_DEV_FLOW_DELIVERABLES
        .find(d => d.name === name && d.description?.startsWith(node.code + ' '))!;
      await model('rd_node_deliverables').create({
        ...where, deliverable_name: name, artifact_ref_id: 'REF-' + name,
        artifact_kind: name.includes('BOM') ? 'document' : spec.suggestedArtifactKind,
        auto_check_rule: name.includes('BOM') ? 'ebom_frozen' : null, last_verified_status: 'pass',
      });
    }
    const verdict = await evaluateTrGateReadiness(db, projectId, key);
    expect(verdict.checks.some(c => c.autoRule === 'ebom_frozen' || c.key === 'crit:old_bom')).toBe(false);
    expect(verdict.checks.find(c => c.autoRule === 'dvt_critical_zero')?.status).toBe('pass');
    expect(verdict.blockers).toEqual([]);
    expect(verdict.canPass).toBe(true);
    const detail = await loadIpdProjectDetail(db, projectId);
    expect(detail.nodes.find(n => n.nodeKey === key)?.criteria.some(c => c.itemKey === 'old_bom')).toBe(false);
    const result = await card(key);
    expect(result.checks.map(c => c.key)).toEqual(['openEcnsCleared', 'criticalDefectsCleared']);
    expect(result).toMatchObject({ overallStatus: 'pass', passedCount: 2, totalCount: 2 });
  });

  it('ignores the retired release slot in stored catalogs and audit rows only at release', () => {
    const product = PRODUCT_DEV_FLOW_DELIVERABLES.find(d => d.name.startsWith('产品资料（'))!;
    expect(product.description).toMatch(/^5\.24 /);
    const release = { ...product, stage: 'MP' as const, key: 'pdf26_6_15_5', description: '6.15 发布评审' };
    const audit = (node: string, stage: 'GA' | 'TR5') => auditDeliverablesDimension(
      { numericId: 1, canonicalKey: 'id:1', projectCode: projectId, projectName: '评审样机',
        productCode: material, templateKey: '', source: 'native' },
      stage, STAGE_MAPPING[stage],
      { state: 'ok', isEmptyTable: false, rows: [
        { ...scope(node), deliverable_name: product.name, last_verified_status: 'pending' },
        { ...scope(node), deliverable_name: '补充材料', last_verified_status: 'pass' },
      ] },
      { status: 'loaded', gateNodeKeysOverride: [node], deliverables: [product, release] },
    );
    expect(audit('node_6_15', 'GA')).toMatchObject({ mandatoryMissingCount: 0, dimension: { totalChecked: 1 } });
    expect(audit('node_5_24', 'TR5')).toMatchObject({ mandatoryMissingCount: 1, dimension: { totalChecked: 2 } });
  });

  it('requires an MP baseline on the project SAP BOM for both release views', async () => {
    const key = 'node_6_15';
    const check = async (status: 'pass' | 'fail') => {
      const verdict = await evaluateTrGateReadiness(db, projectId, key);
      const expected = { status, label: 'SAP 正式 BOM 基线已冻结' };
      expect(verdict.checks.find(c => c.key === 'plm:ebom_frozen')).toMatchObject(expected);
      expect(verdict.blockers.some(b => b.autoRule === 'ebom_frozen')).toBe(status === 'fail');
      const result = await card(key);
      expect(result.checks.find(c => c.key === 'bomBaselineFrozen')).toMatchObject(expected);
      expect(result.overallStatus).toBe(status);
    };
    const bom_key = 'SAP-REVIEW';
    await model('rd_plm_bom_headers').create({ bom_key, material, data_source: 'sap_live' });
    const freeze = (baseline_no: string, stage_tag: string, code: string, id: string) =>
      model('rd_plm_bom_baselines').create({ baseline_no, stage_tag, material: code, bom_key: id, product_id: id });
    await freeze('BL-LOW', 'DVT', material, bom_key);
    await freeze('BL-LOCAL', 'MP', material, 'LOCAL');
    await freeze('BL-OTHER', 'MP', 'OTHER', bom_key);
    await check('fail');
    await freeze('BL-RELEASE', 'MP', material, bom_key);
    await check('pass');
    expect((await card('node_6_14')).checks.some(c => c.key === 'bomBaselineFrozen')).toBe(false);
  });
});
