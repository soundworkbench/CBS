import type { Database } from '@nocobase/database';
import type {
  PlmAvlSupplier,
  PlmCadBomImportAnalyzedRow,
  PlmCadBomImportResponse,
  PlmCadBomImportRowInput,
  PlmCadBridgeExportFormat,
  PlmCadBridgeExportResponse,
  PlmPartLifecycle,
  PlmReuseLevel,
} from '../../shared/plm/index';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { getBom } from './bom-service';
import {
  loadPartsBySapCodes,
  parseJsonArray,
  PlmServiceError,
  toPlain,
} from './common';
import { CadBomImportSchema, escapeCsvFormulaCell } from './p2p3-common';

// ==================== P3-E: CAD Integration Bridge ====================

export async function exportCadBridgeLibrary(
  db: Database,
  options: { format: PlmCadBridgeExportFormat; q?: string; limit?: number },
  nowMs = Date.now(),
): Promise<PlmCadBridgeExportResponse> {
  const format = options.format;
  const q = (options.q ?? '').trim();
  const limit = Math.min(2000, Math.max(1, Math.floor(options.limit ?? 500)));

  let rawParts: Record<string, any>[] = [];
  if (isPostgresDb(db)) {
    const params: unknown[] = [];
    let whereSql = '';
    if (q) {
      params.push(`%${q}%`);
      whereSql = `WHERE sap_code ILIKE $1 OR name ILIKE $1 OR COALESCE(spec, '') ILIKE $1`;
    }
    params.push(limit);
    rawParts = await runPgSelect(
      db,
      `SELECT sap_code, name, rev, product_type, product_group, spec, unit, base_unit, lifecycle, reuse_grade, avl_json
       FROM rd_plm_parts
       ${whereSql}
       ORDER BY sap_code ASC
       LIMIT $${params.length}`,
      params,
    );
  } else {
    const all = (await db.getCollection('rd_plm_parts')!.model.findAll()).map(toPlain);
    const qLower = q.toLowerCase();
    rawParts = all
      .filter((p) => {
        if (!qLower) return true;
        return (
          String(p.sap_code ?? '').toLowerCase().includes(qLower) ||
          String(p.name ?? '').toLowerCase().includes(qLower) ||
          String(p.spec ?? '').toLowerCase().includes(qLower)
        );
      })
      .sort((a, b) => String(a.sap_code ?? '').localeCompare(String(b.sap_code ?? '')))
      .slice(0, limit);
  }

  const generatedAt = new Date(nowMs).toISOString();
  const dateTag = generatedAt.slice(0, 10);

  if (format === 'solidworks_props') {
    const payload = {
      schema: 'soundworkbench.solidworks.custom_properties.v1',
      generatedAt,
      count: rawParts.length,
      properties: rawParts.map((p) => ({
        PartNumber: String(p.sap_code),
        Description: String(p.name),
        Revision: String(p.rev ?? 'A.1'),
        MaterialType: String(p.product_type ?? ''),
        MaterialGroup: String(p.product_group ?? ''),
        Specification: String(p.spec ?? ''),
        Unit: String(p.base_unit || p.unit || 'EA'),
        Lifecycle: String(p.lifecycle ?? 'WIP'),
        ReuseGrade: String(p.reuse_grade ?? '专用件'),
      })),
    };
    return {
      format,
      fileName: `swb-solidworks-props-${dateTag}.json`,
      mimeType: 'application/json; charset=utf-8',
      rowCount: rawParts.length,
      generatedAt,
      content: JSON.stringify(payload, null, 2),
    };
  }

  // Formula-injection safe CSV for OrCAD CIS & Altium DbLib
  const headers =
    format === 'orcad_cis'
      ? [
          'Part Number',
          'Part Type',
          'Description',
          'Value/Spec',
          'Revision',
          'Lifecycle',
          'Reuse Grade',
          'Primary Vendor',
          'MPN',
          'Base Unit',
        ]
      : [
          'Library Ref',
          'SAP_PartNumber',
          'Description',
          'Comment',
          'Material_Type',
          'Material_Group',
          'Revision',
          'Lifecycle_Status',
          'Supplier 1',
          'Supplier Part Number 1',
        ];

  const lines: string[] = [headers.map(escapeCsvFormulaCell).join(',')];
  for (const p of rawParts) {
    const avl = parseJsonArray<PlmAvlSupplier>(p.avl_json);
    const primaryAvl = avl.find((a) => a.status === 'approved') ?? avl[0];
    const rowCols =
      format === 'orcad_cis'
        ? [
            p.sap_code,
            p.product_group || p.product_type || '',
            p.name,
            p.spec || '',
            p.rev || 'A.1',
            p.lifecycle || 'WIP',
            p.reuse_grade || '专用件',
            primaryAvl?.vendor || '',
            primaryAvl?.mpn || '',
            p.base_unit || p.unit || 'EA',
          ]
        : [
            p.product_group || 'SWB_COMP',
            p.sap_code,
            p.name,
            p.spec || '',
            p.product_type || '',
            p.product_group || '',
            p.rev || 'A.1',
            p.lifecycle || 'WIP',
            primaryAvl?.vendor || '',
            primaryAvl?.mpn || '',
          ];
    lines.push(rowCols.map(escapeCsvFormulaCell).join(','));
  }

  return {
    format,
    fileName:
      format === 'orcad_cis'
        ? `swb-orcad-cis-${dateTag}.csv`
        : `swb-altium-dblib-${dateTag}.csv`,
    mimeType: 'text/csv; charset=utf-8',
    rowCount: rawParts.length,
    generatedAt,
    content: lines.join('\n'),
  };
}

function parseCadBomCsvText(csvText: string): PlmCadBomImportRowInput[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const rows: PlmCadBomImportRowInput[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const cols: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (ch === '"' && inQuotes) {
        if (line[j + 1] === '"') {
          cur += '"';
          j++;
        } else {
          inQuotes = false;
        }
      } else if (ch === '"' && !inQuotes && cur.length === 0) {
        inQuotes = true;
      } else if (ch === ',' && !inQuotes) {
        cols.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    if (cols.length === 0 || !cols[0]) continue;
    // Skip header line
    if (
      i === 0 &&
      /^(sap|sapcode|sap_code|part|material|料号)/i.test(cols[0].replace(/\s+/g, ''))
    ) {
      continue;
    }
    const sapCode = cols[0];
    const name = cols[1] || '';
    const qtyNum = Number.parseFloat(cols[2] || '1');
    const qty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
    const unit = cols[3] || 'EA';
    const designator = cols[4] || undefined;
    rows.push({ sapCode, name, qty, unit, designator });
  }
  return rows;
}

export async function importCadBom(
  db: Database,
  input: unknown,
): Promise<PlmCadBomImportResponse> {
  const parsed = CadBomImportSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlmServiceError('INVALID_CAD_BOM_IMPORT', 400, 'CAD BOM 导入参数校验失败', {
      issues: parsed.error.issues.slice(0, 8),
    });
  }
  const { tool, parentMaterial, rows: explicitRows, csvText } = parsed.data;
  const parsedRows =
    explicitRows && explicitRows.length > 0
      ? explicitRows
      : csvText
        ? parseCadBomCsvText(csvText)
        : [];

  if (parsedRows.length === 0) {
    throw new PlmServiceError('EMPTY_CAD_BOM', 400, '导入的 CAD BOM 明细为空，请提供 rows 或 CSV 文本');
  }
  if (parsedRows.length > 2000) {
    throw new PlmServiceError(
      'CAD_BOM_TOO_MANY_ROWS',
      400,
      `导入的 CAD BOM 明细行数（${parsedRows.length}）超过单次 2,000 行上限，请拆分后导入`,
      { maxRows: 2000, actualRows: parsedRows.length },
    );
  }

  const partsMap = await loadPartsBySapCodes(
    db,
    parsedRows.map((r) => r.sapCode),
  );

  // Load current direct children of parentMaterial EBOM if available
  const currentChildrenMap = new Map<string, { qty: number; unit: string; name: string }>();
  try {
    const currentBom = await getBom(db, parentMaterial, { maxDepth: 1 });
    for (const r of currentBom.rows) {
      if (r.lvl === 1) {
        const prev = currentChildrenMap.get(r.sap);
        currentChildrenMap.set(r.sap, {
          qty: (prev?.qty ?? 0) + r.qty,
          unit: r.unit,
          name: r.part?.name ?? r.sap,
        });
      }
    }
  } catch {
    // Parent BOM doesn't exist yet -> compare against empty BOM
  }

  const seenImportSaps = new Set<string>();
  const analyzed: PlmCadBomImportAnalyzedRow[] = [];
  let matchedCount = 0;
  let unmatchedCount = 0;
  let addedCount = 0;
  let qtyChangedCount = 0;

  parsedRows.forEach((row, idx) => {
    seenImportSaps.add(row.sapCode);
    const sapPart = partsMap.get(row.sapCode) ?? null;
    const currentBomRow = currentChildrenMap.get(row.sapCode) ?? null;
    const matchedInSap = Boolean(sapPart);

    let bomDiff: PlmCadBomImportAnalyzedRow['bomDiff'];
    let detail: string;

    if (!matchedInSap) {
      unmatchedCount++;
      bomDiff = 'unmatched_sap';
      detail = 'SAP 全库未命中该料号，请先发起「新料查重申请」';
    } else {
      matchedCount++;
      if (!currentBomRow) {
        addedCount++;
        bomDiff = 'added';
        detail = `已命中 SAP（${sapPart!.lifecycle}），相对当前 EBOM 为新增子件`;
      } else if (Number(currentBomRow.qty) !== Number(row.qty)) {
        qtyChangedCount++;
        bomDiff = 'qty_changed';
        detail = `用量差异：当前 EBOM ${currentBomRow.qty} → CAD 导入 ${row.qty}`;
      } else {
        bomDiff = 'matched';
        detail = '与当前受控 EBOM 一致';
      }
    }

    analyzed.push({
      lineNo: idx + 1,
      sapCode: row.sapCode,
      inputName: row.name?.trim() || sapPart?.name || row.sapCode,
      sapName: sapPart?.name ?? null,
      sapLifecycle: sapPart?.lifecycle ?? null,
      qty: row.qty,
      unit: row.unit?.trim() || sapPart?.unit || 'EA',
      designator: row.designator,
      matchedInSap,
      bomDiff,
      currentBomQty: currentBomRow ? currentBomRow.qty : null,
      detail,
    });
  });

  const removedFromCurrentBom: PlmCadBomImportResponse['removedFromCurrentBom'] = [];
  for (const [sapCode, info] of currentChildrenMap.entries()) {
    if (!seenImportSaps.has(sapCode)) {
      removedFromCurrentBom.push({
        sapCode,
        name: info.name,
        currentBomQty: info.qty,
        unit: info.unit,
      });
    }
  }

  return {
    tool,
    parentMaterial,
    totalRows: analyzed.length,
    matchedCount,
    unmatchedCount,
    addedCount,
    qtyChangedCount,
    removedFromCurrentBom,
    rows: analyzed,
  };
}
