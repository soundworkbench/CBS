import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  CollectionView,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import {
  BASELINE_GATE_CODES,
  BASELINE_GATE_LABELS,
  type BaselineGateCode,
  type BaselineProjectOption,
  type BigIntId,
  type ScheduleBaselineComparisonResponse,
  type ScheduleBaselineFreezeInput,
} from '../../shared/capacity-baseline/index';

type ScheduleBaselineComparisonNode = ScheduleBaselineComparisonResponse['nodes'][number];

const LIST_ONLY_MODES: readonly ['list'] = ['list'];
const BASELINE_EXPORTABLE = { fileName: '计划基线偏差对比.csv' } as const;
const getBaselineNodeId = (node: ScheduleBaselineComparisonNode) => `${node.nodeKey}-${node.nodeCode}`;
import {
  cardStyle,
  CB_TOKENS,
  formatSlipDaysLabel,
  formatTimestampShort,
  inputControlStyle,
  kpiTileStyle,
  varianceBadgeMeta,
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

  const columns = useMemo<readonly CollectionColumnOption<ScheduleBaselineComparisonNode>[]>(() => [
    {
      key: 'node',
      label: '阶段 / 节点',
      primary: true,
      minWidth: 180,
      filter: 'text',
      filterValueGetter: (node) => `${node.nodeName} ${node.nodeCode} ${node.stageLabel ?? ''}`.trim(),
      render: (node) => (
        <div data-testid={`baseline-row-${node.nodeCode}`}>
          <div style={{ fontWeight: 600, color: CB_TOKENS.textPrimary }}>{node.nodeName}</div>
          <div style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>
            {node.nodeCode}
            {node.stageLabel ? ` · ${node.stageLabel}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'baselinePlannedEnd',
      label: '冻结基线日',
      align: 'center',
      width: 120,
      minWidth: 108,
      filter: 'text',
      filterValueGetter: (node) => node.baselinePlannedEnd ?? '',
      render: (node) => <span style={{ fontFamily: 'monospace' }}>{node.baselinePlannedEnd ?? '—'}</span>,
    },
    {
      key: 'currentPlannedEnd',
      label: '当前计划日',
      align: 'center',
      width: 120,
      minWidth: 108,
      filter: 'text',
      filterValueGetter: (node) => node.currentPlannedEnd ?? '',
      render: (node) => <span style={{ fontFamily: 'monospace' }}>{node.currentPlannedEnd ?? '—'}</span>,
    },
    {
      key: 'actualEnd',
      label: '实际完成日',
      align: 'center',
      width: 120,
      minWidth: 108,
      filter: 'text',
      filterValueGetter: (node) => node.actualEnd ?? '',
      render: (node) => <span style={{ fontFamily: 'monospace' }}>{node.actualEnd ?? '—'}</span>,
    },
    {
      key: 'slipDays',
      label: '相对基线偏差',
      align: 'center',
      width: 120,
      minWidth: 108,
      filter: 'number',
      filterValueGetter: (node) => node.slipDays,
      render: (node) => {
        const slipColor =
          node.slipDays === null
            ? CB_TOKENS.textSecondary
            : node.slipDays > 0
              ? CB_TOKENS.danger
              : node.slipDays < 0
                ? CB_TOKENS.success
                : CB_TOKENS.textPrimary;
        return (
          <span
            data-testid={`slip-days-${node.nodeCode}`}
            style={{ fontWeight: 700, fontFamily: 'monospace', color: slipColor }}
          >
            {formatSlipDaysLabel(node.slipDays)}
          </span>
        );
      },
    },
    {
      key: 'varianceStatus',
      label: '状态判定',
      align: 'center',
      width: 112,
      minWidth: 100,
      filter: 'text',
      filterValueGetter: (node) => varianceBadgeMeta(node.varianceStatus).label,
      render: (node) => {
        const badge = varianceBadgeMeta(node.varianceStatus);
        return <StatusPill tone={badge.tone}>{badge.label}</StatusPill>;
      },
    },
  ], []);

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

        <Button
          type="button"
          size="sm"
          data-testid="toggle-freeze-baseline-btn"
          disabled={!selectedProjectId || freezing || loading}
          onClick={() => setShowFreezeForm((prev) => !prev)}
        >
          {showFreezeForm ? '收起冻结表单' : '冻结当前计划基线'}
        </Button>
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
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={freezing}
              onClick={() => setShowFreezeForm(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              data-testid="confirm-freeze-baseline-btn"
              disabled={freezing}
            >
              {freezing ? '冻结写入中…' : '确认冻结基线快照'}
            </Button>
          </div>
        </form>
      )}

      {/* Hidden Slip Alert Banner */}
      {summary?.hasHiddenSlipAlert && (
        <Alert
          variant="destructive"
          data-testid="hidden-slip-alert-banner"
          style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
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
        </Alert>
      )}

      {/* Summary KPI Strip */}
      {comparison && summary && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <div style={kpiTileStyle}>
            <span style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>当前生效基线</span>
            <span style={{ fontSize: 16, fontWeight: 700, color: CB_TOKENS.brand }}>
              {comparison.baseline ? comparison.baseline.baselineTag : '尚未冻结'}
            </span>
            {comparison.baseline && (
              <span style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>
                {comparison.baseline.frozenByName} · {formatTimestampShort(comparison.baseline.frozenAt)}
              </span>
            )}
          </div>

          <div style={kpiTileStyle}>
            <span style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>总体承诺达成率</span>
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
            <span style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>
              按期/提前 {summary.onTimeOrAheadCount} / 可比 {summary.comparableMilestones} 节点
            </span>
          </div>

          <div style={kpiTileStyle}>
            <span style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>最大延期节点</span>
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
            <span style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>
              {summary.maxSlipNode ? summary.maxSlipNode.nodeName : '全部节点受控'}
            </span>
          </div>
        </div>
      )}

      {/* Variance Comparison Table */}
      <div data-testid="baseline-variance-table">
        <CollectionView<ScheduleBaselineComparisonNode>
          label="计划基线偏差对比"
          manual
          items={comparison?.nodes ?? []}
          getItemId={getBaselineNodeId}
          totalCount={comparison?.nodes.length ?? 0}
          columns={columns}
          modes={LIST_ONLY_MODES}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          exportable={BASELINE_EXPORTABLE}
          loading={loading && (!comparison || comparison.nodes.length === 0)}
          loadingMessage="正在加载计划基线对比…"
          emptyTitle="暂无可对比的流程节点数据"
        />
      </div>
    </div>
  );
};
