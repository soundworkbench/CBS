import React, { useMemo, useState } from 'react';
import {
  CollectionView,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FilterBar,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  DetailDrawer,
  Select,
  StatusPill,
} from '@soundworkbench/workbench-kit/patterns';
import { Download, MoreHorizontal } from 'lucide-react';
import {
  ACCOUNT_GRADES,
  ACCOUNT_STATUSES,
  OWNERSHIP_TYPES,
  type AccountGrade,
  type AccountSegment,
  type AccountStatus,
  type OwnershipType,
} from '../../../shared/account-domain';
import { isAuthError, type AccountRecord, type LeadView } from '../../api';
import {
  ACCOUNT_GRADE_TONES,
  ACCOUNT_STATUS_LABELS,
  accountHealth,
  formatAccountIdentity,
  formatAccountOwner,
  formatClosedDeals,
  formatLatestFollow,
  formatOpenDeals,
  OWNERSHIP_LABELS,
} from '../../account-helpers';
import { formatProductLineLabel } from '../../lead-helpers';
import {
  DEFAULT_EXPORT_COLUMNS,
  describeGovernanceError,
  exportGovernedAccounts,
  type GovernanceExportColumn,
  type MaskedCollaborator,
} from './api';
import { CollaboratorTeamPanel } from './CollaboratorTeamPanel';
import { DecisionOrgchartPanel } from './DecisionOrgchart';
import { SafeMergeDialog } from './SafeMergeDialog';

export interface GovernedAccountFilters {
  keyword: string;
  segment?: AccountSegment;
  grade?: AccountGrade;
  status?: AccountStatus;
  ownershipType?: OwnershipType;
  productLine?: string;
  sortBy?: string;
  sortDirection?: 'asc' | 'desc';
}

export interface GovernedAccountsCollectionProps {
  items: readonly AccountRecord[];
  view?: LeadView;
  filters: GovernedAccountFilters;
  onFiltersChange(next: GovernedAccountFilters): void;
  authorizedProductLines?: readonly string[];
  visibleExportColumns?: readonly GovernanceExportColumn[];
  readOnly: boolean;
  canExport: boolean;
  canMerge: boolean;
  canManageCollaborators: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?(): void;
  getCollaborators?(accountId: string): readonly MaskedCollaborator[];
  onMutated(): void;
  onRevoked?(): void;
  onDownloadCsv?(filename: string, csv: string): void;
}

function triggerBrowserCsvDownload(filename: string, csv: string) {
  if (typeof window === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * Governed customer ledger view built on shared CollectionView (AG Grid Community v37 in browsers),
 * preserving the five customer columns, disabling client-side unauthenticated CSV downloads,
 * and unifying toolbar + menu export through the server-side masked CSV endpoint.
 */
export function GovernedAccountsCollection({
  items,
  view = 'personal',
  filters,
  onFiltersChange,
  authorizedProductLines = [],
  visibleExportColumns = DEFAULT_EXPORT_COLUMNS,
  readOnly,
  canExport,
  canMerge,
  canManageCollaborators,
  loading = false,
  error = null,
  onRetry,
  getCollaborators,
  onMutated,
  onRevoked,
  onDownloadCsv = triggerBrowserCsvDownload,
}: GovernedAccountsCollectionProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const allowExport = !readOnly && canExport;
  const allowMerge = !readOnly && canMerge;

  const activeAccount = useMemo(
    () => (activeId ? items.find(item => item.id === activeId) ?? null : null),
    [activeId, items],
  );

  const columns = useMemo<readonly CollectionColumnOption<AccountRecord>[]>(
    () => [
      {
        key: 'name',
        label: '客户主体',
        primary: true,
        render: account => {
          const identity = formatAccountIdentity(account);
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px' }}>
              <strong style={{ fontWeight: 500 }}>{account.name}</strong>
              {identity && (
                <span style={{ color: 'var(--sw-muted-text, var(--muted-foreground))' }}>{identity}</span>
              )}
            </div>
          );
        },
      },
      {
        key: 'health',
        label: '健康与保护',
        render: account => {
          const health = accountHealth(account);
          const erpCode = account.erpSummary.bpCode ?? account.erpBpCode;
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px' }}>
              <span>{health.label}</span>
              {erpCode && (
                <span style={{ color: 'var(--sw-muted-text, var(--muted-foreground))', fontVariantNumeric: 'tabular-nums' }}>
                  ERP {erpCode}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: 'deals',
        label: '成交与在途商机',
        render: account => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px', fontVariantNumeric: 'tabular-nums' }}>
            <span>{formatClosedDeals(account)}</span>
            <span style={{ color: 'var(--sw-muted-text, var(--muted-foreground))' }}>
              {formatOpenDeals(account)}
            </span>
          </div>
        ),
      },
      {
        key: 'follow',
        label: '最近跟进摘要',
        render: account => {
          const latest = formatLatestFollow(account);
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '13px' }}>
              {latest && <span>{latest}</span>}
              <span style={{ color: 'var(--sw-muted-text, var(--muted-foreground))' }}>
                {formatProductLineLabel(account.productLine)}
              </span>
            </div>
          );
        },
      },
      {
        key: 'owner',
        label: '负责人',
        render: account => <span style={{ fontSize: '13px' }}>{formatAccountOwner(account)}</span>,
      },
    ],
    [],
  );

  const activeFilterCount = [
    filters.keyword.trim(),
    filters.grade,
    filters.status,
    filters.ownershipType,
    filters.productLine,
  ].filter(Boolean).length;

  async function handleGovernedExport() {
    if (!allowExport || exportBusy) return;
    setExportBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const response = await exportGovernedAccounts({
        view,
        keyword: filters.keyword.trim() || undefined,
        segment: filters.segment,
        grade: filters.grade,
        status: filters.status,
        ownershipType: filters.ownershipType,
        productLine: filters.productLine,
        sortBy: filters.sortBy,
        sortDirection: filters.sortDirection,
        visibleColumns: visibleExportColumns,
      });
      onDownloadCsv(response.filename, response.csv);
      setActionNotice(`已完成脱敏导出 ${response.filename}（共 ${response.total} 条，已写入审计）。`);
    } catch (err) {
      setActionError(describeGovernanceError(err, '受控脱敏导出失败，未生成文件。'));
      if (isAuthError(err)) onRevoked?.();
    } finally {
      setExportBusy(false);
    }
  }

  const gradeOptions = [
    { value: '', label: '全部等级' },
    ...ACCOUNT_GRADES.map(grade => ({ value: grade, label: `${grade} 级` })),
  ];

  const statusOptions = [
    { value: '', label: '全部状态' },
    ...ACCOUNT_STATUSES.map(status => ({ value: status, label: ACCOUNT_STATUS_LABELS[status] })),
  ];

  const ownershipOptions = [
    { value: '', label: '全部股权类型' },
    ...OWNERSHIP_TYPES.map(type => ({ value: type, label: OWNERSHIP_LABELS[type] })),
  ];

  const productLineOptions = [
    { value: '', label: '全部产线' },
    ...authorizedProductLines.map(line => ({ value: line, label: formatProductLineLabel(line) })),
  ];

  const mergeCandidates = useMemo(
    () =>
      items
        .filter(item => item.status !== 'merged')
        .map(item => ({ id: item.id, label: item.name })),
    [items],
  );

  return (
    <div
      data-slot="governed-accounts-collection"
      style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '13px' }}
    >
      {actionError && <Alert variant="destructive" role="alert">{actionError}</Alert>}
      {actionNotice && <Alert role="status">{actionNotice}</Alert>}

      <div
        data-slot="governed-accounts-toolbar"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          border: '1px solid var(--sw-border, var(--border))',
          borderRadius: '8px',
          background: 'var(--sw-surface, var(--card))',
          padding: '10px 12px',
        }}
      >
        <FilterBar
          search={filters.keyword}
          onSearchChange={keyword => onFiltersChange({ ...filters, keyword })}
          searchLabel="搜索客户台账"
          placeholder="搜索客户名称、法人或编号…"
          activeCount={activeFilterCount}
          onReset={() =>
            onFiltersChange({
              keyword: '',
              segment: filters.segment,
              sortBy: filters.sortBy,
              sortDirection: filters.sortDirection,
            })
          }
          filters={
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <Select
                label="等级"
                value={filters.grade ?? ''}
                onValueChange={val =>
                  onFiltersChange({ ...filters, grade: (val || undefined) as AccountGrade | undefined })
                }
                options={gradeOptions}
              />
              <Select
                label="状态"
                value={filters.status ?? ''}
                onValueChange={val =>
                  onFiltersChange({ ...filters, status: (val || undefined) as AccountStatus | undefined })
                }
                options={statusOptions}
              />
              <Select
                label="股权类型"
                value={filters.ownershipType ?? ''}
                onValueChange={val =>
                  onFiltersChange({
                    ...filters,
                    ownershipType: (val || undefined) as OwnershipType | undefined,
                  })
                }
                options={ownershipOptions}
              />
              {authorizedProductLines.length > 0 && (
                <Select
                  label="产线"
                  value={filters.productLine ?? ''}
                  onValueChange={val => onFiltersChange({ ...filters, productLine: val || undefined })}
                  options={productLineOptions}
                />
              )}
            </div>
          }
        />

        {allowExport && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={exportBusy}
              data-slot="governed-export-toolbar-btn"
              onClick={() => void handleGovernedExport()}
            >
              <Download size={14} aria-hidden="true" />
              {exportBusy ? '导出中…' : '导出当前视图 CSV'}
            </Button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="sm" aria-label="台账更多操作">
                  <MoreHorizontal size={14} aria-hidden="true" />
                  更多
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label="台账更多菜单">
                <DropdownMenuItem
                  disabled={exportBusy}
                  onSelect={() => void handleGovernedExport()}
                >
                  导出当前视图 CSV
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {/* exportable={false} explicitly disables AG Grid's unauthenticated client-side CSV download. */}
      <CollectionView
        label="客户治理台账"
        items={items}
        getItemId={item => item.id}
        manual
        totalCount={items.length}
        columns={columns}
        modes={['list']}
        searchable={false}
        exportable={false}
        loading={loading}
        error={error}
        onRetry={onRetry}
        activeId={activeId}
        onActiveIdChange={setActiveId}
        emptyTitle="暂无符合条件的客户档案"
        emptyDescription="可调整筛选条件后重试。"
      />

      <DetailDrawer
        open={Boolean(activeAccount)}
        onOpenChange={open => {
          if (!open) setActiveId(null);
        }}
        title={activeAccount?.name ?? '客户详情'}
        status={
          activeAccount ? (
            <StatusPill tone={ACCOUNT_GRADE_TONES[activeAccount.grade]}>
              {activeAccount.grade} 级 · {ACCOUNT_STATUS_LABELS[activeAccount.status]}
            </StatusPill>
          ) : undefined
        }
        footer={
          allowMerge && activeAccount ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" aria-label="抽屉更多操作">
                  更多
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label="抽屉更多菜单">
                <DropdownMenuItem onSelect={() => setMergeOpen(true)}>
                  安全合并重复档案
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
        size="lg"
      >
        {activeAccount && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <DecisionOrgchartPanel
              accountId={activeAccount.id}
              onRevoked={onRevoked}
            />
            <CollaboratorTeamPanel
              accountId={activeAccount.id}
              collaborators={getCollaborators?.(activeAccount.id) ?? []}
              readOnly={readOnly}
              canManageCollaborators={canManageCollaborators}
              onMutated={onMutated}
              onRevoked={onRevoked}
            />
          </div>
        )}
      </DetailDrawer>

      {activeAccount && (
        <SafeMergeDialog
          open={mergeOpen}
          onOpenChange={setMergeOpen}
          sourceAccountId={activeAccount.id}
          sourceAccountName={activeAccount.name}
          candidates={mergeCandidates}
          readOnly={readOnly}
          canMerge={allowMerge}
          onMerged={result => {
            setActionNotice(`已将来源档案 #${result.mergedId} 安全合并至目标档案 #${result.targetId}。`);
            setActiveId(null);
            onMutated();
          }}
          onRevoked={onRevoked}
        />
      )}
    </div>
  );
}
