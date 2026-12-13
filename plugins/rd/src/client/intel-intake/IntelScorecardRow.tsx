import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  GitPullRequestCreate,
} from 'lucide-react';
import {
  computeWeightedScore,
  INTEL_CATEGORY_LABELS,
  INTEL_SOURCE_CHANNEL_LABELS,
  INTEL_STATUS_LABELS,
  type IntelScoreDimensions,
  type IntelSignalRecord,
  type IntelStatus,
} from '../../shared/intel-intake/index';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  getScoreBarColor,
  INPUT_STYLE,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './intelIntakeStyles';

export type EditableIntelStatus = Extract<
  IntelStatus,
  'new' | 'triaging' | 'shortlisted' | 'parked'
>;

export type IntelDraftScore = IntelScoreDimensions & {
  status: EditableIntelStatus;
};

export interface IntelScorecardRowProps {
  row: IntelSignalRecord;
  isExpanded: boolean;
  isBusy: boolean;
  draft?: IntelDraftScore;
  onToggleExpand: (row: IntelSignalRecord) => void;
  onUpdateDraft: (
    id: number,
    key: keyof IntelScoreDimensions | 'status',
    value: number | string,
  ) => void;
  onSaveScore: (row: IntelSignalRecord) => void;
  onConvert: (row: IntelSignalRecord, targetType: 'requirement' | 'project') => void;
}

export function IntelScorecardRow({
  row,
  isExpanded,
  isBusy,
  draft,
  onToggleExpand,
  onUpdateDraft,
  onSaveScore,
  onConvert,
}: IntelScorecardRowProps) {
  const isConverted = row.status === 'converted_req' || row.status === 'converted_project';
  const livePreviewScore = draft ? computeWeightedScore(draft) : row.weighted_score;

  return (
    <React.Fragment>
      <tr
        data-testid={`intel-row-${row.id}`}
        style={{
          borderBottom: BORDER_SUBTLE,
          backgroundColor: isExpanded ? SURFACE_MUTED : SURFACE_BASE,
        }}
      >
        <td style={{ padding: '10px 8px' }}>
          <button
            type="button"
            aria-label={`展开评分卡 ${row.signal_code}`}
            data-testid={`btn-expand-${row.id}`}
            onClick={() => onToggleExpand(row)}
            style={{ ...BTN_SECONDARY_STYLE, padding: 3 }}
          >
            {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        </td>
        <td style={{ padding: '10px' }}>
          <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>{row.signal_code}</div>
          <div style={{ fontSize: 11.5, color: TEXT_MUTED }}>
            {INTEL_SOURCE_CHANNEL_LABELS[row.source_channel]}
          </div>
        </td>
        <td style={{ padding: '10px' }}>
          <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{row.product_line}</div>
          <div style={{ fontSize: 11.5, color: TEXT_MUTED }}>
            {INTEL_CATEGORY_LABELS[row.category]}
          </div>
        </td>
        <td style={{ padding: '10px' }}>
          <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{row.title}</div>
          {row.summary && (
            <div style={{ fontSize: 11.5, color: TEXT_MUTED, marginTop: 2 }}>{row.summary}</div>
          )}
          {row.source_url && (
            <a
              href={row.source_url}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                fontSize: 11.5,
                color: 'var(--cs-brand)',
                marginTop: 2,
                textDecoration: 'none',
              }}
            >
              来源链接 <ArrowUpRight size={11} />
            </a>
          )}
        </td>
        <td style={{ padding: '10px' }}>
          <div
            data-testid={`intel-score-${row.id}`}
            style={{ fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 4 }}
          >
            {row.weighted_score.toFixed(1)}
          </div>
          <div
            style={{
              width: '100%',
              height: 6,
              borderRadius: 99,
              backgroundColor: 'var(--cs-border-subtle)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${Math.min(Math.max(row.weighted_score, 0), 100)}%`,
                height: '100%',
                backgroundColor: getScoreBarColor(row.weighted_score),
              }}
            />
          </div>
        </td>
        <td style={{ padding: '10px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <StatusDot status={row.status} />
            <span>{INTEL_STATUS_LABELS[row.status]}</span>
          </span>
          {row.linked_requirement_id && (
            <div style={{ fontSize: 11, color: 'var(--cs-success-fg)', marginTop: 2 }}>
              需求 #{row.linked_requirement_id}
            </div>
          )}
        </td>
        <td style={{ padding: '10px', textAlign: 'right' }}>
          <button type="button" onClick={() => onToggleExpand(row)} style={BTN_SECONDARY_STYLE}>
            {isExpanded ? '收起' : '评分 / 转化'}
          </button>
        </td>
      </tr>

      {isExpanded && draft && (
        <tr data-testid={`intel-expanded-${row.id}`} style={{ borderBottom: BORDER_SUBTLE }}>
          <td colSpan={7} style={{ padding: 14, backgroundColor: SURFACE_MUTED }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, color: TEXT_PRIMARY }}>
                  Aha! 风格四维价值评分卡（战略 35% · 收益 35% · 紧迫 20% · 省力 10%）
                </div>
                <div style={{ fontSize: 12.5, color: TEXT_SECONDARY }}>
                  实时预览分：
                  <strong
                    data-testid={`live-score-${row.id}`}
                    style={{ color: TEXT_PRIMARY, marginLeft: 4 }}
                  >
                    {livePreviewScore.toFixed(1)}
                  </strong>
                  {' / 100'}
                </div>
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 12,
                }}
              >
                <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                  战略契合度：{draft.score_strategic}
                  <input
                    type="range"
                    aria-label="战略契合度"
                    data-testid={`slider-strategic-${row.id}`}
                    min={1}
                    max={5}
                    value={draft.score_strategic}
                    onChange={(e) =>
                      onUpdateDraft(row.id, 'score_strategic', Number(e.target.value))
                    }
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                  商业收益潜力：{draft.score_revenue}
                  <input
                    type="range"
                    aria-label="商业收益潜力"
                    data-testid={`slider-revenue-${row.id}`}
                    min={1}
                    max={5}
                    value={draft.score_revenue}
                    onChange={(e) =>
                      onUpdateDraft(row.id, 'score_revenue', Number(e.target.value))
                    }
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                  市场紧迫性：{draft.score_urgency}
                  <input
                    type="range"
                    aria-label="市场紧迫性"
                    data-testid={`slider-urgency-${row.id}`}
                    min={1}
                    max={5}
                    value={draft.score_urgency}
                    onChange={(e) =>
                      onUpdateDraft(row.id, 'score_urgency', Number(e.target.value))
                    }
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ fontSize: 12, color: TEXT_PRIMARY }}>
                  投入难度（越小越省力）：{draft.score_effort}
                  <input
                    type="range"
                    aria-label="投入难度"
                    data-testid={`slider-effort-${row.id}`}
                    min={1}
                    max={5}
                    value={draft.score_effort}
                    onChange={(e) =>
                      onUpdateDraft(row.id, 'score_effort', Number(e.target.value))
                    }
                    style={{ width: '100%' }}
                  />
                </label>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {!isConverted && (
                    <RdSelect
                      aria-label="流转状态"
                      value={draft.status}
                      onValueChange={(nextValue) => onUpdateDraft(row.id, 'status', nextValue)}
                      style={{ ...INPUT_STYLE, width: 140 }}
                      options={[
                        { value: 'new', label: '新录入' },
                        { value: 'triaging', label: '初筛评估中' },
                        { value: 'shortlisted', label: '高价值入围' },
                        { value: 'parked', label: '暂缓搁置' },
                      ]}
                    />
                  )}
                  <button
                    type="button"
                    data-testid={`btn-save-score-${row.id}`}
                    disabled={isBusy}
                    onClick={() => onSaveScore(row)}
                    style={BTN_SECONDARY_STYLE}
                  >
                    {isBusy ? '提交中...' : '保存评分'}
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    data-testid={`btn-convert-req-${row.id}`}
                    disabled={isBusy || isConverted}
                    onClick={() => onConvert(row, 'requirement')}
                    style={BTN_SECONDARY_STYLE}
                  >
                    <GitPullRequestCreate size={14} />
                    {row.status === 'converted_req' ? '已转研发需求' : '一键转研发需求'}
                  </button>
                  <button
                    type="button"
                    data-testid={`btn-convert-proj-${row.id}`}
                    disabled={isBusy || isConverted}
                    onClick={() => onConvert(row, 'project')}
                    style={BTN_SECONDARY_STYLE}
                  >
                    <FolderPlus size={14} />
                    {row.status === 'converted_project' ? '已转立项池' : '转入立项池'}
                  </button>
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </React.Fragment>
  );
}
