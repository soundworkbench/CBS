import React, { useRef } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { Download, Eye, Trash2 } from 'lucide-react';
import { deliverableAccept, deliverableMime, maxDeliverableBytes } from '../../shared/ipd/deliverableFiles';
import type { SaveDeliverableContentInput } from './ipdClientTypes';
import { compactButtonStyle } from './ipdStyles';

export async function readDeliverable(file: File): Promise<Partial<SaveDeliverableContentInput>> {
  const filename = file.name.trim();
  const mime = deliverableMime(filename);
  if (!mime || !file.size || file.size > maxDeliverableBytes || filename.length > 180) {
    throw new Error('请选择不超过 200 MB 的 PDF、Office 文档、Markdown、CSV、TXT、PNG、JPEG、ZIP、STEP/STP、IGES/IGS 或 STL 文件。');
  }
  const contentBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
  return { file: { filename, contentBase64 }, status: 'submitted' };
}

export function downloadMarkdownDeliverable(deliverableName: string, contentMarkdown: string) {
  const base = deliverableName.trim().replace(/[\\/:*?"<>|]/g, '_') || 'deliverable';
  const filename = /\.(md|markdown)$/i.test(base) ? base : `${base}.md`;
  const blob = new Blob([contentMarkdown], { type: 'text/markdown;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function DeliverableActions({ name, disabled, onUpload, onSubmit, onVerify }: {
  name: string;
  disabled: boolean;
  onUpload: (file: File) => void;
  onSubmit?: () => void;
  onVerify: (status: 'verified' | 'blocked') => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const button = { ...compactButtonStyle, height: '24px', fontSize: '12px' };
  return (
    <>
      <input hidden type="file" ref={input} accept={deliverableAccept} aria-label={name + ' 上传文件'}
        disabled={disabled} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onUpload(file);
        }} />
      <button type="button" disabled={disabled} style={button} onClick={() => input.current?.click()}>上传文件</button>
      {onSubmit && (
        <button type="button" disabled={disabled} style={button} onClick={onSubmit}>提审</button>
      )}
      <button type="button" disabled={disabled} style={button} onClick={() => onVerify('verified')}>核验通过</button>
      <button type="button" disabled={disabled} style={button} onClick={() => onVerify('blocked')}>退回</button>
    </>
  );
}

export function DeliverableAttachmentList({
  attachments,
  canDelete,
  disabled,
  onPreview,
  onDownload,
  onDelete,
}: {
  attachments?: ReadonlyArray<{ id: string; filename: string }>;
  canDelete: boolean;
  disabled: boolean;
  onPreview?: (id: string, filename: string) => void;
  onDownload: (id: string, filename: string) => void;
  onDelete: (id: string) => void;
}) {
  if (!attachments?.length) return null;
  return (
    <>
      {attachments.map((file) => (
        <div
          key={file.id}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          {onPreview ? (
            <button
              type="button"
              data-testid={`deliverable-preview-file-${file.id}`}
              style={{
                ...compactButtonStyle,
                maxWidth: '100%',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                fontWeight: 500,
              }}
              onClick={() => onPreview(file.id, file.filename)}
            >
              <Eye size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.filename}</span>
            </button>
          ) : (
            <button type="button" style={{ ...compactButtonStyle, maxWidth: '100%' }} onClick={() => onDownload(file.id, file.filename)}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>下载 {file.filename}</span>
            </button>
          )}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {onPreview && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`下载 ${file.filename}`}
                data-testid={`deliverable-download-file-${file.id}`}
                onClick={() => onDownload(file.id, file.filename)}
              >
                <Download size={11} aria-hidden="true" />
                <span>下载</span>
              </Button>
            )}
            {canDelete && (
              <Button size="sm" variant="ghost" disabled={disabled} data-testid={`agent-delete-attachment-${file.id}`} onClick={() => onDelete(file.id)}>
                <Trash2 size={11} aria-hidden="true" />
                删除附件
              </Button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
