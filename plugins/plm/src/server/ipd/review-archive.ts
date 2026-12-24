import type { Database } from '@nocobase/database';
import type { AttachmentContext } from '../../../../workbench-shell/src/shared/server-registry';
import { verificationFields } from '../../shared/ipd/deliverableProgress';
import { currentReviewName, currentReviewText } from '../../shared/ipd/reviewRenames';
import {
  formatReviewerConflict, type IpdReviewerConflictDisclosure, type IpdRoleReviewerVote,
} from '../../shared/ipd/reviewRoles';
import { removeFile, syncMarkdownAttachment } from './deliverable-attachments';
import { buildLockTxOpts, IpdServiceError, requireCollection, runInTransaction, toPlainRow } from './ipd-error';
import { reviewDeliverables, slotName } from './node-deliverables';

type Row = Record<string, unknown>;
type Slot = { name: string; isRequired: boolean };
type Decision = {
  roundNo: number;
  passed: boolean;
  elements: { title: string; isVeto: boolean; verdict: string; opinions: unknown[] }[];
  comment?: string;
  roleAssessments?: Array<{ roleName: string; decision: string; votes?: IpdRoleReviewerVote[] }>;
  reviewTodos?: Array<{ text: string; owner?: string; dueDate?: string }>;
  conflictDisclosures?: IpdReviewerConflictDisclosure[];
};

export function archiveSlots(specs: ReturnType<typeof reviewDeliverables>): Slot[] {
  return specs.filter(s => s.deliveryTiming === 'post_review_auto_archive')
    .map(({ name, isRequired }) => ({ name, isRequired }));
}

const labels = new Map(Object.entries({
  pass: '通过', conditional: '有条件通过', fail: '不通过', na: '不适用', pending: '待核验',
}));

function literal(value: unknown) {
  return String(value ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/[\\`*_{}[\]()<>|#!~&]/g, '\\$&');
}

const roleDecisionLabels = new Map(Object.entries({
  yes: '√ 是', no: '× 否', pending: '待表决',
}));

function markdown(name: string, project: Row, node: Row, decision: Decision) {
  const lines = [
    '# ' + literal(name), '',
    '- 项目：' + literal(project.name) + '（' + literal(project.work_item_id) + '）',
    '- 节点：' + literal(currentReviewName(node.node_key, String(node.name ?? node.code ?? ''))) + '（' + literal(node.node_key) + '）',
    '- 轮次：第 ' + decision.roundNo + ' 轮', '',
    '## 要素会签意见汇总', '',
  ];
  for (const item of decision.elements) {
    lines.push('- ' + literal(item.title) + (item.isVeto ? '（一票否决）' : '') +
      '：' + (labels.get(item.verdict) ?? literal(item.verdict)));
    for (const opinion of item.opinions) lines.push('  - ' + literal(opinion));
  }
  if (!decision.elements.length) lines.push('无独立评审要素');
  if (decision.roleAssessments?.length) {
    lines.push('', '## 角色会签表决', '');
    for (const role of decision.roleAssessments) {
      lines.push('- ' + literal(role.roleName) + '：' + (roleDecisionLabels.get(role.decision) ?? literal(role.decision)));
      for (const vote of role.votes ?? []) {
        if (vote.opinion) lines.push('  - 评审意见（' + literal(vote.displayName || '评审人') + '）：' + literal(vote.opinion));
      }
    }
  }
  if (decision.conflictDisclosures?.length) {
    lines.push('', '## 兼任留痕说明', '', '以下评审人在本轮兼任其他职责，仅可由本人签批：', '');
    for (const item of decision.conflictDisclosures) lines.push('- ' + literal(formatReviewerConflict(item)));
  }
  if (decision.reviewTodos?.length) {
    lines.push('', '## 评审待办', '');
    for (const todo of decision.reviewTodos) {
      const meta = [todo.owner ? `责任人：${literal(todo.owner)}` : '', todo.dueDate ? `截止：${literal(todo.dueDate)}` : '']
        .filter(Boolean).join(' · ');
      lines.push('- ' + literal(todo.text) + (meta ? `（${meta}）` : ''));
    }
  }
  lines.push('', '## 评审结论', '', decision.passed ? '通过' : '不通过，退回整改');
  if (decision.comment) lines.push('', '决策意见：' + literal(decision.comment));
  return lines.join('\n') + '\n';
}

type Archive = (project: Row, node: Row, slots: Slot[], decision: Decision) => Promise<Row[]>;

// The shell commits uploads separately. Compensate on rollback and only retire
// previous files once the decision, active file list and audit have committed.
export async function reviewTransaction<T>(db: Database, userId: string, ctx: AttachmentContext | undefined,
  run: (transaction: unknown, archive: Archive) => Promise<T>): Promise<T> {
  const rollback: Array<() => Promise<unknown>> = [];
  const retire: Array<() => Promise<unknown>> = [];
  const result = await runInTransaction(db, async transaction => {
    const archive: Archive = async (project, node, slots, decision) => {
      if (!slots.length) return [];
      const model = requireCollection(db, 'rd_node_deliverables').model;
      const where = { project_work_item_id: project.work_item_id, node_key: node.node_key };
      const rows = (await model.findAll({ where, ...buildLockTxOpts(transaction) })).map(toPlainRow);
      const records: Row[] = [];
      for (const slot of slots) {
        const slotRows = rows.filter(r => slotName(String(r.deliverable_name)) === slotName(slot.name));
        // A row under the former title may remain beside the current one. Leave it as history.
        const current = slotRows.filter(r => currentReviewText(String(r.deliverable_name)) === r.deliverable_name);
        const matches = current.length ? current : slotRows;
        const previous = matches[0];
        if (matches.length > 1 || previous && previous.artifact_kind !== 'document') {
          throw new IpdServiceError('AMBIGUOUS_NAME', 409, '请核对归档交付件名称和类型');
        }
        const name = String(previous?.deliverable_name ?? currentReviewText(slot.name));
        const content = markdown(name, project, node, decision);
        const version = previous ? Number(previous.lock_version ?? 1) + 1 : 1;
        const patch = { ...verificationFields('verified'), content_markdown: content, lock_version: version,
          artifact_url: null, is_required: slot.isRequired };
        const row = previous ?? toPlainRow(await model.create({
          ...where, ...patch, deliverable_name: name, artifact_kind: 'document', artifact_ref_id: name,
          bound_by_user_id: null, bound_by_role: '评审自动归档', active_attachment_ids: [],
        }, { transaction }));
        const sync = await syncMarkdownAttachment(db, ctx, userId, row, content, transaction);
        if (!sync) throw new IpdServiceError('ATTACHMENTS_UNAVAILABLE', 503, '无法归档评审附件');
        rollback.push(sync.uploaded.rollback);
        const [changed] = await model.update({ ...patch, active_attachment_ids: sync.activeIds }, {
          where: { ...where, id: row.id, lock_version: row.lock_version }, transaction,
        });
        if (changed !== 1) throw new IpdServiceError('VERSION_CONFLICT', 409, '评审归档版本冲突');
        for (const id of sync.retiredIds) {
          retire.push(() => removeFile(db, sync.effectiveCtx, userId, String(row.id), id));
        }
        records.push({ deliverableId: row.id, lockVersion: version, attachmentId: sync.uploaded.file.id });
      }
      return records;
    };
    return run(transaction, archive);
  }).catch(async error => {
    await Promise.allSettled(rollback.map(async undo => undo()));
    throw error;
  });
  await Promise.allSettled(retire.map(async remove => remove()));
  return result;
}
