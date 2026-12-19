import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { Overlay } from '../ui/Overlay';
import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  EX_GUARD_STATUSES,
  EX_GUARD_STATUS_LABELS,
  EX_GUARD_TYPES,
  EX_GUARD_TYPE_LABELS,
  type ExGuardLockRecord,
  type ExGuardLockUpsertInput,
  type ExGuardStatus,
  type ExGuardType,
} from '../../shared/bom-substitute/index';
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

export interface ExGuardLockModalProps {
  open: boolean;
  editingLock?: ExGuardLockRecord | null;
  defaultParentSapCode?: string;
  defaultPartSapCode?: string;
  onClose: () => void;
  onSubmit: (input: ExGuardLockUpsertInput) => Promise<void>;
}

const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
  fontWeight: 500,
  color: BOM_SUB_TOKENS.textSecondary,
  marginBottom: 4,
};

export const ExGuardLockModal: React.FC<ExGuardLockModalProps> = ({
  open,
  editingLock,
  defaultParentSapCode = '',
  defaultPartSapCode = '',
  onClose,
  onSubmit,
}) => {
  const [parentSapCode, setParentSapCode] = useState(
    editingLock ? (editingLock.parent_sap_code ?? '') : defaultParentSapCode,
  );
  const [partSapCode, setPartSapCode] = useState(
    editingLock ? editingLock.part_sap_code : defaultPartSapCode,
  );
  const [guardType, setGuardType] = useState<ExGuardType>(
    editingLock ? editingLock.guard_type : 'ex_proof_cdf',
  );
  const [certNo, setCertNo] = useState(editingLock?.cert_no ?? '');
  const [allowWithEcr, setAllowWithEcr] = useState(
    editingLock ? editingLock.allow_substitute_with_ecr : false,
  );
  const [status, setStatus] = useState<ExGuardStatus>(editingLock ? editingLock.status : 'locked');
  const [reason, setReason] = useState(editingLock?.reason ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // P2-2: Reset form fields whenever modal opens or target editingLock changes
  useEffect(() => {
    if (!open) return;
    setParentSapCode(editingLock ? (editingLock.parent_sap_code ?? '') : defaultParentSapCode);
    setPartSapCode(editingLock ? editingLock.part_sap_code : defaultPartSapCode);
    setGuardType(editingLock ? editingLock.guard_type : 'ex_proof_cdf');
    setCertNo(editingLock?.cert_no ?? '');
    setAllowWithEcr(editingLock ? editingLock.allow_substitute_with_ecr : false);
    setStatus(editingLock ? editingLock.status : 'locked');
    setReason(editingLock?.reason ?? '');
    setErrorMessage(null);
  }, [open, editingLock, defaultParentSapCode, defaultPartSapCode]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    if (!partSapCode.trim()) {
      setErrorMessage('请填写受控关键件 SAP 料号');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        id: editingLock?.id,
        parent_sap_code: parentSapCode.trim() || null,
        part_sap_code: partSapCode.trim(),
        guard_type: guardType,
        cert_no: certNo.trim() || null,
        allow_substitute_with_ecr: allowWithEcr,
        status,
        reason: reason.trim() || null,
        expected_lock_version: editingLock?.lock_version,
      });
      onClose();
    } catch (err) {
      setErrorMessage(errorText(err, '保存防爆禁替锁失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Overlay style={MODAL_OVERLAY_STYLE} onRequestClose={onClose} canClose={() => !(submitting)} protectChanges aria-label="配置防爆禁替锁">
      <div style={{ ...MODAL_BOX_STYLE, maxWidth: 560 }}>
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
              {editingLock ? '调整防爆/安规禁替锁' : '新增防爆/安规禁替锁'}
            </div>
            <div style={{ fontSize: 12, color: BOM_SUB_TOKENS.textSecondary, marginTop: 2 }}>
              仅系统管理员、平台管理员或 PLM 管理员可维护。每次变更都会记入审计日志。
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭防爆锁弹窗"
            style={{ ...SECONDARY_BTN_STYLE, width: 30, padding: 0 }}
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ padding: 18, display: 'grid', gap: 12 }}>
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
              {errorMessage.replace(/rd_builder\s*\/\s*admin\s*\/\s*plm_admin/g, '系统管理员、平台管理员或 PLM 管理员')}
            </div>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="lock-part-sap" style={LABEL_STYLE}>
                受控关键件 SAP 料号 *
              </label>
              <input
                id="lock-part-sap"
                value={partSapCode}
                onChange={(e) => setPartSapCode(e.target.value)}
                placeholder="例如 7004008936"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
            <div>
              <label htmlFor="lock-parent-sap" style={LABEL_STYLE}>
                适用整机料号（留空为全机型锁定）
              </label>
              <input
                id="lock-parent-sap"
                value={parentSapCode}
                onChange={(e) => setParentSapCode(e.target.value)}
                placeholder="例如 7001002623-EX"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label htmlFor="lock-guard-type" style={LABEL_STYLE}>
                禁替保护类型
              </label>
              <RdSelect
                id="lock-guard-type"
                value={guardType}
                onValueChange={(nextValue) => setGuardType(nextValue as ExGuardType)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={EX_GUARD_TYPES.map((t) => ({ value: t, label: EX_GUARD_TYPE_LABELS[t] }))}
              />
            </div>
            <div>
              <label htmlFor="lock-cert-no" style={LABEL_STYLE}>
                关联防爆/安规证书号
              </label>
              <input
                id="lock-cert-no"
                value={certNo}
                onChange={(e) => setCertNo(e.target.value)}
                placeholder="例如 CNEx24.1892X"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, alignItems: 'center' }}>
            <div>
              <label htmlFor="lock-status" style={LABEL_STYLE}>
                锁定状态
              </label>
              <RdSelect
                id="lock-status"
                value={status}
                onValueChange={(nextValue) => setStatus(nextValue as ExGuardStatus)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={EX_GUARD_STATUSES.map((value) => ({ value, label: EX_GUARD_STATUS_LABELS[value] }))}
              />
            </div>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                color: BOM_SUB_TOKENS.textPrimary,
                marginTop: 18,
                cursor: 'pointer',
              }}
            >
              <Checkbox
                checked={allowWithEcr}
                onCheckedChange={(next) => setAllowWithEcr(next === true)}
              />
              <span>允许凭已批 ECR 变更单特批替代</span>
            </label>
          </div>

          <div>
            <label htmlFor="lock-reason" style={LABEL_STYLE}>
              锁定依据 / 安规核验说明
            </label>
            <Textarea
              id="lock-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：本安电路限流电阻属 CDF 清单强制绑定器件，严禁产线私自替换"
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
              {submitting ? '保存中...' : '保存防爆锁配置'}
            </button>
          </div>
        </form>
      </div>
    </Overlay>
  );
};
