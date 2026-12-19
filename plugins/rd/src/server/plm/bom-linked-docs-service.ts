import { vaultVisibility } from './vault-access';
import type { Database } from '@nocobase/database';
import type {
  BomLinkedDocFileItem,
  BomLinkedDocsEntry,
  BomLinkedDrawingPackageItem,
  BomLinkedExGuardItem,
} from '../../shared/product-workbench/types';
import { isPostgresDb } from '../sap-plm-service';
import { extractSqlRows, ProductWorkbenchError, toNullableString, toPlainRow } from '../product-workbench/errors';

export const MAX_BOM_LINKED_DOCS_SAP_CODES = 500;

export interface BomLinkedDocsResponse {
  items: BomLinkedDocsEntry[];
  bySapCode: Record<string, BomLinkedDocsEntry>;
  requestedCount: number;
}

function normalizeSapCodes(raw: unknown): string[] {
  let list: string[] = [];
  if (Array.isArray(raw)) {
    list = raw.map((item) => String(item ?? '').trim()).filter(Boolean);
  } else if (typeof raw === 'string' && raw.trim()) {
    list = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const unique = Array.from(new Set(list));
  if (unique.length > MAX_BOM_LINKED_DOCS_SAP_CODES) {
    throw new ProductWorkbenchError(
      'SAP_CODES_LIMIT_EXCEEDED',
      400,
      `批量查询料号数量不能超过 ${MAX_BOM_LINKED_DOCS_SAP_CODES} 个`,
      { max: MAX_BOM_LINKED_DOCS_SAP_CODES, received: unique.length },
    );
  }
  return unique;
}

async function batchReadPlmFiles(db: Database, sapCodes: string[]): Promise<Record<string, any>[]> {
  if (sapCodes.length === 0) return [];
  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const reg = await db.sequelize.query('SELECT to_regclass($1) AS rel', { bind: ['rd_plm_files'] });
      if (!extractSqlRows(reg)[0]?.rel) return [];
      const raw = await db.sequelize.query(
        `SELECT "file_id", "sap_code", "file_name", "file_category", "version", "lifecycle",
                "drawing_package_id", "drawing_no", "signoff_locked", "note"
         FROM "rd_plm_files"
         WHERE "sap_code" = ANY($1::text[])
           AND COALESCE("lifecycle", 'WIP') <> '已作废'
         ORDER BY "id" DESC`,
        { bind: [sapCodes] },
      );
      return extractSqlRows(raw).map(toPlainRow);
    } catch {
      // Fall through to ORM fallback if optional drawing_package_id columns are absent in minimal test schemas
    }
  }

  const col = db.getCollection('rd_plm_files');
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  const sapSet = new Set(sapCodes);
  const rows = await col.model.findAll();
  return rows
    .map(toPlainRow)
    .filter((r: Record<string, any>) => sapSet.has(String(r.sap_code ?? '')) && r.lifecycle !== '已作废');
}

async function batchReadDrawingPackages(
  db: Database,
  sapCodes: string[],
  packageCodes: string[],
): Promise<Record<string, any>[]> {
  if (sapCodes.length === 0 && packageCodes.length === 0) return [];
  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const reg = await db.sequelize.query('SELECT to_regclass($1) AS rel', {
        bind: ['rd_plm_drawing_packages'],
      });
      if (!extractSqlRows(reg)[0]?.rel) return [];
      const raw = await db.sequelize.query(
        `SELECT "package_code", "package_name", "product_code", "version", "stage_stamp",
                "status", "signoff_round", "sign_before_download"
         FROM "rd_plm_drawing_packages"
         WHERE "product_code" = ANY($1::text[])
            OR "package_code" = ANY($2::text[])
         ORDER BY "id" DESC`,
        { bind: [sapCodes, packageCodes] },
      );
      return extractSqlRows(raw).map(toPlainRow);
    } catch {
      // Fall through to ORM fallback
    }
  }

  const col = db.getCollection('rd_plm_drawing_packages');
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  const sapSet = new Set(sapCodes);
  const pkgSet = new Set(packageCodes);
  const rows = await col.model.findAll();
  return rows
    .map(toPlainRow)
    .filter(
      (r: Record<string, any>) =>
        sapSet.has(String(r.product_code ?? '')) || pkgSet.has(String(r.package_code ?? '')),
    );
}

async function batchReadActiveExGuardLocks(
  db: Database,
  sapCodes: string[],
): Promise<Record<string, any>[]> {
  if (sapCodes.length === 0) return [];
  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    try {
      const reg = await db.sequelize.query('SELECT to_regclass($1) AS rel', {
        bind: ['rd_plm_ex_guard_locks'],
      });
      if (!extractSqlRows(reg)[0]?.rel) return [];
      const raw = await db.sequelize.query(
        `SELECT "id", "part_sap_code", "parent_sap_code", "guard_type", "status", "cert_no", "reason"
         FROM "rd_plm_ex_guard_locks"
         WHERE "status" = 'active'
           AND ("part_sap_code" = ANY($1::text[]) OR "parent_sap_code" = ANY($1::text[]))
         ORDER BY "id" DESC`,
        { bind: [sapCodes] },
      );
      return extractSqlRows(raw).map(toPlainRow);
    } catch {
      // Fall through to ORM fallback
    }
  }

  const col = db.getCollection('rd_plm_ex_guard_locks');
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  const sapSet = new Set(sapCodes);
  const rows = await col.model.findAll({ where: { status: 'active' } });
  return rows
    .map(toPlainRow)
    .filter(
      (r: Record<string, any>) =>
        r.status === 'active' &&
        (sapSet.has(String(r.part_sap_code ?? '')) || sapSet.has(String(r.parent_sap_code ?? ''))),
    );
}

/**
 * Single-batch (zero N+1) BOM linked-docs resolver for up to 500 `sapCodes[]`.
 * Returns linked `rd_plm_files`, `rd_plm_drawing_packages` signoff status, and active
 * `rd_plm_ex_guard_locks` / Ex-compliance flags per material.
 */
export async function getBomLinkedDocsBatch(
  db: Database,
  rawSapCodes: unknown,
  roles: readonly string[] = [],
): Promise<BomLinkedDocsResponse> {
  const sapCodes = normalizeSapCodes(rawSapCodes);
  if (sapCodes.length === 0) {
    return { items: [], bySapCode: {}, requestedCount: 0 };
  }

  const [allFiles, exLockRows] = await Promise.all([
    batchReadPlmFiles(db, sapCodes),
    batchReadActiveExGuardLocks(db, sapCodes),
  ]);

  const fileRows = allFiles.filter(vaultVisibility(roles).accepts);
  const linkedPkgCodes = Array.from(
    new Set(
      fileRows
        .map((f) => toNullableString(f.drawing_package_id))
        .filter((v): v is string => Boolean(v)),
    ),
  );
  const pkgRows = await batchReadDrawingPackages(db, sapCodes, linkedPkgCodes);

  const filesBySap = new Map<string, BomLinkedDocFileItem[]>();
  const pkgCodesBySap = new Map<string, Set<string>>();
  for (const row of fileRows) {
    const sapCode = String(row.sap_code ?? '').trim();
    if (!sapCode) continue;
    const pkgId = toNullableString(row.drawing_package_id);
    if (pkgId) {
      const set = pkgCodesBySap.get(sapCode) ?? new Set<string>();
      set.add(pkgId);
      pkgCodesBySap.set(sapCode, set);
    }
    const list = filesBySap.get(sapCode) ?? [];
    list.push({
      fileId: String(row.file_id ?? row.id ?? ''),
      sapCode,
      fileName: String(row.file_name ?? ''),
      fileCategory: String(row.file_category ?? 'pdf_2d'),
      version: String(row.version ?? 'A.1'),
      lifecycle: String(row.lifecycle ?? 'WIP'),
      drawingPackageId: pkgId,
      drawingNo: toNullableString(row.drawing_no),
      signoffLocked: Boolean(row.signoff_locked),
    });
    filesBySap.set(sapCode, list);
  }

  const pkgByCode = new Map<string, BomLinkedDrawingPackageItem>();
  const pkgsByProductCode = new Map<string, BomLinkedDrawingPackageItem[]>();
  for (const row of pkgRows) {
    const mapped: BomLinkedDrawingPackageItem = {
      packageCode: String(row.package_code ?? ''),
      packageName: String(row.package_name ?? ''),
      productCode: String(row.product_code ?? ''),
      version: String(row.version ?? 'V0.1'),
      stageStamp: String(row.stage_stamp ?? 'trial'),
      status: String(row.status ?? 'draft'),
      signoffRound: Number(row.signoff_round ?? 0),
      signBeforeDownload: row.sign_before_download !== false,
    };
    if (mapped.packageCode) pkgByCode.set(mapped.packageCode, mapped);
    if (mapped.productCode) {
      const list = pkgsByProductCode.get(mapped.productCode) ?? [];
      list.push(mapped);
      pkgsByProductCode.set(mapped.productCode, list);
    }
  }

  const locksBySap = new Map<string, BomLinkedExGuardItem[]>();
  for (const row of exLockRows) {
    const mapped: BomLinkedExGuardItem = {
      id: Number(row.id ?? 0),
      partSapCode: String(row.part_sap_code ?? ''),
      parentSapCode: toNullableString(row.parent_sap_code),
      guardType: String(row.guard_type ?? 'ex_proof'),
      status: String(row.status ?? 'active'),
      certNo: toNullableString(row.cert_no),
      reason: toNullableString(row.reason),
    };
    const targets = new Set<string>();
    if (mapped.partSapCode) targets.add(mapped.partSapCode);
    if (mapped.parentSapCode) targets.add(mapped.parentSapCode);
    for (const code of targets) {
      const list = locksBySap.get(code) ?? [];
      list.push(mapped);
      locksBySap.set(code, list);
    }
  }

  const bySapCode: Record<string, BomLinkedDocsEntry> = {};
  const items: BomLinkedDocsEntry[] = [];

  for (const sapCode of sapCodes) {
    const files = filesBySap.get(sapCode) ?? [];
    const pkgMap = new Map<string, BomLinkedDrawingPackageItem>();
    for (const pkg of pkgsByProductCode.get(sapCode) ?? []) {
      pkgMap.set(pkg.packageCode, pkg);
    }
    for (const code of pkgCodesBySap.get(sapCode) ?? []) {
      const pkg = pkgByCode.get(code);
      if (pkg) pkgMap.set(pkg.packageCode, pkg);
    }
    const drawingPackages = Array.from(pkgMap.values());
    const exGuardLocks = locksBySap.get(sapCode) ?? [];

    const entry: BomLinkedDocsEntry = {
      sapCode,
      files,
      drawingPackages,
      exGuardLocks,
      hasActiveExLock: exGuardLocks.length > 0,
      signoffSummary: {
        totalPackages: drawingPackages.length,
        releasedCount: drawingPackages.filter((p) => p.status === 'released').length,
        inSignoffCount: drawingPackages.filter((p) => p.status === 'in_signoff').length,
        draftCount: drawingPackages.filter((p) => p.status === 'draft').length,
      },
    };
    bySapCode[sapCode] = entry;
    items.push(entry);
  }

  return {
    items,
    bySapCode,
    requestedCount: sapCodes.length,
  };
}
