import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Upload, Trash2 } from 'lucide-react';
import type { IpdTemplate, ReviewReferenceTemplate } from '../../shared/ipd/templateTypes';
import {
  referenceAccept, referenceDomain, referenceEntity, referenceMaxBytes, referenceMime, reviewReferenceSlots,
} from '../../shared/ipd/reviewReferences';
import { requestAccessControlAction } from '../access-control/accessControlApi';

type RegisteredFile = { id: string; filename: string; sizeBytes: number; mimeType: string; createdAt: string };

async function uploadReference(templateKey: string, file: File): Promise<ReviewReferenceTemplate> {
  const filename = file.name.trim();
  const mimeType = referenceMime(filename);
  if (!mimeType || filename.length > 180 || !file.size || file.size > referenceMaxBytes) {
    throw new Error('请选择支持的非空文档，单个文件不超过 5 MB，文件名不超过 180 个字符。');
  }
  const contentBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
  const stored = await requestAccessControlAction<RegisteredFile>('attachmentsRegister', {
    method: 'POST',
    data: { domain: referenceDomain, entityType: referenceEntity, entityId: templateKey,
      filename, mimeType, contentBase64, visibility: 'domain' },
  });
  if (!stored?.id || !stored.filename) throw new Error('上传参考模板失败，请重试。');
  return {
    attachmentId: stored.id, fileName: stored.filename, fileSize: stored.sizeBytes,
    mimeType: stored.mimeType, uploadedAt: stored.createdAt, note: '参考模板',
  };
}

type SavedReference = { referenceTemplate: ReviewReferenceTemplate | null; lockVersion: number };

export function ReviewReferenceEditor({ template, disabled, focused, onBusy, onSaved }: {
  template: IpdTemplate;
  disabled: boolean;
  focused?: boolean;
  onBusy: (busy: boolean) => void;
  onSaved: (key: string, saved: SavedReference) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ key: string; message: string; error?: boolean }>();
  const groups = template.nodes.filter(n => n.nodeType === 'gate')
    .map(node => ({ node, slots: reviewReferenceSlots(template, node) })).filter(g => g.slots.length);
  const count = groups.reduce((total, group) => total + group.slots.filter(d => d.referenceTemplate).length, 0);
  const details = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(() => Boolean(focused || count));
  useEffect(() => {
    if (focused) details.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focused]);
  if (!groups.length) return null;

  async function saveReference(key: string, file: File | null) {
    if (disabled) return;
    setStatus({ key, message: '保存中…' });
    onBusy(true);
    try {
      const referenceTemplate = file ? await uploadReference(template.templateKey, file) : null;
      const lockVersion = template.lockVersion ?? 0;
      const saved = await requestAccessControlAction<SavedReference>('ipdTemplateReferenceSave', {
        method: 'POST', data: { templateKey: template.templateKey, deliverableKey: key, referenceTemplate, lockVersion },
      });
      if (saved?.lockVersion !== lockVersion + 1 || (referenceTemplate
        ? saved.referenceTemplate?.attachmentId !== referenceTemplate.attachmentId : saved.referenceTemplate !== null)) {
        throw new Error('无法确认保存结果，请刷新后核对。');
      }
      onSaved(key, saved);
      setStatus({ key, message: '已自动保存' });
    } catch (e) {
      setStatus({ key, error: true, message: '未保存，' + (e instanceof Error ? e.message : '请稍后重试。') });
    } finally {
      onBusy(false);
    }
  }

  return (
    <details ref={details} open={open} onToggle={event => setOpen(event.currentTarget.open)} className="min-w-0 text-[13px]">
      <summary className="cursor-pointer font-medium">
        评审交付件 · 参考模板{' '}
        <StatusPill tone={count ? 'ok' : 'quiet'}>已配置 {count} 份</StatusPill>
      </summary>
      <p className="my-2">上传、替换或移除后自动保存。对应流程项目可在发起评审第 1 步下载参考模板。</p>
      <p className="my-2 text-muted-foreground">支持 {referenceAccept}，单个文件上限 5 MB。</p>
      <Input hidden style={{ display: 'none' }} ref={picker} type="file" aria-label="选择参考模板文件" accept={referenceAccept} disabled={disabled}
        onChange={event => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          input.value = '';
          if (file && input.dataset.key) void saveReference(input.dataset.key, file);
        }} />
      <div className="rd-config-scroll grid gap-3">
        {groups.map(({ node, slots }) => (
          <div key={node.nodeKey} className="grid min-w-0 gap-1">
            <h5 className="font-medium">{node.code} {node.name}</h5>
            {slots.map(({ key, name, referenceTemplate: ref }) => (
              <div key={key} className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="break-words">{name}</div>
                  {ref && <div className="flex min-w-0 items-center gap-2">
                    <StatusPill tone="quiet">参考模板</StatusPill>
                    <span className="truncate" title={ref.fileName}>{ref.fileName}</span>
                  </div>}
                </div>
                {status?.key === key && <span role={status.error ? 'alert' : 'status'}
                  className={status.error ? 'break-words text-destructive' : 'text-muted-foreground'}>{status.message}</span>}
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => {
                  if (!picker.current) return;
                  picker.current.dataset.key = key;
                  picker.current.click();
                }}>
                  <Upload size={12} aria-hidden="true" />{ref ? '替换' : '上传参考模板'}
                </Button>
                {ref && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void saveReference(key, null)}>
                  <Trash2 size={12} aria-hidden="true" />移除
                </Button>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </details>
  );
}
