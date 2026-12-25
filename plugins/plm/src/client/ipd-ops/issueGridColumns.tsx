import type {
  CollectionColumnOption,
  CollectionFilterDef,
  CollectionSort,
  CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight } from 'lucide-react';
import React from 'react';
import { defaultHidden, headings, locked } from '../../shared/adminConfig';
import { complaintPeople } from '../../shared/ipd-ops/complaints';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_STATUSES,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueListResponse,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
  type IpdIssueStatus,
} from '../../shared/ipd-ops/index';
import { personName } from '../../shared/ipd-ops/person';
import { columnWidth, type LedgerView } from '../admin-config/runtime';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import type { ListGroup } from '../ui/listGrouping';
import { SemanticPill, type SemanticTone } from './sharedStyles';

const ISSUE_LOCKED_KEYS = new Set(locked.issues);
const ISSUE_DEFAULT_HIDDEN_KEYS = new Set(defaultHidden.issues);

const SEVERITY_TONE: Record<IpdIssueSeverity, SemanticTone> = {
  S0: 'danger',
  S1: 'warning',
  S2: 'info',
  S3: 'neutral',
};

const ISSUE_STATUS_TONE: Record<IpdIssueStatus, SemanticTone> = {
  open: 'danger',
  triaged: 'warning',
  fixing: 'info',
  verifying: 'info',
  closed: 'success',
};

const ISSUE_3IN1_SOURCE_LABELS: Record<IpdIssueSourceType, string> = {
  ...IPD_ISSUE_SOURCE_LABELS,
  hardware_dvt: '研发问题',
};

export const complaintColumns = {
  productLine: '产品线',
  productModel: '产品型号',
  faultCategory: '故障分类',
  severity: '严重度',
  maskedCustomer: '脱敏客户',
  ownerName: '责任人',
  collaborators: '协同人员',
  reportedOn: '反馈日期',
  status: '状态',
} as const;

const SEVERITY_RANK: Record<IpdIssueSeverity, number> = { S0: 0, S1: 1, S2: 2, S3: 3 };
const STATUS_RANK: Record<IpdIssueStatus, number> = { open: 0, triaged: 1, fixing: 2, verifying: 3, closed: 4 };

export function complaintContent(issue: IpdIssueRecord) {
  function summary(text: string) {
    const title = text.trim();
    const code = issue.issueCode.trim();
    const prefix = code && title.startsWith(code) && !/^[\w]/.test(title.slice(code.length))
      ? code : title.match(/^[【[]?CC-[a-z0-9_-]+[】\]]?/i)?.[0];
    return prefix ? title.slice(prefix.length).replace(/^[\s:：|｜/—–-]+/, '') : title;
  }
  return summary(issue.title) || summary(issue.reproSteps) || '查看客诉详情';
}

export function rebuildIssueListResponse(
  items: IpdIssueRecord[],
  createOptions: IpdIssueListResponse['createOptions'],
): IpdIssueListResponse {
  const nonRisk = items.filter((i) => i.sourceType !== 'risk');
  return {
    createOptions,
    total: nonRisk.length,
    openCount: nonRisk.filter((i) => i.status !== 'closed' && !i.temporarilyClosed).length,
    criticalOpenCount: nonRisk.filter(
      (i) => i.status !== 'closed' && !i.temporarilyClosed && (i.severity === 'S0' || i.severity === 'S1'),
    ).length,
    countsBySource: {
      hardware_dvt: nonRisk.filter((i) => i.sourceType === 'hardware_dvt').length,
      software_bug: nonRisk.filter((i) => i.sourceType === 'software_bug').length,
      customer_complaint: nonRisk.filter((i) => i.sourceType === 'customer_complaint').length,
      risk: 0,
    },
    countsBySeverity: {
      S0: nonRisk.filter((i) => i.severity === 'S0').length,
      S1: nonRisk.filter((i) => i.severity === 'S1').length,
      S2: nonRisk.filter((i) => i.severity === 'S2').length,
      S3: nonRisk.filter((i) => i.severity === 'S3').length,
    },
    items: nonRisk,
  };
}

export function sortIssueItems(
  items: readonly IpdIssueRecord[],
  sort: CollectionSort | null,
  sortOptions: readonly CollectionSortOption<IpdIssueRecord>[],
): readonly IpdIssueRecord[] {
  if (!sort) return items;
  const opt = sortOptions.find((o) => o.key === sort.key);
  if (!opt) return items;
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    if (opt.compare) return sign * opt.compare(a, b);
    const left = opt.getValue?.(a);
    const right = opt.getValue?.(b);
    if (left == null || left === '') return right == null || right === '' ? 0 : 1;
    if (right == null || right === '') return -1;
    return sign * String(left).localeCompare(String(right), 'zh-CN', { numeric: true });
  });
}

export function buildIssueCollectionFilters({
  complaints,
  showFilters,
  facets,
  tabItems,
  projectId,
  availableProjects,
}: {
  complaints: boolean;
  showFilters: boolean;
  facets?: IpdIssueListResponse['complaintFacets'];
  tabItems: readonly IpdIssueRecord[];
  projectId?: string;
  availableProjects: ReadonlyArray<{ projectId: string; projectName?: string }>;
}): CollectionFilterDef<IpdIssueRecord>[] {
  if (!complaints && !showFilters) return [];
  const defs: CollectionFilterDef<IpdIssueRecord>[] = [];
  if (complaints) {
    defs.push({
      key: 'line',
      label: '产品线',
      pinned: true,
      options: facets
        ? Object.entries(facets.lines).map(([value, count]) => ({ value, label: value, count }))
        : Array.from(new Set(tabItems.map((i) => i.productLine || '未分类')), (value) => ({
          value,
          label: value,
          count: tabItems.filter((i) => (i.productLine || '未分类') === value).length,
        })),
    });
  }
  defs.push(
    {
      key: 'severity',
      label: '严重等级',
      pinned: true,
      options: IPD_ISSUE_SEVERITIES.map((value) => ({
        value,
        label: IPD_ISSUE_SEVERITY_LABELS[value],
        count: facets ? facets.severities[value] ?? 0 : tabItems.filter((i) => i.severity === value).length,
      })),
    },
    {
      key: 'status',
      label: '状态',
      pinned: true,
      options: IPD_ISSUE_STATUSES.map((value) => ({
        value,
        label: IPD_ISSUE_STATUS_LABELS[value],
        count: facets ? facets.statuses[value] ?? 0 : tabItems.filter((i) => i.status === value).length,
      })),
    },
  );
  if (!projectId && availableProjects.length > 0) {
    defs.push({
      key: 'project',
      label: '项目',
      pinned: true,
      searchable: true,
      options: availableProjects.map((p) => ({
        value: p.projectId,
        label: formatProjectDisplayName(p.projectId, p.projectName),
        count: facets ? facets.projects[p.projectId] ?? 0 : tabItems.filter((i) => i.projectId === p.projectId).length,
      })),
    });
  }
  return defs;
}

export function buildIssueSortOptions(complaints: boolean): readonly CollectionSortOption<IpdIssueRecord>[] {
  if (complaints) {
    return [
      { key: 'title', label: '客诉内容', getValue: (i) => complaintContent(i) },
      { key: 'severity', label: '严重度', compare: (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] },
      { key: 'reportedOn', label: '反馈日期', getValue: (i) => i.reportedOn ?? '' },
      { key: 'status', label: '状态', compare: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] },
    ];
  }
  return [
    { key: 'title', label: '问题标题', getValue: (i) => i.title },
    { key: 'severity', label: '严重等级', compare: (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] },
    { key: 'status', label: '状态', compare: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] },
    { key: 'dueDate', label: '截止日期', getValue: (i) => i.dueDate ?? '' },
  ];
}

export interface BuildIssueColumnsParams {
  complaints: boolean;
  readOnly: boolean;
  complaintRowNumbers: ReadonlyMap<number, number>;
  ledgerColumns: LedgerView['columns'];
  projectNames: ReadonlyMap<string, string | undefined>;
  selectedIds: ReadonlySet<number>;
  sourceLabel: (code: string, fallback?: string) => string;
  onToggleSelect: (id: number, checked?: boolean) => void;
}

export function buildIssueCollectionColumns({
  complaints,
  readOnly,
  complaintRowNumbers,
  ledgerColumns,
  projectNames,
  selectedIds,
  sourceLabel,
  onToggleSelect,
}: BuildIssueColumnsParams): CollectionColumnOption<IpdIssueRecord>[] {
  if (complaints) {
    return [
      {
        key: 'sequence',
        label: '序号',
        align: 'right',
        locked: true,
        pinned: 'left',
        width: 68,
        minWidth: 64,
        filter: 'number',
        filterValueGetter: (issue) => complaintRowNumbers.get(issue.id) ?? null,
        render: (issue) => (
          <span className="rd-align-right rd-col-nowrap">{complaintRowNumbers.get(issue.id)}</span>
        ),
      },
      {
        key: 'title',
        label: '客诉内容',
        primary: true,
        locked: true,
        pinned: 'left',
        minWidth: 200,
        filter: 'text',
        filterValueGetter: (issue) => complaintContent(issue),
        render: (issue) => {
          const text = complaintContent(issue);
          return (
            <span className="rd-cell-clamp-2" title={text} data-issue-row={issue.issueCode}>
              {text}
            </span>
          );
        },
      },
      {
        key: 'productLine',
        label: complaintColumns.productLine,
        width: 110,
        minWidth: 96,
        filter: 'text',
        filterValueGetter: (issue) => issue.productLine || '未分类',
        render: (issue) => <span className="rd-col-nowrap">{issue.productLine || '未分类'}</span>,
      },
      {
        key: 'productModel',
        label: complaintColumns.productModel,
        width: 120,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (issue) => issue.productModel || issue.productCode || '',
        render: (issue) => <span className="rd-col-nowrap">{issue.productModel || issue.productCode || '—'}</span>,
      },
      {
        key: 'faultCategory',
        label: complaintColumns.faultCategory,
        width: 120,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (issue) => issue.faultCategory || '',
        render: (issue) => <span className="rd-col-nowrap">{issue.faultCategory || '—'}</span>,
      },
      {
        key: 'severity',
        label: complaintColumns.severity,
        width: 96,
        minWidth: 84,
        filter: 'text',
        filterValueGetter: (issue) => IPD_ISSUE_SEVERITY_LABELS[issue.severity] ?? issue.severity,
        render: (issue) => (
          <span className="rd-col-nowrap">
            <SemanticPill label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]} tone={SEVERITY_TONE[issue.severity]} />
          </span>
        ),
      },
      {
        key: 'maskedCustomer',
        label: complaintColumns.maskedCustomer,
        width: 120,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (issue) => issue.maskedCustomer || '＊＊＊',
        render: (issue) => <span className="rd-col-nowrap">{issue.maskedCustomer || '＊＊＊'}</span>,
      },
      {
        key: 'ownerName',
        label: complaintColumns.ownerName,
        width: 130,
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (issue) => {
          const { owner, others } = complaintPeople(issue);
          return issue.followUpNames && others.length ? `${owner} +${others.length} 协同` : owner;
        },
        render: (issue) => {
          const { owner, others } = complaintPeople(issue);
          return (
            <span className="rd-col-nowrap">
              {issue.followUpNames && others.length ? `${owner} +${others.length} 协同` : owner}
            </span>
          );
        },
      },
      {
        key: 'collaborators',
        label: complaintColumns.collaborators,
        width: 150,
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (issue) => complaintPeople(issue).others.join('、'),
        render: (issue) => {
          const names = complaintPeople(issue).others.join('、') || '—';
          return <span className="rd-cell-clamp-2" title={names}>{names}</span>;
        },
      },
      {
        key: 'reportedOn',
        label: complaintColumns.reportedOn,
        width: 112,
        minWidth: 104,
        filter: 'date',
        filterValueGetter: (issue) => issue.reportedOn ?? '',
        render: (issue) => <span className="rd-col-nowrap">{issue.reportedOn || '—'}</span>,
      },
      {
        key: 'status',
        label: complaintColumns.status,
        width: 100,
        minWidth: 88,
        filter: 'text',
        filterValueGetter: (issue) =>
          issue.temporarilyClosed ? '暂时关闭' : IPD_ISSUE_STATUS_LABELS[issue.status],
        render: (issue) => (
          <span className="rd-col-nowrap">
            {issue.temporarilyClosed
              ? <SemanticPill label="暂时关闭" tone="neutral" />
              : <SemanticPill label={IPD_ISSUE_STATUS_LABELS[issue.status]} tone={ISSUE_STATUS_TONE[issue.status]} />}
          </span>
        ),
      },
    ];
  }

  const widthByKey = new Map(ledgerColumns.map((c) => [c.key, c.width]));
  const renderersByKey: Record<string, (issue: IpdIssueRecord) => React.ReactNode> = {
    title: (issue) => (
      <span className="rd-cell-clamp-2" data-issue-row={issue.issueCode} title={issue.title}>
        {issue.title}
      </span>
    ),
    sourceType: (issue) => (
      <span className="rd-col-nowrap">
        {sourceLabel(
          issue.sourceType,
          issue.sourceType === 'customer_complaint' ? '客户投诉' : ISSUE_3IN1_SOURCE_LABELS[issue.sourceType],
        )}
      </span>
    ),
    severity: (issue) => (
      <span className="rd-col-nowrap">
        <SemanticPill label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]} tone={SEVERITY_TONE[issue.severity]} />
      </span>
    ),
    status: (issue) => (
      <span className="rd-col-nowrap">
        <SemanticPill label={IPD_ISSUE_STATUS_LABELS[issue.status]} tone={ISSUE_STATUS_TONE[issue.status]} />
      </span>
    ),
    projectName: (issue) => {
      const name = formatProjectDisplayName(issue.projectId, projectNames.get(issue.projectId));
      return <span className="rd-col-nowrap" title={name}>{name}</span>;
    },
    productCode: (issue) => <span className="rd-col-nowrap">{issue.productCode || '—'}</span>,
    ownerName: (issue) => <span className="rd-col-nowrap">{personName(issue.ownerName) || '待分配'}</span>,
    dueDate: (issue) => <span className="rd-col-nowrap">{issue.dueDate || '—'}</span>,
    linkedEcrNo: (issue) => (
      issue.linkedEcrNo
        ? <span className="rd-col-nowrap"><SemanticPill label={issue.linkedEcrNo} tone="info" /></span>
        : <span className="cs-muted rd-col-nowrap">未转变更</span>
    ),
  };

  const orderedKeys: string[] = [];
  for (const c of ledgerColumns) {
    if (Object.hasOwn(headings.issues, c.key) && !orderedKeys.includes(c.key)) {
      orderedKeys.push(c.key);
    }
  }
  for (const key of Object.keys(headings.issues)) {
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  }

  const cols: CollectionColumnOption<IpdIssueRecord>[] = [];
  if (!readOnly) {
    cols.push({
      key: 'select',
      label: '选择',
      locked: true,
      pinned: 'left',
      width: 44,
      minWidth: 44,
      maxWidth: 48,
      render: (issue) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Checkbox
            aria-label={`选择问题 ${issue.issueCode}`}
            data-issue-select={issue.id}
            checked={selectedIds.has(issue.id)}
            onCheckedChange={(checked) => onToggleSelect(issue.id, checked === true)}
          />
        </span>
      ),
    });
  }

  const issueFilterMetaByKey: Record<
    string,
    { filter: 'text' | 'date'; filterValueGetter: (issue: IpdIssueRecord) => string }
  > = {
    title: { filter: 'text', filterValueGetter: (i) => `${i.issueCode} ${i.title}`.trim() },
    sourceType: {
      filter: 'text',
      filterValueGetter: (i) =>
        sourceLabel(
          i.sourceType,
          i.sourceType === 'customer_complaint' ? '客户投诉' : ISSUE_3IN1_SOURCE_LABELS[i.sourceType],
        ),
    },
    severity: { filter: 'text', filterValueGetter: (i) => IPD_ISSUE_SEVERITY_LABELS[i.severity] ?? i.severity },
    status: { filter: 'text', filterValueGetter: (i) => IPD_ISSUE_STATUS_LABELS[i.status] ?? i.status },
    projectName: {
      filter: 'text',
      filterValueGetter: (i) => formatProjectDisplayName(i.projectId, projectNames.get(i.projectId)),
    },
    productCode: { filter: 'text', filterValueGetter: (i) => i.productCode || '' },
    ownerName: { filter: 'text', filterValueGetter: (i) => personName(i.ownerName) || '待分配' },
    dueDate: { filter: 'date', filterValueGetter: (i) => i.dueDate ?? '' },
    linkedEcrNo: { filter: 'text', filterValueGetter: (i) => i.linkedEcrNo || '未转变更' },
  };

  for (const key of orderedKeys) {
    const label = headings.issues[key] ?? key;
    const tier = widthByKey.get(key) ?? 'standard';
    const px = columnWidth(tier);
    const isTitle = key === 'title';
    const filterMeta = issueFilterMetaByKey[key];
    cols.push({
      key,
      label,
      primary: isTitle,
      ...(isTitle ? { pinned: 'left' as const } : {}),
      locked: ISSUE_LOCKED_KEYS.has(key),
      defaultHidden: ISSUE_DEFAULT_HIDDEN_KEYS.has(key),
      ...(isTitle
        ? { minWidth: tier === 'wide' ? 200 : tier === 'compact' ? 160 : 180 }
        : { width: px, minWidth: px }),
      ...(filterMeta ? { filter: filterMeta.filter, filterValueGetter: filterMeta.filterValueGetter } : {}),
      render: renderersByKey[key],
    });
  }
  return cols;
}

export function IssuesGroupedList({
  groups,
  columns,
  collapsedGroups,
  selectedIds,
  onToggleGroup,
  onOpenDetail,
}: {
  groups: readonly ListGroup<IpdIssueRecord>[];
  columns: readonly CollectionColumnOption<IpdIssueRecord>[];
  collapsedGroups: ReadonlySet<string>;
  selectedIds: ReadonlySet<number>;
  onToggleGroup: (key: string) => void;
  onOpenDetail: (issue: IpdIssueRecord) => void;
}) {
  return (
    <div data-slot="collection-grouped-list" className="rd-ledger-table-wrap">
      {groups.map((group) => {
        const isCollapsed = collapsedGroups.has(group.key);
        return (
          <div key={group.key} style={{ borderBottom: '1px solid var(--border)' }}>
            <div
              data-list-group-header={group.key}
              data-collapsed={isCollapsed ? 'true' : 'false'}
              style={{ background: 'var(--muted)', padding: '6px 12px' }}
            >
              <button
                type="button"
                aria-expanded={!isCollapsed}
                data-group-toggle={group.key}
                onClick={() => onToggleGroup(group.key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  width: '100%',
                  border: 0,
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'var(--foreground)',
                  fontWeight: 600,
                  fontSize: 12.5,
                  textAlign: 'left',
                }}
              >
                {isCollapsed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                <span>{group.label}</span>
                <span
                  data-group-count={group.items.length}
                  style={{
                    fontSize: 12,
                    fontWeight: 500,
                    color: 'var(--muted-foreground)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  ({group.items.length})
                </span>
              </button>
            </div>
            {!isCollapsed && group.items.map((issue) => (
              <div
                key={issue.id}
                role="row"
                data-selected={selectedIds.has(issue.id)}
                data-clickable="true"
                onClick={(event) => {
                  const target = event.target as Element;
                  if (target.closest('button, input, [role="checkbox"]')) return;
                  onOpenDetail(issue);
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '6px 12px',
                  borderTop: '1px solid var(--border)',
                  cursor: 'pointer',
                }}
              >
                {columns.map((col) => (
                  <div
                    key={col.key}
                    role="gridcell"
                    style={{
                      flex: col.primary ? '1 1 200px' : `0 0 ${col.width ?? col.minWidth ?? 120}px`,
                      minWidth: col.minWidth ?? col.width ?? 76,
                      overflow: 'hidden',
                    }}
                  >
                    {col.primary ? (
                      <button
                        type="button"
                        className="sw-cv-open"
                        data-record-id={String(issue.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenDetail(issue);
                        }}
                      >
                        {col.render ? col.render(issue) : String((issue as any)[col.key] ?? '')}
                      </button>
                    ) : (
                      col.render ? col.render(issue) : String((issue as any)[col.key] ?? '')
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
