import React, { useMemo, useState } from 'react';
import { Button, CollectionView, StatusPill } from '@soundworkbench/workbench-kit';
import { Plus } from 'lucide-react';
import type { PostLaunchReviewRecord, PlrReviewWindow } from '../../shared/commercial-loop/index';
import type {
  LeadAttributionStatus,
  RdMetricGapActionRecord,
  RdProductLeadAttributionRecord,
} from '../../shared/product-workbench/index';
import { RdSelect } from '../ui/RdSelect';
import type { LeadAttributionUpsertInput, PlrConvertGapToActionInput } from './gtmApi';
import {
  createGapLoopColumns,
  createLeadAttributionColumns,
  formatInt,
  formatMoneyK,
  GapLoopGridContext,
  type GapLoopDisplayMeta,
} from './GrowthPerformanceGridColumns';

export type { GapLoopDisplayMeta };

const LIST_ONLY_MODES = ['list'] as const;
const getLeadRowId = (item: RdProductLeadAttributionRecord) => String(item.id);
const getGapRowId = (item: RdMetricGapActionRecord) => String(item.id);

const GAP_METRIC_OPTIONS = [
  { value: 'actual_net_revenue_k', label: '单品净营收 (actual_net_revenue_k)' },
  { value: 'actual_gross_margin_pct', label: '实际毛利率 (actual_gross_margin_pct)' },
  { value: 'actual_units', label: '90天销量 (actual_units)' },
  { value: 'actual_sub_conversion_pct', label: '订阅转化率 (actual_sub_conversion_pct)' },
  { value: 'actual_arr_k', label: '订阅 ARR (actual_arr_k)' },
];

function parseOptionalNum(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export interface GrowthLeadAttributionSectionProps {
  leadItems: RdProductLeadAttributionRecord[];
  leadNotice: string;
  leadAssistRevK: number | null;
  numericProductId?: number;
  canWrite: boolean;
  busy: boolean;
  onUpsert?: (input: LeadAttributionUpsertInput) => Promise<void>;
}

export const GrowthLeadAttributionSection: React.FC<GrowthLeadAttributionSectionProps> = ({
  leadItems,
  leadNotice,
  leadAssistRevK,
  numericProductId,
  canWrite,
  busy,
  onUpsert,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [sourceId, setSourceId] = useState(String(numericProductId ?? 1));
  const [targetProId, setTargetProId] = useState('2');
  const [reviewWindow, setReviewWindow] = useState<PlrReviewWindow>('day_90');
  const [qualified, setQualified] = useState('');
  const [orders, setOrders] = useState('');
  const [pipelineK, setPipelineK] = useState('');
  const [bookedK, setBookedK] = useState('');
  const [status, setStatus] = useState<LeadAttributionStatus>('pending_verify');

  const totalQualifiedLeads = leadItems.some((x) => x.qualified_leads_count !== null)
    ? leadItems.reduce((sum, x) => sum + (x.qualified_leads_count ?? 0), 0)
    : null;
  const totalConvertedOrders = leadItems.some((x) => x.converted_orders_count !== null)
    ? leadItems.reduce((sum, x) => sum + (x.converted_orders_count ?? 0), 0)
    : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpsert) return;
    const src = Number(sourceId);
    const dst = Number(targetProId);
    if (!Number.isSafeInteger(src) || src <= 0 || !Number.isSafeInteger(dst) || dst <= 0) return;
    await onUpsert({
      source_product_id: src,
      target_pro_product_id: dst,
      review_window: reviewWindow,
      qualified_leads_count: parseOptionalNum(qualified),
      converted_orders_count: parseOptionalNum(orders),
      attributed_pipeline_k: parseOptionalNum(pipelineK),
      attributed_booked_rev_k: parseOptionalNum(bookedK),
      attribution_rule: 'assist_non_additive',
      verification_status: status,
    });
    setFormOpen(false);
    setQualified('');
    setOrders('');
    setPipelineK('');
    setBookedK('');
  };

  const leadColumns = useMemo(() => createLeadAttributionColumns(), []);

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-growth-lead-attribution="true">
      <div className="sw-growth-card-header">
        <div>
          <h2 className="sw-growth-title">
            专业设备导流协同归因
            <StatusPill tone="info">非叠加辅助口径</StatusPill>
          </h2>
          <p className="sw-growth-subtitle" data-growth-non-additive-notice="true">
            {(() => {
              const base = '引流协同单独列示，不重复计入产品净收入';
              const extra = leadNotice?.trim();
              if (!extra || extra === base) return base;
              return `${base} · ${extra}`;
            })()}
          </p>
        </div>
        {canWrite && onUpsert && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setFormOpen((v) => !v)}>
            <Plus size={14} />{formOpen ? '收起导流表单' : '录入导流归因'}
          </Button>
        )}
      </div>

      <div className="sw-growth-kpi-grid">
        <div className="sw-growth-kpi-card">
          <div className="sw-growth-kpi-label">合格商机线索</div>
          <div>
            {totalQualifiedLeads !== null ? (
              <span className="sw-growth-kpi-value">{formatInt(totalQualifiedLeads)}</span>
            ) : (
              <StatusPill tone="neutral">未接入</StatusPill>
            )}
          </div>
          <div className="sw-growth-kpi-meta">跨品线引流线索量</div>
        </div>
        <div className="sw-growth-kpi-card">
          <div className="sw-growth-kpi-label">专业设备转化成单</div>
          <div>
            {totalConvertedOrders !== null ? (
              <span className="sw-growth-kpi-value">{formatInt(totalConvertedOrders)}</span>
            ) : (
              <StatusPill tone="neutral">未接入</StatusPill>
            )}
          </div>
          <div className="sw-growth-kpi-meta">归因转化订单数</div>
        </div>
        <div className="sw-growth-kpi-card">
          <div className="sw-growth-kpi-label">辅助成单归因额（非叠加）</div>
          <div>
            {leadAssistRevK !== null ? (
              <span className="sw-growth-kpi-value">{formatMoneyK(leadAssistRevK)}</span>
            ) : (
              <StatusPill tone="neutral">未接入</StatusPill>
            )}
          </div>
          <div className="sw-growth-kpi-meta">严禁并入产品净营收总额</div>
        </div>
      </div>

      {canWrite && onUpsert && formOpen && (
        <form onSubmit={handleSubmit} className="sw-growth-form" data-growth-lead-form="true">
          <div className="sw-growth-form-grid">
            <label className="sw-growth-field">
              导流来源产品 ID
              <input className="sw-growth-input" aria-label="导流来源产品 ID" type="number" min={1} value={sourceId} onChange={(e) => setSourceId(e.target.value)} required />
            </label>
            <label className="sw-growth-field">
              目标专业设备 ID
              <input className="sw-growth-input" aria-label="目标专业设备 ID" type="number" min={1} value={targetProId} onChange={(e) => setTargetProId(e.target.value)} required />
            </label>
            <label className="sw-growth-field">
              复盘窗口
              <RdSelect aria-label="导流复盘窗口" value={reviewWindow} onValueChange={(v) => setReviewWindow(v as PlrReviewWindow)} options={[
                { value: 'day_90', label: '上市 90 天' },
                { value: 'day_180', label: '上市 180 天' },
                { value: 'day_365', label: '上市 365 天' },
              ]} />
            </label>
            <label className="sw-growth-field">
              合格线索数（留空=未接入）
              <input className="sw-growth-input" aria-label="合格线索数" type="number" min={0} value={qualified} onChange={(e) => setQualified(e.target.value)} />
            </label>
            <label className="sw-growth-field">
              转化成单数（留空=未接入）
              <input className="sw-growth-input" aria-label="转化成单数" type="number" min={0} value={orders} onChange={(e) => setOrders(e.target.value)} />
            </label>
            <label className="sw-growth-field">
              归因商机额 千元（留空=未接入）
              <input className="sw-growth-input" aria-label="归因商机额" type="number" step="0.1" value={pipelineK} onChange={(e) => setPipelineK(e.target.value)} />
            </label>
            <label className="sw-growth-field">
              归因成单额 千元（留空=未接入）
              <input className="sw-growth-input" aria-label="归因成单额" type="number" step="0.1" value={bookedK} onChange={(e) => setBookedK(e.target.value)} />
            </label>
            <label className="sw-growth-field">
              核验状态
              <RdSelect aria-label="归因核验状态" value={status} onValueChange={(v) => setStatus(v as LeadAttributionStatus)} options={[
                { value: 'pending_verify', label: '待核实' },
                { value: 'verified', label: '已核实' },
                { value: 'unconnected', label: '未接入' },
              ]} />
            </label>
          </div>
          <div className="sw-growth-actions">
            <Button type="submit" size="sm" disabled={busy}>保存导流归因</Button>
          </div>
        </form>
      )}

      <CollectionView<RdProductLeadAttributionRecord>
        label="专业设备导流协同归因"
        manual
        items={leadItems}
        getItemId={getLeadRowId}
        totalCount={leadItems.length}
        columns={leadColumns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        searchable={false}
        exportable={{ fileName: '专业设备导流协同归因.csv' }}
        emptyTitle="暂无专业设备导流协同归因记录（该指标独立列示，不计入产品直接净营收）。"
      />
    </section>
  );
};

export interface GrowthGapLoopSectionProps {
  plrs: PostLaunchReviewRecord[];
  activePlr: PostLaunchReviewRecord | null;
  numericProductId?: number;
  gapActions: RdMetricGapActionRecord[];
  gapMetaById: Record<number, GapLoopDisplayMeta>;
  canWrite: boolean;
  busy: boolean;
  onConvert?: (input: PlrConvertGapToActionInput) => Promise<void>;
  onReopen?: (ga: RdMetricGapActionRecord) => Promise<void>;
  onNavigatePath?: (path: string) => void;
}

export const GrowthGapLoopSection: React.FC<GrowthGapLoopSectionProps> = ({
  plrs,
  activePlr,
  numericProductId,
  gapActions,
  gapMetaById,
  canWrite,
  busy,
  onConvert,
  onReopen,
  onNavigatePath,
}) => {
  const [formOpen, setFormOpen] = useState(false);
  const [selectedPlrId, setSelectedPlrId] = useState('');
  const [metricKey, setMetricKey] = useState('actual_net_revenue_k');
  const [assigneeId, setAssigneeId] = useState('u-pm-owner');
  const [priority, setPriority] = useState<'P0' | 'P1' | 'P2'>('P1');
  const [gapSummary, setGapSummary] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onConvert) return;
    const plrIdNum = Number(selectedPlrId || activePlr?.id || 0);
    if (!Number.isSafeInteger(plrIdNum) || plrIdNum <= 0 || !assigneeId.trim()) return;
    const targetPlr = plrs.find((p) => p.id === plrIdNum) ?? activePlr;
    await onConvert({
      idempotency_key: `plr-${plrIdNum}-${metricKey}`,
      plr_id: plrIdNum,
      product_id: targetPlr?.product_id ?? numericProductId ?? null,
      product_version_id: targetPlr?.product_version_id ?? null,
      metric_key: metricKey,
      target_value: targetPlr?.planned_revenue_k ?? null,
      actual_value: targetPlr?.actual_net_revenue_k ?? targetPlr?.actual_revenue_k ?? null,
      gap_summary: gapSummary.trim() || `上市90天指标 ${metricKey} 偏差纠偏`,
      assignee_user_id: assigneeId.trim(),
      project_id: targetPlr ? String(targetPlr.project_id) : null,
      priority,
    });
  };

  const gapColumns = useMemo(() => createGapLoopColumns(), []);
  const gapCtx = useMemo(
    () => ({ gapMetaById, canWrite, busy, onReopen, onNavigatePath }),
    [gapMetaById, canWrite, busy, onReopen, onNavigatePath],
  );

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-growth-gap-loop="true">
      <div className="sw-growth-card-header">
        <div>
          <h2 className="sw-growth-title">
            实际指标差距 → 改进需求与独立复验闭环
          </h2>
          <p className="sw-growth-subtitle">
            基于幂等键原子生成改进需求与个人待办验证任务，重复触发零重复建单，支持发起多轮独立复验。
          </p>
        </div>
        {canWrite && onConvert && (
          <Button
            size="sm"
            disabled={busy}
            data-growth-convert-gap-toggle="true"
            onClick={() => setFormOpen((v) => !v)}
          >
            <Plus size={14} />实际指标差距 → 转改进需求并指派验证任务
          </Button>
        )}
      </div>

      {canWrite && onConvert && formOpen && (
        <form onSubmit={handleSubmit} className="sw-growth-form" data-growth-gap-form="true">
          <div className="sw-growth-form-grid">
            <label className="sw-growth-field">
              关联上市复盘记录
              <RdSelect
                aria-label="关联上市复盘记录"
                value={selectedPlrId || (activePlr ? String(activePlr.id) : '')}
                onValueChange={setSelectedPlrId}
                options={plrs.length > 0
                  ? plrs.map((p) => ({ value: String(p.id), label: `PLR #${p.id} · 项目 #${p.project_id} (${p.review_window})` }))
                  : [{ value: '', label: '请先录入上市复盘记录' }]}
              />
            </label>
            <label className="sw-growth-field">
              偏差指标键
              <RdSelect aria-label="偏差指标键" value={metricKey} onValueChange={setMetricKey} options={GAP_METRIC_OPTIONS} />
            </label>
            <label className="sw-growth-field">
              验证责任人 ID（投递待办箱）
              <input className="sw-growth-input" aria-label="验证责任人 ID" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} required />
            </label>
            <label className="sw-growth-field">
              优先级
              <RdSelect aria-label="纠偏优先级" value={priority} onValueChange={(v) => setPriority(v as 'P0' | 'P1' | 'P2')} options={[
                { value: 'P0', label: 'P0 紧急' },
                { value: 'P1', label: 'P1 重点' },
                { value: 'P2', label: 'P2 常规' },
              ]} />
            </label>
          </div>
          <label className="sw-growth-field">
            偏差说明与纠偏目标
            <input className="sw-growth-input" aria-label="偏差说明与纠偏目标" value={gapSummary} onChange={(e) => setGapSummary(e.target.value)} placeholder="如：上市90天单品毛利率低于计划 3.5pp，需启动 BOM 降本验证" />
          </label>
          <div className="sw-growth-actions">
            <Button type="submit" size="sm" disabled={busy} data-growth-convert-gap-submit="true">
              提交转需求与验证任务
            </Button>
          </div>
        </form>
      )}

      <GapLoopGridContext.Provider value={gapCtx}>
        <CollectionView<RdMetricGapActionRecord>
          label="复盘纠偏闭环台账"
          manual
          items={gapActions}
          getItemId={getGapRowId}
          totalCount={gapActions.length}
          columns={gapColumns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          exportable={{ fileName: '复盘纠偏闭环台账.csv' }}
          emptyTitle="暂无复盘纠偏闭环台账，可点击上方按钮将实际指标差距转化为需求与验证任务。"
        />
      </GapLoopGridContext.Provider>
    </section>
  );
};
