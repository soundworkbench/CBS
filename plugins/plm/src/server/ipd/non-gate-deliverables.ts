import type { Database } from '@nocobase/database';
import type { IpdActor, IpdTemplate } from '../../shared/ipd';
import { calendarDay, shanghaiDay } from '../../shared/ipd/calendarDay';
import { deliverableMime } from '../../shared/ipd/deliverableFiles';
import { canPlmAction, plmConstraints } from '../rbac-policy';
import { filesByDeliverable } from './deliverable-attachments';
import { buildLockTxOpts, IpdServiceError, parseJsonObject, requireCollection, toPlainRow } from './ipd-error';
import { DRAFT_REF_PREFIX } from './ipd-mappers';
import { projectTemplateKey, resolveNodeDeliverables, slotName } from './node-deliverables';
import { nodeDomainRoles } from './node-operator';
import { loadIpdTemplate } from './pmo-prereview-seed';

type Row = Record<string, unknown>;

export function assertSpotReviewer(project: Row, actor: IpdActor) {
  const roles = [...nodeDomainRoles(actor)];
  if (canPlmAction('ipd.review.admin', roles)) return;
  const raw = parseJsonObject(project.raw_json);
  const manager = project.project_manager_user_id ?? raw?.project_manager_user_id;
  const assigned = Array.isArray(project.project_members) && project.project_members.some(m =>
    String(m?.userId ?? m?.user_id) === actor.userId && plmConstraints.projectOwners.includes(m?.role ?? m?.roleCode));
  if (manager ? String(manager) === actor.userId : assigned || roles.some(r => r === '项目经理' || r === 'rd_pm')) return;
  throw new IpdServiceError('REVIEW_FORBIDDEN', 403, '仅 PMO、项目经理或管理员可抽查交付件');
}

export async function nodeTemplate(db: Database, project: Row, transaction: unknown) {
  const key = projectTemplateKey(project);
  return key ? loadIpdTemplate(db, key, transaction) : null;
}

export function deliverableFormats(node: Row, name: string, template: IpdTemplate | null) {
  const raw = parseJsonObject(node.raw_json);
  const formats = parseJsonObject(raw?.deliverableFormats) ??
    template?.nodes.find(item => item.nodeKey === node.node_key)?.deliverableFormats;
  const key = slotName(name);
  const configured = Object.entries(formats ?? {}).find(([label]) => slotName(label) === key)?.[1];
  if (Array.isArray(configured) && configured.every(ext => typeof ext === 'string')) return configured;
  const specs = template?.deliverables.filter(spec => slotName(spec.name) === key) ?? [];
  const spec = specs.find(item => item.description?.startsWith(node.code + ' ')) ??
    (specs.length === 1 ? specs[0] : undefined);
  return spec?.allowedExtensions ?? (deliverableMime(name) ? [name.slice(name.lastIndexOf('.') + 1)] : undefined);
}

export function completionDates(start: unknown, end: unknown) {
  const today = shanghaiDay(Date.now());
  const actualEnd = calendarDay(end) ?? today;
  const actualStart = calendarDay(start) ?? actualEnd;
  if (actualStart > actualEnd) throw new IpdServiceError('INVALID_INPUT', 400, '实际开始日期不能晚于实际完成日期');
  return { actual_start: actualStart, actual_end: actualEnd };
}

export function hasUploadedContent(row: Row, attachmentCount: number) {
  const ref = String(row.artifact_ref_id ?? '').trim();
  return (typeof row.content_markdown === 'string' && !!row.content_markdown.trim()) || attachmentCount > 0 ||
    (!!ref && !ref.startsWith(DRAFT_REF_PREFIX)) || /^https?:\/\/\S+$/i.test(String(row.artifact_url ?? '').trim());
}

// Check both unmaterialized template slots and every persisted required binding.
// A progress counter also counts pending PLM links, so it cannot authorize completion.
export async function requiredDeliverables(db: Database, project: Row, node: Row, transaction: unknown,
  template: IpdTemplate | null) {
  const records = await requireCollection(db, 'rd_node_deliverables').model.findAll({
    where: { project_work_item_id: project.work_item_id, node_key: node.node_key },
    ...buildLockTxOpts(transaction),
  });
  const rows = records.map(toPlainRow);
  const expected = resolveNodeDeliverables(projectTemplateKey(project), node, [], template)
    .deliverables.filter(d => d.isRequired);
  const required = rows.filter(row => row.is_required !== false);
  const saved = new Set(required.map(row => slotName(String(row.deliverable_name))));
  if (expected.some(item => !saved.has(slotName(item.deliverableName))) ||
      required.some(row => row.status !== 'verified' || row.last_verified_status !== 'pass')) {
    return { ready: false, hasRequired: true };
  }
  const fileOnly = required.filter(row => !hasUploadedContent(row, 0));
  const files = await filesByDeliverable(db, fileOnly, transaction);
  return {
    ready: fileOnly.every(row => files.get(String(row.id))?.length),
    hasRequired: required.length > 0,
  };
}
