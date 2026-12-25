import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  CollectionView,
  DetailDrawer,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { Download, RefreshCw } from 'lucide-react';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import {
  SAP_RECTIFICATION_CATEGORIES,
  type SapRectificationCategory,
  type SapRectificationItem,
  type SapRectificationListResponse,
  type SapRectificationSeverity,
  type SapRectificationStatus,
} from '../../shared/plm/sap-rectification';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { canceled, errorText } from '../api/feedback';
import { fetchSapRectificationList, triggerSapRectificationScan } from './plmApi.js';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { csvCell } from './csvCell';
import { triggerBlobDownload } from './vault/vaultShared.js';

export const SAP_RECTIFICATION_CATEGORY_LABELS: Record<SapRectificationCategory, string> = {
  qty_1000x: '用量放大千倍',
  self_reference: 'BOM 自引用',
  unit_mismatch: '单位错配',
  obsolete_child_in_active_bom: '在用 BOM 挂作废子件',
  duplicate_or_single_source: '重复与高频单源',
};

type RectificationViewId = 'open_all' | 'p0' | 'p1' | 'resolved';

const PAGE_SIZE = 20;

const DETAIL_FIELD_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['bomKey', 'BOM 标识'],
  ['plant', '工厂'],
  ['itemNo', '行项目号'],
  ['qty', 'BOM 用量'],
  ['baseQty', '基准用量'],
  ['unit', 'BOM 单位'],
  ['bomUnit', 'BOM 单位'],
  ['partBaseUnit', '物料基本单位'],
  ['scaleRatio', '单位换算倍率'],
  ['altRatio', '替代 BOM 用量倍率'],
  ['minPerUnit', '最小单套用量'],
  ['maxPerUnit', '最大单套用量'],
  ['childLifecycle', '子件生命周期'],
  ['matchedKeyword', '命中状态词'],
  ['category', '器件类别'],
  ['specSignature', '规格签名'],
  ['memberCount', '同规格器件数'],
  ['usageCount', 'BOM 复用次数'],
  ['reuseCount', '复用次数'],
  ['bomCount', '引用 BOM 数'],
  ['avlCount', '核准供应商数'],
];

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDetailValue(val: unknown): string | null {
  if (val == null || val === '') return null;
  if (typeof val === 'boolean') return val ? '是' : '否';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : null;
  if (typeof val === 'string') return val.trim() || null;
  if (Array.isArray(val)) {
    if (val.length === 0) return null;
    const primitives = val
      .map((entry) => {
        if (typeof entry === 'string' || typeof entry === 'number') return String(entry);
        if (entry && typeof entry === 'object' && 'sapCode' in entry) {
          return String((entry as { sapCode?: unknown }).sapCode ?? '');
        }
        return '';
      })
      .filter(Boolean);
    return primitives.length > 0 ? primitives.slice(0, 6).join('、') + (primitives.length > 6 ? ` 等 ${primitives.length} 项` : '') : `${val.length} 项`;
  }
  return null;
}

export function buildSapRectificationCsv(items: readonly SapRectificationItem[]): string {
  const headers = [
    '级别',
    '问题类型',
    '状态',
    '父件料号',
    '父件名称',
    '子件料号',
    '子件名称',
    '异常摘要',
    '首次发现时间',
    '最近命中时间',
    '消项时间',
  ];
  const rows = items.map((item) => [
    csvCell(item.severity),
    csvCell(SAP_RECTIFICATION_CATEGORY_LABELS[item.category] ?? item.category),
    csvCell(item.status === 'resolved' ? '已自动消项' : '待整改'),
    csvCell(item.parentSap ?? ''),
    csvCell(item.parentName ?? ''),
    csvCell(item.childSap ?? ''),
    csvCell(item.childName ?? ''),
    csvCell(item.summary),
    csvCell(formatDateTime(item.firstDetectedAt)),
    csvCell(formatDateTime(item.lastSeenAt)),
    csvCell(item.resolvedAt ? formatDateTime(item.resolvedAt) : ''),
  ]);
  return '\uFEFF' + [headers.map(csvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export interface PlmSapRectificationPanelProps {
  apiClient?: APIClientLike | null;
  onOpenPartDetail?: (sapCode: string) => void;
  onJumpToBom?: (sapCode: string) => void;
  onToast?: (message: string) => void;
}

export function PlmSapRectificationPanel({
  apiClient,
  onOpenPartDetail,
  onJumpToBom,
  onToast,
}: PlmSapRectificationPanelProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const canRescan = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  const [viewId, setViewId] = useState<RectificationViewId>('open_all');
  const [selectedCategory, setSelectedCategory] = useState<SapRectificationCategory | ''>('');
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<SapRectificationListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [selectedItem, setSelectedItem] = useState<SapRectificationItem | null>(null);

  const queryParams = useMemo(() => {
    let status: SapRectificationStatus = 'open';
    let severity: SapRectificationSeverity | undefined;
    if (viewId === 'p0') severity = 'P0';
    else if (viewId === 'p1') severity = 'P1';
    else if (viewId === 'resolved') status = 'resolved';
    return {
      status,
      severity,
      category: selectedCategory || undefined,
      search: searchText.trim() || undefined,
      page,
      pageSize: PAGE_SIZE,
    };
  }, [viewId, selectedCategory, searchText, page]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchSapRectificationList(queryParams, { client: apiClient, signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setResponse(data);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || canceled(err)) return;
        setError(errorText(err));
        setLoading(false);
      });
    return () => controller.abort();
  }, [apiClient, queryParams, revision]);

  const items = response?.items ?? [];
  const total = response?.total ?? 0;
  const summary = response?.summary ?? null;

  const views = useMemo<readonly CollectionViewPreset<SapRectificationItem>[]>(
    () => [
      { id: 'open_all', label: '全部待整改', count: summary?.totalOpen },
      { id: 'p0', label: 'P0 高风险', count: summary?.p0Open },
      { id: 'p1', label: 'P1 待治理', count: summary?.p1Open },
      { id: 'resolved', label: '已自动消项', count: summary?.totalResolved },
    ],
    [summary],
  );

  const filters = useMemo<readonly CollectionFilterDef<SapRectificationItem>[]>(
    () => [
      {
        key: 'category',
        label: '问题类型',
        pinned: true,
        options: SAP_RECTIFICATION_CATEGORIES.map((cat) => ({
          value: cat,
          label: SAP_RECTIFICATION_CATEGORY_LABELS[cat],
          count: summary?.byCategory?.[cat],
        })),
      },
    ],
    [summary],
  );

  const filterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (selectedCategory) next.category = [selectedCategory];
    return next;
  }, [selectedCategory]);

  const handleFilterValuesChange = useCallback((next: CollectionFilterValues) => {
    const cats = next.category ?? [];
    const latest = cats[cats.length - 1] as SapRectificationCategory | undefined;
    setSelectedCategory(latest && SAP_RECTIFICATION_CATEGORIES.includes(latest) ? latest : '');
    setPage(1);
  }, []);

  const handleClearAllFilters = useCallback(() => {
    setSelectedCategory('');
    setSearchText('');
    setPage(1);
  }, []);

  const handleViewChange = useCallback((view: { id: string; value?: { scope?: string } }) => {
    const nextId = (view.value?.scope ?? view.id) as RectificationViewId;
    if (nextId === 'open_all' || nextId === 'p0' || nextId === 'p1' || nextId === 'resolved') {
      setViewId(nextId);
      setPage(1);
    }
  }, []);

  const handleExportCsv = useCallback(() => {
    if (items.length === 0) {
      onToast?.('当前筛选清单为空，无可导出数据');
      return;
    }
    const csv = buildSapRectificationCsv(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerBlobDownload(blob, `sap-rectification-${viewId}-${stamp}.csv`);
    onToast?.(`已导出 ${items.length} 条 SAP 整改清单`);
  }, [items, onToast, viewId]);

  const handleRescan = useCallback(async () => {
    if (!canRescan || scanning) return;
    setScanning(true);
    try {
      const res = await triggerSapRectificationScan({ client: apiClient });
      onToast?.(
        `已完成 SAP 整改重扫：待整改 ${res.run.openFindings} 项，新增 ${res.run.newlyDetected} 项，自动消项 ${res.run.autoResolved} 项`,
      );
      setPage(1);
      setRevision((n) => n + 1);
    } catch (err) {
      onToast?.(`重扫失败：${errorText(err)}`);
    } finally {
      setScanning(false);
    }
  }, [apiClient, canRescan, onToast, scanning]);

  const columns = useMemo<readonly CollectionColumnOption<SapRectificationItem>[]>(
    () => [
      {
        key: 'severity',
        label: '级别',
        width: 72,
        minWidth: 64,
        maxWidth: 96,
        filter: 'text',
        filterValueGetter: (item) => item.severity,
        render: (item) => (
          <StatusPill tone={item.severity === 'P0' ? 'danger' : 'warn'}>{item.severity}</StatusPill>
        ),
      },
      {
        key: 'category',
        label: '问题类型',
        width: 152,
        minWidth: 128,
        maxWidth: 200,
        filter: 'text',
        filterValueGetter: (item) => SAP_RECTIFICATION_CATEGORY_LABELS[item.category] ?? item.category,
        render: (item) => (
          <span className="rd-col-nowrap" style={{ fontWeight: 500 }}>
            {SAP_RECTIFICATION_CATEGORY_LABELS[item.category] ?? item.category}
          </span>
        ),
      },
      {
        key: 'parent',
        label: '父件',
        width: 184,
        minWidth: 140,
        maxWidth: 260,
        filter: 'text',
        filterValueGetter: (item) => [item.parentSap, item.parentName].filter(Boolean).join(' '),
        render: (item) =>
          item.parentSap ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span className="plm-code rd-col-nowrap" style={{ fontWeight: 500 }}>
                {item.parentSap}
              </span>
              {item.parentName && (
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--sw-muted-text)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={item.parentName}
                >
                  {item.parentName}
                </span>
              )}
            </div>
          ) : (
            <span style={{ color: 'var(--sw-muted-text)' }}>—</span>
          ),
      },
      {
        key: 'child',
        label: '子件',
        width: 184,
        minWidth: 140,
        maxWidth: 260,
        filter: 'text',
        filterValueGetter: (item) => [item.childSap, item.childName].filter(Boolean).join(' '),
        render: (item) =>
          item.childSap ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span className="plm-code rd-col-nowrap" style={{ fontWeight: 500 }}>
                {item.childSap}
              </span>
              {item.childName && (
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--sw-muted-text)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={item.childName}
                >
                  {item.childName}
                </span>
              )}
            </div>
          ) : (
            <span style={{ color: 'var(--sw-muted-text)' }}>—</span>
          ),
      },
      {
        key: 'summary',
        label: '异常摘要',
        primary: true,
        pinned: 'left',
        minWidth: 240,
        filter: 'text',
        filterValueGetter: (item) => item.summary,
        render: (item) => (
          <span className="rd-cell-clamp-2" title={item.summary}>
            {item.summary}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        width: 100,
        minWidth: 88,
        maxWidth: 128,
        filter: 'text',
        filterValueGetter: (item) => (item.status === 'resolved' ? '已自动消项' : '待整改'),
        render: (item) => (
          <StatusPill tone={item.status === 'resolved' ? 'ok' : 'warn'}>
            {item.status === 'resolved' ? '已自动消项' : '待整改'}
          </StatusPill>
        ),
      },
      {
        key: 'lastSeenAt',
        label: '最近命中',
        align: 'right',
        width: 140,
        minWidth: 124,
        maxWidth: 180,
        filter: 'date',
        filterValueGetter: (item) => item.lastSeenAt ?? '',
        render: (item) => (
          <span
            className="rd-col-nowrap"
            style={{
              fontSize: 12,
              color: 'var(--sw-muted-text)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {formatDateTime(item.lastSeenAt)}
          </span>
        ),
      },
    ],
    [],
  );

  const detailEntries = useMemo(() => {
    if (!selectedItem) return [];
    const detail = selectedItem.detail ?? {};
    const rows: Array<{ label: string; value: string }> = [];
    for (const [key, label] of DETAIL_FIELD_LABELS) {
      const formatted = formatDetailValue(detail[key]);
      if (formatted) {
        rows.push({ label, value: formatted });
      }
    }
    return rows;
  }, [selectedItem]);

  const jumpBomSap = selectedItem?.parentSap || selectedItem?.childSap || null;

  return (
    <div data-plm-sap-rectification="true" style={{ minWidth: 0 }}>
      <CollectionView<SapRectificationItem>
        label="SAP 整改清单"
        manual
        items={items}
        totalCount={total}
        getItemId={(item) => String(item.id)}
        views={views}
        defaultViewId="open_all"
        savedViews={[]}
        onViewChange={handleViewChange}
        searchable
        searchPlaceholder="搜索父件、子件料号或名称…"
        search={searchText}
        onSearchChange={(q) => {
          setSearchText(q);
          setPage(1);
        }}
        filters={filters}
        filterValues={filterValues}
        onFilterValuesChange={handleFilterValuesChange}
        onClearAllFilters={handleClearAllFilters}
        columns={columns}
        modes={['list']}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: 'SAP整改清单.csv' }}
        pageSize={PAGE_SIZE}
        offset={(page - 1) * PAGE_SIZE}
        onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / PAGE_SIZE) + 1)}
        activeId={selectedItem ? String(selectedItem.id) : null}
        onActiveIdChange={(id) => {
          if (!id) {
            setSelectedItem(null);
            return;
          }
          const found = items.find((item) => String(item.id) === id) ?? null;
          setSelectedItem(found);
        }}
        loading={loading && items.length === 0}
        loadingMessage="正在加载 SAP 整改清单…"
        error={error}
        onRetry={() => setRevision((n) => n + 1)}
        emptyTitle="当前筛选条件下暂无 SAP 整改项"
        emptyDescription="系统每周自动扫描一次 SAP 物料与 BOM 数据，修复后将自动消项"
        actions={
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <Button
              size="sm"
              variant="outline"
              data-plm-sap-rect-export="true"
              disabled={items.length === 0}
              onClick={handleExportCsv}
              style={{ whiteSpace: 'nowrap' }}
            >
              <Download size={13} aria-hidden="true" />
              导出 CSV
            </Button>
            {canRescan && (
              <Button
                size="sm"
                variant="default"
                data-plm-sap-rect-rescan="true"
                disabled={scanning}
                onClick={() => void handleRescan()}
                style={{ whiteSpace: 'nowrap' }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                {scanning ? '正在重扫…' : '立即重扫'}
              </Button>
            )}
          </div>
        }
        contextBar={
          <div
            data-plm-sap-rect-summary="true"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              fontSize: 12,
              color: 'var(--sw-muted-text)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>
              待整改 <strong style={{ color: 'var(--sw-text)' }}>{summary?.totalOpen ?? 0}</strong>（P0{' '}
              {summary?.p0Open ?? 0} · P1 {summary?.p1Open ?? 0}）
            </span>
            <span aria-hidden="true">·</span>
            <span>本周新增 {summary?.weeklyNewCount ?? 0}</span>
            <span aria-hidden="true">·</span>
            <span>本周自动消项 {summary?.weeklyResolvedCount ?? 0}</span>
            <span aria-hidden="true">·</span>
            <span>
              最近扫描 {summary?.lastScanAt ? formatDateTime(summary.lastScanAt) : '尚未扫描'}（每周自动扫描一次）
            </span>
          </div>
        }
      />

      {selectedItem && (
        <DetailDrawer
          open
          onOpenChange={(next) => {
            if (!next) setSelectedItem(null);
          }}
          recordKey={`sap-rectification-${selectedItem.id}`}
          title={selectedItem.summary}
          description={`${selectedItem.severity} · ${SAP_RECTIFICATION_CATEGORY_LABELS[selectedItem.category] ?? selectedItem.category} · ${selectedItem.status === 'resolved' ? '已自动消项' : '待整改'}`}
          size="sm"
          nonModal
          footer={
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: 8,
                flexWrap: 'wrap',
                width: '100%',
              }}
            >
              {onOpenPartDetail && selectedItem.parentSap && (
                <Button
                  size="sm"
                  variant="outline"
                  data-plm-sap-rect-open-parent="true"
                  onClick={() => {
                    const sap = selectedItem.parentSap!;
                    setSelectedItem(null);
                    onOpenPartDetail(sap);
                  }}
                >
                  查看父件详情
                </Button>
              )}
              {onOpenPartDetail && selectedItem.childSap && (
                <Button
                  size="sm"
                  variant="outline"
                  data-plm-sap-rect-open-child="true"
                  onClick={() => {
                    const sap = selectedItem.childSap!;
                    setSelectedItem(null);
                    onOpenPartDetail(sap);
                  }}
                >
                  查看子件详情
                </Button>
              )}
              {onJumpToBom && jumpBomSap && (
                <Button
                  size="sm"
                  variant="default"
                  data-plm-sap-rect-jump-bom="true"
                  onClick={() => {
                    setSelectedItem(null);
                    onJumpToBom(jumpBomSap);
                  }}
                >
                  跳转工程 BOM
                </Button>
              )}
            </div>
          }
        >
          <dl style={{ margin: 0, overflowWrap: 'anywhere' }}>
            <div className="cs-node-row">
              <dt className="cs-node-meta">问题级别</dt>
              <dd style={{ margin: 0 }}>
                <StatusPill tone={selectedItem.severity === 'P0' ? 'danger' : 'warn'}>
                  {selectedItem.severity}
                </StatusPill>
              </dd>
            </div>
            <div className="cs-node-row">
              <dt className="cs-node-meta">问题类型</dt>
              <dd style={{ margin: 0 }}>
                {SAP_RECTIFICATION_CATEGORY_LABELS[selectedItem.category] ?? selectedItem.category}
              </dd>
            </div>
            {selectedItem.parentSap && (
              <div className="cs-node-row">
                <dt className="cs-node-meta">父件</dt>
                <dd style={{ margin: 0 }}>
                  <span className="plm-code">{selectedItem.parentSap}</span>
                  {selectedItem.parentName ? ` · ${selectedItem.parentName}` : ''}
                </dd>
              </div>
            )}
            {selectedItem.childSap && (
              <div className="cs-node-row">
                <dt className="cs-node-meta">子件</dt>
                <dd style={{ margin: 0 }}>
                  <span className="plm-code">{selectedItem.childSap}</span>
                  {selectedItem.childName ? ` · ${selectedItem.childName}` : ''}
                </dd>
              </div>
            )}
            {detailEntries.map(({ label, value }) => (
              <div key={label} className="cs-node-row">
                <dt className="cs-node-meta">{label}</dt>
                <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>{value}</dd>
              </div>
            ))}
            <div className="cs-node-row">
              <dt className="cs-node-meta">首次发现</dt>
              <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>
                {formatDateTime(selectedItem.firstDetectedAt)}
              </dd>
            </div>
            <div className="cs-node-row">
              <dt className="cs-node-meta">最近命中</dt>
              <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>
                {formatDateTime(selectedItem.lastSeenAt)}
              </dd>
            </div>
            {selectedItem.resolvedAt && (
              <div className="cs-node-row">
                <dt className="cs-node-meta">自动消项时间</dt>
                <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>
                  {formatDateTime(selectedItem.resolvedAt)}
                </dd>
              </div>
            )}
          </dl>
        </DetailDrawer>
      )}
    </div>
  );
}
