import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  INSIGHT_CONVERT_TARGET_LABELS,
  INSIGHT_REC_DEFAULT_TARGET,
  INSIGHT_REC_STATUS_LABELS,
  INSIGHT_REC_TYPE_LABELS,
  type InsightRecommendationRecord,
} from '../../shared/insight-actions/index';
import {
  BORDER_SUBTLE,
  BTN_GHOST_STYLE,
  BTN_SECONDARY_STYLE,
  getPriorityBadgeStyle,
  getStatusPillStyle,
  INPUT_COMPACT_STYLE,
  REC_CARD_STYLE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './insightActionsStyles';

export interface ProjectOption {
  id: string;
  name: string;
  productLine?: string;
}

export interface RecommendationCardProps {
  rec: InsightRecommendationRecord;
  busy: boolean;
  canWrite?: boolean;
  projects?: ProjectOption[];
  onAdopt: (rec: InsightRecommendationRecord, opts?: { project_id?: string }) => void;
  onAdoptToRequirement?: (rec: InsightRecommendationRecord, opts?: { project_id?: string }) => void;
  promotion?: React.ReactNode;
  convertedReqCode?: string;
  onSnooze: (rec: InsightRecommendationRecord) => void;
  onDismiss: (rec: InsightRecommendationRecord, reason: string) => void;
  onReopen: (rec: InsightRecommendationRecord) => void;
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function convertedDocumentHref(rec: InsightRecommendationRecord): string | undefined {
  const code = rec.converted_target_code?.trim();
  if (!code) return;
  switch (rec.converted_target_type) {
    case 'ecr':
      return `#plm/ecn?subTab=ecr&ecrId=${encodeURIComponent(code)}`;
    case 'requirement':
      return `#plm/quality?subTab=rtm&reqNo=${encodeURIComponent(code)}`;
    case 'ipd_task':
      return `#tasks?taskCode=${encodeURIComponent(code)}`;
  }
}

export function ConvertedDocumentAction({ rec }: { rec: InsightRecommendationRecord }) {
  const [feedback, setFeedback] = useState('');
  const href = convertedDocumentHref(rec);
  const code = rec.converted_target_code?.trim();
  if (href) return <a href={href} style={BTN_SECONDARY_STYLE}>打开单据</a>;
  if (!code) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('已复制单号');
    } catch {
      setFeedback('无法复制，请选中单号手动复制');
    }
  };
  return <>
    <button type="button" style={BTN_SECONDARY_STYLE} onClick={() => void copy()}>复制单号</button>
    {feedback && <span role="status">{feedback}</span>}
  </>;
}

export function RecommendationCard({
  rec,
  busy,
  canWrite = true,
  projects,
  onAdopt,
  onAdoptToRequirement,
  promotion,
  convertedReqCode,
  onSnooze,
  onDismiss,
  onReopen,
}: RecommendationCardProps) {
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissReason, setDismissReason] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');

  const needsProject = rec.rec_type === 'tender_compliance';
  const selectedProject = projects?.find((project) => project.id === selectedProjectId);
  const projectId = projects?.length ? selectedProject?.id : selectedProjectId.trim();
  const adoptDisabled = busy || (needsProject && !projectId);
  const projectStatusId = `rec-project-status-${rec.id}`;
  const defaultTargetLabel = INSIGHT_CONVERT_TARGET_LABELS[INSIGHT_REC_DEFAULT_TARGET[rec.rec_type]];

  const handleConfirmDismiss = () => {
    const trimmed = dismissReason.trim();
    if (trimmed.length < 2) return;
    onDismiss(rec, trimmed);
    setDismissOpen(false);
    setDismissReason('');
  };

  return (
    <article data-testid={`rec-card-${rec.id}`} style={REC_CARD_STYLE}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <span style={getPriorityBadgeStyle(rec.priority)}>{rec.priority}</span>
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 500,
              color: TEXT_SECONDARY,
              backgroundColor: SURFACE_MUTED,
              border: BORDER_SUBTLE,
              borderRadius: 4,
              padding: '2px 7px',
            }}
          >
            {INSIGHT_REC_TYPE_LABELS[rec.rec_type]}
          </span>
          <span style={{ fontSize: 11.5, color: TEXT_MUTED }}>
            {rec.rec_code} · {rec.product_line}
            {rec.target_model_or_sap ? ` · ${rec.target_model_or_sap}` : ''}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 11.5, color: TEXT_MUTED }}>
            置信度 {rec.confidence_score}% · {rec.signal_count} 条信号
          </span>
          <span data-testid={`rec-status-${rec.id}`} style={getStatusPillStyle(rec.status)}>
            {INSIGHT_REC_STATUS_LABELS[rec.status]}
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>{rec.title}</div>
        <div style={{ fontSize: 12.5, color: TEXT_SECONDARY, lineHeight: 1.55 }}>{rec.rationale}</div>
        <div style={{ fontSize: 12.5, color: TEXT_PRIMARY, lineHeight: 1.5 }}>
          <span style={{ color: TEXT_MUTED }}>建议行动：</span>
          {rec.recommended_action}
        </div>
      </div>

      {rec.comparison_json && (
        <div
          style={{
            backgroundColor: SURFACE_MUTED,
            border: BORDER_SUBTLE,
            borderRadius: 6,
            padding: '8px 10px',
            fontSize: 12,
            color: TEXT_SECONDARY,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>
            竞品与本库差距：{rec.comparison_json.summary}
          </div>
          {rec.comparison_json.competitorHighlight && (
            <div>竞品亮点：{rec.comparison_json.competitorHighlight}</div>
          )}
          {rec.comparison_json.referenceBaseline && (
            <div>基准产品基线：{rec.comparison_json.referenceBaseline}</div>
          )}
          {Array.isArray(rec.comparison_json.gapMetrics) && rec.comparison_json.gapMetrics.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
              {rec.comparison_json.gapMetrics.map((m, idx) => (
                <span
                  key={`${m.metric}-${idx}`}
                  style={{
                    border: BORDER_SUBTLE,
                    borderRadius: 4,
                    padding: '2px 6px',
                    backgroundColor: 'var(--card)',
                    fontSize: 11.5,
                  }}
                >
                  {m.metric}：竞品 {m.competitor} vs 基准产品 {m.reference}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div>
        <button
          type="button"
          data-testid={`btn-toggle-evidence-${rec.id}`}
          onClick={() => setEvidenceOpen((prev) => !prev)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            background: 'none',
            border: 'none',
            padding: 0,
            color: TEXT_SECONDARY,
            fontSize: 12,
            cursor: 'pointer',
            fontWeight: 500,
          }}
        >
          {evidenceOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          依据来源证据（{rec.evidence_json.length} 条真实记录）
        </button>

        {evidenceOpen && (
          <ul
            data-testid={`evidence-list-${rec.id}`}
            style={{
              margin: '6px 0 0',
              padding: '8px 10px 8px 24px',
              backgroundColor: SURFACE_MUTED,
              border: BORDER_SUBTLE,
              borderRadius: 6,
              fontSize: 12,
              color: TEXT_SECONDARY,
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            {rec.evidence_json.map((ev, idx) => (
              <li key={`${ev.section}-${ev.entityId}-${idx}`}>
                <span style={{ color: TEXT_MUTED }}>[{ev.section}]</span> {ev.title}
                {ev.entityId.startsWith('ref:') ? ` ${ev.entityId}` : ''}
                {ev.publishedAt ? ` (${ev.publishedAt.slice(0, 10)})` : ''}
                {isSafeHttpUrl(ev.url) && (
                  <a
                    href={ev.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2,
                      marginLeft: 6,
                      color: 'var(--primary)',
                      textDecoration: 'none',
                    }}
                  >
                    洞察详情 <ExternalLink size={11} />
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingTop: 8,
          borderTop: BORDER_SUBTLE,
        }}
      >
        {rec.status === 'adopted' ? (
          <div
            data-testid={`adopted-tracker-${rec.id}`}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--cs-success-fg)',
              fontWeight: 500,
            }}
          >
            <CheckCircle2 size={14} />
            <span>
              已转化为{' '}
              {rec.converted_target_type
                ? INSIGHT_CONVERT_TARGET_LABELS[rec.converted_target_type]
                : '研发单据'}{' '}
              <strong>{rec.converted_target_code || `#${rec.converted_target_id ?? ''}`}</strong>
              {rec.decided_by_name ? ` · 决策角色：${rec.decided_by_name}` : ''}
            </span>
            <ConvertedDocumentAction rec={rec} />
          </div>
        ) : rec.status === 'open' ? ((canWrite || Boolean(onAdoptToRequirement) || promotion) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, width: '100%' }}>
            {canWrite && needsProject && (
              projects && projects.length > 0 ? (
                <RdSelect
                  aria-label="选择关联研发项目"
                  data-testid={`select-project-${rec.id}`}
                  value={selectedProject?.id ?? ''}
                  onValueChange={(nextValue) => setSelectedProjectId(nextValue)}
                  style={{ ...INPUT_COMPACT_STYLE, minWidth: 180 }}
                  options={[
                    { value: '', label: '请选择关联项目' },
                    ...projects.map((p) => ({ value: p.id, label: `${p.name} (${p.id})` })),
                  ]}
                />
              ) : (
                <input
                  type="text"
                  aria-label="输入关联研发项目 ID"
                  data-testid={`input-project-${rec.id}`}
                  placeholder="输入关联项目 ID（必填）"
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  style={{ ...INPUT_COMPACT_STYLE, width: 190 }}
                />
              )
            )}

            {canWrite && (
              <button
                type="button"
                data-testid={`btn-adopt-${rec.id}`}
                disabled={adoptDisabled}
                aria-describedby={needsProject ? projectStatusId : undefined}
                onClick={() =>
                  onAdopt(rec, needsProject ? { project_id: projectId } : undefined)
                }
                style={{
                  ...BTN_SECONDARY_STYLE,
                  borderColor: 'var(--border)',
                  fontWeight: 600,
                  opacity: adoptDisabled ? 0.55 : 1,
                }}
              >
                <CheckCircle2 size={13} />
                采纳并一键转化（{defaultTargetLabel}）
              </button>
            )}
            {promotion}
            {onAdoptToRequirement && (
              <button
                type="button"
                data-testid={`btn-adopt-req-${rec.id}`}
                disabled={busy || Boolean(convertedReqCode)}
                onClick={() =>
                  onAdoptToRequirement(rec, projectId ? { project_id: projectId } : undefined)
                }
                style={{
                  ...BTN_SECONDARY_STYLE,
                  borderColor: 'var(--border)',
                  fontWeight: 500,
                  opacity: busy || Boolean(convertedReqCode) ? 0.55 : 1,
                }}
              >
                {convertedReqCode ? `已转需求 (${convertedReqCode})` : '采纳转需求'}
              </button>
            )}
            {canWrite && needsProject && (
              <span id={projectStatusId} style={{ color: TEXT_SECONDARY, fontSize: 12 }} role="status">
                {projectId ? `目标项目：${selectedProject?.name ?? projectId}` : '请先选择关联项目'}
              </span>
            )}

            {canWrite && (
              <>
                <button
                  type="button"
                  data-testid={`btn-snooze-${rec.id}`}
                  disabled={busy}
                  onClick={() => onSnooze(rec)}
                  style={BTN_GHOST_STYLE}
                >
                  <Clock size={13} />
                  暂缓 30 天
                </button>

                <button
                  type="button"
                  data-testid={`btn-dismiss-open-${rec.id}`}
                  disabled={busy}
                  onClick={() => setDismissOpen((prev) => !prev)}
                  style={BTN_GHOST_STYLE}
                >
                  <XCircle size={13} />
                  忽略
                </button>
              </>
            )}
          </div>
        )) : (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              width: '100%',
            }}
          >
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>
              {rec.status === 'snoozed' && rec.snooze_until
                ? `暂缓至 ${rec.snooze_until.slice(0, 10)}`
                : '已忽略'}
              {rec.decision_reason ? ` · 原因：${rec.decision_reason}` : ''}
            </div>
            {canWrite && <button
              type="button"
              data-testid={`btn-reopen-${rec.id}`}
              disabled={busy}
              onClick={() => onReopen(rec)}
              style={BTN_SECONDARY_STYLE}
            >
              <RotateCcw size={13} />
              重新打开
            </button>}
          </div>
        )}
      </div>

      {canWrite && dismissOpen && rec.status === 'open' && (
        <div
          data-testid={`dismiss-form-${rec.id}`}
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            padding: 8,
            borderRadius: 6,
            backgroundColor: SURFACE_MUTED,
            border: BORDER_SUBTLE,
          }}
        >
          <input
            type="text"
            aria-label="忽略原因"
            data-testid={`input-dismiss-reason-${rec.id}`}
            placeholder="请填写忽略原因（必填，至少 2 字）"
            value={dismissReason}
            onChange={(e) => setDismissReason(e.target.value)}
            style={{ ...INPUT_COMPACT_STYLE, flex: 1, minWidth: 200 }}
          />
          <button
            type="button"
            data-testid={`btn-dismiss-confirm-${rec.id}`}
            disabled={busy || dismissReason.trim().length < 2}
            onClick={handleConfirmDismiss}
            style={{
              ...BTN_SECONDARY_STYLE,
              opacity: busy || dismissReason.trim().length < 2 ? 0.5 : 1,
            }}
          >
            确认忽略
          </button>
          <button
            type="button"
            onClick={() => {
              setDismissOpen(false);
              setDismissReason('');
            }}
            style={BTN_GHOST_STYLE}
          >
            取消
          </button>
        </div>
      )}
    </article>
  );
}
