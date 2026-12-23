import type { Database } from '@nocobase/database';
import {
  parseAndNormalizeRefDes,
  type DraftBomCsvImportInput,
  type DraftBomCsvImportResult,
  type DraftBomCsvPreviewRow,
  type DraftBomRowRecord,
} from '../../shared/draft-ebom/index';
import type { WorkbenchActor } from '../auth-helpers';
import { parseDraftBomCsv, type ParsedCsvDraftRow } from './csv-utils';
import { DraftEbomServiceError } from './errors';
import {
  assertDraftBomEditable,
  assertNoCyclesAndDepth,
  assertNoPiiInFields,
  assertNotSapLiveBomMutation,
  ImportCsvSchema,
  mapDraftBomRow,
  toPlain,
} from './draft-ebom-schemas';
import {
  buildTxOpts,
  bumpHeaderLockVersionCas,
  findHeaderOrThrow,
  findRowsForDraftBom,
  getDraftBomRowsModel,
  runInTransaction,
} from './draft-ebom-tx';

interface SapPartMatchInfo {
  sapCode: string;
  name: string;
  reuseGrade: string | null;
}

async function loadExistingSapPartsMap(
  db: Database,
  sapCodes: string[],
  tx?: unknown,
): Promise<Map<string, SapPartMatchInfo>> {
  const map = new Map<string, SapPartMatchInfo>();
  const unique = Array.from(new Set(sapCodes.filter(Boolean)));
  if (unique.length === 0) return map;

  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol) return map;

  const allParts = await partsCol.model.findAll({
    where: { sap_code: unique },
    ...buildTxOpts(tx),
  });
  for (const raw of allParts) {
    const p = toPlain(raw);
    const sap = String(p.sap_code ?? '').trim();
    if (!sap) continue;
    map.set(sap, {
      sapCode: sap,
      name: String(p.name ?? sap),
      reuseGrade: p.reuse_grade ? String(p.reuse_grade) : null,
    });
  }
  return map;
}

interface PlannedCsvImport {
  previewRows: DraftBomCsvPreviewRow[];
}

/**
 * Unified CSV import planner shared identically by `dryRun` and `apply` (fixes P1-2):
 * 1. Enforces frozen/editable check in BOTH modes;
 * 2. Validates `defaultParentRowId` belongs to the target draft BOM in BOTH modes;
 * 3. Consumes each `existingRowId` at most once (prevents duplicate SAP parts overwriting each other);
 * 4. Builds a complete virtual parent graph & runs `assertNoCyclesAndDepth` + `CSV_PARENT_ITEM_NOT_FOUND`
 *    in BOTH `dryRun` and `apply`.
 */
function planCsvImportAgainstSnapshot(params: {
  draftCode: string;
  parsedRows: ParsedCsvDraftRow[];
  existingRows: DraftBomRowRecord[];
  sapPartMap: Map<string, SapPartMatchInfo>;
  replaceExisting: boolean;
  defaultParentRowId: number | null;
}): PlannedCsvImport {
  const { draftCode, parsedRows, existingRows, sapPartMap, replaceExisting, defaultParentRowId } =
    params;

  if (defaultParentRowId !== null) {
    if (replaceExisting || !existingRows.some((r) => r.id === defaultParentRowId)) {
      throw new DraftEbomServiceError(
        'PARENT_ROW_NOT_FOUND',
        404,
        `默认父行 #${defaultParentRowId} 不存在于草稿 BOM ${draftCode}`,
        { defaultParentRowId },
      );
    }
  }

  // Group existing rows by match keys; each existing row may be matched AT MOST ONCE
  const byItemNo = new Map<string, DraftBomRowRecord[]>();
  const bySap = new Map<string, DraftBomRowRecord[]>();
  const byTemp = new Map<string, DraftBomRowRecord[]>();
  const push = (map: Map<string, DraftBomRowRecord[]>, key: string, r: DraftBomRowRecord) => {
    const arr = map.get(key) ?? [];
    arr.push(r);
    map.set(key, arr);
  };
  for (const r of existingRows) {
    push(byItemNo, r.itemNo, r);
    if (r.sapCode) push(bySap, r.sapCode, r);
    if (r.tempPartCode) push(byTemp, r.tempPartCode, r);
  }

  const consumedExistingIds = new Set<number>();
  const pickUnconsumed = (list?: DraftBomRowRecord[]): DraftBomRowRecord | null => {
    if (!list) return null;
    for (const candidate of list) {
      if (!consumedExistingIds.has(candidate.id)) {
        consumedExistingIds.add(candidate.id);
        return candidate;
      }
    }
    return null;
  };

  const previewRows: DraftBomCsvPreviewRow[] = parsedRows.map((row) => {
    assertNoPiiInFields({ notes: row.notes });

    const matchedPart = row.sapCode ? (sapPartMap.get(row.sapCode) ?? null) : null;
    const effectiveName =
      row.partName || matchedPart?.name || row.sapCode || row.tempPartCode || '未命名物料';
    const refParsed = parseAndNormalizeRefDes(row.refDes, row.qty);

    const existing = replaceExisting
      ? null
      : (pickUnconsumed(byItemNo.get(row.itemNo)) ??
        (row.sapCode ? pickUnconsumed(bySap.get(row.sapCode)) : null) ??
        (row.tempPartCode ? pickUnconsumed(byTemp.get(row.tempPartCode)) : null));

    const resolvedSapCode = matchedPart ? matchedPart.sapCode : null;
    const resolvedTempPartCode = matchedPart
      ? row.tempPartCode
      : row.tempPartCode || row.sapCode || null;

    let diffAction: 'add' | 'update' | 'unchanged' = 'add';
    if (existing) {
      const same =
        existing.sapCode === resolvedSapCode &&
        existing.tempPartCode === resolvedTempPartCode &&
        existing.partName === effectiveName &&
        existing.spec === row.spec &&
        Math.abs(existing.qty - row.qty) < 1e-6 &&
        existing.unit === row.unit &&
        existing.refDes === refParsed.normalized &&
        existing.category === row.category &&
        existing.notes === row.notes;
      diffAction = same ? 'unchanged' : 'update';
    }

    return {
      lineNo: row.lineNo,
      itemNo: row.itemNo,
      parentItemNo: row.parentItemNo,
      sapCode: resolvedSapCode,
      tempPartCode: resolvedTempPartCode,
      partName: effectiveName,
      spec: row.spec,
      qty: row.qty,
      unit: row.unit,
      refDes: refParsed.normalized,
      refDesCount: refParsed.count,
      refDesWarning: refParsed.warning,
      category: row.category,
      notes: row.notes,
      matchStatus: matchedPart ? 'matched_sap' : 'new_unregistered',
      matchedPartName: matchedPart?.name ?? null,
      matchedReuseGrade: matchedPart?.reuseGrade ?? null,
      diffAction,
      existingRowId: existing?.id ?? null,
      formulaSanitized: row.formulaSanitized,
    };
  });

  // Virtual hierarchy validation (identical for dryRun and apply!)
  const virtualParentMap = new Map<number, number | null>();
  const itemNoToVirtualId = new Map<string, number>();

  if (!replaceExisting) {
    for (const r of existingRows) {
      virtualParentMap.set(r.id, r.parentRowId);
      itemNoToVirtualId.set(r.itemNo, r.id);
    }
  }

  let nextSyntheticId = -1;
  const rowVirtualIds: number[] = [];
  for (const item of previewRows) {
    const vid = item.existingRowId !== null ? item.existingRowId : nextSyntheticId--;
    rowVirtualIds.push(vid);
    itemNoToVirtualId.set(item.itemNo, vid);
    if (!virtualParentMap.has(vid)) {
      virtualParentMap.set(vid, defaultParentRowId);
    }
  }

  for (let i = 0; i < previewRows.length; i++) {
    const item = previewRows[i]!;
    const vid = rowVirtualIds[i]!;
    if (item.parentItemNo) {
      const resolvedParentVid = itemNoToVirtualId.get(item.parentItemNo);
      if (resolvedParentVid === undefined) {
        throw new DraftEbomServiceError(
          'CSV_PARENT_ITEM_NOT_FOUND',
          400,
          `第 ${item.lineNo} 行指定的父项序号 "${item.parentItemNo}" 未找到`,
          { lineNo: item.lineNo, parentItemNo: item.parentItemNo },
        );
      }
      virtualParentMap.set(vid, resolvedParentVid);
    }
  }

  assertNoCyclesAndDepth(virtualParentMap);
  return { previewRows };
}

function buildImportResult(
  draftBomId: number,
  dryRun: boolean,
  applied: boolean,
  previewRows: DraftBomCsvPreviewRow[],
  savedRows?: DraftBomRowRecord[],
): DraftBomCsvImportResult {
  return {
    draftBomId,
    dryRun,
    applied,
    totalParsed: previewRows.length,
    matchedSapCount: previewRows.filter((r) => r.matchStatus === 'matched_sap').length,
    newPartCount: previewRows.filter((r) => r.matchStatus === 'new_unregistered').length,
    addedCount: previewRows.filter((r) => r.diffAction === 'add').length,
    updatedCount: previewRows.filter((r) => r.diffAction === 'update').length,
    unchangedCount: previewRows.filter((r) => r.diffAction === 'unchanged').length,
    refDesWarningCount: previewRows.filter((r) => Boolean(r.refDesWarning)).length,
    formulaSanitizedCount: previewRows.filter((r) => r.formulaSanitized).length,
    rows: previewRows,
    ...(savedRows ? { savedRows } : {}),
  };
}

export async function importCsvToDraftBom(
  db: Database,
  input: DraftBomCsvImportInput | Record<string, unknown>,
  _actor: WorkbenchActor,
): Promise<DraftBomCsvImportResult> {
  assertNotSapLiveBomMutation(input as Record<string, unknown>);
  const parsed = ImportCsvSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_CSV_IMPORT_INPUT', 400, 'CSV 导入参数校验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }

  const {
    draftBomId,
    csvText,
    dryRun = true,
    replaceExisting = false,
    defaultParentRowId = null,
    expectedLockVersion,
  } = parsed.data;

  const parsedRows = parseDraftBomCsv(csvText);
  const candidateSaps = parsedRows.map((r) => r.sapCode ?? '').filter(Boolean);

  if (dryRun) {
    const header = await findHeaderOrThrow(db, draftBomId);
    // P1-2: Enforce identical frozen check in dryRun and apply
    assertDraftBomEditable(header);
    const [existingRaw, sapPartMap] = await Promise.all([
      findRowsForDraftBom(db, Number(header.id)),
      loadExistingSapPartsMap(db, candidateSaps),
    ]);
    const existingRows = existingRaw.map(mapDraftBomRow);
    const { previewRows } = planCsvImportAgainstSnapshot({
      draftCode: String(header.draft_code),
      parsedRows,
      existingRows,
      sapPartMap,
      replaceExisting,
      defaultParentRowId,
    });
    return buildImportResult(Number(header.id), true, false, previewRows);
  }

  // P0-1 & P1-2: Execute read -> plan -> validate -> write -> CAS bump atomically inside ONE FOR UPDATE transaction
  return runInTransaction(db, async (tx) => {
    const header = await findHeaderOrThrow(db, draftBomId, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const existingRaw = await findRowsForDraftBom(db, Number(header.id), {
      transaction: tx,
      forUpdate: true,
    });
    const existingRows = existingRaw.map(mapDraftBomRow);
    const sapPartMap = await loadExistingSapPartsMap(db, candidateSaps, tx);

    const { previewRows } = planCsvImportAgainstSnapshot({
      draftCode: String(header.draft_code),
      parsedRows,
      existingRows,
      sapPartMap,
      replaceExisting,
      defaultParentRowId,
    });

    // P0-2: Atomic CAS bump on header before applying row writes
    await bumpHeaderLockVersionCas(db, header, tx, expectedLockVersion);

    const rowModel = getDraftBomRowsModel(db);
    const txOpts = buildTxOpts(tx);

    if (replaceExisting) {
      await rowModel.destroy({ where: { draft_bom_id: Number(header.id) }, ...txOpts });
    }

    const itemNoToRowId = new Map<string, number>();
    if (!replaceExisting) {
      for (const r of existingRows) {
        itemNoToRowId.set(r.itemNo, r.id);
      }
    }

    const existingById = new Map<number, DraftBomRowRecord>(existingRows.map((r) => [r.id, r]));
    const appliedIds: Array<{ preview: DraftBomCsvPreviewRow; rowId: number }> = [];
    let sortCursor = replaceExisting
      ? 0
      : existingRows.reduce((m, r) => Math.max(m, r.sortOrder), 0);

    for (const item of previewRows) {
      if (item.existingRowId !== null && !replaceExisting) {
        if (item.diffAction === 'update') {
          const prevRow = existingById.get(item.existingRowId);
          await rowModel.update(
            {
              sap_code: item.sapCode,
              temp_part_code: item.tempPartCode,
              part_name: item.partName,
              spec: item.spec,
              qty: item.qty,
              unit: item.unit,
              ref_des: item.refDes,
              category: item.category,
              notes: item.notes,
              lock_version: (prevRow?.lockVersion ?? 1) + 1,
            },
            { where: { id: item.existingRowId, draft_bom_id: Number(header.id) }, ...txOpts },
          );
        }
        itemNoToRowId.set(item.itemNo, item.existingRowId);
        appliedIds.push({ preview: item, rowId: item.existingRowId });
      } else {
        sortCursor += 10;
        const created = await rowModel.create(
          {
            draft_bom_id: Number(header.id),
            parent_row_id: defaultParentRowId,
            sort_order: sortCursor,
            item_no: item.itemNo,
            sap_code: item.sapCode,
            temp_part_code: item.tempPartCode,
            part_name: item.partName,
            spec: item.spec,
            qty: item.qty,
            unit: item.unit,
            ref_des: item.refDes,
            category: item.category,
            notes: item.notes,
            lock_version: 1,
          },
          txOpts,
        );
        const createdId = Number(toPlain(created).id);
        itemNoToRowId.set(item.itemNo, createdId);
        appliedIds.push({ preview: item, rowId: createdId });
      }
    }

    // Wire parentItemNo -> real parent_row_id and re-assert cycle-free final graph
    const allCurrent = await findRowsForDraftBom(db, Number(header.id), { transaction: tx });
    const parentMap = new Map<number, number | null>(
      allCurrent.map((r) => [
        Number(r.id),
        r.parent_row_id !== null && r.parent_row_id !== undefined ? Number(r.parent_row_id) : null,
      ]),
    );

    const parentUpdates: Array<{ rowId: number; parentRowId: number | null }> = [];
    for (const { preview, rowId } of appliedIds) {
      if (preview.parentItemNo) {
        const resolvedParent = itemNoToRowId.get(preview.parentItemNo);
        if (resolvedParent === undefined) {
          throw new DraftEbomServiceError(
            'CSV_PARENT_ITEM_NOT_FOUND',
            400,
            `第 ${preview.lineNo} 行指定的父项序号 "${preview.parentItemNo}" 未找到`,
            { lineNo: preview.lineNo, parentItemNo: preview.parentItemNo },
          );
        }
        parentMap.set(rowId, resolvedParent);
        parentUpdates.push({ rowId, parentRowId: resolvedParent });
      }
    }

    assertNoCyclesAndDepth(parentMap);

    for (const upd of parentUpdates) {
      await rowModel.update(
        { parent_row_id: upd.parentRowId },
        { where: { id: upd.rowId, draft_bom_id: Number(header.id) }, ...txOpts },
      );
    }

    const finalRaw = await findRowsForDraftBom(db, Number(header.id), { transaction: tx });
    const savedRows = finalRaw.map(mapDraftBomRow);
    return buildImportResult(Number(header.id), false, true, previewRows, savedRows);
  });
}
