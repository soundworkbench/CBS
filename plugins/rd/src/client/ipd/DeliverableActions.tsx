import React, { useRef } from 'react';
import { deliverableAccept, deliverableMime, maxDeliverableBytes } from '../../shared/ipd/deliverableFiles';
import type { SaveDeliverableContentInput } from './ipdClientTypes';
import { compactButtonStyle } from './ipdStyles';

export async function readDeliverable(file: File): Promise<Partial<SaveDeliverableContentInput>> {
  const filename = file.name.trim();
  const mime = deliverableMime(filename);
  if (!mime || !file.size || file.size > maxDeliverableBytes || filename.length > 180) {
    throw new Error('请选择不超过 5 MB 的 PDF、Office 文档、Markdown、TXT、PNG、JPEG 或 ZIP 文件。');
  }
  const contentBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
  return { file: { filename, contentBase64 }, status: 'draft' };
}

export function DeliverableActions({ name, disabled, onUpload, onVerify }: {
  name: string;
  disabled: boolean;
  onUpload: (file: File) => void;
  onVerify: (status: 'verified' | 'blocked') => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const button = { ...compactButtonStyle, height: '24px', fontSize: '11.5px' };
  return (
    <>
      <input hidden type="file" ref={input} accept={deliverableAccept} aria-label={name + ' 上传文件'}
        disabled={disabled} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onUpload(file);
        }} />
      <button type="button" disabled={disabled} style={button} onClick={() => input.current?.click()}>上传文件</button>
      <button type="button" disabled={disabled} style={button} onClick={() => onVerify('verified')}>核验通过</button>
      <button type="button" disabled={disabled} style={button} onClick={() => onVerify('blocked')}>退回</button>
    </>
  );
}
