import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Paperclip, Upload, X } from 'lucide-react';
import {
  Button,
  Input,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import {
  evaluateStepReading,
  type StepReadingInput,
  type StepResultRecord,
  type TestCaseStep,
  type TestMgmtApiClient,
  type TestRunEvidenceItem,
} from './testMgmtApi';

export interface TestRunStepTableProps {
  api: TestMgmtApiClient;
  runId: number | string;
  steps: TestCaseStep[];
  readings: StepReadingInput[];
  onReadingsChange: (next: StepReadingInput[]) => void;
  evidenceItems: TestRunEvidenceItem[];
  onEvidenceChange: (next: TestRunEvidenceItem[]) => void;
  canWrite: boolean;
  onToast?: (msg: string) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取证据文件失败'));
    reader.readAsDataURL(file);
  });
}

function formatRange(step: TestCaseStep): string {
  const unit = step.unit ? ` ${step.unit}` : '';
  if (step.minValue != null && step.maxValue != null) return `${step.minValue} ~ ${step.maxValue}${unit}`;
  if (step.minValue != null) return `>= ${step.minValue}${unit}`;
  if (step.maxValue != null) return `<= ${step.maxValue}${unit}`;
  return '—';
}

function formatDeviation(deviation: number | null, unit?: string): string {
  if (deviation === null || deviation === 0) return '';
  const sign = deviation > 0 ? '+' : '';
  return `偏差 ${sign}${deviation}${unit ? ` ${unit}` : ''}`;
}

export function TestRunStepTable({
  api,
  runId,
  steps,
  readings,
  onReadingsChange,
  evidenceItems,
  onEvidenceChange,
  canWrite,
  onToast,
}: TestRunStepTableProps) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<TestRunEvidenceItem | null>(null);
  const activeRunIdRef = useRef(String(runId));
  const mountedRef = useRef(true);
  activeRunIdRef.current = String(runId);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setPreviewItem(null);
    setUploadError(null);
  }, [runId]);

  const readingByIndex = useMemo(() => {
    const map = new Map<number, StepReadingInput>();
    for (const r of readings) map.set(r.stepIndex, r);
    return map;
  }, [readings]);

  const handleMeasuredChange = (stepIndex: number, step: TestCaseStep, rawValue: string) => {
    const trimmed = rawValue.trim();
    const parsed = trimmed === '' ? null : Number(trimmed);
    const measuredValue = parsed !== null && Number.isFinite(parsed) ? parsed : null;
    const nextMap = new Map(readingByIndex);
    const existing = nextMap.get(stepIndex);
    nextMap.set(stepIndex, {
      stepIndex,
      measuredValue,
      ...(step.minValue !== undefined ? { minValue: step.minValue } : {}),
      ...(step.maxValue !== undefined ? { maxValue: step.maxValue } : {}),
      ...(step.unit ? { unit: step.unit } : {}),
      ...(existing?.note ? { note: existing.note } : {}),
    });
    onReadingsChange(Array.from(nextMap.values()).sort((a, b) => a.stepIndex - b.stepIndex));
  };

  const handleUploadEvidence = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canWrite) return;
    const targetRunKey = String(runId);
    setUploading(true);
    setUploadError(null);
    try {
      const contentBase64 = await readFileAsBase64(file);
      const uploaded = await api.uploadTestRunEvidence({
        runId,
        filename: file.name,
        contentBase64,
        mimeType: file.type || undefined,
      });
      if (!mountedRef.current || activeRunIdRef.current !== targetRunKey) return;
      const merged = [
        ...evidenceItems.filter((item) => item.id !== uploaded.id),
        uploaded,
      ];
      onEvidenceChange(merged);
      onToast?.(`已上传测试证据 ${uploaded.filename}`);
    } catch (err) {
      if (!mountedRef.current || activeRunIdRef.current !== targetRunKey) return;
      setUploadError(errorText(err, '上传测试证据失败'));
    } finally {
      if (mountedRef.current && activeRunIdRef.current === targetRunKey) {
        setUploading(false);
      }
    }
  };

  const handleRemoveEvidence = (id: string) => {
    onEvidenceChange(evidenceItems.filter((item) => item.id !== id));
    if (previewItem?.id === id) setPreviewItem(null);
  };

  const evaluatedRows: Array<{ step: TestCaseStep; idx: number; evaluated: StepResultRecord }> = steps.map(
    (step, idx) => {
      const reading = readingByIndex.get(idx);
      const measuredValue = reading?.measuredValue ?? null;
      const calc = evaluateStepReading(step, measuredValue);
      return {
        step,
        idx,
        evaluated: {
          stepIndex: idx,
          measuredValue,
          minValue: step.minValue,
          maxValue: step.maxValue,
          unit: step.unit,
          autoVerdict: calc.autoVerdict,
          deviation: calc.deviation,
        },
      };
    },
  );

  return (
    <div className="rd-tm-form-stack" data-run-step-table="true">
      <div>
        <div className="rd-tm-section-title">测试步骤与实测判定</div>
        <div className="rd-tm-step-table-wrap">
          <Table className="rd-tm-table" aria-label="测试步骤实测明细">
            <TableHeader>
              <TableRow>
                <TableHead style={{ width: 48 }}>步骤</TableHead>
                <TableHead>操作描述</TableHead>
                <TableHead>预期结果</TableHead>
                <TableHead style={{ width: 110 }}>上下限</TableHead>
                <TableHead style={{ width: 112 }}>实测值</TableHead>
                <TableHead style={{ width: 116 }}>自动判定</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {evaluatedRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="rd-tm-empty-cell">
                    暂无结构化步骤
                  </TableCell>
                </TableRow>
              ) : (
                evaluatedRows.map(({ step, idx, evaluated }) => {
                  const hasLimit = step.minValue != null || step.maxValue != null;
                  const valText = evaluated.measuredValue === null || evaluated.measuredValue === undefined
                    ? ''
                    : String(evaluated.measuredValue);
                  const devText = formatDeviation(evaluated.deviation, step.unit);
                  return (
                    <TableRow key={step.no} data-step-row={idx}>
                      <TableCell className="rd-tm-mono">{step.no}</TableCell>
                      <TableCell>{step.action}</TableCell>
                      <TableCell>{step.expected || '—'}</TableCell>
                      <TableCell className="rd-tm-mono">{formatRange(step)}</TableCell>
                      <TableCell>
                        {canWrite ? (
                          <Input
                            className="rd-tm-input"
                            type="number"
                            step="any"
                            aria-label={`步骤 ${step.no} 实测值`}
                            data-step-measured-input={String(idx)}
                            placeholder={step.unit ? step.unit : '数值'}
                            value={valText}
                            onChange={(e) => handleMeasuredChange(idx, step, e.target.value)}
                          />
                        ) : (
                          <span className="rd-tm-mono">
                            {valText ? `${valText}${step.unit ? ` ${step.unit}` : ''}` : '—'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell data-step-verdict={String(idx)}>
                        {evaluated.autoVerdict === 'pass' ? (
                          <StatusPill tone="ok">达标</StatusPill>
                        ) : evaluated.autoVerdict === 'fail' ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            <StatusPill tone="danger">超标</StatusPill>
                            {devText && <span className="rd-tm-mono rd-tm-t-err">{devText}</span>}
                          </div>
                        ) : (
                          <span className="rd-tm-cell-sub">{hasLimit ? '待录入' : '—'}</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="rd-tm-evidence-box" data-run-evidence-section="true">
        <div className="rd-tm-section-head">
          <span className="rd-tm-field-label">
            <Paperclip size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
            测试证据附件（图片、日志或原始数据）
          </span>
          {canWrite && (
            <label className="rd-tm-archived-toggle" style={{ cursor: 'pointer' }}>
              <Upload size={12} aria-hidden="true" />
              <span>{uploading ? '上传中…' : '上传证据'}</span>
              <Input
                type="file"
                aria-label="上传测试证据附件"
                data-upload-evidence-input="true"
                accept=".jpg,.jpeg,.png,.webp,.log,.txt,.csv,.json,.raw,.bin,.dat"
                disabled={uploading}
                onChange={(e) => void handleUploadEvidence(e)}
                style={{ display: 'none' }}
              />
            </label>
          )}
        </div>

        {uploadError && <div className="rd-tm-error-box" role="alert">{uploadError}</div>}

        {evidenceItems.length === 0 ? (
          <div className="rd-tm-cell-sub">尚未上传测试证据附件</div>
        ) : (
          <div className="rd-tm-chip-list" data-evidence-chip-list="true">
            {evidenceItems.map((item) => (
              <span key={item.id} className="rd-tm-chip" data-evidence-chip={item.id}>
                <span>{item.filename}</span>
                <button
                  type="button"
                  className="rd-tm-chip-btn"
                  aria-label={`预览证据 ${item.filename}`}
                  data-preview-evidence={item.id}
                  onClick={() => setPreviewItem((prev) => (prev?.id === item.id ? null : item))}
                >
                  <Eye size={12} aria-hidden="true" />
                </button>
                {canWrite && (
                  <button
                    type="button"
                    className="rd-tm-chip-btn"
                    aria-label={`移除证据 ${item.filename}`}
                    data-remove-evidence={item.id}
                    onClick={() => handleRemoveEvidence(item.id)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}

        {previewItem && (
          <div className="rd-tm-evidence-preview" data-evidence-preview-box="true">
            <div className="rd-tm-section-head" style={{ marginBottom: 6 }}>
              <span className="rd-tm-mono">{previewItem.filename}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setPreviewItem(null)}>
                收起预览
              </Button>
            </div>
            {previewItem.mimeType.startsWith('image/') && previewItem.url ? (
              <img src={previewItem.url} alt={previewItem.filename} className="rd-tm-evidence-img" />
            ) : (
              <div className="rd-tm-cell-sub">
                类型：{previewItem.mimeType} · 大小：{previewItem.sizeBytes} 字节
                {previewItem.url ? (
                  <>
                    {' · '}
                    <a href={previewItem.url} target="_blank" rel="noreferrer">
                      新窗口查看原文件
                    </a>
                  </>
                ) : null}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
