import React from 'react';
import type {
  PlmReleasePackage,
  PlmVaultFile,
  PlmVaultFileCategory,
  PlmVaultFileLifecycle,
} from '../../../shared/plm/index.js';

export const VAULT_CATEGORY_LABELS: Record<PlmVaultFileCategory, string> = {
  native_cad: '原生 CAD',
  step_3d: 'STEP 3D',
  pdf_2d: '工程图 PDF',
  gerber: 'Gerber',
  spec: '规格书',
  cert: '认证报告',
  avl_report: 'AVL 报告',
};

export const VAULT_CATEGORIES = Object.keys(VAULT_CATEGORY_LABELS) as PlmVaultFileCategory[];

// Imported file types are display aliases only. Keep upload categories constrained.
export function vaultCategoryLabel(category: string) {
  if (category === 'cad_3d_native') return '原生三维 CAD';
  return VAULT_CATEGORY_LABELS[category as PlmVaultFileCategory] ?? category;
}

export function vaultToolLabel(tool?: string) {
  return tool?.trim().toLowerCase() === 'creo' ? 'Creo 三维设计' : tool || '通用文档';
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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
  if (lc === '已发布') {
    return (
      <span className="cs-badge cs-badge--success">
        <i className="cs-dot" />
        已发布
      </span>
    );
  }
  if (lc === '已作废') {
    return (
      <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />
        已作废
      </span>
    );
  }
  return (
    <span className="cs-badge cs-badge--warning">
      <i className="cs-dot" />
      设计中
    </span>
  );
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
