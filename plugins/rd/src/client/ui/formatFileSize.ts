export function formatFileSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const UNLINKED_PROJECT_RE = /^(?:MEEGLE[-_]UNLINKED|UNLINKED(?:[-_]PROJECT)?|NONE|NULL|N\/A)$/i;
const MEEGLE_ID_RE = /^(?:PRJ[-_])?MEEGLE[-_][A-Z0-9_-]*$/i;
const INTERNAL_SYNC_CODE_RE = /^(?:MEEGLE|FEISHU|BITABLE|UNLINKED|LOCAL)[-_]/i;
const INTERNAL_LEDGER_CODE_RE = /^(?:TASK|ISS|ISSUE|RISK|REQ|DEFECT|PRJ[-_]MEEGLE)[-_][A-Z0-9_-]+$/i;

export function isUnlinkedProjectId(id?: string | null): boolean {
  const v = id?.trim();
  if (!v) return true;
  return UNLINKED_PROJECT_RE.test(v);
}

export function isInternalSyncCode(code?: string | null): boolean {
  const v = code?.trim();
  if (!v) return false;
  return UNLINKED_PROJECT_RE.test(v) || INTERNAL_SYNC_CODE_RE.test(v) || INTERNAL_LEDGER_CODE_RE.test(v);
}

export function formatProjectDisplayName(id?: string | null, name?: string | null): string {
  const cleanName = name?.trim();
  if (cleanName && !isUnlinkedProjectId(cleanName) && !MEEGLE_ID_RE.test(cleanName)) {
    return cleanName;
  }
  const cleanId = id?.trim();
  if (cleanId && !isUnlinkedProjectId(cleanId) && !MEEGLE_ID_RE.test(cleanId)) {
    return cleanId;
  }
  if (
    (cleanId && !isUnlinkedProjectId(cleanId) && MEEGLE_ID_RE.test(cleanId)) ||
    (cleanName && !isUnlinkedProjectId(cleanName) && MEEGLE_ID_RE.test(cleanName))
  ) {
    return '已关联项目';
  }
  return '未关联项目';
}

const MIME_LABEL_MAP: Record<string, string> = {
  'application/pdf': 'PDF',
  'application/msword': 'Word',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/vnd.ms-excel': 'Excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'application/vnd.ms-powerpoint': 'PPT',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPT',
  'text/csv': 'CSV',
  'text/plain': '文本',
  'text/markdown': 'Markdown',
  'text/html': 'HTML',
  'application/json': 'JSON',
  'application/xml': 'XML',
  'text/xml': 'XML',
  'application/zip': '压缩包',
  'application/x-zip-compressed': '压缩包',
  'application/x-rar-compressed': '压缩包',
  'application/vnd.rar': '压缩包',
  'application/x-7z-compressed': '压缩包',
  'application/gzip': '压缩包',
  'image/png': 'PNG',
  'image/jpeg': 'JPG',
  'image/jpg': 'JPG',
  'image/svg+xml': 'SVG',
  'image/webp': 'WebP',
  'image/gif': 'GIF',
  'image/bmp': 'BMP',
  'model/step': 'STEP',
  'application/step': 'STEP',
  'model/iges': 'IGES',
  'image/vnd.dxf': 'DXF',
  'image/vnd.dwg': 'DWG',
};

const EXT_LABEL_MAP: Record<string, string> = {
  pdf: 'PDF',
  doc: 'Word',
  docx: 'Word',
  xls: 'Excel',
  xlsx: 'Excel',
  ppt: 'PPT',
  pptx: 'PPT',
  csv: 'CSV',
  txt: '文本',
  md: 'Markdown',
  json: 'JSON',
  xml: 'XML',
  zip: '压缩包',
  rar: '压缩包',
  '7z': '压缩包',
  gz: '压缩包',
  tar: '压缩包',
  png: 'PNG',
  jpg: 'JPG',
  jpeg: 'JPG',
  svg: 'SVG',
  webp: 'WebP',
  gif: 'GIF',
  step: 'STEP',
  stp: 'STEP',
  iges: 'IGES',
  igs: 'IGES',
  dxf: 'DXF',
  dwg: 'DWG',
  gbr: 'Gerber',
  gerber: 'Gerber',
  stl: 'STL',
  obj: 'OBJ',
  bin: '固件',
  hex: '固件',
};

export function formatMimeLabel(mime?: string | null, fileName?: string | null): string {
  const cleanMime = mime?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleanMime && MIME_LABEL_MAP[cleanMime]) return MIME_LABEL_MAP[cleanMime];
  if (fileName) {
    const ext = fileName.trim().split('.').pop()?.toLowerCase() ?? '';
    if (ext && ext !== fileName.trim().toLowerCase()) {
      if (EXT_LABEL_MAP[ext]) return EXT_LABEL_MAP[ext];
      if (/^[a-z0-9]{1,8}$/.test(ext)) return ext.toUpperCase();
    }
  }
  if (!cleanMime) return '未知类型';
  if (cleanMime.startsWith('image/')) return '图片';
  if (cleanMime.startsWith('video/')) return '视频';
  if (cleanMime.startsWith('audio/')) return '音频';
  if (cleanMime === 'application/octet-stream') return '二进制文件';
  return '文件';
}
