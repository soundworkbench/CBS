import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkActionBar,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FilterBar,
  HierarchyTreeTable,
  RecordCollectionView,
  SavedViewsBar,
  type HierarchyTreeColumn,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  CellCode,
  CellEmpty,
  CellText,
  Checkbox,
  Input,
  PageHeader,
  Select,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ACCOUNT_GRADES,
  ACCOUNT_STATUSES,
  OWNERSHIP_TYPES,
  type AccountGrade,
  type AccountStatus,
  type OwnershipType,
} from '../shared/account-domain';
import {
  batchTransferAccounts,
  CrmApiError,
  exportAccounts,
  fetchAccess,
  fetchAccountList,
  fetchAccountTree,
  fetchLeadMetadata,
  isAuthError,
  isPreviewSession,
  type AccountRecord,
  type AccountTreeRoot,
  type CrmAccess,
  type LeadMetadata,
  type LeadView,
} from './api';
import {
  ACCOUNT_GRADE_TONES,
  ACCOUNT_STATUS_LABELS,
  ACCOUNT_STATUS_TONES,
  buildHierarchyTreeNodes,
  formatAccountOwner,
  formatCurrencyAmount,
  formatPoolProtection,
  ISOLATION_LABELS,
  OWNERSHIP_LABELS,
  type AccountTreeRowData,
} from './account-helpers';
import {
  canEditLead,
  canLeaderReassign,
  DATE_RANGE_OPTIONS,
  formatProductLineLabel,
  formatShortDate,
  matchesDateRange,
  type DateRangePreset,
} from './lead-helpers';
import { AccountCreatePanel } from './components/AccountCreatePanel';
import { AccountDetailDrawer } from './components/AccountDetailDrawer';
import { AccountFullDetailPanel } from './components/AccountFullDetailPanel';

type GradeFilter = AccountGrade | 'AB';

interface AccountFilterSnapshot {
  keyword: string;
  grade?: GradeFilter;
  status?: AccountStatus;
  ownershipType?: OwnershipType;
  productLine?: string;
  onlyProtected: boolean;
  onlyIsolated: boolean;
  dateRange: DateRangePreset;
  dateFrom: string;
  dateTo: string;
}

const EMPTY_FILTERS: AccountFilterSnapshot = {
  keyword: '',
  onlyProtected: false,
  onlyIsolated: false,
  dateRange: '',
  dateFrom: '',
  dateTo: '',
};

const SAVED_VIEWS: readonly [SavedView<AccountFilterSnapshot>, ...SavedView<AccountFilterSnapshot>[]] = [
  { id: 'all', label: '全部客户', value: EMPTY_FILTERS, isDefault: true, locked: true },
  { id: 'key_ab', label: 'A·B 重点客户', value: { ...EMPTY_FILTERS, grade: 'AB' }, locked: true },
  { id: 'protected', label: '公海保护中', value: { ...EMPTY_FILTERS, onlyProtected: true }, locked: true },
  { id: 'isolated', label: '隔离主体', value: { ...EMPTY_FILTERS, onlyIsolated: true }, locked: true },
];

const ACCOUNT_PATH = /(\/crm\/accounts)\/([1-9]\d{0,18})\/?$/;

function readLinkedAccountId(): string | null {
  if (typeof window === 'undefined') return null;
  return ACCOUNT_PATH.exec(window.location?.pathname ?? '')?.[2] ?? null;
}

// Back in the ledger, a reload must not open the customer again.
function clearLinkedAccountId() {
  if (!readLinkedAccountId()) return;
  const { pathname, search, hash } = window.location;
  window.history.replaceState(window.history.state, '', pathname.replace(ACCOUNT_PATH, '$1') + search + hash);
}

export interface AccountsPageProps {
  onOpenBlueprint(): void;
}

export function AccountsPage({ onOpenBlueprint }: AccountsPageProps) {
  const [metadata, setMetadata] = useState<LeadMetadata | null>(null);
  const [access, setAccess] = useState<CrmAccess | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [bootTick, setBootTick] = useState(0);

  const [view, setView] = useState<LeadView>('personal');
  const [displayMode, setDisplayMode] = useState<'list' | 'tree'>('list');
  const [createOpen, setCreateOpen] = useState(false);

  const [filters, setFilters] = useState<AccountFilterSnapshot>(EMPTY_FILTERS);
  const [activeSavedViewId, setActiveSavedViewId] = useState('all');

  // List state
  const [items, setItems] = useState<AccountRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  // Tree state
  const [treeRoots, setTreeRoots] = useState<AccountTreeRoot[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);

  // Selection, Drawer & Batch 7B Full Detail state
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [drawerAccountId, setDrawerAccountId] = useState<string | null>(null);
  const [fullDetailAccountId, setFullDetailAccountId] = useState<string | null>(readLinkedAccountId);

  // Bulk transfer & export state
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferOwnerId, setTransferOwnerId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageNotice, setPageNotice] = useState<string | null>(null);

  const listSeqRef = useRef(0);
  const treeSeqRef = useRef(0);

  const handleAuthFailure = useCallback((error: CrmApiError) => {
    setAuthError(error.message);
    setMetadata(null);
    setAccess(null);
    setItems([]);
    setTreeRoots([]);
    setDrawerAccountId(null);
    setFullDetailAccountId(null);
    setCheckedIds([]);
  }, []);

  // Boot: load authorized metadata and access
  useEffect(() => {
    const controller = new AbortController();
    setBootLoading(true);
    setBootError(null);
    setAuthError(null);

    Promise.all([
      fetchLeadMetadata(controller.signal),
      fetchAccess(controller.signal).catch(error => {
        if (isAuthError(error)) throw error;
        return null;
      }),
    ])
      .then(([meta, acc]) => {
        if (controller.signal.aborted) return;
        setMetadata(meta);
        setAccess(acc);
        setView(prev =>
          meta.views.includes(prev)
            ? prev
            : meta.views.includes('personal')
              ? 'personal'
              : (meta.views[0] ?? 'personal'),
        );
        setBootLoading(false);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setBootError(error instanceof CrmApiError ? error.message : '加载客户工作台配置失败');
        }
        setBootLoading(false);
      });

    return () => controller.abort();
  }, [bootTick, handleAuthFailure]);

  const serverGradeParam: AccountGrade | undefined =
    filters.grade && filters.grade !== 'AB' ? filters.grade : undefined;

  // Fetch list
  useEffect(() => {
    if (!metadata || authError || displayMode !== 'list') return;
    const seq = ++listSeqRef.current;
    const controller = new AbortController();
    setListLoading(true);
    setListError(null);

    fetchAccountList(
      {
        view,
        keyword: filters.keyword.trim() || undefined,
        grade: serverGradeParam,
        status: filters.status,
        ownershipType: filters.ownershipType,
        productLine: filters.productLine,
        page: 1,
        pageSize: 50,
      },
      controller.signal,
    )
      .then(result => {
        if (seq !== listSeqRef.current || controller.signal.aborted) return;
        setItems(result.items);
        setTotal(result.total);
        setListLoading(false);
      })
      .catch(error => {
        if (seq !== listSeqRef.current || controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setListError(error instanceof CrmApiError ? error.message : '加载客户列表失败，请稍后重试');
        }
        setListLoading(false);
      });

    return () => controller.abort();
  }, [
    metadata,
    authError,
    displayMode,
    view,
    filters.keyword,
    serverGradeParam,
    filters.status,
    filters.ownershipType,
    filters.productLine,
    refreshTick,
    handleAuthFailure,
  ]);

  // Fetch group tree
  useEffect(() => {
    if (!metadata || authError || displayMode !== 'tree') return;
    const seq = ++treeSeqRef.current;
    const controller = new AbortController();
    setTreeLoading(true);
    setTreeError(null);

    fetchAccountTree(undefined, controller.signal)
      .then(result => {
        if (seq !== treeSeqRef.current || controller.signal.aborted) return;
        setTreeRoots(result.roots);
        setTreeLoading(false);
      })
      .catch(error => {
        if (seq !== treeSeqRef.current || controller.signal.aborted) return;
        if (isAuthError(error)) {
          handleAuthFailure(error);
        } else {
          setTreeError(error instanceof CrmApiError ? error.message : '加载集团树失败，请稍后重试');
        }
        setTreeLoading(false);
      });

    return () => controller.abort();
  }, [metadata, authError, displayMode, refreshTick, handleAuthFailure]);

  const roles = access?.roles ?? metadata?.roles ?? [];
  const readOnly = Boolean(access?.readOnly || isPreviewSession());
  const canEdit = canEditLead(roles);
  const canApprove = canLeaderReassign(roles);
  const canUseManagementView = Boolean(metadata?.views.includes('management'));
  const authorizedProductLines = access?.productLines ?? metadata?.productLines ?? [];

  const visibleItems = useMemo(() => {
    return items.filter(item => {
      if (filters.grade === 'AB' && item.grade !== 'A' && item.grade !== 'B') return false;
      if (filters.onlyProtected && !item.erpSummary.poolLocks.length) return false;
      if (filters.onlyIsolated && !item.isolation) return false;
      if (
        filters.dateRange &&
        !matchesDateRange(item.lastFollowAt ?? item.updatedAt, filters.dateRange, filters.dateFrom, filters.dateTo)
      ) {
        return false;
      }
      return true;
    });
  }, [items, filters.grade, filters.onlyProtected, filters.onlyIsolated, filters.dateRange, filters.dateFrom, filters.dateTo]);

  const checkedAccounts = useMemo(
    () => visibleItems.filter(item => checkedIds.includes(item.id)),
    [visibleItems, checkedIds],
  );
  const allVisibleChecked =
    visibleItems.length > 0 && visibleItems.every(item => checkedIds.includes(item.id));

  const groupOptions = useMemo(
    () =>
      items
        .filter(item => !item.parentGroupId && item.status !== 'merged')
        .map(item => ({ value: item.id, label: `${item.name}（${item.accountCode}）` })),
    [items],
  );

  const treeNodes = useMemo(() => buildHierarchyTreeNodes(treeRoots), [treeRoots]);

  const treeColumns: readonly HierarchyTreeColumn<AccountTreeRowData>[] = useMemo(
    () => [
      {
        key: 'level',
        label: '层级与主体属性',
        render: row => (
          <div className="sw-crm-inline-row">
            <StatusPill tone={row.isGroup ? 'info' : 'neutral'}>
              {row.isGroup ? '集团·不可签约' : row.levelLabel}
            </StatusPill>
            {row.isolation && <StatusPill tone="warn">{ISOLATION_LABELS[row.isolation]}</StatusPill>}
          </div>
        ),
      },
      {
        key: 'code',
        label: '客户编号',
        render: row => (row.accountCode ? <CellCode>{row.accountCode}</CellCode> : <CellEmpty />),
      },
      {
        key: 'grade',
        label: '等级与状态',
        render: row =>
          row.grade && row.status ? (
            <StatusPill tone={ACCOUNT_GRADE_TONES[row.grade]}>
              {row.grade} 级 · {ACCOUNT_STATUS_LABELS[row.status]}
            </StatusPill>
          ) : (
            <CellEmpty />
          ),
      },
      {
        key: 'ownership',
        label: '股权类型',
        render: row =>
          row.ownershipType ? <CellText>{OWNERSHIP_LABELS[row.ownershipType]}</CellText> : <CellEmpty />,
      },
      {
        key: 'owner',
        label: '负责人',
        render: row =>
          row.ownerName?.trim() ? (
            <CellText>{row.ownerName.trim()}</CellText>
          ) : row.ownerId ? (
            <CellText>待指定</CellText>
          ) : (
            <CellEmpty />
          ),
      },
    ],
    [],
  );

  const drawerIndex = drawerAccountId
    ? visibleItems.findIndex(item => item.id === drawerAccountId)
    : -1;
  const drawerSummary = drawerIndex >= 0 ? visibleItems[drawerIndex] : null;
  const handlePrevAccount =
    drawerIndex > 0 ? () => setDrawerAccountId(visibleItems[drawerIndex - 1].id) : undefined;
  const handleNextAccount =
    drawerIndex >= 0 && drawerIndex < visibleItems.length - 1
      ? () => setDrawerAccountId(visibleItems[drawerIndex + 1].id)
      : undefined;

  const fullDetailInitial = fullDetailAccountId
    ? items.find(item => item.id === fullDetailAccountId) ?? null
    : null;

  function applyFilters(patch: Partial<AccountFilterSnapshot>) {
    setFilters(prev => ({ ...prev, ...patch }));
  }

  function handleSelectSavedView(saved: SavedView<AccountFilterSnapshot>) {
    setActiveSavedViewId(saved.id);
    setFilters(saved.value);
    setCheckedIds([]);
  }

  function handleClearFilters() {
    setActiveSavedViewId('all');
    setFilters(EMPTY_FILTERS);
    setCheckedIds([]);
  }

  function toggleRowCheck(id: string, checked: boolean) {
    setCheckedIds(prev => (checked ? [...new Set([...prev, id])] : prev.filter(item => item !== id)));
  }

  function toggleAllCheck(checked: boolean) {
    setCheckedIds(checked ? visibleItems.map(item => item.id) : []);
  }

  async function handleBatchTransfer() {
    if (bulkBusy || readOnly || !canApprove) return;
    if (!checkedAccounts.length) return;
    if (!transferOwnerId.trim() || !transferReason.trim()) {
      setPageError('请填写目标负责人编号与交接原因');
      return;
    }
    setBulkBusy(true);
    setPageError(null);
    setPageNotice(null);
    try {
      const res = await batchTransferAccounts({
        items: checkedAccounts.map(item => ({ accountId: item.id, version: item.version })),
        ownerId: transferOwnerId.trim(),
        reason: transferReason.trim(),
      });
      setTransferOpen(false);
      setTransferOwnerId('');
      setTransferReason('');
      setCheckedIds([]);
      setPageNotice(`已完成 ${res.transferred} 个客户的负责人交接。`);
      setRefreshTick(n => n + 1);
    } catch (error) {
      setPageError(error instanceof CrmApiError ? error.message : '批量交接失败，请稍后重试');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleExportAccounts() {
    if (bulkBusy || readOnly || !canApprove) return;
    setBulkBusy(true);
    setPageError(null);
    setPageNotice(null);
    try {
      const res = await exportAccounts({
        keyword: filters.keyword.trim() || undefined,
        grade: serverGradeParam,
        status: filters.status,
        ownershipType: filters.ownershipType,
        productLine: filters.productLine,
      });
      try {
        if (typeof window !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
          const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = res.filename;
          link.click();
          URL.revokeObjectURL(url);
        }
      } catch {
        // Ignore download trigger errors in headless test environments
      }
      setPageNotice(`已生成脱敏导出文件 ${res.filename}（共 ${res.total} 条记录，已记入审计日志）。`);
    } catch (error) {
      setPageError(error instanceof CrmApiError ? error.message : '脱敏导出失败，请稍后重试');
    } finally {
      setBulkBusy(false);
    }
  }

  const ready = !authError && !bootLoading && !bootError && Boolean(metadata);
  const activeFilterCount = [
    filters.keyword.trim(),
    filters.grade,
    filters.status,
    filters.ownershipType,
    filters.productLine,
    filters.dateRange,
    filters.onlyProtected ? '1' : '',
    filters.onlyIsolated ? '1' : '',
  ].filter(Boolean).length;

  const gradeOptions = [
    { value: '', label: '全部等级' },
    { value: 'AB', label: 'A·B 重点客户' },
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

  return (
    <WorkbenchPage>
      {fullDetailAccountId && ready ? (
        <AccountFullDetailPanel
          accountId={fullDetailAccountId}
          initialAccount={fullDetailInitial}
          readOnly={readOnly}
          canEdit={canEdit}
          onBack={() => {
            clearLinkedAccountId();
            setFullDetailAccountId(null);
          }}
          onMutated={() => setRefreshTick(n => n + 1)}
        />
      ) : (
        <>
          <PageHeader
            title="客户"
            actions={
              <div className="sw-crm-create-modes">
                {ready && canUseManagementView && (
                  <WorkbenchTabs
                    label="客户视角切换"
                    value={view}
                    onChange={next => {
                      setView(next as LeadView);
                      setCheckedIds([]);
                    }}
                    items={[
                      { key: 'personal', label: '我的客户' },
                      { key: 'management', label: '管理视角' },
                    ]}
                  />
                )}
                {ready && (
                  <WorkbenchTabs
                    label="展示模式切换"
                    value={displayMode}
                    onChange={next => setDisplayMode(next as 'list' | 'tree')}
                    items={[
                      { key: 'list', label: '台账列表' },
                      { key: 'tree', label: '集团树视图' },
                    ]}
                  />
                )}
                <Button variant="outline" size="sm" onClick={onOpenBlueprint}>
                  系统蓝图
                </Button>
                {ready && (
                  <Button
                    variant="default"
                    size="sm"
                    aria-expanded={createOpen}
                    disabled={readOnly || !canEdit}
                    onClick={() => setCreateOpen(prev => !prev)}
                  >
                    + 新建客户
                  </Button>
                )}
              </div>
            }
          />

          {authError ? (
            <WorkbenchForbidden message={authError} />
          ) : bootLoading ? (
            <WorkbenchLoading message="正在加载客户工作台…" />
          ) : bootError || !metadata ? (
            <WorkbenchError
              message={bootError ?? '无法获取客户工作台配置'}
              retryLabel="重试"
              onRetry={() => setBootTick(n => n + 1)}
            />
          ) : (
            <div className="sw-crm-stack" data-slot="accounts-workbench">
              {readOnly && (
                <div className="sw-crm-readonly-banner">
                  当前为只读访问或预览会话，所有新增、编辑、交接与导出操作已锁定。
                </div>
              )}

              {pageError && <Alert variant="destructive" role="alert">{pageError}</Alert>}
              {pageNotice && <Alert role="status">{pageNotice}</Alert>}

              {createOpen && !readOnly && canEdit && (
                <AccountCreatePanel
                  productLines={authorizedProductLines}
                  defaultRegion={metadata.region}
                  groupOptions={groupOptions}
                  readOnly={readOnly}
                  onCancel={() => setCreateOpen(false)}
                  onCreated={created => {
                    setCreateOpen(false);
                    setPageNotice(`已建档客户「${created.name}」（${created.accountCode}）。`);
                    setRefreshTick(n => n + 1);
                  }}
                />
              )}

              {displayMode === 'list' ? (
                <>
                  <SavedViewsBar
                    presets={SAVED_VIEWS}
                    currentValue={filters}
                    activeId={activeSavedViewId}
                    readOnly={readOnly}
                    onChange={handleSelectSavedView}
                  />

                  <FilterBar
                    search={filters.keyword}
                    onSearchChange={val => applyFilters({ keyword: val })}
                    placeholder="搜索客户名称、法人主体或编号…"
                    activeCount={activeFilterCount}
                    onReset={handleClearFilters}
                    filters={
                      <>
                        <Select
                          label="客户等级筛选"
                          value={filters.grade ?? ''}
                          onValueChange={val => applyFilters({ grade: (val || undefined) as GradeFilter | undefined })}
                          options={gradeOptions}
                        />
                        <Select
                          label="客户状态筛选"
                          value={filters.status ?? ''}
                          onValueChange={val => applyFilters({ status: (val || undefined) as AccountStatus | undefined })}
                          options={statusOptions}
                        />
                        <Select
                          label="股权类型筛选"
                          value={filters.ownershipType ?? ''}
                          onValueChange={val =>
                            applyFilters({ ownershipType: (val || undefined) as OwnershipType | undefined })
                          }
                          options={ownershipOptions}
                        />
                        <Select
                          label="产线筛选"
                          value={filters.productLine ?? ''}
                          onValueChange={val => applyFilters({ productLine: val || undefined })}
                          options={productLineOptions}
                        />
                        <Select
                          label="时间段筛选"
                          value={filters.dateRange}
                          onValueChange={val => applyFilters({ dateRange: val as DateRangePreset })}
                          options={DATE_RANGE_OPTIONS.map(opt => ({ value: opt.value, label: opt.label }))}
                        />
                      </>
                    }
                  />

                  {checkedAccounts.length > 0 && (
                    <BulkActionBar
                      selectedCount={checkedAccounts.length}
                      onClear={() => setCheckedIds([])}
                    >
                      {canApprove && !readOnly && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={bulkBusy}
                            onClick={() => setTransferOpen(true)}
                          >
                            批量交接负责人
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={bulkBusy}
                            onClick={() => void handleExportAccounts()}
                          >
                            脱敏导出
                          </Button>
                        </>
                      )}
                    </BulkActionBar>
                  )}

                  <RecordCollectionView
                    items={visibleItems}
                    getItemId={item => item.id}
                    viewMode="list"
                    loading={listLoading}
                    loadingMessage="正在加载客户台账…"
                    error={listError}
                    onRetry={() => setRefreshTick(n => n + 1)}
                    emptyTitle={activeFilterCount > 0 ? '没有符合筛选条件的客户' : '暂无客户档案'}
                    emptyDescription={
                      activeFilterCount > 0
                        ? '可清空筛选条件或切换视角后重试。'
                        : '点击右上角「+ 新建客户」建立首个客户档案。'
                    }
                    emptyAction={
                      activeFilterCount > 0 ? (
                        <Button variant="outline" size="sm" onClick={handleClearFilters}>
                          清空筛选
                        </Button>
                      ) : undefined
                    }
                    renderList={() => (
                      <div className="sw-crm-stack" data-slot="accounts-ledger-table">
                        <div className="sw-crm-cell-sub">
                          共 {activeFilterCount > 0 ? visibleItems.length : total} 家客户
                        </div>
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>
                                <Checkbox
                                  aria-label="全选当前页客户"
                                  checked={allVisibleChecked}
                                  onCheckedChange={checked => toggleAllCheck(checked === true)}
                                />
                              </TableHead>
                              <TableHead>客户主体</TableHead>
                              <TableHead>等级与状态</TableHead>
                              <TableHead>历史成交与在途商机</TableHead>
                              <TableHead>末次跟进</TableHead>
                              <TableHead>负责人</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {visibleItems.map(account => (
                              <TableRow
                                key={account.id}
                                data-account-id={account.id}
                                onClick={() => setDrawerAccountId(account.id)}
                              >
                                <TableCell onClick={event => event.stopPropagation()}>
                                  <Checkbox
                                    aria-label={`选择客户 ${account.name}`}
                                    checked={checkedIds.includes(account.id)}
                                    onCheckedChange={checked => toggleRowCheck(account.id, checked === true)}
                                  />
                                </TableCell>

                                {/* Col 1: 客户主体 (click name -> Batch 7B 3-col cockpit) */}
                                <TableCell>
                                  <div className="sw-crm-cell-stack">
                                    <button
                                      type="button"
                                      className="sw-crm-name-link"
                                      onClick={event => {
                                        event.stopPropagation();
                                        setFullDetailAccountId(account.id);
                                      }}
                                    >
                                      {account.name}
                                    </button>
                                    <span className="sw-crm-cell-sub">
                                      <CellCode>{account.accountCode}</CellCode>
                                      {' · '}
                                      {account.isGroup ? '集团·不可签约' : account.legalEntityName}
                                      {account.isolation ? ` · ${ISOLATION_LABELS[account.isolation]}` : ''}
                                    </span>
                                  </div>
                                </TableCell>

                                {/* Col 2: 等级与状态 (<= 2 badges per row) */}
                                <TableCell>
                                  <div className="sw-crm-inline-row">
                                    <StatusPill tone={ACCOUNT_GRADE_TONES[account.grade]}>
                                      {account.grade} 级
                                    </StatusPill>
                                    <StatusPill tone={ACCOUNT_STATUS_TONES[account.status]}>
                                      {ACCOUNT_STATUS_LABELS[account.status]}
                                    </StatusPill>
                                  </div>
                                </TableCell>

                                {/* Col 3: 历史成交与在途商机 */}
                                <TableCell>
                                  <div className="sw-crm-cell-stack">
                                    <strong className="sw-crm-num">
                                      {formatCurrencyAmount(account.erpSummary.historicalDealAmount)}
                                    </strong>
                                    <span className="sw-crm-cell-sub">
                                      在途商机 {account.erpSummary.activeDealCount} 笔
                                    </span>
                                  </div>
                                </TableCell>

                                {/* Col 4: 末次跟进 */}
                                <TableCell>
                                  <div className="sw-crm-cell-stack">
                                    <CellText>{formatShortDate(account.lastFollowAt)}</CellText>
                                    <span className="sw-crm-cell-sub">{formatPoolProtection(account)}</span>
                                  </div>
                                </TableCell>

                                {/* Col 5: 负责人 (Chinese product line decoded via ownerLineLabels) */}
                                <TableCell>
                                  <div className="sw-crm-cell-stack">
                                    <CellText>{formatAccountOwner(account)}</CellText>
                                    <span className="sw-crm-cell-sub">
                                      {formatProductLineLabel(account.productLine)}
                                    </span>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  />
                </>
              ) : (
                <div className="sw-crm-stack" data-slot="accounts-group-tree">
                  {treeLoading ? (
                    <WorkbenchLoading message="正在加载四层集团树…" />
                  ) : treeError ? (
                    <WorkbenchError
                      message={treeError}
                      retryLabel="重试"
                      onRetry={() => setRefreshTick(n => n + 1)}
                    />
                  ) : (
                    <HierarchyTreeTable
                      aria-label="客户四层集团树"
                      firstColumnLabel="集团 → BG → BU → 签约法人"
                      nodes={treeNodes}
                      columns={treeColumns}
                      singleRow
                      stickyFirstColumn
                      defaultExpandedLevel={4}
                      selectedId={drawerAccountId}
                      onSelect={node => {
                        if (node.data.accountId) {
                          setDrawerAccountId(node.data.accountId);
                        }
                      }}
                    />
                  )}
                </div>
              )}
            </div>
          )}

          <AccountDetailDrawer
            open={Boolean(drawerAccountId)}
            accountId={drawerAccountId}
            summaryAccount={drawerSummary}
            allAccounts={items}
            readOnly={readOnly}
            canEdit={canEdit}
            canApprove={canApprove}
            position={drawerIndex >= 0 ? { current: drawerIndex + 1, total: visibleItems.length } : undefined}
            onPrev={handlePrevAccount}
            onNext={handleNextAccount}
            onOpenFullDetail={id => {
              setDrawerAccountId(null);
              setFullDetailAccountId(id);
            }}
            onClose={() => setDrawerAccountId(null)}
            onMutated={() => setRefreshTick(n => n + 1)}
          />

          <Dialog open={transferOpen} onOpenChange={setTransferOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>批量交接负责人（已选 {checkedAccounts.length} 家客户）</DialogTitle>
              </DialogHeader>
              <div className="sw-crm-stack">
                <div className="sw-crm-field">
                  <label className="sw-crm-field-label" htmlFor="bulk-transfer-owner">
                    目标负责人编号 *
                  </label>
                  <Input
                    id="bulk-transfer-owner"
                    placeholder="输入目标销售成员 ID"
                    value={transferOwnerId}
                    onChange={e => setTransferOwnerId(e.target.value)}
                  />
                </div>
                <div className="sw-crm-field">
                  <label className="sw-crm-field-label" htmlFor="bulk-transfer-reason">
                    交接原因 *
                  </label>
                  <Input
                    id="bulk-transfer-reason"
                    placeholder="例如：区域调整交接"
                    value={transferReason}
                    onChange={e => setTransferReason(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="ghost" size="sm" onClick={() => setTransferOpen(false)}>
                  取消
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={bulkBusy}
                  onClick={() => void handleBatchTransfer()}
                >
                  {bulkBusy ? '交接中…' : '确认交接'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </WorkbenchPage>
  );
}
