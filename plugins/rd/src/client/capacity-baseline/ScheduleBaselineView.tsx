import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  BASELINE_GATE_CODES,
  BASELINE_GATE_LABELS,
  type BaselineGateCode,
  type BaselineProjectOption,
  type BigIntId,
  type ScheduleBaselineComparisonResponse,
  type ScheduleBaselineFreezeInput,
} from '../../shared/capacity-baseline/index';
import {
  cardStyle,
  CB_BORDER,
  CB_TOKENS,
  formatSlipDaysLabel,
  formatTimestampShort,
  inputControlStyle,
  kpiTileStyle,
  primaryBtnStyle,
  secondaryBtnStyle,
  varianceBadgePalette,
} from './capacityBaselineStyles';

export interface ScheduleBaselineViewProps {
  projects: BaselineProjectOption[];
  selectedProjectId: BigIntId | null;
  selectedBaselineId: BigIntId | null;
  comparison: ScheduleBaselineComparisonResponse | null;
  loading: boolean;
  freezing: boolean;
  onSelectProject: (projectId: BigIntId) => void;
  onSelectBaseline: (baselineId: BigIntId) => void;
  onFreezeBaseline: (payload: ScheduleBaselineFreezeInput) => Promise<void> | void;
}

export const ScheduleBaselineView: React.FC<ScheduleBaselineViewProps> = ({
  projects,
  selectedProjectId,
  selectedBaselineId,
  comparison,
  loading,
  freezing,
  onSelectProject,
  onSelectBaseline,
  onFreezeBaseline,
}) => {
  const [showFreezeForm, setShowFreezeForm] = useState(false);
  const [gateCode, setGateCode] = useState<BaselineGateCode>('PDCP');
  const [baselineTag, setBaselineTag] = useState('');
  const [notes, setNotes] = useState('');

  const handleFreezeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    await onFreezeBaseline({
      projectId: selectedProjectId,
      gateCode,
      baselineTag: baselineTag.trim() || undefined,
      notes: notes.trim(),
    });
    setBaselineTag('');
    setNotes('');
    setShowFreezeForm(false);
  };

  const summary = comparison?.summary ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="schedule-baseline-view">
      {/* Project + Baseline Picker & Freeze Action */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <span style={{ color: CB_TOKENS.textSecondary }}>目标项目</span>
            <RdSelect
              data-testid="baseline-project-select"
              value={selectedProjectId !== null ? String(selectedProjectId) : ''}
              onValueChange={(nextValue) => {
                const raw = nextValue;
                const matched = projects.find((p) => String(p.projectId) === raw);
                if (matched) onSelectProject(matched.projectId);
              }}
              style={{ ...inputControlStyle, minWidth: 200 }}
              options={[
                ...(projects.length === 0 ? [{ value: '', label: '暂无项目' }] : []),
                ...projects.map((p) => ({
                  value: String(p.projectId),
                  label: `${p.projectName} (${p.projectCode}) ${p.activeBaselineTag ? ` · ${p.activeBaselineTag}` : ''}`,
                })),
              ]}
            />
          </label>

          {comparison && comparison.availableBaselines.length > 0 && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>对比基线</span>
              <RdSelect
                data-testid="baseline-version-select"
                value={
                  selectedBaselineId !== null
                    ? String(selectedBaselineId)
                    : comparison.baseline
                      ? String(comparison.baseline.id)
                      : ''
                }
                onValueChange={(nextValue) => {
                  const raw = nextValue;
                  const matched = comparison.availableBaselines.find((b) => String(b.id) === raw);
                  if (matched) onSelectBaseline(matched.id);
                }}
                style={{ ...inputControlStyle, minWidth: 160 }}
                options={comparison.availableBaselines.map((b) => ({
                    value: String(b.id),
                    label: `${b.baselineTag} (${b.gateCode})${b.isActive ? ' · 当前生效' : ''}`,
                  }))}
              />
            </label>
          )}
        </div>

        <button
          type="button"
          data-testid="toggle-freeze-baseline-btn"
          style={primaryBtnStyle(!selectedProjectId || freezing || loading)}
          disabled={!selectedProjectId || freezing || loading}
          onClick={() => setShowFreezeForm((prev) => !prev)}
        >
          {showFreezeForm ? '收起冻结表单' : '冻结当前计划基线'}
        </button>
      </div>

      {/* Inline Freeze Form */}
      {showFreezeForm && selectedProjectId && (
        <form
          onSubmit={handleFreezeSubmit}
          data-testid="freeze-baseline-form"
          style={{
            ...cardStyle,
            background: CB_TOKENS.surfaceMuted,
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 13 }}>
            一键冻结当前节点计划日期（冻结后永久只读不可篡改）
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>评审关口</span>
              <RdSelect
                data-testid="freeze-gate-select"
                value={gateCode}
                onValueChange={(nextValue) => setGateCode(nextValue as BaselineGateCode)}
                style={inputControlStyle}
                options={BASELINE_GATE_CODES.map((code) => ({ value: code, label: BASELINE_GATE_LABELS[code] }))}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>基线标签（留空自动编号）</span>
              <input
                data-testid="freeze-tag-input"
                type="text"
                value={baselineTag}
                onChange={(e) => setBaselineTag(e.target.value)}
                placeholder={`${gateCode}-BL1`}
                style={inputControlStyle}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>冻结说明</span>
              <input
                data-testid="freeze-notes-input"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="例如：PDCP 评审通过，锁定开发与验证计划"
                style={inputControlStyle}
              />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              style={secondaryBtnStyle(freezing)}
              disabled={freezing}
              onClick={() => setShowFreezeForm(false)}
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="confirm-freeze-baseline-btn"
              style={primaryBtnStyle(freezing)}
              disabled={freezing}
            >
              {freezing ? '冻结写入中…' : '确认冻结基线快照'}
            </button>
          </div>
        </form>
      )}

      {/* Hidden Slip Alert Banner (thin full border, zero thick left color bar) */}
      {summary?.hasHiddenSlipAlert && (
        <div
          role="alert"
          data-testid="hidden-slip-alert-banner"
          style={{
            padding: '10px 12px',
            borderRadius: 9,
            border: `1px solid ${CB_TOKENS.dangerBorder}`,
            background: CB_TOKENS.dangerSoft,
            color: CB_TOKENS.danger,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 12.5 }}>
            隐藏滑坡告警：检测到 {summary.hiddenSlipCount} 个节点静默推迟计划日（当前节点延期显示为 0）
          </div>
          {summary.hiddenSlipAlerts.map((alert) => (
            <div key={alert.nodeCode} style={{ fontSize: 12 }}>
              • <strong>{alert.nodeName}</strong>（{alert.nodeCode}）：基线 {alert.baselinePlannedEnd}{' '}
              → 当前计划 {alert.currentPlannedEnd}（<strong>+{alert.slipDays}d</strong>）
            </div>
          ))}
        </div>
      )}

      {/* Summary KPI Strip */}
      {comparison && summary && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <div style={kpiTileStyle}>
            <span style={{ fontSize: 11.5, color: CB_TOKENS.textSecondary }}>当前生效基线</span>
            <span style={{ fontSize: 16, fontWeight: 700, color: CB_TOKENS.brand }}>
              {comparison.baseline ? comparison.baseline.baselineTag : '尚未冻结'}
            </span>
            {comparison.baseline && (
              <span style={{ fontSize: 11, color: CB_TOKENS.textSecondary }}>
                {comparison.baseline.frozenByName} · {formatTimestampShort(comparison.baseline.frozenAt)}
              </span>
            )}
          </div>

          <div style={kpiTileStyle}>
            <span style={{ fontSize: 11.5, color: CB_TOKENS.textSecondary }}>总体承诺达成率</span>
            <span
              data-testid="baseline-achievement-rate"
              style={{
                fontSize: 18,
                fontWeight: 700,
                color:
                  summary.commitmentAchievementRatePct !== null &&
                  summary.commitmentAchievementRatePct < 80
                    ? CB_TOKENS.danger
                    : CB_TOKENS.success,
              }}
            >
              {summary.commitmentAchievementRatePct !== null
                ? `${summary.commitmentAchievementRatePct}%`
                : '—'}
            </span>
            <span style={{ fontSize: 11, color: CB_TOKENS.textSecondary }}>
              按期/提前 {summary.onTimeOrAheadCount} / 可比 {summary.comparableMilestones} 节点
            </span>
          </div>

          <div style={kpiTileStyle}>
            <span style={{ fontSize: 11.5, color: CB_TOKENS.textSecondary }}>最大延期节点</span>
            <span
              data-testid="baseline-max-slip"
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: summary.maxSlipDays > 0 ? CB_TOKENS.danger : CB_TOKENS.success,
              }}
            >
              {summary.maxSlipNode ? `+${summary.maxSlipNode.slipDays}d` : '0d'}
            </span>
            <span style={{ fontSize: 11, color: CB_TOKENS.textSecondary }}>
              {summary.maxSlipNode ? summary.maxSlipNode.nodeName : '全部节点受控'}
            </span>
          </div>
        </div>
      )}

      {/* Variance Comparison Table */}
      <div style={{ ...cardStyle, padding: 0, overflowX: 'auto' }}>
        <table
          data-testid="baseline-variance-table"
          style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720, fontSize: 12.5 }}
        >
          <thead>
            <tr style={{ background: CB_TOKENS.surfaceMuted, borderBottom: CB_BORDER }}>
              <th style={{ textAlign: 'left', padding: '10px 12px', fontWeight: 600 }}>阶段 / 节点</th>
              <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 600 }}>冻结基线日</th>
              <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 600 }}>当前计划日</th>
              <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 600 }}>实际完成日</th>
              <th style={{ textAlign: 'center', padding: '10px 8px', fontWeight: 600 }}>相对基线偏差</th>
              <th style={{ textAlign: 'center', padding: '10px 12px', fontWeight: 600 }}>状态判定</th>
            </tr>
          </thead>
          <tbody>
            {!comparison || comparison.nodes.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  style={{ padding: 20, textAlign: 'center', color: CB_TOKENS.textSecondary }}
                >
                  {loading ? '正在加载基线偏差数据…' : '暂无可对比的流程节点数据'}
                </td>
              </tr>
            ) : (
              comparison.nodes.map((node) => {
                const badge = varianceBadgePalette(node.varianceStatus);
                const slipColor =
                  node.slipDays === null
                    ? CB_TOKENS.textSecondary
                    : node.slipDays > 0
                      ? CB_TOKENS.danger
                      : node.slipDays < 0
                        ? CB_TOKENS.success
                        : CB_TOKENS.textPrimary;

                return (
                  <tr
                    key={`${node.nodeKey}-${node.nodeCode}`}
                    data-testid={`baseline-row-${node.nodeCode}`}
                    style={{ borderBottom: CB_BORDER }}
                  >
                    <td style={{ padding: '9px 12px' }}>
                      <div style={{ fontWeight: 600, color: CB_TOKENS.textPrimary }}>
                        {node.nodeName}
                      </div>
                      <div style={{ fontSize: 11, color: CB_TOKENS.textSecondary }}>
                        {node.nodeCode}
                        {node.stageLabel ? ` · ${node.stageLabel}` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center', fontFamily: 'monospace' }}>
                      {node.baselinePlannedEnd ?? '—'}
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center', fontFamily: 'monospace' }}>
                      {node.currentPlannedEnd ?? '—'}
                    </td>
                    <td style={{ padding: '9px 8px', textAlign: 'center', fontFamily: 'monospace' }}>
                      {node.actualEnd ?? '—'}
                    </td>
                    <td
                      data-testid={`slip-days-${node.nodeCode}`}
                      style={{
                        padding: '9px 8px',
                        textAlign: 'center',
                        fontWeight: 700,
                        fontFamily: 'monospace',
                        color: slipColor,
                      }}
                    >
                      {formatSlipDaysLabel(node.slipDays)}
                    </td>
                    <td style={{ padding: '9px 12px', textAlign: 'center' }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '2px 8px',
                          borderRadius: 999,
                          border: `1px solid ${badge.border}`,
                          background: badge.bg,
                          color: badge.text,
                          fontSize: 11.5,
                          fontWeight: 600,
                        }}
                      >
                        {badge.label}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
