import { currentTemplateName } from '../../shared/ipd/customerFlowTemplate';
import { resolvePlanLevel } from '../../shared/ipd/planCompletionRate';
import { criterionPrompt } from './node-criteria';
import { isReleaseReview } from './release-bom';
import { weeklyFromRow } from '../weekly';
import {
  RD_PROJECT_CATEGORY_OPTIONS,
  type IpdAutoCheckRule,
  type IpdNodeAuditLog,
  type IpdNodeComment,
  type IpdNodeDeliverable,
  type IpdNodeStatus,
  type IpdPreReviewCriterion,
  type IpdPreReviewStage,
  type IpdPreReviewVerdict,
  type IpdProjectRecord,
  type IpdWorkflowNodeRecord,
  type RdProjectCategory,
} from '../../shared/ipd/index';
import { currentReviewName, currentReviewText } from '../../shared/ipd/reviewRenames';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import { parseJsonArray, parseJsonObject, toIsoString } from './ipd-error';

const VALID_AUTO_RULES = new Set<IpdAutoCheckRule>([
  'ebom_frozen',
  'markups_closed',
  'dvt_critical_zero',
  'vault_released',
]);

export function extractNodeAutoRules(node: Record<string, unknown>): IpdAutoCheckRule[] {
  const raw = parseJsonObject<Record<string, unknown>>(node.raw_json);
  const fromRaw = Array.isArray(raw?.autoRules) ? raw.autoRules : [];
  const out = new Set<IpdAutoCheckRule>();
  for (const item of fromRaw) {
    if (typeof item === 'string' && VALID_AUTO_RULES.has(item as IpdAutoCheckRule)) {
      out.add(item as IpdAutoCheckRule);
    }
  }
  if (isReleaseReview(node)) out.add('ebom_frozen');
  else out.delete('ebom_frozen');
  return Array.from(out);
}

const VALID_PROJECT_CATEGORIES = new Set<string>(RD_PROJECT_CATEGORY_OPTIONS);

export function normalizeProjectCategory(
  rawCategory: unknown,
  rawStatus?: unknown,
  rawFin?: unknown,
): RdProjectCategory {
  if (typeof rawCategory === 'string' && (VALID_PROJECT_CATEGORIES.has(rawCategory.trim()) || /^[a-z][a-z0-9_]{0,31}$/.test(rawCategory))) {
    return rawCategory.trim() as RdProjectCategory;
  }
  if (
    rawStatus === 'done' ||
    rawStatus === 'archived' ||
    rawFin === 1 ||
    rawFin === true ||
    rawFin === '1' ||
    rawFin === 'true'
  ) {
    return '已结项';
  }
  return '进行中';
}

export function mapProjectRow(row: Record<string, unknown>): IpdProjectRecord {
  const localEditedFields = Array.from(parseLocalEditedFields(row.local_edited_fields)).sort();
  const raw = parseJsonObject<{ project?: { category?: unknown; fin?: unknown; tpl?: unknown } }>(row.raw_json);
  return {
    id: row.id as number | string | undefined,
    weekly: weeklyFromRow(row),
    workItemId: String(row.work_item_id ?? ''),
    name: String(row.name ?? ''),
    lineName: String(row.line_name ?? ''),
    templateKey: String(row.template_key ?? ''),
    templateName: currentTemplateName(String(row.template_name ?? raw?.project?.tpl ?? '')),
    source: row.source === 'native' ? 'native' : 'meegle',
    grade: row.grade === 'S' || row.grade === 'B' ? row.grade : 'A',
    planningProductCode:
      typeof row.planning_product_code === 'string' ? row.planning_product_code : null,
    projectMembers: Array.isArray(row.project_members) ? row.project_members : [],
    lpdtRoleCode: typeof row.lpdt_role_code === 'string' ? row.lpdt_role_code : null,
    stage: String(row.stage ?? '立项'),
    status: row.status === 'done' ? 'done' : row.status === 'archived' ? 'archived' : 'open',
    projectCategory: normalizeProjectCategory(
      (typeof row.project_category === 'string' && row.project_category.trim()) ||
        raw?.project?.category,
      row.status,
      raw?.project?.fin,
    ),
    isKeyProject: Boolean(row.is_key_project),
    plannedReleaseDate:
      typeof row.planned_release_date === 'string' ? row.planned_release_date : null,
    pvtDate: typeof row.pvt_date === 'string' ? row.pvt_date : null,
    lockVersion: Number(row.lock_version ?? 1),
    ...(localEditedFields.length > 0 ? { localEditedFields } : {}),
    localEditedAt: toIsoString(row.local_edited_at) || null,
    localEditedBy: typeof row.local_edited_by === 'string' ? row.local_edited_by : null,
    createdAt: toIsoString(row.createdAt ?? row.created_at) || undefined,
    updatedAt: toIsoString(row.updatedAt ?? row.updated_at) || undefined,
  };
}

export function normalizeIpdNodeStatus(raw: unknown): IpdNodeStatus {
  const value = String(raw ?? 'not_started').trim();
  if (value === 'doing') return 'in_progress';
  if (value === 'finished' || value === 'completed') return 'done';
  if (value === 'not_applicable') return 'skipped';
  if (
    value === 'not_started' ||
    value === 'in_progress' ||
    value === 'pre_review' ||
    value === 'done' ||
    value === 'blocked' ||
    value === 'skipped'
  ) {
    return value;
  }
  return 'not_started';
}

export function completionRates(rows: Record<string, unknown>[]) {
  let total = 0, effective = 0, done = 0, effectiveDone = 0;
  for (const row of rows) {
    if (row.archived || row.deleted_at || row.is_summary || parseJsonObject(row.raw_json)?.isSummary) continue;
    total++;
    const status = normalizeIpdNodeStatus(row.status);
    if (status === 'done') done++;
    if (row.is_tailored_out || status === 'skipped') continue;
    effective++;
    if (status === 'done') effectiveDone++;
  }
  return {
    totalCompletionRate: total ? Math.round(done * 100 / total) : 0,
    effectiveCompletionRate: effective ? Math.round(effectiveDone * 100 / effective) : 0,
  };
}

export function mapWorkflowNodeRow(row: Record<string, unknown>): IpdWorkflowNodeRecord {
  const rawMeta = parseJsonObject<Record<string, unknown>>(row.raw_json);
  const parentNodeKey =
    typeof row.parent_node_key === 'string' && row.parent_node_key.trim()
      ? row.parent_node_key.trim()
      : typeof rawMeta?.parentNodeKey === 'string' && rawMeta.parentNodeKey.trim()
        ? rawMeta.parentNodeKey.trim()
        : null;
  const isSummary =
    typeof row.is_summary === 'boolean'
      ? row.is_summary
      : Boolean(rawMeta?.isSummary);
  const planLevel =
    typeof row.plan_level === 'string' && row.plan_level.trim()
      ? row.plan_level.trim()
      : typeof rawMeta?.planLevel === 'string' && rawMeta.planLevel.trim()
        ? rawMeta.planLevel.trim()
        : row.source !== 'native' ? resolvePlanLevel(String(row.node_key ?? ''), String(row.code ?? '')) : undefined;
  const wbsLevel =
    typeof rawMeta?.wbsLevel === 'number' && Number.isFinite(rawMeta.wbsLevel)
      ? rawMeta.wbsLevel
      : undefined;
  const reviewType =
    typeof rawMeta?.reviewType === 'string' && rawMeta.reviewType.trim()
      ? rawMeta.reviewType.trim()
      : null;
  return {
    id: row.id as number | string | undefined,
    projectWorkItemId: String(row.project_work_item_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    code: String(row.code ?? ''),
    name: currentReviewName(row.node_key, String(row.name ?? '')),
    stageKey: row.node_key === 'node_1_13' ? 'charter' : (row.stage_key as IpdWorkflowNodeRecord['stageKey']) ?? 'charter',
    stageLabel: row.node_key === 'node_1_13' ? '立项' : String(row.stage_label ?? ''),
    laneKey: (row.lane_key as IpdWorkflowNodeRecord['laneKey']) ?? 'eng',
    nodeType: row.node_type === 'gate' ? 'gate' : 'activity',
    status: normalizeIpdNodeStatus(row.status),
    source: row.source === 'native' ? 'native' : 'meegle',
    ownerRole: String(row.owner_role ?? ''),
    ...(typeof row.owner_name === 'string' && row.owner_name.trim()
      ? { ownerName: row.owner_name }
      : row.owner_name === null
        ? { ownerName: null }
        : {}),
    isTailoredOut: Boolean(row.is_tailored_out),
    plannedStart: typeof row.planned_start === 'string' ? row.planned_start :
      row.source === 'meegle' && typeof rawMeta?.es === 'string' ? rawMeta.es : null,
    plannedEnd: typeof row.planned_end === 'string' ? row.planned_end :
      row.source === 'meegle' && typeof rawMeta?.ef === 'string' ? rawMeta.ef : null,
    ...(row.source === 'meegle' && {
      note: typeof row.note === 'string' ? row.note : '',
      syncState: !parseLocalEditedFields(row.local_edited_fields).size ? 'synced' as const :
        Object.keys(parseJsonObject(row.last_pushed_fields_json) ?? {}).length ? 'awaiting_echo' as const : 'local' as const,
    }),
    actualStart: typeof row.actual_start === 'string' ? row.actual_start : null,
    actualEnd: typeof row.actual_end === 'string' ? row.actual_end : null,
    progressDone: Number(row.progress_done ?? 0),
    progressTotal: Number(row.progress_total ?? 0),
    lockVersion: Number(row.lock_version ?? 1),
    preReviewStage: row.node_key === 'node_1_13' ? '立项' : (rawMeta?.preReviewStage as IpdPreReviewStage | undefined) ?? null,
    autoRules: extractNodeAutoRules(row),
    ...(parentNodeKey !== null ? { parentNodeKey } : {}),
    ...(isSummary ? { isSummary: true } : {}),
    ...(planLevel ? { planLevel } : {}),
    ...(typeof rawMeta?.wbsLinked === 'boolean' && { wbsLinked: rawMeta.wbsLinked }),
    ...(wbsLevel !== undefined ? { wbsLevel } : {}),
    ...(reviewType !== null ? { reviewType } : {}),
    ...(row.archived === true ? { archived: true } : {}),
    ...(typeof row.legacy_snapshot_id === 'string' && row.legacy_snapshot_id.trim()
      ? { legacySnapshotId: row.legacy_snapshot_id.trim() }
      : {}),
  };
}

// A draft needs a stable storage key, but it is not evidence of a PLM binding.
export const DRAFT_REF_PREFIX = 'mcp-draft:';

export function mapDeliverableRow(row: Record<string, unknown>): IpdNodeDeliverable {
  const ref = String(row.artifact_ref_id ?? '');
  return {
    id: row.id as number | string | undefined,
    projectWorkItemId: String(row.project_work_item_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    deliverableName: currentReviewText(String(row.deliverable_name ?? '')),
    artifactKind: row.artifact_kind as IpdNodeDeliverable['artifactKind'],
    ...(row.status === 'submitted' && parseJsonArray(row.active_attachment_ids).length > 0 && { hasSubmittedAttachment: true }),
    artifactRefId: ref.startsWith(DRAFT_REF_PREFIX) ? '' : ref,
    isRequired: row.is_required !== false,
    autoCheckRule: (row.auto_check_rule as IpdAutoCheckRule | null) ?? null,
    lastVerifiedStatus:
      row.last_verified_status === 'pass' || row.last_verified_status === 'fail' || row.last_verified_status === 'block'
        ? row.last_verified_status
        : 'pending',
    lastVerifiedAt: toIsoString(row.last_verified_at) || null,
    boundByUserId: typeof row.bound_by_user_id === 'string' ? row.bound_by_user_id : null,
    boundByRole: String(row.bound_by_role ?? '研发工程师'),
    note: typeof row.note === 'string' ? row.note : null,
  };
}

export function mapCommentRow(row: Record<string, unknown>): IpdNodeComment {
  return {
    id: row.id as number | string | undefined,
    projectWorkItemId: String(row.project_work_item_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    authorUserId: typeof row.author_user_id === 'string' ? row.author_user_id : null,
    authorRole: String(row.author_role ?? '研发工程师'),
    mentionRoles: parseJsonArray<string>(row.mention_roles),
    body: String(row.body ?? ''),
    sourceChannel: (row.source_channel as IpdNodeComment['sourceChannel']) ?? 'workbench',
    feishuMessageId: typeof row.feishu_message_id === 'string' ? row.feishu_message_id : null,
    createdAt: toIsoString(row.createdAt ?? row.created_at, new Date().toISOString()),
  };
}

export function mapCriterionRow(row: Record<string, unknown>): IpdPreReviewCriterion {
  return {
    id: row.id as number | string | undefined,
    projectWorkItemId: String(row.project_work_item_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    itemKey: String(row.item_key ?? ''),
    stage: row.node_key === 'node_1_13' ? '立项' : row.stage as IpdPreReviewStage,
    sortOrder: Number(row.sort_order ?? 0),
    title: String(row.title ?? ''),
    isVeto: Boolean(row.is_veto),
    checkMode: (row.check_mode as IpdPreReviewCriterion['checkMode']) ?? 'manual',
    autoRule: (row.auto_rule as IpdAutoCheckRule | null) ?? null,
    crossStageRef: typeof row.cross_stage_ref === 'string' ? row.cross_stage_ref : null,
    relatedDocs: parseJsonArray<string>(row.related_docs_json),
    criteriaPrompt: criterionPrompt(row.node_key, row.item_key, row.sort_order, row.criteria_prompt),
    verdict: (row.verdict as IpdPreReviewVerdict) ?? 'pending',
    isChecked: Boolean(row.is_checked),
    checkedByRole: typeof row.checked_by_role === 'string' ? row.checked_by_role : null,
    checkedByUserId: typeof row.checked_by_user_id === 'string' ? row.checked_by_user_id : null,
    checkedAt: toIsoString(row.checked_at) || null,
    evidenceNote: typeof row.evidence_note === 'string' ? row.evidence_note : null,
  };
}

export function mapAuditRow(row: Record<string, unknown>): IpdNodeAuditLog {
  return {
    id: row.id as number | string | undefined,
    projectWorkItemId: String(row.project_work_item_id ?? ''),
    nodeKey: String(row.node_key ?? ''),
    action: row.action as IpdNodeAuditLog['action'],
    actorUserId: typeof row.actor_user_id === 'string' ? row.actor_user_id : null,
    actorRole: String(row.actor_role ?? '研发工程师'),
    sourceChannel: (row.source_channel as IpdNodeAuditLog['sourceChannel']) ?? 'workbench',
    beforeJson: parseJsonObject<Record<string, unknown>>(row.before_json),
    afterJson: parseJsonObject<Record<string, unknown>>(row.after_json),
    idempotencyKey: typeof row.idempotency_key === 'string' ? row.idempotency_key : null,
    createdAt: toIsoString(row.createdAt ?? row.created_at, new Date().toISOString()),
  };
}
