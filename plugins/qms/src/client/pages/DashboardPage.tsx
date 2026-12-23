import React, { useCallback, useEffect, useState, type ComponentType } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ClipboardCheck,
  Clock,
  GitBranch,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  Button,
  EntityLink,
  StatusPill,
  WorkbenchDataCard,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchLoading,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchStatCard,
  WorkbenchStatGrid,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import {
  DEFAULT_QMS_ROLE_LABEL,
  EMPTY_QMS_CAPABILITIES,
  type QmsCapabilities,
} from '../../shared/capabilities';
import { QMS_ROUTES } from '../../shared/shell-domain';
import {
  QMS_CAPA_STATUS_LABELS,
  QMS_ECN_STATUS_LABELS,
  type QmsDashboardSummary,
  type QmsEcnStatus,
  type QmsInspectionAnalytics,
} from '../../shared/types';
import { fetchQmsDashboardSummary } from '../api';
import type { DashboardAnalyticsPanelProps } from './DashboardAnalyticsPanel';
import type { DashboardProofsApi, DashboardProofsPanelProps } from './DashboardProofsPanel';

export interface QmsPageProps {
  readonly roleLabel?: string;
  readonly capabilities?: QmsCapabilities;
}

export interface DashboardPageProps extends QmsPageProps {
  readonly summaryFetcher?: (signal?: AbortSignal) => Promise<QmsDashboardSummary>;
  readonly analyticsFetcher?: (signal?: AbortSignal) => Promise<QmsInspectionAnalytics>;
  readonly proofsApi?: Partial<DashboardProofsApi>;
  readonly AnalyticsPanel?: ComponentType<DashboardAnalyticsPanelProps>;
  readonly ProofsPanel?: ComponentType<DashboardProofsPanelProps>;
  readonly onNavigate?: (path: string) => void;
}

type DashboardTabKey = 'overview' | 'analytics' | 'proofs';

const DASHBOARD_TABS: readonly { key: DashboardTabKey; label: string }[] = [
  { key: 'overview', label: '态势总览' },
  { key: 'analytics', label: '良率柏拉图' },
  { key: 'proofs', label: '裁决凭证' },
];

function ecnTone(status: QmsEcnStatus): 'ok' | 'warn' | 'info' | 'neutral' {
  if (status === 'released') return 'ok';
  if (status === 'reviewing') return 'warn';
  if (status === 'draft') return 'info';
  return 'neutral';
}

export function DashboardPage({
  roleLabel = DEFAULT_QMS_ROLE_LABEL,
  capabilities: _capabilities = EMPTY_QMS_CAPABILITIES,
  summaryFetcher = fetchQmsDashboardSummary,
  analyticsFetcher,
  proofsApi,
  AnalyticsPanel,
  ProofsPanel,
  onNavigate,
}: DashboardPageProps) {
  const [activeTab, setActiveTab] = useState<DashboardTabKey>('overview');
  const [summary, setSummary] = useState<QmsDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const data = await summaryFetcher(signal);
        if (!signal?.aborted) {
          setSummary(data);
        }
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : '质量总览数据加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [summaryFetcher],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadSummary(controller.signal);
    return () => controller.abort();
  }, [loadSummary]);

  const navigateTo = (path: string, event?: React.MouseEvent) => {
    if (onNavigate) {
      event?.preventDefault();
      onNavigate(path);
      return;
    }
    if (!event && typeof window !== 'undefined') {
      window.location.assign(path);
    }
  };

  return (
    <WorkbenchPage as="main">
      <WorkbenchPageHeader
        title="质量总览"
        description="实时聚合不合格品（NCR）、防爆安全件红灯、8D/CAPA、供应改善（SCAR）、检验良率柏拉图与不可变裁决凭证"
        badge={<StatusPill tone="ok">实时聚合</StatusPill>}
        primaryAction={
          activeTab === 'overview' ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadSummary()}
              disabled={loading}
            >
              <RefreshCw size={14} aria-hidden />
              刷新态势
            </Button>
          ) : undefined
        }
      />

      <WorkbenchTabs
        label="质量总览视图切换"
        items={DASHBOARD_TABS}
        value={activeTab}
        onChange={(nextKey) => setActiveTab(nextKey as DashboardTabKey)}
      />

      {activeTab === 'analytics' ? (
        AnalyticsPanel ? (
          <AnalyticsPanel analyticsFetcher={analyticsFetcher} />
        ) : (
          <WorkbenchEmpty message="良率分析模块未挂载" />
        )
      ) : activeTab === 'proofs' ? (
        ProofsPanel ? (
          <ProofsPanel api={proofsApi} />
        ) : (
          <WorkbenchEmpty message="裁决凭证模块未挂载" />
        )
      ) : loading && !summary ? (
        <WorkbenchLoading message="正在汇总实时质量指标…" />
      ) : error && !summary ? (
        <WorkbenchError
          message={error}
          retryLabel="重新加载"
          onRetry={() => void loadSummary()}
        />
      ) : (
        <>
          <WorkbenchStatGrid>
            <WorkbenchStatCard
              label="在途不合格品 (NCR)"
              value={summary?.openNcrCount ?? 0}
              icon={AlertTriangle}
              description={`累计登记 ${summary?.totalNcrCount ?? 0} 单`}
              onClick={() => navigateTo(QMS_ROUTES.ncr)}
            />
            <WorkbenchStatCard
              label="防爆安全件红灯"
              value={summary?.explosionProofRedCount ?? 0}
              icon={ShieldAlert}
              description="涉及防爆关键件的在途 NCR（禁普通特采）"
              onClick={() => navigateTo(`${QMS_ROUTES.ncr}?explosionProof=1`)}
            />
            <WorkbenchStatCard
              label="在途 8D / CAPA"
              value={summary?.openCapaCount ?? 0}
              icon={ClipboardCheck}
              description={`累计发起 ${summary?.totalCapaCount ?? 0} 单`}
              onClick={() => navigateTo(QMS_ROUTES.capa)}
            />
            <WorkbenchStatCard
              label="待 ECN 解锁 CAPA"
              value={summary?.pendingEcnCapaCount ?? 0}
              icon={GitBranch}
              description="需 PLM 工程变更发布后方可结案"
              onClick={() => navigateTo(`${QMS_ROUTES.capa}?pendingEcn=1`)}
            />
            <WorkbenchStatCard
              label="在途供应改善 (SCAR)"
              value={summary?.openScarCount ?? 0}
              icon={PackageCheck}
              description={`累计发起 ${summary?.totalScarCount ?? 0} 单`}
              onClick={() => navigateTo(QMS_ROUTES.scar)}
            />
            <WorkbenchStatCard
              label="超期供应改善 (SCAR)"
              value={summary?.overdueScarCount ?? 0}
              icon={Clock}
              description="已超整改截止时间的在途 SCAR"
              onClick={() => navigateTo(`${QMS_ROUTES.scar}?overdue=1`)}
            />
            <WorkbenchStatCard
              label="待签收培训任务"
              value={summary?.pendingTrainingCount ?? 0}
              icon={BookOpen}
              description={
                summary?.trainingCompletionRate !== null && summary?.trainingCompletionRate !== undefined
                  ? `全员签收完成率 ${summary.trainingCompletionRate}%`
                  : '当前暂无培训签收任务'
              }
              onClick={() => navigateTo(QMS_ROUTES.training)}
            />
          </WorkbenchStatGrid>

          <div className="qms-dashboard-grid">
            <WorkbenchDataCard
              title="高优风险预警"
              footerSummary={
                <div className="qms-skeleton-meta">
                  <span>当前身份：{roleLabel}</span>
                  <span>数据严格来自实时业务台账</span>
                </div>
              }
            >
              {summary && summary.highPriorityAlerts.length > 0 ? (
                <div className="qms-alert-list" data-testid="qms-dashboard-alerts">
                  {summary.highPriorityAlerts.map((alert) => (
                    <div key={alert.id} className="qms-alert-item">
                      <div className="qms-alert-main">
                        <div className="qms-inline-row">
                          <EntityLink
                            href={alert.path}
                            onClick={(event) => navigateTo(alert.path, event)}
                          >
                            <span className="qms-code-mono">{alert.code}</span>
                          </EntityLink>
                          <StatusPill tone={alert.severity}>
                            {alert.entityType === 'scar'
                              ? 'SCAR 超期'
                              : alert.severity === 'danger'
                                ? '防爆红灯'
                                : 'ECN 门控'}
                          </StatusPill>
                        </div>
                        <div>{alert.title}</div>
                        <div className="qms-muted-text">
                          物料 {alert.partCode || '未填写'} · {alert.reason}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <WorkbenchEmpty message="当前无防爆红灯或 ECN 阻断类高优预警" />
              )}
            </WorkbenchDataCard>

            <WorkbenchDataCard
              title="跨台 PLM ECN 门控脉冲"
              footerSummary={
                <div className="qms-skeleton-meta">
                  <span>需工程变更的在途 CAPA 将在 ECN 发布后自动解锁结案</span>
                </div>
              }
            >
              {summary && summary.ecnGatePulses.length > 0 ? (
                <div className="qms-pulse-list" data-testid="qms-dashboard-ecn-pulses">
                  {summary.ecnGatePulses.map((pulse) => {
                    const href = `${QMS_ROUTES.capa}?detail=${pulse.capaId}`;
                    return (
                      <div key={pulse.capaId} className="qms-pulse-item">
                        <div className="qms-pulse-main">
                          <div className="qms-inline-row">
                            <EntityLink
                              href={href}
                              onClick={(event) => navigateTo(href, event)}
                            >
                              <span className="qms-code-mono">{pulse.capaCode}</span>
                            </EntityLink>
                            <StatusPill tone={ecnTone(pulse.linkedEcnStatus)}>
                              ECN {QMS_ECN_STATUS_LABELS[pulse.linkedEcnStatus]}
                            </StatusPill>
                          </div>
                          <div>{pulse.title}</div>
                          <div className="qms-muted-text">
                            关联 ECN：{pulse.linkedEcnCode || '待分配'} · CAPA 状态：
                            {QMS_CAPA_STATUS_LABELS[pulse.status]}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <WorkbenchEmpty message="当前没有关联 PLM ECN 的在途 CAPA 记录" />
              )}
            </WorkbenchDataCard>
          </div>
        </>
      )}
    </WorkbenchPage>
  );
}

export default DashboardPage;
