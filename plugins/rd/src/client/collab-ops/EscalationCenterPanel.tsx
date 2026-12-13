import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  BellRing,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  COLLAB_ENTITY_LABELS,
  DELIVERY_MODE_LABELS,
  ESCALATION_LEVEL_LABELS,
  type DeliveryMode,
  type EscalationEntityType,
  type EscalationLevel,
  type EscalationLogRecord,
  type EscalationLogsListRequest,
  type EscalationLogsListResponse,
  type EscalationScanRequest,
  type EscalationScanSummary,
  type FeishuGuardPolicySnapshot,
} from '../../shared/collab-ops/index';
import {
  fetchEscalationLogsApi,
  runEscalationScanApi,
  useCollabOpsAuth,
} from './collabOpsApi';
import {
  cardContainerStyle,
  COLLAB_BORDER,
  COLLAB_TOKENS,
  deliveryToneColor,
  formatCollabTime,
  levelToneColor,
  pillStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
  selectInputStyle,
  statusDotStyle,
} from './collabStyles';

export interface EscalationCenterPanelProps {
  apiClient?: APIClientLike | null;
  initialData?: EscalationLogsListResponse | null;
  onLoadLogs?: (params?: Partial<EscalationLogsListRequest>) => Promise<EscalationLogsListResponse>;
  onRunScan?: (input?: Partial<EscalationScanRequest>) => Promise<EscalationScanSummary>;
}

const DEFAULT_POLICY: FeishuGuardPolicySnapshot = {
  liveEnabled: false,
  allowAll: false,
  allowlistCount: 0,
  safeDefaultActive: true,
  modeLabel: '通宵防打扰保护开启 · 默认干跑预演 (LIVE=false)',
};

export function EscalationCenterPanel({
  apiClient,
  initialData = null,
  onLoadLogs,
  onRunScan,
}: EscalationCenterPanelProps) {
  useCollabOpsAuth(apiClient);

  const [logs, setLogs] = useState<EscalationLogRecord[]>(initialData?.items ?? []);
  const [policy, setPolicy] = useState<FeishuGuardPolicySnapshot>(
    initialData?.policySnapshot ?? DEFAULT_POLICY,
  );
  const [levelFilter, setLevelFilter] = useState<'ALL' | EscalationLevel>('ALL');
  const [modeFilter, setModeFilter] = useState<'ALL' | DeliveryMode>('ALL');
  const [entityFilter, setEntityFilter] = useState<'ALL' | EscalationEntityType>('ALL');
  const [loading, setLoading] = useState<boolean>(initialData === null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [lastSummary, setLastSummary] = useState<EscalationScanSummary | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'success' | 'danger'; text: string } | null>(
    null,
  );

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const loader = onLoadLogs ?? fetchEscalationLogsApi;
      const res = await loader({ page: 1, pageSize: 100 });
      setLogs(res.items);
      setPolicy(res.policySnapshot);
    } catch (err) {
      setFeedback({
        tone: 'danger',
        text: errorText(err, '加载催办审计留痕失败'),
      });
    } finally {
      setLoading(false);
    }
  }, [onLoadLogs]);

  useEffect(() => {
    if (initialData !== null) return;
    void loadLogs();
  }, [initialData, loadLogs]);

  const handleRunScan = useCallback(
    async (dryRun: boolean) => {
      if (scanning) return;
      setScanning(true);
      setFeedback(null);
      try {
        const runner = onRunScan ?? runEscalationScanApi;
        const summary = await runner({ dryRun });
        setLastSummary(summary);
        setPolicy(summary.policySnapshot);
        setFeedback({
          tone: 'success',
          text: `${dryRun ? '干跑预演' : '受控扫描'}完成（${summary.runDate}）：命中 ${summary.candidatesFound} 项，新建审计留痕 ${summary.createdLogs} 条，同日去重跳过 ${summary.skippedDuplicateCount} 条。`,
        });
        await loadLogs();
      } catch (err) {
        setFeedback({
          tone: 'danger',
          text: errorText(err, '执行超期催办扫描失败'),
        });
      } finally {
        setScanning(false);
      }
    },
    [loadLogs, onRunScan, scanning],
  );

  const visibleLogs = useMemo(() => {
    return logs.filter((item) => {
      if (levelFilter !== 'ALL' && item.escalationLevel !== levelFilter) return false;
      if (modeFilter !== 'ALL' && item.deliveryMode !== modeFilter) return false;
      if (entityFilter !== 'ALL' && item.entityType !== entityFilter) return false;
      return true;
    });
  }, [entityFilter, levelFilter, logs, modeFilter]);

  return (
    <section
      aria-label="超期自动升级催办控制台"
      data-testid="escalation-center-panel"
      style={{ ...cardContainerStyle, padding: 16 }}
    >
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 14 }}>
            <BellRing size={16} strokeWidth={1.8} color={COLLAB_TOKENS.brand} />
            <span>超期与临期自动升级催办中心</span>
          </div>
          <div
            data-testid="guard-policy-banner"
            style={{ ...pillStyle, color: COLLAB_TOKENS.textSecondary, width: 'fit-content', padding: '3px 9px', fontSize: 12 }}
          >
            <ShieldCheck size={13.5} strokeWidth={1.8} color={policy.safeDefaultActive ? COLLAB_TOKENS.success : COLLAB_TOKENS.info} />
            <span>{policy.modeLabel}</span>
          </div>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="escalation-dryrun-btn"
            disabled={scanning}
            onClick={() => void handleRunScan(true)}
            style={primaryBtnStyle(scanning)}
          >
            <Play size={13} strokeWidth={1.8} />
            <span>{scanning ? '扫描预演中…' : '干跑预演扫描 (默认安全)'}</span>
          </button>

          <button
            type="button"
            data-testid="escalation-controlled-run-btn"
            disabled={scanning}
            onClick={() => void handleRunScan(false)}
            style={{ ...secondaryBtnStyle(scanning), height: 32, padding: '0 12px', fontSize: 12.5 }}
          >
            <BellRing size={13} strokeWidth={1.8} />
            <span>受控白名单扫描</span>
          </button>

          <button
            type="button"
            data-testid="escalation-refresh-btn"
            disabled={loading}
            onClick={() => void loadLogs()}
            style={{ ...secondaryBtnStyle(loading), height: 32 }}
          >
            <RefreshCw size={13} strokeWidth={1.8} />
            <span>刷新留痕</span>
          </button>
        </div>
      </header>

      {lastSummary ? (
        <div
          data-testid="escalation-scan-summary"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            padding: '8px 12px',
            border: COLLAB_BORDER,
            borderRadius: 8,
            background: COLLAB_TOKENS.surfaceMuted,
            fontSize: 12,
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span>扫描日期：<strong>{lastSummary.runDate}</strong></span>
          <span>命中对象：<strong>{lastSummary.candidatesFound}</strong></span>
          <span>新建留痕：<strong>{lastSummary.createdLogs}</strong></span>
          <span>同日去重跳过：<strong>{lastSummary.skippedDuplicateCount}</strong></span>
          <span>干跑预演：<strong>{lastSummary.deliveryBreakdown.dry_run}</strong></span>
          <span>白名单直达：<strong>{lastSummary.deliveryBreakdown.allowlist_sent}</strong></span>
          <span>非白名单阻断：<strong>{lastSummary.deliveryBreakdown.blocked_non_allowlist}</strong></span>
        </div>
      ) : null}

      {feedback ? (
        <div
          role={feedback.tone === 'danger' ? 'alert' : 'status'}
          data-testid="escalation-feedback"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 11px',
            border: COLLAB_BORDER,
            borderRadius: 7,
            background: COLLAB_TOKENS.surfaceMuted,
            color: feedback.tone === 'danger' ? COLLAB_TOKENS.danger : COLLAB_TOKENS.textPrimary,
            fontSize: 12,
          }}
        >
          <span
            aria-hidden="true"
            style={statusDotStyle(
              feedback.tone === 'danger'
                ? COLLAB_TOKENS.danger
                : feedback.tone === 'success'
                  ? COLLAB_TOKENS.success
                  : COLLAB_TOKENS.info,
            )}
          />
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(['ALL', 'L1_soon', 'L2_overdue', 'L3_manager'] as const).map((lvl) => {
            const active = levelFilter === lvl;
            return (
              <button
                key={lvl}
                type="button"
                data-testid={`filter-level-${lvl}`}
                onClick={() => setLevelFilter(lvl)}
                style={{
                  height: 28,
                  padding: '0 10px',
                  border: active ? `1px solid ${COLLAB_TOKENS.brand}` : COLLAB_BORDER,
                  borderRadius: 999,
                  background: active ? COLLAB_TOKENS.brand : COLLAB_TOKENS.surface,
                  color: active ? 'var(--primary-foreground)' : COLLAB_TOKENS.textSecondary,
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                {lvl === 'ALL' ? '全部级别' : ESCALATION_LEVEL_LABELS[lvl]}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <RdSelect
            aria-label="按投递模式筛选"
            data-testid="filter-delivery-mode"
            value={modeFilter}
            onValueChange={(nextValue) => setModeFilter(nextValue as 'ALL' | DeliveryMode)}
            style={selectInputStyle}
            options={[
              { value: 'ALL', label: '全部投递模式' },
              { value: 'dry_run', label: '干跑预演 (dry_run)' },
              { value: 'allowlist_sent', label: '白名单直达' },
              { value: 'blocked_non_allowlist', label: '非白名单阻断' },
              { value: 'live_sent', label: '全量直达' },
            ]}
          />

          <RdSelect
            aria-label="按对象类型筛选"
            data-testid="filter-entity-type"
            value={entityFilter}
            onValueChange={(nextValue) => setEntityFilter(nextValue as 'ALL' | EscalationEntityType)}
            style={selectInputStyle}
            options={[
              { value: 'ALL', label: '全部对象类型' },
              { value: 'task', label: '研发任务' },
              { value: 'issue', label: '缺陷/问题' },
              { value: 'review_node', label: '阶段评审节点' },
              { value: 'compliance_cert', label: '合规认证证书' },
              { value: 'project', label: '研发项目' },
            ]}
          />
        </div>
      </div>

      <div style={{ overflowX: 'auto', border: COLLAB_BORDER, borderRadius: 8 }}>
        <table data-testid="escalation-logs-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, textAlign: 'left' }}>
          <thead>
            <tr style={{ background: COLLAB_TOKENS.surfaceMuted, borderBottom: COLLAB_BORDER }}>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>时间</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>对象</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>升级级别</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>通知角色</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>安全投递状态</th>
              <th style={{ padding: '8px 10px', fontWeight: 600 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: 14, color: COLLAB_TOKENS.textSecondary }}>正在加载催办留痕记录…</td>
              </tr>
            ) : visibleLogs.length === 0 ? (
              <tr>
                <td colSpan={6} data-testid="escalation-logs-empty" style={{ padding: 16, textAlign: 'center', color: COLLAB_TOKENS.textSecondary }}>
                  暂无符合条件的催办留痕记录，可点击上方「干跑预演扫描」生成安全预览。
                </td>
              </tr>
            ) : (
              visibleLogs.map((log) => {
                const isExpanded = expandedLogId === log.id;
                return (
                  <React.Fragment key={log.id}>
                    <tr data-testid={`escalation-log-row-${log.id}`} style={{ borderBottom: COLLAB_BORDER }}>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', color: COLLAB_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}>
                        {formatCollabTime(log.createdAt)}
                      </td>
                      <td style={{ padding: '8px 10px' }}>
                        <div style={{ fontWeight: 500 }}>
                          {COLLAB_ENTITY_LABELS[log.entityType] ?? log.entityType} · {log.entityId}
                        </div>
                        <div style={{ fontSize: 11, color: COLLAB_TOKENS.textSecondary }}>{log.dedupeKey}</div>
                      </td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                        <span style={pillStyle}>
                          <span aria-hidden="true" style={statusDotStyle(levelToneColor(log.escalationLevel))} />
                          <span>{ESCALATION_LEVEL_LABELS[log.escalationLevel]}</span>
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px' }}>{log.recipientName}</td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                        <span style={{ ...pillStyle, background: COLLAB_TOKENS.surface }}>
                          <span aria-hidden="true" style={statusDotStyle(deliveryToneColor(log.deliveryMode))} />
                          <span>{DELIVERY_MODE_LABELS[log.deliveryMode]}</span>
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <a href={log.deepLink} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: COLLAB_TOKENS.brand, textDecoration: 'none', fontSize: 12 }}>
                            <span>直达</span>
                            <ExternalLink size={11.5} />
                          </a>
                          <button
                            type="button"
                            data-testid={`escalation-preview-toggle-${log.id}`}
                            onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                            style={{ ...secondaryBtnStyle(false), height: 24, padding: '0 7px', fontSize: 11.5 }}
                          >
                            <span>卡片预览</span>
                            {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isExpanded ? (
                      <tr style={{ background: COLLAB_TOKENS.surfaceMuted, borderBottom: COLLAB_BORDER }}>
                        <td colSpan={6} style={{ padding: '10px 12px' }}>
                          <pre
                            data-testid={`escalation-card-preview-${log.id}`}
                            style={{ margin: 0, padding: 10, border: COLLAB_BORDER, borderRadius: 6, background: COLLAB_TOKENS.surface, fontSize: 11.5, overflowX: 'auto', whiteSpace: 'pre-wrap' }}
                          >
                            {JSON.stringify(log.payload, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
