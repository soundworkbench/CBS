import React, { useMemo, useState } from 'react';
import {
  REUSE_GRADE_META,
  type BomReusePartDetail,
  type BomReuseScoreResult,
  type BomReuseSnapshotRecord,
} from '../../shared/cbb-trl-score/index';
import {
  CTS_TOKENS,
  cardStyle,
  gradePalette,
  inputStyle,
  partCategoryBadge,
  primaryBtnStyle,
  secondaryBtnStyle,
  tdStyle,
  thStyle,
} from './cbbTrlScoreStyles';

export type BomPartFilterMode = 'all' | 'new_custom' | 'cbb_reused' | 'preferred';

export interface BomReuseScoreViewProps {
  productSapCode: string;
  projectCode: string;
  onProductSapCodeChange: (value: string) => void;
  onProjectCodeChange: (value: string) => void;
  onRunScore: () => void;
  onSaveSnapshot: () => void;
  scoring: boolean;
  savingSnapshot: boolean;
  score: BomReuseScoreResult | null;
  snapshots: BomReuseSnapshotRecord[];
  snapshotsLoading: boolean;
}

function formatDateTimeShort(iso: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export const BomReuseScoreView: React.FC<BomReuseScoreViewProps> = ({
  productSapCode,
  projectCode,
  onProductSapCodeChange,
  onProjectCodeChange,
  onRunScore,
  onSaveSnapshot,
  scoring,
  savingSnapshot,
  score,
  snapshots,
  snapshotsLoading,
}) => {
  const [partFilter, setPartFilter] = useState<BomPartFilterMode>('all');
  const [partSearch, setPartSearch] = useState('');

  const filteredParts = useMemo<BomReusePartDetail[]>(() => {
    if (!score) return [];
    const q = partSearch.trim().toLowerCase();
    return score.parts.filter((p) => {
      if (partFilter === 'new_custom' && !p.isNewCustom) return false;
      if (partFilter === 'cbb_reused' && !p.isCbbOrReused) return false;
      if (partFilter === 'preferred' && !p.isPreferred) return false;
      if (
        q &&
        !p.sapCode.toLowerCase().includes(q) &&
        !p.name.toLowerCase().includes(q) &&
        !p.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [score, partFilter, partSearch]);

  const summary = score?.summary ?? null;
  const palette = summary ? gradePalette(summary.reuseGrade) : null;
  const gradeMeta = summary ? REUSE_GRADE_META[summary.reuseGrade] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Query & Action Bar */}
      <div
        style={{
          ...cardStyle,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          gap: '12px',
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '210px' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
            整机 SAP 料号（FERT）
          </span>
          <input
            type="text"
            aria-label="整机 SAP 料号"
            data-testid="bom-reuse-sap-input"
            placeholder="例如 7019997377"
            value={productSapCode}
            onChange={(e) => onProductSapCodeChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && productSapCode.trim()) onRunScore();
            }}
            style={inputStyle}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '190px' }}>
          <span style={{ fontSize: '12px', fontWeight: 600, color: CTS_TOKENS.textSecondary }}>
            关联研发项目编码（选填）
          </span>
          <input
            type="text"
            aria-label="关联研发项目编码"
            data-testid="bom-reuse-project-input"
            placeholder="例如 PROJECT-LAB-01"
            value={projectCode}
            onChange={(e) => onProjectCodeChange(e.target.value)}
            style={inputStyle}
          />
        </label>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            type="button"
            data-testid="bom-reuse-score-btn"
            disabled={scoring || !productSapCode.trim()}
            onClick={onRunScore}
            style={{
              ...primaryBtnStyle,
              opacity: scoring || !productSapCode.trim() ? 0.6 : 1,
            }}
          >
            {scoring ? '正在展开打分…' : '一键计算复用评分'}
          </button>

          <button
            type="button"
            data-testid="bom-reuse-save-snapshot-btn"
            disabled={savingSnapshot || !productSapCode.trim()}
            onClick={onSaveSnapshot}
            style={{
              ...secondaryBtnStyle,
              opacity: savingSnapshot || !productSapCode.trim() ? 0.6 : 1,
            }}
          >
            {savingSnapshot ? '正在保存快照…' : '保存 TR2/TR3 评审快照'}
          </button>
        </div>
      </div>

      {/* Grade Hero & KPI Strip */}
      {summary && palette && gradeMeta ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(240px, 1.2fr) repeat(4, minmax(140px, 1fr))',
            gap: '12px',
          }}
        >
          <div
            data-testid="bom-reuse-grade-card"
            style={{
              ...cardStyle,
              backgroundColor: palette.bg,
              border: `1px solid ${palette.border}`,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '12px', fontWeight: 600, color: palette.fg }}>
                综合通用化评级
              </span>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: CTS_TOKENS.radiusPill,
                  backgroundColor: 'var(--cs-surface)',
                  color: palette.fg,
                  border: `1px solid ${palette.border}`,
                }}
              >
                {summary.gatePassRecommended ? '建议通过评审' : '建议复审收敛'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px' }}>
              <span style={{ fontSize: '32px', fontWeight: 800, color: palette.fg, lineHeight: 1 }}>
                {gradeMeta.letter}
              </span>
              <span style={{ fontSize: '14px', fontWeight: 700, color: palette.fg }}>
                {summary.compositeReuseRatePct.toFixed(1)}%
              </span>
              <span style={{ fontSize: '12px', color: CTS_TOKENS.textSecondary }}>
                ({gradeMeta.thresholdText})
              </span>
            </div>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textSecondary, lineHeight: 1.45 }}>
              {summary.reviewRecommendation}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>唯一子件总数</div>
            <div
              data-testid="kpi-total-parts"
              style={{ fontSize: '26px', fontWeight: 700, marginTop: '6px' }}
            >
              {summary.totalUniqueParts}
            </div>
            <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
              BOM 展开 {summary.maxDepthReached} 层 · {summary.totalBomLines} 行
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>优选标准件占比</div>
            <div
              data-testid="kpi-preferred-rate"
              style={{
                fontSize: '26px',
                fontWeight: 700,
                marginTop: '6px',
                color: CTS_TOKENS.success,
              }}
            >
              {summary.preferredRatePct.toFixed(1)}%
            </div>
            <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
              优选件 {summary.preferredPartCount} 种
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>CBB 与跨机型复用率</div>
            <div
              data-testid="kpi-cbb-rate"
              style={{
                fontSize: '26px',
                fontWeight: 700,
                marginTop: '6px',
                color: CTS_TOKENS.brand,
              }}
            >
              {summary.cbbReuseRatePct.toFixed(1)}%
            </div>
            <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
              CBB/复用 {summary.cbbPartCount} 种（跨 FERT 事实复用 {summary.deFactoReusedPartCount}）
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>单机型专用新料</div>
            <div
              data-testid="kpi-new-custom-count"
              style={{
                fontSize: '26px',
                fontWeight: 700,
                marginTop: '6px',
                color:
                  summary.newCustomPartCount > 0 ? CTS_TOKENS.danger : CTS_TOKENS.success,
              }}
            >
              {summary.newCustomPartCount}
            </div>
            <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted, marginTop: '4px' }}>
              占比 {summary.newCustomRatePct.toFixed(1)}%
            </div>
          </div>
        </div>
      ) : (
        <div
          style={{
            ...cardStyle,
            textAlign: 'center',
            color: CTS_TOKENS.textMuted,
            padding: '28px 16px',
            fontSize: '13px',
          }}
        >
          输入整机 SAP 料号（如 FERT 成品）后点击「一键计算复用评分」，系统将自动展开多级 BOM 并统计跨机型复用与专用新料。
        </div>
      )}

      {/* Cycle / Depth Guard Notice */}
      {summary && (summary.cycleDetected || summary.depthTruncated) ? (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: CTS_TOKENS.radiusControl,
            backgroundColor: CTS_TOKENS.warningSoft,
            border: `1px solid ${CTS_TOKENS.warningBorder}`,
            color: CTS_TOKENS.warning,
            fontSize: '12px',
          }}
        >
          {summary.cycleDetected
            ? `检测到 BOM 循环引用已自动熔断（${summary.cyclePaths.slice(0, 2).join('；')}）。`
            : null}
          {summary.depthTruncated ? ' BOM 层级超过 8 层上限，已按 8 层护栏截断统计。' : null}
        </div>
      ) : null}

      {/* Parts Breakdown Table */}
      {summary ? (
        <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700 }}>
                {summary.productName}（{summary.productSapCode}）BOM 物料复用明细
              </div>
              <div style={{ fontSize: '12px', color: CTS_TOKENS.textMuted, marginTop: '2px' }}>
                口径：{summary.dataSource}
                {summary.resolvedBomKey ? ` · BOM:${summary.resolvedBomKey}` : ''}
                {summary.resolvedPlant ? ` · 工厂:${summary.resolvedPlant}` : ''}
                {' · '}被 ≥2 套主档 FERT 整机共用自动识别为事实复用件
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
              {(
                [
                  { key: 'all', label: `全部 (${summary.totalUniqueParts})` },
                  { key: 'new_custom', label: `仅看专用新料 (${summary.newCustomPartCount})` },
                  { key: 'cbb_reused', label: `CBB/跨机型 (${summary.cbbPartCount})` },
                  { key: 'preferred', label: `优选标准件 (${summary.preferredPartCount})` },
                ] as const
              ).map((tab) => {
                const active = partFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    data-testid={`part-filter-${tab.key}`}
                    onClick={() => setPartFilter(tab.key)}
                    style={{
                      padding: '5px 10px',
                      borderRadius: CTS_TOKENS.radiusPill,
                      fontSize: '12px',
                      fontWeight: active ? 600 : 500,
                      cursor: 'pointer',
                      border: `1px solid ${active ? CTS_TOKENS.brand : CTS_TOKENS.borderStrong}`,
                      backgroundColor: active ? CTS_TOKENS.brandSoft : CTS_TOKENS.bgCard,
                      color: active ? CTS_TOKENS.brand : CTS_TOKENS.textSecondary,
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}

              <input
                type="text"
                aria-label="筛选物料料号或名称"
                placeholder="筛选料号/名称…"
                value={partSearch}
                onChange={(e) => setPartSearch(e.target.value)}
                style={{ ...inputStyle, width: '160px', padding: '5px 10px', fontSize: '12px' }}
              />
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle}>SAP 料号</th>
                  <th style={thStyle}>物料名称</th>
                  <th style={thStyle}>层级</th>
                  <th style={thStyle}>单机用量</th>
                  <th style={thStyle}>复用归类</th>
                  <th style={thStyle}>跨 FERT 整机复用</th>
                  <th style={thStyle}>主数据等级</th>
                </tr>
              </thead>
              <tbody>
                {filteredParts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      style={{ ...tdStyle, textAlign: 'center', color: CTS_TOKENS.textMuted }}
                    >
                      当前筛选条件下无匹配物料
                    </td>
                  </tr>
                ) : (
                  filteredParts.map((part) => {
                    const badge = partCategoryBadge(part.classification);
                    return (
                      <tr key={part.sapCode} data-testid={`bom-part-row-${part.sapCode}`}>
                        <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 600 }}>
                          {part.sapCode}
                        </td>
                        <td style={tdStyle}>
                          <div>{part.name}</div>
                          <div style={{ fontSize: '11px', color: CTS_TOKENS.textMuted }}>
                            {part.category}
                            {part.cbbCode ? ` · CBB:${part.cbbCode}` : ''}
                          </div>
                        </td>
                        <td style={tdStyle}>L{part.minLevel}</td>
                        <td style={tdStyle}>
                          {part.totalQtyPerUnit} {part.unit}
                        </td>
                        <td style={tdStyle}>
                          <span style={badge.style}>{badge.label}</span>
                        </td>
                        <td style={tdStyle}>
                          <span
                            style={{
                              fontWeight: part.isDeFactoReused ? 700 : 400,
                              color: part.isDeFactoReused
                                ? CTS_TOKENS.brand
                                : CTS_TOKENS.textSecondary,
                            }}
                          >
                            {part.crossProductCount} 款整机
                          </span>
                        </td>
                        <td style={{ ...tdStyle, fontSize: '12px', color: CTS_TOKENS.textSecondary }}>
                          {part.reuseGradeLabel}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Review Snapshot History */}
      <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '14px', fontWeight: 700 }}>
            TR2/TR3 通用化评审快照留痕（{snapshots.length}）
          </span>
          {snapshotsLoading ? (
            <span style={{ fontSize: '12px', color: CTS_TOKENS.textMuted }}>加载中…</span>
          ) : null}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={thStyle}>快照时间</th>
                <th style={thStyle}>整机料号</th>
                <th style={thStyle}>项目编码</th>
                <th style={thStyle}>唯一物料</th>
                <th style={thStyle}>优选率</th>
                <th style={thStyle}>CBB 复用率</th>
                <th style={thStyle}>专用新料</th>
                <th style={thStyle}>评级 / 建议</th>
                <th style={thStyle}>留痕人</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    style={{ ...tdStyle, textAlign: 'center', color: CTS_TOKENS.textMuted }}
                  >
                    暂无评审快照留痕，打分后可点击「保存 TR2/TR3 评审快照」落库归档。
                  </td>
                </tr>
              ) : (
                snapshots.map((snap) => {
                  const sp = gradePalette(snap.reuseGrade);
                  const meta = REUSE_GRADE_META[snap.reuseGrade];
                  return (
                    <tr key={snap.id} data-testid={`snapshot-row-${snap.id}`}>
                      <td style={{ ...tdStyle, fontSize: '12px', whiteSpace: 'nowrap' }}>
                        {formatDateTimeShort(snap.snapshotAt)}
                      </td>
                      <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 600 }}>
                        {snap.productSapCode}
                      </td>
                      <td style={tdStyle}>{snap.projectCode || '—'}</td>
                      <td style={tdStyle}>{snap.totalUniqueParts}</td>
                      <td style={tdStyle}>{snap.preferredRatePct.toFixed(1)}%</td>
                      <td style={tdStyle}>{snap.cbbReuseRatePct.toFixed(1)}%</td>
                      <td style={tdStyle}>{snap.newCustomPartCount}</td>
                      <td style={tdStyle}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: CTS_TOKENS.radiusPill,
                            fontSize: '11px',
                            fontWeight: 600,
                            backgroundColor: sp.bg,
                            color: sp.fg,
                            border: `1px solid ${sp.border}`,
                          }}
                        >
                          {meta.letter} 级 · {snap.gatePassRecommended ? '建议放行' : '建议复审'}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, fontSize: '12px', color: CTS_TOKENS.textSecondary }}>
                        {snap.actorName}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
