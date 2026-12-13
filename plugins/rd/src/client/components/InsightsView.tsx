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
  insightSeverityDotClass,
  insightStatusDotClass,
} from './InsightDrawers';
import { CommandPaletteTrigger } from './TopBar';
import { deferPanel } from '../deferPanel';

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
  const [data, setData] = useState<InsightsListResponse | null>(null);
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
      const res = await fetchInsightsList();
      setData(res);
      onSummaryChange?.(res.summary);
    } catch (err) {
      setErrorMsg(errorText(err, '问题洞察数据加载失败'));
    } finally {
      setLoading(false);
    }
  }, [onSummaryChange]);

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
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              id="btnNewInsight"
              data-insight-new-btn="true"
              onClick={openCreateDrawer}
            >
              + 登记新问题
            </button>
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
          {subTab !== 'recommendations' && <span className="plm-muted" style={{ fontSize: 12 }}>
            {subTab === 'escalation'
              ? '统一扫描临期/超期任务、缺陷、评审节点与安规证书（默认干跑防打扰保护）'
              : subTab === 'intel'
                ? '竞品/展会/客户外部情报采集、五维价值评分卡与一键转 Charter / 需求 / 洞察'
                : 'SAP × 营销 × 规划三源自动对账与整改销项闭环'}
          </span>}
        </div>

        {subTab === 'recommendations' ? (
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

            {errorMsg && (
              <div className="plm-error-bar" role="alert">
                <span>问题洞察加载失败：{errorMsg}</span>
                <button
                  type="button"
                  className="cs-btn cs-btn--secondary plm-btn-sm"
                  onClick={() => void loadIssues()}
                >
                  重试
                </button>
              </div>
            )}

            <section className="rd-kpi-strip rd-kpi-strip--5" aria-label="整改问题概览">
              <div className="rd-kpi-card">
                <span className="rd-kpi-label">待整改总数</span>
                <strong className="rd-kpi-val">{summary?.openTotal ?? 0}</strong>
                <span className="rd-kpi-sub">累计登记 {summary?.total ?? 0} 项</span>
              </div>
              <div className="rd-kpi-card">
                <span className="rd-kpi-label">
                  <i className="rd-dot rd-dot--danger" aria-hidden="true" />
                  P0 必改
                </span>
                <strong className="rd-kpi-val">{summary?.openP0 ?? 0}</strong>
                <span className="rd-kpi-sub">待复核与待分派 P0</span>
              </div>
              <div className="rd-kpi-card">
                <span className="rd-kpi-label">
                  <i className="rd-dot rd-dot--warning" aria-hidden="true" />
                  P1 工程脱节
                </span>
                <strong className="rd-kpi-val">{summary?.openP1 ?? 0}</strong>
                <span className="rd-kpi-sub">在售缺 BOM / 料号断点</span>
              </div>
              <div className="rd-kpi-card">
                <span className="rd-kpi-label">
                  <i className="rd-dot rd-dot--info" aria-hidden="true" />
                  整改中 / 待复核
                </span>
                <strong className="rd-kpi-val">
                  {(summary?.inProgress ?? 0) + (summary?.verifying ?? 0)}
                </strong>
                <span className="rd-kpi-sub">
                  整改中 {summary?.inProgress ?? 0} · 待复核 {summary?.verifying ?? 0}
                </span>
              </div>
              <div className="rd-kpi-card">
                <span className="rd-kpi-label">
                  <i className="rd-dot rd-dot--success" aria-hidden="true" />
                  已闭环
                </span>
                <strong className="rd-kpi-val">{summary?.closed ?? 0}</strong>
                <span className="rd-kpi-sub">已忽略 {summary?.ignored ?? 0} 项</span>
              </div>
            </section>

            {liveAlerts.length > 0 && (
              <section className="rd-live-alerts" aria-label="实时运行预警">
                <div className="rd-live-alerts-head">
                  <span className="rd-live-alerts-title">
                    <i className="rd-dot rd-dot--warning" aria-hidden="true" />
                    实时运行预警（{liveAlerts.length}）
                  </span>
                  <span className="plm-muted" style={{ fontSize: 12 }}>
                    自动聚合 IPD 超期项目与 90 天临期/过期合规证书
                  </span>
                </div>
                <div className="rd-live-alerts-list">
                  {liveAlerts.slice(0, 6).map((alert) => (
                    <button
                      key={alert.id}
                      type="button"
                      className="rd-live-alert-chip"
                      onClick={() => {
                        if (alert.kind === 'ipd_schedule' && onJumpToFlow) {
                          onJumpToFlow(alert.refCode);
                        } else if (alert.kind === 'cert_expiry' && onJumpToQualityCerts) {
                          onJumpToQualityCerts();
                        }
                      }}
                    >
                      <i className={insightSeverityDotClass(alert.severity)} aria-hidden="true" />
                      <span className="rd-live-alert-text">{alert.title}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="cs-sheet-panel cs-enter" data-insights-panel="true">
              <div className="plm-bar">
                <div className="plm-bar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div className="rd-filter-pills" role="group" aria-label="按整改状态筛选">
                    {STATUS_FILTER_PILLS.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        className={`rd-filter-pill ${statusFilter === opt.key ? 'is-active' : ''}`}
                        data-insight-status-filter={opt.key}
                        aria-pressed={statusFilter === opt.key}
                        onClick={() => setStatusFilter(opt.key)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <RdSelect
                    className="cs-select"
                    aria-label="按问题分类筛选"
                    value={categoryFilter}
                    onValueChange={(nextValue) => setCategoryFilter(nextValue as 'ALL' | InsightCategory)}
                    options={[
                      { value: 'ALL', label: '全部分类' },
                      ...(Object.keys(INSIGHT_CATEGORY_LABELS) as InsightCategory[]).map((k) => ({ value: k, label: INSIGHT_CATEGORY_LABELS[k] })),
                    ]}
                  />

                  <RdSelect
                    className="cs-select"
                    aria-label="按严重等级筛选"
                    value={severityFilter}
                    onValueChange={(nextValue) => setSeverityFilter(nextValue as 'ALL' | InsightSeverity)}
                    options={[
                      { value: 'ALL', label: '全部等级' },
                      ...(Object.keys(INSIGHT_SEVERITY_LABELS) as InsightSeverity[]).map((k) => ({ value: k, label: INSIGHT_SEVERITY_LABELS[k] })),
                    ]}
                  />
                </div>

                <div className="plm-bar-right">
                  <input
                    id="insightsSearch"
                    type="search"
                    className="plm-inline-search"
                    placeholder="搜索编号、型号、料号或责任人…"
                    aria-label="搜索洞察问题"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              </div>

              <div className="cs-table-wrap">
                <table className="cs-table" data-insights-table="true">
                  <thead>
                    <tr>
                      <th>编号</th>
                      <th>严重度</th>
                      <th>来源分类</th>
                      <th>产线 / 型号</th>
                      <th>问题描述</th>
                      <th>整改责任人</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && !data ? (
                      <tr>
                        <td colSpan={7} className="plm-empty">
                          正在加载问题洞察台账…
                        </td>
                      </tr>
                    ) : filteredIssues.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="plm-empty">
                          {(data?.items.length ?? 0) === 0
                            ? '暂无登记的洞察问题，点击右上角「+ 登记新问题」新建整改项'
                            : '当前筛选条件下暂无匹配问题'}
                        </td>
                      </tr>
                    ) : (
                      filteredIssues.map((issue) => {
                        const isSelected = selectedCode === issue.issueCode;
                        return (
                          <tr
                            key={issue.issueCode}
                            className={`is-click ${isSelected ? 'plm-row-selected' : ''}`}
                            data-insight-row={issue.issueCode}
                            onClick={() => openRemediationDrawer(issue)}
                          >
                            <td>
                              <span className="plm-code">{issue.issueCode}</span>
                            </td>
                            <td>
                              <span className="rd-status-pill">
                                <i className={insightSeverityDotClass(issue.severity)} aria-hidden="true" />
                                {issue.severity}
                              </span>
                            </td>
                            <td>
                              <div>{INSIGHT_CATEGORY_LABELS[issue.category] ?? issue.category}</div>
                              <small className="plm-muted">{issue.sourceSystem}</small>
                            </td>
                            <td>
                              <strong>{issue.modelCode || '—'}</strong>
                              {issue.productLine && (
                                <small className="plm-muted" style={{ display: 'block' }}>
                                  {issue.productLine}
                                </small>
                              )}
                            </td>
                            <td>
                              <div className="rd-insight-title" title={issue.title}>
                                {issue.title}
                              </div>
                              {issue.resolutionNote && (
                                <small className="plm-muted" style={{ display: 'block', marginTop: 2 }}>
                                  进展：{issue.resolutionNote}
                                </small>
                              )}
                            </td>
                            <td>
                              <span>{issue.assigneeName || '待分派'}</span>
                              {issue.dueDate && (
                                <small className="plm-muted" style={{ display: 'block' }}>
                                  {issue.dueDate}
                                </small>
                              )}
                            </td>
                            <td>
                              <span className="rd-status-pill">
                                <i className={insightStatusDotClass(issue.status)} aria-hidden="true" />
                                {INSIGHT_STATUS_LABELS[issue.status]}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </WorkbenchPage>
    </div>
  );
}

export { INSIGHTS_SUB_TAB_LABELS } from './insightNavigation';
