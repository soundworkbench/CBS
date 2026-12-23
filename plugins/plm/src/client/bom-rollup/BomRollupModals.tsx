import { X } from 'lucide-react';
import { Button, Checkbox, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { Overlay } from '../ui/Overlay';
import React, { useState } from 'react';
import {
  COST_SOURCE_BASES,
  COST_SOURCE_BASIS_LABELS,
  COST_TIERS,
  COST_TIER_LABELS,
  type BomCostTargetUpsertInput,
  type BomRollupPartItem,
  type CostSourceBasis,
  type CostTier,
  type PartTargetCostUpsertInput,
} from '../../shared/bom-rollup/index';
import {
  INPUT_STYLE,
  MODAL_BOX_STYLE,
  MODAL_OVERLAY_STYLE,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  ROLLUP_TOKENS,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './styles';

export interface BomTargetEditModalProps {
  productSapCode: string;
  initialTargetCost: number | null;
  initialSourceBasis?: CostSourceBasis | null;
  initialBasisRef?: string | null;
  lockVersion?: number;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: BomCostTargetUpsertInput) => Promise<void> | void;
}

export const BomTargetEditModal: React.FC<BomTargetEditModalProps> = ({
  productSapCode,
  initialTargetCost,
  initialSourceBasis,
  initialBasisRef,
  lockVersion,
  submitting,
  error,
  onClose,
  onSubmit,
}) => {
  const [targetCostStr, setTargetCostStr] = useState(
    initialTargetCost !== null ? String(initialTargetCost) : '',
  );
  const [sourceBasis, setSourceBasis] = useState<CostSourceBasis>(
    initialSourceBasis ?? 'target_budget',
  );
  const [basisRef, setBasisRef] = useState(initialBasisRef ?? 'BUDGET-2026-001');
  const [confirmNonProc, setConfirmNonProc] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(targetCostStr.trim());
    if (!targetCostStr.trim() || !Number.isFinite(parsed) || parsed < 0) {
      setLocalError('请输入大于等于 0 的整机工程目标成本基线（CNY）');
      return;
    }
    if (!basisRef.trim()) {
      setLocalError('请填写可追溯的立项预算/评审依据编号（如 BUDGET-2026-001）');
      return;
    }
    if (!confirmNonProc) {
      setLocalError('请勾选确认该目标基线为脱敏工程参考而非真实采购合同底价');
      return;
    }
    setLocalError(null);
    await onSubmit({
      product_sap_code: productSapCode,
      target_bom_cost_cny: parsed,
      source_basis: sourceBasis,
      basis_ref: basisRef.trim(),
      confirm_non_procurement: true,
      expected_lock_version: lockVersion,
    });
  };

  return (
    <Overlay style={MODAL_OVERLAY_STYLE} onRequestClose={onClose} canClose={() => !(submitting)} protectChanges aria-label="设定整机目标成本基线">
      <div style={MODAL_BOX_STYLE}>
        <div
          style={{
            padding: '14px 18px',
            borderBottom: NEUTRAL_BORDER,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
              设定整机 BOM 目标成本基线
            </div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary, marginTop: 2 }}>
              整机料号：<span style={MONO_CODE_STYLE}>{productSapCode}</span>
            </div>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.infoBlueBorder}`,
              background: ROLLUP_TOKENS.infoBlueBg,
              color: ROLLUP_TOKENS.infoBlue,
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            商业机密红线：仅维护研发立项与降本评审专用的工程目标参考基线，须填报可追溯依据编号并确认不含采购底价。
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
              整机目标参考成本基线 (CNY)
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              aria-label="整机目标成本基线"
              value={targetCostStr}
              onChange={(e) => setTargetCostStr(e.target.value)}
              placeholder="例如：1850.00"
              style={{ ...INPUT_STYLE, width: '100%' }}
              required
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                基线来源依据
              </span>
              <RdSelect
                aria-label="整机基线来源依据"
                value={sourceBasis}
                onValueChange={(nextValue) => setSourceBasis(nextValue as CostSourceBasis)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={COST_SOURCE_BASES.map((basis) => ({ value: basis, label: COST_SOURCE_BASIS_LABELS[basis] }))}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                可追溯依据编号
              </span>
              <input
                type="text"
                aria-label="整机基线依据编号"
                value={basisRef}
                onChange={(e) => setBasisRef(e.target.value)}
                placeholder="如 BUDGET-2026-001"
                style={{ ...INPUT_STYLE, width: '100%', ...MONO_CODE_STYLE }}
                required
              />
            </label>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: ROLLUP_TOKENS.textPrimary }}>
            <Checkbox
              aria-label="确认整机基线非采购底价"
              checked={confirmNonProc}
              onCheckedChange={(next) => setConfirmNonProc(next === true)}
            />
            确认该数值为脱敏工程目标参考基线，非真实采购合同底价或财务结算价
          </label>

          {(localError || error) && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 7,
                border: `1px solid ${ROLLUP_TOKENS.eolRedBorder}`,
                background: ROLLUP_TOKENS.eolRedBg,
                color: ROLLUP_TOKENS.eolRed,
                fontSize: 12,
              }}
            >
              {localError || error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" style={SECONDARY_BTN_STYLE} onClick={onClose}>
              取消
            </button>
            <button type="submit" style={PRIMARY_BTN_STYLE} disabled={submitting}>
              {submitting ? '保存中...' : '保存目标基线'}
            </button>
          </div>
        </form>
      </div>
    </Overlay>
  );
};

export interface PartCostEditModalProps {
  part: BomRollupPartItem;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: PartTargetCostUpsertInput) => Promise<void> | void;
}

export const PartCostEditModal: React.FC<PartCostEditModalProps> = ({
  part,
  submitting,
  error,
  onClose,
  onSubmit,
}) => {
  const [unitCostStr, setUnitCostStr] = useState(
    part.target_unit_cost_cny !== null ? String(part.target_unit_cost_cny) : '',
  );
  const [costTier, setCostTier] = useState<CostTier>(part.cost_tier ?? 'medium');
  const [sourceBasis, setSourceBasis] = useState<CostSourceBasis>(
    part.source_basis ?? 'engineering_estimate',
  );
  const [basisRef, setBasisRef] = useState('EST-2026-001');
  const [confirmNonProc, setConfirmNonProc] = useState(true);
  const [effectiveYearStr, setEffectiveYearStr] = useState(String(part.effective_year ?? 2026));
  const [notes, setNotes] = useState(part.notes ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedCost = Number(unitCostStr.trim());
    if (!unitCostStr.trim() || !Number.isFinite(parsedCost) || parsedCost < 0) {
      setLocalError('工程目标参考单价必须为大于等于 0 的有效数字');
      return;
    }
    const parsedYear = Number.parseInt(effectiveYearStr, 10);
    if (!Number.isInteger(parsedYear) || parsedYear < 2020 || parsedYear > 2099) {
      setLocalError('适用年度必须为 2020-2099 之间的整数');
      return;
    }
    if (!basisRef.trim()) {
      setLocalError('请填写可追溯的工程估算/公开目录依据编号（如 EST-2026-001）');
      return;
    }
    if (!confirmNonProc) {
      setLocalError('请勾选确认该参考单价非真实采购合同底价');
      return;
    }
    setLocalError(null);
    await onSubmit({
      sap_code: part.sap_code,
      target_unit_cost_cny: parsedCost,
      cost_tier: costTier,
      source_basis: sourceBasis,
      basis_ref: basisRef.trim(),
      confirm_non_procurement: true,
      effective_year: parsedYear,
      notes: notes.trim() || null,
      expected_lock_version: part.cost_lock_version ?? undefined,
    });
  };

  return (
    <Overlay style={MODAL_OVERLAY_STYLE} onRequestClose={onClose} canClose={() => !(submitting)} protectChanges aria-label="维护物料工程参考价">
      <div style={MODAL_BOX_STYLE}>
        <div
          style={{
            padding: '14px 18px',
            borderBottom: NEUTRAL_BORDER,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
              维护单料工程目标参考价
            </div>
            <div style={{ fontSize: 12, color: ROLLUP_TOKENS.textSecondary, marginTop: 2 }}>
              <span style={MONO_CODE_STYLE}>{part.sap_code}</span> · {part.name}
            </div>
          </div>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 11 }}>
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 7,
              border: `1px solid ${ROLLUP_TOKENS.singleOrangeBorder}`,
              background: ROLLUP_TOKENS.singleOrangeBg,
              color: ROLLUP_TOKENS.singleOrange,
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            仅限研发工程估算与公开行情参考价；系统自动拦截采购价/合同底价/财务结算价及个人 PII。
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                工程目标参考单价 (CNY)
              </span>
              <input
                type="number"
                step="0.0001"
                min="0"
                aria-label="工程目标参考单价"
                value={unitCostStr}
                onChange={(e) => setUnitCostStr(e.target.value)}
                placeholder="例如：38.50"
                style={{ ...INPUT_STYLE, width: '100%' }}
                required
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                成本区间档位
              </span>
              <RdSelect
                aria-label="成本区间档位"
                value={costTier}
                onValueChange={(nextValue) => setCostTier(nextValue as CostTier)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={COST_TIERS.map((tier) => ({ value: tier, label: COST_TIER_LABELS[tier] }))}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                参考依据来源
              </span>
              <RdSelect
                aria-label="参考依据来源"
                value={sourceBasis}
                onValueChange={(nextValue) => setSourceBasis(nextValue as CostSourceBasis)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={COST_SOURCE_BASES.map((basis) => ({ value: basis, label: COST_SOURCE_BASIS_LABELS[basis] }))}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                可追溯依据编号
              </span>
              <input
                type="text"
                aria-label="工程依据编号"
                value={basisRef}
                onChange={(e) => setBasisRef(e.target.value)}
                placeholder="如 EST-2026-001"
                style={{ ...INPUT_STYLE, width: '100%', ...MONO_CODE_STYLE }}
                required
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
                适用年度
              </span>
              <input
                type="number"
                min="2020"
                max="2099"
                aria-label="适用年度"
                value={effectiveYearStr}
                onChange={(e) => setEffectiveYearStr(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                required
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: ROLLUP_TOKENS.textPrimary }}>
              工程估算说明（选填，不含采购价）
            </span>
            <Textarea
              rows={2}
              aria-label="工程估算说明"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="例如：参考 2026 公开目录行情与同类压电模组工程预算估算"
              style={TEXTAREA_STYLE}
            />
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: ROLLUP_TOKENS.textPrimary }}>
            <Checkbox
              aria-label="确认单料参考价非采购底价"
              checked={confirmNonProc}
              onCheckedChange={(next) => setConfirmNonProc(next === true)}
            />
            确认该单价为脱敏工程参考估算，非真实采购合同底价或财务结算价
          </label>

          {(localError || error) && (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 7,
                border: `1px solid ${ROLLUP_TOKENS.eolRedBorder}`,
                background: ROLLUP_TOKENS.eolRedBg,
                color: ROLLUP_TOKENS.eolRed,
                fontSize: 12,
              }}
            >
              {localError || error}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" style={SECONDARY_BTN_STYLE} onClick={onClose}>
              取消
            </button>
            <button type="submit" style={PRIMARY_BTN_STYLE} disabled={submitting}>
              {submitting ? '保存中...' : '保存参考价'}
            </button>
          </div>
        </form>
      </div>
    </Overlay>
  );
};
