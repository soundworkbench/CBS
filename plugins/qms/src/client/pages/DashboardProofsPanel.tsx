import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
  type CollectionFilterDef,
} from '@soundworkbench/workbench-kit';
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

const pageSize = 20;
const filters: CollectionFilterDef<QmsDecisionProof>[] = [
  {
    key: 'decisionType', label: '裁决类型', pinned: true,
    options: QMS_DECISION_TYPES.map(value => ({ value, label: QMS_DECISION_TYPE_LABELS[value] })),
  },
  {
    key: 'trustLevel', label: '可信度', pinned: true,
    options: QMS_TRUST_LEVELS.map(value => ({ value, label: QMS_TRUST_LEVEL_LABELS[value] })),
  },
];

const columns: CollectionColumnOption<QmsDecisionProof>[] = [
  {
    key: 'proofCode', label: '凭证编号', primary: true,
    render: row => <span className="qms-code-mono">{row.proofCode}</span>,
  },
  { key: 'decisionType', label: '裁决类型', render: row => QMS_DECISION_TYPE_LABELS[row.decisionType] },
  {
    key: 'subjectCode', label: '业务单号',
    render: row => <span className="qms-code-mono">{row.subjectCode}</span>,
  },
  {
    key: 'trustLevel', label: '可信度分级',
    render: row => (
      <StatusPill tone={trustLevelTone(row.trustLevel)}>
        {QMS_TRUST_LEVEL_LABELS[row.trustLevel]}
      </StatusPill>
    ),
  },
  {
    key: 'verdict', label: '裁决结论',
    render: row => (
      <StatusPill tone={decisionVerdictTone(row.verdict)}>
        {QMS_DECISION_VERDICT_LABELS[row.verdict]}
      </StatusPill>
    ),
  },
  {
    key: 'issuedAt', label: '签发时间',
    render: row => <span className="qms-col-numeric">{formatIsoDateTime(row.issuedAt)}</span>,
  },
];

export function DashboardProofsPanel({ api }: DashboardProofsPanelProps) {
  const { listDecisionProofs, verifyDecisionProof } = { ...DEFAULT_PROOFS_API, ...api };
  const [rows, setRows] = useState<QmsDecisionProof[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [decisionType, setDecisionType] = useState<QmsDecisionType>();
  const [trustLevel, setTrustLevel] = useState<QmsTrustLevel>();
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision(value => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      setLoading(true);
      setError('');
      try {
        const result = await listDecisionProofs({
          decisionType, trustLevel, keyword: search.trim() || undefined, page, pageSize,
        }, signal);
        if (signal.aborted) return;
        setRows(result.items);
        setTotal(result.total);
      } catch (err) {
        if (!signal.aborted) {
          setError(err instanceof Error && err.message || '裁决凭证台账加载失败，请稍后重试');
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [listDecisionProofs, decisionType, trustLevel, search, page, revision]);

  return (
    <CollectionView<QmsDecisionProof>
      label="裁决凭证"
      items={rows}
      getItemId={row => String(row.id)}
      columns={columns}
      manual
      totalCount={total}
      pageSize={pageSize}
      offset={(page - 1) * pageSize}
      onPageChange={offset => setPage(Math.floor(offset / pageSize) + 1)}
      searchable
      searchPlaceholder="搜索凭证编号、业务单号、签发人或裁决类型"
      search={search}
      onSearchChange={value => {
        setSearch(value);
        setPage(1);
      }}
      filters={filters}
      filterValues={{
        ...(decisionType && { decisionType: [decisionType] }),
        ...(trustLevel && { trustLevel: [trustLevel] }),
      }}
      onFilterValuesChange={next => {
        setDecisionType(QMS_DECISION_TYPES.find(value => value === next.decisionType?.at(-1)));
        setTrustLevel(QMS_TRUST_LEVELS.find(value => value === next.trustLevel?.at(-1)));
        setPage(1);
      }}
      loading={loading}
      loadingMessage="正在加载裁决凭证台账…"
      emptyTitle="暂无裁决凭证记录"
      error={error || undefined}
      onRetry={reload}
      actions={
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={reload}>
          <RefreshCw size={14} aria-hidden />
          刷新
        </Button>
      }
      getDetailProps={proof => ({
        title: `裁决凭证 · ${proof.proofCode}`,
        description: `${QMS_DECISION_TYPE_LABELS[proof.decisionType]} · 业务单号 ${proof.subjectCode}`,
      })}
      renderDetail={proof => (
        <DecisionProofBlock
          key={proof.id}
          proof={proof}
          allowOffline
          onVerify={item => verifyDecisionProof({ id: item.id })}
        />
      )}
    />
  );
}

export default DashboardProofsPanel;
