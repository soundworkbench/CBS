import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CollectionView,
  Input,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { ArrowRightLeft, CheckCircle2, Link2, RefreshCw, Search } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import {
  DEFECT_SOURCE_ORIGIN_LABELS,
  DEFECT_SYNC_STATUS_LABELS,
  UNIFIED_DEFECT_SEVERITIES,
  UNIFIED_DEFECT_SEVERITY_LABELS,
  UNIFIED_DEFECT_STATUSES,
  UNIFIED_DEFECT_STATUS_LABELS,
  type DefectSourceOrigin,
  type UnifiedDefectListFilter,
  type UnifiedDefectListResponse,
  type UnifiedDefectRecord,
  type UnifiedDefectSeverity,
  type UnifiedDefectStatus,
  type UnifiedDefectSyncInput,
  type UnifiedDefectSyncResponse,
} from '../../shared/defect-feishu/index';
import {
  fetchUnifiedDefects,
  syncUnifiedDefectApi,
  useDefectFeishuAuth,
} from './defectFeishuApi';
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_BOX,
  ERROR_BANNER,
  INPUT_STYLE,
  KPI_BOX,
  SEVERITY_DOT_COLOR,
  SUCCESS_BANNER,
} from './styles';

const LIST_ONLY_MODES: readonly ['list'] = ['list'];
const DEFECT_EXPORTABLE = { fileName: '统一缺陷台账.csv' } as const;
const getDefectRowId = (item: UnifiedDefectRecord) => item.unifiedCode;
const DEFECT_STATUS_TONE: Record<UnifiedDefectStatus, 'danger' | 'warn' | 'info' | 'ok'> = {
  open: 'danger',
  analyzing: 'warn',
  fixing: 'info',
  verifying: 'info',
  closed: 'ok',
};

export interface UnifiedDefectBoardProps {
  apiClient?: APIClientLike | null;
  projectId?: string;
  readOnly?: boolean;
  material?: string;
  initialData?: UnifiedDefectListResponse;
  onFetchDefects?: (filter: UnifiedDefectListFilter) => Promise<UnifiedDefectListResponse>;
  onSyncDefect?: (input: UnifiedDefectSyncInput) => Promise<UnifiedDefectSyncResponse>;
}

const NEXT_STATUS_MAP: Record<UnifiedDefectStatus, UnifiedDefectStatus | null> = {
  open: 'analyzing',
  analyzing: 'fixing',
  fixing: 'verifying',
  verifying: 'closed',
  closed: null,
};

export function UnifiedDefectBoard({
  apiClient,
  projectId,
  readOnly = false,
  material,
  initialData,
  onFetchDefects = fetchUnifiedDefects,
  onSyncDefect = syncUnifiedDefectApi,
}: UnifiedDefectBoardProps) {
  useDefectFeishuAuth(apiClient);

  const [data, setData] = useState<UnifiedDefectListResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [sourceOrigin, setSourceOrigin] = useState<'all' | DefectSourceOrigin>('all');
  const [severity, setSeverity] = useState<'ALL' | UnifiedDefectSeverity>('ALL');
  const [status, setStatus] = useState<'ALL' | UnifiedDefectStatus>('ALL');
  const [query, setQuery] = useState('');
  const [ecrDraftFor, setEcrDraftFor] = useState<string | null>(null);
  const [ecrNoInput, setEcrNoInput] = useState('');

  const loadData = useCallback(
    async (overrides?: Partial<UnifiedDefectListFilter>) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await onFetchDefects({
          sourceOrigin: overrides?.sourceOrigin ?? sourceOrigin,
          severity: overrides?.severity ?? severity,
          status: overrides?.status ?? status,
          projectId,
          material,
          q: overrides?.q ?? query,
        });
        setData(res);
      } catch (err) {
        setErrorMsg(errorText(err, '加载统一缺陷台账失败'));
      } finally {
        setLoading(false);
      }
    },
    [material, onFetchDefects, projectId, query, severity, sourceOrigin, status],
  );

  useEffect(() => {
    if (!initialData) void loadData();
  }, [initialData, loadData]);

  const runSync = async (
    code: string,
    payload: UnifiedDefectSyncInput,
    onDone: (res: UnifiedDefectSyncResponse) => string,
  ) => {
    if (readOnly) return;
    setBusyCode(code);
    setErrorMsg(null);
    setFeedbackMsg(null);
    try {
      const res = await onSyncDefect(payload);
      setFeedbackMsg(onDone(res));
      await loadData();
    } catch (err) {
      setErrorMsg(errorText(err, '统一缺陷同步操作失败'));
    } finally {
      setBusyCode(null);
    }
  };

  const items = data?.items ?? [];
  const originTabs = [
    { key: 'all' as const, label: `全部 (${(data?.countsByOrigin.ipd ?? 0) + (data?.countsByOrigin.plm_dvt ?? 0)})` },
    { key: 'ipd' as const, label: `IPD 问题 (${data?.countsByOrigin.ipd ?? 0})` },
    { key: 'plm_dvt' as const, label: `PLM DVT (${data?.countsByOrigin.plm_dvt ?? 0})` },
  ];

  const columns = useMemo<readonly CollectionColumnOption<UnifiedDefectRecord>[]>(() => {
    const base: CollectionColumnOption<UnifiedDefectRecord>[] = [
      {
        key: 'unifiedCode',
        label: '统一编号',
        primary: true,
        minWidth: 145,
        filter: 'text',
        filterValueGetter: (item) => item.unifiedCode,
        render: (item) => (
          <div data-testid={`defect-row-${item.unifiedCode}`} style={{ fontWeight: 600, fontFamily: 'monospace' }}>
            {item.unifiedCode}
          </div>
        ),
      },
      {
        key: 'sourceOrigin',
        label: '来源',
        width: 108,
        minWidth: 96,
        filter: 'text',
        filterValueGetter: (item) => DEFECT_SOURCE_ORIGIN_LABELS[item.sourceOrigin],
        render: (item) => (
          <StatusPill tone={item.sourceOrigin === 'ipd' ? 'info' : 'warn'}>
            {DEFECT_SOURCE_ORIGIN_LABELS[item.sourceOrigin]}
          </StatusPill>
        ),
      },
      {
        key: 'title',
        label: '严重度与缺陷现象',
        minWidth: 240,
        filter: 'text',
        filterValueGetter: (item) => `${item.severity} ${item.title} ${item.rootCause ?? ''}`.trim(),
        render: (item) => (
          <div style={{ maxWidth: 320 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                data-testid={`severity-dot-${item.unifiedCode}`}
                title={UNIFIED_DEFECT_SEVERITY_LABELS[item.severity]}
                style={{ width: 8, height: 8, borderRadius: 9999, background: SEVERITY_DOT_COLOR[item.severity], flexShrink: 0 }}
              />
              <span style={{ fontWeight: 600, fontSize: 12, color: 'var(--foreground)' }}>{item.severity}</span>
              <span style={{ fontWeight: 500 }}>{item.title}</span>
            </div>
            {item.rootCause && <div style={{ marginTop: 4, fontSize: 12, color: 'var(--muted-foreground)' }}>根因：{item.rootCause}</div>}
          </div>
        ),
      },
      {
        key: 'projectId',
        label: '所属项目',
        minWidth: 120,
        filter: 'text',
        filterValueGetter: (item) => formatProjectDisplayName(item.projectId),
        render: (item) => (
          <span className="rd-col-nowrap" style={{ fontSize: 12, color: 'var(--foreground)' }}>
            {formatProjectDisplayName(item.projectId)}
          </span>
        ),
      },
      {
        key: 'materialCode',
        label: '料号',
        minWidth: 130,
        filter: 'text',
        filterValueGetter: (item) => `${item.materialCode || ''} ${item.linkedEcrNo || ''} ${item.linkedEcnNo || ''}`.trim(),
        render: (item) => (
          <div>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{item.materialCode || '—'}</div>
            {(item.linkedEcrNo || item.linkedEcnNo) && (
              <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                {item.linkedEcrNo && <span style={{ fontSize: 12, padding: '1px 6px', borderRadius: 4, background: 'var(--muted)', color: 'var(--foreground)' }}>{item.linkedEcrNo}</span>}
                {item.linkedEcnNo && <span style={{ fontSize: 12, padding: '1px 6px', borderRadius: 4, background: 'var(--accent)', color: 'var(--primary)' }}>{item.linkedEcnNo}</span>}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'status',
        label: '状态与同步',
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (item) => `${UNIFIED_DEFECT_STATUS_LABELS[item.status]} ${DEFECT_SYNC_STATUS_LABELS[item.syncStatus]} ${item.ownerName || ''}`.trim(),
        render: (item) => (
          <div>
            <StatusPill tone={DEFECT_STATUS_TONE[item.status]}>
              {UNIFIED_DEFECT_STATUS_LABELS[item.status]}
            </StatusPill>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)', marginTop: 4 }}>
              {DEFECT_SYNC_STATUS_LABELS[item.syncStatus]} · {item.ownerName || '待指派'}
            </div>
          </div>
        ),
      },
    ];
    if (!readOnly) {
      base.push({
        key: 'actions',
        label: '快捷闭环操作',
        minWidth: 230,
        render: (item) => {
          const nextStatus = NEXT_STATUS_MAP[item.status];
          const isBusy = busyCode === item.unifiedCode;
          return (
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {item.ipdIssueId != null && item.plmDefectId == null && (
                  <button
                    type="button"
                    data-testid={`upgrade-plm-btn-${item.unifiedCode}`}
                    style={BTN_PRIMARY}
                    disabled={isBusy}
                    onClick={() =>
                      void runSync(
                        item.unifiedCode,
                        { operation: 'upgrade_to_plm_dvt', ipdIssueId: item.ipdIssueId!, material: item.materialCode || undefined },
                        (res) => `已升级为 PLM DVT 缺陷 ${res.defect.plmIssueNo ?? ''}（统一编号 ${res.defect.unifiedCode}）`,
                      )
                    }
                  >
                    <ArrowRightLeft size={12} />
                    升为 DVT 缺陷
                  </button>
                )}
                {item.plmDefectId != null && item.ipdIssueId == null && (
                  <button
                    type="button"
                    data-testid={`bridge-ipd-btn-${item.unifiedCode}`}
                    style={BTN_SECONDARY}
                    disabled={isBusy}
                    onClick={() =>
                      void runSync(
                        item.unifiedCode,
                        { operation: 'bridge_to_ipd', plmDefectId: item.plmDefectId!, projectId: item.projectId || undefined },
                        (res) => `已同步建立 IPD 问题 ${res.defect.ipdIssueCode ?? ''}（统一编号 ${res.defect.unifiedCode}）`,
                      )
                    }
                  >
                    <ArrowRightLeft size={12} />
                    同步至 IPD
                  </button>
                )}
                {nextStatus && (
                  <button
                    type="button"
                    data-testid={`advance-status-btn-${item.unifiedCode}`}
                    style={BTN_SECONDARY}
                    disabled={isBusy}
                    onClick={() =>
                      void runSync(
                        item.unifiedCode,
                        {
                          operation: 'advance_status',
                          ipdIssueId: item.ipdIssueId ?? undefined,
                          plmDefectId: item.plmDefectId ?? undefined,
                          targetStatus: nextStatus,
                          rootCause: item.rootCause || undefined,
                        },
                        (res) => `缺陷 ${res.defect.unifiedCode} 已统一推进至「${UNIFIED_DEFECT_STATUS_LABELS[nextStatus]}」`,
                      )
                    }
                  >
                    推进至{UNIFIED_DEFECT_STATUS_LABELS[nextStatus]}
                  </button>
                )}
                {!item.linkedEcrNo && (
                  <button
                    type="button"
                    data-testid={`open-ecr-link-${item.unifiedCode}`}
                    style={BTN_SECONDARY}
                    disabled={isBusy}
                    onClick={() => {
                      setEcrDraftFor(ecrDraftFor === item.unifiedCode ? null : item.unifiedCode);
                      setEcrNoInput('');
                    }}
                  >
                    <Link2 size={12} />
                    关联 ECR
                  </button>
                )}
              </div>

              {ecrDraftFor === item.unifiedCode && (
                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                  <Input
                    type="text"
                    data-testid={`ecr-input-${item.unifiedCode}`}
                    placeholder="输入 ECR-2026-001"
                    value={ecrNoInput}
                    onChange={(e) => setEcrNoInput(e.target.value)}
                    style={{ height: 28, width: 150 }}
                  />
                  <button
                    type="button"
                    data-testid={`ecr-submit-${item.unifiedCode}`}
                    style={BTN_PRIMARY}
                    disabled={isBusy || !ecrNoInput.trim()}
                    onClick={() => {
                      const ecrNo = ecrNoInput.trim();
                      if (!ecrNo) return;
                      setEcrDraftFor(null);
                      setEcrNoInput('');
                      void runSync(
                        item.unifiedCode,
                        {
                          operation: 'link_ecr',
                          ipdIssueId: item.ipdIssueId ?? undefined,
                          plmDefectId: item.plmDefectId ?? undefined,
                          ecrNo,
                        },
                        (res) => `缺陷 ${res.defect.unifiedCode} 已双侧关联 ${ecrNo}`,
                      );
                    }}
                  >
                    确认关联
                  </button>
                </div>
              )}
            </div>
          );
        },
      });
    }
    return base;
  }, [busyCode, ecrDraftFor, ecrNoInput, readOnly, runSync]);

  return (
    <div data-testid="unified-defect-board" style={{ display: 'flex', flexDirection: 'column', gap: 14, color: 'var(--foreground)' }}>
      <div style={CARD_BOX}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>统一研发问题与 PLM DVT 缺陷台账</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--muted-foreground)' }}>
              零破坏合并 IPD 问题池与 PLM DVT 缺陷单，支持一键双表桥接、ECR 关联与跨表状态同步
            </p>
          </div>
          <button type="button" data-testid="defect-refresh-btn" style={BTN_SECONDARY} onClick={() => void loadData()} disabled={loading}>
            <RefreshCw size={13} />
            刷新台账
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
          {[
            { label: '统一缺陷总数', value: data?.total ?? 0, testId: 'defect-kpi-total' },
            { label: '未闭环数量', value: data?.openCount ?? 0, testId: 'defect-kpi-open' },
            { label: 'S0 / S1 高危未闭环', value: data?.criticalOpenCount ?? 0, testId: 'defect-kpi-critical' },
            { label: '双表已桥接', value: data?.bridgedCount ?? 0, testId: 'defect-kpi-bridged' },
            { label: '状态差异待对齐', value: data?.conflictCount ?? 0, testId: 'defect-kpi-conflict' },
          ].map((kpi) => (
            <div key={kpi.testId} data-testid={kpi.testId} style={KPI_BOX}>
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{kpi.label}</div>
              <div style={{ fontSize: 20, fontWeight: 600, marginTop: 2 }}>{kpi.value}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ ...CARD_BOX, padding: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <div style={{ display: 'inline-flex', gap: 6 }} role="group" aria-label="来源筛选">
          {originTabs.map((tab) => {
            const active = sourceOrigin === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                data-testid={`defect-origin-${tab.key}`}
                onClick={() => {
                  setSourceOrigin(tab.key);
                  void loadData({ sourceOrigin: tab.key });
                }}
                style={{
                  ...BTN_SECONDARY,
                  height: 32,
                  background: active ? 'var(--foreground)' : 'var(--card)',
                  color: active ? 'var(--primary-foreground)' : 'var(--foreground)',
                  borderColor: active ? 'var(--foreground)' : 'var(--border)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <RdSelect
          aria-label="严重度筛选"
          data-testid="defect-severity-select"
          value={severity}
          onValueChange={(nextValue) => {
            const v = nextValue as 'ALL' | UnifiedDefectSeverity;
            setSeverity(v);
            void loadData({ severity: v });
          }}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部严重度' },
            ...UNIFIED_DEFECT_SEVERITIES.map((s) => ({ value: s, label: UNIFIED_DEFECT_SEVERITY_LABELS[s] })),
          ]}
        />

        <RdSelect
          aria-label="状态筛选"
          data-testid="defect-status-select"
          value={status}
          onValueChange={(nextValue) => {
            const v = nextValue as 'ALL' | UnifiedDefectStatus;
            setStatus(v);
            void loadData({ status: v });
          }}
          style={INPUT_STYLE}
          options={[
            { value: 'ALL', label: '全部状态' },
            ...UNIFIED_DEFECT_STATUSES.map((st) => ({ value: st, label: UNIFIED_DEFECT_STATUS_LABELS[st] })),
          ]}
        />

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
          <input
            type="text"
            aria-label="搜索缺陷"
            data-testid="defect-search-input"
            placeholder="搜索编号 / 标题 / 料号 / 项目..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void loadData({ q: query }); }}
            style={{ ...INPUT_STYLE, width: 220 }}
          />
          <button type="button" data-testid="defect-search-btn" style={BTN_PRIMARY} onClick={() => void loadData({ q: query })}>
            <Search size={13} />
            检索
          </button>
        </div>
      </div>

      {errorMsg && <div role="alert" data-testid="defect-error-banner" style={ERROR_BANNER}>{errorMsg}</div>}
      {feedbackMsg && (
        <div data-testid="defect-feedback-banner" style={SUCCESS_BANNER}>
          <CheckCircle2 size={14} />
          {feedbackMsg}
        </div>
      )}

      <CollectionView<UnifiedDefectRecord>
        label="统一研发问题与 PLM DVT 缺陷台账"
        manual
        items={items}
        getItemId={getDefectRowId}
        totalCount={items.length}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable={DEFECT_EXPORTABLE}
        loading={loading && items.length === 0}
        loadingMessage="正在加载统一缺陷台账…"
        emptyTitle="暂无匹配的缺陷记录"
      />
    </div>
  );
}
