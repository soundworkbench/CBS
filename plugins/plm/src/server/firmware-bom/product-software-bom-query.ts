import type { Database } from '@nocobase/database';
import type {
  FirmwareReleaseRecord,
  HwFwCompatRecord,
  HwFwCompatStatus,
  PlmPartSummary,
  ProductSoftwareBomAlert,
  ProductSoftwareBomBoardGroup,
  ProductSoftwareBomEntry,
  ProductSoftwareBomResponse,
} from '../../shared/firmware-bom/index';
import { buildTxOpts, FirmwareBomError, toPlain } from './errors';
import { getFirmwareReleasesModel, mapFirmwareReleaseRow } from './firmware-service';

const INACTIVE_LIFECYCLES = new Set(['已停用', '已停用/冻结']);
const ALLOWED_PRODUCT_TYPES = new Set(['FERT', '整机']);
const FORBIDDEN_BOARD_TYPES = new Set(['ROH', 'HIBE', 'VERP']);

export function isInactiveOrDeletedPart(part: PlmPartSummary | null | undefined): boolean {
  if (!part) return false;
  if (part.sap_deletion_flag) return true;
  if (part.part_lifecycle && INACTIVE_LIFECYCLES.has(part.part_lifecycle)) return true;
  return false;
}

/**
 * Targeted firmware lookup by IDs (avoids full-table scans while holding FOR UPDATE locks).
 */
export async function loadFirmwareMap(
  db: Database,
  tx?: unknown,
  ids?: readonly number[],
): Promise<Map<number, FirmwareReleaseRecord>> {
  const map = new Map<number, FirmwareReleaseRecord>();
  const fwModel = getFirmwareReleasesModel(db);

  if (ids !== undefined) {
    const uniqueIds = Array.from(
      new Set(ids.filter((id) => Number.isInteger(id) && id > 0)),
    );
    if (uniqueIds.length === 0) return map;
    const rows = await fwModel.findAll({
      where: { id: uniqueIds },
      ...buildTxOpts(tx),
    });
    for (const row of rows) {
      const rec = mapFirmwareReleaseRow(row);
      map.set(rec.id, rec);
    }
    return map;
  }

  const rows = await fwModel.findAll(buildTxOpts(tx));
  for (const row of rows) {
    const rec = mapFirmwareReleaseRow(row);
    map.set(rec.id, rec);
  }
  return map;
}

export async function loadPlmPartsMap(
  db: Database,
  sapCodes: readonly string[],
  tx?: unknown,
): Promise<{ registered: boolean; map: Map<string, PlmPartSummary> }> {
  const partsCol = db.getCollection('rd_plm_parts');
  if (!partsCol?.model) {
    return { registered: false, map: new Map() };
  }

  const uniqueCodes = Array.from(
    new Set(sapCodes.map((c) => String(c ?? '').trim()).filter(Boolean)),
  );
  const map = new Map<string, PlmPartSummary>();
  if (uniqueCodes.length === 0) {
    return { registered: true, map };
  }

  const rows = await partsCol.model.findAll({
    where: { sap_code: uniqueCodes },
    ...buildTxOpts(tx),
  });
  for (const raw of rows) {
    const p = toPlain(raw);
    const sapCode = String(p.sap_code ?? '').trim();
    if (!sapCode) continue;
    map.set(sapCode, {
      sap_code: sapCode,
      part_name: String(p.name ?? ''),
      product_type: p.product_type ? String(p.product_type).trim() : null,
      part_rev: p.rev ? String(p.rev).trim() : null,
      part_lifecycle: p.lifecycle ? String(p.lifecycle).trim() : null,
      sap_deletion_flag: Boolean(p.sap_deletion_flag),
    });
  }
  return { registered: true, map };
}

/**
 * Validates `product_sap_code` & `hw_board_sap_code` against `rd_plm_parts` when the
 * part master collection is registered in the host database.
 */
export async function validateCompatPartsAgainstMaster(
  db: Database,
  params: {
    product_sap_code: string;
    hw_board_sap_code: string;
    compat_status: HwFwCompatStatus;
  },
  tx?: unknown,
): Promise<void> {
  const { registered, map } = await loadPlmPartsMap(
    db,
    [params.product_sap_code, params.hw_board_sap_code],
    tx,
  );
  if (!registered) return;

  const productPart = map.get(params.product_sap_code);
  if (!productPart) {
    throw new FirmwareBomError(
      'PART_NOT_FOUND',
      400,
      `整机料号 ${params.product_sap_code} 在物料主数据 (rd_plm_parts) 中不存在`,
      { field: 'product_sap_code', sap_code: params.product_sap_code },
    );
  }
  if (
    productPart.product_type &&
    !ALLOWED_PRODUCT_TYPES.has(productPart.product_type.toUpperCase()) &&
    !ALLOWED_PRODUCT_TYPES.has(productPart.product_type)
  ) {
    throw new FirmwareBomError(
      'INVALID_PRODUCT_PART_TYPE',
      400,
      `整机料号 ${params.product_sap_code} 的物料类型为「${productPart.product_type}」，仅允许 FERT 整机成品料号`,
      {
        field: 'product_sap_code',
        sap_code: params.product_sap_code,
        product_type: productPart.product_type,
      },
    );
  }

  const boardPart = map.get(params.hw_board_sap_code);
  if (!boardPart) {
    throw new FirmwareBomError(
      'PART_NOT_FOUND',
      400,
      `PCBA 板卡料号 ${params.hw_board_sap_code} 在物料主数据 (rd_plm_parts) 中不存在`,
      { field: 'hw_board_sap_code', sap_code: params.hw_board_sap_code },
    );
  }
  if (
    boardPart.product_type &&
    FORBIDDEN_BOARD_TYPES.has(boardPart.product_type.toUpperCase())
  ) {
    throw new FirmwareBomError(
      'INVALID_BOARD_PART_TYPE',
      400,
      `板卡料号 ${params.hw_board_sap_code} 的物料类型为「${boardPart.product_type}」（原料/包材），不可作为 PCBA 板卡配套`,
      {
        field: 'hw_board_sap_code',
        sap_code: params.hw_board_sap_code,
        product_type: boardPart.product_type,
      },
    );
  }

  if (params.compat_status === 'default_ship') {
    if (isInactiveOrDeletedPart(productPart)) {
      throw new FirmwareBomError(
        'PART_INACTIVE_OR_DELETED',
        409,
        `整机料号 ${params.product_sap_code} 已停用或已被 SAP 冻结删除，严禁设为出厂默认配套`,
        { field: 'product_sap_code', sap_code: params.product_sap_code },
      );
    }
    if (isInactiveOrDeletedPart(boardPart)) {
      throw new FirmwareBomError(
        'PART_INACTIVE_OR_DELETED',
        409,
        `PCBA 板卡料号 ${params.hw_board_sap_code} 已停用或已被 SAP 冻结删除，严禁设为出厂默认配套`,
        { field: 'hw_board_sap_code', sap_code: params.hw_board_sap_code },
      );
    }
  }
}

export function aggregateProductSoftwareBom(
  productSapCode: string,
  compatRows: readonly HwFwCompatRecord[],
  fwMap: Map<number, FirmwareReleaseRecord>,
  partsMap: Map<string, PlmPartSummary> = new Map(),
): ProductSoftwareBomResponse {
  const boardMap = new Map<string, ProductSoftwareBomBoardGroup>();
  const alerts: ProductSoftwareBomAlert[] = [];
  const warnedInactiveBoards = new Set<string>();
  let defaultShipCount = 0;
  let verifiedCount = 0;
  let blockedCount = 0;
  let totalEntries = 0;

  const productPart = partsMap.get(productSapCode) ?? null;
  if (productPart && isInactiveOrDeletedPart(productPart)) {
    alerts.push({
      severity: 'warning',
      code: 'INACTIVE_OR_DELETED_PART',
      compat_id: 0,
      hw_board_sap_code: productSapCode,
      hw_rev: productPart.part_rev ?? '-',
      firmware_release_id: 0,
      firmware_code: productSapCode,
      firmware_version: productPart.part_rev ?? '-',
      firmware_kind: 'mcu',
      message: `主数据告警：整机料号 ${productSapCode}（${productPart.part_name}）当前处于「${productPart.part_lifecycle ?? '已冻结'}」或 SAP 删除冻结状态，请核验是否仍可安排产线烧录`,
    });
  }

  for (const rec of compatRows) {
    const fw = fwMap.get(rec.firmware_release_id);
    if (!fw) continue;

    totalEntries += 1;
    const key = `${rec.hw_board_sap_code}::${rec.hw_rev}`;
    const boardPart = partsMap.get(rec.hw_board_sap_code) ?? null;
    let group = boardMap.get(key);
    if (!group) {
      group = {
        hw_board_sap_code: rec.hw_board_sap_code,
        hw_rev: rec.hw_rev,
        ...(boardPart ? { board_part: boardPart } : {}),
        default_ship_entries: [],
        verified_entries: [],
        blocked_entries: [],
        has_blocked_warning: false,
      };
      boardMap.set(key, group);
    }

    if (boardPart && isInactiveOrDeletedPart(boardPart) && !warnedInactiveBoards.has(key)) {
      warnedInactiveBoards.add(key);
      alerts.push({
        severity: 'warning',
        code: 'INACTIVE_OR_DELETED_PART',
        compat_id: rec.id,
        hw_board_sap_code: rec.hw_board_sap_code,
        hw_rev: rec.hw_rev,
        firmware_release_id: fw.id,
        firmware_code: fw.firmware_code,
        firmware_version: fw.version,
        firmware_kind: fw.firmware_kind,
        message: `主数据告警：板卡 ${rec.hw_board_sap_code}（${boardPart.part_name}，${rec.hw_rev}）在 SAP/PLM 中已停用或冻结删除，请勿继续用于新批次产线烧录`,
      });
    }

    const entry: ProductSoftwareBomEntry = {
      compat_id: rec.id,
      product_sap_code: rec.product_sap_code,
      hw_board_sap_code: rec.hw_board_sap_code,
      hw_rev: rec.hw_rev,
      compat_status: rec.compat_status,
      min_bootloader_ver: rec.min_bootloader_ver,
      test_report_ref: rec.test_report_ref,
      notes: rec.notes,
      lock_version: rec.lock_version,
      firmware: fw,
    };

    if (rec.compat_status === 'default_ship') {
      defaultShipCount += 1;
      group.default_ship_entries.push(entry);
    } else if (rec.compat_status === 'verified') {
      verifiedCount += 1;
      group.verified_entries.push(entry);
    } else {
      blockedCount += 1;
      group.blocked_entries.push(entry);
      group.has_blocked_warning = true;
      alerts.push({
        severity: 'error',
        code: 'BLOCKED_INCOMPATIBLE_FIRMWARE',
        compat_id: rec.id,
        hw_board_sap_code: rec.hw_board_sap_code,
        hw_rev: rec.hw_rev,
        firmware_release_id: fw.id,
        firmware_code: fw.firmware_code,
        firmware_version: fw.version,
        firmware_kind: fw.firmware_kind,
        message: `禁止烧录/升级：板卡 ${rec.hw_board_sap_code} (${rec.hw_rev}) 与固件 ${fw.firmware_code}@${fw.version} 存在硬件不兼容风险，严禁产线刷写以防变砖${rec.notes ? `（${rec.notes}）` : ''}`,
      });
    }

    if (rec.compat_status !== 'blocked_incompatible' && fw.lifecycle_state === 'obsolete') {
      alerts.push({
        severity: 'warning',
        code: 'OBSOLETE_FIRMWARE_REFERENCED',
        compat_id: rec.id,
        hw_board_sap_code: rec.hw_board_sap_code,
        hw_rev: rec.hw_rev,
        firmware_release_id: fw.id,
        firmware_code: fw.firmware_code,
        firmware_version: fw.version,
        firmware_kind: fw.firmware_kind,
        message: `注意：板卡 ${rec.hw_board_sap_code} (${rec.hw_rev}) 当前配套的固件 ${fw.firmware_code}@${fw.version} 已被废止，请尽快核验替换`,
      });
    }
  }

  const boards = Array.from(boardMap.values()).sort((a, b) => {
    const cmpBoard = a.hw_board_sap_code.localeCompare(b.hw_board_sap_code);
    if (cmpBoard !== 0) return cmpBoard;
    return a.hw_rev.localeCompare(b.hw_rev);
  });

  return {
    product_sap_code: productSapCode,
    ...(productPart ? { product_part: productPart } : {}),
    generated_at: new Date().toISOString(),
    summary: {
      total_boards: boards.length,
      total_entries: totalEntries,
      default_ship_count: defaultShipCount,
      verified_count: verifiedCount,
      blocked_count: blockedCount,
    },
    boards,
    alerts,
  };
}

export function assertNonEmptyProductSapCode(raw: string): string {
  const trimmedCode = String(raw ?? '').trim();
  if (!trimmedCode) {
    throw new FirmwareBomError(
      'INVALID_PRODUCT_SAP_CODE',
      400,
      '请提供整机 FERT 料号 (product_sap_code) 以查询软硬配套软件 BOM',
    );
  }
  return trimmedCode;
}
