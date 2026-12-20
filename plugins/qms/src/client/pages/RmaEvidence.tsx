import React, { useState } from 'react';
import {
  Button, EncryptedFallbackCard, Input, Select, VisualThumbnailList, type VisualAssetItem,
} from '@soundworkbench/workbench-kit';
import type { QmsRmaEvidence } from '../../shared/rma';
import { choices } from './rmaLabels';

const kinds = { image: '图片', waveform: '波形', pdf: 'PDF 文档' };
const imageType = /^image\/(png|jpeg|gif|webp)$/;

function preview(item?: QmsRmaEvidence) {
  const url = item?.previewDataUrl;
  return !item?.locked && url && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(url)
    ? url : undefined;
}

export function visualAsset(item?: QmsRmaEvidence): VisualAssetItem {
  const thumbnailUrl = preview(item);
  return {
    id: item?.id ?? 'empty', title: item?.title ?? '暂无证据',
    assetKind: item?.kind === 'waveform' ? 'audio' : item?.kind ?? 'document',
    subtitle: item && kinds[item.kind], thumbnailUrl,
    isEncrypted: item?.locked, previewUnavailable: !thumbnailUrl,
  };
}

function EvidenceCanvas({ item }: { item: QmsRmaEvidence }) {
  const [failed, setFailed] = useState(false);
  const url = preview(item);
  if (item.locked) return <EncryptedFallbackCard state="encrypted" />;
  return <figure className="qms-rma-canvas">
    {url && !failed
      ? <img alt={item.title} src={url} onError={() => setFailed(true)} />
      : <EncryptedFallbackCard state="unavailable" title={kinds[item.kind] + ' · ' + item.title}
          description={item.previewDataUrl && item.kind !== 'image' ? '已附原始数据，暂无预览图' : '暂无可用预览图'} />}
    <figcaption>{item.title} · {kinds[item.kind]}{item.caption && ' · ' + item.caption}</figcaption>
  </figure>;
}

function EvidenceInput({ onAdd }: { onAdd(item: QmsRmaEvidence): void }) {
  const [kind, setKind] = useState<QmsRmaEvidence['kind']>('image');
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [url, setUrl] = useState('');
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');

  function read(file?: File) {
    if (!file || reading) return;
    setUrl('');
    setError('');
    if (!imageType.test(file.type) || file.size === 0 || file.size > 150 * 1024 - 24) {
      setError('请选择小于 150 KiB 的 PNG、JPEG、GIF 或 WebP 图片');
      return;
    }
    const reader = new FileReader();
    setReading(true);
    reader.onload = () => {
      setUrl(String(reader.result));
      setTitle(current => current || file.name);
    };
    reader.onerror = () => setError('图片读取失败');
    reader.onloadend = () => setReading(false);
    reader.readAsDataURL(file);
  }

  function add() {
    if (!title.trim() || /[/\\]|[.]{2}|%[a-f\d]{2}/i.test(title.normalize('NFKC'))) {
      setError('请填写证据标题，不能包含路径');
      return;
    }
    onAdd({
      id: crypto.randomUUID(), kind, title: title.trim(), caption: caption.trim(),
      capturedAt: new Date().toISOString(), ...(url ? { previewDataUrl: url } : {}),
    });
    setTitle('');
    setCaption('');
    setUrl('');
    setError('');
  }

  return <div className="qms-field" onPaste={event => {
    const image = Array.from(event.clipboardData.files).find(file => imageType.test(file.type));
    if (image && kind !== 'pdf') {
      event.preventDefault();
      read(image);
    }
  }}>
    <div className="qms-form-row-2">
      <Select<QmsRmaEvidence['kind']> label="证据类型" value={kind} options={choices(kinds)} disabled={reading}
        onValueChange={value => { setKind(value); setUrl(''); setError(''); }} />
      <Input aria-label="证据标题" placeholder="证据标题" maxLength={200} value={title} onChange={e => setTitle(e.target.value)} />
    </div>
    <Input aria-label="证据说明" placeholder="证据说明" maxLength={500} value={caption} onChange={e => setCaption(e.target.value)} />
    {kind !== 'pdf' && <label className="qms-field">选择或粘贴图片（小于 150 KiB）
      <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" disabled={reading}
        onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} />
    </label>}
    {url && <img className="qms-rma-thumb" alt="待添加图片" src={url}
      onError={() => { setError('图片无法预览'); setUrl(''); }} />}
    {error && <span role="alert">{error}</span>}
    <Button variant="outline" disabled={reading} onClick={add}>添加证据</Button>
  </div>;
}

export function RmaEvidence({ items, onChange }: {
  items: QmsRmaEvidence[];
  onChange?: (items: QmsRmaEvidence[]) => void;
}) {
  const [selected, setSelected] = useState('');
  const current = items.find(item => item.id === selected) ?? items[0];
  return <section className="qms-section-box">
    <h3 className="qms-section-title">客诉证据 · {items.length} / 10</h3>
    {current && <div className="qms-form-row-2">
      <VisualThumbnailList items={items.map(visualAsset)} aria-label="证据缩略图"
        selectedIds={[current.id]} onOpenPreview={item => setSelected(item.id)} />
      <EvidenceCanvas key={current.id} item={current} />
    </div>}
    {onChange && items.length < 10 && <EvidenceInput onAdd={item => {
      onChange([...items, item]);
      setSelected(item.id);
    }} />}
  </section>;
}
