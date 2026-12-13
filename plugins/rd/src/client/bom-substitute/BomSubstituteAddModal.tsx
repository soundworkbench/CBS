import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { Overlay } from '../ui/Overlay';
import React, { useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import type { BomSubstituteAddInput, SubstituteScope } from '../../shared/bom-substitute/index';
import { BomSubstituteApiError } from './bomSubstituteApi';
import {
  BOM_SUB_TOKENS,
  INPUT_STYLE,
  MODAL_BOX_STYLE,
  MODAL_OVERLAY_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './styles';

export interface BomSubstituteAddModalProps {
  open: boolean;
  defaultParentSapCode?: string;
  defaultPrimarySapCode?: string;
  defaultBomRowId?: number | null;
  onClose: () => void;
  onSubmit: (input: BomSubstituteAddInput) => Promise<void>;
}

const FIELD_LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
  fontWeight: 500,
  color: BOM_SUB_TOKENS.textSecondary,
  marginBottom: 4,
};

export const BomSubstituteAddModal: React.FC<BomSubstituteAddModalProps> = ({
  open,
  defaultParentSapCode = '',
  defaultPrimarySapCode = '',
  defaultBomRowId = null,
  onClose,
  onSubmit,
}) => {
  const [scope, setScope] = useState<SubstituteScope>(
    defaultParentSapCode ? 'local_row' : 'global_part',
  );
  const [parentSapCode, setParentSapCode] = useState(defaultParentSapCode);
  const [bomRowId, setBomRowId] = useState(defaultBomRowId ? String(defaultBomRowId) : '');
  const [primarySapCode, setPrimarySapCode] = useState(defaultPrimarySapCode);
  const [substituteSapCode, setSubstituteSapCode] = useState('');
  const [priority, setPriority] = useState('10');
  const [qtyRatio, setQtyRatio] = useState('1');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [approvalEcrNo, setApprovalEcrNo] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exBlockedDetails, setExBlockedDetails] = useState<{
    message: string;
    certNo: string | null;
    allowWithEcr: boolean;
  } | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setExBlockedDetails(null);

    const parsedPriority = Number.parseInt(priority, 10);
    const parsedRatio = Number.parseFloat(qtyRatio);
    const parsedRowId = bomRowId.trim() ? Number.parseInt(bomRowId.trim(), 10) : null;

    if (!primarySapCode.trim() || !substituteSapCode.trim()) {
      setErrorMessage('请填写主料号与替代料号');
      return;
    }
    if (scope === 'local_row' && !parentSapCode.trim()) {
      setErrorMessage('行级局部替代必须填写整机/父件 SAP 料号');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        scope,
        parent_sap_code: scope === 'local_row' ? parentSapCode.trim() : null,
        bom_row_id: scope === 'local_row' && parsedRowId && Number.isFinite(parsedRowId) ? parsedRowId : null,
        primary_sap_code: primarySapCode.trim(),
        substitute_sap_code: substituteSapCode.trim(),
        priority: Number.isFinite(parsedPriority) ? parsedPriority : 10,
        qty_ratio: Number.isFinite(parsedRatio) ? parsedRatio : 1,
        effective_from: effectiveFrom.trim() || null,
        effective_to: effectiveTo.trim() || null,
        approval_ecr_no: approvalEcrNo.trim() || null,
        reason: reason.trim() || null,
      });
      onClose();
    } catch (err) {
      if (err instanceof BomSubstituteApiError && err.code === 'EX_PROOF_SUBSTITUTION_BLOCKED') {
        const certNo =
          typeof err.details?.cert_no === 'string' && err.details.cert_no
            ? err.details.cert_no
            : null;
        const allowWithEcr = Boolean(err.details?.allow_substitute_with_ecr);
        setExBlockedDetails({
          message: err.message,
          certNo,
          allowWithEcr,
        });
      } else {
        setErrorMessage(errorText(err, '提交替代料失败'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Overlay style={MODAL_OVERLAY_STYLE} onRequestClose={onClose} canClose={() => !(submitting)} protectChanges aria-label="新增 BOM 替代料">
      <div style={MODAL_BOX_STYLE}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: NEUTRAL_BORDER,
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 600, color: BOM_SUB_TOKENS.textPrimary }}>
              新增 BOM 替代料关系
            </div>
            <div style={{ fontSize: 12, color: BOM_SUB_TOKENS.textSecondary, marginTop: 2 }}>
              行级局部替代仅对目标整机生效，自动与防爆机型隔离
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭弹窗"
            style={{ ...SECONDARY_BTN_STYLE, width: 30, padding: 0 }}
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 18, overflowY: 'auto', display: 'grid', gap: 12 }}>
          {exBlockedDetails ? (
            <div
              data-testid="ex-guard-block-alert"
              role="alert"
              style={{
                padding: '12px 14px',
                borderRadius: 8,
                border: `1px solid ${BOM_SUB_TOKENS.exRedBorder}`,
                background: BOM_SUB_TOKENS.exRedBg,
                color: BOM_SUB_TOKENS.exRed,
                display: 'flex',
                gap: 10,
                alignItems: 'flex-start',
              }}
            >
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div style={{ fontSize: 13, lineHeight: 1.5 }}>
                <div style={{ fontWeight: 600 }}>防爆/安规关键件禁替护栏已拦截本次操作</div>
                <div style={{ marginTop: 4 }}>{exBlockedDetails.message}</div>
                {exBlockedDetails.certNo ? (
                  <div style={{ marginTop: 4, fontSize: 12 }}>
                    关联合规证书号：{exBlockedDetails.certNo}
                  </div>
                ) : null}
                <div style={{ marginTop: 6, fontSize: 12, color: 'var(--cs-danger-fg)' }}>
                  {exBlockedDetails.allowWithEcr
                    ? '提示：请填写已在 PLM 评审通过的 ECR 编号（approval_ecr_no）后重试，或对非防爆机型使用行级局部替代。本次拦截尝试已记入审计留痕。'
                    : '提示：当前物料配置为绝对禁替锁，需先由安规/PLM 管理员在「防爆禁替锁」页签核验后方可调整。本次拦截尝试已记入审计留痕。'}
                </div>
              </div>
            </div>
          ) : null}

          {errorMessage ? (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                border: `1px solid ${BOM_SUB_TOKENS.exRedBorder}`,
                background: BOM_SUB_TOKENS.exRedBg,
                color: BOM_SUB_TOKENS.exRed,
                fontSize: 13,
              }}
            >
              {errorMessage}
            </div>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="sub-scope" style={FIELD_LABEL_STYLE}>
                替代作用域 *
              </label>
              <RdSelect
                id="sub-scope"
                value={scope}
                onValueChange={(nextValue) => setScope(nextValue as SubstituteScope)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={[
                  { value: 'local_row', label: 'BOM 行级局部替代 (local_row)' },
                  { value: 'global_part', label: '全库全局替代 (global_part)' },
                ]}
              />
            </div>
            <div>
              <label htmlFor="sub-parent-sap" style={FIELD_LABEL_STYLE}>
                整机/父件 SAP 料号 {scope === 'local_row' ? '*' : '（全局替代留空）'}
              </label>
              <input
                id="sub-parent-sap"
                value={scope === 'local_row' ? parentSapCode : ''}
                disabled={scope === 'global_part'}
                onChange={(e) => setParentSapCode(e.target.value)}
                placeholder={scope === 'local_row' ? '例如 7001002800' : '全局替代不绑定整机'}
                style={{ ...INPUT_STYLE, width: '100%', opacity: scope === 'global_part' ? 0.6 : 1 }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="sub-primary-sap" style={FIELD_LABEL_STYLE}>
                主料 SAP 料号 *
              </label>
              <input
                id="sub-primary-sap"
                value={primarySapCode}
                onChange={(e) => setPrimarySapCode(e.target.value)}
                placeholder="例如 7004001235"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="sub-substitute-sap" style={FIELD_LABEL_STYLE}>
                替代料 SAP 料号 *
              </label>
              <input
                id="sub-substitute-sap"
                value={substituteSapCode}
                onChange={(e) => setSubstituteSapCode(e.target.value)}
                placeholder="例如 7004001237"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="sub-priority" style={FIELD_LABEL_STYLE}>
                优先级 (1-99)
              </label>
              <input
                id="sub-priority"
                type="number"
                min={1}
                max={99}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="sub-qty-ratio" style={FIELD_LABEL_STYLE}>
                用量换算比例
              </label>
              <input
                id="sub-qty-ratio"
                type="number"
                step="any"
                min={0.0001}
                value={qtyRatio}
                onChange={(e) => setQtyRatio(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="sub-bom-row-id" style={FIELD_LABEL_STYLE}>
                BOM 行 ID（可选）
              </label>
              <input
                id="sub-bom-row-id"
                value={scope === 'local_row' ? bomRowId : ''}
                disabled={scope === 'global_part'}
                onChange={(e) => setBomRowId(e.target.value)}
                placeholder="例如 1024"
                style={{ ...INPUT_STYLE, width: '100%', opacity: scope === 'global_part' ? 0.6 : 1 }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="sub-eff-from" style={FIELD_LABEL_STYLE}>
                生效起始日
              </label>
              <input
                id="sub-eff-from"
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="sub-eff-to" style={FIELD_LABEL_STYLE}>
                生效截止日
              </label>
              <input
                id="sub-eff-to"
                type="date"
                value={effectiveTo}
                onChange={(e) => setEffectiveTo(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="sub-ecr-no" style={FIELD_LABEL_STYLE}>
                特批 ECR 编号（防爆关键件用）
              </label>
              <input
                id="sub-ecr-no"
                value={approvalEcrNo}
                onChange={(e) => setApprovalEcrNo(e.target.value)}
                placeholder="例如 ECR-2026-0088"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="sub-reason" style={FIELD_LABEL_STYLE}>
              替代说明 / 工艺核验备注
            </label>
            <Textarea
              id="sub-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="说明电气参数等效性、封装一致性或交期降本背景"
              style={TEXTAREA_STYLE}
            />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 8,
              paddingTop: 8,
              borderTop: NEUTRAL_BORDER,
            }}
          >
            <button type="button" onClick={onClose} style={SECONDARY_BTN_STYLE}>
              取消
            </button>
            <button type="submit" disabled={submitting} style={PRIMARY_BTN_STYLE}>
              {submitting ? '核验并保存中...' : '保存替代关系'}
            </button>
          </div>
        </form>
      </div>
    </Overlay>
  );
};
