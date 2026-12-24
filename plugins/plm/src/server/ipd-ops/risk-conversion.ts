import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { IpdRiskConversion } from '../../shared/ipd-ops/wave2a';
import type { WorkbenchActor } from '../auth-helpers';
import { projectScope } from '../project-scope';
import { IpdOpsServiceError, runInIpdOpsTransaction, toPlain } from './errors';
import { mapRiskRow } from './risks-service';
import { createIpdTask, mapTaskRow } from './tasks-service';
import { recordWorkItem } from './work-item-history';

const conversionSchema = z.object({
  id: z.number().int().positive().safe(),
  projectId: z.string().trim().min(1).max(120),
  lockVersion: z.number().int().positive().safe(),
}).strict();

export async function convertIpdRiskToTask(
  db: Database, input: unknown, actor: WorkbenchActor,
): Promise<IpdRiskConversion> {
  if (!actor.userId) throw new IpdOpsServiceError('FORBIDDEN_WRITE_ROLE', 403, '无法核验操作人');
  const parsed = conversionSchema.safeParse(input);
  if (!parsed.success) throw new IpdOpsServiceError('INVALID_RISK_CONVERSION', 400, '请提供风险、所属项目和当前版本');
  const { id, projectId, lockVersion } = parsed.data;
  await projectScope(db)?.requireProject(projectId);
  const risks = db.getCollection('rd_ipd_risks')!.model;
  return runInIpdOpsTransaction(db, `rd_ipd_risks:${id}`, async transaction => {
    if (!transaction) throw new Error('Risk conversion requires a transaction');
    const query = { transaction, lock: true };
    const row = toPlain(await risks.findOne({ ...query, where: { id } }));
    if (!row.id || row.deleted_at) throw new IpdOpsServiceError('RISK_NOT_FOUND', 404, '风险不存在或已删除');
    const risk = mapRiskRow(row);
    if (risk.projectId !== projectId) {
      throw new IpdOpsServiceError('CROSS_PROJECT_FORBIDDEN', 403, '禁止跨项目转项');
    }
    const project = await db.getCollection('rd_projects')!.model.findOne({
      where: { work_item_id: projectId }, transaction, attributes: ['work_item_id', 'deleted_at'],
    });
    if (!project || toPlain(project).deleted_at) {
      throw new IpdOpsServiceError('PROJECT_NOT_FOUND', 409, '请先关联有效项目');
    }

    // A retry can carry the version from before the original transaction committed.
    if (risk.linkedTaskId) {
      const linked = toPlain(await db.getCollection('rd_ipd_tasks')!.model.findOne({
        ...query, where: { id: risk.linkedTaskId },
      }));
      const task = mapTaskRow(linked);
      if (linked.deleted_at || task.projectId !== projectId || task.sourceRiskId !== id ||
          task.taskCode !== risk.linkedTaskCode) {
        throw new IpdOpsServiceError('INVALID_RISK_LINK', 409, '关联任务无效，请核对处置记录');
      }
      return { risk, task, alreadyConverted: true };
    }
    if (risk.lockVersion !== lockVersion) throw new IpdOpsServiceError('VERSION_CONFLICT', 409, '风险已更新，请刷新后重试');
    if (risk.status === 'closed') throw new IpdOpsServiceError('RISK_CLOSED', 409, '已关闭的风险不能转项');

    const now = new Date();
    const task = await createIpdTask(db, {
      projectId, taskCode: `TSK-RISK-${id}`, title: `处置：${risk.title}`.slice(0, 240),
      description: risk.mitigationPlan, plannedEnd: risk.dueDate,
    }, actor, now.getTime(), { transaction, riskId: id });
    const patch = {
      linked_task_id: task.id, linked_task_code: task.taskCode,
      lock_version: lockVersion + 1, updated_at: now,
    };
    const result = await risks.update(patch, { transaction, where: { id, project_id: projectId, lock_version: lockVersion } });
    if (Number(Array.isArray(result) ? result[0] : result) !== 1) {
      throw new IpdOpsServiceError('VERSION_CONFLICT', 409, '风险已更新，请刷新后重试');
    }
    await recordWorkItem(db, transaction, 'risk', actor, row, { ...row, ...patch });
    await db.getCollection('rd_workbox_audit_logs')!.model.create({
      action: 'ipd_risk_converted', actor_user_id: actor.userId, actor_name: '工作台成员',
      detail_json: { riskId: id, projectId, taskId: task.id, lockVersion }, created_at: now,
    }, { transaction });
    return { risk: mapRiskRow({ ...row, ...patch }), task, alreadyConverted: false };
  });
}
