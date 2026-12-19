import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BomCostTargetRecord,
  BomCostTargetUpsertInput,
  BomRollupPartItem,
  BomRollupResult,
  CostVarianceBand,
  PartTargetCostUpsertInput,
} from '../../shared/bom-rollup/index';
import {
  BomRollupHeatmapTable,
  TopContributorsSection,
  type RiskFilterKey,
} from './BomRollupHeatmapTable';
import { BomTargetEditModal, PartCostEditModal } from './BomRollupModals';
import { useBomRollupApi, type BomRollupApiClient } from './bomRollupApi';
import {
  CARD_STYLE,
  formatCny,
  INPUT_STYLE,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  ROLLUP_TOKENS,
  SECONDARY_BTN_STYLE,
} from './styles';

function costMessage(message: string | null) {
  return message?.replace(/rd_builder\s*\/\s*admin\s*\/\s*plm_admin/g, '系统管理员、平台管理员或 PLM 管理员')
    .replace('落库保存', '保存') ?? null;
}

const VARIANCE_BAND_LABELS: Record<CostVarianceBand, string> = {
  under_target: '低于基线 (>10%)',
  on_target: '符合目标基线',
  over_minor: '轻度超基线 (≤10%)',
  over_major: '显著超基线 (>10%)',
  unbaselined: '尚未设目标基线',
};

export interface BomRollupPanelProps {
  api?: BomRollupApiClient;
  apiClient?: APIClientLike | null;
  initialProductSapCode?: string;
  initialRollup?: BomRollupResult | null;
}

export const BomRollupPanel: React.FC<BomRollupPanelProps> = ({
  api: injectedApi,
  apiClient,
  initialProductSapCode = '',
  initialRollup = null,
}) => {
  const defaultApi = useBomRollupApi(apiClient);
  const api = injectedApi ?? defaultApi;

  const [productInput, setProductInput] = useState(
    initialProductSapCode || initialRollup?.summary.product_sap_code || '',
  );
  const [rollup, setRollup] = useState<BomRollupResult | null>(initialRollup);
  const [savedTargets, setSavedTargets] = useState<BomCostTargetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [riskFilter, setRiskFilter] = useState<RiskFilterKey>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [showTargetModal, setShowTargetModal] = useState(false);
  const [editingPart, setEditingPart] = useState<BomRollupPartItem | null>(null);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadTargets = useCallback(async () => {
    try {
      const res = await api.listBomCostTargets({ limit: 30 });
      setSavedTargets(res.items ?? []);
    } catch {
      // Non-blocking: baseline list is an optional helper
    }
  }, [api]);

  const runRollup = useCallback(
    async (sapCode: string) => {
      const trimmed = sapCode.trim();
      if (!trimmed) {
        setError('请输入整机 SAP 料号（例如成品主数据编号）后再执行卷算');
        return;
      }
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        const res = await api.calculateRollup({ product_sap_code: trimmed });
        setRollup(res);
        setProductInput(trimmed);
      } catch (err: any) {
        setError(errorText(err, 'BOM 成本卷算加载失败'));
      } finally {
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    void loadTargets();
    if (!initialRollup && initialProductSapCode.trim()) {
      void runRollup(initialProductSapCode);
    }
  }, [initialProductSapCode, initialRollup, loadTargets, runRollup]);

  const handleSaveSnapshot = async () => {
    if (!rollup) return;
    setSavingSnapshot(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.saveSnapshot({
        product_sap_code: rollup.summary.product_sap_code,
        expected_lock_version: rollup.target_record?.lock_version,
      });
      setRollup(updated);
      setNotice('已保存整机目标成本与 BOM 风险热力快照');
      void loadTargets();
    } catch (err: any) {
      setError(errorText(err, '保存快照失败'));
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleTargetSubmit = async (input: BomCostTargetUpsertInput) => {
    setModalSubmitting(true);
    setModalError(null);
    try {
      await api.upsertBomCostTarget(input);
      setShowTargetModal(false);
      setNotice(`已更新整机 ${input.product_sap_code} 目标成本基线`);
      await runRollup(input.product_sap_code);
      void loadTargets();
    } catch (err: any) {
      setModalError(errorText(err, '保存整机目标成本失败'));
    } finally {
      setModalSubmitting(false);
    }
  };

  const handlePartCostSubmit = async (input: PartTargetCostUpsertInput) => {
    setModalSubmitting(true);
    setModalError(null);
    try {
      await api.upsertPartTargetCost(input);
      setEditingPart(null);
      setNotice(`已更新物料 ${input.sap_code} 工程目标参考价`);
      if (rollup) {
        await runRollup(rollup.summary.product_sap_code);
      }
    } catch (err: any) {
      setModalError(errorText(err, '保存物料工程参考价失败'));
    } finally {
      setModalSubmitting(false);
    }
  };

  const filteredItems = useMemo(() => {
    if (!rollup) return [];
    const q = searchTerm.trim().toLowerCase();
    return rollup.heatmap_items.filter((item) => {
      if (riskFilter !== 'all' && !item.risk_flags.includes(riskFilter)) return false;
      if (!q) return true;
      return (
        item.sap_code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        (item.category ?? '').toLowerCase().includes(q)
      );
    });
  }, [rollup, riskFilter, searchTerm]);

  const summary = rollup?.summary ?? null;
  const canManageCosts = Boolean(rollup?.can_manage_costs);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, color: ROLLUP_TOKENS.textPrimary }}>
      {/* Header & Query Toolbar */}
      <div style={{ ...CARD_STYLE, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>PLM 单机 BOM 目标成本卷算与风险热力图</div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary, marginTop: 2 }}>
              仅展示工程目标参考成本与成本区间档位，严禁录入或展示真实采购合同底价/财务结算价
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {savedTargets.length > 0 && (
              <RdSelect
                aria-label="已建基线整机快选"
                value={savedTargets.some((t) => t.product_sap_code === productInput) ? productInput : ''}
                onValueChange={(nextValue) => {
                  if (nextValue) {
                    setProductInput(nextValue);
                    void runRollup(nextValue);
                  }
                }}
                style={{ ...INPUT_STYLE, minWidth: 160 }}
                options={[
                  { value: '', label: '快选已建基线整机...' },
                  ...savedTargets.map((t) => ({ value: t.product_sap_code, label: `${t.product_sap_code} ${t.target_bom_cost_cny !== null
                      ? `（目标 ${formatCny(t.target_bom_cost_cny)}）`
                      : `（健康分 ${t.risk_score ?? '-'}）`}` })),
                ]}
              />
            )}

            <input
              type="text"
              aria-label="整机 SAP 料号"
              value={productInput}
              onChange={(e) => setProductInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void runRollup(productInput);
              }}
              placeholder="输入整机 SAP 料号，如 7001002758"
              style={{ ...INPUT_STYLE, width: 220, ...MONO_CODE_STYLE }}
            />
            <button
              type="button"
              style={PRIMARY_BTN_STYLE}
              disabled={loading}
              onClick={() => void runRollup(productInput)}
            >
              {loading ? '卷算中...' : '一键卷算'}
            </button>

            {rollup && canManageCosts && (
              <>
                <button
                  type="button"
                  style={SECONDARY_BTN_STYLE}
                  onClick={() => {
                    setModalError(null);
                    setShowTargetModal(true);
                  }}
                >
                  设定整机目标成本
                </button>
                <button
                  type="button"
                  style={SECONDARY_BTN_STYLE}
                  disabled={savingSnapshot || rollup.summary.bom_status !== 'complete'}
                  onClick={() => void handleSaveSnapshot()}
                >
                  {savingSnapshot ? '保存中...' : '保存卷算快照'}
                </button>
              </>
            )}
          </div>
        </div>

        {rollup && !canManageCosts && (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: 6,
              border: NEUTRAL_BORDER,
              background: ROLLUP_TOKENS.surfaceMuted,
              fontSize: 12,
              color: ROLLUP_TOKENS.textSecondary,
            }}
          >
            当前为研发只读视图。仅系统管理员、平台管理员或 PLM 管理员可维护工程目标参考价和整机成本基线。
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.eolRedBorder}`,
              background: ROLLUP_TOKENS.eolRedBg,
              color: ROLLUP_TOKENS.eolRed,
              fontSize: 12,
            }}
          >
            {costMessage(error)}
          </div>
        )}

        {notice && (
          <div
            role="status"
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.healthyGreenBorder}`,
              background: ROLLUP_TOKENS.healthyGreenBg,
              color: ROLLUP_TOKENS.healthyGreen,
              fontSize: 12,
            }}
          >
            {notice}
          </div>
        )}

        {summary && (summary.bom_status === 'product_not_found' || summary.bom_status === 'empty_bom') && (
          <div
            role="alert"
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.eolRedBorder}`,
              background: ROLLUP_TOKENS.eolRedBg,
              color: ROLLUP_TOKENS.eolRed,
              fontSize: 12,
            }}
          >
            {summary.bom_status === 'product_not_found'
              ? `未找到整机料号 ${summary.product_sap_code}，不可保存快照。`
              : `整机 ${summary.product_sap_code} 暂无有效 BOM 明细行，不可保存空 BOM 快照。`}
          </div>
        )}

        {summary?.depth_truncated && (
          <div
            role="status"
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.singleOrangeBorder}`,
              background: ROLLUP_TOKENS.singleOrangeBg,
              color: ROLLUP_TOKENS.singleOrange,
              fontSize: 12,
            }}
          >
            BOM 超过 8 层，本次仅汇总前 8 层，请核对更深层的子件。
          </div>
        )}

        {summary?.cycle_detected && (
          <div
            role="alert"
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.singleOrangeBorder}`,
              background: ROLLUP_TOKENS.singleOrangeBg,
              color: ROLLUP_TOKENS.singleOrange,
              fontSize: 12,
            }}
          >
            以下 BOM 存在循环引用，已停止展开相关子件：{summary.cycle_paths.join('；')}
          </div>
        )}
      </div>

      {!summary ? (
        <div
          style={{
            ...CARD_STYLE,
            padding: '44px 20px',
            textAlign: 'center',
            color: ROLLUP_TOKENS.textSecondary,
            fontSize: 13,
          }}
        >
          输入整机料号并点击「一键卷算」，即可展开最多 8 层多级 BOM 工程参考成本与四维风险热力图。
        </div>
      ) : (
        <>
          {/* 4 Concise KPI Cards */}
          <div
            data-testid="bom-rollup-kpi-grid"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}
          >
            <div style={{ ...CARD_STYLE, padding: '14px 16px' }}>
              <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>目标成本偏差</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
                {summary.cost_redacted_reason
                  ? VARIANCE_BAND_LABELS[summary.cost_variance_band]
                  : formatCny(summary.rolled_up_target_cost_cny)}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: ROLLUP_TOKENS.textSecondary,
                  marginTop: 6,
                  display: 'flex',
                  gap: 6,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  {summary.cost_redacted_reason
                    ? '精确金额仅管理员可见'
                    : `基线 ${formatCny(summary.target_bom_cost_cny)}`}
                </span>
                {summary.cost_variance_pct !== null && (
                  <span
                    style={{
                      padding: '1px 6px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 600,
                      border: `1px solid ${
                        summary.cost_variance_pct > 0
                          ? ROLLUP_TOKENS.eolRedBorder
                          : ROLLUP_TOKENS.healthyGreenBorder
                      }`,
                      background:
                        summary.cost_variance_pct > 0
                          ? ROLLUP_TOKENS.eolRedBg
                          : ROLLUP_TOKENS.healthyGreenBg,
                      color:
                        summary.cost_variance_pct > 0
                          ? ROLLUP_TOKENS.eolRed
                          : ROLLUP_TOKENS.healthyGreen,
                    }}
                  >
                    {summary.cost_variance_pct > 0 ? '+' : ''}
                    {summary.cost_variance_pct}%
                  </span>
                )}
              </div>
            </div>

            <div style={{ ...CARD_STYLE, padding: '14px 16px' }}>
              <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>风险健康分</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 6 }}>
                <span style={{ fontSize: 22, fontWeight: 700 }}>{summary.risk_score}</span>
                <span style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>
                  / 100 · {summary.health_grade} 级
                </span>
              </div>
              <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary, marginTop: 6 }}>
                CBB 复用率 {summary.cbb_reuse_pct}% · 展开 {summary.max_depth_reached} 层
              </div>
            </div>

            <div style={{ ...CARD_STYLE, padding: '14px 16px' }}>
              <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>停产与单供件数</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
                {summary.eol_part_count + summary.single_source_count} 项
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: ROLLUP_TOKENS.textSecondary,
                  marginTop: 6,
                  display: 'flex',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ color: ROLLUP_TOKENS.eolRed }}>停产 {summary.eol_part_count}</span>
                <span style={{ color: ROLLUP_TOKENS.singleOrange }}>
                  单供 {summary.single_source_count}
                </span>
                <span style={{ color: ROLLUP_TOKENS.exPurple }}>
                  防爆锁 {summary.ex_critical_count}
                </span>
              </div>
            </div>

            <div style={{ ...CARD_STYLE, padding: '14px 16px' }}>
              <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary }}>参考价覆盖率</div>
              <div style={{ fontSize: 22, fontWeight: 700, marginTop: 6 }}>
                {summary.cost_coverage_pct}%
              </div>
              <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary, marginTop: 6 }}>
                已估 {summary.costed_leaf_parts} / {summary.unique_leaf_parts} 颗底料（缺{' '}
                {summary.missing_cost_count}）
              </div>
            </div>
          </div>

          <TopContributorsSection
            summary={summary}
            contributors={rollup?.top_cost_contributors ?? []}
            canManageCosts={canManageCosts}
          />

          <BomRollupHeatmapTable
            summary={summary}
            items={filteredItems}
            riskFilter={riskFilter}
            searchTerm={searchTerm}
            canManageCosts={canManageCosts}
            onRiskFilterChange={setRiskFilter}
            onSearchTermChange={setSearchTerm}
            onEditPartCost={(part) => {
              setModalError(null);
              setEditingPart(part);
            }}
          />
        </>
      )}

      {showTargetModal && summary && (
        <BomTargetEditModal
          productSapCode={summary.product_sap_code}
          initialTargetCost={summary.target_bom_cost_cny}
          initialSourceBasis={rollup?.target_record?.source_basis}
          initialBasisRef={rollup?.target_record?.basis_ref}
          lockVersion={rollup?.target_record?.lock_version}
          submitting={modalSubmitting}
          error={costMessage(modalError)}
          onClose={() => setShowTargetModal(false)}
          onSubmit={handleTargetSubmit}
        />
      )}

      {editingPart && (
        <PartCostEditModal
          part={editingPart}
          submitting={modalSubmitting}
          error={costMessage(modalError)}
          onClose={() => setEditingPart(null)}
          onSubmit={handlePartCostSubmit}
        />
      )}
    </div>
  );
};
