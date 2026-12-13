import type { PlmQualityIssue, PlmQualitySeverity, PlmQualityStage } from './quality.js';

// ==================== P2-F: Controlled File Electronic Vault & Watermarked Release Packages ====================

export type PlmVaultFileCategory =
  | 'native_cad'
  | 'step_3d'
  | 'pdf_2d'
  | 'gerber'
  | 'spec'
  | 'cert'
  | 'avl_report';

export type PlmVaultFileLifecycle = 'WIP' | '已发布' | '已作废';

export interface PlmVaultFile {
  id: number;
  fileId: string;
  sapCode: string;
  fileName: string;
  fileCategory: PlmVaultFileCategory;
  cadTool: string;
  version: string;
  docMasterId: string;
  majorRev: string;
  minorIter: number;
  isLatest: boolean;
  supersededByFileId: string | null;
  ecnNo: string | null;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  lifecycle: PlmVaultFileLifecycle;
  uploadedBy: string;
  uploadedByUserId: string | null;
  uploadedAt: string;
  note: string;
}

export interface PlmVaultFilesListResponse {
  total: number;
  totalAll?: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
  items: PlmVaultFile[];
  files?: PlmVaultFile[];
}

export interface PlmVaultHistoryResponse {
  docMasterId: string;
  total: number;
  latestFileId: string | null;
  latestReleasedFileId: string | null;
  items: PlmVaultFile[];
}

export interface PlmVaultUploadInput {
  sapCode: string;
  fileName: string;
  fileCategory: PlmVaultFileCategory;
  cadTool?: string;
  version?: string;
  mimeType?: string;
  contentBase64: string;
  note?: string;
  docMasterId?: string;
  revAction?: 'minor' | 'major';
  ecnNo?: string;
}

export interface PlmVaultUploadInitInput {
  sapCode: string;
  fileName: string;
  fileCategory: PlmVaultFileCategory;
  totalSize: number;
  totalChunks: number;
  cadTool?: string;
  version?: string;
  mimeType?: string;
  note?: string;
  docMasterId?: string;
  revAction?: 'minor' | 'major';
  ecnNo?: string;
}

export interface PlmVaultUploadInitResponse {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
  maxBytes: number;
}

export interface PlmVaultUploadChunkInput {
  uploadId: string;
  chunkIndex: number;
  chunkBase64: string;
}

export interface PlmVaultUploadChunkResponse {
  ok: true;
  uploadId: string;
  chunkIndex: number;
  bytesWritten: number;
}

export interface PlmVaultUploadCompleteInput {
  uploadId: string;
}

export interface PlmVaultReleaseInput {
  fileId: string;
  action: 'release' | 'obsolete';
  note?: string;
  overrideReason?: string;
}

export type PlmReleasePackageStatus = 'active' | 'expired' | 'revoked';

export interface PlmReleasePackageAuditEntry {
  downloadedAt: string;
  byUser: string;
  byUserId: string | null;
  ip: string;
  fileId?: string;
}

export interface PlmReleasePackage {
  id: number;
  pkgNo: string;
  supplierName: string;
  sapCodes: string[];
  fileIds: string[];
  watermarkText: string;
  expiresAt: string;
  downloadCount: number;
  maxDownloads: number;
  status: PlmReleasePackageStatus;
  createdBy: string;
  createdByUserId: string | null;
  createdAt: string;
  auditLog: PlmReleasePackageAuditEntry[];
}

export interface PlmReleasePackagesListResponse {
  total: number;
  items: PlmReleasePackage[];
}

export interface PlmReleasePkgCreateInput {
  supplierName: string;
  fileIds: string[];
  expiresDays?: number;
  maxDownloads?: number;
}

export interface PlmReleasePkgDownloadResponse {
  ok: true;
  pkg: PlmReleasePackage;
  watermarkText: string;
  files: Array<{
    fileId: string;
    sapCode: string;
    fileName: string;
    fileCategory: PlmVaultFileCategory;
    version: string;
    sizeBytes: number;
    sha256: string;
    downloadUrl: string;
  }>;
}

// ==================== 3D CAD Viewer Markup Annotations (rd_plm_file_markups) ====================

export type PlmMarkupCategory = '设计问题' | '尺寸核对' | '装配干涉' | '工艺建议';
export type PlmMarkupStatus = 'open' | 'resolved';

export interface PlmMarkupAnchor {
  x: number;
  y: number;
  z: number;
}

export interface PlmMarkupCamera {
  pos: [number, number, number];
  target: [number, number, number];
}

export interface PlmFileMarkup {
  id: number;
  markupNo: string;
  fileId: string;
  sapCode: string;
  title: string;
  comment: string;
  category: PlmMarkupCategory;
  status: PlmMarkupStatus;
  anchor: PlmMarkupAnchor;
  camera: PlmMarkupCamera;
  linkedIssueNo: string | null;
  authorUserId: string | null;
  authorName: string;
  resolvedByUserId: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlmFileMarkupsListResponse {
  total: number;
  openCount: number;
  resolvedCount: number;
  items: PlmFileMarkup[];
}

export interface PlmFileMarkupCreateInput {
  fileId: string;
  sapCode?: string;
  title: string;
  comment?: string;
  category: PlmMarkupCategory;
  anchor: PlmMarkupAnchor;
  camera: PlmMarkupCamera;
}

export interface PlmFileMarkupUpdateInput {
  markupNo: string;
  status?: PlmMarkupStatus;
  title?: string;
  comment?: string;
  category?: PlmMarkupCategory;
}

export interface PlmFileMarkupToIssueInput {
  markupNo: string;
  severity?: PlmQualitySeverity;
  stage?: PlmQualityStage;
}

export interface PlmFileMarkupToIssueResponse {
  ok: true;
  markup: PlmFileMarkup;
  issue: PlmQualityIssue;
}

export interface PlmFileMarkupDeleteInput {
  markupNo: string;
}
