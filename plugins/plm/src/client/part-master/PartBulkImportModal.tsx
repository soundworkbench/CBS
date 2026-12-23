import { errorText } from '../api/feedback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { Overlay } from '../ui/Overlay';
import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Play, Upload, X } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  MAX_BULK_ENRICH_ROWS,
  PLM_ENGINEERING_FIELD_LABELS,
  type BulkEnrichRequest,
  type BulkEnrichResult,
  type PlmEngineeringFieldKey,
} from '../../shared/part-master/index.js';
import { bulkEnrichPartsApi, useNocoBasePartMasterAuth } from './partMasterApi.js';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  buildPartEnrichTemplateCsv,
  formatDiffValue,
  INPUT_STYLE,
  LABEL_STYLE,
  parsePartEnrichCsv,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './partMasterShared.js';

export interface PartBulkImportModalProps {
  open: boolean;
  apiClient?: APIClientLike | null;
  onClose: () => void;
  onBulkEnrich?: (request: BulkEnrichRequest) => Promise<BulkEnrichResult>;
  onImported?: (result: BulkEnrichResult) => void;
}

function displayRoles(text: string) {
  return text.replace(/\brd_builder\b/g, '系统管理员').replace(/\badmin\b/g, '平台管理员')
    .replace(/\bplm_admin\b/g, 'PLM 管理员').replace(/\bdoc_control\b/g, '文控管理员');
}

function importMessage(message: string) {
  return displayRoles(message)
    .replace('sap_code（或「SAP料号」）', '「SAP 料号」')
    .replace(' (sap_code)', '')
    .replace(/\b[a-z_]+\b/g, (key) => Object.hasOwn(PLM_ENGINEERING_FIELD_LABELS, key)
      ? PLM_ENGINEERING_FIELD_LABELS[key as PlmEngineeringFieldKey] : key);
}

function previewValue(field: string, value: unknown) {
  const text = formatDiffValue(value);
  return field === 'owner_name' ? displayRoles(text) : text;
}

type WizardStep = 1 | 2 | 3;

const CELL_STYLE: React.CSSProperties = { padding: '7px 10px', borderBottom: BORDER_SUBTLE };

export function PartBulkImportModal({
  open,
  apiClient,
  onClose,
  onBulkEnrich,
  onImported,
}: PartBulkImportModalProps) {
  useNocoBasePartMasterAuth(apiClient);

  const [step, setStep] = useState<WizardStep>(1);
  const [csvText, setCsvText] = useState('');
  const [reason, setReason] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [dryRunResult, setDryRunResult] = useState<BulkEnrichResult | null>(null);
  const [commitResult, setCommitResult] = useState<BulkEnrichResult | null>(null);

  const resetInternalState = () => {
    setStep(1);
    setCsvText('');
    setReason('');
    setFileName(null);
    setLocalError(null);
    setDryRunResult(null);
    setCommitResult(null);
  };

  const resetAndClose = () => {
    resetInternalState();
    onClose();
  };

  useEffect(() => {
    if (!open) resetInternalState();
  }, [open]);

  const parsed = useMemo(
    () => (csvText.trim() ? parsePartEnrichCsv(csvText) : { headers: [], rows: [], parseError: null }),
    [csvText],
  );

  if (!open) return null;

  const handleDownloadTemplate = () => {
    if (typeof document === 'undefined' || typeof URL === 'undefined') return;
    const blob = new Blob([buildPartEnrichTemplateCsv()], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'soundworkbench-part-engineering-template.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setLocalError(null);
    const reader = new FileReader();
    reader.onload = () => setCsvText(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => setLocalError('读取本地 CSV 文件失败，请检查文件编码（建议使用 UTF-8）');
    reader.readAsText(file, 'utf-8');
  };

  const executeApi = (req: BulkEnrichRequest) =>
    onBulkEnrich ? onBulkEnrich(req) : bulkEnrichPartsApi(req);

  const handleDryRun = async () => {
    setLocalError(null);
    const check = parsePartEnrichCsv(csvText);
    if (check.parseError) {
      setLocalError(check.parseError);
      return;
    }
    if (check.rows.length > MAX_BULK_ENRICH_ROWS) {
      setLocalError(`单批导入上限为 ${MAX_BULK_ENRICH_ROWS} 行，当前解析出 ${check.rows.length} 行`);
      return;
    }
    setBusy(true);
    try {
      const res = await executeApi({
        rows: check.rows,
        dryRun: true,
        source: 'excel_import',
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      setDryRunResult(res);
      setStep(2);
    } catch (err) {
      setLocalError(errorText(err, '预检请求失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!dryRunResult || parsed.rows.length === 0) return;
    setBusy(true);
    setLocalError(null);
    try {
      const res = await executeApi({
        rows: parsed.rows,
        dryRun: false,
        source: 'excel_import',
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      setCommitResult(res);
      setStep(3);
      onImported?.(res);
    } catch (err) {
      setLocalError(errorText(err, '批量导入失败'));
    } finally {
      setBusy(false);
    }
  };

  const stepLabels: Array<{ num: WizardStep; title: string }> = [
    { num: 1, title: '1. 模板与 CSV 数据' },
    { num: 2, title: '2. 预检并确认变更' },
    { num: 3, title: '3. 导入结果' },
  ];

  return (
    <Overlay
      onRequestClose={resetAndClose} canClose={() => !busy} protectChanges={step !== 3}
      aria-label="批量导入工程属性"
      data-part-bulk-import-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.36)',

        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        style={{
          width: 'min(760px, 96vw)',
          maxHeight: '90vh',
          overflowY: 'auto',
          backgroundColor: SURFACE_BASE,
          border: BORDER_SUBTLE,
          borderRadius: 12,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 16px 40px rgba(15, 23, 42, 0.14)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileSpreadsheet size={16} color={TEXT_PRIMARY} />
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: TEXT_PRIMARY }}>
              批量导入物料工程属性
            </h3>
          </div>
          <button
            type="button"
            aria-label="关闭批量导入弹窗"
            disabled={busy}
            onClick={resetAndClose}
            style={{ ...BTN_SECONDARY_STYLE, padding: 5 }}
          >
            <X size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {stepLabels.map((s) => {
            const active = step === s.num;
            const done = step > s.num;
            return (
              <div
                key={s.num}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: active ? `1px solid ${TEXT_PRIMARY}` : BORDER_SUBTLE,
                  backgroundColor: active ? SURFACE_MUTED : SURFACE_BASE,
                  color: active ? TEXT_PRIMARY : TEXT_MUTED,
                  fontSize: 12,
                  fontWeight: active ? 600 : 400,
                }}
              >
                <StatusDot color={done ? 'var(--cs-success-fg)' : active ? 'var(--primary)' : 'var(--border)'} />
                <span>{s.title}</span>
              </div>
            );
          })}
        </div>

        {localError && (
          <div
            role="alert"
            data-bulk-import-error="true"
            style={{
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              backgroundColor: 'var(--cs-danger-bg)',
              color: 'var(--cs-danger-fg)',
              fontSize: 12,
            }}
          >
            {importMessage(localError)}
          </div>
        )}

        {step === 1 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                padding: '10px 12px',
                borderRadius: 8,
                border: BORDER_SUBTLE,
                backgroundColor: SURFACE_MUTED,
              }}
            >
              <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                按 SAP 料号精确匹配，只更新允许编辑的工程属性。每批最多导入{' '}
                <strong>{MAX_BULK_ENRICH_ROWS}</strong> 行。
              </div>
              <button
                type="button"
                data-bulk-download-template="true"
                onClick={handleDownloadTemplate}
                style={BTN_SECONDARY_STYLE}
              >
                <Download size={13} />
                下载标准模板 CSV
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ ...BTN_SECONDARY_STYLE, position: 'relative', overflow: 'hidden' }}>
                <Upload size={13} />
                <span>选择 CSV / TSV 文件</span>
                <input
                  type="file"
                  data-bulk-file-input="true"
                  accept=".csv,.tsv,.txt"
                  onChange={handleFileChange}
                  style={{ display: 'none' }}
                />
              </label>
              {fileName && <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>已加载：{fileName}</span>}
              {parsed.rows.length > 0 && (
                <span style={{ fontSize: 12, color: TEXT_MUTED, marginLeft: 'auto' }}>
                  已解析 <strong>{parsed.rows.length}</strong> 行
                </span>
              )}
            </div>

            <div>
              <label htmlFor="bulk-csv-textarea" style={LABEL_STYLE}>
                或直接粘贴 CSV / Excel 表格内容（含表头）
              </label>
              <Textarea
                id="bulk-csv-textarea"
                data-bulk-import-textarea="true"
                rows={7}
                style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontSize: 12 }}
                value={csvText}
                onChange={(e) => {
                  setCsvText(e.target.value);
                  setLocalError(null);
                }}
                placeholder="SAP 料号,规格,工程分类,原厂品牌,原厂型号,封装,优选等级,合规标签"
              />
            </div>

            <div>
              <label htmlFor="bulk-import-reason" style={LABEL_STYLE}>导入批次备注（写入审计日志）</label>
              <input
                id="bulk-import-reason"
                style={INPUT_STYLE}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="如 Q4 测量传感器优选料库补录"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" onClick={resetAndClose} style={BTN_SECONDARY_STYLE}>取消</button>
              <button
                type="button"
                data-bulk-dry-run-btn="true"
                disabled={busy || !csvText.trim()}
                onClick={() => void handleDryRun()}
                style={{ ...BTN_PRIMARY_STYLE, opacity: busy || !csvText.trim() ? 0.6 : 1 }}
              >
                <Play size={13} />
                {busy ? '预检中…' : '开始预检（不保存）'}
              </button>
            </div>
          </div>
        )}

        {step === 2 && dryRunResult && (
          <div data-bulk-preview-step="true" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
              {[
                { label: '待更新', value: dryRunResult.matchedCount, dot: 'var(--cs-success-fg)' },
                { label: '无变更跳过', value: dryRunResult.unchangedCount, dot: 'var(--muted-foreground)' },
                { label: '未找到料号', value: dryRunResult.notFoundCodes.length, dot: 'var(--cs-warning-fg)' },
                { label: '校验异常行', value: dryRunResult.errorCount, dot: 'var(--cs-danger-fg)' },
              ].map((stat) => (
                <div
                  key={stat.label}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: BORDER_SUBTLE,
                    backgroundColor: SURFACE_MUTED,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: TEXT_MUTED }}>
                    <StatusDot color={stat.dot} />
                    <span>{stat.label}</span>
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 600, color: TEXT_PRIMARY, marginTop: 4 }}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>

            {dryRunResult.notFoundCodes.length > 0 && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: BORDER_SUBTLE,
                  backgroundColor: 'var(--cs-warning-bg)',
                  fontSize: 12,
                  color: 'var(--cs-warning-fg)',
                }}
              >
                未找到 SAP 料号（将自动跳过）：{dryRunResult.notFoundCodes.slice(0, 20).join('、')}
                {dryRunResult.notFoundCodes.length > 20 ? ` 等 ${dryRunResult.notFoundCodes.length} 个` : ''}
              </div>
            )}

            {dryRunResult.errors.length > 0 && (
              <div
                data-bulk-errors-list="true"
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  backgroundColor: 'var(--cs-danger-bg)',
                  fontSize: 12,
                  color: 'var(--cs-danger-fg)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <strong>字段校验异常（{dryRunResult.errors.length} 条，不会写入）</strong>
                {dryRunResult.errors.slice(0, 10).map((err, i) => (
                  <div key={`${err.rowIndex}-${i}`}>· {importMessage(err.message)}</div>
                ))}
              </div>
            )}

            {dryRunResult.previews.length > 0 && (
              <div style={{ border: BORDER_SUBTLE, borderRadius: 8, overflow: 'hidden' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ backgroundColor: SURFACE_MUTED, textAlign: 'left', color: TEXT_MUTED }}>
                      <th style={CELL_STYLE}>行号</th>
                      <th style={CELL_STYLE}>SAP 料号</th>
                      <th style={CELL_STYLE}>状态</th>
                      <th style={CELL_STYLE}>变更预览</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dryRunResult.previews.slice(0, 30).map((row) => (
                      <tr key={`${row.rowIndex}-${row.sap_code}`}>
                        <td style={{ ...CELL_STYLE, color: TEXT_MUTED }}>#{row.rowIndex}</td>
                        <td style={{ ...CELL_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}>
                          {row.sap_code || '—'}
                        </td>
                        <td style={CELL_STYLE}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <StatusDot
                              color={
                                row.status === 'matched'
                                  ? 'var(--cs-success-fg)'
                                  : row.status === 'error'
                                    ? 'var(--cs-danger-fg)'
                                    : row.status === 'not_found'
                                      ? 'var(--cs-warning-fg)'
                                      : 'var(--muted-foreground)'
                              }
                            />
                            {row.status === 'matched'
                              ? '待更新'
                              : row.status === 'unchanged'
                                ? '无变更'
                                : row.status === 'not_found'
                                  ? '未找到'
                                  : '异常'}
                          </span>
                        </td>
                        <td style={{ ...CELL_STYLE, color: TEXT_SECONDARY }}>
                          {row.error
                            ? importMessage(row.error)
                            : row.diff.length > 0
                              ? row.diff
                                  .map(
                                    (d) =>
                                      `${PLM_ENGINEERING_FIELD_LABELS[d.field as PlmEngineeringFieldKey] ?? '其他工程属性'}: ${previewValue(d.field, d.before)} → ${previewValue(d.field, d.after)}`,
                                  )
                                  .join('；')
                              : '数据一致'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <button type="button" disabled={busy} onClick={() => setStep(1)} style={BTN_SECONDARY_STYLE}>
                返回修改
              </button>
              <button
                type="button"
                data-bulk-commit-btn="true"
                disabled={busy || dryRunResult.matchedCount === 0}
                onClick={() => void handleCommit()}
                style={{ ...BTN_PRIMARY_STYLE, opacity: busy || dryRunResult.matchedCount === 0 ? 0.6 : 1 }}
              >
                {busy ? '导入中…' : `确认导入（${dryRunResult.matchedCount} 条）`}
              </button>
            </div>
          </div>
        )}

        {step === 3 && commitResult && (
          <div
            data-bulk-commit-report="true"
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              padding: 14,
              borderRadius: 10,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'var(--cs-success-fg)' }}>
              <CheckCircle2 size={18} />
              <span>物料工程属性导入完成</span>
            </div>
            <div style={{ fontSize: 12, color: TEXT_SECONDARY, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div>导入批次号：<code>{commitResult.batchId}</code></div>
              <div>
                成功更新 <strong>{commitResult.updatedCount}</strong> 条物料工程属性，写入{' '}
                <strong>{commitResult.auditedCount}</strong> 条审计日志。
              </div>
              <div>
                无变更跳过 {commitResult.unchangedCount} 条 · 未找到 {commitResult.notFoundCodes.length}{' '}
                条 · 异常拦截 {commitResult.errorCount} 条。
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" data-bulk-done-btn="true" onClick={resetAndClose} style={BTN_PRIMARY_STYLE}>
                完成并关闭
              </button>
            </div>
          </div>
        )}
      </div>
    </Overlay>
  );
}
