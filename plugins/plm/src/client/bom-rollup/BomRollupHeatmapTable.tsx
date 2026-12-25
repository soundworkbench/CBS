import { CollectionView, type CollectionColumnOption } from '@soundworkbench/workbench-kit';
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  BOM_RISK_FLAG_LABELS,
  COST_TIER_LABELS,
  type BomRiskFlag,
  type BomRollupPartItem,
  type BomRollupSummary,
  type BomRollupTopContributor,
} from '../../shared/bom-rollup/index';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import {
  CARD_STYLE,
  formatCny,
  formatQty,
  INPUT_STYLE,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  ROLLUP_TOKENS,
  SMALL_BTN_STYLE,
} from './styles';

const LIST_ONLY_MODES = ['list'] as const;
const getRollupRowId = (item: BomRollupPartItem) => item.sap_code;

export type RiskFilterKey = 'all' | BomRiskFlag;

const RISK_DOT_COLORS: Record<
  BomRiskFlag,
  { dot: string; bg: string; border: string; text: string }
> = {
  eol_frozen: {
    dot: ROLLUP_TOKENS.eolRed,
    bg: ROLLUP_TOKENS.eolRedBg,
    border: ROLLUP_TOKENS.eolRedBorder,
    text: ROLLUP_TOKENS.eolRed,
  },
  single_source: {
    dot: ROLLUP_TOKENS.singleOrange,
    bg: ROLLUP_TOKENS.singleOrangeBg,
    border: ROLLUP_TOKENS.singleOrangeBorder,
    text: ROLLUP_TOKENS.singleOrange,
  },
  ex_critical: {
    dot: ROLLUP_TOKENS.exPurple,
    bg: ROLLUP_TOKENS.exPurpleBg,
    border: ROLLUP_TOKENS.exPurpleBorder,
    text: ROLLUP_TOKENS.exPurple,
  },
  missing_cost: {
    dot: ROLLUP_TOKENS.missingGray,
    bg: ROLLUP_TOKENS.missingGrayBg,
    border: ROLLUP_TOKENS.missingGrayBorder,
    text: ROLLUP_TOKENS.missingGray,
  },
};

export interface TopContributorsSectionProps {
  summary: BomRollupSummary;
  contributors: BomRollupTopContributor[];
  canManageCosts: boolean;
}

const SHARE_BAND_META = {
  high: { width: 88, label: '高占比' },
  medium: { width: 52, label: '中占比' },
  low: { width: 22, label: '低占比' },
} as const;

export const TopContributorsSection: React.FC<TopContributorsSectionProps> = ({
  summary,
  contributors,
  canManageCosts,
}) => {
  const maxTopShare =
    contributors.length === 0
      ? 100
      : Math.max(1, ...contributors.map((c) => c.cost_share_pct ?? 0));

  return (
    <div style={{ ...CARD_STYLE, padding: '14px 16px' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 10,
        }}
      >
        <div style={{ fontSize: 14, fontWeight: 600 }}>
          Top 10 成本贡献大户（{summary.product_name}）
        </div>
        <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
          汇总参考成本{' '}
          {summary.cost_redacted_reason
            ? '仅管理员可见（已脱敏）'
            : formatCny(summary.rolled_up_target_cost_cny)}{' '}
          · 共 {summary.total_bom_lines} 条 BOM 行
        </div>
      </div>

      {contributors.length === 0 ? (
        <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary, padding: '10px 0' }}>
          当前 BOM 暂无已录入工程目标参考价的物料，请由 PLM 管理员补齐参考价后重新卷算。
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Top 10 成本贡献大户列表"
          data-testid="bom-top-contributors-scroll"
          style={{
            overflowX: 'auto',
            maxWidth: '100%',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 520 }}>
            {contributors.map((item, idx) => {
              const band = SHARE_BAND_META[item.share_band ?? 'low'];
              const widthPct =
                canManageCosts && item.cost_share_pct !== null
                  ? Math.max(4, Math.min(100, (item.cost_share_pct / maxTopShare) * 100))
                  : band.width;
              return (
                <div
                  key={item.sap_code}
                  data-testid={`bom-contributor-row-${item.sap_code}`}
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      '28px minmax(140px, 220px) minmax(96px, 1fr) minmax(88px, 120px) minmax(52px, 64px)',
                    gap: 10,
                    alignItems: 'center',
                    fontSize: 12,
                  }}
                >
                  <span style={{ color: ROLLUP_TOKENS.textSecondary, fontWeight: 600 }}>
                    #{idx + 1}
                  </span>
                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <span style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{item.sap_code}</span>{' '}
                    <span style={{ color: ROLLUP_TOKENS.textSecondary }}>{item.name}</span>
                  </div>
                  <div
                    style={{
                      height: 10,
                      borderRadius: 999,
                      background: ROLLUP_TOKENS.surfaceSubtle,
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        width: `${widthPct}%`,
                        borderRadius: 999,
                        background: idx < 3 ? ROLLUP_TOKENS.brand : 'var(--cs-brand)',
                      }}
                    />
                  </div>
                  <div style={{ textAlign: 'right', fontWeight: 600 }}>
                    {canManageCosts
                      ? formatCny(item.extended_cost_cny)
                      : item.cost_tier
                        ? COST_TIER_LABELS[item.cost_tier]
                        : '已定档'}
                  </div>
                  <div style={{ textAlign: 'right', color: ROLLUP_TOKENS.textSecondary }}>
                    {canManageCosts && item.cost_share_pct !== null
                      ? `${item.cost_share_pct}%`
                      : band.label}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export interface BomRollupHeatmapTableProps {
  summary: BomRollupSummary;
  items: BomRollupPartItem[];
  riskFilter: RiskFilterKey;
  searchTerm: string;
  canManageCosts: boolean;
  onRiskFilterChange: (filter: RiskFilterKey) => void;
  onSearchTermChange: (value: string) => void;
  onEditPartCost: (part: BomRollupPartItem) => void;
}

export const BomRollupHeatmapTable: React.FC<BomRollupHeatmapTableProps> = ({
  summary,
  items,
  riskFilter,
  searchTerm,
  canManageCosts,
  onRiskFilterChange,
  onSearchTermChange,
  onEditPartCost,
}) => {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const onEditPartCostRef = useRef(onEditPartCost);
  onEditPartCostRef.current = onEditPartCost;

  const gridItems = useMemo(() => items, [items]);

  const columns = useMemo<readonly CollectionColumnOption<BomRollupPartItem>[]>(() => {
    const base: CollectionColumnOption<BomRollupPartItem>[] = [
      {
        key: 'risk_flags',
        label: '风险热力',
        minWidth: 168,
        filter: true,
        filterValueGetter: (item) =>
          item.risk_flags.length === 0
            ? '健康'
            : item.risk_flags.map((flag) => BOM_RISK_FLAG_LABELS[flag]).join(' '),
        render: (item) => (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            {item.risk_flags.length === 0 ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 7px',
                  borderRadius: 999,
                  fontSize: 12,
                  border: `1px solid ${ROLLUP_TOKENS.healthyGreenBorder}`,
                  background: ROLLUP_TOKENS.healthyGreenBg,
                  color: ROLLUP_TOKENS.healthyGreen,
                }}
              >
                健康
              </span>
            ) : (
              item.risk_flags.map((flag) => {
                const palette = RISK_DOT_COLORS[flag];
                return (
                  <span
                    key={flag}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 7px',
                      borderRadius: 999,
                      fontSize: 12,
                      border: `1px solid ${palette.border}`,
                      background: palette.bg,
                      color: palette.text,
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: palette.dot,
                        display: 'inline-block',
                      }}
                    />
                    {BOM_RISK_FLAG_LABELS[flag]}
                  </span>
                );
              })
            )}
          </div>
        ),
      },
      {
        key: 'sap_code',
        label: 'SAP 料号 / 物料名称',
        primary: true,
        minWidth: 204,
        filter: true,
        filterValueGetter: (item) => `${item.sap_code} ${item.name}`,
        render: (item) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{item.sap_code}</div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
              {item.name}
              {item.is_cbb_reuse ? ' · CBB' : ''}
            </div>
          </div>
        ),
      },
      {
        key: 'total_qty_per_unit',
        label: '层级 / 单机总用量',
        align: 'right',
        width: 148,
        minWidth: 124,
        filter: 'number',
        filterValueGetter: (item) => item.total_qty_per_unit,
        render: (item) => (
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', lineHeight: 1.35 }}>
            <div style={{ fontWeight: 500 }}>
              {formatQty(item.total_qty_per_unit)} {item.unit}
            </div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
              L{item.min_level}
              {item.max_level !== item.min_level ? `~L${item.max_level}` : ''} · {item.occurrences}{' '}
              处
            </div>
          </div>
        ),
      },
      {
        key: 'valid_avl_count',
        label: 'AVL / 替代',
        align: 'right',
        width: 124,
        minWidth: 108,
        filter: 'number',
        filterValueGetter: (item) => item.valid_avl_count,
        render: (item) => (
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', lineHeight: 1.35 }}>
            <div style={{ fontSize: 12 }}>有效 AVL: {item.valid_avl_count}</div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
              活跃替代: {item.active_substitute_count}
            </div>
          </div>
        ),
      },
      {
        key: 'target_unit_cost_cny',
        label: '参考单价 / 档位',
        align: 'right',
        width: 148,
        minWidth: 124,
        filter: canManageCosts ? 'number' : true,
        filterValueGetter: (item) =>
          canManageCosts
            ? (item.target_unit_cost_cny ?? null)
            : item.cost_tier
              ? COST_TIER_LABELS[item.cost_tier]
              : '未定档',
        render: (item) => (
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', lineHeight: 1.35 }}>
            <div style={{ fontWeight: 500 }}>
              {item.is_missing_cost
                ? '待补估'
                : canManageCosts
                  ? formatCny(item.target_unit_cost_cny)
                  : '区间受控'}
            </div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
              {item.cost_tier ? COST_TIER_LABELS[item.cost_tier] : '未定档'}
            </div>
          </div>
        ),
      },
      {
        key: 'extended_cost_cny',
        label: '单机小计 / 占比',
        align: 'right',
        width: 148,
        minWidth: 128,
        filter: canManageCosts ? 'number' : true,
        filterValueGetter: (item) =>
          canManageCosts ? (item.extended_cost_cny ?? null) : '脱敏受控',
        render: (item) => (
          <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', lineHeight: 1.35 }}>
            <div style={{ fontWeight: 600 }}>
              {item.is_missing_cost
                ? '待补估'
                : canManageCosts
                  ? formatCny(item.extended_cost_cny)
                  : '脱敏受控'}
            </div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
              {canManageCosts && item.cost_share_pct !== null
                ? `占比 ${item.cost_share_pct}%`
                : '仅管理员见明细价'}
            </div>
          </div>
        ),
      },
    ];

    if (canManageCosts) {
      base.push({
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 112,
        minWidth: 100,
        render: (item) => (
          <button
            type="button"
            style={SMALL_BTN_STYLE}
            onClick={() => onEditPartCostRef.current(item)}
          >
            维护参考价
          </button>
        ),
      });
    }

    return base;
  }, [canManageCosts]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 14, fontWeight: 600, marginRight: 6 }}>四维风险热力明细表</span>
          {(
            [
              ['all', `全部 (${summary.unique_leaf_parts})`],
              ['eol_frozen', `停产/冻结 (${summary.eol_part_count})`],
              ['single_source', `单供无替 (${summary.single_source_count})`],
              ['ex_critical', `防爆/安规锁 (${summary.ex_critical_count})`],
              ['missing_cost', `缺参考价 (${summary.missing_cost_count})`],
            ] as const
          ).map(([key, label]) => {
            const active = riskFilter === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onRiskFilterChange(key)}
                style={{
                  ...SMALL_BTN_STYLE,
                  border: active ? `1px solid ${ROLLUP_TOKENS.brand}` : NEUTRAL_BORDER,
                  background: active ? ROLLUP_TOKENS.brand : ROLLUP_TOKENS.surface,
                  color: active ? 'var(--primary-foreground)' : ROLLUP_TOKENS.textPrimary,
                }}
              >
                {label}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          aria-label="筛选物料料号或名称"
          value={searchTerm}
          onChange={(e) => onSearchTermChange(e.target.value)}
          placeholder="筛选料号 / 名称 / 分类..."
          style={{ ...INPUT_STYLE, width: 210 }}
        />
      </div>

      <CollectionView<BomRollupPartItem>
        label="四维风险热力明细表"
        manual
        items={gridItems}
        getItemId={getRollupRowId}
        totalCount={gridItems.length}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        searchable={false}
        emptyTitle="当前筛选条件下无匹配物料"
      />
    </div>
  );
};
