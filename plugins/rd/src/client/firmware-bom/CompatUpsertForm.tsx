import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  HW_FW_COMPAT_STATUS_LABELS,
  HW_FW_COMPAT_STATUSES,
  type FirmwareReleaseRecord,
  type HwFwCompatStatus,
  type HwFwCompatUpsertInput,
} from '../../shared/firmware-bom/index';
import {
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  TEXT_PRIMARY,
} from './firmwareBomStyles';

export interface CompatUpsertFormProps {
  defaultProductSapCode: string;
  firmwares: FirmwareReleaseRecord[];
  saving: boolean;
  onCancel: () => void;
  onSubmit: (input: HwFwCompatUpsertInput) => Promise<void>;
}

interface FormState {
  product_sap_code: string;
  hw_board_sap_code: string;
  hw_rev: string;
  firmware_release_id: string;
  compat_status: HwFwCompatStatus;
  min_bootloader_ver: string;
  test_report_ref: string;
  notes: string;
}

export function CompatUpsertForm({
  defaultProductSapCode,
  firmwares,
  saving,
  onCancel,
  onSubmit,
}: CompatUpsertFormProps) {
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(() => ({
    product_sap_code: defaultProductSapCode,
    hw_board_sap_code: '',
    hw_rev: 'V1.0',
    firmware_release_id: firmwares[0] ? String(firmwares[0].id) : '',
    compat_status: 'verified',
    min_bootloader_ver: '',
    test_report_ref: '',
    notes: '',
  }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const fwId = Number(form.firmware_release_id);
    if (!form.product_sap_code.trim() || !form.hw_board_sap_code.trim() || !form.hw_rev.trim()) {
      setFormError('整机 FERT 料号、PCBA 板卡 HALB 料号与硬件版本均不能为空');
      return;
    }
    if (!Number.isInteger(fwId) || fwId <= 0) {
      setFormError('请选择需要配套的固件归档版本');
      return;
    }
    try {
      await onSubmit({
        product_sap_code: form.product_sap_code.trim(),
        hw_board_sap_code: form.hw_board_sap_code.trim(),
        hw_rev: form.hw_rev.trim(),
        firmware_release_id: fwId,
        compat_status: form.compat_status,
        min_bootloader_ver: form.min_bootloader_ver.trim() || null,
        test_report_ref: form.test_report_ref.trim() || null,
        notes: form.notes.trim(),
      });
    } catch (err) {
      setFormError(errorText(err, '保存软硬配套失败'));
    }
  };

  return (
    <form onSubmit={handleSubmit} style={CARD_STYLE} data-testid="compat-upsert-form">
      <div style={{ fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>
        配置硬件板卡版本 ↔ 固件配套关系
      </div>
      {formError && (
        <div
          role="alert"
          style={{
            padding: '6px 10px',
            borderRadius: 8,
            border: '1px solid var(--cs-border)',
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 12,
          }}
        >
          {formError}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-product-input">
            整机 FERT 料号 *
          </label>
          <input
            id="compat-product-input"
            data-testid="compat-product-input"
            style={INPUT_STYLE}
            value={form.product_sap_code}
            onChange={(e) => setForm((p) => ({ ...p, product_sap_code: e.target.value }))}
            required
          />
        </div>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-board-input">
            PCBA 板卡 HALB 料号 *
          </label>
          <input
            id="compat-board-input"
            data-testid="compat-board-input"
            style={INPUT_STYLE}
            placeholder="如 7069996799"
            value={form.hw_board_sap_code}
            onChange={(e) => setForm((p) => ({ ...p, hw_board_sap_code: e.target.value }))}
            required
          />
        </div>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-rev-input">
            硬件版本 (Rev) *
          </label>
          <input
            id="compat-rev-input"
            data-testid="compat-rev-input"
            style={INPUT_STYLE}
            placeholder="如 V1.2 / Rev.C"
            value={form.hw_rev}
            onChange={(e) => setForm((p) => ({ ...p, hw_rev: e.target.value }))}
            required
          />
        </div>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-fw-select">
            配套固件归档 *
          </label>
          <RdSelect
            id="compat-fw-select"
            data-testid="compat-fw-select"
            style={INPUT_STYLE}
            value={form.firmware_release_id}
            onValueChange={(nextValue) => setForm((p) => ({ ...p, firmware_release_id: nextValue }))}
            options={[
              { value: '', label: '选择固件...' },
              ...firmwares.map((fw) => ({ value: String(fw.id), label: `${fw.firmware_code} ${fw.version} (${fw.lifecycle_state})` })),
            ]}
          />
        </div>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-status-select">
            配套状态 *
          </label>
          <RdSelect
            id="compat-status-select"
            data-testid="compat-status-select"
            style={INPUT_STYLE}
            value={form.compat_status}
            onValueChange={(nextValue) => setForm((p) => ({ ...p, compat_status: nextValue as HwFwCompatStatus }))}
            options={HW_FW_COMPAT_STATUSES.map((s) => ({ value: s, label: HW_FW_COMPAT_STATUS_LABELS[s] }))}
          />
        </div>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-boot-input">
            最低 Bootloader 版本
          </label>
          <input
            id="compat-boot-input"
            style={INPUT_STYLE}
            placeholder="如 v1.1.0"
            value={form.min_bootloader_ver}
            onChange={(e) => setForm((p) => ({ ...p, min_bootloader_ver: e.target.value }))}
          />
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-report-input">
            验证报告编号
          </label>
          <input
            id="compat-report-input"
            style={INPUT_STYLE}
            placeholder="如 TR-FW-2026-019"
            value={form.test_report_ref}
            onChange={(e) => setForm((p) => ({ ...p, test_report_ref: e.target.value }))}
          />
        </div>
        <div>
          <label style={LABEL_STYLE} htmlFor="compat-notes-input">
            烧录与兼容说明
          </label>
          <input
            id="compat-notes-input"
            style={INPUT_STYLE}
            placeholder="标注产线烧录注意事项或不兼容原因"
            value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
          />
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" style={BTN_SECONDARY_STYLE} onClick={onCancel}>
          取消
        </button>
        <button
          type="submit"
          data-testid="compat-submit-btn"
          style={BTN_PRIMARY_STYLE}
          disabled={saving}
        >
          {saving ? '保存中...' : '保存配套关系'}
        </button>
      </div>
    </form>
  );
}
