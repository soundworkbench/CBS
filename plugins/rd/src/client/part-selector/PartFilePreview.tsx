import { errorText } from '../api/feedback';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import type { PartDocument } from '../../shared/part-selector';
import { fetchPlmVaultFileBlob } from '../api/workbenchApi';
import { PartSelectorDialog } from './PartSelectorDialog';
import { buttonStyle, partStyles as s } from './partSelectorStyles';

const StepViewer = lazy(async () => ({
  default: (await import('../plm/Plm3dViewerModal')).Plm3dViewerModal,
}));

export function useVaultAsset(doc: PartDocument | undefined) {
  const [asset, setAsset] = useState({ url: '', error: '' });
  useEffect(() => {
    setAsset({ url: '', error: '' });
    if (!doc) return;
    let active = true;
    let url = '';
    fetchPlmVaultFileBlob(doc.id, true).then(async ({ blob }) => {
      if (!active) return;
      let content = blob;
      if (doc.media === 'pdf') {
        const signature = await blob.slice(0, 5).text();
        if (signature !== '%PDF-') throw new Error('图档的 PDF 格式核验失败');
        content = new Blob([blob], { type: 'application/pdf' });
      }
      if (!active) return;
      url = URL.createObjectURL(content);
      setAsset({ url, error: '' });
    }).catch((error: unknown) => {
      if (active) setAsset({ url: '', error: errorText(error, '图档暂不可用') });
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc]);
  return asset;
}

export function FileCover({ file, onPreview }: { file?: PartDocument; onPreview: () => void }) {
  const { url } = useVaultAsset(file);
  return (
    <div style={s.stage}>
      {url ? <button type="button" aria-label="预览封装图" onClick={onPreview}
        style={{ border: 0, background: 'transparent', cursor: 'pointer' }}>
        <img src={url} alt="物料实物或封装图" style={{ maxWidth: '100%', maxHeight: 154, objectFit: 'contain' }} />
      </button> : <span>{file ? '封装图' : '暂无封装图'}</span>}
    </div>
  );
}

function PdfOrImage({ file, onClose }: { file: PartDocument; onClose: () => void }) {
  const { url, error } = useVaultAsset(file);
  return (
    <PartSelectorDialog title={file.name} wide onClose={onClose}>
      {error && <div role="alert" style={s.error}>{error}</div>}
      {!error && !url && <div role="status">正在加载受控图档…</div>}
      {url && (file.media === 'pdf'
        ? <iframe title={file.name} src={url} style={{ border: 0, width: '100%', height: '66vh' }} />
        : <img alt={file.name} src={url} style={{ maxWidth: '100%', maxHeight: '66vh' }} />)}
      {url && <a href={url} download={file.name} style={buttonStyle()}>下载图档</a>}
    </PartSelectorDialog>
  );
}

export function PartFilePreview({
  file, sapCode, onClose,
}: { file: PartDocument; sapCode: string; onClose: () => void }) {
  if (file.media === 'step') {
    return (
      <Suspense fallback={<PartSelectorDialog title="3D STEP" onClose={onClose}><p role="status">正在加载 3D 看图器…</p></PartSelectorDialog>}>
        <StepViewer file={{ fileId: file.id, fileName: file.name, sapCode, version: file.version, lifecycle: '已发布' }}
          assetBaseUrl={
            typeof window !== 'undefined' &&
            typeof (window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__ === 'string' &&
            String((window as unknown as Record<string, unknown>).__SWB_PLM_3D_ASSET_BASE__).trim().length > 0
              ? undefined
              : '/workbench-assets/occt/'
          } onClose={onClose} />
      </Suspense>
    );
  }
  return <PdfOrImage file={file} onClose={onClose} />;
}
