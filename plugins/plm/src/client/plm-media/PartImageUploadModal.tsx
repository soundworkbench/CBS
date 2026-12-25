import { X } from 'lucide-react';
import React, { useLayoutEffect, useState } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Button, Table, TableBody, TableHeader, TableRow, TableCell, TableHead } from '@soundworkbench/workbench-kit/patterns';
import type { PlmPart } from '../../shared/plm';
import { requestAction } from '../api/workbenchApi';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import style from './media.css?raw';

async function encode(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}
export function PartImageUploadModal({ part, batch, onClose, onChanged }: {
  part: PlmPart; batch: boolean; onClose: () => void; onChanged: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const title = batch ? '批量导入图片' : '上传图片';
  const code = (file: File) => batch ? file.name.replace(/\.[^.]+$/, '') : part.sap;

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  async function submit() {
    if (files.length > 25 || files.some(f => !f.size || f.size > 5242880) || files.reduce((n,f) => n + f.size, 0) > 26214400) {
      setMessage('每张最多 5 MiB，每批最多 25 张、25 MiB'); return;
    }
    setBusy(true);
    try {
      const items = await Promise.all(files.map(async f => ({
        sap_code: code(f), mime_type: f.type, content_base64: await encode(f), ...(batch && { filename: f.name }),
      })));
      const { data } = await requestAction<{results?: { filename: string; status: string }[]}>({
        action: batch ? 'plmPartImageBatchImport' : 'plmPartImageUpload', method: 'POST', data: batch ? { items } : items[0],
      });
      onChanged();
      if (!data.results) return onClose();
      setFiles([]);
      setMessage(data.results.map(r => r.filename + ' · ' + (r.status === 'created' ? '已导入' :
        r.status === 'skipped_duplicate' ? '已存在' : '未导入')).join('，'));
    } catch (e) { setMessage(e instanceof Error ? e.message : '上传失败'); }
    finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
    <style>{style}</style>
    <DialogContent
      className="rd-part-panel"
      aria-label={title}
      aria-describedby={undefined}
      showCloseButton={false}
      style={{ maxWidth: 520, width: '94vw' }}
    >
      <DialogHeader style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <DialogTitle>{title}</DialogTitle>
        <Button variant="ghost" size="icon-sm" aria-label="关闭" disabled={busy} onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </Button>
      </DialogHeader>
      <span>{batch ? '以完整 SAP 料号作为文件名，每批最多 25 张、25 MiB。' : part.sap} PNG / JPEG / WebP / AVIF，每张最多 5 MiB。</span>
      <input type="file" accept="image/png,image/jpeg,image/webp,image/avif" multiple={batch} disabled={busy}
        onChange={e => { setFiles(Array.from(e.target.files ?? [])); setMessage(''); e.target.value = ''; }} />
      {!!files.length && <Table><TableHeader><TableRow><TableHead>文件</TableHead><TableHead>确认料号</TableHead></TableRow></TableHeader>
        <TableBody>{files.map((f,i) => <TableRow key={i}><TableCell>{f.name}</TableCell><TableCell>{code(f)}</TableCell></TableRow>)}</TableBody></Table>}
      {message && <div role="status">{message}</div>}
      <DialogFooter>
        <Button disabled={busy || !files.length} onClick={submit}>{busy ? '上传中…' : '确认料号并上传'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
