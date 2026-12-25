import React, { createContext, useContext } from 'react';
import { Button, StatusPill, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import { ArrowUpRight, GitBranch, RotateCcw } from 'lucide-react';
import type { PostLaunchReviewRecord } from '../../shared/commercial-loop/index';
import type { RdMetricGapActionRecord } from '../../shared/product-workbench/index';
import {
  CL_TOKENS,
  formatMoneyK,
  formatPct,
  mutedBoxStyle,
  PLR_VERDICT_LABELS,
  PLR_WINDOW_LABELS,
} from './styles';

export interface PlrGapDisplayMeta {
  reqCode?: string;
  taskCode?: string;
  idempotentHit?: boolean;
}

const COMPLETENESS_PILL = {
  verified: { label: '已核实', tone: 'ok' as const },
  partial: { label: '待核实', tone: 'warn' as const },
  unconnected: { label: '未接入', tone: 'neutral' as const },
};

export interface PlrGridCtx {
  mergedGapActions: RdMetricGapActionRecord[];
  gapMetaById: Record<number, PlrGapDisplayMeta>;
  convertPlrId: number | null;
  canWrite: boolean;
  loopBusy: boolean;
  hasConvertGap: boolean;
  hasReopenGap: boolean;
  onToggleConvert: (plrId: number) => void;
  onReopenGap: (ga: RdMetricGapActionRecord) => void;
  onNavigatePath?: (path: string) => void;
}

export const PlrGridContext = createContext<PlrGridCtx>({
  mergedGapActions: [],
  gapMetaById: {},
  convertPlrId: null,
  canWrite: false,
  loopBusy: false,
  hasConvertGap: false,
  hasReopenGap: false,
  onToggleConvert: () => {},
  onReopenGap: () => {},
});

function PlrLessonsAndLoopCell({ rec }: { rec: PostLaunchReviewRecord }) {
  const {
    mergedGapActions,
    gapMetaById,
    convertPlrId,
    canWrite,
    loopBusy,
    hasConvertGap,
    hasReopenGap,
    onToggleConvert,
    onReopenGap,
    onNavigatePath,
  } = useContext(PlrGridContext);
  const linkedGaps = mergedGapActions.filter((g) => g.plr_id === rec.id);
  const isConverting = convertPlrId === rec.id;

  return (
    <div>
      <div style={{ fontSize: 12, maxWidth: 320 }}>{rec.lessons_learned_md || '—'}</div>
      {rec.action_items_json.length > 0 && (
        <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary, marginTop: 3 }}>
          改进措施 {rec.action_items_json.length} 项：{rec.action_items_json[0]?.title}
        </div>
      )}
      {linkedGaps.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
          {linkedGaps.map((ga) => {
            const meta = gapMetaById[ga.id];
            const taskCode = meta?.taskCode ?? (ga.verification_task_id ? `TSK-#${ga.verification_task_id}` : '');
            const reqLabel = meta?.reqCode ?? (ga.requirement_id ? `REQ-#${ga.requirement_id}` : '');
            const href = taskCode ? `/plm/ipd/tasks?taskCode=${encodeURIComponent(taskCode)}` : '';
            return (
              <div
                key={ga.id}
                data-plr-gap-action={ga.id}
                style={{ ...mutedBoxStyle, padding: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12 }}
              >
                <StatusPill tone="info">第 {ga.verification_round} 轮验证</StatusPill>
                {meta?.idempotentHit && <StatusPill tone="ok">幂等复用</StatusPill>}
                {reqLabel && <span>{reqLabel}</span>}
                {taskCode && (
                  <a
                    href={href}
                    style={{ color: CL_TOKENS.info, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 2 }}
                    onClick={(ev) => {
                      if (onNavigatePath) {
                        ev.preventDefault();
                        onNavigatePath(href);
                      }
                    }}
                  >
                    {taskCode} <ArrowUpRight size={12} />
                  </a>
                )}
                {canWrite && hasReopenGap && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={loopBusy}
                    data-plr-reopen-gap-btn={ga.id}
                    onClick={() => onReopenGap(ga)}
                  >
                    <RotateCcw size={12} />发起独立复验
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {canWrite && hasConvertGap && (
        <div style={{ marginTop: 6 }}>
          <Button
            variant="outline"
            size="sm"
            disabled={loopBusy}
            data-plr-convert-gap-btn={rec.id}
            onClick={() => onToggleConvert(rec.id)}
          >
            <GitBranch size={12} />{isConverting ? '取消转闭环' : '偏差转需求与验证任务'}
          </Button>
        </div>
      )}
    </div>
  );
}

export function createPostLaunchReviewColumns(): readonly CollectionColumnOption<PostLaunchReviewRecord>[] {
  return [
    {
      key: 'project',
      label: '项目 / 窗口',
      primary: true,
      minWidth: 168,
      filter: true,
      filterValueGetter: (rec) =>
        `项目 #${rec.project_id} ${PLR_WINDOW_LABELS[rec.review_window]} ${rec.business_case_id ? `论证 #${rec.business_case_id}` : ''}`,
      render: (rec) => {
        const compPill = rec.data_completeness_status ? COMPLETENESS_PILL[rec.data_completeness_status] : null;
        return (
          <div data-plr-row={rec.id}>
            <div style={{ fontWeight: 600 }}>项目 #{rec.project_id}</div>
            <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary }}>
              {PLR_WINDOW_LABELS[rec.review_window]}
              {rec.business_case_id ? ` · 论证 #${rec.business_case_id}` : ''}
            </div>
            {compPill && (
              <div style={{ marginTop: 4 }}>
                <StatusPill tone={compPill.tone}>{compPill.label}</StatusPill>
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'revenue',
      label: '计划 vs 实际营收',
      minWidth: 210,
      filter: 'number',
      filterValueGetter: (rec) => rec.actual_revenue_k,
      render: (rec) => {
        const achieveRatio =
          rec.planned_revenue_k > 0
            ? Math.min(140, Math.max(0, (rec.actual_revenue_k / rec.planned_revenue_k) * 100))
            : 0;
        return (
          <div>
            <div style={{ fontSize: 12 }}>
              计划 {formatMoneyK(rec.planned_revenue_k)} → <strong>实际 {formatMoneyK(rec.actual_revenue_k)}</strong>
            </div>
            <div style={{ marginTop: 4, height: 6, width: 140, background: CL_TOKENS.surfaceMuted, borderRadius: 999, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.min(100, achieveRatio)}%`,
                  height: '100%',
                  background: rec.variance_pct >= 0 ? CL_TOKENS.success : rec.variance_pct >= -10 ? CL_TOKENS.info : CL_TOKENS.warning,
                }}
              />
            </div>
            {(rec.actual_units !== undefined || rec.actual_arr_k !== undefined) && (
              <div style={{ fontSize: 12, color: CL_TOKENS.textSecondary, marginTop: 4, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span>销量：{rec.actual_units != null ? `${rec.actual_units} 台` : <StatusPill tone="neutral">未接入</StatusPill>}</span>
                <span>ARR：{rec.actual_arr_k != null ? formatMoneyK(rec.actual_arr_k) : <StatusPill tone="neutral">未接入</StatusPill>}</span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'variance_pct',
      label: '营收偏差率',
      align: 'right',
      width: 112,
      minWidth: 96,
      filter: 'number',
      filterValueGetter: (rec) => rec.variance_pct,
      render: (rec) => (
        <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: rec.variance_pct >= 0 ? CL_TOKENS.success : CL_TOKENS.danger }}>
          {formatPct(rec.variance_pct, true)}
        </span>
      ),
    },
    {
      key: 'margin',
      label: '计划 vs 实际毛利率',
      align: 'right',
      width: 156,
      minWidth: 136,
      filter: 'number',
      filterValueGetter: (rec) => rec.actual_margin_pct,
      render: (rec) => (
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
          {formatPct(rec.planned_margin_pct)} → <strong>{formatPct(rec.actual_margin_pct)}</strong>
        </span>
      ),
    },
    {
      key: 'verdict',
      label: '达成判定',
      width: 112,
      minWidth: 96,
      filter: true,
      filterValueGetter: (rec) => PLR_VERDICT_LABELS[rec.verdict].label,
      render: (rec) => {
        const verdictMeta = PLR_VERDICT_LABELS[rec.verdict];
        return <StatusPill tone={verdictMeta.tone}>{verdictMeta.label}</StatusPill>;
      },
    },
    {
      key: 'lessons',
      label: '复盘结论与纠偏闭环',
      minWidth: 260,
      filter: true,
      filterValueGetter: (rec) =>
        `${rec.lessons_learned_md || ''} ${rec.action_items_json.map((a) => a.title).join(' ')}`,
      render: (rec) => <PlrLessonsAndLoopCell rec={rec} />,
    },
  ];
}
