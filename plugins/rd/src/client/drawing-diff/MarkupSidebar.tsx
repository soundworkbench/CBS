import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useMemo, useState } from 'react';
import {
  DRAWING_DIFF_LAYER_LABELS,
  DRAWING_DIFF_LAYERS,
  DRAWING_MARKUP_SEVERITIES,
  DRAWING_MARKUP_SEVERITY_LABELS,
  DRAWING_MARKUP_STATUS_LABELS,
  DRAWING_MARKUP_STATUSES,
  type Drawing2dMarkupRecord,
  type DrawingDiffLayer,
  type DrawingMarkupSeverity,
  type DrawingMarkupStatus,
} from '../../shared/drawing-diff/index';
import type { DraftAnchorPoint } from './DrawingOverlayCanvas';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatCoordPercent,
  INPUT_STYLE,
  LABEL_STYLE,
  SEVERITY_DOT_COLOR,
  STATUS_BADGE_COLORS,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './styles';

export interface DrawingAnnotationsProps {
  markups: Drawing2dMarkupRecord[];
  selectedMarkupId: number | null;
  draftAnchor: DraftAnchorPoint | null;
  busy?: boolean;
  hasMoreMarkups?: boolean;
  loadingMoreMarkups?: boolean;
  onLoadMoreMarkups?: () => void;
  onSelectMarkup: (markup: Drawing2dMarkupRecord) => void;
  onCancelDraft: () => void;
  onCreateMarkup: (input: {
    title: string;
    comment_text: string;
    severity: DrawingMarkupSeverity;
    diff_layer: DrawingDiffLayer;
  }) => Promise<void>;
  onToggleStatus: (markup: Drawing2dMarkupRecord, nextStatus: 'open' | 'resolved') => Promise<void>;
  onConvertDefect: (markup: Drawing2dMarkupRecord) => Promise<void>;
  onConvertEcr: (markup: Drawing2dMarkupRecord) => Promise<void>;
}

export const DrawingAnnotations: React.FC<DrawingAnnotationsProps> = ({
  markups,
  selectedMarkupId,
  draftAnchor,
  busy = false,
  hasMoreMarkups = false,
  loadingMoreMarkups = false,
  onLoadMoreMarkups,
  onSelectMarkup,
  onCancelDraft,
  onCreateMarkup,
  onToggleStatus,
  onConvertDefect,
  onConvertEcr,
}) => {
  const [statusFilter, setStatusFilter] = useState<DrawingMarkupStatus | 'ALL'>('ALL');
  const [severityFilter, setSeverityFilter] = useState<DrawingMarkupSeverity | 'ALL'>('ALL');
  const [layerFilter, setLayerFilter] = useState<DrawingDiffLayer | 'ALL'>('ALL');

  const [draftTitle, setDraftTitle] = useState('');
  const [draftComment, setDraftComment] = useState('');
  const [draftSeverity, setDraftSeverity] = useState<DrawingMarkupSeverity>('major');
  const [draftLayer, setDraftLayer] = useState<DrawingDiffLayer>('overlay');

  const filteredMarkups = useMemo(
    () =>
      markups.filter((m) => {
        if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
        if (severityFilter !== 'ALL' && m.severity !== severityFilter) return false;
        if (layerFilter !== 'ALL' && m.diff_layer !== layerFilter) return false;
        return true;
      }),
    [markups, statusFilter, severityFilter, layerFilter],
  );

  const handleSubmitDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftTitle.trim()) return;
    await onCreateMarkup({
      title: draftTitle.trim(),
      comment_text: draftComment.trim(),
      severity: draftSeverity,
      diff_layer: draftLayer,
    });
    setDraftTitle('');
    setDraftComment('');
  };

  return (
    <div style={CARD_STYLE} data-testid="markup-sidebar">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
            审图锚点批注 ({filteredMarkups.length}/{markups.length})
          </h3>
          <p style={{ margin: '2px 0 0', fontSize: 11, color: TEXT_MUTED }}>
            点击左侧图纸落点添加批注，支持一键转统一缺陷或 ECR
          </p>
        </div>
      </div>

      {/* Filters */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
        <RdSelect
          aria-label="按批注状态筛选"
          data-testid="markup-filter-status"
          style={INPUT_STYLE}
          value={statusFilter}
          onValueChange={(nextValue) => setStatusFilter(nextValue as DrawingMarkupStatus | 'ALL')}
          options={[
            { value: 'ALL', label: '全部状态' },
            ...DRAWING_MARKUP_STATUSES.map((st) => ({ value: st, label: DRAWING_MARKUP_STATUS_LABELS[st] })),
          ]}
        />

        <RdSelect
          aria-label="按严重等级筛选"
          data-testid="markup-filter-severity"
          style={INPUT_STYLE}
          value={severityFilter}
          onValueChange={(nextValue) => setSeverityFilter(nextValue as DrawingMarkupSeverity | 'ALL')}
          options={[
            { value: 'ALL', label: '全部等级' },
            ...DRAWING_MARKUP_SEVERITIES.map((sev) => ({ value: sev, label: DRAWING_MARKUP_SEVERITY_LABELS[sev] })),
          ]}
        />

        <RdSelect
          aria-label="按比对图层筛选"
          data-testid="markup-filter-layer"
          style={INPUT_STYLE}
          value={layerFilter}
          onValueChange={(nextValue) => setLayerFilter(nextValue as DrawingDiffLayer | 'ALL')}
          options={[
            { value: 'ALL', label: '全部图层' },
            ...DRAWING_DIFF_LAYERS.map((layer) => ({ value: layer, label: DRAWING_DIFF_LAYER_LABELS[layer] })),
          ]}
        />
      </div>

      {/* Draft Anchor Creation Form */}
      {draftAnchor && (
        <form
          onSubmit={handleSubmitDraft}
          data-testid="markup-create-form"
          style={{
            padding: 12,
            borderRadius: 8,
            border: '1px solid var(--cs-border)',
            backgroundColor: SURFACE_MUTED,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
              新建锚点批注 · P{draftAnchor.page_number} ({formatCoordPercent(draftAnchor.x_ratio)},{' '}
              {formatCoordPercent(draftAnchor.y_ratio)})
            </span>
            <button type="button" style={BTN_SECONDARY_STYLE} onClick={onCancelDraft}>
              取消
            </button>
          </div>

          <div>
            <label style={LABEL_STYLE} htmlFor="drawing-markup-title">
              批注标题 *
            </label>
            <input
              id="drawing-markup-title"
              data-testid="markup-title-input"
              type="text"
              required
              placeholder="例如：安装孔距偏移 0.5mm / R12 阻值变更需核验"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>

          <div>
            <label style={LABEL_STYLE} htmlFor="drawing-markup-comment">
              详细说明
            </label>
            <Textarea
              id="drawing-markup-comment"
              data-testid="markup-comment-input"
              rows={2}
              placeholder="描述工程图/原理图差异影响与整改建议…"
              value={draftComment}
              onChange={(e) => setDraftComment(e.target.value)}
              style={{ ...INPUT_STYLE, resize: 'vertical' }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div>
              <label style={LABEL_STYLE} htmlFor="drawing-markup-severity">
                严重等级
              </label>
              <RdSelect
                id="drawing-markup-severity"
                data-testid="markup-severity-select"
                value={draftSeverity}
                onValueChange={(nextValue) => setDraftSeverity(nextValue as DrawingMarkupSeverity)}
                style={INPUT_STYLE}
                options={DRAWING_MARKUP_SEVERITIES.map((sev) => ({ value: sev, label: DRAWING_MARKUP_SEVERITY_LABELS[sev] }))}
              />
            </div>
            <div>
              <label style={LABEL_STYLE} htmlFor="drawing-markup-layer">
                归属图层
              </label>
              <RdSelect
                id="drawing-markup-layer"
                data-testid="markup-layer-select"
                value={draftLayer}
                onValueChange={(nextValue) => setDraftLayer(nextValue as DrawingDiffLayer)}
                style={INPUT_STYLE}
                options={DRAWING_DIFF_LAYERS.map((layer) => ({ value: layer, label: DRAWING_DIFF_LAYER_LABELS[layer] }))}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="submit"
              data-testid="markup-submit-btn"
              disabled={busy || !draftTitle.trim()}
              style={BTN_PRIMARY_STYLE}
            >
              保存锚点批注
            </button>
          </div>
        </form>
      )}

      {/* Markup Cards List */}
      <div
        data-testid="markup-list"
        style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 460, overflowY: 'auto' }}
      >
        {filteredMarkups.map((markup) => {
          const isSelected = markup.id === selectedMarkupId;
          const statusStyle = STATUS_BADGE_COLORS[markup.status];
          return (
            <div
              key={markup.id}
              data-testid={`markup-card-${markup.id}`}
              onClick={() => onSelectMarkup(markup)}
              style={{
                border: isSelected ? '1px solid var(--cs-text-heading)' : BORDER_SUBTLE,
                borderRadius: 8,
                padding: 10,
                backgroundColor: isSelected ? SURFACE_MUTED : SURFACE_BASE,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      backgroundColor: SEVERITY_DOT_COLOR[markup.severity],
                      flexShrink: 0,
                    }}
                  />
                  {markup.title}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    padding: '1px 7px',
                    borderRadius: 6,
                    backgroundColor: statusStyle.bg,
                    color: statusStyle.color,
                    border: `1px solid ${statusStyle.border}`,
                    flexShrink: 0,
                  }}
                >
                  {DRAWING_MARKUP_STATUS_LABELS[markup.status]}
                </span>
              </div>

              {markup.comment_text && (
                <p style={{ margin: 0, fontSize: 12, color: TEXT_SECONDARY, whiteSpace: 'pre-wrap' }}>
                  {markup.comment_text}
                </p>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11, color: TEXT_MUTED }}>
                <span>
                  P{markup.page_number} ({formatCoordPercent(markup.x_ratio)},{' '}
                  {formatCoordPercent(markup.y_ratio)})
                </span>
                <span>{DRAWING_DIFF_LAYER_LABELS[markup.diff_layer]}</span>
                <span>{markup.author_name}</span>
                {markup.linked_defect_id !== null && (
                  <span data-testid={`markup-linked-defect-${markup.id}`} style={{ color: 'var(--cs-danger-fg)', fontWeight: 600 }}>
                    缺陷 #{markup.linked_defect_id}
                  </span>
                )}
                {markup.linked_ecr_id !== null && (
                  <span data-testid={`markup-linked-ecr-${markup.id}`} style={{ color: 'var(--cs-info-fg)', fontWeight: 600 }}>
                    ECR #{markup.linked_ecr_id}
                  </span>
                )}
              </div>

              {/* Action Buttons */}
              <div
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}
                onClick={(e) => e.stopPropagation()}
              >
                {markup.status === 'open' && (
                  <>
                    <button
                      type="button"
                      data-testid={`markup-resolve-${markup.id}`}
                      disabled={busy}
                      style={BTN_SECONDARY_STYLE}
                      onClick={() => onToggleStatus(markup, 'resolved')}
                    >
                      标记已解决
                    </button>
                    <button
                      type="button"
                      data-testid={`markup-convert-defect-${markup.id}`}
                      disabled={busy}
                      style={BTN_PRIMARY_STYLE}
                      onClick={() => onConvertDefect(markup)}
                    >
                      一键转缺陷
                    </button>
                    <button
                      type="button"
                      data-testid={`markup-convert-ecr-${markup.id}`}
                      disabled={busy}
                      style={BTN_SECONDARY_STYLE}
                      onClick={() => onConvertEcr(markup)}
                    >
                      生成 ECR
                    </button>
                  </>
                )}
                {markup.status === 'resolved' && (
                  <button
                    type="button"
                    data-testid={`markup-reopen-${markup.id}`}
                    disabled={busy}
                    style={BTN_SECONDARY_STYLE}
                    onClick={() => onToggleStatus(markup, 'open')}
                  >
                    重新打开
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {filteredMarkups.length === 0 && (
          <div
            data-testid="markup-empty-state"
            style={{
              padding: 20,
              textAlign: 'center',
              fontSize: 12,
              color: TEXT_MUTED,
              border: BORDER_SUBTLE,
              borderRadius: 8,
              backgroundColor: SURFACE_MUTED,
            }}
          >
            暂无匹配的审图批注。点击左侧画布即可落点创建。
          </div>
        )}

        {hasMoreMarkups && onLoadMoreMarkups && (
          <button
            type="button"
            data-testid="markup-load-more-btn"
            disabled={busy || loadingMoreMarkups}
            style={{ ...BTN_SECONDARY_STYLE, width: '100%' }}
            onClick={onLoadMoreMarkups}
          >
            {loadingMoreMarkups ? '加载中…' : '加载更多批注'}
          </button>
        )}
      </div>
    </div>
  );
};

export { DrawingAnnotations as MarkupSidebar };
