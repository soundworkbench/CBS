import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  Button,
  DetailDrawer,
  Select,
  StatusPill,
  WorkbenchDataTable,
  WorkbenchDataTableToolbar,
  WorkbenchError,
  WorkbenchLoading,
  WorkbenchPagination,
  type ChoiceOption,
  type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  QMS_DECISION_TYPE_LABELS,
  QMS_DECISION_TYPES,
  QMS_DECISION_VERDICT_LABELS,
  QMS_TRUST_LEVEL_LABELS,
  QMS_TRUST_LEVELS,
  type QmsDecisionProof,
  type QmsDecisionType,
  type QmsProofVerification,
  type QmsTrustLevel,
} from '../../shared/inspection';
import type { QmsPaginatedResult } from '../../shared/types';
import {
  fetchQmsDecisionProofs,
  verifyQmsDecisionProof,
  type QmsDecisionProofListParams,
} from '../api';
import {
  DecisionProofBlock,
  decisionVerdictTone,
  formatIsoDateTime,
  trustLevelTone,
} from '../components/DecisionProofBlock';

export interface DashboardProofsApi {
  readonly listDecisionProofs: (
    params?: QmsDecisionProofListParams,
    signal?: AbortSignal,
  ) => Promise<QmsPaginatedResult<QmsDecisionProof>>;
  readonly verifyDecisionProof: (
    params: { id?: number; proofCode?: string },
    signal?: AbortSignal,
  ) => Promise<QmsProofVerification>;
}

const DEFAULT_PROOFS_API: DashboardProofsApi = {
  listDecisionProofs: fetchQmsDecisionProofs,
  verifyDecisionProof: verifyQmsDecisionProof,
};

export interface DashboardProofsPanelProps {
  readonly api?: Partial<DashboardProofsApi>;
}

const DECISION_TYPE_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部裁决类型' },
  ...QMS_DECISION_TYPES.map((type) => ({
    value: type,
    label: QMS_DECISION_TYPE_LABELS[type],
  })),
];

const TRUST_LEVEL_OPTIONS: readonly ChoiceOption<string>[] = [
  { value: '', label: '全部可信度' },
  ...QMS_TRUST_LEVELS.map((level) => ({
    value: level,
    label: QMS_TRUST_LEVEL_LABELS[level],
  })),
];

export function DashboardProofsPanel({ api: apiOverride }: DashboardProofsPanelProps) {
  const api = useMemo<DashboardProofsApi>(
    () => ({ ...DEFAULT_PROOFS_API, ...apiOverride }),
    [apiOverride],
  );

  const [rows, setRows] = useState<QmsDecisionProof[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [decisionType, setDecisionType] = useState('');
  const [trustFilter, setTrustFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeProof, setActiveProof] = useState<QmsDecisionProof | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.listDecisionProofs(
          {
            decisionType: (decisionType || undefined) as QmsDecisionType | undefined,
            page,
            pageSize,
          },
          signal,
        );
        if (!signal?.aborted) {
          setRows(res.items ?? []);
          setTotal(Number(res.total ?? 0));
        }
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : '裁决凭证台账加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [api, decisionType, page],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const filteredRows = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (trustFilter && row.trustLevel !== (trustFilter as QmsTrustLevel)) return false;
      if (!kw) return true;
      return (
        row.proofCode.toLowerCase().includes(kw) ||
        row.subjectCode.toLowerCase().includes(kw) ||
        QMS_DECISION_TYPE_LABELS[row.decisionType].toLowerCase().includes(kw) ||
        row.issuedBy.toLowerCase().includes(kw)
      );
    });
  }, [rows, trustFilter, search]);

  const columns = useMemo<WorkbenchColumn<QmsDecisionProof>[]>(
    () => [
      {
        key: 'proofCode',
        header: '凭证编号',
        cell: (row) => (
          <span className="qms-code-cell" data-proof-id={row.id}>
            <span className="qms-code-mono">{row.proofCode}</span>
          </span>
        ),
      },
      {
        key: 'decisionType',
        header: '裁决类型',
        cell: (row) => QMS_DECISION_TYPE_LABELS[row.decisionType],
      },
      {
        key: 'subjectCode',
        header: '业务单号',
        cell: (row) => <span className="qms-code-mono">{row.subjectCode}</span>,
      },
      {
        key: 'trustLevel',
        header: '可信度分级',
        cell: (row) => (
          <StatusPill tone={trustLevelTone(row.trustLevel)}>
            {QMS_TRUST_LEVEL_LABELS[row.trustLevel]}
          </StatusPill>
        ),
      },
      {
        key: 'verdict',
        header: '裁决结论',
        cell: (row) => (
          <StatusPill tone={decisionVerdictTone(row.verdict)}>
            {QMS_DECISION_VERDICT_LABELS[row.verdict]}
          </StatusPill>
        ),
      },
      {
        key: 'issuedAt',
        header: '签发时间',
        cell: (row) => (
          <span className="qms-col-numeric">{formatIsoDateTime(row.issuedAt)}</span>
        ),
      },
    ],
    [],
  );

  const handleTableClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const rowEl = target?.closest('tr');
    const marker = rowEl?.querySelector<HTMLElement>('[data-proof-id]');
    if (!marker) return;
    const id = Number(marker.getAttribute('data-proof-id'));
    const found = filteredRows.find((item) => item.id === id);
    if (found) setActiveProof(found);
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  if (loading && rows.length === 0) {
    return <WorkbenchLoading message="正在加载全站只追加不可变裁决凭证台账…" />;
  }

  if (error && rows.length === 0) {
    return <WorkbenchError message={error} retryLabel="重新加载" onRetry={() => void load()} />;
  }

  return (
    <div className="qms-form-stack" data-testid="qms-dashboard-proofs">
      <div className="qms-table-shell" onClick={handleTableClick}>
        <WorkbenchDataTable
          label="全站只追加不可变裁决凭证台账"
          columns={columns}
          rows={filteredRows}
          rowKey={(row) => row.id}
          loading={loading}
          error={error}
          onRetry={() => void load()}
          empty="当前筛选条件下暂无裁决凭证记录"
          toolbar={
            <WorkbenchDataTableToolbar
              search={{
                'aria-label': '按凭证编号、业务单号或签发人搜索',
                value: search,
                onChange: (event) => setSearch(event.target.value),
                placeholder: '按凭证编号、业务单号或签发人搜索…',
              }}
              filters={
                <div className="qms-inline-row">
                  <Select
                    label="裁决类型筛选"
                    value={decisionType}
                    options={DECISION_TYPE_OPTIONS}
                    onValueChange={(val) => {
                      setDecisionType(val);
                      setPage(1);
                    }}
                  />
                  <Select
                    label="可信度筛选"
                    value={trustFilter}
                    options={TRUST_LEVEL_OPTIONS}
                    onValueChange={(val) => setTrustFilter(val)}
                  />
                </div>
              }
              actions={
                <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
                  <RefreshCw size={14} aria-hidden />
                  刷新
                </Button>
              }
            />
          }
        />
      </div>

      {total > pageSize ? (
        <WorkbenchPagination
          label="裁决凭证分页"
          previous="上一页"
          next="下一页"
          offset={(page - 1) * pageSize}
          nextOffset={page * pageSize < total ? page * pageSize : null}
          pageSize={pageSize}
          total={total}
          totalPages={totalPages}
          onChange={(nextOffset) => setPage(Math.floor(nextOffset / pageSize) + 1)}
        />
      ) : null}

      <DetailDrawer
        open={Boolean(activeProof)}
        onOpenChange={(open) => {
          if (!open) setActiveProof(null);
        }}
        title={activeProof ? `裁决凭证 · ${activeProof.proofCode}` : '裁决凭证详情'}
        description={
          activeProof
            ? `${QMS_DECISION_TYPE_LABELS[activeProof.decisionType]} · 业务单号 ${activeProof.subjectCode}`
            : undefined
        }
      >
        <DecisionProofBlock
          key={activeProof?.id ?? 'none'}
          proof={activeProof}
          onVerify={(proof) => api.verifyDecisionProof({ id: proof.id })}
        />
      </DetailDrawer>
    </div>
  );
}

export default DashboardProofsPanel;
