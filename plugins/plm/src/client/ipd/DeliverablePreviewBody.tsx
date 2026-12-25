import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, FileText, RefreshCw } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import {
  downloadDeliverable,
  fetchIpdDeliverablePreview,
} from './ipdEngineApi.js';
import type { DeliverablePreviewResult } from './ipdClientTypes.js';
import { downloadMarkdownDeliverable } from './DeliverableActions.js';
import { SafeMarkdownPreview } from './SafeMarkdownPreview.js';

export type DocStatusTone = 'ok' | 'info' | 'warn' | 'danger' | 'quiet';

export function resolveDocStatusPill(
  status: string | undefined,
  lastVerifiedStatus: string | undefined,
  hasContent: boolean,
): { label: string; tone: DocStatusTone } {
  if (!hasContent) {
    return { label: '未上传', tone: 'quiet' };
  }
  if (status === 'verified' || lastVerifiedStatus === 'pass') {
    return { label: '已核验', tone: 'ok' };
  }
  if (status === 'blocked' || status === 'returned' || lastVerifiedStatus === 'fail' || lastVerifiedStatus === 'block') {
    return { label: '已退回', tone: 'danger' };
  }
  if (status === 'submitted') {
    return { label: '已提审', tone: 'info' };
  }
  return { label: '草稿', tone: 'warn' };
}

export function parseCsvRows(raw: string, maxRows = 200): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = raw.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
        if (rows.length >= maxRows + 1) {
          return { rows: rows.slice(0, maxRows), truncated: true };
        }
      }
      row = [];
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return { rows, truncated: false };
}

export interface DeliverablePreviewBodyProps {
  projectId: string;
  deliverableId: number | string | null;
  deliverableName: string;
  attachmentId?: string;
  attachmentFilename?: string;
  hasContent: boolean;
  inlineMarkdown?: string | null;
  onDownload?: () => void;
  compact?: boolean;
}

function detectPreviewKind(
  contentType: string,
  disposition: 'inline' | 'attachment',
  filename: string,
): 'markdown' | 'csv' | 'text' | 'image' | 'pdf' | 'unsupported' {
  if (disposition === 'attachment') return 'unsupported';
  const ct = contentType.toLowerCase();
  const lower = filename.toLowerCase();
  if (ct.includes('markdown') || lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown';
  if (ct.includes('csv') || lower.endsWith('.csv')) return 'csv';
  if (ct.startsWith('text/plain') || lower.endsWith('.txt')) return 'text';
  if (ct.startsWith('image/') || /\.(png|jpe?g|webp)$/.test(lower)) return 'image';
  if (ct.includes('pdf') || lower.endsWith('.pdf')) return 'pdf';
  return 'unsupported';
}

export function DeliverablePreviewBody({
  projectId,
  deliverableId,
  deliverableName,
  attachmentId,
  attachmentFilename,
  hasContent,
  inlineMarkdown,
  onDownload,
  compact = false,
}: DeliverablePreviewBodyProps) {
  const useInlineMarkdown = !attachmentId && Boolean(inlineMarkdown?.trim());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeliverablePreviewResult | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    if (!hasContent || useInlineMarkdown || deliverableId == null) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchIpdDeliverablePreview(
      {
        projectId,
        deliverableId,
        ...(attachmentId ? { attachmentId } : {}),
        fallbackFilename: attachmentFilename || deliverableName,
      },
      ctrl.signal,
    )
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setResult(res);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        const msg = err instanceof Error ? err.message : '文档预览加载失败';
        setError(msg);
        setResult(null);
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [projectId, deliverableId, attachmentId, attachmentFilename, deliverableName, hasContent, useInlineMarkdown, reloadSeq]);

  useEffect(() => {
    if (!result || result.disposition === 'attachment') {
      setObjectUrl(null);
      return;
    }
    const kind = detectPreviewKind(result.contentType, result.disposition, result.filename);
    if (kind !== 'pdf' && kind !== 'image') {
      setObjectUrl(null);
      return;
    }
    if (typeof URL.createObjectURL !== 'function') {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(result.blob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [result]);

  const handleFallbackDownload = () => {
    if (onDownload) {
      onDownload();
      return;
    }
    if (attachmentId && attachmentFilename) {
      void downloadDeliverable(attachmentId, attachmentFilename, projectId, deliverableId);
      return;
    }
    if (inlineMarkdown?.trim()) {
      downloadMarkdownDeliverable(deliverableName, inlineMarkdown);
      return;
    }
    if (result && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename || deliverableName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };

  const csvData = useMemo(() => {
    if (!result || !result.text) return null;
    const kind = detectPreviewKind(result.contentType, result.disposition, result.filename);
    if (kind !== 'csv') return null;
    return parseCsvRows(result.text);
  }, [result]);

  if (!hasContent) {
    return (
      <div
        data-testid="doc-preview-empty"
        style={{
          padding: compact ? '20px 16px' : '40px 24px',
          textAlign: 'center',
          color: 'var(--muted-foreground)',
          fontSize: 13,
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--muted)',
        }}
      >
        <FileText size={22} aria-hidden="true" style={{ margin: '0 auto 8px', opacity: 0.6 }} />
        <div>该交付件尚未上传正文或附件。</div>
      </div>
    );
  }

  if (useInlineMarkdown) {
    return (
      <div
        data-testid="doc-preview-markdown"
        style={{
          padding: compact ? '12px 16px' : '20px 24px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
        }}
      >
        <SafeMarkdownPreview content={inlineMarkdown} />
      </div>
    );
  }

  if (loading) {
    return (
      <div
        role="status"
        data-testid="doc-preview-loading"
        style={{
          padding: compact ? '20px 16px' : '36px 24px',
          textAlign: 'center',
          color: 'var(--muted-foreground)',
          fontSize: 13,
        }}
      >
        正在加载文档预览…
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        data-testid="doc-preview-error"
        style={{
          padding: '18px 20px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--muted)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          fontSize: 13,
          color: 'var(--destructive)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{error}</span>
        </span>
        <Button size="sm" variant="outline" onClick={() => setReloadSeq((n) => n + 1)}>
          <RefreshCw size={12} aria-hidden="true" />
          <span>重新加载</span>
        </Button>
      </div>
    );
  }

  if (!result) return null;

  const kind = detectPreviewKind(result.contentType, result.disposition, result.filename);

  if (kind === 'markdown') {
    return (
      <div
        data-testid="doc-preview-markdown"
        style={{
          padding: compact ? '12px 16px' : '20px 24px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
        }}
      >
        <SafeMarkdownPreview content={result.text ?? ''} />
      </div>
    );
  }

  if (kind === 'csv' && csvData) {
    const [headerRow, ...bodyRows] = csvData.rows;
    return (
      <div
        data-testid="doc-preview-csv"
        style={{
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
          overflow: 'auto',
          maxHeight: compact ? 360 : 560,
        }}
      >
        {headerRow ? (
          <Table style={{ width: '100%', fontSize: 12 }}>
            <TableHeader>
              <TableRow style={{ background: 'var(--muted)' }}>
                {headerRow.map((cell, idx) => (
                  <TableHead
                    key={idx}
                    style={{
                      textAlign: 'left',
                      padding: '8px 10px',
                      fontWeight: 600,
                      color: 'var(--foreground)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {cell}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {bodyRows.map((row, rIdx) => (
                <TableRow key={rIdx}>
                  {headerRow.map((_, cIdx) => (
                    <TableCell
                      key={cIdx}
                      style={{
                        padding: '7px 10px',
                        color: 'var(--foreground)',
                        verticalAlign: 'top',
                        whiteSpace: 'pre-wrap',
                      }}
                    >
                      {row[cIdx] ?? ''}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div style={{ padding: 16, fontSize: 12, color: 'var(--muted-foreground)' }}>空 CSV 文件</div>
        )}
        {csvData.truncated && (
          <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--muted-foreground)', background: 'var(--muted)' }}>
            仅展示前 200 行数据，如需完整内容请下载原文件。
          </div>
        )}
      </div>
    );
  }

  if (kind === 'text') {
    return (
      <pre
        data-testid="doc-preview-text"
        style={{
          margin: 0,
          padding: compact ? '12px 14px' : '16px 20px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
          color: 'var(--foreground)',
          fontSize: 12.5,
          lineHeight: 1.6,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          maxHeight: compact ? 380 : 600,
          overflow: 'auto',
        }}
      >
        {result.text ?? ''}
      </pre>
    );
  }

  if (kind === 'image' && objectUrl) {
    return (
      <div
        data-testid="doc-preview-image"
        style={{
          padding: 16,
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <img
          src={objectUrl}
          alt={result.filename || deliverableName}
          style={{ maxWidth: '100%', maxHeight: compact ? 420 : 640, objectFit: 'contain', borderRadius: 4 }}
        />
      </div>
    );
  }

  if (kind === 'pdf' && objectUrl) {
    return (
      <div
        data-testid="doc-preview-pdf"
        style={{
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
          overflow: 'hidden',
        }}
      >
        <iframe
          title={result.filename || deliverableName}
          src={objectUrl}
          style={{
            width: '100%',
            height: compact ? 460 : 660,
            border: 0,
            display: 'block',
            background: 'var(--background)',
          }}
        />
      </div>
    );
  }

  return (
    <div
      data-testid="doc-preview-unsupported"
      style={{
        padding: compact ? '24px 16px' : '40px 24px',
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border)',
        background: 'var(--muted)',
        textAlign: 'center',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <FileText size={24} aria-hidden="true" style={{ color: 'var(--muted-foreground)' }} />
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--foreground)' }}>
        {result.filename || deliverableName}
      </div>
      <div style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>
        当前文件格式暂不支持浏览器内联预览，请下载原文件到本地查看。
      </div>
      <Button size="sm" variant="outline" onClick={handleFallbackDownload}>
        <Download size={13} aria-hidden="true" />
        <span>下载原文件</span>
      </Button>
    </div>
  );
}
