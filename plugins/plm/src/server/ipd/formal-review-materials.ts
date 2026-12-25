import type { IpdTemplate } from '../../shared/ipd/types';
import type { Database } from '@nocobase/database';
import { serverNotifications } from '../../../../workbench-shell/src/shared/notifications';
import { AI_PREREVIEW_STAGE_LABELS, AI_PREREVIEW_VERDICT_LABELS, type ReviewNodeKey } from '../../shared/ai-prereview';
import { normalizeRunRecord } from '../ai-prereview/run-normalizer';
import { filesByDeliverable } from './deliverable-attachments';
import { IpdServiceError, requireCollection, toPlainRow } from './ipd-error';
import { mapDeliverableRow } from './ipd-mappers';
import { projectTemplateKey, resolveNodeDeliverables, reviewDeliverables, slotName } from './node-deliverables';
import { PLM_CONTROLLED_ARTIFACT_KINDS } from './plm-link-verifier';
import { isReleaseReview } from './release-bom';
import { PRODUCT_DEV_FLOW_NODES } from './pmo-prereview-seed';

type Row = Record<string, unknown>;
export type NotificationApp = Parameters<typeof serverNotifications>[0];

export async function reviewMaterials(db: Database, project: Row, node: Row, nodeKey: ReviewNodeKey,
  documents: Row[], transaction: unknown, template: IpdTemplate, specs: ReturnType<typeof reviewDeliverables>) {
  const [latest] = await requireCollection(db, 'rd_ai_prereview_runs').model.findAll({
    where: { project_code: project.work_item_id, stage_code: nodeKey },
    order: [['created_at', 'DESC'], ['id', 'DESC']], limit: 1, transaction,
  });
  const row = toPlainRow(latest);
  if (!latest || row.project_id != null && String(row.project_id) !== String(project.id)) {
    throw new IpdServiceError('PREREVIEW_REQUIRED', 409, '请先完成该节点的 AI 预审');
  }
  const run = normalizeRunRecord(row);
  const prereview = {
    runId: String(row.id), verdict: run.overall_verdict, score: run.readiness_score,
    vetoFailures: run.veto_fail_count, createdAt: run.created_at,
    risk: run.overall_verdict !== 'ready' || run.veto_fail_count > 0 || run.mandatory_missing_count > 0,
    report: run.snapshot_json, findings: run.findings_json,
  };
  const files = await filesByDeliverable(db, documents, transaction);
  const deferred = new Set<string>();
  for (const spec of specs) {
    const key = slotName(spec.name);
    if (spec.deliveryTiming === 'post_review_auto_archive') {
      deferred.add(key);
      continue;
    }
    // Uncatalogued legacy node entries remain advisory, as in the pre-review snapshot.
    if (spec.deliveryTiming !== 'pre_review_required') continue;
    const controlled = PLM_CONTROLLED_ARTIFACT_KINDS.has(spec.suggestedArtifactKind)
      && (isReleaseReview(node) || spec.suggestedArtifactKind !== 'ebom_baseline');
    const present = documents.some(d => {
      if (slotName(String(d.deliverable_name)) !== key || d.status === 'blocked' || d.status === 'draft' ||
          ['block', 'fail'].includes(String(d.last_verified_status))) return false;
      if (controlled) return d.artifact_kind === spec.suggestedArtifactKind && d.last_verified_status === 'pass';
      return d.last_verified_status === 'pass' || !!String(d.content_markdown ?? '').trim()
        || !!String(d.artifact_url ?? '').trim() || !!files.get(String(d.id))?.length;
    });
    if (!present) throw new IpdServiceError('DELIVERABLE_REQUIRED', 409, '请先补齐评审交付件「' + spec.name + '」');
  }
  const versions = new Map(documents.map(d => [d.id, Number(d.lock_version ?? 1)]));
  const resolved = resolveNodeDeliverables(projectTemplateKey(project), node, documents.map(mapDeliverableRow), template);
  const deliverables = resolved.deliverables.filter(d => !deferred.has(slotName(d.deliverableName))).map(d => ({
    name: d.deliverableName, version: versions.get(d.id) ?? 0, id: d.id ?? null,
    fileIds: (files.get(String(d.id)) ?? []).map(f => f.id),
  }));
  return { prereview, deliverables };
}

export async function notifyReviewers(app: NotificationApp, nodeKey: ReviewNodeKey, roundId: string,
  roundNo: number, groups: Map<string, number[]>, materials: Awaited<ReturnType<typeof reviewMaterials>>) {
  const { prereview, deliverables } = materials;
  // Only template labels and ordinal references leave the project. Never forward
  // raw filenames, user-entered titles, project names or report free text.
  const standard = PRODUCT_DEV_FLOW_NODES.find(n => n.nodeKey === nodeKey)?.deliverables ?? [];
  const list = deliverables.map((d, i) => ({
    name: standard.includes(d.name) ? d.name : '交付件' + (i + 1), version: d.version, files: d.fileIds.length,
  }));
  const verdict = AI_PREREVIEW_VERDICT_LABELS[prereview.verdict] ?? '待核验';
  const brief = 'AI 预审' + (prereview.risk ? '有风险' : '') + ' · ' + verdict +
    ' · ' + prereview.score + ' 分，否决项失败 ' + prereview.vetoFailures + ' 项';
  const notifications = serverNotifications(app);
  const result = { sent: 0, failed: 0, queued: 0, suppressed: 0 };
  for (const [recipientUserId, items] of groups) {
    const objectId = 'formal-review:' + roundId;
    const summary = brief + '\n待审要素（' + items.length + ' 项）' + items.join('、') +
      '\n交付件（' + list.length + ' 项）' + list.map(d => d.name + ' v' + d.version).join('、');
    const payload = { items, prereview: brief, deliverables: list };
    try {
      // A mention targets the assigned account directly, without approval delegation.
      const receipt = await notifications.send({
        domain: 'rd', channel: 'feishu', eventType: 'mention', recipientUserId, objectId,
        dedupeKey: 'rd:' + objectId + ':' + recipientUserId,
        title: AI_PREREVIEW_STAGE_LABELS[nodeKey] + ' · 第 ' + roundNo + ' 轮正式评审',
        summary: summary.slice(0, 1000), payload,
        actionUrl: '/plm/ipd/reviews?roundId=' + roundId + '&nodeKey=' + nodeKey,
      });
      result[receipt.status]++;
    } catch {
      result.failed++;
    }
  }
  return result;
}
