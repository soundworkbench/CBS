import { errorText } from '../api/feedback';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { CheckCircle2, Download, FileSpreadsheet, ShieldAlert, Upload, X } from 'lucide-react';
import type {
  BulkAvlImportRequest,
  BulkAvlImportResponse,
  BulkCertImportRequest,
  BulkCertImportResponse,
  BulkImportKind,
} from '../../shared/wave2-ops/index';
import {
  QualityBulkImportPreview,
  WAVE2_BORDER_1PX,
  WAVE2_TOKENS,
} from './QualityBulkImportPreview';
import {
  bulkImportAvlSuppliersApi,
  bulkImportComplianceCertsApi,
  downloadCsvTemplate,
  useWave2OpsAuth,
} from './wave2OpsApi';

type WizardStep = 'upload' | 'preview' | 'done';
type BulkImportPreviewResult = BulkCertImportResponse | BulkAvlImportResponse;

export interface QualityBulkImportModalProps {
  open: boolean;
  defaultKind?: BulkImportKind;
  apiClient?: APIClientLike | null;
  onClose: () => void;
  onImported?: (result: BulkImportPreviewResult) => void;
  onImportCerts?: (req: BulkCertImportRequest) => Promise<BulkCertImportResponse>;
  onImportAvl?: (req: BulkAvlImportRequest) => Promise<BulkAvlImportResponse>;
}

function getButtonStyle(variant: 'primary' | 'secondary', disabled = false): React.CSSProperties {
  if (variant === 'primary') {
    return {
      height: 34,
      padding: '0 16px',
      border: disabled ? WAVE2_BORDER_1PX : `1px solid ${WAVE2_TOKENS.brand}`,
      borderRadius: 7,
      background: disabled ? WAVE2_TOKENS.surfaceMuted : WAVE2_TOKENS.brand,
      color: disabled ? WAVE2_TOKENS.textSecondary : 'var(--primary-foreground)',
      fontSize: 13,
      fontWeight: 500,
      cursor: disabled ? 'not-allowed' : 'pointer',
    };
  }
  return {
    height: 34,
    padding: '0 14px',
    border: WAVE2_BORDER_1PX,
    borderRadius: 7,
    background: WAVE2_TOKENS.surface,
    color: WAVE2_TOKENS.textPrimary,
    fontSize: 13,
    cursor: disabled ? 'not-allowed' : 'pointer',
  };
}

const DIALOG_CONTENT_STYLE: React.CSSProperties = {
  maxWidth: 'min(820px, 96vw)',
  width: '96vw',
  maxHeight: '88vh',
  display: 'flex',
  flexDirection: 'column',
  padding: 0,
  color: WAVE2_TOKENS.textPrimary,
  fontSize: 13,
  overflow: 'hidden',
};

const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  border: WAVE2_BORDER_1PX,
  borderRadius: 8,
  background: WAVE2_TOKENS.surface,
  color: WAVE2_TOKENS.textPrimary,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 12,
  lineHeight: 1.55,
  boxSizing: 'border-box',
  resize: 'vertical',
};

export function QualityBulkImportModal({
  open,
  defaultKind = 'compliance_certs',
  apiClient,
  onClose,
  onImported,
  onImportCerts,
  onImportAvl,
}: QualityBulkImportModalProps) {
  useWave2OpsAuth(apiClient);
  const titleId = useId();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [kind, setKind] = useState<BulkImportKind>(defaultKind);
  const [step, setStep] = useState<WizardStep>('upload');
  const [fileName, setFileName] = useState<string>('');
  const [csvText, setCsvText] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<BulkImportPreviewResult | null>(null);
  const [commitResult, setCommitResult] = useState<BulkImportPreviewResult | null>(null);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const resetForm = useCallback((nextKind?: BulkImportKind) => {
    if (nextKind) setKind(nextKind);
    setStep('upload');
    setFileName('');
    setCsvText('');
    setErrorMsg(null);
    setPreview(null);
    setCommitResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const handleClose = useCallback(() => {
    if (busy) return;
    resetForm(defaultKind);
    onClose();
  }, [busy, defaultKind, onClose, resetForm]);

  const handleFileChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setFileName(file.name);
    try {
      const text = await file.text();
      setCsvText(text);
    } catch {
      setErrorMsg('无法读取所选 CSV 文件，请检查文件编码（建议 UTF-8）');
    }
  }, []);

  const runImportCall = useCallback(
    async (dryRun: boolean): Promise<BulkImportPreviewResult> => {
      if (kind === 'compliance_certs') {
        const fn = onImportCerts ?? bulkImportComplianceCertsApi;
        return fn({ csvText, dryRun });
      }
      const fn = onImportAvl ?? bulkImportAvlSuppliersApi;
      return fn({ csvText, dryRun });
    },
    [csvText, kind, onImportAvl, onImportCerts],
  );

  const handleDryRun = useCallback(async () => {
    if (!csvText.trim()) {
      setErrorMsg('请先上传 CSV 文件或粘贴 CSV 内容');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const result = await runImportCall(true);
      setPreview(result);
      setStep('preview');
    } catch (err: unknown) {
      setErrorMsg(errorText(err, '预检核验失败，请检查 CSV 格式'));
    } finally {
      setBusy(false);
    }
  }, [csvText, runImportCall]);

  const handleConfirmCommit = useCallback(async () => {
    if (!preview || preview.errorCount > 0 || preview.validRows === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const result = await runImportCall(false);
      setCommitResult(result);
      setStep('done');
      onImported?.(result);
    } catch (err: unknown) {
      setErrorMsg(errorText(err, '确认落库失败，请稍后重试'));
    } finally {
      setBusy(false);
    }
  }, [onImported, preview, runImportCall]);

  if (!open) return null;

  const isCertMode = kind === 'compliance_certs';
  const batchLimitText = isCertMode ? '单批上限 500 条' : '单批上限 1,000 条';
  const commitBlocked =
    !preview || busy || preview.errorCount > 0 || preview.validRows === 0;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) handleClose();
      }}
    >
      <DialogContent
        aria-labelledby={titleId}
        aria-describedby={undefined}
        showCloseButton={false}
        data-wave2-bulk-import-modal="true"
        style={DIALOG_CONTENT_STYLE}
      >
        <DialogHeader
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 18px',
            borderBottom: WAVE2_BORDER_1PX,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileSpreadsheet size={16} strokeWidth={1.8} color={WAVE2_TOKENS.brand} />
            <DialogTitle id={titleId} style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
              质量合规与采购 AVL 批量导入
            </DialogTitle>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            disabled={busy}
            onClick={handleClose}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 30,
              height: 30,
              border: WAVE2_BORDER_1PX,
              borderRadius: 7,
              background: WAVE2_TOKENS.surface,
              color: WAVE2_TOKENS.textSecondary,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            <X size={15} />
          </button>
        </DialogHeader>

        {/* Mode Switcher & Step Strip */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            padding: '12px 18px',
            background: WAVE2_TOKENS.surfaceMuted,
            borderBottom: WAVE2_BORDER_1PX,
          }}
        >
          <TabList
            aria-label="批量导入类型"
            style={{
              display: 'inline-flex',
              padding: 3,
              border: WAVE2_BORDER_1PX,
              borderRadius: 8,
              background: WAVE2_TOKENS.surface,
              gap: 4,
            }}
          >
            {(
              [
                { key: 'compliance_certs', label: '认证台账' },
                { key: 'avl_suppliers', label: '二供清单' },
              ] as const
            ).map((tab) => {
              const active = kind === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`import-tab-${tab.key}`}
                  disabled={busy}
                  onClick={() => resetForm(tab.key)}
                  style={{
                    height: 30,
                    padding: '0 12px',
                    border: active ? `1px solid ${WAVE2_TOKENS.brand}` : '1px solid transparent',
                    borderRadius: 6,
                    background: active ? WAVE2_TOKENS.brand : 'transparent',
                    color: active ? 'var(--primary-foreground)' : WAVE2_TOKENS.textSecondary,
                    fontSize: 12.5,
                    fontWeight: 500,
                    cursor: busy ? 'not-allowed' : 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </TabList>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 12,
              color: WAVE2_TOKENS.textSecondary,
            }}
          >
            <span
              style={{
                fontWeight: step === 'upload' ? 600 : 400,
                color: step === 'upload' ? WAVE2_TOKENS.textPrimary : WAVE2_TOKENS.textSecondary,
              }}
            >
              1. 模板与上传
            </span>
            <span>/</span>
            <span
              style={{
                fontWeight: step === 'preview' ? 600 : 400,
                color: step === 'preview' ? WAVE2_TOKENS.textPrimary : WAVE2_TOKENS.textSecondary,
              }}
            >
              2. 预检核验
            </span>
            <span>/</span>
            <span
              style={{
                fontWeight: step === 'done' ? 600 : 400,
                color: step === 'done' ? WAVE2_TOKENS.textPrimary : WAVE2_TOKENS.textSecondary,
              }}
            >
              3. 确认落库
            </span>
          </div>
        </div>

        {/* Body */}
        <div
          style={{
            padding: 18,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {errorMsg ? (
            <div
              role="alert"
              data-testid="bulk-import-error"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '9px 12px',
                border: WAVE2_BORDER_1PX,
                borderRadius: 8,
                background: WAVE2_TOKENS.surfaceMuted,
                color: WAVE2_TOKENS.danger,
                fontSize: 12.5,
              }}
            >
              <ShieldAlert size={15} strokeWidth={1.8} />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {step === 'upload' ? (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '10px 12px',
                  border: WAVE2_BORDER_1PX,
                  borderRadius: 8,
                  background: WAVE2_TOKENS.surfaceMuted,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontWeight: 500 }}>
                    {isCertMode
                      ? `支持防爆Ex / CE / FCC / 计量型式批准等存量证书按 certNo 幂等更新（${batchLimitText}）`
                      : `按 sapCode 精确匹配物料主数据并安全去重合并至 avl_json（${batchLimitText}）`}
                  </span>
                  <span style={{ fontSize: 12, color: WAVE2_TOKENS.textSecondary }}>
                    {isCertMode
                      ? '自动计算距到期天数并标记 90 天临期预警；日期格式须为 YYYY-MM-DD。'
                      : '护栏声明：严禁包含价格、报价、手机号、邮箱或联系人等 PII 字段，系统将自动拦截。'}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="download-template-btn"
                  onClick={() => downloadCsvTemplate(kind)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    height: 32,
                    padding: '0 12px',
                    border: WAVE2_BORDER_1PX,
                    borderRadius: 7,
                    background: WAVE2_TOKENS.surface,
                    color: WAVE2_TOKENS.textPrimary,
                    fontSize: 12.5,
                    fontWeight: 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Download size={14} />
                  <span>下载 CSV 模板</span>
                </button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    height: 34,
                    padding: '0 12px',
                    border: WAVE2_BORDER_1PX,
                    borderRadius: 7,
                    background: WAVE2_TOKENS.surface,
                    color: WAVE2_TOKENS.textPrimary,
                    fontSize: 12.5,
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  <Upload size={14} />
                  <span>选择 CSV 文件</span>
                  <input
                    ref={fileInputRef}
                    data-testid="csv-file-input"
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleFileChange}
                    style={{ display: 'none' }}
                  />
                </label>
                <span style={{ fontSize: 12, color: WAVE2_TOKENS.textSecondary }}>
                  {fileName ? `已选择：${fileName}` : '支持 UTF-8 CSV 文件，也可在下方直接粘贴内容'}
                </span>
              </div>

              <Textarea
                data-testid="csv-text-input"
                aria-label="CSV 数据内容"
                rows={8}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setErrorMsg(null);
                }}
                placeholder={
                  isCertMode
                    ? '粘贴 CSV 内容，例如：\ncertNo,certType,material,productName,authority,issuedAt,expiresAt,safetyCritical,note'
                    : '粘贴 CSV 内容，例如：\nsapCode,vendor,role,mpn,status,note'
                }
                style={TEXTAREA_STYLE}
              />
            </>
          ) : null}

          {step === 'preview' && preview ? (
            <QualityBulkImportPreview preview={preview} />
          ) : null}

          {step === 'done' && commitResult ? (
            <div
              data-testid="bulk-import-done"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
                padding: '28px 16px',
                border: WAVE2_BORDER_1PX,
                borderRadius: 10,
                background: WAVE2_TOKENS.surfaceMuted,
                textAlign: 'center',
              }}
            >
              <CheckCircle2 size={28} color={WAVE2_TOKENS.success} />
              <strong style={{ fontSize: 15 }}>批量导入落库完成</strong>
              <span style={{ color: WAVE2_TOKENS.textSecondary }}>
                {commitResult.kind === 'compliance_certs'
                  ? `已写入 ${commitResult.committedCount} 条合规认证记录（新增 ${commitResult.insertCount} 条，更新 ${commitResult.updateCount} 条，其中 90 天临期 ${commitResult.expiringSoonCount} 条）。`
                  : `已安全合并 ${commitResult.committedPartsCount} 个物料的采购 AVL 清单（新增 ${commitResult.insertCount} 条供应商记录，更新 ${commitResult.updateCount} 条）。`}
              </span>
            </div>
          ) : null}
        </div>

        <DialogFooter
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 8,
            padding: '12px 18px',
            borderTop: WAVE2_BORDER_1PX,
          }}
        >
          {step === 'upload' ? (
            <>
              <button type="button" onClick={handleClose} style={getButtonStyle('secondary')}>
                取消
              </button>
              <button
                type="button"
                data-testid="run-dry-run-btn"
                disabled={busy || !csvText.trim()}
                onClick={handleDryRun}
                style={getButtonStyle('primary', busy || !csvText.trim())}
              >
                {busy ? '预检中…' : '预检核验'}
              </button>
            </>
          ) : null}

          {step === 'preview' && preview ? (
            <>
              <button
                type="button"
                data-testid="back-to-upload-btn"
                disabled={busy}
                onClick={() => {
                  setStep('upload');
                  setErrorMsg(null);
                }}
                style={getButtonStyle('secondary', busy)}
              >
                返回修改
              </button>
              <button
                type="button"
                data-testid="confirm-commit-btn"
                disabled={commitBlocked}
                onClick={handleConfirmCommit}
                style={getButtonStyle('primary', commitBlocked)}
              >
                {busy ? '正在落库…' : '确认落库'}
              </button>
            </>
          ) : null}

          {step === 'done' ? (
            <button
              type="button"
              data-testid="close-done-btn"
              onClick={handleClose}
              style={getButtonStyle('primary')}
            >
              完成关闭
            </button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
