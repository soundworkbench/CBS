import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  FIRMWARE_KINDS,
  HW_FW_COMPAT_STATUSES,
  type FirmwareKind,
  type FirmwareReleaseRecord,
  type HwFwCompatListFilter,
  type HwFwCompatListResponse,
  type HwFwCompatRecord,
  type HwFwCompatStatus,
  type ProductSoftwareBomResponse,
} from '../../shared/firmware-bom/index';
import { isPostgresDb } from '../sap-plm-service';
import {
  assertCasAffectedOne,
  assertFirmwareAuthenticated,
  buildLockTxOpts,
  buildTxOpts,
  FirmwareBomError,
  isUniqueConstraintError,
  runInTransaction,
  toIsoString,
  toPlain,
  writeFirmwareAudit,
  type FirmwareBomActor,
} from './errors';
import { getFirmwareReleaseById } from './firmware-service';
import {
  aggregateProductSoftwareBom,
  assertNonEmptyProductSapCode,
  loadFirmwareMap,
  loadPlmPartsMap,
  validateCompatPartsAgainstMaster,
} from './product-software-bom-query';

const HwFwCompatUpsertSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  product_sap_code: z
    .string()
    .trim()
    .min(1, '整机 FERT 料号不能为空')
    .max(80, '整机料号不能超过 80 字符'),
  hw_board_sap_code: z
    .string()
    .trim()
    .min(1, 'PCBA 板卡 HALB 料号不能为空')
    .max(80, '板卡料号不能超过 80 字符'),
  hw_rev: z.string().trim().min(1, '硬件版本 (Rev) 不能为空').max(64, '硬件版本不能超过 64 字符'),
  firmware_release_id: z.coerce.number().int().positive('固件归档 ID 必须为正整数'),
  compat_status: z.enum(HW_FW_COMPAT_STATUSES),
  min_bootloader_ver: z.string().trim().max(64).nullable().optional(),
  test_report_ref: z.string().trim().max(160).nullable().optional(),
  notes: z.string().max(2000).optional().default(''),
  expected_lock_version: z.coerce.number().int().positive().optional(),
});

const HwFwCompatDeleteSchema = z.object({
  id: z.coerce.number().int().positive('配套记录 ID 必须为正整数'),
  expected_lock_version: z.coerce.number().int().positive('删除软硬配套必须提供 expected_lock_version'),
});

export function getHwFwCompatModel(db: Database) {
  const col = db.getCollection('rd_plm_hw_fw_compat');
  if (!col?.model) {
    throw new FirmwareBomError('COLLECTION_MISSING', 500, '数据表 rd_plm_hw_fw_compat 尚未注册');
  }
  return col.model;
}

export function mapHwFwCompatRow(
  raw: unknown,
  firmwareMap?: Map<number, FirmwareReleaseRecord>,
): HwFwCompatRecord {
  const p = toPlain(raw);
  const statusRaw = String(p.compat_status ?? 'verified');
  const compatStatus: HwFwCompatStatus = (HW_FW_COMPAT_STATUSES as readonly string[]).includes(
    statusRaw,
  )
    ? (statusRaw as HwFwCompatStatus)
    : 'verified';
  const fwId = Number(p.firmware_release_id);
  const linkedFw = firmwareMap?.get(fwId) ?? null;
  const kindRaw = String(p.firmware_kind ?? linkedFw?.firmware_kind ?? 'mcu');
  const firmwareKind: FirmwareKind = (FIRMWARE_KINDS as readonly string[]).includes(kindRaw)
    ? (kindRaw as FirmwareKind)
    : 'mcu';

  return {
    id: Number(p.id),
    product_sap_code: String(p.product_sap_code ?? ''),
    hw_board_sap_code: String(p.hw_board_sap_code ?? ''),
    hw_rev: String(p.hw_rev ?? ''),
    firmware_release_id: fwId,
    firmware_kind: firmwareKind,
    compat_status: compatStatus,
    min_bootloader_ver: p.min_bootloader_ver ? String(p.min_bootloader_ver) : null,
    test_report_ref: p.test_report_ref ? String(p.test_report_ref) : null,
    notes: String(p.notes ?? ''),
    lock_version: Number(p.lock_version ?? 1),
    created_by_name: String(p.created_by_name ?? '研发工程师'),
    created_at: toIsoString(p.created_at ?? p.createdAt),
    updated_at: toIsoString(p.updated_at ?? p.updatedAt),
    ...(firmwareMap ? { firmware: linkedFw } : {}),
  };
}

export async function listHwFwCompat(
  db: Database,
  filter: HwFwCompatListFilter = {},
): Promise<HwFwCompatListResponse> {
  const model = getHwFwCompatModel(db);
  const rawRows = await model.findAll({
    order: [
      ['product_sap_code', 'ASC'],
      ['hw_board_sap_code', 'ASC'],
      ['hw_rev', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  const fwIds = rawRows.map((r) => Number(toPlain(r).firmware_release_id));
  const fwMap = await loadFirmwareMap(db, undefined, fwIds);

  const all = rawRows.map((r) => mapHwFwCompatRow(r, fwMap));
  const productSet = new Set<string>();
  for (const row of all) {
    if (row.product_sap_code) productSet.add(row.product_sap_code);
  }

  const productFilter = (filter.product_sap_code ?? '').trim().toLowerCase();
  const boardFilter = (filter.hw_board_sap_code ?? '').trim().toLowerCase();
  const revFilter = (filter.hw_rev ?? '').trim().toLowerCase();
  const statusFilter =
    filter.compat_status && filter.compat_status !== 'ALL' ? filter.compat_status : null;
  const fwIdFilter =
    filter.firmware_release_id !== undefined && Number.isFinite(filter.firmware_release_id)
      ? Number(filter.firmware_release_id)
      : null;

  const filtered = all.filter((row) => {
    if (productFilter && row.product_sap_code.toLowerCase() !== productFilter) return false;
    if (boardFilter && row.hw_board_sap_code.toLowerCase() !== boardFilter) return false;
    if (revFilter && row.hw_rev.toLowerCase() !== revFilter) return false;
    if (statusFilter && row.compat_status !== statusFilter) return false;
    if (fwIdFilter !== null && row.firmware_release_id !== fwIdFilter) return false;
    return true;
  });

  return {
    rows: filtered,
    total: filtered.length,
    productSapCodes: Array.from(productSet).sort(),
  };
}

/**
 * Acquires a PostgreSQL transaction-scoped advisory lock per
 * `(product_sap_code, hw_board_sap_code, hw_rev, firmware_kind)` slot so concurrent
 * `default_ship` promotions under READ COMMITTED serialize cleanly without dual-default races.
 */
async function acquireDefaultShipAdvisoryLock(
  db: Database,
  slot: {
    product_sap_code: string;
    hw_board_sap_code: string;
    hw_rev: string;
    firmware_kind: string;
  },
  tx: unknown,
): Promise<void> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return;
  }
  const slotKey = `${slot.product_sap_code}::${slot.hw_board_sap_code}::${slot.hw_rev}::${slot.firmware_kind}`;
  await db.sequelize.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', {
    bind: ['rd_plm_hw_fw_default_ship', slotKey],
    ...buildTxOpts(tx),
  });
}

async function demoteCompetingDefaultShip(
  db: Database,
  params: {
    product_sap_code: string;
    hw_board_sap_code: string;
    hw_rev: string;
    firmware_kind: string;
    excludeCompatId?: number;
  },
  actor: FirmwareBomActor,
  tx: unknown,
): Promise<number[]> {
  await acquireDefaultShipAdvisoryLock(db, params, tx);

  const compatModel = getHwFwCompatModel(db);
  const existingDefaults = await compatModel.findAll({
    where: {
      product_sap_code: params.product_sap_code,
      hw_board_sap_code: params.hw_board_sap_code,
      hw_rev: params.hw_rev,
      compat_status: 'default_ship',
    },
    ...buildLockTxOpts(tx),
  });

  if (existingDefaults.length === 0) return [];
  const fwIds = existingDefaults.map((r) => Number(toPlain(r).firmware_release_id));
  const fwMap = await loadFirmwareMap(db, tx, fwIds);
  const demotedIds: number[] = [];
  const nowIso = new Date().toISOString();

  for (const rawRow of existingDefaults) {
    const row = mapHwFwCompatRow(rawRow, fwMap);
    if (params.excludeCompatId !== undefined && row.id === params.excludeCompatId) continue;
    const rowKind = row.firmware?.firmware_kind ?? row.firmware_kind;
    if (rowKind !== params.firmware_kind) continue;

    const res = await compatModel.update(
      {
        compat_status: 'verified',
        lock_version: row.lock_version + 1,
        updated_at: nowIso,
      },
      {
        where: {
          id: row.id,
          lock_version: row.lock_version,
          compat_status: 'default_ship',
        },
        ...buildTxOpts(tx),
      },
    );
    assertCasAffectedOne(
      res,
      `配套记录 #${row.id} (${row.hw_board_sap_code} ${row.hw_rev})`,
      row.lock_version,
    );
    demotedIds.push(row.id);

    await writeFirmwareAudit(
      db,
      {
        firmware_release_id: row.firmware_release_id,
        compat_id: row.id,
        action: 'compat_demote_default_ship',
        actor,
        detail_json: {
          product_sap_code: row.product_sap_code,
          hw_board_sap_code: row.hw_board_sap_code,
          hw_rev: row.hw_rev,
          firmware_kind: params.firmware_kind,
          from_status: 'default_ship',
          to_status: 'verified',
        },
      },
      tx,
    );
  }

  return demotedIds;
}

export async function upsertHwFwCompat(
  db: Database,
  rawInput: unknown,
  actor: FirmwareBomActor,
): Promise<HwFwCompatRecord> {
  assertFirmwareAuthenticated(actor);
  const parsed = HwFwCompatUpsertSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new FirmwareBomError(
      'INVALID_COMPAT_INPUT',
      400,
      `软硬配套矩阵参数校验失败：${first?.message ?? '参数格式无效'}`,
      { issues: parsed.error.issues.slice(0, 6) },
    );
  }

  const input = parsed.data;
  const minBootloader = input.min_bootloader_ver?.trim() || null;
  const testReportRef = input.test_report_ref?.trim() || null;

  try {
    return await runInTransaction(db, async (tx) => {
      const compatModel = getHwFwCompatModel(db);
      await validateCompatPartsAgainstMaster(
        db,
        {
          product_sap_code: input.product_sap_code,
          hw_board_sap_code: input.hw_board_sap_code,
          compat_status: input.compat_status,
        },
        tx,
      );

      const firmware = await getFirmwareReleaseById(db, input.firmware_release_id, {
        transaction: tx,
        forUpdate: true,
      });

      if (input.compat_status === 'default_ship' && firmware.lifecycle_state !== 'released') {
        throw new FirmwareBomError(
          'FIRMWARE_NOT_RELEASED',
          409,
          `固件 ${firmware.firmware_code}@${firmware.version} 当前为「${firmware.lifecycle_state}」，未发布受控前严禁设为出厂默认 (default_ship)`,
          { firmware_release_id: firmware.id, lifecycle_state: firmware.lifecycle_state },
        );
      }

      const tupleWhere = {
        product_sap_code: input.product_sap_code,
        hw_board_sap_code: input.hw_board_sap_code,
        hw_rev: input.hw_rev,
        firmware_release_id: input.firmware_release_id,
      };

      let targetExisting: HwFwCompatRecord | null = null;
      if (input.id !== undefined) {
        const foundById = await compatModel.findOne({
          where: { id: input.id },
          ...buildLockTxOpts(tx),
        });
        if (!foundById) {
          throw new FirmwareBomError('COMPAT_NOT_FOUND', 404, `未找到软硬配套记录 #${input.id}`, {
            id: input.id,
          });
        }
        targetExisting = mapHwFwCompatRow(foundById);

        const dupTuple = await compatModel.findOne({
          where: tupleWhere,
          ...buildLockTxOpts(tx),
        });
        if (dupTuple && Number(toPlain(dupTuple).id) !== targetExisting.id) {
          throw new FirmwareBomError(
            'COMPAT_TUPLE_DUPLICATE',
            409,
            '相同整机料号、板卡版本与固件的配套组合已存在',
          );
        }
      } else {
        const foundByTuple = await compatModel.findOne({
          where: tupleWhere,
          ...buildLockTxOpts(tx),
        });
        if (foundByTuple) {
          targetExisting = mapHwFwCompatRow(foundByTuple);
        }
      }

      if (targetExisting) {
        if (input.expected_lock_version === undefined) {
          throw new FirmwareBomError(
            'EXPECTED_LOCK_VERSION_REQUIRED',
            400,
            `更新已有软硬配套记录 #${targetExisting.id} 必须提供 expected_lock_version 以防并发覆盖`,
            { id: targetExisting.id, current_lock_version: targetExisting.lock_version },
          );
        }
        if (input.expected_lock_version !== targetExisting.lock_version) {
          throw new FirmwareBomError(
            'OPTIMISTIC_LOCK_CONFLICT',
            409,
            `软硬配套记录 #${targetExisting.id} 乐观锁冲突（期望 v${input.expected_lock_version}，当前 v${targetExisting.lock_version}）`,
            { expected: input.expected_lock_version, actual: targetExisting.lock_version },
          );
        }
      }

      let demotedIds: number[] = [];
      if (input.compat_status === 'default_ship') {
        demotedIds = await demoteCompetingDefaultShip(
          db,
          {
            product_sap_code: input.product_sap_code,
            hw_board_sap_code: input.hw_board_sap_code,
            hw_rev: input.hw_rev,
            firmware_kind: firmware.firmware_kind,
            excludeCompatId: targetExisting?.id,
          },
          actor,
          tx,
        );
      }

      const nowIso = new Date().toISOString();
      if (!targetExisting) {
        const created = await compatModel.create(
          {
            ...tupleWhere,
            firmware_kind: firmware.firmware_kind,
            compat_status: input.compat_status,
            min_bootloader_ver: minBootloader,
            test_report_ref: testReportRef,
            notes: input.notes ?? '',
            lock_version: 1,
            created_by_name: actor.name,
            created_at: nowIso,
            updated_at: nowIso,
          },
          buildTxOpts(tx),
        );
        const mapped = mapHwFwCompatRow(created);
        mapped.firmware = firmware;
        await writeFirmwareAudit(
          db,
          {
            firmware_release_id: firmware.id,
            compat_id: mapped.id,
            action: 'compat_create',
            actor,
            detail_json: {
              ...tupleWhere,
              firmware_kind: firmware.firmware_kind,
              compat_status: mapped.compat_status,
              demoted_default_ids: demotedIds,
            },
          },
          tx,
        );
        return mapped;
      }

      const res = await compatModel.update(
        {
          ...tupleWhere,
          firmware_kind: firmware.firmware_kind,
          compat_status: input.compat_status,
          min_bootloader_ver: minBootloader,
          test_report_ref: testReportRef,
          notes: input.notes ?? '',
          lock_version: targetExisting.lock_version + 1,
          updated_at: nowIso,
        },
        {
          where: { id: targetExisting.id, lock_version: targetExisting.lock_version },
          ...buildTxOpts(tx),
        },
      );
      assertCasAffectedOne(res, `软硬配套记录 #${targetExisting.id}`, targetExisting.lock_version);

      const reloaded = await compatModel.findOne({
        where: { id: targetExisting.id },
        ...buildTxOpts(tx),
      });
      const mapped = mapHwFwCompatRow(reloaded);
      mapped.firmware = firmware;
      await writeFirmwareAudit(
        db,
        {
          firmware_release_id: firmware.id,
          compat_id: mapped.id,
          action: 'compat_update',
          actor,
          detail_json: {
            ...tupleWhere,
            firmware_kind: firmware.firmware_kind,
            from_status: targetExisting.compat_status,
            to_status: mapped.compat_status,
            demoted_default_ids: demotedIds,
            lock_version: mapped.lock_version,
          },
        },
        tx,
      );
      return mapped;
    });
  } catch (err) {
    if (err instanceof FirmwareBomError) throw err;
    if (isUniqueConstraintError(err)) {
      throw new FirmwareBomError(
        'COMPAT_TUPLE_DUPLICATE',
        409,
        '相同整机料号、板卡版本与固件的配套组合或出厂默认槽位冲突',
      );
    }
    throw err;
  }
}

export async function deleteHwFwCompat(
  db: Database,
  rawInput: unknown,
  actor: FirmwareBomActor,
): Promise<{ deletedId: number }> {
  assertFirmwareAuthenticated(actor);
  const parsed = HwFwCompatDeleteSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new FirmwareBomError(
      'INVALID_COMPAT_DELETE_INPUT',
      400,
      `删除软硬配套参数无效：${first?.message ?? '参数格式错误'}`,
    );
  }

  const { id, expected_lock_version } = parsed.data;
  return runInTransaction(db, async (tx) => {
    const compatModel = getHwFwCompatModel(db);
    const found = await compatModel.findOne({
      where: { id },
      ...buildLockTxOpts(tx),
    });
    if (!found) {
      throw new FirmwareBomError('COMPAT_NOT_FOUND', 404, `未找到软硬配套记录 #${id}`, { id });
    }
    const existing = mapHwFwCompatRow(found);

    if (expected_lock_version !== existing.lock_version) {
      throw new FirmwareBomError(
        'OPTIMISTIC_LOCK_CONFLICT',
        409,
        `软硬配套记录 #${id} 乐观锁冲突（期望 v${expected_lock_version}，当前 v${existing.lock_version}）`,
        { expected: expected_lock_version, actual: existing.lock_version },
      );
    }

    const removed = await compatModel.destroy({
      where: { id: existing.id, lock_version: existing.lock_version },
      ...buildTxOpts(tx),
    });
    assertCasAffectedOne(removed, `软硬配套记录 #${existing.id}`, existing.lock_version);

    await writeFirmwareAudit(
      db,
      {
        firmware_release_id: existing.firmware_release_id,
        compat_id: existing.id,
        action: 'compat_delete',
        actor,
        detail_json: {
          product_sap_code: existing.product_sap_code,
          hw_board_sap_code: existing.hw_board_sap_code,
          hw_rev: existing.hw_rev,
          compat_status: existing.compat_status,
        },
      },
      tx,
    );

    return { deletedId: existing.id };
  });
}

export async function getProductSoftwareBom(
  db: Database,
  productSapCode: string,
): Promise<ProductSoftwareBomResponse> {
  const trimmedCode = assertNonEmptyProductSapCode(productSapCode);
  const compatModel = getHwFwCompatModel(db);
  const rawCompats = await compatModel.findAll({
    where: { product_sap_code: trimmedCode },
    order: [
      ['hw_board_sap_code', 'ASC'],
      ['hw_rev', 'ASC'],
      ['id', 'ASC'],
    ],
  });

  const compatRows = rawCompats.map((r) => mapHwFwCompatRow(r));
  const fwIds = compatRows.map((r) => r.firmware_release_id);
  const boardCodes = compatRows.map((r) => r.hw_board_sap_code);
  const [fwMap, partsRes] = await Promise.all([
    loadFirmwareMap(db, undefined, fwIds),
    loadPlmPartsMap(db, [trimmedCode, ...boardCodes]),
  ]);

  return aggregateProductSoftwareBom(trimmedCode, compatRows, fwMap, partsRes.map);
}
