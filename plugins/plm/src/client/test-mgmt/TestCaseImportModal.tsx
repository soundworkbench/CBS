import React, { useEffect, useRef, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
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
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import type { TestProjectOption } from './TestPlansTab';
import type {
  TestCaseImportResponse,
  TestMgmtApiClient,
  TestSuiteRecord,
} from './testMgmtApi';

export interface TestCaseImportModalProps {
  open: boolean;
  api: TestMgmtApiClient;
  suites: TestSuiteRecord[];
  projectOptions: TestProjectOption[];
  onOpenChange: (open: boolean) => void;
  onImported: () => Promise<void> | void;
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
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

export function TestCaseImportModal({
  open,
  api,
  suites,
  projectOptions,
  onOpenChange,
  onImported,
  onToast,
}: TestCaseImportModalProps) {
  const [projectId, setProjectId] = useState('');
  const [defaultSuiteId, setDefaultSuiteId] = useState('');
  const [filename, setFilename] = useState('');
  const [contentBase64, setContentBase64] = useState('');
  const [preview, setPreview] = useState<TestCaseImportResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const dryRunSeqRef = useRef(0);

  useEffect(() => {
    if (open) {
      dryRunSeqRef.current += 1;
      setFilename('');
      setContentBase64('');
      setPreview(null);
      setErrorMsg(null);
    }
  }, [open]);

  const handleProjectChange = (nextProjectId: string) => {
    dryRunSeqRef.current += 1;
    setProjectId(nextProjectId);
    setPreview(null);
    setErrorMsg(null);
  };

  const handleDefaultSuiteChange = (nextSuiteId: string) => {
    dryRunSeqRef.current += 1;
    setDefaultSuiteId(nextSuiteId);
    setPreview(null);
    setErrorMsg(null);
  };

  const runDryRunPreview = async (targetFilename: string, targetBase64: string) => {
    const reqSeq = ++dryRunSeqRef.current;
    setBusy(true);
    setErrorMsg(null);
    setPreview(null);
    try {
      const res = await api.importTestCases({
        filename: targetFilename,
        contentBase64: targetBase64,
        defaultSuiteId: defaultSuiteId || null,
        projectId: projectId || null,
        dryRun: true,
      });
      if (dryRunSeqRef.current === reqSeq) {
        setPreview(res);
      }
    } catch (err) {
      if (dryRunSeqRef.current === reqSeq) {
        setPreview(null);
        setErrorMsg(errorText(err, '解析导入文件失败'));
      }
    } finally {
      if (dryRunSeqRef.current === reqSeq) {
        setBusy(false);
      }
    }
  };

  const handleDownloadTemplate = async () => {
    setDownloading(true);
    setErrorMsg(null);
    try {
      await api.downloadTestCaseImportTemplate();
      onToast?.('已下载测试用例标准导入模板（.xlsx）');
    } catch (err) {
      setErrorMsg(errorText(err, '下载导入模板失败'));
    } finally {
      setDownloading(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const reqSeq = ++dryRunSeqRef.current;
    setPreview(null);
    setErrorMsg(null);
    if (!file) {
      setFilename('');
      setContentBase64('');
      return;
    }
    setBusy(true);
    setFilename(file.name);
    setContentBase64('');
    try {
      const base64 = await readFileAsBase64(file);
      if (dryRunSeqRef.current !== reqSeq) return;
      setContentBase64(base64);
      const res = await api.importTestCases({
        filename: file.name,
        contentBase64: base64,
        defaultSuiteId: defaultSuiteId || null,
        projectId: projectId || null,
        dryRun: true,
      });
      if (dryRunSeqRef.current === reqSeq) {
        setPreview(res);
      }
    } catch (err) {
      if (dryRunSeqRef.current === reqSeq) {
        setPreview(null);
        setErrorMsg(errorText(err, '解析导入文件失败'));
      }
    } finally {
      event.target.value = '';
      if (dryRunSeqRef.current === reqSeq) {
        setBusy(false);
      }
    }
  };

  const handleConfirmImport = async () => {
    if (!filename || !contentBase64 || !preview || preview.errors.length > 0 || preview.validCount === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.importTestCases({
        filename,
        contentBase64,
        defaultSuiteId: defaultSuiteId || null,
        projectId: projectId || null,
        dryRun: false,
      });
      onToast?.(`已成功导入 ${res.importedCount} 条测试用例`);
      onOpenChange(false);
      await onImported();
    } catch (err) {
      setErrorMsg(errorText(err, '批量导入用例失败'));
    } finally {
      setBusy(false);
    }
  };

  const canCommit = Boolean(preview && preview.validCount > 0 && preview.errors.length === 0 && !busy);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent data-case-import-dialog="true" style={{ maxWidth: 640 }}>
        <DialogHeader>
          <DialogTitle>批量导入测试用例</DialogTitle>
          <DialogDescription>
            支持下载标准模板并上传 .xlsx 或 .csv 文件，先逐行校验预览再确认落库
          </DialogDescription>
        </DialogHeader>

        <div className="rd-tm-form-stack">
          {errorMsg && <div className="rd-tm-error-box" role="alert">{errorMsg}</div>}

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-import-project">
                归属项目
              </label>
              <RdSelect
                id="tm-import-project"
                aria-label="归属项目"
                value={projectId}
                disabled={busy}
                onValueChange={handleProjectChange}
                options={[
                  { value: '', label: '不限项目' },
                  ...projectOptions.map((p) => ({
                    value: p.projectId,
                    label: formatProjectDisplayName(p.projectId, p.projectName),
                  })),
                ]}
              />
            </div>

            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-import-suite">
                默认目录
              </label>
              <RdSelect
                id="tm-import-suite"
                aria-label="默认目录"
                value={defaultSuiteId}
                disabled={busy}
                onValueChange={handleDefaultSuiteChange}
                options={[
                  { value: '', label: '按表格路径或未分组' },
                  ...suites.map((s) => ({ value: String(s.id), label: s.name })),
                ]}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={downloading}
              data-download-import-template="true"
              onClick={() => void handleDownloadTemplate()}
            >
              <Download size={13} aria-hidden="true" />
              {downloading ? '下载中…' : '下载标准模板（.xlsx）'}
            </Button>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {filename && contentBase64 && !preview && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  data-revalidate-case-import="true"
                  onClick={() => void runDryRunPreview(filename, contentBase64)}
                >
                  重新校验预览
                </Button>
              )}
              <label className="rd-tm-archived-toggle" style={{ cursor: 'pointer' }}>
                <Upload size={13} aria-hidden="true" />
                <span>{filename ? `已选择：${filename}` : '选择 .xlsx 或 .csv 文件'}</span>
                <Input
                  type="file"
                  aria-label="选择导入文件"
                  data-import-file-input="true"
                  accept=".xlsx,.csv"
                  disabled={busy}
                  onChange={(e) => void handleFileChange(e)}
                  style={{ display: 'none' }}
                />
              </label>
            </div>
          </div>

          {preview && (
            <div className="rd-tm-form-stack" data-import-preview="true">
              <div className="rd-tm-lifecycle-bar">
                <div className="rd-tm-lifecycle-meta">
                  <span>共解析 <strong>{preview.total}</strong> 行</span>
                  <StatusPill tone="ok">通过 {preview.validCount} 条</StatusPill>
                  {preview.errors.length > 0 && (
                    <StatusPill tone="danger">异常 {preview.errors.length} 行</StatusPill>
                  )}
                </div>
              </div>

              {preview.errors.length > 0 && (
                <div className="rd-tm-step-table-wrap" data-import-errors-table="true">
                  <Table className="rd-tm-table" aria-label="导入报错行明细">
                    <TableHeader>
                      <TableRow>
                        <TableHead style={{ width: 84 }}>行号</TableHead>
                        <TableHead>校验失败原因</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.errors.map((err) => (
                        <TableRow key={`${err.rowNumber}-${err.reason}`}>
                          <TableCell className="rd-tm-mono">第 {err.rowNumber} 行</TableCell>
                          <TableCell>{err.reason}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {preview.errors.length === 0 && preview.rows.length > 0 && (
                <div className="rd-tm-step-table-wrap" data-import-valid-table="true">
                  <Table className="rd-tm-table" aria-label="导入预览明细">
                    <TableHeader>
                      <TableRow>
                        <TableHead style={{ width: 72 }}>行号</TableHead>
                        <TableHead>用例标题</TableHead>
                        <TableHead>目标目录</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.rows.slice(0, 8).map((row) => (
                        <TableRow key={row.rowNumber}>
                          <TableCell className="rd-tm-mono">第 {row.rowNumber} 行</TableCell>
                          <TableCell>{row.title || '—'}</TableCell>
                          <TableCell>{row.path || '默认目录'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            className="cs-btn--primary"
            disabled={!canCommit}
            data-confirm-case-import="true"
            onClick={() => void handleConfirmImport()}
          >
            {busy ? '导入中…' : `确认导入（${preview?.validCount ?? 0}）`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
