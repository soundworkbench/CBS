import { CollectionView, StatusPill, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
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
  DELIVERY_MODES,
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
  formatCollabTime,
  pillStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
  selectInputStyle,
  statusDotStyle,
} from './collabStyles';

const LEVEL_TONE: Record<EscalationLevel, 'warn' | 'danger' | 'info'> = {
  L1_soon: 'info',
  L2_overdue: 'warn',
  L3_manager: 'danger',
};

const DELIVERY_TONE: Record<DeliveryMode, 'quiet' | 'ok' | 'warn' | 'info'> = {
  dry_run: 'quiet',
  allowlist_sent: 'info',
  blocked_non_allowlist: 'warn',
  live_sent: 'ok',
};

export interface EscalationCenterPanelProps {
  apiClient?: APIClientLike | null;
  initialData?: EscalationLogsListResponse | null;
  onLoadLogs?: (params?: Partial<EscalationLogsListRequest>) => Promise<EscalationLogsListResponse>;
  onRunScan?: (input?: Partial<EscalationScanRequest>) => Promise<EscalationScanSummary>;
}

function displayRoles(text: string) {
  return text.replace(/\brd_builder\b/g, '系统管理员').replace(/\badmin\b/g, '平台管理员')
    .replace(/\bplm_admin\b/g, 'PLM 管理员').replace(/\bdoc_control\b/g, '文控管理员');
}

const deliveryLabels: Record<DeliveryMode, string> = {
  dry_run: '仅预览，未发送',
  allowlist_sent: '已发送给指定人员',
  blocked_non_allowlist: '非白名单已阻断',
  live_sent: '已正式发送',
};

function policyLabel(policy: FeishuGuardPolicySnapshot) {
  if (!policy.liveEnabled) return '通宵防打扰保护开启，仅预览，不发送通知';
  if (policy.allowAll) return '已开启全员通知';
  if (!policy.allowlistCount) return '尚未指定接收人，仅预览，不发送通知';
  return `仅向指定的 ${policy.allowlistCount} 个接收对象发送通知`;
}

const DEFAULT_POLICY: FeishuGuardPolicySnapshot = {
  liveEnabled: false,
  allowAll: false,
  allowlistCount: 0,
  safeDefaultActive: true,
  modeLabel: '仅预览，不发送通知',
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
        text: errorText(err, '加载催办记录失败'),
      });
    } finally {
      setLoading(false);
    }
  }, [onLoadLogs]);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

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
          text: `${dryRun ? '催办预览' : '催办检查'}完成（${summary.runDate}）：找到 ${summary.candidatesFound} 项，新增催办记录 ${summary.createdLogs} 条，同日去重跳过 ${summary.skippedDuplicateCount} 条。`,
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

  const expandedLog = useMemo(
    () => (expandedLogId === null ? null : visibleLogs.find((item) => item.id === expandedLogId) ?? null),
    [expandedLogId, visibleLogs],
  );

  const columns = useMemo<readonly CollectionColumnOption<EscalationLogRecord>[]>(() => [
    {
      key: 'createdAt',
      label: '时间',
      width: 152,
      minWidth: 140,
      filter: true,
      filterValueGetter: (log) => formatCollabTime(log.createdAt),
      render: (log) => (
        <span
          data-testid={`escalation-log-row-${log.id}`}
          style={{ whiteSpace: 'nowrap', color: COLLAB_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}
        >
          {formatCollabTime(log.createdAt)}
        </span>
      ),
    },
    {
      key: 'entity',
      label: '对象',
      primary: true,
      minWidth: 180,
      filter: true,
      filterValueGetter: (log) =>
        `${COLLAB_ENTITY_LABELS[log.entityType] ?? '其他事项'} ${log.entityId} ${typeof log.payload?.entityTitle === 'string' ? log.payload.entityTitle : ''}`,
      render: (log) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {COLLAB_ENTITY_LABELS[log.entityType] ?? '其他事项'} · {log.entityId}
          </div>
          {typeof log.payload?.entityTitle === 'string' ? (
            <div style={{ fontSize: 12, color: COLLAB_TOKENS.textSecondary }}>{log.payload.entityTitle}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'escalationLevel',
      label: '升级级别',
      width: 120,
      minWidth: 108,
      filter: true,
      filterValueGetter: (log) => ESCALATION_LEVEL_LABELS[log.escalationLevel],
      render: (log) => (
        <StatusPill tone={LEVEL_TONE[log.escalationLevel]}>
          {ESCALATION_LEVEL_LABELS[log.escalationLevel]}
        </StatusPill>
      ),
    },
    {
      key: 'recipientName',
      label: '通知角色',
      width: 140,
      minWidth: 120,
      filter: true,
      filterValueGetter: (log) => displayRoles(log.recipientName),
      render: (log) => displayRoles(log.recipientName),
    },
    {
      key: 'deliveryMode',
      label: '安全投递状态',
      width: 152,
      minWidth: 136,
      filter: true,
      filterValueGetter: (log) => deliveryLabels[log.deliveryMode],
      render: (log) => (
        <StatusPill tone={DELIVERY_TONE[log.deliveryMode]}>
          {deliveryLabels[log.deliveryMode]}
        </StatusPill>
      ),
    },
    {
      key: 'actions',
      label: '操作',
      width: 156,
      minWidth: 144,
      render: (log) => {
        const isExpanded = expandedLogId === log.id;
        return (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <a
              href={log.deepLink}
              target="_blank"
              rel="noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: COLLAB_TOKENS.brand, textDecoration: 'none', fontSize: 12 }}
            >
              <span>直达</span>
              <ExternalLink size={11.5} />
            </a>
            <button
              type="button"
              data-testid={`escalation-preview-toggle-${log.id}`}
              onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
              style={{ ...secondaryBtnStyle(false), height: 24, padding: '0 7px', fontSize: 12 }}
            >
              <span>卡片预览</span>
              {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </div>
        );
      },
    },
  ], [expandedLogId]);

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
            <span>{policyLabel(policy)}</span>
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
            <span>{scanning ? '检查中…' : '预览催办（不发送）'}</span>
          </button>

          <button
            type="button"
            data-testid="escalation-controlled-run-btn"
            disabled={scanning}
            onClick={() => void handleRunScan(false)}
            style={{ ...secondaryBtnStyle(scanning), height: 32, padding: '0 12px', fontSize: 12.5 }}
          >
            <BellRing size={13} strokeWidth={1.8} />
            <span>按当前设置检查并催办</span>
          </button>

          <button
            type="button"
            data-testid="escalation-refresh-btn"
            disabled={loading}
            onClick={() => void loadLogs()}
            style={{ ...secondaryBtnStyle(loading), height: 32 }}
          >
            <RefreshCw size={13} strokeWidth={1.8} />
            <span>刷新记录</span>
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
          <span>符合条件：<strong>{lastSummary.candidatesFound}</strong></span>
          <span>新增记录：<strong>{lastSummary.createdLogs}</strong></span>
          <span>同日去重跳过：<strong>{lastSummary.skippedDuplicateCount}</strong></span>
          <span>仅预览：<strong>{lastSummary.deliveryBreakdown.dry_run}</strong></span>
          <span>向指定人员发送：<strong>{lastSummary.deliveryBreakdown.allowlist_sent}</strong></span>
          <span>不在接收范围：<strong>{lastSummary.deliveryBreakdown.blocked_non_allowlist}</strong></span>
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
              ...DELIVERY_MODES.map((value) => ({ value, label: deliveryLabels[value] })),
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

      <div data-testid="escalation-logs-table">
        <CollectionView<EscalationLogRecord>
          label="超期催办记录列表"
          items={visibleLogs}
          columns={columns}
          getItemId={(log) => String(log.id)}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable
          loading={loading}
          emptyTitle="暂无符合条件的催办记录，可点击上方「预览催办」查看待催办事项。"
        />
      </div>

      {expandedLog ? (
        <div
          data-testid={`escalation-card-preview-${expandedLog.id}`}
          style={{
            margin: 0,
            padding: 10,
            border: COLLAB_BORDER,
            borderRadius: 6,
            background: COLLAB_TOKENS.surfaceMuted,
            fontSize: 12,
            overflowX: 'auto',
            whiteSpace: 'pre-wrap',
          }}
        >
          <strong>{ESCALATION_LEVEL_LABELS[expandedLog.escalationLevel]} · {COLLAB_ENTITY_LABELS[expandedLog.entityType]} {expandedLog.entityId}</strong>
          {typeof expandedLog.payload?.entityTitle === 'string' && <div>{expandedLog.payload.entityTitle}</div>}
          {typeof expandedLog.payload?.dueDate === 'string' && <div>计划日期：{expandedLog.payload.dueDate}</div>}
          {typeof expandedLog.payload?.overdueDays === 'number' && (
            <div>{expandedLog.payload.overdueDays > 0 ? `已逾期 ${expandedLog.payload.overdueDays} 天`
              : expandedLog.payload.overdueDays === 0 ? '今日到期' : `还有 ${-expandedLog.payload.overdueDays} 天到期`}</div>
          )}
          <div>通知对象：{displayRoles(expandedLog.recipientName)} · {deliveryLabels[expandedLog.deliveryMode]}</div>
        </div>
      ) : null}
    </section>
  );
}
