import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import {
  Alert, Badge, Button, WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchStatCard, WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, CheckCircle2, Layers, RefreshCw, ShieldAlert } from 'lucide-react';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { WorkbenchPage } from './WorkbenchPage';
import { TabList } from '../ui/TabList';
import { INSIGHTS_SUB_TAB_LABELS, type InsightsSubTab } from './insightNavigation';
import type { APIClientLike } from '@nocobase/client';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import type { ProjectOption } from '../insight-actions/RecommendationCard';
import { INSIGHT_ACTIONS_WRITE_ROLES } from '../../shared/insight-actions';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { CommandPaletteTrigger } from './TopBar';
import { deferPanel } from '../deferPanel';

const SunsetCommand = deferPanel(() => import('../wave4-readiness/index').then(m => m.SunsetCommand));
export const preloadSunset = () => SunsetCommand.preload();
const InsightRecommendationsPanel = deferPanel(() => import('../insight-actions').then(m => m.InsightRecommendationsPanel));
const EscalationCenterPanel = deferPanel(() => import('../collab-ops/index').then(m => m.EscalationCenterPanel));
const IntelIntakePanel = deferPanel(() => import('../intel-intake/index').then(m => m.IntelIntakePanel));

const STATUS_FILTER_PILLS: Array<{ key: 'ACTIVE' | 'ALL' | InsightStatus; label: string }> = [
  { key: 'ACTIVE', label: '待整改' },
  { key: 'open', label: '待分派' },
  { key: 'in_progress', label: '整改中' },
  { key: 'verifying', label: '待复核' },
  { key: 'closed', label: '已关闭' },
  { key: 'ALL', label: '全部' },
];

export interface InsightsViewProps {
  apiClient?: APIClientLike | null;
  projects?: ProjectOption[];
  scrolled?: boolean;
  initialSubTab?: InsightsSubTab;
  navigationInSidebar?: boolean;
  onSubTabChange?: (tab: InsightsSubTab) => void;
  inset?: boolean;
  onToggleMobileNav?: () => void;
  onOpenDrawer: (payload: PlmDrawerPayload | null, immediate?: boolean) => void;
  onSummaryChange?: (summary: InsightsSummaryCounters) => void;
  onJumpToBom?: (sapCode: string) => void;
  onJumpToFlow?: (projectId: string) => void;
  onJumpToQualityCerts?: () => void;
  onToast?: (msg: string) => void;
  onOpenCommandPalette?: () => void;
}

export function InsightsView({
  apiClient,
  projects,
  scrolled = false,
  initialSubTab = 'issues',
  navigationInSidebar = false,
  onSubTabChange,
  inset,
  onToggleMobileNav,
  onOpenDrawer,
  onSummaryChange,
  onJumpToBom,
  onJumpToFlow,
  onJumpToQualityCerts,
  onToast,
  onOpenCommandPalette,
}: InsightsViewProps) {
  const { capabilities, roles } = useWorkbenchCapabilities();
  const canWrite = capabilities.canWriteWorkbench;
  const [subTab, setSubTab] = useState<InsightsSubTab>(initialSubTab);
  const viewer = useViewer();
  const [data, setData] = useState<InsightsListResponse | null>(() => pages.insights.get(viewer) ?? null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'ALL' | InsightStatus>('ACTIVE');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | InsightCategory>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | InsightSeverity>('ALL');
  const [query, setQuery] = useState<string>('');
  const [selectedCode, setSelectedCode] = useState<string | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const loadIssues = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await pages.insights.refresh(viewer, () => fetchInsightsList());
      setData(res);
      onSummaryChange?.(res.summary);
    } catch (err) {
      setErrorMsg(errorText(err, '问题洞察数据加载失败') || '请求已取消，请重试');
    } finally {
      setLoading(false);
    }
  }, [onSummaryChange, viewer]);

  useEffect(() => {
    void loadIssues();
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

  return (
    <div className="rd-module-root" data-insights-view="true">
      <WorkbenchPage
        inset={inset}
        scrolled={scrolled}
        onToggleMobileNav={onToggleMobileNav}
        group="异常监控"
        title={inset ? `异常监控 · ${INSIGHTS_SUB_TAB_LABELS[subTab]}` : INSIGHTS_SUB_TAB_LABELS[subTab]}
        actions={<>
          <CommandPaletteTrigger onOpen={onOpenCommandPalette} />
          {subTab === 'issues' && canWrite && (
            <Button
              className="cs-btn cs-btn--primary"
              id="btnNewInsight"
              data-insight-new-btn="true"
              onClick={openCreateDrawer}
            >
              + 登记新问题
            </Button>
          )}
        </>}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          {!navigationInSidebar && <TabList className="cs-tabs-pill" aria-label="异常监控子视图">
            {(Object.keys(INSIGHTS_SUB_TAB_LABELS) as InsightsSubTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={subTab === tab}
                className="cs-tab-pill"
                data-insights-subtab={tab}
                data-state={subTab === tab ? 'active' : 'inactive'}
                onClick={() => {
                  onOpenDrawer(null, true);
                  setSubTab(tab);
                  onSubTabChange?.(tab);
                }}
              >
                {INSIGHTS_SUB_TAB_LABELS[tab]}
              </button>
            ))}
          </TabList>}
          {subTab !== 'sunset' && subTab !== 'recommendations' && <span className="plm-muted" style={{ fontSize: 12 }}>
            {subTab === 'escalation'
              ? '统一扫描临期/超期任务、缺陷、评审节点与安规证书（默认干跑防打扰保护）'
              : subTab === 'intel'
                ? '竞品/展会/客户外部情报采集、五维价值评分卡与一键转 Charter / 需求 / 洞察'
                : 'SAP × 营销 × 规划三源自动对账与整改销项闭环'}
          </span>}
        </div>

        {subTab === 'sunset' ? (
          <SunsetCommand key={viewer?.viewerKey} apiClient={apiClient} />
        ) : subTab === 'recommendations' ? (
          <InsightRecommendationsPanel
            apiClient={apiClient}
            projects={projects}
            onToast={onToast}
            canWrite={INSIGHT_ACTIONS_WRITE_ROLES.some((role) => roles.includes(role))}
          />
        ) : subTab === 'escalation' ? (
          <div data-insights-escalation-mount="true">
            <EscalationCenterPanel />
          </div>
        ) : subTab === 'intel' ? (
          <div data-insights-intel-mount="true">
            <IntelIntakePanel onToast={onToast} />
          </div>
        ) : (
          <>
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
            <section className="cs-sheet-panel border-border" data-insights-panel="true"
              onClick={event => {
                const code = (event.target as Element).closest('tr')?.dataset.insightRow;
                const issue = code && filteredIssues.find(item => item.issueCode === code);
                if (issue) openRemediationDrawer(issue);
              }}>
              <WorkbenchDataTableToolbar
                search={{
                  id: 'insightsSearch', 'aria-label': '搜索洞察问题', placeholder: '搜索编号、型号、料号或责任人…',
                  value: query, onChange: event => setQuery(event.target.value),
                }}
                filters={<>
                  <div role="group" aria-label="按整改状态筛选" className="rd-project-tools">
                    {STATUS_FILTER_PILLS.map(opt => (
                      <Button key={opt.key} size="sm" variant={statusFilter === opt.key ? 'secondary' : 'outline'}
                        data-insight-status-filter={opt.key} aria-pressed={statusFilter === opt.key}
                        onClick={() => setStatusFilter(opt.key)}>{opt.label}</Button>
                    ))}
                  </div>
                  <RdSelect
                    aria-label="按问题分类筛选"
                    value={categoryFilter}
                    onValueChange={(nextValue) => setCategoryFilter(nextValue as 'ALL' | InsightCategory)}
                    options={[
                      { value: 'ALL', label: '全部分类' },
                      ...(Object.keys(INSIGHT_CATEGORY_LABELS) as InsightCategory[]).map((k) => ({ value: k, label: INSIGHT_CATEGORY_LABELS[k] })),
                    ]}
                  />

                  <RdSelect
                    aria-label="按严重等级筛选"
                    value={severityFilter}
                    onValueChange={(nextValue) => setSeverityFilter(nextValue as 'ALL' | InsightSeverity)}
                    options={[
                      { value: 'ALL', label: '全部等级' },
                      ...(Object.keys(INSIGHT_SEVERITY_LABELS) as InsightSeverity[]).map((k) => ({ value: k, label: INSIGHT_SEVERITY_LABELS[k] })),
                    ]}
                  />
                </>}
              />
              <WorkbenchDataTable<InsightIssue>
                label="整改问题台账" rows={filteredIssues} rowKey={issue => issue.issueCode}
                selected={issue => issue.issueCode === selectedCode} pagination={null}
                loading={loading && !data}
                empty={data?.items.length ? '当前筛选条件下暂无匹配问题' : '暂无登记的洞察问题'}
                columns={[
                  { key: 'issueCode', header: '编号', cell: issue => (
                    <button type="button" className="rd-row-link plm-code" ref={button => {
                      // Keep row activation and drawer outside-click detection on the same element.
                      const row = button?.closest('tr');
                      if (row) row.dataset.insightRow = issue.issueCode;
                    }}>{issue.issueCode}</button>
                  ) },
                  { key: 'severity', header: '严重度', cell: issue =>
                    <Badge variant={issue.severity === 'P0' ? 'destructive' : 'secondary'}>{issue.severity}</Badge> },
                  { key: 'category', header: '来源分类', cell: issue => <>
                    {INSIGHT_CATEGORY_LABELS[issue.category] ?? issue.category}<small>{issue.sourceSystem}</small>
                  </> },
                  { key: 'modelCode', header: '产线 / 型号', cell: issue => <>
                    <strong>{issue.modelCode || '—'}</strong><small>{issue.productLine}</small>
                  </> },
                  { key: 'title', header: '问题描述', cell: issue => <>
                    {issue.title}{issue.resolutionNote && <small>进展：{issue.resolutionNote}</small>}
                  </> },
                  { key: 'assigneeName', header: '整改责任人', cell: issue => <>
                    {issue.assigneeName || '待分派'}<small>{issue.dueDate}</small>
                  </> },
                  { key: 'status', header: '状态', cell: issue => <Badge>{INSIGHT_STATUS_LABELS[issue.status]}</Badge> },
                ]}
              />
            </section>
          </>
        )}
      </WorkbenchPage>
    </div>
  );
}

export { INSIGHTS_SUB_TAB_LABELS } from './insightNavigation';
