import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { isFollowUpName, maskCustomer, normalizeComplaintLine } from '../../shared/ipd-ops/complaints';
import { parseLocalEditedFields } from '../../shared/local-edit-fields';
import {
  IPD_ISSUE_SEVERITIES, IPD_ISSUE_SOURCE_TYPES, IPD_ISSUE_STATUSES,
  type IpdIssueListFilter, type IpdIssueListResponse, type IpdIssueRecord,
  type IpdIssueSeverity, type IpdIssueSourceType, type IpdIssueStatus, type WorkItemDocLink,
} from '../../shared/ipd-ops/index';
import { parseJsonArray } from '../ipd/ipd-error';
import { projectScope } from '../project-scope';
import { runtimeSettings } from '../admin-config/runtime';
import { issueCreateOptions, markWritable } from '../meegle-writeback/item-edits';
import { IpdOpsServiceError, toIso, toPlain } from './errors';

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
    ...(raw.pilot_batch_id != null && { pilotBatchId: Number(raw.pilot_batch_id) }),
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
    ...(raw.stage_name && { stageName: String(raw.stage_name) }),
    dueDate: raw.due_date || null,
    // JSONB does not keep the key order.
    docLinks: parseJsonArray<WorkItemDocLink>(raw.doc_links).map(({ title, url }) => ({ title, url })),
    attachmentIds: parseJsonArray<string>(raw.attachment_ids),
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

function createZeroSourceCounts(configuredSources: readonly string[] = []): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const s of IPD_ISSUE_SOURCE_TYPES) counts[s] = 0;
  for (const s of configuredSources) {
    if (s && !Object.hasOwn(counts, s)) counts[s] = 0;
  }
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
          'id', 'deleted_at', 'pilot_batch_id', 'source_type', 'external_record_id', 'follow_up_names', 'product_line', 'customer_alias',
          'custom_fields', 'collaborators', 'reported_on', 'issue_code', 'priority', 'severity', 'project_id',
          'product_code', 'title', 'repro_steps', 'root_cause', 'status', 'owner_name',
          'owner_user_id', 'owner_department_name', 'stage_name', 'due_date', 'doc_links', 'attachment_ids', 'linked_ecr_no',
          'source_system', 'external_work_item_id', 'external_item_type', 'synced_at', 'lock_version',
          'createdAt', 'updatedAt', 'local_edited_fields',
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
  const records = rows.map(toPlain).filter(row => !row.deleted_at);
  const all = records.map(mapIssueRow);
  await markWritable(db, all.filter((_, i) => !parseLocalEditedFields(records[i].local_edited_fields).has('project_id')));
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

  const configuredSources = (await runtimeSettings(db)).issue_source.map((opt) => opt.option_code);
  const countsBySource = createZeroSourceCounts(configuredSources);
  const countsBySeverity = createZeroSeverityCounts();
  for (const item of baseScoped) {
    const src = item.sourceType;
    if (src) countsBySource[src] = (Object.hasOwn(countsBySource, src) ? countsBySource[src] : 0) + 1;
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
