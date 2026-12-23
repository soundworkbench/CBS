import React, { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  Button,
  StatusPill,
  WorkbenchFacetedFilter,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpRight, Check, Pencil, X } from 'lucide-react';
import planSpanCss from './plan-span.css?raw';
import {
  classifySpanQuadrant,
  computeSpanPoints,
  isValidSpanScore,
  SPAN_MAX_SCORE,
  SPAN_MIN_SCORE,
} from './spanModel';
import {
  CANONICAL_SPAN_LINES,
  SPAN_QUADRANTS,
  type CanonicalSpanLineCode,
  type SpanBusinessCaseInput,
  type SpanLineFinancialInput,
  type SpanLineInput,
  type SpanPendingItem,
  type SpanPlottedPoint,
  type SpanProductInput,
  type SpanScoreDimension,
  type SpanScoreEntry,
  type SpanScoreSavePayload,
  type SpanViewMode,
} from './types';

export const PLAN_SPAN_STYLE_ID = 'swb-rd-plan-span-styles';

export function ensurePlanSpanStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(PLAN_SPAN_STYLE_ID);
  if (existing) {
    if (existing.textContent !== planSpanCss) existing.textContent = planSpanCss;
    return;
  }
  const style = document.createElement('style');
  style.id = PLAN_SPAN_STYLE_ID;
  style.textContent = planSpanCss;
  document.head.appendChild(style);
}

export function usePlanSpanStyles(): void {
  useLayoutEffect(() => {
    ensurePlanSpanStyles();
  }, []);
}

export interface PlanSpanMatrixProps {
  products?: readonly SpanProductInput[];
  productLines?: readonly SpanLineInput[];
  businessCases?: readonly SpanBusinessCaseInput[];
  lineFinancials?: readonly SpanLineFinancialInput[];
  spanScores?: readonly SpanScoreEntry[];
  /** When true, hides revenue/investment numbers and sizes bubbles strictly by governed counts. */
  financialsRestricted?: boolean;
  /** When true, exposes 1-click inline score entry and editing. */
  canWrite?: boolean;
  /** Invoked when an authorized editor saves a SPAN score. */
  onSaveSpanScore?: (payload: SpanScoreSavePayload) => void | Promise<void>;
  /** Optional navigation hook for drilling into a product detail view. */
  onOpenProduct?: (productKey: string) => void;
  /** Initial view toggle ('line' | 'product'). Defaults to 'line'. */
  defaultViewMode?: SpanViewMode;
  /** Optional explicit theme override ('light' | 'dark'); inherits host theme by default. */
  theme?: 'light' | 'dark';
  className?: string;
}

const VIEW_MODE_TABS: readonly { key: SpanViewMode; label: string }[] = [
  { key: 'line', label: '产品线视图' },
  { key: 'product', label: '产品视图' },
];

const SVG_WIDTH = 600;
const SVG_HEIGHT = 420;
const PLOT_LEFT = 58;
const PLOT_TOP = 24;
const PLOT_RIGHT = 576;
const PLOT_BOTTOM = 368;
const PLOT_WIDTH = PLOT_RIGHT - PLOT_LEFT;
const PLOT_HEIGHT = PLOT_BOTTOM - PLOT_TOP;
const AXIS_TICKS = [0, 25, 50, 75, 100] as const;

function xToSvg(competitivePosition: number): number {
  return PLOT_LEFT + (competitivePosition / 100) * PLOT_WIDTH;
}

function yToSvg(marketAttractiveness: number): number {
  return PLOT_BOTTOM - (marketAttractiveness / 100) * PLOT_HEIGHT;
}

function formatMoneyK(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '未接入';
  return `¥${value.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}k`;
}

function formatMissingDimensions(dims: readonly SpanScoreDimension[]): string {
  const labels = dims.map((d) => (d === 'marketAttractiveness' ? '市场吸引力' : '竞争地位'));
  return `缺失 ${labels.join('、')}`;
}

function shortBubbleText(label: string): string {
  const clean = label.replace(/^L[1-5]\/[A-Z]{2}\s+/, '').trim();
  return clean.length > 6 ? `${clean.slice(0, 5)}…` : clean;
}

interface ScoreDraft {
  targetId: string;
  targetType: 'line' | 'product';
  targetKey: string;
  targetLabel: string;
  lineCode: CanonicalSpanLineCode | '__unassigned__';
  marketAttractiveness: string;
  competitivePosition: string;
  note: string;
}

function parseDraftNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return isValidSpanScore(num) ? Math.round(num * 10) / 10 : null;
}

export const PlanSpanMatrix: React.FC<PlanSpanMatrixProps> = ({
  products = [],
  productLines = [],
  businessCases = [],
  lineFinancials = [],
  spanScores = [],
  financialsRestricted = false,
  canWrite = false,
  onSaveSpanScore,
  onOpenProduct,
  defaultViewMode = 'line',
  theme,
  className,
}) => {
  usePlanSpanStyles();

  const [viewMode, setViewMode] = useState<SpanViewMode>(defaultViewMode);
  const [selectedLines, setSelectedLines] = useState<string[]>([]);
  const [selectedBubbleId, setSelectedBubbleId] = useState<string | null>(null);
  const [localScores, setLocalScores] = useState<Record<string, SpanScoreEntry>>({});
  const [draft, setDraft] = useState<ScoreDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Merge external real scores with any newly saved inline scores in this session
  const mergedSpanScores = useMemo<SpanScoreEntry[]>(() => {
    const map = new Map<string, SpanScoreEntry>();
    for (const entry of spanScores) {
      map.set(`${entry.targetType}:${entry.targetKey}`, entry);
    }
    for (const [key, entry] of Object.entries(localScores)) {
      map.set(key, entry);
    }
    return Array.from(map.values());
  }, [spanScores, localScores]);

  const result = useMemo(
    () =>
      computeSpanPoints({
        viewMode,
        products,
        productLines,
        businessCases,
        lineFinancials,
        spanScores: mergedSpanScores,
        selectedLines,
        financialsRestricted,
      }),
    [
      viewMode,
      products,
      productLines,
      businessCases,
      lineFinancials,
      mergedSpanScores,
      selectedLines,
      financialsRestricted,
    ],
  );

  // Clear selection if filtered out or view switched
  const selectedPoint = useMemo<SpanPlottedPoint | null>(
    () => result.plotted.find((pt) => pt.id === selectedBubbleId) ?? null,
    [result.plotted, selectedBubbleId],
  );

  useEffect(() => {
    if (selectedBubbleId && !selectedPoint) {
      setSelectedBubbleId(null);
    }
  }, [selectedBubbleId, selectedPoint]);

  const lineFilterOptions = useMemo(
    () =>
      CANONICAL_SPAN_LINES.map((line) => ({
        value: line.code,
        label: line.label,
        count: result.lineCounts[line.code],
      })),
    [result.lineCounts],
  );

  const openInlineEditor = (target: SpanPendingItem | SpanPlottedPoint) => {
    if (!canWrite) return;
    setFormError(null);
    setDraft({
      targetId: target.id,
      targetType: target.targetType,
      targetKey: target.targetKey,
      targetLabel: target.label,
      lineCode: target.lineCode,
      marketAttractiveness:
        target.marketAttractiveness !== null ? String(target.marketAttractiveness) : '',
      competitivePosition:
        target.competitivePosition !== null ? String(target.competitivePosition) : '',
      note: 'note' in target && target.note ? target.note : '',
    });
  };

  const handleSaveDraft = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft || !canWrite) return;

    const attr = parseDraftNumber(draft.marketAttractiveness);
    const comp = parseDraftNumber(draft.competitivePosition);
    if (attr === null || comp === null) {
      setFormError(`请填写 ${SPAN_MIN_SCORE}–${SPAN_MAX_SCORE} 之间的有效数字评分`);
      return;
    }

    const payload: SpanScoreSavePayload = {
      targetType: draft.targetType,
      targetKey: draft.targetKey,
      targetLabel: draft.targetLabel,
      lineCode: draft.lineCode,
      marketAttractiveness: attr,
      competitivePosition: comp,
      note: draft.note.trim() ? draft.note.trim() : undefined,
    };

    setSaving(true);
    setFormError(null);
    try {
      await onSaveSpanScore?.(payload);
      const entryKey = `${draft.targetType}:${draft.targetKey}`;
      setLocalScores((prev) => ({
        ...prev,
        [entryKey]: {
          targetType: draft.targetType,
          targetKey: draft.targetKey,
          marketAttractiveness: attr,
          competitivePosition: comp,
          note: payload.note ?? null,
          updatedAt: new Date().toISOString(),
        },
      }));
      setSelectedBubbleId(draft.targetId);
      setDraft(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '保存 SPAN 评分失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const draftPreviewQuadrant = useMemo(() => {
    if (!draft) return null;
    const attr = parseDraftNumber(draft.marketAttractiveness);
    const comp = parseDraftNumber(draft.competitivePosition);
    if (attr === null || comp === null) return null;
    return SPAN_QUADRANTS[classifySpanQuadrant(comp, attr)];
  }, [draft]);

  const sizeBasisText =
    result.sizeBasis === 'revenue_k'
      ? '气泡大小：真实营收规模'
      : '气泡大小：受管产品/项目数';

  const midX = PLOT_LEFT + PLOT_WIDTH / 2;
  const midY = PLOT_TOP + PLOT_HEIGHT / 2;
  const rootClassName = className ? `rd-span ${className}` : 'rd-span';

  const renderInlineEditorForm = (formScope: 'tray' | 'detail') => {
    if (!draft) return null;
    return (
      <form
        className="rd-span-inline-form"
        data-span-score-form={formScope}
        onSubmit={(e) => void handleSaveDraft(e)}
        noValidate
      >
        <div className="rd-span-inline-grid">
          <label className="rd-span-field">
            <span>市场吸引力 (0–100)</span>
            <input
              type="number"
              min={SPAN_MIN_SCORE}
              max={SPAN_MAX_SCORE}
              step="1"
              className="rd-span-input"
              aria-label="市场吸引力评分"
              placeholder="0–100"
              value={draft.marketAttractiveness}
              onChange={(e) => {
                setFormError(null);
                setDraft((prev) =>
                  prev ? { ...prev, marketAttractiveness: e.target.value } : null,
                );
              }}
              disabled={saving}
            />
          </label>
          <label className="rd-span-field">
            <span>竞争地位 (0–100)</span>
            <input
              type="number"
              min={SPAN_MIN_SCORE}
              max={SPAN_MAX_SCORE}
              step="1"
              className="rd-span-input"
              aria-label="竞争地位评分"
              placeholder="0–100"
              value={draft.competitivePosition}
              onChange={(e) => {
                setFormError(null);
                setDraft((prev) =>
                  prev ? { ...prev, competitivePosition: e.target.value } : null,
                );
              }}
              disabled={saving}
            />
          </label>
        </div>

        <label className="rd-span-field">
          <span>评估依据（可选）</span>
          <input
            type="text"
            className="rd-span-input"
            aria-label="SPAN 评估依据"
            placeholder="例如：行业增速、客户份额或技术壁垒"
            value={draft.note}
            onChange={(e) =>
              setDraft((prev) => (prev ? { ...prev, note: e.target.value } : null))
            }
            disabled={saving}
          />
        </label>

        {formError && (
          <div className="rd-span-form-error" role="alert">
            {formError}
          </div>
        )}

        <div className="rd-span-inline-footer">
          <div>
            {draftPreviewQuadrant ? (
              <StatusPill tone={draftPreviewQuadrant.tone}>
                象限预览：{draftPreviewQuadrant.label}
              </StatusPill>
            ) : (
              <span className="rd-span-tray-sub">输入双维度 0–100 分后自动判定象限</span>
            )}
          </div>
          <div className="rd-span-inline-actions">
            <Button
              size="sm"
              variant="ghost"
              type="button"
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setFormError(null);
              }}
            >
              取消
            </Button>
            <Button size="sm" variant="default" type="submit" disabled={saving}>
              <Check size={13} aria-hidden="true" />
              <span>{saving ? '保存中…' : '保存评分'}</span>
            </Button>
          </div>
        </div>
      </form>
    );
  };

  return (
    <section
      className={rootClassName}
      data-plan-span-matrix="true"
      data-view-mode={viewMode}
      data-financials-restricted={financialsRestricted ? 'true' : 'false'}
      data-theme={theme}
    >
      <div className="rd-span-header">
        <div className="rd-span-title-group">
          <div className="rd-span-title-row">
            <h2 className="rd-span-title">投资组合 SPAN 战略矩阵</h2>
            <StatusPill tone="info">
              已落位 {result.totalEvaluated} · 待评估 {result.totalPending}
            </StatusPill>
          </div>
          <p className="rd-span-subtitle">
            市场吸引力（纵轴 0–100）× 竞争地位（横轴 0–100）· 仅基于真实 SPAN 评分落位，缺失评分项单列待评估
          </p>
        </div>

        <div className="rd-span-toolbar" data-span-toolbar="true">
          <WorkbenchTabs
            label="SPAN 分析视图切换"
            items={VIEW_MODE_TABS}
            value={viewMode}
            onChange={(next) => {
              setViewMode(next);
              setSelectedBubbleId(null);
              setDraft(null);
              setFormError(null);
            }}
          />
          <WorkbenchFacetedFilter
            title="产品线"
            options={lineFilterOptions}
            value={selectedLines}
            onChange={setSelectedLines}
          />
        </div>
      </div>

      <div className="rd-span-summary-strip" data-span-summary="true">
        <div className="rd-span-summary-pills">
          <StatusPill tone="ok">
            {SPAN_QUADRANTS.grow_invest.label} {result.quadrantCounts.grow_invest}
          </StatusPill>
          <StatusPill tone="info">
            {SPAN_QUADRANTS.acquire_skills.label} {result.quadrantCounts.acquire_skills}
          </StatusPill>
          <StatusPill tone="warn">
            {SPAN_QUADRANTS.harvest_cash.label} {result.quadrantCounts.harvest_cash}
          </StatusPill>
          <StatusPill tone="danger">
            {SPAN_QUADRANTS.avoid_exit.label} {result.quadrantCounts.avoid_exit}
          </StatusPill>
        </div>
        <span className="rd-span-basis-note" data-span-size-basis={result.sizeBasis}>
          {sizeBasisText}
        </span>
      </div>

      <div className="rd-span-workspace">
        <div className="rd-span-matrix-col">
          <div className="rd-span-canvas-frame">
            <svg
              className="rd-span-svg"
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              role="img"
              aria-label="投资组合 SPAN 四象限矩阵：市场吸引力对竞争地位"
              data-span-svg="true"
            >
              {/* 4 Quadrant subtle semantic tints */}
              <rect
                x={PLOT_LEFT}
                y={PLOT_TOP}
                width={PLOT_WIDTH / 2}
                height={PLOT_HEIGHT / 2}
                className="rd-span-quad-skills"
                data-quadrant-bg="acquire_skills"
              />
              <rect
                x={midX}
                y={PLOT_TOP}
                width={PLOT_WIDTH / 2}
                height={PLOT_HEIGHT / 2}
                className="rd-span-quad-grow"
                data-quadrant-bg="grow_invest"
              />
              <rect
                x={PLOT_LEFT}
                y={midY}
                width={PLOT_WIDTH / 2}
                height={PLOT_HEIGHT / 2}
                className="rd-span-quad-avoid"
                data-quadrant-bg="avoid_exit"
              />
              <rect
                x={midX}
                y={midY}
                width={PLOT_WIDTH / 2}
                height={PLOT_HEIGHT / 2}
                className="rd-span-quad-harvest"
                data-quadrant-bg="harvest_cash"
              />

              {/* Crisp 1px solid gridlines (zero dashed lines) */}
              {AXIS_TICKS.map((tick) => {
                const gx = xToSvg(tick);
                const gy = yToSvg(tick);
                const isMid = tick === 50;
                const lineCls = isMid ? 'rd-span-mid-line' : 'rd-span-grid-line';
                return (
                  <g key={tick}>
                    {tick > 0 && tick < 100 && (
                      <>
                        <line x1={gx} y1={PLOT_TOP} x2={gx} y2={PLOT_BOTTOM} className={lineCls} />
                        <line x1={PLOT_LEFT} y1={gy} x2={PLOT_RIGHT} y2={gy} className={lineCls} />
                      </>
                    )}
                    <text x={gx} y={PLOT_BOTTOM + 18} textAnchor="middle" className="rd-span-tick-label">
                      {tick}
                    </text>
                    <text
                      x={PLOT_LEFT - 10}
                      y={gy + 4}
                      textAnchor="end"
                      className="rd-span-tick-label"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* Plot frame border */}
              <rect
                x={PLOT_LEFT}
                y={PLOT_TOP}
                width={PLOT_WIDTH}
                height={PLOT_HEIGHT}
                className="rd-span-axis-border"
              />

              {/* 4 Standard IPD SPAN Quadrant Corner Labels */}
              <text
                x={PLOT_LEFT + 12}
                y={PLOT_TOP + 20}
                textAnchor="start"
                className="rd-span-quad-label rd-span-quad-label-skills"
              >
                {SPAN_QUADRANTS.acquire_skills.shortLabel}
              </text>
              <text
                x={PLOT_RIGHT - 12}
                y={PLOT_TOP + 20}
                textAnchor="end"
                className="rd-span-quad-label rd-span-quad-label-grow"
              >
                {SPAN_QUADRANTS.grow_invest.shortLabel}
              </text>
              <text
                x={PLOT_LEFT + 12}
                y={PLOT_BOTTOM - 12}
                textAnchor="start"
                className="rd-span-quad-label rd-span-quad-label-avoid"
              >
                {SPAN_QUADRANTS.avoid_exit.shortLabel}
              </text>
              <text
                x={PLOT_RIGHT - 12}
                y={PLOT_BOTTOM - 12}
                textAnchor="end"
                className="rd-span-quad-label rd-span-quad-label-harvest"
              >
                {SPAN_QUADRANTS.harvest_cash.shortLabel}
              </text>

              {/* Axis Titles */}
              <text
                x={PLOT_LEFT + PLOT_WIDTH / 2}
                y={SVG_HEIGHT - 12}
                textAnchor="middle"
                className="rd-span-axis-title"
              >
                竞争地位（0–100）
              </text>
              <text
                x={18}
                y={PLOT_TOP + PLOT_HEIGHT / 2}
                textAnchor="middle"
                transform={`rotate(-90 18 ${PLOT_TOP + PLOT_HEIGHT / 2})`}
                className="rd-span-axis-title"
              >
                市场吸引力（0–100）
              </text>

              {/* Real Scored Bubbles ONLY */}
              {result.plotted.map((pt) => {
                const cx = xToSvg(pt.competitivePosition);
                const cy = yToSvg(pt.marketAttractiveness);
                const isSelected = selectedPoint?.id === pt.id;
                return (
                  <g
                    key={pt.id}
                    className="rd-span-bubble"
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={`${pt.label}，${pt.quadrantLabel}，竞争地位 ${pt.competitivePosition}，市场吸引力 ${pt.marketAttractiveness}`}
                    data-span-bubble={pt.targetKey}
                    data-quadrant={pt.quadrant}
                    data-line-code={pt.lineCode}
                    data-selected={isSelected ? 'true' : 'false'}
                    onClick={() => setSelectedBubbleId(pt.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedBubbleId(pt.id);
                      }
                    }}
                  >
                    <circle cx={cx} cy={cy} r={pt.radiusPx + 4} className="rd-span-bubble-ring" />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={pt.radiusPx}
                      className="rd-span-bubble-circle"
                      style={{ fill: pt.colorVar, stroke: pt.colorVar }}
                    />
                    <text x={cx} y={cy + 3.5} textAnchor="middle" className="rd-span-bubble-label">
                      {shortBubbleText(pt.label)}
                    </text>
                  </g>
                );
              })}
            </svg>

            {result.plotted.length === 0 && (
              <div className="rd-span-empty-overlay" data-span-empty-matrix="true" role="status">
                <span>
                  当前筛选范围内暂无已接入真实 SPAN 评分的对象；请在右侧「待评估」列表中录入评分后自动落位。
                </span>
              </div>
            )}
          </div>

          <div className="rd-span-legend" aria-label="产品线图例">
            <div className="rd-span-legend-items">
              {CANONICAL_SPAN_LINES.map((line) => (
                <span key={line.code} className="rd-span-legend-item">
                  <span
                    className="rd-span-legend-swatch"
                    style={{ background: line.colorVar }}
                    aria-hidden="true"
                  />
                  <span>{line.label}</span>
                </span>
              ))}
            </div>
          </div>

          {selectedPoint ? (
            <div className="rd-span-detail-card" data-span-detail-card={selectedPoint.targetKey}>
              <div className="rd-span-detail-head">
                <div className="rd-span-detail-title-col">
                  <div className="rd-span-title-row">
                    <h3 className="rd-span-detail-name">{selectedPoint.label}</h3>
                    <StatusPill tone={SPAN_QUADRANTS[selectedPoint.quadrant].tone}>
                      {selectedPoint.quadrantLabel}
                    </StatusPill>
                    <StatusPill tone="neutral">{selectedPoint.lineLabel}</StatusPill>
                  </div>
                  <span className="rd-span-detail-sub">{selectedPoint.sublabel}</span>
                </div>
                <div className="rd-span-detail-actions">
                  {canWrite && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openInlineEditor(selectedPoint)}
                    >
                      <Pencil size={13} aria-hidden="true" />
                      <span>调整评分</span>
                    </Button>
                  )}
                  {onOpenProduct && selectedPoint.productKey && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onOpenProduct(selectedPoint.productKey!)}
                    >
                      <span>查看产品详情</span>
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="关闭详情卡"
                    onClick={() => setSelectedBubbleId(null)}
                  >
                    <X size={14} aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div className="rd-span-detail-metrics">
                <div className="rd-span-metric-cell">
                  <span className="rd-span-metric-label">市场吸引力（Y 轴）</span>
                  <span className="rd-span-metric-val">
                    {selectedPoint.marketAttractiveness} / 100
                  </span>
                </div>
                <div className="rd-span-metric-cell">
                  <span className="rd-span-metric-label">竞争地位（X 轴）</span>
                  <span className="rd-span-metric-val">
                    {selectedPoint.competitivePosition} / 100
                  </span>
                </div>
                <div className="rd-span-metric-cell">
                  <span className="rd-span-metric-label">受管产品（正式/候选）</span>
                  <span className="rd-span-metric-val">
                    {selectedPoint.formalProductCount} / {selectedPoint.candidateProductCount}
                  </span>
                </div>
                <div className="rd-span-metric-cell">
                  <span className="rd-span-metric-label">关联研发项目</span>
                  <span className="rd-span-metric-val">{selectedPoint.linkedProjectCount} 个</span>
                </div>
                {!financialsRestricted && (
                  <>
                    <div className="rd-span-metric-cell" data-span-financial-metric="revenue">
                      <span className="rd-span-metric-label">真实营收口径</span>
                      <span className="rd-span-metric-val">
                        {formatMoneyK(selectedPoint.revenueK)}
                      </span>
                    </div>
                    <div className="rd-span-metric-cell" data-span-financial-metric="investment">
                      <span className="rd-span-metric-label">商业论证计划投入</span>
                      <span className="rd-span-metric-val">
                        {formatMoneyK(selectedPoint.plannedInvestmentK)}
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="rd-span-recommendation" data-span-recommendation="true">
                <strong>象限建议（{SPAN_QUADRANTS[selectedPoint.quadrant].actionTag}）：</strong>
                {selectedPoint.recommendation}
              </div>

              {selectedPoint.note && (
                <div className="rd-span-tray-sub">评估依据：{selectedPoint.note}</div>
              )}

              {draft &&
                draft.targetType === selectedPoint.targetType &&
                draft.targetKey === selectedPoint.targetKey &&
                renderInlineEditorForm('detail')}
            </div>
          ) : (
            <div className="rd-span-detail-placeholder" role="status">
              点击矩阵中的任意气泡，查看象限定位、受管规模与战略配置建议。
            </div>
          )}
        </div>

        {/* Honest Pending Tray for NULL / Partial SPAN Scores */}
        <div className="rd-span-tray" data-span-pending-tray="true">
          <div className="rd-span-tray-head">
            <h3 className="rd-span-tray-title">待评估（未接入 SPAN 评分）</h3>
            <StatusPill tone={result.pending.length > 0 ? 'warn' : 'ok'}>
              {result.pending.length} 项
            </StatusPill>
          </div>
          <p className="rd-span-tray-desc">
            缺少市场吸引力或竞争地位真实评分的对象不会在矩阵中虚构坐标，可由授权角色一键补录。
          </p>

          <div className="rd-span-tray-list">
            {result.pending.length === 0 ? (
              <div className="rd-span-tray-empty">当前筛选范围内全部对象均已完成 SPAN 评分落位。</div>
            ) : (
              result.pending.map((item) => {
                const isEditing =
                  draft !== null &&
                  draft.targetType === item.targetType &&
                  draft.targetKey === item.targetKey;
                return (
                  <div
                    key={item.id}
                    className="rd-span-tray-item"
                    data-span-pending-item={item.targetKey}
                    data-line-code={item.lineCode}
                  >
                    <div className="rd-span-tray-row">
                      <div className="rd-span-tray-meta">
                        <span className="rd-span-tray-name">{item.label}</span>
                        <span className="rd-span-tray-sub">
                          {item.lineLabel} · {formatMissingDimensions(item.missingDimensions)}
                        </span>
                        <span className="rd-span-tray-sub">
                          产品 {item.totalProductCount} · 项目 {item.linkedProjectCount}
                          {!financialsRestricted && item.plannedInvestmentK !== null
                            ? ` · 计划投入 ${formatMoneyK(item.plannedInvestmentK)}`
                            : ''}
                        </span>
                      </div>

                      {canWrite ? (
                        <Button
                          size="sm"
                          variant={isEditing ? 'ghost' : 'outline'}
                          onClick={() =>
                            isEditing ? setDraft(null) : openInlineEditor(item)
                          }
                        >
                          {isEditing ? '收起' : '录入评分'}
                        </Button>
                      ) : (
                        <span className="rd-span-tray-readonly">仅授权角色可录入</span>
                      )}
                    </div>

                    {isEditing && renderInlineEditorForm('tray')}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
