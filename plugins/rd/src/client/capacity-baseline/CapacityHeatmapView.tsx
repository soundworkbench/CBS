import React, { useMemo, useState } from 'react';
import {
  shiftYearMonth,
  UTILIZATION_BANDS,
  type CapacityDeptCode,
  type CapacityHeatmapCell,
  type CapacityHeatmapResponse,
} from '../../shared/capacity-baseline/index';
import {
  cardStyle,
  CB_BORDER,
  CB_TOKENS,
  HEATMAP_BAND_PALETTES,
  kpiTileStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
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

export const CapacityHeatmapView: React.FC<CapacityHeatmapViewProps> = ({
  heatmap,
  loading,
  startMonth,
  onChangeStartMonth,
  onOpenBudgetModal,
}) => {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const selectedCell: CapacityHeatmapCell | null = useMemo(() => {
    if (!heatmap) return null;
    if (selectedKey) {
      for (const row of heatmap.departments) {
        const hit = row.cells.find((c) => `${c.deptCode}::${c.yearMonth}` === selectedKey);
        if (hit) return hit;
      }
    }
    // Auto-select peak overloaded cell if present, else first configured cell
    for (const row of heatmap.departments) {
      const overloaded = row.cells.find((c) => c.isOverloaded);
      if (overloaded) return overloaded;
    }
    return heatmap.departments[0]?.cells[0] ?? null;
  }, [heatmap, selectedKey]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="capacity-heatmap-view">
      {/* Toolbar + Legend */}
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
          <button
            type="button"
            style={secondaryBtnStyle(loading)}
            disabled={loading}
            onClick={() => onChangeStartMonth(shiftYearMonth(startMonth, -3))}
          >
            ← 前移 3 月
          </button>
          <span
            style={{
              padding: '4px 10px',
              borderRadius: 7,
              border: CB_BORDER,
              background: CB_TOKENS.surfaceMuted,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            {heatmap?.months[0] ?? startMonth} ~{' '}
            {heatmap?.months[heatmap.months.length - 1] ?? shiftYearMonth(startMonth, 5)}
          </span>
          <button
            type="button"
            style={secondaryBtnStyle(loading)}
            disabled={loading}
            onClick={() => onChangeStartMonth(shiftYearMonth(startMonth, 3))}
          >
            后移 3 月 →
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {UTILIZATION_BANDS.map((band) => {
            const p = HEATMAP_BAND_PALETTES[band];
            return (
              <span
                key={band}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 11.5,
                  color: CB_TOKENS.textSecondary,
                }}
              >
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 3,
                    background: p.bg,
                    border: `1px solid ${p.border}`,
                  }}
                />
                {p.label}
              </span>
            );
          })}
          <button
            type="button"
            data-testid="open-budget-config-btn"
            style={primaryBtnStyle(loading)}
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
          </button>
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
              {heatmap.summary.peakCell
                ? `${heatmap.summary.peakCell.utilizationPct}%`
                : '—'}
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

      {/* Heatmap Matrix Table */}
      <div style={{ ...cardStyle, padding: 0, overflowX: 'auto' }}>
        <table
          data-testid="capacity-heatmap-table"
          style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720, fontSize: 12.5 }}
        >
          <thead>
            <tr style={{ background: CB_TOKENS.surfaceMuted, borderBottom: CB_BORDER }}>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600, width: 150 }}>
                研发专业组
              </th>
              {(heatmap?.months ?? []).map((ym) => (
                <th key={ym} style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 600 }}>
                  {ym}
                </th>
              ))}
              <th style={{ textAlign: 'right', padding: '10px 12px', fontWeight: 600, width: 92 }}>
                6 月均值
              </th>
            </tr>
          </thead>
          <tbody>
            {(heatmap?.departments ?? []).map((row) => (
              <tr key={row.deptCode} style={{ borderBottom: CB_BORDER }}>
                <td style={{ padding: '10px 12px', fontWeight: 600, color: CB_TOKENS.textPrimary }}>
                  <div>{row.deptName}</div>
                  {row.overloadedMonthCount > 0 && (
                    <div style={{ fontSize: 11, color: CB_TOKENS.danger, fontWeight: 500, marginTop: 2 }}>
                      {row.overloadedMonthCount} 个月超载
                    </div>
                  )}
                </td>
                {row.cells.map((cell) => {
                  const key = `${cell.deptCode}::${cell.yearMonth}`;
                  const isSelected =
                    selectedCell?.deptCode === cell.deptCode &&
                    selectedCell?.yearMonth === cell.yearMonth;
                  const palette = HEATMAP_BAND_PALETTES[cell.band];

                  return (
                    <td key={key} style={{ padding: 6, textAlign: 'center' }}>
                      <button
                        type="button"
                        data-testid={`heatmap-cell-${cell.deptCode}-${cell.yearMonth}`}
                        onClick={() => setSelectedKey(key)}
                        style={{
                          width: '100%',
                          padding: '8px 6px',
                          borderRadius: 8,
                          border: cell.budgetConfigured
                            ? `1px solid ${isSelected ? CB_TOKENS.brand : palette.border}`
                            : `1px dashed ${isSelected ? CB_TOKENS.brand : CB_TOKENS.borderStrong}`,
                          background: cell.budgetConfigured ? palette.bg : CB_TOKENS.surfaceMuted,
                          color: cell.budgetConfigured ? palette.text : CB_TOKENS.textSecondary,
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 3,
                          boxShadow: isSelected ? `0 0 0 1px ${CB_TOKENS.brand}` : 'none',
                        }}
                      >
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {cell.isOverloaded && (
                            <span
                              title="负荷超过 105%"
                              data-testid={`overload-dot-${cell.deptCode}-${cell.yearMonth}`}
                              style={{
                                width: 7,
                                height: 7,
                                borderRadius: 999,
                                background: CB_TOKENS.danger,
                                display: 'inline-block',
                              }}
                            />
                          )}
                          <span style={{ fontWeight: 700, fontSize: 13 }}>
                            {cell.budgetConfigured && cell.utilizationPct !== null
                              ? `${cell.utilizationPct}%`
                              : '待配置'}
                          </span>
                        </div>
                        <span style={{ fontSize: 11, opacity: 0.88 }}>
                          {cell.budgetConfigured
                            ? `${cell.totalDemandHours}/${cell.availableHours}h`
                            : cell.totalDemandHours > 0
                              ? `需求 ${cell.totalDemandHours}h`
                              : '点击配 FTE'}
                        </span>
                      </button>
                    </td>
                  );
                })}
                <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>
                  {row.avgUtilizationPct !== null ? `${row.avgUtilizationPct}%` : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Selected Cell Drilldown + Top Projects */}
      {selectedCell && (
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
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                {selectedCell.deptName} · {selectedCell.yearMonth}
              </span>
              {selectedCell.isOverloaded && (
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: CB_TOKENS.dangerSoft,
                    border: `1px solid ${CB_TOKENS.dangerBorder}`,
                    color: CB_TOKENS.danger,
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                >
                  超载告警 ({selectedCell.utilizationPct}%)
                </span>
              )}
              {!selectedCell.budgetConfigured && selectedCell.configHint && (
                <span style={{ fontSize: 12, color: CB_TOKENS.warning }}>
                  {selectedCell.configHint}
                </span>
              )}
            </div>
            <button
              type="button"
              data-testid="edit-selected-cell-budget-btn"
              style={secondaryBtnStyle(loading)}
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
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: CB_TOKENS.textSecondary }}>
            <span>可用人力：{selectedCell.headcountFte > 0 ? `${selectedCell.headcountFte} FTE` : '未配置'}</span>
            <span>可用工时：{selectedCell.availableHours}h</span>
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
