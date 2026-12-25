import { useViewer } from '../viewer';
import { getCached, invalidateSwr, reconciliationPage, swrFetch, useSwrScopeKey } from '../api/routeCache';
import {
  Alert, Badge, Button, StatusPill, WorkbenchStatCard, WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { AlertTriangle, CheckCircle2, Layers, RefreshCw, ShieldAlert } from 'lucide-react';
import { errorText } from '../api/feedback';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type {
  InsightCategory,
  InsightIssue,
  InsightSeverity,
  InsightsListResponse,
  InsightsSummaryCounters,
  InsightStatus,
} from '../../shared/types';
import {
  createInsightIssueApi,
  fetchInsightsList,
  updateInsightIssueApi,
} from '../api/workbenchApi';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';
import { InsightsReconcileBar } from '../wave2-ops/index';
import {
  INSIGHT_CATEGORY_LABELS,
  INSIGHT_SEVERITY_LABELS,
  INSIGHT_STATUS_LABELS,
  InsightCreateDrawer,
  InsightRemediationDrawer,
} from './InsightDrawers';
import type { InsightsViewProps } from './InsightsView';

const STATUS_FILTER_PILLS: Array<{ key: 'ACTIVE' | 'ALL' | InsightStatus; label: string }> = [
  { key: 'ACTIVE', label: '待整改' },
  { key: 'open', label: '待分派' },
  { key: 'in_progress', label: '整改中' },
  { key: 'verifying', label: '待复核' },
  { key: 'closed', label: '已关闭' },
  { key: 'ALL', label: '全部' },
];


const SOURCE_SYSTEM_LABELS: Record<string, string> = {
  meegle: '飞书项目',
  feishu: '飞书',
  sap: 'SAP ERP',
  crm: 'CRM 系统',
  plm: 'PLM 工程',
  workbench: '产品工作台',
  manual: '人工登记',
  local: '本地登记',
  bitable: '多维表格',
  insight: '经营洞察',
};

function formatSourceSystem(source?: string | null): string {
  const key = source?.trim().toLowerCase() ?? '';
  if (!key) return '—';
  return SOURCE_SYSTEM_LABELS[key] ?? source!;
}

function insightSeverityTone(severity: InsightSeverity): 'danger' | 'warn' | 'quiet' {
  if (severity === 'P0') return 'danger';
  if (severity === 'P1') return 'warn';
  return 'quiet';
}

function insightStatusTone(status: InsightStatus): 'ok' | 'info' | 'warn' | 'danger' | 'quiet' {
  if (status === 'closed') return 'ok';
  if (status === 'verifying') return 'info';
  if (status === 'in_progress') return 'warn';
  if (status === 'open') return 'danger';
  return 'quiet';
}

export function ProductReconciliation({
  onOpenDrawer, onSummaryChange, onJumpToBom, onJumpToFlow, onJumpToQualityCerts, onToast,
}: Pick<InsightsViewProps, 'onOpenDrawer' | 'onSummaryChange' | 'onJumpToBom' | 'onJumpToFlow' | 'onJumpToQualityCerts' | 'onToast'>) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = capabilities.canWriteWorkbench;
  const swrScopeKey = useSwrScopeKey();
  const viewer = useViewer();
  const initialCached = reconciliationPage.get(viewer) ?? getCached<InsightsListResponse>(swrScopeKey, 'insights:list') ?? null;
  const [data, setData] = useState<InsightsListResponse | null>(() => initialCached);
  const [loading, setLoading] = useState<boolean>(() => !initialCached);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL' | InsightStatus>('ACTIVE');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | InsightCategory>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | InsightSeverity>('ALL');
  const [query, setQuery] = useState<string>('');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);


  const loadIssues = useCallback(async (forceRefresh = false) => {
    if (!data) setLoading(true);
    setErrorMsg(null);
    try {
      const res = await swrFetch(
        swrScopeKey,
        'insights:list',
        () => reconciliationPage.refresh(viewer, () => fetchInsightsList()),
        { forceRefresh },
      );
      setData(res);
      onSummaryChange?.(res.summary);
    } catch (err) {
      setErrorMsg(errorText(err, '问题洞察数据加载失败') || '请求已取消，请重试');
    } finally {
      setLoading(false);
    }
  }, [onSummaryChange, swrScopeKey, viewer]);

  useEffect(() => {
    void loadIssues(false);
  }, [loadIssues]);

  const filteredIssues = useMemo(() => {
    const items = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'ACTIVE') {
        if (item.status === 'closed' || item.status === 'ignored') return false;
      } else if (statusFilter !== 'ALL' && item.status !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (severityFilter !== 'ALL' && item.severity !== severityFilter) return false;
      if (q) {
        const hay =
          `${item.issueCode} ${item.title} ${item.productLine} ${item.modelCode} ${item.sapCode} ${item.assigneeName} ${item.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, statusFilter, categoryFilter, severityFilter, query]);

  const openRemediationDrawer = useCallback(
    (issue: InsightIssue) => {
      setSelectedCode(issue.issueCode);
      onOpenDrawer({
        swapKey: `insight:${issue.issueCode}`,
        title: issue.issueCode,
        subtitle: issue.title,
        body: (
          <InsightRemediationDrawer
            issue={issue}
            onJumpToPlm={
              onJumpToBom
                ? (sap) => {
                    onOpenDrawer(null, true);
                    onJumpToBom(sap);
                  }
                : undefined
            }
            onSave={canWrite ? async (input) => {
              const res = await updateInsightIssueApi(input);
              invalidateSwr('insights:');
              onToast?.(
                `已更新 ${res.issue.issueCode}（${INSIGHT_STATUS_LABELS[res.issue.status]} · ${res.issue.assigneeName || '未分派'}）`,
              );
              const refreshed = await fetchInsightsList();
              setData(refreshed);
              onSummaryChange?.(refreshed.summary);
              const latestIssue =
                refreshed.items.find((x) => x.issueCode === res.issue.issueCode) ?? res.issue;
              openRemediationDrawer(latestIssue);
            } : undefined}
          />
        ),
        footer: null,
      });
    },
    [canWrite, onJumpToBom, onOpenDrawer, onSummaryChange, onToast],
  );

  const openCreateDrawer = useCallback(() => {
    onOpenDrawer({
      swapKey: 'insight:create',
      title: '登记新问题',
      subtitle: '录入跨系统数据断点或产研协同整改项，持久化至工作台台账',
      body: (
        <InsightCreateDrawer
          onCancel={() => onOpenDrawer(null)}
          onCreate={async (input) => {
            const res = await createInsightIssueApi(input);
            invalidateSwr('insights:');
            onToast?.(`已登记问题 ${res.issue.issueCode}`);
            const refreshed = await fetchInsightsList();
            setData(refreshed);
            onSummaryChange?.(refreshed.summary);
            onOpenDrawer(null);
          }}
        />
      ),
      footer: null,
    });
  }, [onOpenDrawer, onSummaryChange, onToast]);

  const summary = data?.summary;
  const liveAlerts = data?.liveAlerts ?? [];

  const issueByCode = useMemo(
    () => new Map(filteredIssues.map((item) => [item.issueCode, item])),
    [filteredIssues],
  );

  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="checkbox"], [role="columnheader"], .ag-header, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const issue = issueByCode.get(rowId);
      if (issue) openRemediationDrawer(issue);
    },
    [issueByCode, openRemediationDrawer],
  );

  const collectionViews = useMemo<readonly CollectionViewPreset<InsightIssue>[]>(
    () => STATUS_FILTER_PILLS.map((opt) => ({ id: opt.key, label: opt.label })),
    [],
  );

  const collectionFilters = useMemo<readonly CollectionFilterDef<InsightIssue>[]>(
    () => [
      {
        key: 'category',
        label: '问题分类',
        pinned: true,
        options: (Object.keys(INSIGHT_CATEGORY_LABELS) as InsightCategory[]).map((k) => ({
          value: k,
          label: INSIGHT_CATEGORY_LABELS[k],
        })),
      },
      {
        key: 'severity',
        label: '严重等级',
        pinned: true,
        options: (Object.keys(INSIGHT_SEVERITY_LABELS) as InsightSeverity[]).map((k) => ({
          value: k,
          label: INSIGHT_SEVERITY_LABELS[k],
        })),
      },
    ],
    [],
  );

  const collectionFilterValues = useMemo<CollectionFilterValues>(
    () => ({
      ...(categoryFilter !== 'ALL' ? { category: [categoryFilter] } : {}),
      ...(severityFilter !== 'ALL' ? { severity: [severityFilter] } : {}),
    }),
    [categoryFilter, severityFilter],
  );

  const handleCollectionFiltersChange = useCallback((next: CollectionFilterValues) => {
    const cats = next.category ?? [];
    const sevs = next.severity ?? [];
    setCategoryFilter((cats[cats.length - 1] ?? 'ALL') as 'ALL' | InsightCategory);
    setSeverityFilter((sevs[sevs.length - 1] ?? 'ALL') as 'ALL' | InsightSeverity);
  }, []);

  const handleClearAllFilters = useCallback(() => {
    setQuery('');
    setCategoryFilter('ALL');
    setSeverityFilter('ALL');
  }, []);

  const columns = useMemo<readonly CollectionColumnOption<InsightIssue>[]>(
    () => [
      {
        key: 'issueCode',
        label: '编号',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 156,
        minWidth: 132,
        filter: 'text',
        filterValueGetter: (issue) => issue.issueCode,
        render: (issue) => (
          <button
            type="button"
            className="rd-row-link rd-col-nowrap"
            style={{
              display: 'inline-block',
              maxWidth: 144,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              fontVariantNumeric: 'tabular-nums',
            }}
            title={issue.issueCode}
            onClick={(event) => {
              event.stopPropagation();
              openRemediationDrawer(issue);
            }}
          >
            {issue.issueCode}
          </button>
        ),
      },
      {
        key: 'severity',
        label: '严重度',
        width: 84,
        minWidth: 72,
        filter: 'text',
        filterValueGetter: (issue) => issue.severity,
        render: (issue) => (
          <span className="rd-col-nowrap">
            <StatusPill tone={insightSeverityTone(issue.severity)}>{issue.severity}</StatusPill>
          </span>
        ),
      },
      {
        key: 'category',
        label: '来源分类',
        width: 132,
        minWidth: 108,
        filter: 'text',
        filterValueGetter: (issue) => INSIGHT_CATEGORY_LABELS[issue.category] ?? issue.category,
        render: (issue) => (
          <span className="rd-col-nowrap">{INSIGHT_CATEGORY_LABELS[issue.category] ?? issue.category}</span>
        ),
      },
      {
        key: 'sourceSystem',
        label: '来源系统',
        width: 120,
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (issue) => formatSourceSystem(issue.sourceSystem),
        render: (issue) => {
          const label = formatSourceSystem(issue.sourceSystem);
          return (
            <span className="rd-col-nowrap" style={label === '—' ? { color: 'var(--muted-foreground)' } : undefined}>
              {label}
            </span>
          );
        },
      },
      {
        key: 'productLine',
        label: '产线',
        width: 112,
        minWidth: 92,
        filter: 'text',
        filterValueGetter: (issue) => issue.productLine || '',
        render: (issue) => (
          <span className="rd-col-nowrap" style={!issue.productLine ? { color: 'var(--muted-foreground)' } : undefined}>
            {issue.productLine || '—'}
          </span>
        ),
      },
      {
        key: 'modelCode',
        label: '型号',
        width: 148,
        minWidth: 116,
        filter: 'text',
        filterValueGetter: (issue) => issue.modelCode || '',
        render: (issue) => (
          <span
            className="rd-col-nowrap"
            style={{
              display: 'inline-block',
              maxWidth: 140,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              fontWeight: 500,
              color: issue.modelCode ? undefined : 'var(--muted-foreground)',
            }}
            title={issue.modelCode || undefined}
          >
            {issue.modelCode || '—'}
          </span>
        ),
      },
      {
        key: 'title',
        label: '问题描述',
        width: 280,
        minWidth: 200,
        filter: 'text',
        filterValueGetter: (issue) => issue.title,
        render: (issue) => (
          <div
            style={{
              minWidth: 180,
              maxWidth: 320,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={issue.title}
          >
            {issue.title}
          </div>
        ),
      },
      {
        key: 'assigneeName',
        label: '整改责任人',
        width: 112,
        minWidth: 96,
        filter: 'text',
        filterValueGetter: (issue) => issue.assigneeName || '待分派',
        render: (issue) => (
          <span className="rd-col-nowrap">{issue.assigneeName || '待分派'}</span>
        ),
      },
      {
        key: 'dueDate',
        label: '截止日期',
        width: 116,
        minWidth: 100,
        filter: 'date',
        filterValueGetter: (issue) => issue.dueDate ?? '',
        render: (issue) => (
          <span
            className="rd-col-nowrap"
            style={{
              fontVariantNumeric: 'tabular-nums',
              color: issue.dueDate ? undefined : 'var(--muted-foreground)',
            }}
          >
            {issue.dueDate || '—'}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        width: 96,
        minWidth: 84,
        filter: 'text',
        filterValueGetter: (issue) => INSIGHT_STATUS_LABELS[issue.status],
        render: (issue) => (
          <span className="rd-col-nowrap">
            <StatusPill tone={insightStatusTone(issue.status)}>{INSIGHT_STATUS_LABELS[issue.status]}</StatusPill>
          </span>
        ),
      },
    ],
    [openRemediationDrawer],
  );

  return (
    <div data-product-reconciliation="true">
      <div className="rd-ph-page-actions">
        <span className="rd-ph-card-sub">三源自动对账与整改销项闭环</span>
        {canWrite && (
          <Button className="cs-btn cs-btn--primary" id="btnNewInsight" data-insight-new-btn="true" onClick={openCreateDrawer}>
            + 登记新问题
          </Button>
        )}
      </div>
      <div style={{ marginBottom: 12 }} data-insights-reconcile-mount="true">
        <InsightsReconcileBar
          buttonVariant="secondary"
          onReconciled={(reconcileSummary) => {
            void loadIssues();
            onToast?.(
              `三源自动对账完成：新增 ${reconcileSummary.added} 项，自动转待核验 ${reconcileSummary.autoResolvedToVerifying} 项，仍未闭环 ${reconcileSummary.stillOpen} 项`,
            );
          }}
        />
      </div>

      <section aria-label="整改问题概览">
        <WorkbenchStatGrid>
          <WorkbenchStatCard icon={Layers} label="待整改总数" value={summary?.openTotal ?? 0}
            description={`累计登记 ${summary?.total ?? 0} 项`} />
          <WorkbenchStatCard icon={ShieldAlert} label="P0 必改" value={summary?.openP0 ?? 0}
            description="待复核与待分派 P0" />
          <WorkbenchStatCard icon={AlertTriangle} label="P1 工程脱节" value={summary?.openP1 ?? 0}
            description="在售缺 BOM / 料号断点" />
          <WorkbenchStatCard icon={RefreshCw} label="整改中 / 待复核"
            value={(summary?.inProgress ?? 0) + (summary?.verifying ?? 0)}
            description={`整改中 ${summary?.inProgress ?? 0} · 待复核 ${summary?.verifying ?? 0}`} />
          <WorkbenchStatCard icon={CheckCircle2} label="已闭环" value={summary?.closed ?? 0}
            description={`已忽略 ${summary?.ignored ?? 0} 项`} />
        </WorkbenchStatGrid>
      </section>

      {liveAlerts.length > 0 && (
        <Alert aria-label="实时运行预警">
          <strong>实时运行预警（{liveAlerts.length}）</strong>
          <p>IPD 超期项目与 90 天内到期或已过期的合规证书</p>
          {liveAlerts.slice(0, 6).map(alert => (
            <Button key={alert.id} variant="ghost" size="sm" onClick={() => {
              if (alert.kind === 'ipd_schedule') onJumpToFlow?.(alert.refCode);
              if (alert.kind === 'cert_expiry') onJumpToQualityCerts?.();
            }}>
              <Badge variant={alert.severity === 'P0' ? 'destructive' : 'secondary'}>{alert.severity}</Badge>
              {alert.title}
            </Button>
          ))}
        </Alert>
      )}

      {errorMsg && <Alert variant="destructive" onRetry={loadIssues}>问题洞察加载失败：{errorMsg}</Alert>}
      <section className="cs-sheet-panel border-border" data-insights-panel="true">
        <div data-insights-table="true" onClick={handleDelegatedRowClick}>
          <CollectionView<InsightIssue>
            label="整改问题台账"
            manual
            items={filteredIssues}
            getItemId={(issue) => issue.issueCode}
            totalCount={filteredIssues.length}
            views={collectionViews}
            defaultViewId={statusFilter}
            savedViews={[]}
            onViewChange={(view) => {
              const nextStatus = (view.value.scope ?? view.id) as 'ACTIVE' | 'ALL' | InsightStatus;
              setStatusFilter(nextStatus);
            }}
            searchable
            searchPlaceholder="搜索编号、型号、料号或责任人…"
            search={query}
            onSearchChange={setQuery}
            filters={collectionFilters}
            filterValues={collectionFilterValues}
            onFilterValuesChange={handleCollectionFiltersChange}
            onClearAllFilters={handleClearAllFilters}
            columns={columns}
            modes={['list']}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={{ fileName: '产品对账整改台账.csv' }}
            activeId={selectedCode}
            loading={loading && !data}
            loadingMessage="正在加载整改问题台账…"
            emptyTitle={data?.items.length ? '当前筛选条件下暂无匹配问题' : '暂无登记的洞察问题'}
          />
        </div>
      </section>
    </div>
  );
}
