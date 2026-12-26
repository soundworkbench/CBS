import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BulkActionBar,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  HierarchyTreeTable,
  RecordCollectionView,
  SavedViewsBar,
  type HierarchyTreeColumn,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader';
import {
  Alert,
  Button,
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
import { ChevronDown, Star } from 'lucide-react';
import {
  ACCOUNT_GRADES,
  ACCOUNT_STATUSES,
  OWNERSHIP_TYPES,
  type AccountGrade,
  type AccountSegment,
  type AccountStatus,
  type OwnershipType,
} from '../shared/account-domain';
import { isReadOnlyCrmRole } from '../shared/roles';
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
  type AccountListResponse,
  type AccountRecord,
  type AccountTreeRoot,
  type CrmAccess,
  type LeadMetadata,
  type LeadView,
} from './api';
import {
  ACCOUNT_GRADE_TONES,
  ACCOUNT_STATUS_LABELS,
  accountHealth,
  buildHierarchyTreeNodes,
  formatAccountIdentity,
  formatAccountOwner,
  formatClosedDeals,
  formatLatestFollow,
  formatOpenDeals,
  ISOLATION_LABELS,
  OWNERSHIP_LABELS,
  type AccountTreeRowData,
} from './account-helpers';
import { useAccountStars } from './account-stars';
import { deferPanel } from './deferPanel';
import {
  canEditLead,
  canLeaderReassign,
  DATE_RANGE_OPTIONS,
  formatProductLineLabel,
  matchesDateRange,
  type DateRangePreset,
} from './lead-helpers';
import { AccountCreatePanel } from './components/AccountCreatePanel';
import { AccountDetailDrawer } from './components/AccountDetailDrawer';
import type { AccountFullDetailPanelProps } from './components/AccountFullDetailPanel';

// The cockpit opens on demand, so it stays out of the entry bundle.
const DeferredFullDetailPanel = deferPanel<AccountFullDetailPanelProps>(async () => {
  const mod = (await loadPluginChunk('deals')) as {
    AccountFullDetailPanel?: React.ComponentType<AccountFullDetailPanelProps>;
  };
  if (!mod.AccountFullDetailPanel) throw new Error('Missing AccountFullDetailPanel export in chunk: deals');
  return mod.AccountFullDetailPanel;
}, '正在加载客户三栏全景舱…');

type SegmentKey = 'all' | AccountSegment;

interface AccountFilterSnapshot {
  keyword: string;
  segment: SegmentKey;
  grade?: AccountGrade;
  status?: AccountStatus;
  ownershipType?: OwnershipType;
  productLine?: string;
  dateRange: DateRangePreset;
  dateFrom: string;
  dateTo: string;
}

const EMPTY_FILTERS: AccountFilterSnapshot = {
  keyword: '',
  segment: 'all',
  dateRange: '',
  dateFrom: '',
  dateTo: '',
};

const SEGMENTS: readonly [SavedView<SegmentKey>, ...SavedView<SegmentKey>[]] = [
  { id: 'all', label: '全部客户', value: 'all' },
  { id: 'key', label: '重点客户', value: 'key' },
  { id: 'stale', label: '14天未跟进', value: 'stale' },
  { id: 'protected', label: '730天保护', value: 'protected' },
];

const DEFAULT_VIEW: readonly [SavedView<AccountFilterSnapshot>] = [
  { id: 'default', label: '默认视图', value: EMPTY_FILTERS },
];

const LEDGER_PATH = /\/crm\/accounts\/?$/;
const PAGE_SIZE = 50;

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

// Gives the opened customer its own address without leaving the ledger, whose filters are kept for the way back.
function pushLinkedAccountId(accountId: string) {
  if (typeof window === 'undefined') return;
  const { pathname, search, hash } = window.location;
  if (ACCOUNT_PATH.test(pathname)) {
    window.history.pushState(window.history.state, '', pathname.replace(ACCOUNT_PATH, `$1/${accountId}`) + search + hash);
    return;
  }
  if (!LEDGER_PATH.test(pathname)) return;
  window.history.pushState(window.history.state, '', pathname.replace(/\/?$/, `/${accountId}`) + search + hash);
}

interface AccountCellsProps {
  account: AccountRecord;
  starred: boolean;
  starDisabled: boolean;
  onToggleStar(): void;
  onOpen(): void;
}

/** The five business columns of a row, two lines each at most. */
function AccountCells({ account, starred, starDisabled, onToggleStar, onOpen }: AccountCellsProps) {
  const health = accountHealth(account);
  const erpCode = account.erpSummary.bpCode ?? account.erpBpCode;
  const latest = formatLatestFollow(account);
  const identity = formatAccountIdentity(account);
  return (
    <>
      <TableCell>
        <div className="sw-crm-cell-stack">
          <span className="sw-crm-ledger-name sw-crm-cell-primary">
            <button
              type="button"
              className="sw-crm-star-btn"
              aria-label={starred ? `取消收藏 ${account.name}` : `收藏 ${account.name}`}
              aria-pressed={starred}
              disabled={starDisabled}
              onClick={event => {
                event.stopPropagation();
                onToggleStar();
              }}
            >
              <Star size={14} fill={starred ? 'currentColor' : 'none'} aria-hidden />
            </button>
            <button
              type="button"
              className="sw-crm-name-link"
              title={account.name}
              onClick={event => {
                event.stopPropagation();
                onOpen();
              }}
            >
              {account.name}
            </button>
          </span>
          <span className="sw-crm-cell-sub" title={identity}>{identity}</span>
        </div>
      </TableCell>
      <TableCell>
        <div className="sw-crm-cell-stack">
          <span className="sw-crm-cell-primary sw-crm-health" data-tone={health.tone} title={health.label}>{health.label}</span>
          {erpCode && <span className="sw-crm-cell-sub">ERP {erpCode}</span>}
        </div>
      </TableCell>
      <TableCell>
        <div className="sw-crm-cell-stack">
          <span className={account.erpSummary.historicalDealAmount > 0 ? 'sw-crm-cell-primary' : 'sw-crm-weak'}>
            {formatClosedDeals(account)}
          </span>
          <span className="sw-crm-cell-sub">{formatOpenDeals(account)}</span>
        </div>
      </TableCell>
      <TableCell>
        <div className="sw-crm-cell-stack">
          {latest ? <span className="sw-crm-cell-primary" title={latest}>{latest}</span> : <span className="sw-crm-weak">暂无跟进记录</span>}
          <span className="sw-crm-cell-sub">{formatProductLineLabel(account.productLine)}</span>
        </div>
      </TableCell>
      <TableCell>
        <CellText className="sw-crm-cell-primary">{formatAccountOwner(account)}</CellText>
      </TableCell>
    </>
  );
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
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [savedViews, setSavedViews] = useState<readonly SavedView<AccountFilterSnapshot>[]>([]);
  const [activeSavedViewId, setActiveSavedViewId] = useState('default');
  const stars = useAccountStars();

  // List state
  const [items, setItems] = useState<AccountRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<AccountListResponse['counts']>();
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
    setCounts(undefined);
    setTreeRoots([]);
    setDrawerAccountId(null);
    setFullDetailAccountId(null);
    setCheckedIds([]);
  }, []);

  // The back and forward buttons of the browser move between the ledger and the opened customer.
  useEffect(() => {
    const follow = () => {
      setDrawerAccountId(null);
      setFullDetailAccountId(readLinkedAccountId());
    };
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, []);

  function openFullDetail(accountId: string) {
    setDrawerAccountId(null);
    pushLinkedAccountId(accountId);
    setFullDetailAccountId(accountId);
  }

  function afterReturn() {
    setItems([]);
    setTreeRoots([]);
    setCheckedIds([]);
    setCounts(undefined);
    setPageNotice('客户已退回公海。');
    setRefreshTick(n => n + 1);
  }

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

  const segmentParam = filters.segment === 'all' ? undefined : filters.segment;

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
        segment: segmentParam,
        grade: filters.grade,
        status: filters.status,
        ownershipType: filters.ownershipType,
        productLine: filters.productLine,
        page: 1,
        pageSize: PAGE_SIZE,
      },
      controller.signal,
    )
      .then(result => {
        if (seq !== listSeqRef.current || controller.signal.aborted) return;
        setItems(result.items);
        setTotal(result.total);
        setCounts(result.counts);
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
    segmentParam,
    filters.grade,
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
  const hasWriteAction = access?.actions
    ? access.actions.some(a => a !== 'read' && !a.endsWith('.read') && !a.endsWith(':read'))
    : true;
  const readOnly = Boolean(
    access?.readOnly ||
    !hasWriteAction ||
    isPreviewSession() ||
    (roles.length > 0 && roles.every(isReadOnlyCrmRole)),
  );
  const canEdit = !readOnly && canEditLead(roles);
  const canApprove = !readOnly && canLeaderReassign(roles);
  const canUseManagementView = Boolean(metadata?.views.includes('management'));
  const authorizedProductLines = access?.productLines ?? metadata?.productLines ?? [];

  const visibleItems = useMemo(() => {
    return items.filter(item =>
      matchesDateRange(item.lastFollowAt, filters.dateRange, filters.dateFrom, filters.dateTo),
    );
  }, [items, filters.dateRange, filters.dateFrom, filters.dateTo]);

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
        .map(item => ({ value: item.id, label: item.name })),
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
          row.ownerId || row.ownerName ? <CellText>{formatAccountOwner(row)}</CellText> : <CellEmpty />,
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

  function handleSelectSegment(segment: SegmentKey) {
    applyFilters({ segment });
    setCheckedIds([]);
  }

  function handleClearFilters() {
    setActiveSavedViewId('default');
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
        segment: segmentParam,
        grade: filters.grade,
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
  const advancedCount = [
    filters.grade,
    filters.status,
    filters.ownershipType,
    filters.productLine,
    filters.dateRange,
  ].filter(Boolean).length;
  const filtered = advancedCount > 0 || Boolean(segmentParam || filters.keyword.trim());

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

  return (
    <WorkbenchPage>
      {fullDetailAccountId && ready ? (
        <DeferredFullDetailPanel
          accountId={fullDetailAccountId}
          initialAccount={fullDetailInitial}
          onReturned={afterReturn}
          readOnly={readOnly}
          canEdit={canEdit}
          canApprove={canApprove}
          roles={roles}
          access={access}
          onOpenAccount={openFullDetail}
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
            badge={
              ready && canUseManagementView ? (
                <div className="sw-crm-segment">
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
                </div>
              ) : undefined
            }
            actions={
              <div className="sw-crm-header-actions">
                {ready && (
                  <div className="sw-crm-segment">
                    <WorkbenchTabs
                      label="展示模式切换"
                      value={displayMode}
                      onChange={next => setDisplayMode(next as 'list' | 'tree')}
                      items={[
                        { key: 'list', label: '极简列表' },
                        { key: 'tree', label: '集团树视图' },
                      ]}
                    />
                  </div>
                )}
                <Button variant="ghost" size="sm" onClick={onOpenBlueprint}>
                  系统蓝图
                </Button>
                {ready && canApprove && !readOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={bulkBusy}
                    onClick={() => void handleExportAccounts()}
                  >
                    脱敏导出
                  </Button>
                )}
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
                    setPageNotice(`已建档客户「${created.name}」。`);
                    setRefreshTick(n => n + 1);
                  }}
                />
              )}

              {displayMode === 'list' ? (
                <>
                  <div className="sw-crm-accounts-toolbar" data-slot="accounts-toolbar">
                    <SavedViewsBar
                      label="客户快筛"
                      presets={SEGMENTS}
                      currentValue={filters.segment}
                      activeId={filters.segment}
                      getCount={counts && (segment => counts[segment])}
                      readOnly
                      onChange={segment => handleSelectSegment(segment.value)}
                    />
                    <div className="sw-crm-accounts-search" role="search" aria-label="搜索与筛选客户">
                      <Input
                        type="search"
                        aria-label="搜索客户"
                        autoComplete="off"
                        placeholder="搜索客户名称或法人主体…"
                        value={filters.keyword}
                        onChange={event => applyFilters({ keyword: event.target.value })}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        aria-expanded={advancedOpen}
                        aria-controls="accounts-advanced-filters"
                        onClick={() => setAdvancedOpen(prev => !prev)}
                      >
                        筛选{advancedCount > 0 ? `（${advancedCount}）` : ''}
                        <ChevronDown size={14} aria-hidden />
                      </Button>
                      {filtered && (
                        <Button variant="ghost" size="sm" onClick={handleClearFilters}>
                          重置
                        </Button>
                      )}
                    </div>
                  </div>

                  {advancedOpen && (
                    <div
                      id="accounts-advanced-filters"
                      className="sw-crm-surface sw-crm-stack"
                      data-slot="accounts-advanced-filters"
                    >
                      <div className="sw-crm-accounts-filter-grid">
                        <Select
                          label="客户等级筛选"
                          value={filters.grade ?? ''}
                          onValueChange={val => applyFilters({ grade: (val || undefined) as AccountGrade | undefined })}
                          options={gradeOptions}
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
                          label="跟进时间段筛选"
                          value={filters.dateRange}
                          onValueChange={val => applyFilters({ dateRange: val as DateRangePreset })}
                          options={DATE_RANGE_OPTIONS.map(opt => ({ value: opt.value, label: opt.label }))}
                        />
                        <Select
                          label="客户状态筛选"
                          value={filters.status ?? ''}
                          onValueChange={val => applyFilters({ status: (val || undefined) as AccountStatus | undefined })}
                          options={statusOptions}
                        />
                        {filters.dateRange === 'custom' && (
                          <span className="sw-crm-date-custom">
                            <Input
                              type="date"
                              aria-label="开始日期"
                              value={filters.dateFrom}
                              onChange={event => applyFilters({ dateFrom: event.target.value })}
                            />
                            <span>至</span>
                            <Input
                              type="date"
                              aria-label="结束日期"
                              value={filters.dateTo}
                              onChange={event => applyFilters({ dateTo: event.target.value })}
                            />
                          </span>
                        )}
                      </div>
                      <SavedViewsBar
                        presets={DEFAULT_VIEW}
                        customViews={savedViews}
                        onCustomViewsChange={setSavedViews}
                        currentValue={filters}
                        activeId={activeSavedViewId}
                        readOnly={readOnly}
                        onChange={handleSelectSavedView}
                      />
                    </div>
                  )}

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
                    showViewToggle={false}
                    loading={listLoading}
                    loadingMessage="正在加载客户台账…"
                    error={listError}
                    onRetry={() => setRefreshTick(n => n + 1)}
                    emptyTitle={filtered ? '没有符合筛选条件的客户' : '暂无客户档案'}
                    emptyDescription={
                      filtered
                        ? '可清空筛选条件或切换视角后重试。'
                        : '点击右上角「+ 新建客户」建立首个客户档案。'
                    }
                    emptyAction={
                      filtered ? (
                        <Button variant="outline" size="sm" onClick={handleClearFilters}>
                          清空筛选
                        </Button>
                      ) : undefined
                    }
                    renderList={() => (
                      <div className="sw-crm-stack sw-crm-ledger" data-slot="accounts-ledger-table">
                        <Table className="sw-crm-main-table">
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
                              <TableHead>健康与保护</TableHead>
                              <TableHead>成交与在途商机</TableHead>
                              <TableHead>最近跟进摘要</TableHead>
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

                                <AccountCells
                                  account={account}
                                  starred={stars.isStarred(account.id)}
                                  starDisabled={isPreviewSession()}
                                  onToggleStar={() => stars.toggle(account.id)}
                                  onOpen={() => openFullDetail(account.id)}
                                />
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                        {total > items.length && (
                          <span className="sw-crm-cell-sub sw-crm-num">
                            已显示前 {items.length} 家，共 {total} 家，可搜索或筛选缩小范围。
                          </span>
                        )}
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
            onReturned={afterReturn}
            allAccounts={items}
            readOnly={readOnly}
            canEdit={canEdit}
            canApprove={canApprove}
            position={drawerIndex >= 0 ? { current: drawerIndex + 1, total: visibleItems.length } : undefined}
            onPrev={handlePrevAccount}
            onNext={handleNextAccount}
            onOpenFullDetail={openFullDetail}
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
