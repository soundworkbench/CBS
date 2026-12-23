import type { Database } from '@nocobase/database';
import {
  parseAndNormalizeRefDes,
  type DraftBomRowCreateInput,
  type DraftBomRowRecord,
  type DraftBomRowReorderInput,
  type DraftBomRowUpdateInput,
} from '../../shared/draft-ebom/index';
import type { WorkbenchActor } from '../auth-helpers';
import { DraftEbomServiceError } from './errors';
import {
  assertDraftBomEditable,
  assertNoCyclesAndDepth,
  assertNoPiiInFields,
  assertNotSapLiveBomMutation,
  CreateDraftBomRowSchema,
  mapDraftBomRow,
  ReorderDraftBomRowsSchema,
  toPlain,
  UpdateDraftBomRowSchema,
} from './draft-ebom-schemas';
import {
  assertCasAffectedOne,
  buildTxOpts,
  bumpHeaderLockVersionCas,
  findHeaderOrThrow,
  findRowsForDraftBom,
  getDraftBomRowsModel,
  runInTransaction,
} from './draft-ebom-tx';

function buildParentMap(existing: Record<string, any>[]): Map<number, number | null> {
  return new Map<number, number | null>(
    existing.map((r) => [
      Number(r.id),
      r.parent_row_id !== null && r.parent_row_id !== undefined ? Number(r.parent_row_id) : null,
    ]),
  );
}

export async function createDraftBomRow(
  db: Database,
  draftBomId: number,
  input: DraftBomRowCreateInput | Record<string, unknown>,
  _actor: WorkbenchActor,
): Promise<DraftBomRowRecord> {
  assertNotSapLiveBomMutation(input as Record<string, unknown>);
  const parsed = CreateDraftBomRowSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_DRAFT_ROW_INPUT', 400, '草稿 BOM 行参数校验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  assertNoPiiInFields({ notes: data.notes });

  return runInTransaction(db, async (tx) => {
    // P0-1: Lock aggregate root header + existing rows FOR UPDATE
    const header = await findHeaderOrThrow(db, draftBomId, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const existing = await findRowsForDraftBom(db, Number(header.id), {
      transaction: tx,
      forUpdate: true,
    });

    const parentRowId = data.parentRowId ?? null;
    if (parentRowId !== null) {
      const parentMap = buildParentMap(existing);
      if (!parentMap.has(parentRowId)) {
        throw new DraftEbomServiceError(
          'PARENT_ROW_NOT_FOUND',
          404,
          `父行 #${parentRowId} 不存在于草稿 BOM ${header.draft_code}`,
          { parentRowId },
        );
      }
      parentMap.set(-1, parentRowId);
      assertNoCyclesAndDepth(parentMap);
    }

    const nextSortOrder =
      data.sortOrder ??
      existing.reduce((max, r) => Math.max(max, Number(r.sort_order ?? 0)), 0) + 10;
    const itemNo = data.itemNo || String((existing.length + 1) * 10).padStart(4, '0');
    const refParsed = parseAndNormalizeRefDes(data.refDes ?? '', data.qty);

    // P0-2: Atomic CAS bump on header lock_version (rejects stale expectedLockVersion or concurrent freeze)
    await bumpHeaderLockVersionCas(db, header, tx, data.expectedLockVersion);

    const created = await getDraftBomRowsModel(db).create(
      {
        draft_bom_id: Number(header.id),
        parent_row_id: parentRowId,
        sort_order: nextSortOrder,
        item_no: itemNo,
        sap_code: data.sapCode?.trim() || null,
        temp_part_code: data.tempPartCode?.trim() || null,
        part_name: data.partName,
        spec: data.spec ?? '',
        qty: data.qty,
        unit: data.unit ?? '件',
        ref_des: refParsed.normalized,
        category: data.category ?? '器件',
        notes: data.notes ?? '',
        lock_version: 1,
      },
      buildTxOpts(tx),
    );

    return mapDraftBomRow(toPlain(created));
  });
}

export async function updateDraftBomRow(
  db: Database,
  draftBomId: number,
  rowId: number,
  input: DraftBomRowUpdateInput | Record<string, unknown>,
  _actor: WorkbenchActor,
): Promise<DraftBomRowRecord> {
  assertNotSapLiveBomMutation(input as Record<string, unknown>);
  const parsed = UpdateDraftBomRowSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_DRAFT_ROW_INPUT', 400, '更新草稿 BOM 行参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  assertNoPiiInFields({ notes: data.notes });

  return runInTransaction(db, async (tx) => {
    // P0-1: Serialize concurrent hierarchy mutations & freeze via FOR UPDATE on header + rows
    const header = await findHeaderOrThrow(db, draftBomId, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const existing = await findRowsForDraftBom(db, Number(header.id), {
      transaction: tx,
      forUpdate: true,
    });
    const target = existing.find((r) => Number(r.id) === rowId);
    if (!target) {
      throw new DraftEbomServiceError('DRAFT_ROW_NOT_FOUND', 404, `草稿 BOM 行 #${rowId} 不存在`, {
        draftBomId,
        rowId,
      });
    }

    const currentRowLock = Number(target.lock_version ?? 1);
    if (
      data.expectedRowLockVersion !== undefined &&
      data.expectedRowLockVersion !== currentRowLock
    ) {
      throw new DraftEbomServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `草稿 BOM 行 #${rowId} 已被其他工程师修改，请刷新后重试`,
        { rowId, expected: data.expectedRowLockVersion, actual: currentRowLock },
      );
    }

    if (data.parentRowId !== undefined) {
      const parentMap = buildParentMap(existing);
      parentMap.set(rowId, data.parentRowId ?? null);
      assertNoCyclesAndDepth(parentMap);
    }

    const nextQty = data.qty ?? Number(target.qty ?? 1);
    const nextRawRefDes = data.refDes !== undefined ? data.refDes : String(target.ref_des ?? '');
    const refParsed = parseAndNormalizeRefDes(nextRawRefDes, nextQty);

    const patch: Record<string, unknown> = { lock_version: currentRowLock + 1 };
    if (data.parentRowId !== undefined) patch.parent_row_id = data.parentRowId;
    if (data.itemNo !== undefined) patch.item_no = data.itemNo;
    if (data.sapCode !== undefined) patch.sap_code = data.sapCode?.trim() || null;
    if (data.tempPartCode !== undefined) patch.temp_part_code = data.tempPartCode?.trim() || null;
    if (data.partName !== undefined) patch.part_name = data.partName;
    if (data.spec !== undefined) patch.spec = data.spec;
    if (data.qty !== undefined) patch.qty = data.qty;
    if (data.unit !== undefined) patch.unit = data.unit;
    if (data.refDes !== undefined || data.qty !== undefined) patch.ref_des = refParsed.normalized;
    if (data.category !== undefined) patch.category = data.category;
    if (data.notes !== undefined) patch.notes = data.notes;
    if (data.sortOrder !== undefined) patch.sort_order = data.sortOrder;

    // P0-2: Atomic CAS on both aggregate header lock_version AND row lock_version
    await bumpHeaderLockVersionCas(db, header, tx, data.expectedLockVersion);

    const rowModel = getDraftBomRowsModel(db);
    const rowUpdateRes = await rowModel.update(patch, {
      where: {
        id: rowId,
        draft_bom_id: Number(header.id),
        lock_version: currentRowLock,
      },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(rowUpdateRes, `草稿 BOM 行 #${rowId}`, currentRowLock);

    const refreshed = await rowModel.findOne({
      where: { id: rowId, draft_bom_id: Number(header.id) },
      ...buildTxOpts(tx),
    });
    return mapDraftBomRow(toPlain(refreshed));
  });
}

export async function deleteDraftBomRow(
  db: Database,
  draftBomId: number,
  rowId: number,
  options: { cascade?: boolean; expectedLockVersion?: number } = {},
): Promise<{ deletedIds: number[] }> {
  return runInTransaction(db, async (tx) => {
    const header = await findHeaderOrThrow(db, draftBomId, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const existing = await findRowsForDraftBom(db, Number(header.id), {
      transaction: tx,
      forUpdate: true,
    });
    if (!existing.some((r) => Number(r.id) === rowId)) {
      throw new DraftEbomServiceError('DRAFT_ROW_NOT_FOUND', 404, `草稿 BOM 行 #${rowId} 不存在`, {
        draftBomId,
        rowId,
      });
    }

    const childrenByParent = new Map<number, number[]>();
    for (const r of existing) {
      if (r.parent_row_id !== null && r.parent_row_id !== undefined) {
        const pid = Number(r.parent_row_id);
        const arr = childrenByParent.get(pid) ?? [];
        arr.push(Number(r.id));
        childrenByParent.set(pid, arr);
      }
    }

    const directChildren = childrenByParent.get(rowId) ?? [];
    if (directChildren.length > 0 && !options.cascade) {
      throw new DraftEbomServiceError(
        'DRAFT_BOM_ROW_HAS_CHILDREN',
        409,
        `行 #${rowId} 下存在 ${directChildren.length} 条子级物料，请先移除子项或启用级联删除`,
        { rowId, childCount: directChildren.length },
      );
    }

    const toDelete: number[] = [];
    const queue: number[] = [rowId];
    const seen = new Set<number>();
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      toDelete.push(cur);
      for (const childId of childrenByParent.get(cur) ?? []) {
        queue.push(childId);
      }
    }

    await bumpHeaderLockVersionCas(db, header, tx, options.expectedLockVersion);

    const rowModel = getDraftBomRowsModel(db);
    const txOpts = buildTxOpts(tx);
    for (const delId of toDelete) {
      await rowModel.destroy({
        where: { id: delId, draft_bom_id: Number(header.id) },
        ...txOpts,
      });
    }

    return { deletedIds: toDelete };
  });
}

export async function reorderDraftBomRows(
  db: Database,
  draftBomId: number,
  input: DraftBomRowReorderInput | Record<string, unknown>,
  _actor: WorkbenchActor,
): Promise<DraftBomRowRecord[]> {
  const parsed = ReorderDraftBomRowsSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_REORDER_INPUT', 400, '草稿 BOM 行排序参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }

  return runInTransaction(db, async (tx) => {
    const header = await findHeaderOrThrow(db, draftBomId, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const existing = await findRowsForDraftBom(db, Number(header.id), {
      transaction: tx,
      forUpdate: true,
    });
    const existingById = new Map<number, Record<string, any>>(
      existing.map((r) => [Number(r.id), r]),
    );
    const parentMap = buildParentMap(existing);

    for (const item of parsed.data.items) {
      if (!parentMap.has(item.rowId)) {
        throw new DraftEbomServiceError(
          'DRAFT_ROW_NOT_FOUND',
          404,
          `排序目标行 #${item.rowId} 不属于当前草稿 BOM`,
          { rowId: item.rowId },
        );
      }
      if (item.parentRowId !== undefined) {
        parentMap.set(item.rowId, item.parentRowId ?? null);
      }
    }

    assertNoCyclesAndDepth(parentMap);
    await bumpHeaderLockVersionCas(db, header, tx, parsed.data.expectedLockVersion);

    const rowModel = getDraftBomRowsModel(db);
    const txOpts = buildTxOpts(tx);
    for (const item of parsed.data.items) {
      const currentRow = existingById.get(item.rowId)!;
      const currentRowLock = Number(currentRow.lock_version ?? 1);
      const patch: Record<string, unknown> = {
        sort_order: item.sortOrder,
        lock_version: currentRowLock + 1,
      };
      if (item.parentRowId !== undefined) patch.parent_row_id = item.parentRowId;
      if (item.itemNo !== undefined) patch.item_no = item.itemNo;
      const updateRes = await rowModel.update(patch, {
        where: {
          id: item.rowId,
          draft_bom_id: Number(header.id),
          lock_version: currentRowLock,
        },
        ...txOpts,
      });
      assertCasAffectedOne(updateRes, `草稿 BOM 行 #${item.rowId}`, currentRowLock);
    }

    const refreshed = await findRowsForDraftBom(db, Number(header.id), { transaction: tx });
    return refreshed.map(mapDraftBomRow);
  });
}
