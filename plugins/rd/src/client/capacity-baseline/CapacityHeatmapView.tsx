import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  HeatmapMatrix,
  type HeatmapCell,
  type HeatmapColumn,
  type HeatmapRow,
} from '@soundworkbench/workbench-kit';
import {
  Alert,
  Button,
  StatusPill,
  WorkbenchLoading,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit/patterns';
import {
  formatYearMonth,
  shiftYearMonth,
  type CapacityDeptCode,
  type CapacityHeatmapCell,
  type CapacityHeatmapResponse,
  type UtilizationBand,
} from '../../shared/capacity-baseline/index';
import {
  cardStyle,
  CB_BORDER,
  CB_TOKENS,
  ensureCapacityKitRecordsStyles,
  kpiTileStyle,
} from './capacityBaselineStyles';

export interface CapacityHeatmapViewProps {
  heatmap: CapacityHeatmapResponse | null;
  loading: boolean;
  startMonth: string;
  onChangeStartMonth: (nextMonth: string) => void;
  onOpenBudgetModal: (cell?: {
    deptCode: CapacityDeptCode;
    yearMonth: string;
    headcountFte?: number;
    availableHours?: number;
    lockVersion?: number | null;
  }) => void;
}

const HEATMAP_LEGEND: readonly (Pick<HeatmapCell, 'level' | 'tone'> & { label: string })[] = [
  { level: 0, tone: 'neutral', label: '待配置' },
  { level: 1, tone: 'info', label: '<70% 富余' },
  { level: 2, tone: 'success', label: '70–95% 健康' },
  { level: 3, tone: 'warning', label: '95–105% 满载' },
  { level: 4, tone: 'danger', label: '>105% 过载' },
];

function bandToHeatmapStyle(band: UtilizationBand): Pick<HeatmapCell, 'level' | 'tone'> {
  switch (band) {
    case 'overloaded_gt105':
      return { level: 4, tone: 'danger' };
    case 'tight_95_105':
      return { level: 3, tone: 'warning' };
    case 'optimal_70_95':
      return { level: 2, tone: 'success' };
    default:
      return { level: 1, tone: 'info' };
  }
}

function bandToStatusPill(cell: CapacityHeatmapCell): {
  tone: NonNullable<StatusPillProps['tone']>;
  label: string;
} {
  if (!cell.budgetConfigured || cell.utilizationPct === null) {
    return { tone: 'neutral', label: '待配置 FTE' };
  }
  if (cell.isOverloaded || cell.band === 'overloaded_gt105') {
    return { tone: 'danger', label: `超载告警 (${cell.utilizationPct}%)` };
  }
  if (cell.band === 'tight_95_105') {
    return { tone: 'warn', label: `满载紧平衡 (${cell.utilizationPct}%)` };
  }
  if (cell.band === 'optimal_70_95') {
    return { tone: 'ok', label: `健康区间 (${cell.utilizationPct}%)` };
  }
  return { tone: 'info', label: `产能富余 (${cell.utilizationPct}%)` };
}

function toMatrixCell(cell: CapacityHeatmapCell): HeatmapCell {
  if (!cell.budgetConfigured || cell.utilizationPct === null) {
    return {
      value: '待配置',
      display: '待配置',
      level: 0,
      tone: 'neutral',
      note:
        cell.configHint ??
        (cell.totalDemandHours > 0
          ? `${cell.deptName} · ${cell.yearMonth}：需求 ${cell.totalDemandHours}h（待配置 FTE）`
          : `${cell.deptName} · ${cell.yearMonth}：点击配置月度 FTE 产能池`),
    };
  }
  const style = bandToHeatmapStyle(cell.band);
  return {
    value: cell.utilizationPct,
    display: `${cell.utilizationPct}%`,
    level: style.level,
    tone: style.tone,
    note: `${cell.deptName} · ${cell.yearMonth}：${cell.totalDemandHours}/${cell.availableHours}h (${cell.utilizationPct}%)`,
  };
}

export const CapacityHeatmapView: React.FC<CapacityHeatmapViewProps> = ({
  heatmap,
  loading,
  startMonth,
  onChangeStartMonth,
  onOpenBudgetModal,
}) => {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useLayoutEffect(() => {
    ensureCapacityKitRecordsStyles();
  }, []);

  const selectedCell: CapacityHeatmapCell | null = useMemo(() => {
    if (!heatmap) return null;
    if (selectedKey) {
      for (const row of heatmap.departments) {
        const hit = row.cells.find((c) => `${c.deptCode}::${c.yearMonth}` === selectedKey);
        if (hit) return hit;
      }
    }
    for (const row of heatmap.departments) {
      const overloaded = row.cells.find((c) => c.isOverloaded);
      if (overloaded) return overloaded;
    }
    return heatmap.departments[0]?.cells[0] ?? null;
  }, [heatmap, selectedKey]);

  const columns: HeatmapColumn[] = useMemo(
    () => (heatmap?.months ?? []).map((ym) => ({ id: ym, label: ym })),
    [heatmap],
  );

  const rows: HeatmapRow[] = useMemo(
    () =>
      (heatmap?.departments ?? []).map((row) => {
        const cells: Record<string, HeatmapCell> = {};
        for (const cell of row.cells) {
          cells[cell.yearMonth] = toMatrixCell(cell);
        }
        const avgLabel = row.avgUtilizationPct !== null ? `均值 ${row.avgUtilizationPct}%` : '待配置';
        const subtitle =
          row.overloadedMonthCount > 0
            ? `${avgLabel} · ${row.overloadedMonthCount}月超载`
            : avgLabel;
        return {
          id: row.deptCode,
          label: row.deptName,
          subtitle,
          cells,
        };
      }),
    [heatmap],
  );

  const monthRangeLabel = `${heatmap?.months[0] ?? startMonth} ~ ${
    heatmap?.months[heatmap.months.length - 1] ?? shiftYearMonth(startMonth, 5)
  }`;
  const selectedStatus = selectedCell ? bandToStatusPill(selectedCell) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="capacity-heatmap-view">
      {/* Toolbar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="heatmap-prev-month-btn"
            disabled={loading}
            onClick={() => onChangeStartMonth(shiftYearMonth(startMonth, -1))}
          >
            ← 上一月
          </Button>
          <span
            data-testid="heatmap-month-range"
            style={{
              padding: '4px 10px',
              borderRadius: 7,
              border: CB_BORDER,
              background: CB_TOKENS.surfaceMuted,
              fontSize: 12,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {monthRangeLabel}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="heatmap-next-month-btn"
            disabled={loading}
            onClick={() => onChangeStartMonth(shiftYearMonth(startMonth, 1))}
          >
            下一月 →
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="heatmap-current-month-btn"
            disabled={loading}
            onClick={() => onChangeStartMonth(formatYearMonth(new Date()))}
          >
            回本月
          </Button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {loading && heatmap && <StatusPill tone="info">刷新中…</StatusPill>}
          <Button
            type="button"
            size="sm"
            data-testid="open-budget-config-btn"
            disabled={loading}
            onClick={() =>
              onOpenBudgetModal(
                selectedCell
                  ? {
                      deptCode: selectedCell.deptCode,
                      yearMonth: selectedCell.yearMonth,
                      headcountFte: selectedCell.headcountFte || undefined,
                      availableHours: selectedCell.availableHours || undefined,
                      lockVersion: selectedCell.budgetLockVersion,
                    }
                  : { deptCode: 'measurement', yearMonth: startMonth },
              )
            }
          >
            配置专业组产能池
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      {heatmap && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <div style={kpiTileStyle}>
            <span style={{ fontSize: 11.5, color: CB_TOKENS.textSecondary }}>超载单元格 (&gt;105%)</span>
            <span
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: heatmap.summary.overloadedCells > 0 ? CB_TOKENS.danger : CB_TOKENS.success,
              }}
            >
              {heatmap.summary.overloadedCells} 格
            </span>
          </div>
          <div style={kpiTileStyle}>
            <span style={{ fontSize: 11.5, color: CB_TOKENS.textSecondary }}>峰值负荷</span>
            <span style={{ fontSize: 18, fontWeight: 700, color: CB_TOKENS.textPrimary }}>
              {heatmap.summary.peakCell ? `${heatmap.summary.peakCell.utilizationPct}%` : '—'}
            </span>
            {heatmap.summary.peakCell && (
              <span style={{ fontSize: 11, color: CB_TOKENS.textSecondary }}>
                {heatmap.summary.peakCell.deptName} · {heatmap.summary.peakCell.yearMonth}
              </span>
            )}
          </div>
          <div style={kpiTileStyle}>
            <span style={{ fontSize: 11.5, color: CB_TOKENS.textSecondary }}>已配置产能池</span>
            <span style={{ fontSize: 18, fontWeight: 700, color: CB_TOKENS.textPrimary }}>
              {heatmap.summary.configuredCells} / {heatmap.summary.totalCells}
            </span>
          </div>
        </div>
      )}

      {/* Heatmap Matrix */}
      <div data-testid="capacity-heatmap-table">
        {loading && !heatmap ? (
          <WorkbenchLoading message="正在加载部门 FTE 产能热力图…" />
        ) : (
          <HeatmapMatrix
            title="部门 FTE 产能热力矩阵"
            description={`窗口 ${monthRangeLabel} · 点击任意单元格查看工时明细与调整月度 FTE 预算`}
            columns={columns}
            rows={rows}
            legend={HEATMAP_LEGEND}
            selectedCell={
              selectedCell
                ? { rowId: selectedCell.deptCode, columnId: selectedCell.yearMonth }
                : undefined
            }
            onCellClick={({ rowId, columnId }) => setSelectedKey(`${rowId}::${columnId}`)}
          />
        )}
      </div>

      {/* Selected Cell Drilldown + Top Projects */}
      {selectedCell && selectedStatus && (
        <div style={cardStyle} data-testid="heatmap-cell-detail">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, fontSize: 13.5, fontVariantNumeric: 'tabular-nums' }}>
                {selectedCell.deptName} · {selectedCell.yearMonth}
              </span>
              <StatusPill tone={selectedStatus.tone}>{selectedStatus.label}</StatusPill>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="edit-selected-cell-budget-btn"
              disabled={loading}
              onClick={() =>
                onOpenBudgetModal({
                  deptCode: selectedCell.deptCode,
                  yearMonth: selectedCell.yearMonth,
                  headcountFte: selectedCell.headcountFte || undefined,
                  availableHours: selectedCell.availableHours || undefined,
                  lockVersion: selectedCell.budgetLockVersion,
                })
              }
            >
              {selectedCell.budgetConfigured ? '调整当月 FTE 预算' : '立即配置当月 FTE'}
            </Button>
          </div>

          {!selectedCell.budgetConfigured && selectedCell.configHint && (
            <Alert>{selectedCell.configHint}</Alert>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 16,
              fontSize: 12,
              color: CB_TOKENS.textSecondary,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>可用人力：{selectedCell.headcountFte > 0 ? `${selectedCell.headcountFte} FTE` : '未配置'}</span>
            <span>可用工时：{selectedCell.availableHours}h</span>
            <span>需求工时：{selectedCell.totalDemandHours}h</span>
            <span>已填报工时：{selectedCell.loggedHours}h</span>
            <span>排期预估工时：{selectedCell.plannedHours}h</span>
          </div>

          <div>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
              Top 占用项目清单
            </div>
            {selectedCell.topProjects.length === 0 ? (
              <div style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>
                该月暂无工时或排期任务占用记录
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {selectedCell.topProjects.map((proj) => (
                  <div
                    key={proj.projectId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '6px 10px',
                      borderRadius: 7,
                      border: CB_BORDER,
                      background: CB_TOKENS.surfaceMuted,
                      fontSize: 12,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    <span style={{ fontWeight: 500, color: CB_TOKENS.textPrimary }}>
                      {proj.projectName}
                    </span>
                    <span style={{ color: CB_TOKENS.textSecondary }}>
                      实报 {proj.loggedHours}h + 排期 {proj.plannedHours}h ={' '}
                      <strong style={{ color: CB_TOKENS.textPrimary }}>{proj.totalHours}h</strong> (
                      {proj.sharePct}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
