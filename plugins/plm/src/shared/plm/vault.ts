import type { PlmQualityIssue, PlmQualitySeverity, PlmQualityStage } from './quality.js';

// ==================== P2-F: Controlled File Electronic Vault & Watermarked Release Packages ====================

export type PlmVaultLegacyFileCategory =
  | 'cad_3d_native'
  | 'cad_2d'
  | 'bom_sheet'
  | 'doc_other';

export type PlmVaultHardwareFileCategory =
  | 'ecad_sch'
  | 'ecad_pcb'
  | 'ecad_gerber'
  | 'ecad_assembly'
  | 'ecad_fab_spec'
  | 'ecad_archive';

export type PlmVaultActiveFileCategory =
  | 'native_cad'
  | 'step_3d'
  | 'pdf_2d'
  | 'gerber'
  | 'spec'
  | 'cert'
  | 'avl_report'
  | PlmVaultHardwareFileCategory;

export type PlmVaultFileCategory =
  | PlmVaultActiveFileCategory
  | PlmVaultLegacyFileCategory;

export const HARDWARE_VAULT_CATEGORIES: readonly PlmVaultHardwareFileCategory[] = [
  'ecad_sch',
  'ecad_pcb',
  'ecad_gerber',
  'ecad_assembly',
  'ecad_fab_spec',
  'ecad_archive',
] as const;

export const LEGACY_VAULT_CATEGORIES: readonly PlmVaultLegacyFileCategory[] = [
  'cad_3d_native',
  'cad_2d',
  'bom_sheet',
  'doc_other',
] as const;

export type PlmVaultFileLifecycle = 'WIP' | '已发布' | '已作废';

export interface PlmVaultFile {
  id: number;
  fileId: string;
  sapCode: string;
  fileName: string;
  fileCategory: PlmVaultFileCategory;
  standaloneCert?: boolean;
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
  metadata?: ReturnType<typeof parseVaultFileNote>;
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
  drawing?: import('../drawing-pkg/types').DrawingUploadTarget;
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

export type VaultConfidentiality = 'secret' | 'pending_review' | 'internal' | 'public';

export const vaultLevelLabel = { secret: '机密', pending_review: '待核', internal: '内部', public: '公开' };

export function parseVaultFileNote(note: unknown, fileName: string) {
  const text = typeof note === 'string' ? note.trim() : '';
  let fields: Record<string, unknown> = {};
  // Lifecycle changes append a human-readable trail after the imported JSON.
  if (text.startsWith('{')) {
    try {
      fields = JSON.parse(text.replace(/}\s*·[\s\S]*$/, '}'));
    } catch { /* Keep only the classification of malformed imports. */ }
  } else if (note && typeof note === 'object') fields = note as Record<string, unknown>;
  const clean = (value: unknown) => typeof value === 'string'
    && !/[{}]|versionDigest|nodeHash|objectHash|[a-f0-9]{64}/i.test(value) ? value.trim() : '';
  const labels = [fields.confidentiality, fields.securityLevel, text, fileName].join(' ');
  const confidentiality: VaultConfidentiality | null =
    /秘密|绝密|机密|secret|confidential(?!ity)/i.test(labels) ? 'secret'
    : /待核|pending[ _-]?review/i.test(labels) ? 'pending_review'
    : /内部|internal/i.test(labels) ? 'internal'
    : /公开|public/i.test(labels) ? 'public' : null;
  return {
    archivePath: clean(fields.archivePath ?? fields.archive_path),
    confidentiality,
    purpose: clean(fields.purpose),
    source: clean(fields.source),
  };
}
