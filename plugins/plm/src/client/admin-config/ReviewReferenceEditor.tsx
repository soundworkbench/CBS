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

export function ReviewReferenceEditor({ template, disabled, focused, onBusy, onChange }: {
  template: IpdTemplate;
  disabled: boolean;
  focused?: boolean;
  onBusy: (busy: boolean) => void;
  onChange: (key: string, reference?: ReviewReferenceTemplate) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const groups = template.nodes.filter(n => n.nodeType === 'gate')
    .map(node => ({ node, slots: reviewReferenceSlots(template, node) })).filter(g => g.slots.length);
  const count = groups.reduce((total, group) => total + group.slots.filter(d => d.referenceTemplate).length, 0);
  const details = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(() => Boolean(focused || count));
  useEffect(() => {
    if (focused) details.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focused]);
  if (!groups.length) return null;

  async function upload(key: string, file: File) {
    setError('');
    setPending(key);
    onBusy(true);
    try {
      onChange(key, await uploadReference(template.templateKey, file));
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传参考模板失败');
    } finally {
      setPending('');
      onBusy(false);
    }
  }

  return (
    <details ref={details} open={open} onToggle={event => setOpen(event.currentTarget.open)} className="min-w-0 text-[13px]">
      <summary className="cursor-pointer font-medium">
        评审交付件 · 参考模板{' '}
        <StatusPill tone={count ? 'ok' : 'quiet'}>已配置 {count} 份</StatusPill>
      </summary>
      <p className="my-2">参考模板按所选流程模板生效，保存后对应流程项目发起评审第 1 步即刻显示下载按钮。</p>
      <p className="my-2 text-muted-foreground">支持 {referenceAccept}，单个文件上限 5 MB。</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Input hidden style={{ display: 'none' }} ref={picker} type="file" aria-label="选择参考模板文件" accept={referenceAccept} disabled={disabled}
        onChange={event => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          input.value = '';
          if (file && input.dataset.key) void upload(input.dataset.key, file);
        }} />
      <div className="rd-config-scroll grid gap-3">
        {groups.map(({ node, slots }) => (
          <div key={node.nodeKey} className="grid min-w-0 gap-1">
            <h5 className="font-medium">{node.code} {node.name}</h5>
            {slots.map(({ key, name, referenceTemplate: ref }) => (
              <div key={key} className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="break-words">{name}</div>
                  {ref && <div className="flex min-w-0 items-center gap-2">
                    <StatusPill tone="quiet">参考模板</StatusPill>
                    <span className="truncate" title={ref.fileName}>{ref.fileName}</span>
                  </div>}
                </div>
                <Button size="sm" variant="outline" disabled={disabled} onClick={() => {
                  if (!picker.current) return;
                  picker.current.dataset.key = key;
                  picker.current.click();
                }}>
                  <Upload size={12} aria-hidden="true" />{pending === key ? '上传中…' : ref ? '替换' : '上传参考模板'}
                </Button>
                {ref && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(key)}>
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
