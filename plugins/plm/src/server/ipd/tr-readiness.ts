import type { Database } from '@nocobase/database';
import type {
  IpdAutoCheckRule, IpdPreReviewStage, IpdTrGateBlocker, IpdTrGateCheckItem, IpdTrGateVerdict,
} from '../../shared/ipd/index';
import { IpdServiceError, buildLockTxOpts, parseJsonArray, parseJsonObject, requireCollection, toPlainRow } from './ipd-error';
import { projectTemplateKey, reviewDeliverables, slotName } from './node-deliverables';
import { isReleaseReview } from './release-bom';
import { DRAFT_REF_PREFIX, extractNodeAutoRules } from './ipd-mappers';
import {
  PMO_ACTIVE_PREREVIEW_GATES,
  loadIpdTemplate,
} from './pmo-prereview-seed';
import {
  PLM_CONTROLLED_ARTIFACT_KINDS,
  evaluateSingleAutoPlmRule,
  type AutoRuleEvalResult,
} from './plm-link-verifier';

const SUBMITTED_DELIVERABLE_STATUSES = new Set(['submitted', 'verified', 'approved']);

function cleanDeliverableRefId(raw: unknown): string {
  const ref = String(raw ?? '').trim();
  return ref && !ref.startsWith(DRAFT_REF_PREFIX) ? ref : '';
}

function getActiveAttachmentIds(raw: unknown): string[] {
  return parseJsonArray<unknown>(raw)
    .map((id) => String(id ?? '').trim())
    .filter(Boolean);
}

function hasDeliverableContent(binding: Record<string, unknown>): boolean {
  if (getActiveAttachmentIds(binding.active_attachment_ids).length > 0) return true;
  if (cleanDeliverableRefId(binding.artifact_ref_id)) return true;
  return typeof binding.content_markdown === 'string' && binding.content_markdown.trim().length > 0;
}

function isDeliverableBlockedOrReturned(binding: Record<string, unknown>): boolean {
  const verified = String(binding.last_verified_status ?? '').trim();
  const status = String(binding.status ?? '').trim();
  return (
    verified === 'block' ||
    verified === 'fail' ||
    status === 'blocked' ||
    status === 'returned'
  );
}

function isDeliverableReady(
  binding: Record<string, unknown>,
  requiresExactPlmKind: boolean,
  expectedArtifactKind: string,
): boolean {
  if (isDeliverableBlockedOrReturned(binding)) return false;
  if (!hasDeliverableContent(binding)) return false;
  if (requiresExactPlmKind && String(binding.artifact_kind ?? '') !== expectedArtifactKind) {
    return false;
  }
  const verified = String(binding.last_verified_status ?? '').trim();
  const status = String(binding.status ?? '').trim();
  return verified === 'pass' || SUBMITTED_DELIVERABLE_STATUSES.has(status);
}

export async function resolveProjectAndNode(
  db: Database,
  projectId: string,
  nodeKeyOrId: string,
  txOpts: Record<string, unknown> = {},
  lockTransaction?: unknown,
): Promise<{
  project: Record<string, unknown>;
  node: Record<string, unknown>;
}> {
  const projCol = requireCollection(db, 'rd_projects');
  const nodeCol = requireCollection(db, 'rd_workflow_nodes');
  const lockOpts = lockTransaction ? buildLockTxOpts(lockTransaction) : txOpts;

  const projRow = await projCol.model.findOne({
    where: { work_item_id: projectId },
    ...txOpts,
  });
  if (!projRow) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${projectId}`, {
      projectId,
    });
  }
  const project = toPlainRow(projRow);

  let nodeRow = await nodeCol.model.findOne({
    where: { project_work_item_id: projectId, node_key: nodeKeyOrId },
    ...lockOpts,
  });
  if (!nodeRow) {
    const allProjectNodes = await nodeCol.model.findAll({
      where: { project_work_item_id: projectId },
      ...txOpts,
    });
    const matched = allProjectNodes.find(
      (r) => String(toPlainRow(r).id ?? '') === String(nodeKeyOrId),
    );
    if (matched) {
      const resolvedKey = String(toPlainRow(matched).node_key ?? '');
      nodeRow = await nodeCol.model.findOne({
        where: { project_work_item_id: projectId, node_key: resolvedKey },
        ...lockOpts,
      });
    }
  }
  if (!nodeRow) {
    throw new IpdServiceError(
      'NODE_NOT_FOUND',
      404,
      `项目 ${projectId} 下未找到节点 ${nodeKeyOrId}`,
      { projectId, nodeId: nodeKeyOrId },
    );
  }

  return { project, node: toPlainRow(nodeRow) };
}

/**
 * Evaluates live TR gate readiness by querying same-DB PLM collections,
 * pre-review checklist items (blocking on BOTH failed and pending items),
 * required deliverables, and latest pre-review runs. Strictly Fail-Closed.
 */
export async function evaluateTrGateReadiness(
  db: Database,
  projectId: string,
  nodeKeyOrId: string,
  txOpts: Record<string, unknown> = {},
  nowMs = Date.now(),
): Promise<IpdTrGateVerdict> {
  const { project, node } = await resolveProjectAndNode(db, projectId, nodeKeyOrId, txOpts);
  const nodeKey = String(node.node_key ?? '');
  const nodeName = String(node.name ?? nodeKey);
  const rawMeta = parseJsonObject<Record<string, unknown>>(node.raw_json);
  const preReviewStage =
    typeof rawMeta?.preReviewStage === 'string' && rawMeta.preReviewStage.trim()
      ? (rawMeta.preReviewStage.trim() as IpdPreReviewStage)
      : null;
  const stageName = String(preReviewStage ?? node.stage_label ?? '');

  const checks: IpdTrGateCheckItem[] = [];
  const blockers: IpdTrGateBlocker[] = [];
  const vetoFailures: IpdTrGateBlocker[] = [];

  // 1. Collect all applicable PLM auto-rules
  const autoRules = new Set<IpdAutoCheckRule>(extractNodeAutoRules(node));

  const release = isReleaseReview(node);
  const checklistCol = db.getCollection('rd_prereview_checklists');
  const storedChecklist = checklistCol
    ? (
        await checklistCol.model.findAll({
          where: { project_work_item_id: projectId, node_key: nodeKey },
          ...txOpts,
        })
      ).map(toPlainRow)
    : [];

  const checklistRows = storedChecklist.filter(c => release || c.auto_rule !== 'ebom_frozen');
  for (const c of checklistRows) {
    const rule = c.auto_rule;
    if (
      rule === 'markups_closed' ||
      rule === 'dvt_critical_zero' ||
      rule === 'vault_released'
    ) {
      autoRules.add(rule);
    }
  }

  const delivCol = db.getCollection('rd_node_deliverables');
  const review = node.node_type === 'gate' || preReviewStage;
  const specs = review ? reviewDeliverables(await loadIpdTemplate(db, projectTemplateKey(project)), node) : [];
  const deferred = new Set(specs.filter(s => s.deliveryTiming === 'post_review_auto_archive').map(s => slotName(s.name)));
  const nodeDeliverables = delivCol
    ? (
        await delivCol.model.findAll({
          where: { project_work_item_id: projectId, node_key: nodeKey },
          ...txOpts,
        })
      ).map(toPlainRow)
    : [];
  for (const d of nodeDeliverables) {
    if (deferred.has(slotName(String(d.deliverable_name ?? '')))) continue;
    const rule = d.auto_check_rule;
    if (
      rule === 'markups_closed' ||
      rule === 'dvt_critical_zero' ||
      rule === 'vault_released'
    ) {
      autoRules.add(rule);
    }
  }

  // 2. Evaluate each live PLM auto-rule
  const autoRuleResults = new Map<IpdAutoCheckRule, AutoRuleEvalResult>();
  for (const rule of autoRules) {
    const res = await evaluateSingleAutoPlmRule(db, project, node, rule, txOpts, nowMs);
    autoRuleResults.set(rule, res);
    checks.push({
      key: `plm:${rule}`,
      source: 'plm_auto',
      label: res.label,
      status: res.passed ? 'pass' : 'fail',
      isVeto: rule === 'dvt_critical_zero',
      autoRule: rule,
      detail: res.detail,
      refIds: res.refIds,
    });
    if (!res.passed) {
      const blocker: IpdTrGateBlocker = {
        code: res.code ?? `PLM_AUTO_${rule.toUpperCase()}`,
        source: 'plm_auto',
        label: res.label,
        isVeto: rule === 'dvt_critical_zero',
        detail: res.detail,
        autoRule: rule,
        refIds: res.refIds,
      };
      blockers.push(blocker);
      if (blocker.isVeto) vetoFailures.push(blocker);
    }
  }

  // 3. Fail closed if gate belongs to an active PMO stage but checklist rows were never instantiated
  const isActivePmoStage =
    preReviewStage !== null &&
    (PMO_ACTIVE_PREREVIEW_GATES as readonly string[]).includes(preReviewStage);
  if (isActivePmoStage && storedChecklist.length === 0) {
    const blocker: IpdTrGateBlocker = {
      code: 'CHECKLIST_NOT_INSTANTIATED',
      source: 'prereview_checklist',
      label: `阶段「${preReviewStage}」预评审清单未实例化`,
      isVeto: true,
      detail: '未检测到该阶段评审的预评审核验要素，禁止空清单放行（Fail-Closed）',
    };
    checks.push({
      key: 'crit:__missing__',
      source: 'prereview_checklist',
      label: blocker.label,
      status: 'fail',
      isVeto: true,
      detail: blocker.detail,
    });
    blockers.push(blocker);
    vetoFailures.push(blocker);
  }

  // 4. Evaluate EVERY pre-review checklist item (block on fail AND pending!)
  for (const row of checklistRows) {
    const itemKey = String(row.item_key ?? '');
    const title = String(row.title ?? itemKey);
    const isVeto = Boolean(row.is_veto);
    const isAutoPlmMode = row.check_mode === 'auto_plm';
    const autoRule =
      typeof row.auto_rule === 'string' && autoRuleResults.has(row.auto_rule as IpdAutoCheckRule)
        ? (row.auto_rule as IpdAutoCheckRule)
        : undefined;

    let effectiveVerdict = String(row.verdict ?? 'pending');
    let detail = String(row.evidence_note ?? '').trim();

    if (autoRule) {
      const live = autoRuleResults.get(autoRule)!;
      if (!live.passed) {
        effectiveVerdict = 'fail';
        detail = live.detail;
      } else {
        effectiveVerdict = 'pass';
        detail = live.detail;
      }
    } else if (isAutoPlmMode) {
      effectiveVerdict = 'fail';
      detail = '自动核验项缺少有效的 auto_rule 规则映射（Fail-Closed）';
    }

    // Veto items require explicit 'pass' (conditional_pass is insufficient for veto redlines)
    const status: 'pass' | 'fail' | 'pending' =
      effectiveVerdict === 'pass' || (!isVeto && effectiveVerdict === 'conditional_pass')
        ? 'pass'
        : effectiveVerdict === 'fail'
          ? 'fail'
          : 'pending';

    checks.push({
      key: `crit:${itemKey}`,
      source: 'prereview_checklist',
      label: title,
      status,
      isVeto,
      ...(autoRule ? { autoRule } : {}),
      detail:
        detail ||
        (status === 'pass'
          ? effectiveVerdict === 'conditional_pass'
            ? '有条件通过（已记录附带条件）'
            : '已核验通过'
          : status === 'fail'
            ? '预评审核验不通过'
            : '待预评审核验确认'),
    });

    if (status === 'fail') {
      const blocker: IpdTrGateBlocker = {
        code: isVeto ? `VETO_FAIL_${itemKey}` : `CRITERION_FAIL_${itemKey}`,
        source: 'prereview_checklist',
        label: title,
        isVeto,
        detail: detail || (isVeto ? '触发 PMO 一票否决红线，禁止放行' : '评审要素不通过，需整改闭环'),
        ...(autoRule ? { autoRule } : {}),
      };
      blockers.push(blocker);
      if (isVeto) vetoFailures.push(blocker);
    } else if (status === 'pending') {
      const blocker: IpdTrGateBlocker = {
        code: isVeto ? `VETO_PENDING_${itemKey}` : `CRITERION_PENDING_${itemKey}`,
        source: 'prereview_checklist',
        label: title,
        isVeto,
        detail: isVeto
          ? '一票否决要素尚未完成核验，默认闭环拦截（Fail-Closed）'
          : '预评审要素尚未完成核验（须明确为「通过」或「有条件通过」）',
      };
      blockers.push(blocker);
      if (isVeto) vetoFailures.push(blocker);
    }
  }

  // 5. Only this review's required outputs can block the decision.
  if (review) {
    const requiredSpecs = specs.filter(s => s.deliveryTiming !== 'post_review_auto_archive');

    const boundByName = new Map<string, Array<Record<string, unknown>>>();
    for (const d of nodeDeliverables) {
      const name = slotName(String(d.deliverable_name ?? ''));
      if (!name) continue;
      const list = boundByName.get(name) ?? [];
      list.push(d);
      boundByName.set(name, list);
    }

    for (const spec of requiredSpecs) {
      const bindings = boundByName.get(slotName(spec.name)) ?? [];
      const requiresExactPlmKind = PLM_CONTROLLED_ARTIFACT_KINDS.has(spec.suggestedArtifactKind)
        && (release || spec.suggestedArtifactKind !== 'ebom_baseline');
      const validBinding = bindings.find((b) =>
        isDeliverableReady(b, requiresExactPlmKind, spec.suggestedArtifactKind),
      );
      if (validBinding) {
        const refId = cleanDeliverableRefId(validBinding.artifact_ref_id);
        const attachmentIds = getActiveAttachmentIds(validBinding.active_attachment_ids);
        const fallbackRef = refId || attachmentIds[0] || String(validBinding.id ?? '');
        checks.push({
          key: `dlv:${spec.key}`,
          source: 'deliverable',
          label: `必交交付件：${spec.name}`,
          status: 'pass',
          isVeto: false,
          detail: refId
            ? `已挂接受控交付件（${refId}）`
            : attachmentIds.length > 0
              ? `已提交交付件附件（${attachmentIds.length} 个）`
              : '已提交交付件正文',
          refIds: refId
            ? [refId]
            : attachmentIds.length > 0
              ? attachmentIds
              : fallbackRef
                ? [fallbackRef]
                : [],
        });
      } else {
        const hasWrongKind =
          requiresExactPlmKind &&
          bindings.some((b) => String(b.artifact_kind ?? '') !== spec.suggestedArtifactKind);
        const hasBlocked = bindings.some(
          (b) =>
            String(b.last_verified_status ?? '') === 'block' ||
            String(b.status ?? '') === 'blocked',
        );
        const hasReturned = bindings.some((b) => String(b.status ?? '') === 'returned');
        const blocker: IpdTrGateBlocker = {
          code: hasBlocked || hasReturned
            ? `DELIVERABLE_BLOCKED_${spec.key}`
            : hasWrongKind
              ? `DELIVERABLE_KIND_MISMATCH_${spec.key}`
              : `DELIVERABLE_MISSING_${spec.key}`,
          source: 'deliverable',
          label: `必交交付件：${spec.name}`,
          isVeto: false,
          detail: hasBlocked
            ? `已挂接交付件「${spec.name}」但自动核验处于阻断态`
            : hasReturned
              ? `交付件「${spec.name}」已被退回整改，需重新提交`
              : hasWrongKind
                ? `交付件「${spec.name}」必须挂接 PLM 类型「${spec.suggestedArtifactKind}」，不可使用普通文档替代`
                : `缺失节点「${nodeName}」必交交付件「${spec.name}」`,
        };
        checks.push({
          key: `dlv:${spec.key}`,
          source: 'deliverable',
          label: blocker.label,
          status: 'fail',
          isVeto: false,
          detail: blocker.detail,
        });
        blockers.push(blocker);
      }
    }
  }

  // 6. Inspect latest pre-review run for failed batch / veto failure
  const runsCol = db.getCollection('rd_prereview_runs');
  if (runsCol) {
    const runs = (
      await runsCol.model.findAll({
        where: { project_work_item_id: projectId, node_key: nodeKey },
        order: [['started_at', 'DESC']],
        limit: 1,
        ...txOpts,
      })
    ).map(toPlainRow);

    if (runs.length > 0) {
      const latest = runs[0]!;
      const runStatus = String(latest.status ?? '');
      const runVetoFails = Number(latest.veto_failed_count ?? 0);
      if (runStatus === 'failed' || runVetoFails > 0) {
        const blocker: IpdTrGateBlocker = {
          code: 'PREREVIEW_RUN_FAILED',
          source: 'prereview_run',
          label: `最近预评审批次（${String(latest.run_key ?? '')}）存在阻断`,
          isVeto: runVetoFails > 0,
          detail:
            String(latest.summary_text ?? '').trim() ||
            `批次状态=${runStatus}，否决项失败数=${runVetoFails}`,
        };
        checks.push({
          key: `run:${String(latest.run_key ?? 'latest')}`,
          source: 'prereview_run',
          label: blocker.label,
          status: 'fail',
          isVeto: blocker.isVeto,
          detail: blocker.detail,
        });
        blockers.push(blocker);
        if (blocker.isVeto) vetoFailures.push(blocker);
      }
    }
  }

  const passedChecks = checks.filter((c) => c.status === 'pass').length;
  const failedChecks = checks.filter((c) => c.status === 'fail').length;
  const pendingChecks = checks.filter((c) => c.status === 'pending').length;

  return {
    projectId,
    nodeKey,
    nodeName,
    stageName,
    canPass: blockers.length === 0 && vetoFailures.length === 0,
    blockers,
    vetoFailures,
    checks,
    summary: {
      totalChecks: checks.length,
      passedChecks,
      failedChecks,
      pendingChecks,
      vetoFailureCount: vetoFailures.length,
    },
    evaluatedAt: new Date(nowMs).toISOString(),
  };
}
