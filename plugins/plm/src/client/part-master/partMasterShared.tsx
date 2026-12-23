import React from 'react';
import {
  type BulkEnrichRowInput,
  type PartPreferredGrade,
} from '../../shared/part-master/index.js';

export const BORDER_SUBTLE = '1px solid var(--border)';
export const SURFACE_BASE = 'var(--card)';
export const SURFACE_MUTED = 'var(--muted)';
export const TEXT_PRIMARY = 'var(--foreground)';
export const TEXT_SECONDARY = 'var(--foreground)';
export const TEXT_MUTED = 'var(--muted-foreground)';

export const CARD_STYLE: React.CSSProperties = {
  border: BORDER_SUBTLE,
  borderRadius: 10,
  backgroundColor: SURFACE_BASE,
  padding: 14,
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

export const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  padding: '6px 10px',
  fontSize: 13,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontFamily: 'inherit',
};

export const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  fontSize: 12,
  fontWeight: 500,
  color: TEXT_SECONDARY,
  marginBottom: 4,
};

export const BTN_SECONDARY_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 12px',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  backgroundColor: SURFACE_BASE,
  color: TEXT_PRIMARY,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const BTN_PRIMARY_STYLE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  padding: '6px 14px',
  borderRadius: 8,
  border: BORDER_SUBTLE,
  backgroundColor: TEXT_PRIMARY,
  color: 'var(--primary-foreground)',
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
};

export const PREFERRED_GRADE_DOT_COLOR: Record<PartPreferredGrade, string> = {
  优选: 'var(--cs-success-fg)',
  CBB: 'var(--primary)',
  慎用: 'var(--cs-warning-fg)',
  停产禁选: 'var(--cs-danger-fg)',
};

export function StatusDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden="true"
      data-status-dot="true"
      style={{
        display: 'inline-block',
        width: 6,
        height: 6,
        borderRadius: '50%',
        backgroundColor: color,
        flexShrink: 0,
      }}
    />
  );
}

export function formatDiffValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '（空）';
  if (Array.isArray(val)) {
    if (val.length === 0) return '[]';
    if (typeof val[0] === 'string') return val.join(', ');
    return `${val.length} 条记录`;
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${String(v)}`);
    return entries.length > 0 ? entries.join(' · ') : '（空）';
  }
  return String(val);
}

export function formatAuditTimestamp(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ==================== CSV / TSV Template & Parser ====================

export const BULK_TEMPLATE_COLUMNS = [
  'sap_code',
  'spec',
  'eng_category',
  'mfr_brand',
  'mpn',
  'package_spec',
  'preferred_grade',
  'compliance_tags_json',
  'datasheet_file_id',
  'owner_name',
] as const;

const HEADER_ALIAS_MAP: Record<string, string> = {
  sap_code: 'sap_code',
  sap: 'sap_code',
  'sap料号': 'sap_code',
  'sap 料号': 'sap_code',
  料号: 'sap_code',
  spec: 'spec',
  规格: 'spec',
  规格描述: 'spec',
  规格说明: 'spec',
  eng_category: 'eng_category',
  工程分类: 'eng_category',
  物料工程分类: 'eng_category',
  mfr_brand: 'mfr_brand',
  原厂品牌: 'mfr_brand',
  品牌: 'mfr_brand',
  mfr: 'mfr_brand',
  mpn: 'mpn',
  原厂型号: 'mpn',
  package_spec: 'package_spec',
  封装: 'package_spec',
  封装工艺: 'package_spec',
  '封装/表面工艺': 'package_spec',
  preferred_grade: 'preferred_grade',
  优选等级: 'preferred_grade',
  compliance_tags_json: 'compliance_tags_json',
  compliance_tags: 'compliance_tags_json',
  合规标签: 'compliance_tags_json',
  datasheet_file_id: 'datasheet_file_id',
  规格书id: 'datasheet_file_id',
  规格书文件id: 'datasheet_file_id',
  owner_name: 'owner_name',
  责任人: 'owner_name',
  责任角色: 'owner_name',
};

export function buildPartEnrichTemplateCsv(): string {
  const header = BULK_TEMPLATE_COLUMNS.join(',');
  const example = [
    '7049999899',
    'MEMS 硅麦模组 -40~85℃',
    '传感器模组',
    'Knowles',
    'SPH0645LM4H-B',
    'LGA-6 / 沉金',
    'CBB',
    'RoHS;REACH',
    'FILE-DS-001',
    '硬件工程师',
  ].join(',');
  return `\uFEFF${header}\n${example}\n`;
}

function detectDelimiterOutsideQuotes(text: string): string {
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes) {
      if (ch === '\t') return '\t';
      if (ch === '\n' || ch === '\r') break;
    }
  }
  return ',';
}

function parseDelimitedRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) {
        records.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) {
    records.push(row);
  }
  return records;
}

/**
 * RFC-4180 aware parser for CSV or tab-separated (Excel clipboard) text into
 * `BulkEnrichRowInput[]`. Properly preserves multi-line quoted cells and keeps
 * unknown / SAP-locked header columns verbatim so server dry-run surfaces exact errors.
 */
export function parsePartEnrichCsv(rawText: string): {
  headers: string[];
  rows: BulkEnrichRowInput[];
  parseError: string | null;
} {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { headers: [], rows: [], parseError: '请先上传 CSV 文件或粘贴表格内容' };
  }

  const delimiter = detectDelimiterOutsideQuotes(cleaned);
  const records = parseDelimitedRecords(cleaned, delimiter);
  if (records.length < 2) {
    return { headers: [], rows: [], parseError: '至少需要包含 1 行表头与 1 行物料数据' };
  }

  const rawHeaders = (records[0] ?? []).map((h) => h.trim());
  const mappedHeaders = rawHeaders.map((h) => {
    const key = h.toLowerCase();
    return HEADER_ALIAS_MAP[key] ?? h;
  });

  if (!mappedHeaders.includes('sap_code')) {
    return {
      headers: mappedHeaders,
      rows: [],
      parseError: '表头缺少必填列 sap_code（或「SAP料号」）',
    };
  }

  const rows: BulkEnrichRowInput[] = [];
  for (let idx = 1; idx < records.length; idx++) {
    const cells = records[idx] ?? [];
    const rowObj: BulkEnrichRowInput = {
      sap_code: '',
      rowIndex: idx + 1,
    };
    for (let c = 0; c < mappedHeaders.length; c++) {
      const col = mappedHeaders[c];
      if (!col) continue;
      const cellVal = cells[c] ?? '';
      if (col === 'sap_code') {
        rowObj.sap_code = cellVal.trim();
        continue;
      }
      if (cellVal === '') continue;
      if (col === 'compliance_tags_json') {
        rowObj.compliance_tags_json = cellVal
          .split(/[,，;；|]/)
          .map((t) => t.trim())
          .filter(Boolean);
      } else {
        rowObj[col] = cellVal;
      }
    }
    rows.push(rowObj);
  }

  return { headers: mappedHeaders, rows, parseError: null };
}
