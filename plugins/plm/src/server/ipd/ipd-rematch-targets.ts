import type { Database } from '@nocobase/database';
import { buildLockTxOpts, IpdServiceError, requireCollection, runInTransaction, toPlainRow } from './ipd-error';
import { currentTemplateName } from '../../shared/ipd/customerFlowTemplate';
import {
  CBB_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE, PRODUCT_DEV_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE,
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE, PRE_RESEARCH_FLOW_TEMPLATE, PUBLIC_RD_TASK_FLOW_TEMPLATE, TREND_DEV_FLOW_TEMPLATE,
} from './pmo-prereview-seed';

const allowed = [PRODUCT_DEV_FLOW_TEMPLATE, CUSTOMER_FLOW_TEMPLATE, SOFTWARE_FLOW_TEMPLATE, CBB_FLOW_TEMPLATE,
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE, PRE_RESEARCH_FLOW_TEMPLATE, TREND_DEV_FLOW_TEMPLATE, PUBLIC_RD_TASK_FLOW_TEMPLATE];

export function resolveTemplateKey(input: { targetTemplate?: string; targetTemplateKey?: string }) {
  const selector = input.targetTemplate ?? input.targetTemplateKey ?? PRODUCT_DEV_FLOW_TEMPLATE.templateKey;
  const template = allowed.find(t => t.templateKey === selector || t.name === currentTemplateName(selector));
  if (!template) throw new IpdServiceError('TEMPLATE_NOT_FOUND', 404, '目标模板不在重匹配白名单中');
  return template.templateKey;
}

// Work item IDs are unique. Planning codes may be shared, including collisions with IDs.
async function resolveProjectIds(
  db: Database, input: { projectIds?: string[]; projectCodes?: string[] }, transaction: unknown,
) {
  if (input.projectIds) return [...new Set(input.projectIds)];
  const { model } = requireCollection(db, 'rd_projects');
  const ids = new Set<string>();
  for (const code of new Set(input.projectCodes)) {
    const matches = new Set<string>();
    for (const field of ['work_item_id', 'planning_product_code']) {
      const rows = await model.findAll({
        where: { [field]: code }, attributes: ['work_item_id', 'planning_product_code'], limit: 2,
        ...buildLockTxOpts(transaction),
      });
      for (const row of rows) {
        const project = toPlainRow(row);
        if (project[field] === code && typeof project.work_item_id === 'string' && project.work_item_id.trim()) {
          matches.add(project.work_item_id);
        }
      }
    }
    if (!matches.size) throw new IpdServiceError('PROJECT_NOT_FOUND', 404, '项目编码未匹配');
    if (matches.size > 1) throw new IpdServiceError('AMBIGUOUS_PROJECT_CODE', 409, '项目编码不唯一，请使用项目 ID');
    matches.forEach(id => ids.add(id));
  }
  return [...ids];
}

export function runProjectBatch<T>(
  db: Database,
  input: { projectIds?: string[]; projectCodes?: string[]; legacySnapshotId?: string },
  apply: (projectId: string, transaction: unknown) => Promise<T>,
) {
  return runInTransaction(db, async transaction => {
    const ids = await resolveProjectIds(db, input, transaction);
    if (!ids.length || (ids.length > 1 && input.legacySnapshotId)) {
      throw new IpdServiceError('INVALID_INPUT', 400, '请提供有效项目列表，批量回滚时请省略快照 ID');
    }
    const items: T[] = [];
    for (const id of ids) items.push(await apply(id, transaction));
    return items;
  });
}
