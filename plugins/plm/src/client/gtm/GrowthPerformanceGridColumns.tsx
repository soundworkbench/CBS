import React, { createContext, useContext } from 'react';
import { Button, StatusPill, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { ArrowUpRight, RotateCcw } from 'lucide-react';
import type {
  LeadAttributionStatus,
  RdMetricGapActionRecord,
  RdProductLeadAttributionRecord,
} from '../../shared/product-workbench/index';

export interface GapLoopDisplayMeta {
  reqCode?: string;
  taskCode?: string;
  idempotentHit?: boolean;
}

export const LEAD_STATUS_META: Record<
  LeadAttributionStatus,
  { label: string; tone: 'ok' | 'warn' | 'neutral' }
> = {
  verified: { label: '已核实', tone: 'ok' },
  pending_verify: { label: '待核实', tone: 'warn' },
  unconnected: { label: '未接入', tone: 'neutral' },
};

export function formatMoneyK(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}¥${Math.abs(v).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}k`;
}

export function formatInt(v: number): string {
  return v.toLocaleString('zh-CN');
}

export interface GapLoopGridCtx {
  gapMetaById: Record<number, GapLoopDisplayMeta>;
  canWrite: boolean;
  busy: boolean;
  onReopen?: (ga: RdMetricGapActionRecord) => Promise<void>;
  onNavigatePath?: (path: string) => void;
}

export const GapLoopGridContext = createContext<GapLoopGridCtx>({
  gapMetaById: {},
  canWrite: false,
  busy: false,
});

function GapTaskCell({ ga }: { ga: RdMetricGapActionRecord }) {
  const { gapMetaById, onNavigatePath } = useContext(GapLoopGridContext);
  const meta = gapMetaById[ga.id];
  const taskCode = meta?.taskCode ?? (ga.verification_task_id ? `TSK-#${ga.verification_task_id}` : '');
  const inboxHref = taskCode ? `/plm/ipd/tasks?taskCode=${encodeURIComponent(taskCode)}` : '';
  if (!taskCode) return <span>—</span>;
  return (
    <div className="sw-growth-actions">
      <span className="sw-growth-mono">{taskCode}</span>
      <a
        href={inboxHref}
        className="sw-growth-link"
        data-growth-task-link={taskCode}
        onClick={(ev) => {
          if (onNavigatePath) {
            ev.preventDefault();
            onNavigatePath(inboxHref);
          }
        }}
      >
        前往任务待办 <ArrowUpRight size={12} />
      </a>
    </div>
  );
}

function GapRoundCell({ ga }: { ga: RdMetricGapActionRecord }) {
  const { gapMetaById } = useContext(GapLoopGridContext);
  const meta = gapMetaById[ga.id];
  return (
    <div className="sw-growth-actions">
      <StatusPill tone="info">第 {ga.verification_round} 轮验证</StatusPill>
      {meta?.idempotentHit && <StatusPill tone="ok">幂等复用</StatusPill>}
    </div>
  );
}

function GapReqCell({ ga }: { ga: RdMetricGapActionRecord }) {
  const { gapMetaById } = useContext(GapLoopGridContext);
  const meta = gapMetaById[ga.id];
  return (
    <span className="sw-growth-mono">
      {meta?.reqCode ?? (ga.requirement_id ? `REQ-#${ga.requirement_id}` : '—')}
    </span>
  );
}

function GapReopenCell({ ga }: { ga: RdMetricGapActionRecord }) {
  const { canWrite, busy, onReopen } = useContext(GapLoopGridContext);
  if (!canWrite || !onReopen) return <span>—</span>;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      data-growth-reopen-btn={ga.id}
      onClick={() => void onReopen(ga)}
    >
      <RotateCcw size={13} />发起独立复验
    </Button>
  );
}

export function createLeadAttributionColumns(): readonly CollectionColumnOption<RdProductLeadAttributionRecord>[] {
  return [
    {
      key: 'pair',
      label: '来源产品 → 目标专业设备',
      primary: true,
      minWidth: 210,
      filter: true,
      filterValueGetter: (item) => `产品 #${item.source_product_id} 专业设备 #${item.target_pro_product_id}`,
      render: (item) => (
        <span>产品 #{item.source_product_id} → 专业设备 #{item.target_pro_product_id}</span>
      ),
    },
    {
      key: 'window_rule',
      label: '窗口 / 规则',
      minWidth: 160,
      filter: true,
      filterValueGetter: (item) => `${item.review_window} ${item.attribution_rule}`,
      render: (item) => <span>{item.review_window} · {item.attribution_rule}</span>,
    },
    {
      key: 'leads_orders',
      label: '线索 / 成单',
      minWidth: 140,
      filter: true,
      filterValueGetter: (item) =>
        `${item.qualified_leads_count ?? '未接入'} / ${item.converted_orders_count ?? '未接入'}`,
      render: (item) => (
        <span>
          {item.qualified_leads_count != null ? formatInt(item.qualified_leads_count) : <StatusPill tone="neutral">未接入</StatusPill>}
          {' / '}
          {item.converted_orders_count != null ? formatInt(item.converted_orders_count) : <StatusPill tone="neutral">未接入</StatusPill>}
        </span>
      ),
    },
    {
      key: 'rev',
      label: '辅助商机 / 成单额',
      minWidth: 168,
      filter: true,
      filterValueGetter: (item) =>
        `${item.attributed_pipeline_k != null ? formatMoneyK(item.attributed_pipeline_k) : '未接入'} / ${item.attributed_booked_rev_k != null ? formatMoneyK(item.attributed_booked_rev_k) : '未接入'}`,
      render: (item) => (
        <span>
          {item.attributed_pipeline_k != null ? formatMoneyK(item.attributed_pipeline_k) : <StatusPill tone="neutral">未接入</StatusPill>}
          {' / '}
          {item.attributed_booked_rev_k != null ? formatMoneyK(item.attributed_booked_rev_k) : <StatusPill tone="neutral">未接入</StatusPill>}
        </span>
      ),
    },
    {
      key: 'verification_status',
      label: '核验状态',
      width: 112,
      minWidth: 96,
      filter: true,
      filterValueGetter: (item) => (LEAD_STATUS_META[item.verification_status] ?? LEAD_STATUS_META.pending_verify).label,
      render: (item) => {
        const st = LEAD_STATUS_META[item.verification_status] ?? LEAD_STATUS_META.pending_verify;
        return <StatusPill tone={st.tone}>{st.label}</StatusPill>;
      },
    },
  ];
}

export function createGapLoopColumns(): readonly CollectionColumnOption<RdMetricGapActionRecord>[] {
  return [
    {
      key: 'metric_key',
      label: '偏差指标 / 摘要',
      primary: true,
      minWidth: 220,
      filter: true,
      filterValueGetter: (ga) => `${ga.metric_key} ${ga.gap_summary || ''}`,
      render: (ga) => (
        <div data-growth-gap-row={ga.id}>
          <div className="sw-growth-mono">{ga.metric_key}</div>
          <div className="sw-growth-kpi-meta">{ga.gap_summary || '—'}</div>
        </div>
      ),
    },
    {
      key: 'requirement_id',
      label: '关联需求',
      width: 132,
      minWidth: 112,
      filter: true,
      filterValueGetter: (ga) => (ga.requirement_id ? `REQ-#${ga.requirement_id}` : ''),
      render: (ga) => <GapReqCell ga={ga} />,
    },
    {
      key: 'verification_task_id',
      label: '验证任务与待办入口',
      minWidth: 200,
      filter: true,
      filterValueGetter: (ga) => (ga.verification_task_id ? `TSK-#${ga.verification_task_id}` : ''),
      render: (ga) => <GapTaskCell ga={ga} />,
    },
    {
      key: 'verification_round',
      label: '轮次与状态',
      minWidth: 148,
      filter: 'number',
      filterValueGetter: (ga) => ga.verification_round,
      render: (ga) => <GapRoundCell ga={ga} />,
    },
    {
      key: 'actions',
      label: '独立复验',
      align: 'right',
      width: 148,
      minWidth: 132,
      render: (ga) => <GapReopenCell ga={ga} />,
    },
  ];
}
