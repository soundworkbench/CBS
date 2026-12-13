import {
  MAX_REFDES_INPUT_LENGTH,
  type DraftBomRowCategory,
} from '../../shared/draft-ebom/index';
import { DraftEbomServiceError } from './errors';

export const MAX_CSV_IMPORT_ROWS = 2000;
const LEADING_FORMULA_TRIGGER_RE = /^[=+\-@\t\r]/;
const MULTILINE_FORMULA_TRIGGER_RE = /([\r\n])([ \t]*[=+\-@])/g;

export interface ParsedCsvDraftRow {
  lineNo: number;
  itemNo: string;
  parentItemNo: string | null;
  sapCode: string | null;
  tempPartCode: string | null;
  partName: string;
  spec: string;
  qty: number;
  unit: string;
  refDes: string;
  category: DraftBomRowCategory;
  notes: string;
  formulaSanitized: boolean;
}

/**
 * Neutralize spreadsheet formula injection payloads (=, +, -, @, \t, \r)
 * BEFORE trimming so leading \t / \r payloads cannot bypass detection,
 * and also neutralize formula triggers on embedded lines inside quoted cells.
 */
export function sanitizeCsvImportCell(raw: string): { value: string; sanitized: boolean } {
  const withoutBom = raw.replace(/^\uFEFF/, '');
  if (!withoutBom) return { value: '', sanitized: false };

  let sanitized = false;
  let value = withoutBom;

  // Check leading trigger BEFORE any .trim() (fixes P1-5 bypass via leading \t / \r)
  if (LEADING_FORMULA_TRIGGER_RE.test(value)) {
    value = `'${value}`;
    sanitized = true;
  }

  // Neutralize formula triggers on subsequent lines inside multi-line quoted cells
  MULTILINE_FORMULA_TRIGGER_RE.lastIndex = 0;
  if (MULTILINE_FORMULA_TRIGGER_RE.test(value)) {
    MULTILINE_FORMULA_TRIGGER_RE.lastIndex = 0;
    value = value.replace(MULTILINE_FORMULA_TRIGGER_RE, "$1'$2");
    sanitized = true;
  }

  if (sanitized) {
    // Preserve leading quote + neutralized payload; only strip trailing spaces
    return { value: value.replace(/[ ]+$/g, ''), sanitized: true };
  }

  const trimmed = value.trim();
  if (!trimmed) return { value: '', sanitized: false };
  // Re-check after space trimming in case leading spaces preceded =/+/-/@
  if (LEADING_FORMULA_TRIGGER_RE.test(trimmed)) {
    return { value: `'${trimmed}`, sanitized: true };
  }
  return { value: trimmed, sanitized: false };
}

export function normalizeDraftCategory(raw: string): DraftBomRowCategory {
  const v = raw.trim().toLowerCase();
  if (!v) return '器件';
  if (v.includes('结构') || v === 'me' || v.includes('机械') || v.includes('struct')) {
    return '结构';
  }
  if (v.includes('pcba') || v.includes('pcb') || v.includes('板卡') || v.includes('半成品')) {
    return 'PCBA';
  }
  if (v.includes('辅料') || v.includes('包材') || v.includes('耗材') || v.includes('aux')) {
    return '辅料';
  }
  return '器件';
}

/**
 * RFC4180 CSV line splitter supporting quoted fields with embedded commas, newlines, and "" escapes.
 */
export function splitCsvRecords(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const records: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur);
      if (row.some((cell) => cell.trim().length > 0)) {
        records.push(row);
      }
      row = [];
      cur = '';
    } else {
      cur += ch;
    }
  }
  row.push(cur);
  if (row.some((cell) => cell.trim().length > 0)) {
    records.push(row);
  }
  return records;
}

type ColumnKey =
  | 'itemNo'
  | 'parentItemNo'
  | 'sapCode'
  | 'tempPartCode'
  | 'partName'
  | 'spec'
  | 'qty'
  | 'unit'
  | 'refDes'
  | 'category'
  | 'notes';

const HEADER_ALIASES: Record<ColumnKey, RegExp> = {
  itemNo: /^(item|item_?no|line|line_?no|seq|序号|行号|项目号)$/i,
  parentItemNo: /^(parent|parent_?item|parent_?item_?no|parent_?no|父项|父行号|上级序号)$/i,
  sapCode: /^(sap|sap_?code|part_?number|part_?no|material|pn|料号|sap料号|物料编码)$/i,
  tempPartCode: /^(temp|temp_?code|temp_?part_?code|pre_?code|临时料号|预编码)$/i,
  partName: /^(name|part_?name|description|desc|title|物料名称|名称|品名)$/i,
  spec: /^(spec|specification|value|value\/spec|model|规格|规格型号|参数)$/i,
  qty: /^(qty|quantity|count|amount|用量|数量)$/i,
  unit: /^(unit|uom|base_?unit|单位)$/i,
  refDes: /^(ref_?des|designator|reference|ref|位号|电路位号)$/i,
  category: /^(category|cat|type|class|分类|类别|物料分类)$/i,
  notes: /^(notes?|remark|comment|memo|备注|说明)$/i,
};

function detectHeaderMap(firstRow: string[]): Map<ColumnKey, number> | null {
  const map = new Map<ColumnKey, number>();
  for (let i = 0; i < firstRow.length; i++) {
    const key = firstRow[i]!.trim().replace(/\s+/g, '');
    if (!key) continue;
    for (const [colKey, regex] of Object.entries(HEADER_ALIASES) as Array<[ColumnKey, RegExp]>) {
      if (!map.has(colKey) && regex.test(key)) {
        map.set(colKey, i);
        break;
      }
    }
  }
  return map.size >= 2 ? map : null;
}

export function parseDraftBomCsv(csvText: string): ParsedCsvDraftRow[] {
  const records = splitCsvRecords(csvText);
  if (records.length === 0) {
    throw new DraftEbomServiceError('EMPTY_CSV', 400, '导入的 CSV 内容为空，请提供有效的 BOM 明细');
  }

  const headerMap = detectHeaderMap(records[0]!);
  const startIdx = headerMap ? 1 : 0;
  const dataRows = records.slice(startIdx);

  if (dataRows.length === 0) {
    throw new DraftEbomServiceError('EMPTY_CSV', 400, 'CSV 仅包含表头，未检测到可导入的 BOM 明细行');
  }
  if (dataRows.length > MAX_CSV_IMPORT_ROWS) {
    throw new DraftEbomServiceError(
      'CSV_TOO_MANY_ROWS',
      400,
      `单次导入行数(${dataRows.length})超过 ${MAX_CSV_IMPORT_ROWS} 行上限，请拆分后导入`,
      { maxRows: MAX_CSV_IMPORT_ROWS, actualRows: dataRows.length },
    );
  }

  const getCell = (cols: string[], colKey: ColumnKey, fallbackIdx: number): string => {
    if (headerMap) {
      const idx = headerMap.get(colKey);
      return idx !== undefined ? (cols[idx] ?? '') : '';
    }
    return cols[fallbackIdx] ?? '';
  };

  const parsed: ParsedCsvDraftRow[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const cols = dataRows[i]!;
    const lineNo = startIdx + i + 1;
    let formulaSanitized = false;

    const clean = (raw: string): string => {
      const res = sanitizeCsvImportCell(raw);
      if (res.sanitized) formulaSanitized = true;
      return res.value;
    };

    const rawItemNo = headerMap ? getCell(cols, 'itemNo', -1) : '';
    const itemNo = clean(rawItemNo) || String((i + 1) * 10).padStart(4, '0');

    const rawParentItem = headerMap ? getCell(cols, 'parentItemNo', -1) : '';
    const parentItemNo = clean(rawParentItem) || null;

    const rawSap = getCell(cols, 'sapCode', 0);
    const sapCode = clean(rawSap) || null;

    const rawTemp = headerMap ? getCell(cols, 'tempPartCode', -1) : '';
    const tempPartCode = clean(rawTemp) || null;

    const rawName = getCell(cols, 'partName', 1);
    const partName = clean(rawName);

    const rawQty = getCell(cols, 'qty', 2).trim();
    const qtyNum = rawQty === '' ? 1 : Number(rawQty);
    if (!Number.isFinite(qtyNum) || qtyNum === 0 || Math.abs(qtyNum) > 1e9) {
      throw new DraftEbomServiceError(
        'INVALID_CSV_QTY',
        400,
        `第 ${lineNo} 行用量 "${rawQty}" 无效（必须为非零数值，支持正数或负用量副产品）`,
        { lineNo, rawQty },
      );
    }

    const rawUnit = getCell(cols, 'unit', 3);
    const unit = clean(rawUnit) || '件';

    const rawRefDes = getCell(cols, 'refDes', 4);
    if (rawRefDes.length > MAX_REFDES_INPUT_LENGTH) {
      throw new DraftEbomServiceError(
        'CSV_REFDES_TOO_LONG',
        400,
        `第 ${lineNo} 行电路位号长度(${rawRefDes.length})超过单格上限(${MAX_REFDES_INPUT_LENGTH})`,
        { lineNo, maxLength: MAX_REFDES_INPUT_LENGTH, actualLength: rawRefDes.length },
      );
    }
    const refDes = clean(rawRefDes);

    const rawSpec = getCell(cols, 'spec', 5);
    const spec = clean(rawSpec);

    const rawCategory = getCell(cols, 'category', 6);
    const category = normalizeDraftCategory(clean(rawCategory));

    const rawNotes = getCell(cols, 'notes', 7);
    const notes = clean(rawNotes);

    if (!sapCode && !partName && !tempPartCode) {
      throw new DraftEbomServiceError(
        'INVALID_CSV_ROW',
        400,
        `第 ${lineNo} 行缺少料号与物料名称，请补全后重试`,
        { lineNo },
      );
    }

    parsed.push({
      lineNo,
      itemNo,
      parentItemNo,
      sapCode,
      tempPartCode,
      partName,
      spec,
      qty: qtyNum,
      unit,
      refDes,
      category,
      notes,
      formulaSanitized,
    });
  }

  return parsed;
}
