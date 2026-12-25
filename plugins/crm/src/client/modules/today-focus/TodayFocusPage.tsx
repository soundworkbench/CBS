import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WorkbenchTrendChart } from '@soundworkbench/workbench-kit/charts';
import {
  Button,
  EmptyState,
  Select,
  Skeleton,
  StatusPill,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchStatCard,
  WorkbenchStatGrid,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, Briefcase, Clock, PhoneCall } from 'lucide-react';
import {
  fetchTodayFocus,
  isTodayFocusAuthError,
  type TodayFocusItemKind,
  type TodayFocusResponse,
  type TodayFocusWindowDays,
} from './api';
import {
  buildCardTargetPath,
  buildConvertedDealsPath,
  buildLeadAnalyticsPath,
  formatPercentRate,
  readTodayFocusUrlState,
  withPreviewParam,
  writeTodayFocusUrlState,
} from './drilldown';
import { todayFocusStyles } from './styles';

export interface TodayFocusPageProps {
  onOpenBlueprint(): void;
  onOpenAccount?(path: string): void;
}

const SCOPE_TABS = [
  { key: 'self', label: '我的聚焦' },
  { key: 'team', label: '团队视角' },
] as const;

const WINDOW_OPTIONS = [
  { value: '7', label: '近 7 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
] as const;

const KIND_LABELS: Record<TodayFocusItemKind, string> = {
  lead: '线索',
  deal: '商机',
  blocker: '卡点',
  account: '客户',
};

function TodayFocusSkeleton() {
  return (
    <>
      <div className="sw-crm-today-cards" aria-busy="true" aria-label="正在加载今日聚焦指标">
        <WorkbenchStatGrid>
          {[0, 1, 2, 3].map(idx => (
            <Skeleton key={idx} className="sw-crm-today-skeleton-card" />
          ))}
        </WorkbenchStatGrid>
      </div>
      <div className="sw-crm-today-split" aria-busy="true">
        <section className="sw-crm-today-panel">
          <Skeleton className="sw-crm-today-skeleton-line" />
          <Skeleton className="sw-crm-today-skeleton-line" />
          <Skeleton className="sw-crm-today-skeleton-line" />
        </section>
        <section className="sw-crm-today-panel">
          <Skeleton className="sw-crm-today-skeleton-line" />
          <Skeleton className="sw-crm-today-skeleton-line" />
          <Skeleton className="sw-crm-today-skeleton-line" />
        </section>
      </div>
    </>
  );
}

export function TodayFocusPage({ onOpenAccount }: TodayFocusPageProps) {
  const initial = useMemo(() => readTodayFocusUrlState(), []);
  const [requestedScope, setRequestedScope] = useState<'self' | 'team' | undefined>(initial.scope);
  const [windowDays, setWindowDays] = useState<TodayFocusWindowDays>(initial.windowDays);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(initial.channelGroup);
  const [data, setData] = useState<TodayFocusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);

  const navigate = useCallback(
    (path: string) => {
      const target = withPreviewParam(path);
      if (onOpenAccount) onOpenAccount(target);
      else if (typeof window !== 'undefined') window.location.assign(target);
    },
    [onOpenAccount],
  );

  useEffect(() => {
    writeTodayFocusUrlState({
      scope: requestedScope,
      windowDays,
      channelGroup: expandedGroup,
    });
  }, [requestedScope, windowDays, expandedGroup]);

  useEffect(() => {
    const seq = ++seqRef.current;
    const controller = new AbortController();
    // Clear stale results immediately on scope or window switch so late responses never flash back.
    setData(null);
    setError(null);
    setLoading(true);

    fetchTodayFocus(
      {
        scope: requestedScope,
        windowDays,
      },
      controller.signal,
    )
      .then(result => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        setData(result);
        setLoading(false);
      })
      .catch(err => {
        if (seq !== seqRef.current || controller.signal.aborted) return;
        if ((err as { name?: string })?.name === 'AbortError') return;
        setError(err);
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [requestedScope, windowDays, reloadTick]);

  const handleScopeChange = useCallback((next: 'self' | 'team') => {
    setRequestedScope(next);
  }, []);

  const handleWindowChange = useCallback((value: string) => {
    const parsed = Number(value);
    if (parsed === 7 || parsed === 30 || parsed === 90) {
      setWindowDays(parsed);
    }
  }, []);

  const activeScopeTab: 'self' | 'team' =
    requestedScope ?? (data?.scope === 'team' ? 'team' : 'self');

  const funnelChartData = useMemo(() => {
    if (!data || data.analytics.funnel.validCount === 0) return [];
    return [
      { label: '有效线索', value: data.analytics.funnel.validCount },
      { label: '已转商机', value: data.analytics.funnel.convertedCount },
    ];
  }, [data]);

  const headerActions = (
    <div className="sw-crm-today-header-controls">
      {data?.canSwitchTeam && (
        <WorkbenchTabs
          label="聚焦视角"
          items={SCOPE_TABS}
          value={activeScopeTab}
          onChange={handleScopeChange}
          disabled={loading}
        />
      )}
      {data && !data.canSwitchTeam && data.scope === 'global' && (
        <StatusPill tone="neutral">全量只读</StatusPill>
      )}
      <div className="sw-crm-today-window">
        <Select
          label="分析时间窗"
          value={String(windowDays)}
          options={WINDOW_OPTIONS}
          onValueChange={handleWindowChange}
          disabled={loading}
        />
      </div>
    </div>
  );

  return (
    <WorkbenchPage className="sw-crm-today">
      <style>{todayFocusStyles}</style>
      <WorkbenchPageHeader title="今日聚焦" actions={headerActions} />

      {loading ? (
        <TodayFocusSkeleton />
      ) : error ? (
        isTodayFocusAuthError(error) ? (
          <WorkbenchForbidden message={(error as Error).message} />
        ) : (
          <WorkbenchError
            message={error instanceof Error ? error.message : '今日聚焦加载失败，请稍后重试'}
            retryLabel="重试"
            onRetry={() => setReloadTick(t => t + 1)}
          />
        )
      ) : data ? (
        <>
          <div className="sw-crm-today-cards">
            <WorkbenchStatGrid>
              <WorkbenchStatCard
                label="待联系线索"
                value={data.permissions.leads ? data.cards.pendingLeads : '—'}
                icon={PhoneCall}
                description={`待首通或满 ${data.thresholds.leadOverdueWorkHours} 工作小时未跟进`}
                interactive={data.permissions.leads}
                disabled={!data.permissions.leads}
                onClick={
                  data.permissions.leads
                    ? () => navigate(buildCardTargetPath('pendingLeads', data.view))
                    : undefined
                }
              />
              <WorkbenchStatCard
                label="待推进商机"
                value={data.permissions.deals ? data.cards.stagnantDeals : '—'}
                icon={Briefcase}
                description={`停滞满 ${data.thresholds.dealStagnantWorkdays} 工作日或 ${data.thresholds.dealClosingWorkdays} 工作日内结单`}
                interactive={data.permissions.deals}
                disabled={!data.permissions.deals}
                onClick={
                  data.permissions.deals
                    ? () => navigate(buildCardTargetPath('stagnantDeals', data.view))
                    : undefined
                }
              />
              <WorkbenchStatCard
                label="跨部门卡点"
                value={data.permissions.blockers ? data.cards.activeBlockers : '—'}
                icon={AlertTriangle}
                description="待处理或临期的在途卡点"
                interactive={data.permissions.blockers}
                disabled={!data.permissions.blockers}
                onClick={
                  data.permissions.blockers
                    ? () => navigate(buildCardTargetPath('activeBlockers', data.view))
                    : undefined
                }
              />
              <WorkbenchStatCard
                label="客户到期提醒"
                value={data.permissions.accounts ? data.cards.expiringAccounts : '—'}
                icon={Clock}
                description={`到期前 ${data.thresholds.poolReminderDays} 天提醒窗口，保留原归属`}
                interactive={data.permissions.accounts}
                disabled={!data.permissions.accounts}
                onClick={
                  data.permissions.accounts
                    ? () => navigate(buildCardTargetPath('expiringAccounts', data.view))
                    : undefined
                }
              />
            </WorkbenchStatGrid>
          </div>

          <div className="sw-crm-today-split">
            {/* Left: 今日优先行动 */}
            <section className="sw-crm-today-panel" aria-label="今日优先行动">
              <div className="sw-crm-today-panel-head">
                <h2 className="sw-crm-today-panel-title">今日优先行动</h2>
                <span className="sw-crm-today-panel-meta sw-crm-today-num">
                  共 {data.priorityItems.length} 项
                </span>
              </div>

              {data.priorityItems.length === 0 ? (
                <EmptyState
                  title="今天暂无待处理事项"
                  description="当前视角下没有逾期或临期的线索、商机、卡点与到期提醒。"
                />
              ) : (
                <ul className="sw-crm-today-list">
                  {data.priorityItems.map(item => (
                    <li key={item.key} className="sw-crm-today-row">
                      <div className="sw-crm-today-row-main">
                        <div className="sw-crm-today-row-line1">
                          <span className="sw-crm-today-row-action">{item.actionLabel}</span>
                          {item.subject && (
                            <span className="sw-crm-today-row-subject" title={item.subject}>
                              {item.subject}
                            </span>
                          )}
                        </div>
                        <div className="sw-crm-today-row-line2">{item.reason}</div>
                      </div>
                      <div className="sw-crm-today-row-aside">
                        <StatusPill tone="neutral">{KIND_LABELS[item.kind]}</StatusPill>
                        {item.overdue && <StatusPill tone="danger">逾期</StatusPill>}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(item.path)}
                        >
                          查看
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Right: 转化与渠道 */}
            <section className="sw-crm-today-panel" aria-label="转化与渠道">
              <div className="sw-crm-today-panel-head">
                <h2 className="sw-crm-today-panel-title">转化与渠道</h2>
                <span className="sw-crm-today-panel-meta sw-crm-today-num">
                  近 {data.windowDays} 天创建线索
                </span>
              </div>

              {!data.permissions.leads ? (
                <EmptyState title="当前账号暂无线索分析权限" />
              ) : (
                <>
                  {/* Conversion Funnel */}
                  <div className="sw-crm-today-funnel-rows">
                    {funnelChartData.length > 0 ? (
                      <WorkbenchTrendChart
                        type="bar"
                        label="线索转化漏斗"
                        data={funnelChartData}
                        height={150}
                      />
                    ) : (
                      <EmptyState title="所选时间窗内暂无有效线索" />
                    )}

                    <button
                      type="button"
                      className="sw-crm-today-drill-btn"
                      onClick={() =>
                        navigate(
                          buildLeadAnalyticsPath({
                            view: data.view,
                            windowDays: data.windowDays,
                            windowFrom: data.windowFrom,
                            windowTo: data.windowTo,
                            cohort: 'valid',
                          }),
                        )
                      }
                    >
                      <span>有效线索</span>
                      <span className="sw-crm-today-drill-metrics">
                        <strong>{data.analytics.funnel.validCount}</strong>
                      </span>
                    </button>

                    <button
                      type="button"
                      className="sw-crm-today-drill-btn"
                      onClick={() =>
                        navigate(
                          buildLeadAnalyticsPath({
                            view: data.view,
                            windowDays: data.windowDays,
                            windowFrom: data.windowFrom,
                            windowTo: data.windowTo,
                            status: 'converted',
                          }),
                        )
                      }
                    >
                      <span>已转商机</span>
                      <span className="sw-crm-today-drill-metrics">
                        <strong>{data.analytics.funnel.convertedCount}</strong>
                        <span className="sw-crm-today-muted">
                          转化率 {formatPercentRate(data.analytics.funnel.conversionRate)}
                        </span>
                      </span>
                    </button>

                    {data.permissions.deals &&
                      data.analytics.funnel.authorizedDealIds.length > 0 && (
                        <div className="sw-crm-today-subchannel-row">
                          <span className="sw-crm-today-muted">
                            有权查看关联商机 {data.analytics.funnel.authorizedDealIds.length} 个
                          </span>
                          <button
                            type="button"
                            className="sw-crm-today-link-btn"
                            onClick={() => navigate(buildConvertedDealsPath(data.view))}
                          >
                            查看商机
                          </button>
                        </div>
                      )}
                  </div>

                  {/* Source Channels */}
                  <div className="sw-crm-today-section-divider">
                    <div className="sw-crm-today-panel-head">
                      <h3 className="sw-crm-today-panel-title">来源渠道</h3>
                      <span className="sw-crm-today-panel-meta sw-crm-today-num">
                        有效率 = 有效 / (有效 + 无效)
                      </span>
                    </div>

                    {data.analytics.channels.length === 0 ? (
                      <EmptyState title="所选时间窗内暂无来源渠道数据" />
                    ) : (
                      <div className="sw-crm-today-funnel-rows">
                        {data.analytics.channels.map(group => {
                          const isOpen = expandedGroup === group.groupCode;
                          return (
                            <div key={group.groupCode}>
                              <button
                                type="button"
                                className="sw-crm-today-drill-btn"
                                aria-expanded={isOpen}
                                onClick={() =>
                                  setExpandedGroup(isOpen ? null : group.groupCode)
                                }
                              >
                                <span>
                                  {group.groupLabel}
                                  {!group.enabled && (
                                    <span className="sw-crm-today-muted">（已停用）</span>
                                  )}
                                </span>
                                <span className="sw-crm-today-drill-metrics">
                                  <span>
                                    {group.validCount}/{group.totalCount}
                                  </span>
                                  <span className="sw-crm-today-muted">
                                    {formatPercentRate(group.validRate)}
                                  </span>
                                </span>
                              </button>

                              {isOpen && (
                                <div className="sw-crm-today-subchannels">
                                  {group.items.map(ch => (
                                    <div key={ch.code} className="sw-crm-today-subchannel-row">
                                      <span>
                                        {ch.label}
                                        {!ch.enabled && (
                                          <span className="sw-crm-today-muted">（已停用）</span>
                                        )}
                                      </span>
                                      <span className="sw-crm-today-subchannel-links">
                                        <button
                                          type="button"
                                          className="sw-crm-today-link-btn"
                                          aria-label={`查看${ch.label}有效线索`}
                                          onClick={() =>
                                            navigate(
                                              buildLeadAnalyticsPath({
                                                view: data.view,
                                                windowDays: data.windowDays,
                                                windowFrom: data.windowFrom,
                                                windowTo: data.windowTo,
                                                source: ch.code,
                                                cohort: 'valid',
                                              }),
                                            )
                                          }
                                        >
                                          有效 {ch.validCount}
                                        </button>
                                        <span className="sw-crm-today-muted">/</span>
                                        <button
                                          type="button"
                                          className="sw-crm-today-link-btn"
                                          aria-label={`查看${ch.label}全部线索`}
                                          onClick={() =>
                                            navigate(
                                              buildLeadAnalyticsPath({
                                                view: data.view,
                                                windowDays: data.windowDays,
                                                windowFrom: data.windowFrom,
                                                windowTo: data.windowTo,
                                                source: ch.code,
                                                cohort: 'all',
                                              }),
                                            )
                                          }
                                        >
                                          合计 {ch.totalCount}
                                        </button>
                                        <span className="sw-crm-today-muted sw-crm-today-num">
                                          ({formatPercentRate(ch.validRate)})
                                        </span>
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        </>
      ) : null}
    </WorkbenchPage>
  );
}

export default TodayFocusPage;
