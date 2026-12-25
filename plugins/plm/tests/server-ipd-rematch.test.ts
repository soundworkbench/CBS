import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import {
  CUSTOMER_FLOW_TEMPLATE, PRE_RESEARCH_FLOW_TEMPLATE, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE, TREND_DEV_FLOW_TEMPLATE,
  PUBLIC_RD_TASK_FLOW_TEMPLATE, rematchLegacyProjectsToTemplate, rollbackProjectTemplateRematch,
} from '../src/server/ipd';
import { resolveTemplateKey } from '../src/server/ipd/ipd-rematch-targets';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (def: unknown) => def }));

const actor = { userId: 'test-admin', role: 'admin' };

describe('重匹配内置模板', () => {
  it.each(([
    [TREND_DEV_FLOW_TEMPLATE, '立项', 'concept', 'node_2_1'],
    [PRODUCT_IMPROVEMENT_FLOW_TEMPLATE, '概念', 'plan', 'node_3_1'],
    [PRE_RESEARCH_FLOW_TEMPLATE, '立项', 'pr_charter', 'pr_1_1'],
    [PRE_RESEARCH_FLOW_TEMPLATE, '计划', 'pr_scheme', 'pr_2_1'],
    [PRE_RESEARCH_FLOW_TEMPLATE, '验证DVT', 'pr_prototype', 'pr_3_1'],
    [PUBLIC_RD_TASK_FLOW_TEMPLATE, '立项', 'pub_start', 'node_pub_1'],
    [PUBLIC_RD_TASK_FLOW_TEMPLATE, '开发EVT', 'pub_execute', 'node_pub_2'],
    [PUBLIC_RD_TASK_FLOW_TEMPLATE, '执行', 'pub_execute', 'node_pub_2'],
    [PUBLIC_RD_TASK_FLOW_TEMPLATE, '发布MP', 'pub_close', 'node_pub_3'],
    [CUSTOMER_FLOW_TEMPLATE, '开发EVT', 'custom_develop', 'customer_2_1'],
  ] as const).map(([template, stage, phase, first]) => ({ template, stage, phase, first })))(
    'maps $stage to $phase and restores the original flow', async ({ template, stage, phase, first }) => {
    const mock = createSchemaEnforcingMockDb();
    const db = mock as unknown as Database;
    const id = 'SAMPLE';
    const legacy = { work_item_id: id, name: '合成存量项目', stage, status: 'open', source: 'meegle', lock_version: 1,
      template_name: '旧流程', template_key: 'old' };
    await db.getCollection('rd_projects')!.model.create(legacy);
    await db.getCollection('rd_workflow_nodes')!.model.create({ project_work_item_id: id, node_key: 'old_node' });
    const live = () => mock._tables.get('rd_workflow_nodes')!.filter(n => !n.archived);
    const project = () => mock._tables.get('rd_projects')![0];
    const targetTemplate = template === CUSTOMER_FLOW_TEMPLATE ? '客户定制流程' : template.name;
    expect(resolveTemplateKey({ targetTemplateKey: template.templateKey })).toBe(template.templateKey);
    expect(resolveTemplateKey({ targetTemplate: template.name })).toBe(template.templateKey);
    const options = { projectIds: [id], targetTemplate };
    const preview = await rematchLegacyProjectsToTemplate(db, options, actor);
    expect(preview.items[0]).toMatchObject({ targetTemplateKey: template.templateKey, mapping: { targetPhaseKey: phase },
      newNodesCreated: template.nodes.length, activeNodesCount: 1 });
    expect(live().map(n => n.node_key)).toEqual(['old_node']);
    await rematchLegacyProjectsToTemplate(db, { ...options, dryRun: false }, actor);
    expect(project()).toMatchObject({ template_key: template.templateKey, template_name: template.name });
    expect(live().filter(n => !n.is_summary && n.status === 'in_progress').map(n => n.node_key)).toEqual([first]);
    await rollbackProjectTemplateRematch(db, { projectId: id, dryRun: false }, actor);
    expect(project()).toMatchObject({ template_key: 'old', template_name: '旧流程', stage });
    expect(live().map(n => n.node_key)).toEqual(['old_node']);
  });

  it('accepts the former application name on the source guard and rejects unknown targets', async () => {
    const db = createSchemaEnforcingMockDb() as unknown as Database;
    await db.getCollection('rd_projects')!.model.create({
      work_item_id: 'A', template_name: '应用开发流程', template_key: CUSTOMER_FLOW_TEMPLATE.templateKey, status: 'done',
    });
    const result = await rematchLegacyProjectsToTemplate(db, {
      projectIds: ['A'], requireTemplateName: '客户定制流程', targetTemplate: '预研开发流程',
    }, actor);
    expect(result.items[0]).toMatchObject({ doneNodesCount: 12, activeNodesCount: 0, mapping: { targetPhaseKey: 'pr_prototype' } });
    expect(() => resolveTemplateKey({ targetTemplate: '未注册模板' })).toThrow('目标模板不在重匹配白名单中');
  });
});
