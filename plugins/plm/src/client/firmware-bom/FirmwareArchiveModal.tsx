import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import {
  FIRMWARE_KIND_LABELS,
  FIRMWARE_KINDS,
  isValidFirmwareSemver,
  isValidSha256,
  type FirmwareKind,
  type FirmwareReleaseRecord,
  type FirmwareUpsertInput,
} from '../../shared/firmware-bom/index';
import {
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  TEXT_MUTED,
} from './firmwareBomStyles';

export interface FirmwareArchiveModalProps {
  open: boolean;
  editing: FirmwareReleaseRecord | null;
  submitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (input: FirmwareUpsertInput) => Promise<void>;
}

interface FormState {
  firmware_code: string;
  version: string;
  target_mcu: string;
  firmware_kind: FirmwareKind;
  file_name: string;
  file_size_bytes: string;
  sha256: string;
  vault_file_id: string;
  release_notes: string;
}

function buildInitialForm(editing: FirmwareReleaseRecord | null): FormState {
  if (!editing) {
    return {
      firmware_code: '',
      version: 'v1.0.0',
      target_mcu: 'STM32H7',
      firmware_kind: 'mcu',
      file_name: '',
      file_size_bytes: '0',
      sha256: '',
      vault_file_id: '',
      release_notes: '',
    };
  }
  return {
    firmware_code: editing.firmware_code,
    version: editing.version,
    target_mcu: editing.target_mcu,
    firmware_kind: editing.firmware_kind,
    file_name: editing.file_name,
    file_size_bytes: String(editing.file_size_bytes),
    sha256: editing.sha256,
    vault_file_id: editing.vault_file_id !== null ? String(editing.vault_file_id) : '',
    release_notes: editing.release_notes,
  };
}

export function FirmwareArchiveModal({
  open,
  editing,
  submitting,
  errorMessage,
  onClose,
  onSubmit,
}: FirmwareArchiveModalProps) {
  const [form, setForm] = useState<FormState>(() => buildInitialForm(editing));
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(buildInitialForm(editing));
      setLocalError(null);
    }
  }, [open, editing]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!form.firmware_code.trim()) {
      setLocalError('请输入固件编码（例如 FW-LAB1500-DSP）');
      return;
    }
    if (!isValidFirmwareSemver(form.version)) {
      setLocalError('版本号须符合 SemVer 规范（例如 v2.4.1 或 2.4.1-rc.1）');
      return;
    }
    if (!isValidSha256(form.sha256)) {
      setLocalError('SHA-256 必须为严格 64 位十六进制字符串');
      return;
    }
    const sizeNum = Number(form.file_size_bytes.trim());
    if (!Number.isInteger(sizeNum) || sizeNum < 0) {
      setLocalError('镜像大小必须为非负整数（字节）');
      return;
    }
    const vaultRaw = form.vault_file_id.trim();
    const vaultId = vaultRaw ? Number(vaultRaw) : null;
    if (vaultRaw && (!Number.isInteger(vaultId) || (vaultId ?? 0) <= 0)) {
      setLocalError('电子仓文件 ID 必须为正整数或留空');
      return;
    }

    await onSubmit({
      ...(editing ? { id: editing.id, expected_lock_version: editing.lock_version } : {}),
      firmware_code: form.firmware_code.trim(),
      version: form.version.trim(),
      target_mcu: form.target_mcu.trim(),
      firmware_kind: form.firmware_kind,
      file_name: form.file_name.trim(),
      file_size_bytes: sizeNum,
      sha256: form.sha256.trim().toLowerCase(),
      vault_file_id: vaultId,
      release_notes: form.release_notes,
    });
  };

  const displayError = localError || errorMessage;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose(); }}>
      <DialogContent
        aria-label={editing ? '编辑固件归档' : '新建嵌入式固件归档'}
        aria-describedby={undefined}
        data-testid="firmware-archive-modal"
        style={{ maxWidth: 620 }}
      >
        <DialogHeader>
          <DialogTitle>
            {editing ? `编辑固件归档 · ${editing.firmware_code}` : '新建嵌入式固件归档'}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >

        {displayError && (
          <div
            role="alert"
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              backgroundColor: 'var(--cs-danger-bg)',
              color: 'var(--cs-danger-fg)',
              fontSize: 12,
            }}
          >
            {displayError}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-code-input">
              固件编码 *
            </label>
            <input
              id="fw-code-input"
              data-testid="fw-code-input"
              style={INPUT_STYLE}
              placeholder="如 FW-LAB1500-DSP"
              value={form.firmware_code}
              onChange={(e) => setForm((prev) => ({ ...prev, firmware_code: e.target.value }))}
              required
            />
          </div>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-version-input">
              SemVer 版本号 *
            </label>
            <input
              id="fw-version-input"
              data-testid="fw-version-input"
              style={INPUT_STYLE}
              placeholder="如 v2.4.1"
              value={form.version}
              onChange={(e) => setForm((prev) => ({ ...prev, version: e.target.value }))}
              required
            />
          </div>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-kind-select">
              固件类型 *
            </label>
            <RdSelect
              id="fw-kind-select"
              data-testid="fw-kind-select"
              style={INPUT_STYLE}
              value={form.firmware_kind}
              onValueChange={(nextValue) => setForm((prev) => ({ ...prev, firmware_kind: nextValue as FirmwareKind }))}
              options={FIRMWARE_KINDS.map((kind) => ({ value: kind, label: FIRMWARE_KIND_LABELS[kind] }))}
            />
          </div>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-mcu-input">
              目标处理器 / MCU / FPGA *
            </label>
            <input
              id="fw-mcu-input"
              data-testid="fw-mcu-input"
              style={INPUT_STYLE}
              placeholder="STM32H7 / Zynq-7020 / RK3588"
              value={form.target_mcu}
              onChange={(e) => setForm((prev) => ({ ...prev, target_mcu: e.target.value }))}
              required
            />
          </div>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-filename-input">
              镜像文件名 *
            </label>
            <input
              id="fw-filename-input"
              data-testid="fw-filename-input"
              style={INPUT_STYLE}
              placeholder="lab1500_dsp_v2.4.1.bin"
              value={form.file_name}
              onChange={(e) => setForm((prev) => ({ ...prev, file_name: e.target.value }))}
              required
            />
          </div>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-size-input">
              文件大小 (Bytes) *
            </label>
            <input
              id="fw-size-input"
              data-testid="fw-size-input"
              type="number"
              min={0}
              style={INPUT_STYLE}
              value={form.file_size_bytes}
              onChange={(e) => setForm((prev) => ({ ...prev, file_size_bytes: e.target.value }))}
              required
            />
          </div>
        </div>

        <div>
          <label style={LABEL_STYLE} htmlFor="fw-sha256-input">
            SHA-256 摘要（64 位十六进制）*
          </label>
          <input
            id="fw-sha256-input"
            data-testid="fw-sha256-input"
            style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
            placeholder="64 位 SHA-256 校验值"
            value={form.sha256}
            onChange={(e) => setForm((prev) => ({ ...prev, sha256: e.target.value }))}
            required
          />
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 3 }}>
            当前长度：{form.sha256.trim().length} / 64 · 已发布受控后摘要与文件名将永久锁定防篡改
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-vault-input">
              受控电子仓文件 ID（可选）
            </label>
            <input
              id="fw-vault-input"
              data-testid="fw-vault-input"
              style={INPUT_STYLE}
              placeholder="留空或填正整数"
              value={form.vault_file_id}
              onChange={(e) => setForm((prev) => ({ ...prev, vault_file_id: e.target.value }))}
            />
          </div>
          <div>
            <label style={LABEL_STYLE} htmlFor="fw-notes-input">
              版本变更说明
            </label>
            <input
              id="fw-notes-input"
              data-testid="fw-notes-input"
              style={INPUT_STYLE}
              placeholder="修复传感阵列采样时钟漂移、优化 FFT 吞吐"
              value={form.release_notes}
              onChange={(e) => setForm((prev) => ({ ...prev, release_notes: e.target.value }))}
            />
          </div>
        </div>

        <DialogFooter>
          <button type="button" style={BTN_SECONDARY_STYLE} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            data-testid="fw-submit-btn"
            style={BTN_PRIMARY_STYLE}
            disabled={submitting}
          >
            <Save size={14} />
            {submitting ? '保存中...' : editing ? '保存修改' : '创建归档'}
          </button>
        </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
