import type { Database } from '@nocobase/database';
import type {
  DraftBomCreateInput,
  DraftBomDetailResponse,
  DraftBomFreezeInput,
  DraftBomFrozenSnapshot,
  DraftBomListFilter,
  DraftBomListResponse,
  DraftBomRecord,
  DraftBomRowRecord,
  DraftBomUpdateInput,
} from '../../shared/draft-ebom/index';
import type { WorkbenchActor } from '../auth-helpers';
import { DraftEbomServiceError, isUniqueConstraintError } from './errors';
import {
  assertDraftBomEditable,
  assertNoPiiInFields,
  assertNotSapLiveBomMutation,
  buildDraftBomTree,
  CreateDraftBomSchema,
  FreezeDraftBomSchema,
  mapDraftBomHeader,
  mapDraftBomRow,
  toPlain,
  UpdateDraftBomSchema,
} from './draft-ebom-schemas';
import {
  assertCasAffectedOne,
  buildTxOpts,
  findHeaderOrThrow,
  findRowsForDraftBom,
  getDraftBomRowsModel,
  getDraftBomsModel,
  runInTransaction,
} from './draft-ebom-tx';

async function generateDraftCode(db: Database, tx: unknown, nowMs = Date.now()): Promise<string> {
  const year = new Date(nowMs).getUTCFullYear();
  const prefix = `DBOM-${year}-`;
  const model = getDraftBomsModel(db);
  const existing = (await model.findAll(buildTxOpts(tx))).map(toPlain);
  const regex = new RegExp(`^DBOM-${year}-(\\d+)$`);
  let maxSeq = 0;
  for (const row of existing) {
    const m = regex.exec(String(row.draft_code ?? ''));
    if (m?.[1]) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export async function listDraftBoms(
  db: Database,
  filter: DraftBomListFilter = {},
): Promise<DraftBomListResponse> {
  const headerModel = getDraftBomsModel(db);
  const rowModel = getDraftBomRowsModel(db);

  const [rawHeaders, rawRows] = await Promise.all([
    headerModel.findAll({ order: [['id', 'DESC']] }),
    rowModel.findAll({ order: [['sort_order', 'ASC'], ['id', 'ASC']] }),
  ]);

  const rowsByBomId = new Map<number, DraftBomRowRecord[]>();
  for (const r of rawRows) {
    const mapped = mapDraftBomRow(toPlain(r));
    const arr = rowsByBomId.get(mapped.draftBomId) ?? [];
    arr.push(mapped);
    rowsByBomId.set(mapped.draftBomId, arr);
  }

  const q = (filter.q ?? '').trim().toLowerCase();
  const statusFilter = filter.status && filter.status !== 'ALL' ? filter.status : null;
  const projectId = (filter.projectId ?? '').trim();
  const planningModelCode = (filter.planningModelCode ?? '').trim();

  const allMapped = rawHeaders.map((h) => {
    const plain = toPlain(h);
    return mapDraftBomHeader(plain, rowsByBomId.get(Number(plain.id)) ?? []);
  });

  const filtered = allMapped.filter((bom) => {
    if (statusFilter && bom.status !== statusFilter) return false;
    if (projectId && bom.projectId !== projectId) return false;
    if (planningModelCode && bom.planningModelCode !== planningModelCode) return false;
    if (q) {
      const hay = [
        bom.draftCode,
        bom.productName,
        bom.version,
        bom.projectId ?? '',
        bom.planningModelCode ?? '',
        bom.ownerName,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    items: filtered,
    total: filtered.length,
    summary: {
      total: allMapped.length,
      draft: allMapped.filter((b) => b.status === 'draft').length,
      frozen: allMapped.filter((b) => b.status === 'frozen').length,
      promotedToSap: allMapped.filter((b) => b.status === 'promoted_to_sap').length,
    },
  };
}

export async function getDraftBomDetail(
  db: Database,
  idOrCode: number | string,
): Promise<DraftBomDetailResponse> {
  const header = await findHeaderOrThrow(db, idOrCode);
  const rawRows = await findRowsForDraftBom(db, Number(header.id));
  const rows = rawRows.map(mapDraftBomRow);
  const bom = mapDraftBomHeader(header, rows);
  const tree = buildDraftBomTree(rows);

  return {
    bom,
    rows,
    tree,
    summary: {
      totalRows: rows.length,
      newPartCount: rows.filter((r) => r.isNewPart).length,
      sapMatchedCount: rows.filter((r) => !r.isNewPart).length,
      refDesWarningCount: rows.filter((r) => Boolean(r.refDesWarning)).length,
      byProductCount: rows.filter((r) => r.qty < 0).length,
    },
  };
}

export async function createDraftBom(
  db: Database,
  input: DraftBomCreateInput | Record<string, unknown>,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<DraftBomRecord> {
  assertNotSapLiveBomMutation(input as Record<string, unknown>);
  const parsed = CreateDraftBomSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_DRAFT_BOM_INPUT', 400, '草稿 BOM 参数校验失败', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  assertNoPiiInFields({ ownerName: data.ownerName, notes: data.notes });

  return runInTransaction(db, async (tx) => {
    const draftCode = data.draftCode || (await generateDraftCode(db, tx, nowMs));
    const model = getDraftBomsModel(db);
    const txOpts = buildTxOpts(tx);

    const dup = await model.findOne({ where: { draft_code: draftCode }, ...txOpts });
    if (dup) {
      throw new DraftEbomServiceError(
        'DUPLICATE_DRAFT_CODE',
        409,
        `草稿 BOM 编号 ${draftCode} 已存在`,
        { draftCode },
      );
    }

    try {
      const created = await model.create(
        {
          draft_code: draftCode,
          project_id: data.projectId ?? null,
          planning_model_code: data.planningModelCode ?? null,
          product_name: data.productName,
          version: data.version || 'EVT-0.1',
          status: 'draft',
          lock_version: 1,
          created_by_user_id: actor.userId,
          created_by_name: actor.name || '研发工程师',
          owner_name: data.ownerName || actor.name || '研发工程师',
          frozen_at: null,
          frozen_by_name: null,
          frozen_note: null,
          frozen_snapshot_json: null,
          notes: data.notes ?? '',
        },
        txOpts,
      );
      return mapDraftBomHeader(toPlain(created), []);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new DraftEbomServiceError(
          'DUPLICATE_DRAFT_CODE',
          409,
          `草稿 BOM 编号 ${draftCode} 已存在`,
          { draftCode },
        );
      }
      throw err;
    }
  });
}

export async function updateDraftBom(
  db: Database,
  id: number,
  input: DraftBomUpdateInput | Record<string, unknown>,
  _actor: WorkbenchActor,
): Promise<DraftBomRecord> {
  assertNotSapLiveBomMutation(input as Record<string, unknown>);
  const parsed = UpdateDraftBomSchema.safeParse(input);
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_DRAFT_BOM_INPUT', 400, '更新草稿 BOM 参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  assertNoPiiInFields({ ownerName: data.ownerName, notes: data.notes });

  return runInTransaction(db, async (tx) => {
    const header = await findHeaderOrThrow(db, id, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const currentLock = Number(header.lock_version ?? 1);
    if (data.expectedLockVersion !== undefined && data.expectedLockVersion !== currentLock) {
      throw new DraftEbomServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `草稿 BOM ${header.draft_code} 已被其他工程师更新，请刷新后重试`,
        { expected: data.expectedLockVersion, actual: currentLock },
      );
    }

    const patch: Record<string, unknown> = { lock_version: currentLock + 1 };
    if (data.projectId !== undefined) patch.project_id = data.projectId;
    if (data.planningModelCode !== undefined) patch.planning_model_code = data.planningModelCode;
    if (data.productName !== undefined) patch.product_name = data.productName;
    if (data.version !== undefined) patch.version = data.version;
    if (data.ownerName !== undefined) patch.owner_name = data.ownerName;
    if (data.notes !== undefined) patch.notes = data.notes;

    const updateRes = await getDraftBomsModel(db).update(patch, {
      where: {
        id: Number(header.id),
        lock_version: currentLock,
        status: 'draft',
      },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(updateRes, `草稿 BOM ${header.draft_code}`, currentLock);

    const updated = await findHeaderOrThrow(db, id, { transaction: tx });
    const rawRows = await findRowsForDraftBom(db, Number(header.id), { transaction: tx });
    return mapDraftBomHeader(updated, rawRows.map(mapDraftBomRow));
  });
}

export async function deleteDraftBom(
  db: Database,
  id: number,
  options: { expectedLockVersion?: number } = {},
): Promise<{ deletedId: number; deletedRowCount: number }> {
  return runInTransaction(db, async (tx) => {
    const header = await findHeaderOrThrow(db, id, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);
    const currentLock = Number(header.lock_version ?? 1);
    if (
      options.expectedLockVersion !== undefined &&
      options.expectedLockVersion !== currentLock
    ) {
      throw new DraftEbomServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `草稿 BOM ${header.draft_code} 版本已变更，请刷新后再删除`,
        { expected: options.expectedLockVersion, actual: currentLock },
      );
    }

    await findRowsForDraftBom(db, Number(header.id), { transaction: tx, forUpdate: true });
    const txOpts = buildTxOpts(tx);
    const deletedRowCount = await getDraftBomRowsModel(db).destroy({
      where: { draft_bom_id: Number(header.id) },
      ...txOpts,
    });
    const deletedHeaders = await getDraftBomsModel(db).destroy({
      where: { id: Number(header.id), lock_version: currentLock, status: 'draft' },
      ...txOpts,
    });
    assertCasAffectedOne(deletedHeaders, `草稿 BOM ${header.draft_code}`, currentLock);
    return { deletedId: Number(header.id), deletedRowCount };
  });
}

export async function freezeDraftBom(
  db: Database,
  id: number,
  input: DraftBomFreezeInput | Record<string, unknown>,
  actor: WorkbenchActor,
  nowMs = Date.now(),
): Promise<DraftBomRecord> {
  const parsed = FreezeDraftBomSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new DraftEbomServiceError('INVALID_FREEZE_INPUT', 400, '冻结基线参数无效', {
      issues: parsed.error.issues.slice(0, 6),
    });
  }
  const data = parsed.data;
  assertNoPiiInFields({ note: data.note });

  return runInTransaction(db, async (tx) => {
    // P0-1: Acquire FOR UPDATE lock on header + all draft rows so no concurrent row write can slip past freeze
    const header = await findHeaderOrThrow(db, id, { transaction: tx, forUpdate: true });
    assertDraftBomEditable(header);

    const currentLock = Number(header.lock_version ?? 1);
    if (data.expectedLockVersion !== undefined && data.expectedLockVersion !== currentLock) {
      throw new DraftEbomServiceError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `草稿 BOM ${header.draft_code} 版本已变更，请刷新后再冻结`,
        { expected: data.expectedLockVersion, actual: currentLock },
      );
    }

    const rawRows = await findRowsForDraftBom(db, Number(header.id), {
      transaction: tx,
      forUpdate: true,
    });
    const rows = rawRows.map(mapDraftBomRow);

    const snapshotAt = new Date(nowMs).toISOString();
    const version = data.version || String(header.version || 'EVT-0.1');
    const note = data.note || '';
    const snapshot: DraftBomFrozenSnapshot = {
      snapshotAt,
      frozenByName: actor.name || '研发工程师',
      frozenByUserId: actor.userId,
      version,
      note,
      totalRows: rows.length,
      newPartCount: rows.filter((r) => r.isNewPart).length,
      rows: rows.map((r) => ({
        rowId: r.id,
        parentRowId: r.parentRowId,
        sortOrder: r.sortOrder,
        itemNo: r.itemNo,
        sapCode: r.sapCode,
        tempPartCode: r.tempPartCode,
        partName: r.partName,
        spec: r.spec,
        qty: r.qty,
        unit: r.unit,
        refDes: r.refDes,
        category: r.category,
        notes: r.notes,
      })),
    };

    // P0-2: Atomic CAS freeze with WHERE id AND lock_version AND status = 'draft'
    const updateRes = await getDraftBomsModel(db).update(
      {
        status: 'frozen',
        version,
        lock_version: currentLock + 1,
        frozen_at: snapshotAt,
        frozen_by_name: actor.name || '研发工程师',
        frozen_note: note,
        frozen_snapshot_json: snapshot,
      },
      {
        where: {
          id: Number(header.id),
          lock_version: currentLock,
          status: 'draft',
        },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(updateRes, `草稿 BOM ${header.draft_code}`, currentLock);

    const updated = await findHeaderOrThrow(db, id, { transaction: tx });
    return mapDraftBomHeader(updated, rows);
  });
}
