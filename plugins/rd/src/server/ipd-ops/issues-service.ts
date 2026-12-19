import { optionCode, optionGuard } from '../admin-config/runtime';
import { isFollowUpName, maskCustomer, normalizeComplaintLine } from '../../shared/ipd-ops/complaints';
import { allocationCodes, projectScope } from '../project-scope';
import { guardNativeCreate, issueCreateOptions, enqueueItem, trackItem, markWritable } from '../meegle-writeback/item-edits';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  IPD_ISSUE_ALLOWED_TRANSITIONS,
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_SOURCE_TYPES,
  IPD_ISSUE_STATUSES,
  IPD_ISSUE_STATUS_LABELS,
  IpdIssueCreateSchema,
  IpdIssueEscalateEcrSchema,
  IpdIssueTransitionSchema,
  IpdIssueUpdateSchema,
  type IpdIssueEcrEscalationMetadata,
  type IpdIssueEscalateEcrResponse,
  type IpdIssueListFilter,
  type IpdIssueListResponse,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
  type IpdIssueStatus,
} from '../../shared/ipd-ops/index';
import type { WorkbenchActor } from '../auth-helpers';
import {
  IpdOpsServiceError,
  isUniqueConstraintError,
  nextSeqNumber,
  runInIpdOpsTransaction,
  toIso,
  toPlain,
} from './errors';
import { itemAssignment } from './responsible-person';
import { assertZeroPiiWorkItemPayload } from './pii-check';
import {
  isClosedRetestTriggerStatus,
  markLinkedTestRunsRetestNeeded,
} from '../test-mgmt/hooks';

const ECR_CLAIM_SENTINEL = 'PENDING';

export type IpdIssueEcrCreateHook = (params: {
  issue: IpdIssueRecord;
  metadata: IpdIssueEcrEscalationMetadata;
  actor: WorkbenchActor;
  note?: string;
  transaction?: unknown;
}) => Promise<{ ecrNo: string }>;

function getIssuesModel(db: Database) {
  const col = db.getCollection('rd_ipd_issues');
  if (!col?.model) {
    throw new IpdOpsServiceError(
      'IPD_ISSUES_COLLECTION_MISSING',
      500,
      'rd_ipd_issues 数据表尚未注册',
    );
  }
  return col.model;
}

export function temporarilyClosed(row: Record<string, any>) {
  const extra = row.custom_fields;
  return [row.status, extra?.sourceStatus, extra?.status, extra?.statusLabel, extra?.originalStatus]
    .some(value => value === '暂时关闭' || value === 'temporarily_closed');
}

export function mapIssueRow(raw: Record<string, any>): IpdIssueRecord {
  const boundComplaint = raw.source_type === 'customer_complaint' && (raw.external_record_id || raw.follow_up_names != null);
  const names: string[] | undefined = boundComplaint
    ? Array.isArray(raw.follow_up_names) && raw.follow_up_names.every(isFollowUpName) ? raw.follow_up_names : []
    : undefined;
  return {
    id: Number(raw.id ?? 0),
    ...(raw.source_type === 'customer_complaint' && {
      productLine: normalizeComplaintLine(raw.product_line ?? ''),
      maskedCustomer: maskCustomer(raw.customer_alias),
      productModel: String(raw.custom_fields?.productModel || raw.custom_fields?.model || raw.product_code || ''),
      faultCategory: String(raw.custom_fields?.faultCategory || raw.custom_fields?.faultType || ''),
      collaborators: raw.collaborators ?? [],
      followUpNames: names,
      reportedOn: String(raw.reported_on ?? ''),
      temporarilyClosed: temporarilyClosed(raw),
    }),
    issueCode: String(raw.issue_code ?? ''),
    sourceType: (raw.source_type || 'hardware_dvt') as IpdIssueSourceType,
    priority: raw.priority ?? 'P1',
    severity: (raw.severity || 'S1') as IpdIssueSeverity,
    projectId: String(raw.project_id ?? ''),
    productCode: String(raw.product_code ?? ''),
    title: String(raw.title ?? ''),
    reproSteps: String(raw.repro_steps ?? ''),
    rootCause: String(raw.root_cause ?? ''),
    status: raw.source_type === 'customer_complaint' && raw.status === '已关闭'
      ? 'closed' : (raw.status || 'open') as IpdIssueStatus,
    ...(raw.source_type !== 'customer_complaint' && { ownerUserId: raw.owner_user_id ?? null }),
    ownerName: names ? names[0] ?? '' : String(raw.owner_name ?? ''),
    ownerDepartmentName: raw.owner_department_name ?? undefined,
    linkedEcrNo: raw.linked_ecr_no ? String(raw.linked_ecr_no) : null,
    sourceSystem: raw.source_system === 'meegle' ? 'meegle' : 'native',
    externalWorkItemId: raw.external_work_item_id ? String(raw.external_work_item_id) : null,
    externalItemType: raw.external_item_type ? String(raw.external_item_type) : null,
    syncedAt: raw.synced_at ? toIso(raw.synced_at) : null,
    lockVersion: Number(raw.lock_version ?? 1),
    createdAt: raw.source_type === 'customer_complaint' && !raw.createdAt && !raw.created_at
      ? '' : toIso(raw.createdAt ?? raw.created_at),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at),
  };
}

export function assertValidIssueTransition(from: IpdIssueStatus, to: IpdIssueStatus): void {
  if (from === to) return;
  const allowed = IPD_ISSUE_ALLOWED_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new IpdOpsServiceError(
      'INVALID_ISSUE_TRANSITION',
      400,
      `问题状态不允许从「${IPD_ISSUE_STATUS_LABELS[from]}」直接流转至「${IPD_ISSUE_STATUS_LABELS[to]}」`,
      { from, to, allowed },
    );
  }
}

export function buildEcrEscalationMetadata(issue: IpdIssueRecord): IpdIssueEcrEscalationMetadata {
  const isMeegleReadonly = issue.sourceSystem === 'meegle';
  const alreadyLinked = Boolean(issue.linkedEcrNo);
  const eligible = !isMeegleReadonly && !alreadyLinked && issue.status !== 'closed';
  const reason = isMeegleReadonly
    ? '该问题来自飞书项目只读同步，禁止发起 ECR 变更升级'
    : alreadyLinked
      ? `该问题已关联工程变更单 ${issue.linkedEcrNo}`
      : issue.status === 'closed'
        ? '已闭环问题不可直接发起 ECR 变更，如需变更请先重新打开'
        : null;

  const reasonType = issue.sourceType === 'customer_complaint' ? '客户定制' : '品质整改';
  const evalParts = [
    `来源统一问题池：${issue.issueCode}（${IPD_ISSUE_SOURCE_LABELS[issue.sourceType] ?? issue.sourceType} · ${issue.severity}）`,
    issue.productCode ? `关联产品：${issue.productCode}` : null,
    issue.rootCause ? `根因分析：${issue.rootCause}` : null,
  ].filter(Boolean);

  return {
    issueId: issue.id,
    issueCode: issue.issueCode,
    eligible,
    alreadyLinked,
    linkedEcrNo: issue.linkedEcrNo,
    reason,
    suggestedEcrPayload: {
      title: `${issue.issueCode} 整改变更：${issue.title}`,
      reasonType,
      productCode: issue.productCode || issue.projectId,
      evalNote: evalParts.join(' | '),
      sourceIssueCode: issue.issueCode,
    },
  };
}

function createZeroSourceCounts(): Record<IpdIssueSourceType, number> {
  const counts = {} as Record<IpdIssueSourceType, number>;
  for (const s of IPD_ISSUE_SOURCE_TYPES) counts[s] = 0;
  return counts;
}

function createZeroSeverityCounts(): Record<IpdIssueSeverity, number> {
  const counts = {} as Record<IpdIssueSeverity, number>;
  for (const sev of IPD_ISSUE_SEVERITIES) counts[sev] = 0;
  return counts;
}

const complaintSelection = z.object({
  projects: z.array(z.string().min(1).max(120)).max(200),
  statuses: z.array(z.enum(IPD_ISSUE_STATUSES)).max(IPD_ISSUE_STATUSES.length),
  severities: z.array(z.enum(IPD_ISSUE_SEVERITIES)).max(IPD_ISSUE_SEVERITIES.length),
}).strict();

function parseComplaintSelection(value: string) {
  try {
    return complaintSelection.parse(JSON.parse(value));
  } catch {
    throw new IpdOpsServiceError('INVALID_COMPLAINT_FILTER', 400, '客诉筛选条件无效');
  }
}

function complaintOrder(a: IpdIssueRecord, b: IpdIssueRecord) {
  const closed = (i: IpdIssueRecord) => Number(i.status === 'closed' || !!i.temporarilyClosed);
  return closed(a) - closed(b)
    || (b.reportedOn ?? '').localeCompare(a.reportedOn ?? '')
    || b.createdAt.localeCompare(a.createdAt)
    || b.id - a.id;
}

export async function listIpdIssues(
  db: Database,
  filter: IpdIssueListFilter = {},
): Promise<IpdIssueListResponse> {
  const sourceType = (filter.sourceType ?? '').trim();
  const excludeRisk = filter.excludeRisk === true;
  const sourceSystem = (filter.sourceSystem ?? '').trim();
  const externalItemType = (filter.externalItemType ?? '').trim();
  const severity = (filter.severity ?? '').trim();
  const status = (filter.status ?? '').trim();
  const projectId = (filter.projectId ?? '').trim();
  await projectScope(db)?.requireProject(projectId);
  const lines = new Set((filter.productLine ?? '').split(',').map(normalizeComplaintLine).filter(Boolean));
  const complaintView = sourceType === 'customer_complaint' || lines.size > 0;
  const paged = complaintView && (filter.page !== undefined || filter.pageSize !== undefined);
  const page = filter.page ?? 1;
  const pageSize = filter.pageSize ?? 20;
  if (paged && (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize)
    || pageSize < 1 || pageSize > 200 || !Number.isSafeInteger(page * pageSize))) {
    throw new IpdOpsServiceError('INVALID_COMPLAINT_PAGE', 400, '客诉分页参数无效');
  }
  const selection = complaintView && filter.complaintSelection
    ? parseComplaintSelection(filter.complaintSelection) : undefined;
  const productCode = (filter.productCode ?? '').trim().toLowerCase();
  const q = (filter.q ?? '').trim().toLowerCase();

  const col = db.getCollection('rd_ipd_issues');
  const rows = col
    ? await col.model.findAll({
        raw: true,
        attributes: [
          'id', 'deleted_at', 'source_type', 'external_record_id', 'follow_up_names', 'product_line', 'customer_alias',
          'custom_fields', 'collaborators', 'reported_on', 'issue_code', 'priority', 'severity', 'project_id',
          'product_code', 'title', 'repro_steps', 'root_cause', 'status', 'owner_name',
          'owner_user_id', 'owner_department_name', 'linked_ecr_no',
          'source_system', 'external_work_item_id', 'external_item_type', 'synced_at', 'lock_version',
          'createdAt', 'updatedAt',
        ],
        where: {
          ...(externalItemType && { external_item_type: externalItemType }),
          ...(sourceSystem === 'meegle' && { source_system: sourceSystem }),
          ...(projectId && { project_id: projectId }),
          ...(paged && { source_type: 'customer_complaint' }),
        },
        order: [['id', 'DESC']],
      })
    : [];
  const all: IpdIssueRecord[] = rows.filter(r => !toPlain(r).deleted_at).map((r: any) => mapIssueRow(toPlain(r)));
  await markWritable(db, all);
  // Facet options describe the entire ledger, independent of search, selection and page.
  const facets = paged ? {
    lines: Object.create(null), projects: Object.create(null),
    statuses: Object.create(null), severities: Object.create(null),
  } : undefined;
  function count(group: Record<string, number>, value: string) {
    group[value] = (group[value] ?? 0) + 1;
  }

  const baseScoped = all.filter((issue) => {
    if (complaintView && !sourceSystem && issue.sourceSystem === 'meegle') return false;
    if (excludeRisk && issue.sourceType === 'risk') return false;
    if (sourceSystem && sourceSystem !== 'ALL' && (issue.sourceSystem ?? 'native') !== sourceSystem) {
      return false;
    }
    if (externalItemType && issue.externalItemType !== externalItemType) return false;
    if (projectId && issue.projectId !== projectId) return false;
    if (facets) {
      if (issue.sourceType !== 'customer_complaint') return false;
      count(facets.lines, issue.productLine || '未分类');
      count(facets.projects, issue.projectId);
      count(facets.statuses, issue.status);
      count(facets.severities, issue.severity);
    }
    if (lines.size && !lines.has(issue.productLine || '未分类')) return false;
    if (selection?.projects.length && !selection.projects.includes(issue.projectId)) return false;
    if (selection?.statuses.length && !selection.statuses.includes(issue.status)) return false;
    if (selection?.severities.length && !selection.severities.includes(issue.severity)) return false;
    if (productCode && issue.productCode.toLowerCase() !== productCode) return false;
    if (status && status !== 'ALL' && issue.status !== status) return false;
    if (q) {
      const hit =
        issue.productLine?.toLowerCase().includes(q) ||
        issue.productModel?.toLowerCase().includes(q) ||
        issue.faultCategory?.toLowerCase().includes(q) ||
        issue.maskedCustomer?.toLowerCase().includes(q) ||
        issue.issueCode.toLowerCase().includes(q) ||
        issue.title.toLowerCase().includes(q) ||
        issue.productCode.toLowerCase().includes(q) ||
        issue.projectId.toLowerCase().includes(q) ||
        issue.rootCause.toLowerCase().includes(q) ||
        issue.reproSteps.toLowerCase().includes(q) ||
        issue.ownerName.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const countsBySource = createZeroSourceCounts();
  const countsBySeverity = createZeroSeverityCounts();
  for (const item of baseScoped) {
    if (item.sourceType in countsBySource) countsBySource[item.sourceType] += 1;
    if (item.severity in countsBySeverity) countsBySeverity[item.severity] += 1;
  }

  const items = baseScoped.filter((issue) => {
    if (sourceType && sourceType !== 'ALL') {
      if (sourceType === 'rd_issue') {
        if (issue.sourceType !== 'hardware_dvt' && issue.externalItemType !== '10') return false;
      } else if (issue.sourceType !== sourceType) {
        return false;
      }
    }
    if (severity && severity !== 'ALL' && issue.severity !== severity) return false;
    return true;
  });

  if (complaintView) items.sort(complaintOrder);
  const openCount = items.filter((i) => i.status !== 'closed' && !i.temporarilyClosed).length;
  const criticalOpenCount = items.filter(
    (i) => i.status !== 'closed' && !i.temporarilyClosed && (i.severity === 'S0' || i.severity === 'S1'),
  ).length;

  const createOptions = await issueCreateOptions(db, projectId);
  return {
    ...(createOptions && { createOptions }),
    total: items.length,
    openCount,
    criticalOpenCount,
    countsBySource,
    countsBySeverity,
    ...(facets && { complaintFacets: facets }),
    items: paged ? items.slice((page - 1) * pageSize, page * pageSize) : items,
  };
}

export async function createIpdIssue(
  db: Database,
  input: unknown,
  actor: WorkbenchActor,
  nowMs = Date.now(),
  transaction?: unknown,
): Promise<IpdIssueRecord> {
  if (transaction) return createIssueInTransaction(db, input, actor, nowMs, transaction);
  return runInIpdOpsTransaction(db, 'rd_ipd_issues:create', tx =>
    createIssueInTransaction(db, input, actor, nowMs, tx));
}

async function createIssueInTransaction(db: Database, input: unknown, actor: WorkbenchActor,
  nowMs: number, transaction?: unknown): Promise<IpdIssueRecord> {
  assertZeroPiiWorkItemPayload(input, '研发问题/客诉');
  const parsed = IpdIssueCreateSchema.extend({ sourceType: optionCode.default('hardware_dvt') }).safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_ISSUE', 400, '研发问题参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  (await optionGuard(db, 'issue_source', data.sourceType, transaction))();
  const model = getIssuesModel(db);
  const year = new Date(nowMs).toISOString().slice(0, 4);
  const txOpts = transaction ? { transaction } : {};

  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = (await model.findAll({ raw: true, attributes: ['issue_code'], ...txOpts })).map(toPlain);
    const issueCode =
      data.issueCode ??
      `ISS-${year}-${String(
        nextSeqNumber(
          projectScope(db) || model.unscoped ? await allocationCodes(db, 'rd_ipd_issues', 'issue_code', txOpts) : existing.map((r: any) => String(r.issue_code ?? '')),
          /^ISS-\d{4}-(\d+)$/,
        ),
      ).padStart(3, '0')}`;

    if (existing.some((r: any) => String(r.issue_code) === issueCode)) {
      if (data.issueCode || attempt === 2) {
        throw new IpdOpsServiceError('DUPLICATE_ISSUE_CODE', 409, `问题编号已存在：${issueCode}`, {
          issueCode,
        });
      }
      continue;
    }

    try {
      const created = await model.create(
        {
          issue_code: issueCode,
          source_type: data.sourceType,
          ...(data.sourceType === 'customer_complaint' && { owner_user_id: actor.userId }),
          severity: data.severity,
          priority: data.priority,
          project_id: data.projectId,
          product_code: data.productCode,
          title: data.title,
          repro_steps: data.reproSteps,
          root_cause: data.rootCause,
          status: 'open',
          ...(data.sourceType === 'customer_complaint'
            ? { owner_name: data.ownerName?.trim() || actor.name }
            : await itemAssignment(db, transaction, data, actor)),
          linked_ecr_no: null,
          source_system: 'native',
          created_by_user_id: actor.userId,
          lock_version: 1,
        },
        txOpts,
      );
      await enqueueItem(db, transaction, actor, 'issue', toPlain(created));
      return mapIssueRow(toPlain(created));
    } catch (err) {
      if (!data.issueCode && isUniqueConstraintError(err) && attempt < 2) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        throw new IpdOpsServiceError('DUPLICATE_ISSUE_CODE', 409, `问题编号已存在：${issueCode}`, {
          issueCode,
        });
      }
      throw err;
    }
  }

  throw new IpdOpsServiceError('DUPLICATE_ISSUE_CODE', 409, '问题编号分配冲突，请重试');
}

export async function updateIpdIssue(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
): Promise<IpdIssueRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_ISSUE_ID', 400, '问题 ID 无效');
  }
  assertZeroPiiWorkItemPayload(input, '研发问题/客诉');
  const parsed = IpdIssueUpdateSchema.extend({ sourceType: optionCode.optional() }).safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_IPD_ISSUE_UPDATE', 400, '更新研发问题参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const data = parsed.data;
  const checkSource = await optionGuard(db, 'issue_source', data.sourceType);
  const model = getIssuesModel(db);

  return runInIpdOpsTransaction(db, `rd_ipd_issues:${id}`, async transaction => {
    const txOpts = transaction ? { transaction } : {};
    const row = await model.findOne({ where: { id }, ...txOpts, lock: !!transaction });
    if (!row) {
      throw new IpdOpsServiceError('ISSUE_NOT_FOUND', 404, `未找到研发问题 #${id}`);
    }
    const existing = mapIssueRow(toPlain(row));
    checkSource(existing.sourceType);

    if (existing.lockVersion !== data.lockVersion) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `问题 ${existing.issueCode} 已被其他成员更新（当前版本 v${existing.lockVersion}，提交版本 v${data.lockVersion}）`,
        {
          issueId: id,
          issueCode: existing.issueCode,
          currentLockVersion: existing.lockVersion,
          expectedLockVersion: data.lockVersion,
        },
      );
    }

    // Native complaints belong to the 8D workflow. Meegle 11 uses its own field allowlist.
    if (existing.sourceSystem !== 'meegle' &&
        (existing.sourceType === 'customer_complaint' || data.sourceType === 'customer_complaint')) {
      if (existing.sourceType !== 'customer_complaint') {
        await guardNativeCreate(db, transaction, 'issue', String(id));
      }
      throw new IpdOpsServiceError('COMPLAINT_REQUIRED', 409, '请在客诉 8D 详情中修改');
    }

    const nextStatus = data.status ?? existing.status;
    const nextSeverity = data.severity ?? existing.severity;
    const nextRootCause = data.rootCause ?? existing.rootCause;
    assertValidIssueTransition(existing.status, nextStatus);

    if (
      nextStatus === 'closed' &&
      existing.status !== 'closed' &&
      (nextSeverity === 'S0' || nextSeverity === 'S1') &&
      !nextRootCause.trim()
    ) {
      throw new IpdOpsServiceError(
        'ROOT_CAUSE_REQUIRED',
        400,
        `关闭 ${nextSeverity} 高危问题前必须填写根因分析（Root Cause）`,
        { issueId: id, severity: nextSeverity },
      );
    }

    // Note: linked_ecr_no is intentionally excluded here (P1-5) — only escalateIpdIssueToEcr sets it.
    const updates = {
      ...(data.sourceType !== undefined && { source_type: data.sourceType }),
      ...(data.severity !== undefined && { severity: nextSeverity }),
      ...(data.priority !== undefined && { priority: data.priority }),
      ...(data.projectId !== undefined && { project_id: data.projectId }),
      ...(data.productCode !== undefined && { product_code: data.productCode }),
      ...(data.title !== undefined && { title: data.title }),
      ...(data.reproSteps !== undefined && { repro_steps: data.reproSteps }),
      ...(data.rootCause !== undefined && { root_cause: nextRootCause }),
      ...(data.status !== undefined && { status: nextStatus }),
      ...await itemAssignment(db, transaction, data),
      lock_version: existing.lockVersion + 1,
    };

    trackItem('issue', toPlain(row), updates, actor);
    const hint = await enqueueItem(db, transaction, actor, 'issue', toPlain(row), updates);
    const updateRes = await model.update(updates, {
      where: { id, lock_version: data.lockVersion }, ...txOpts,
    });
    const affected = Array.isArray(updateRes) ? Number(updateRes[0]) : Number(updateRes ?? 0);
    if (affected === 0) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `问题 ${existing.issueCode} 发生并发更新冲突，请刷新后重试`,
        { issueId: id, expectedLockVersion: data.lockVersion },
      );
    }

    // Closed Loop 1 Auto-Retest: when an issue transitions to closed/resolved/done/verified,
    // automatically mark any linked failing/blocked test runs as `retest_needed`.
    if (
      isClosedRetestTriggerStatus(nextStatus) &&
      !isClosedRetestTriggerStatus(existing.status)
    ) {
      await markLinkedTestRunsRetestNeeded(db, id, transaction);
    }

    const refreshed = await model.findOne({ where: { id }, ...txOpts });
    const result = mapIssueRow(refreshed ? toPlain(refreshed) : { ...toPlain(row), ...updates });
    return { ...result, ...hint };
  });
}

export async function transitionIpdIssue(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
): Promise<IpdIssueRecord> {
  assertZeroPiiWorkItemPayload(input, '研发问题/客诉');
  const parsed = IpdIssueTransitionSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_ISSUE_TRANSITION_INPUT', 400, '问题状态流转参数无效', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  return updateIpdIssue(
    db,
    id,
    {
      status: parsed.data.targetStatus,
      ...(parsed.data.rootCause !== undefined ? { rootCause: parsed.data.rootCause } : {}),
      lockVersion: parsed.data.lockVersion,
    },
    actor,
  );
}

export async function escalateIpdIssueToEcr(
  db: Database,
  id: number,
  input: unknown,
  actor: WorkbenchActor,
  _nowMs = Date.now(),
  createEcrHook?: IpdIssueEcrCreateHook,
  verifyComplaint?: () => Promise<{ userId: string; admin: boolean; writer: boolean }>,
): Promise<IpdIssueEscalateEcrResponse> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new IpdOpsServiceError('INVALID_ISSUE_ID', 400, '问题 ID 无效');
  }
  const parsed = IpdIssueEscalateEcrSchema.safeParse(input);
  if (!parsed.success) {
    throw new IpdOpsServiceError('INVALID_ECR_ESCALATION', 400, '转 ECR 参数校验失败（必须提供 lockVersion）', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  const explicitEcrNo = data.explicitEcrNo?.trim() || '';

  // P1-4: Never fabricate fake ECR numbers colliding with plm/ecr-service when hook is absent.
  if (!explicitEcrNo && !createEcrHook) {
    throw new IpdOpsServiceError(
      'ECR_ESCALATION_UNAVAILABLE',
      501,
      'PLM ECR 升级服务尚未挂载，无法自动生成 ECR 编号（请注入 createEcrHook 或关联已存在的 ECR 编号）',
      { issueId: id },
    );
  }

  const model = getIssuesModel(db);

  // P2-1: Serialize cross-issue ECR number generation on a shared sequence lock key
  // so two concurrent issue escalations never collide on `rd_plm_ecrs.ecr_no`.
  const lockKey = explicitEcrNo ? `rd_ipd_issues:ecr:${id}` : 'rd_plm_ecrs:seq';

  return runInIpdOpsTransaction(db, lockKey, async (transaction) => {
    const txOpts = transaction ? { transaction } : {};

    if (explicitEcrNo) {
      const ecrCol = db.getCollection('rd_plm_ecrs');
      const foundEcr = ecrCol?.model
        ? await ecrCol.model.findOne({ where: { ecr_no: explicitEcrNo }, ...txOpts })
        : null;
      if (!foundEcr) {
        throw new IpdOpsServiceError(
          'ECR_NOT_FOUND',
          404,
          `指定的工程变更申请 ${explicitEcrNo} 不存在，禁止关联无效 ECR 编号`,
          { explicitEcrNo },
        );
      }
    }

    const row = await model.findOne({ where: { id }, ...txOpts });
    if (!row) {
      throw new IpdOpsServiceError('ISSUE_NOT_FOUND', 404, `未找到研发问题 #${id}`);
    }
    const issue = mapIssueRow(toPlain(row));

    if (issue.sourceSystem === 'meegle') {
      throw new IpdOpsServiceError(
        'MEEGLE_RECORD_READONLY',
        409,
        `问题 ${issue.issueCode} 来自飞书项目只读同步，禁止发起 ECR 变更升级`,
        { issueId: id, issueCode: issue.issueCode, sourceSystem: issue.sourceSystem },
      );
    }

    const complaint = issue.sourceType === 'customer_complaint' ? toPlain(row) : null;
    if (complaint) {
      const editor = await verifyComplaint?.();
      if (!transaction || !editor?.writer || (!editor.admin && editor.userId !== complaint.owner_user_id)) {
        throw new IpdOpsServiceError('FORBIDDEN', 403, '仅责任人或管理员可转客诉变更');
      }
    }
    if (issue.linkedEcrNo) {
      throw new IpdOpsServiceError(
        'ISSUE_ALREADY_LINKED_ECR',
        409,
        `问题 ${issue.issueCode} 已关联 ECR ${issue.linkedEcrNo}，禁止重复升级变更单`,
        { issueId: id, linkedEcrNo: issue.linkedEcrNo },
      );
    }
    if (issue.lockVersion !== data.lockVersion) {
      throw new IpdOpsServiceError(
        'VERSION_CONFLICT',
        409,
        `问题 ${issue.issueCode} 版本已变更（当前 v${issue.lockVersion}，提交 v${data.lockVersion}），请刷新后再转 ECR`,
        {
          issueId: id,
          currentLockVersion: issue.lockVersion,
          expectedLockVersion: data.lockVersion,
        },
      );
    }

    const metadata = buildEcrEscalationMetadata(issue);
    if (!metadata.eligible) {
      throw new IpdOpsServiceError(
        'ISSUE_NOT_ELIGIBLE_FOR_ECR',
        400,
        metadata.reason ?? `问题 ${issue.issueCode} 当前状态不可发起 ECR 变更`,
        { issueId: id, status: issue.status },
      );
    }

    // P1-4: Claim atomically BEFORE invoking hook so concurrent escalations cannot create orphan ECRs.
    const claimedVersion = issue.lockVersion + 1;
    const claimRes = await model.update(
      { linked_ecr_no: ECR_CLAIM_SENTINEL, lock_version: claimedVersion },
      { where: { id, lock_version: issue.lockVersion, linked_ecr_no: null }, ...txOpts },
    );
    const claimed = Array.isArray(claimRes) ? Number(claimRes[0]) : Number(claimRes ?? 0);
    if (claimed === 0) {
      throw new IpdOpsServiceError(
        'ISSUE_ALREADY_LINKED_ECR',
        409,
        `问题 ${issue.issueCode} 正在并发转 ECR 或版本已冲突，请刷新后重试`,
        { issueId: id },
      );
    }

    let ecrNo = explicitEcrNo;
    try {
      if (!ecrNo && createEcrHook) {
        const hooked = await createEcrHook({
          issue,
          metadata,
          actor,
          note: data.note,
          transaction,
        });
        ecrNo = String(hooked?.ecrNo ?? '').trim();
        if (!ecrNo) {
          throw new IpdOpsServiceError(
            'ECR_ESCALATION_FAILED',
            502,
            'ECR 创建钩子未返回有效的 ECR 编号',
          );
        }
      }

      const nextStatus: IpdIssueStatus =
        issue.status === 'open' || issue.status === 'triaged' ? 'fixing' : issue.status;

      await model.update(
        { linked_ecr_no: ecrNo, status: nextStatus,
          ...(complaint?.product_line && nextStatus !== issue.status && {
            local_edited_fields: [...new Set([...(complaint.local_edited_fields ?? []), 'status'])],
          }) },
        { where: { id, linked_ecr_no: ECR_CLAIM_SENTINEL }, ...txOpts },
      );

      if (complaint) {
        await db.sequelize.query("INSERT INTO rd_complaint_audit(event,actor,issue_id,detail) VALUES('ecr',$1,$2,$3::jsonb)",
          { transaction, bind: [actor.userId, id, JSON.stringify({ version: claimedVersion, status: nextStatus })] });
      }
      const refreshed = await model.findOne({ where: { id }, ...txOpts });
      const updatedIssue = refreshed
        ? mapIssueRow(toPlain(refreshed))
        : { ...issue, linkedEcrNo: ecrNo, status: nextStatus, lockVersion: claimedVersion };

      return {
        ok: true,
        issue: updatedIssue,
        escalation: buildEcrEscalationMetadata(updatedIssue),
        ecrNo,
      };
    } catch (err) {
      // If running without real SQL rollback (e.g., mock DB), explicitly release the claim.
      if (!transaction) {
        await model.update(
          { linked_ecr_no: null, lock_version: issue.lockVersion },
          { where: { id, linked_ecr_no: ECR_CLAIM_SENTINEL } },
        );
      }
      throw err;
    }
  });
}
