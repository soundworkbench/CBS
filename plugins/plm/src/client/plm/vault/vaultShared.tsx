import { isTerminalEncryptedHeader } from '../../../shared/drawingPreview';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import { formatFileSize } from '../../ui/formatFileSize';
import type {
  PlmReleasePackage,
  PlmVaultActiveFileCategory,
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
  PlmVaultLegacyFileCategory,
} from '../../../shared/plm/index.js';

export const VAULT_CATEGORY_LABELS: Record<PlmVaultActiveFileCategory, string> = {
  native_cad: '原生 CAD',
  step_3d: 'STEP 3D',
  pdf_2d: '工程图 PDF',
  gerber: 'Gerber',
  ecad_sch: '原理图',
  ecad_pcb: 'PCB 版图',
  ecad_gerber: 'Gerber 制板光绘',
  ecad_assembly: '装配与坐标',
  ecad_fab_spec: '制板要求',
  ecad_archive: '硬件工程归档包',
  spec: '规格书',
  cert: '认证报告',
  avl_report: 'AVL 报告',
};

export const LEGACY_VAULT_CATEGORY_LABELS: Record<PlmVaultLegacyFileCategory, string> = {
  cad_3d_native: '原生三维 CAD',
  cad_2d: '二维工程图',
  bom_sheet: 'BOM 清单',
  doc_other: '其他受控文档',
};

export const VAULT_CATEGORIES = Object.keys(VAULT_CATEGORY_LABELS) as PlmVaultActiveFileCategory[];

// Imported file types are display aliases only. Keep upload categories constrained.
export function vaultCategoryLabel(category: string) {
  if (category in LEGACY_VAULT_CATEGORY_LABELS) {
    return LEGACY_VAULT_CATEGORY_LABELS[category as PlmVaultLegacyFileCategory];
  }
  return VAULT_CATEGORY_LABELS[category as PlmVaultActiveFileCategory] ?? category;
}

export function vaultToolLabel(tool?: string) {
  return tool?.trim().toLowerCase() === 'creo' ? 'Creo 三维设计' : tool || '通用文档';
}

export function formatBytes(bytes: number): string {
  return formatFileSize(bytes);
}

export function VaultPreviewMedia({ blobUrl, fileName, image }: { blobUrl: string; fileName: string; image: boolean }) {
  return <div className="plm-vault-preview-frame">
    {image ? <img src={blobUrl} alt={fileName} className="plm-vault-preview-img" />
      : <iframe src={blobUrl} title={fileName} className="plm-vault-preview-pdf" />}
  </div>;
}

export function isPreviewableFile(file: PlmVaultFile): boolean {
  const name = file.fileName.toLowerCase();
  const mime = (file.mimeType || '').toLowerCase();
  return (
    mime.includes('pdf') ||
    mime.startsWith('image/') ||
    /\.(pdf|png|jpg|jpeg|svg|webp)$/i.test(name)
  );
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('文件读取失败'));
        return;
      }
      const commaIdx = reader.result.indexOf(',');
      resolve(commaIdx >= 0 ? reader.result.slice(commaIdx + 1) : reader.result);
    };
    reader.onerror = () => reject(new Error('读取本地文件分片失败'));
    reader.readAsDataURL(blob);
  });
}

export function renderVaultLifecycleBadge(lc: PlmVaultFileLifecycle) {
  return <StatusPill tone={lc === '已发布' ? 'ok' : lc === '已作废' ? 'danger' : 'quiet'}>
    {lc === 'WIP' ? '设计中' : lc}
  </StatusPill>;
}

export function renderPkgStatusBadge(status: PlmReleasePackage['status']) {
  if (status === 'active') {
    return (
      <span className="cs-badge cs-badge--success">
        <i className="cs-dot" />
        生效中
      </span>
    );
  }
  if (status === 'revoked') {
    return (
      <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />
        已吊销
      </span>
    );
  }
  return (
    <span className="cs-badge cs-badge--warning">
      <i className="cs-dot" />
      已过期
    </span>
  );
}

export function encryptedUpload(file: Blob): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(isTerminalEncryptedHeader(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('文件头读取失败'));
    reader.readAsArrayBuffer(file.slice(0, 64));
  });
}

export function templateNumber(note?: string) {
  return /(?:模板编号|文档编号|template(?:_?code|_?no)|doc_no)\s*[:：=]\s*([\w.-]+)/i.exec(note ?? '')?.[1];
}
