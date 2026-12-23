import type { Database } from '@nocobase/database';
import type { IpdActor } from '../../shared/ipd';
import { projectScope } from '../project-scope';
import { readEmployeeDirectory } from './employee-directory-service';
import { IpdServiceError, parseJsonObject, requireCollection, toPlainRow } from './ipd-error';
import { projectTemplateKey } from './node-deliverables';
import { defaultInitiators, loadIpdTemplate } from './pmo-prereview-seed';

type Row = Record<string, unknown>;

export async function requireReviewInitiator(db: Database, project: Row, actor: IpdActor, transaction?: unknown) {
  const id = actor.userId?.trim();
  const projectId = String(project.work_item_id ?? '');
  const deny = () => new IpdServiceError('REVIEW_FORBIDDEN', 403, '无权发起该项目的评审');
  if (!id || !projectId || project.deleted_at) throw deny();
  await projectScope(db)?.requireProject(projectId);
  const template = await loadIpdTemplate(db, projectTemplateKey(project));
  if (!template) throw deny();
  const policy = template.reviewInitiatorPolicy ?? defaultInitiators;
  const roles = actor.roles ?? [actor.role];
  if (policy.allowAdmin && roles.some(r => ['root', 'admin', 'rd_admin', 'rd_builder'].includes(r))) return template;
  if (policy.allowPmo && roles.some(r => ['rd_pmo', 'pmo', 'PMO'].includes(r))) return template;

  const raw = parseJsonObject(project.raw_json);
  const snapshot = parseJsonObject(raw?.project);
  const field = (key: string) => String(project[key] ?? raw?.[key] ?? snapshot?.[key] ?? '').trim();
  const members = project.project_members ?? raw?.project_members ?? snapshot?.projectMembers;
  const assigned = (labels: string[]) => Array.isArray(members) && members.some(m =>
    String(m?.userId ?? m?.user_id ?? '') === id && labels.includes(m?.role ?? m?.roleCode));
  if (policy.allowLineOwner && roles.includes('rd_line_owner')) {
    const lineOwner = field('line_owner_user_id');
    if (lineOwner ? lineOwner === id : assigned(['rd_line_owner', '产线负责人', '产品线负责人'])) return template;
  }
  if (policy.allowProjectOwner) {
    const manager = field('project_manager_user_id') || field('project_owner_user_id');
    if (manager) {
      if (manager === id) return template;
      throw deny();
    }
    if (assigned(['项目经理', '项目负责人', 'PDT经理', 'LPDT', 'rd_pm', 'pdt_manager'])) return template;
    const name = String(project.lpdt_role_code ?? snapshot?.lpdtRoleCode ?? '').trim();
    if (name && !/^(PDT经理|项目经理|LPDT|项目负责人)$/i.test(name)) {
      // A locally editable display name alone cannot grant the editor review rights.
      const changes = await requireCollection(db, 'rd_node_audit_logs').model.findAll({
        where: { project_work_item_id: projectId, node_key: '__project__', action: 'project_updated' },
        attributes: ['actor_role', 'after_json'], transaction, order: [['id', 'DESC']],
      });
      const assignment = changes.map(toPlainRow).find(row =>
        Object.hasOwn(parseJsonObject(row.after_json) ?? {}, 'lpdt_role_code'));
      if (assignment && !['PMO', 'rd_pmo', 'root', 'admin', 'rd_admin', 'rd_builder']
        .includes(String(assignment.actor_role))) throw deny();
      const matches = (await readEmployeeDirectory(db, transaction)).entries.filter(entry => entry.name === name);
      if (matches.length === 1 && matches[0].userId === id) return template;
    } else if ((field('owner_user_id') || field('owner_id')) === id) return template;
  }
  throw deny();
}
