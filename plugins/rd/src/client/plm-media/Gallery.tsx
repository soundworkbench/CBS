import React, { useEffect, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import type { PlmPart } from '../../shared/plm';
import { requestAction } from '../api/workbenchApi';
import { deferPanel } from '../deferPanel';
import { PartImage } from './frame';
import style from './media.css?raw';

const Upload = deferPanel(() => import('../part-master').then(m => m.PartImageUploadModal));
const Review = deferPanel(() => import('../part-master').then(m => m.PartSpecCleansingDrawer));
type ImageInfo = { id: number; alt_text: string; is_primary: boolean; lock_version: number };

export function Gallery({ part, canEdit, onChanged }: { part: PlmPart; canEdit: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState<'upload' | 'batch' | 'review'>();
  const [images, setImages] = useState<ImageInfo[]>([]);
  const [imageId, select] = useState<number>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  const current = images.find(i => i.id === imageId) ?? images[0];
  const changed = () => { refresh(v => v + 1); onChanged(); };
  useEffect(() => {
    const controller = new AbortController();
    requestAction<{items: ImageInfo[]}>({ action: 'plmPartImageList', params: { sap_code: part.sap }, signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) setImages(r.data.items ?? []); })
      .catch(() => { if (!controller.signal.aborted) setError('图库暂不可用'); });
    return () => controller.abort();
  }, [part.sap, revision]);
  async function change(remove: boolean) {
    if (!current || (remove && !window.confirm('移除此图片？'))) return;
    try {
      setError('');
      await requestAction({ action: remove ? 'plmPartImageDelete' : 'plmPartImageSetPrimary',
        method: 'POST', data: { id: current.id, expected_lock_version: current.lock_version } });
      setImages([]); select(undefined); changed();
    } catch { setError('图片变更失败，请刷新重试'); }
  }
  return <section className="rd-part-gallery" aria-label="物料图库">
    <style>{style}</style>
    <PartImage part={current ? part : { ...part, hasImage: false }} id={current?.id} hero alt={current?.alt_text} revision={revision} />
    {images.length > 1 && <div className="rd-part-row">{images.map((i, index) =>
      <button key={i.id} type="button" aria-label={'图片 ' + (index + 1)} aria-pressed={i.id === current?.id}
        onClick={() => select(i.id)}><PartImage part={part} id={i.id} alt={i.alt_text} /></button>)}</div>}
    {error && <div role="alert">{error}</div>}
    {canEdit && <div className="rd-part-row">
      <Button size="sm" variant="outline" onClick={() => setOpen('upload')}>上传图片</Button>
      <Button size="sm" variant="outline" onClick={() => setOpen('batch')}>批量导入图片</Button>
      {current && !current.is_primary && <Button size="sm" variant="outline" onClick={() => change(false)}>设为主图</Button>}
      {current && <Button size="sm" variant="ghost" onClick={() => change(true)}>移除图片</Button>}
      <Button size="sm" onClick={() => setOpen('review')}>清洗规格</Button>
    </div>}
    {open === 'review' && <Review parts={[part]} onClose={() => setOpen(undefined)} onChanged={changed} />}
    {(open === 'upload' || open === 'batch') && <Upload part={part} batch={open === 'batch'}
      onClose={() => setOpen(undefined)} onChanged={changed} />}
  </section>;
}
