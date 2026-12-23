import type { Database } from '@nocobase/database';
import { hasExComplianceSignal, isActiveExComplianceCert } from '../bom-substitute/ex-guard-evaluator';
import { BOM_PARENT_JOIN, FINISHED_PRODUCT } from './company-search';
import { selectRows, type PartSelectorTransaction, type Row } from './db';
import { catalogEnum, catalogId } from './projection';

export async function loadWhereUsed(db: Database, sapCode: string, transaction?: PartSelectorTransaction) {
  const [ancestors, locks] = await Promise.all([
    selectRows(db, `
      WITH RECURSIVE walk(code) AS (
        SELECT $sapCode::text
        UNION
        SELECT edge.parent_code::text FROM walk
        ${BOM_PARENT_JOIN}
      )
      SELECT walk.code AS sap_code, parent.name, parent.compliance_tags_json, parent.custom_attr1,
        COALESCE(${FINISHED_PRODUCT}, false) AS finished_product
      FROM walk LEFT JOIN rd_plm_parts parent ON parent.sap_code = walk.code
      ORDER BY walk.code`, { sapCode }, transaction),
    selectRows(db, `
      SELECT parent_sap_code, allow_substitute_with_ecr FROM rd_plm_ex_guard_locks
      WHERE part_sap_code = $sapCode AND status = 'locked'`, { sapCode }, transaction),
  ]);
  const codes = ancestors.map((row) => String(row.sap_code));
  const certs = await selectRows(db, `
    SELECT cert_no, material, cert_type, status, expires_at
    FROM rd_plm_compliance_certs WHERE material = ANY($codes::varchar[])
    ORDER BY cert_no`, { codes }, transaction);

  const globalLock = locks.some((lock) => !lock.parent_sap_code);
  const lockedCodes = new Set(locks.map((lock) => String(lock.parent_sap_code ?? '')).filter(Boolean));
  for (const row of ancestors) {
    if (hasExComplianceSignal(row).matched) lockedCodes.add(String(row.sap_code));
  }
  for (const cert of certs) {
    if (isActiveExComplianceCert(cert)) lockedCodes.add(String(cert.material));
  }

  // An intermediate assembly lock also applies to finished products upstream of it.
  const guardedAncestors = lockedCodes.size ? await selectRows(db, `
    WITH RECURSIVE walk(code) AS (
      SELECT unnest($lockedCodes::text[])
      UNION
      SELECT edge.parent_code::text FROM walk
      ${BOM_PARENT_JOIN}
    )
    SELECT code FROM walk`, { lockedCodes: [...lockedCodes].filter((code) => codes.includes(code)) }, transaction) : [];
  const guarded = new Set(guardedAncestors.map((row) => String(row.code)));
  const whereUsed = ancestors.filter((row) => row.finished_product && row.sap_code !== sapCode)
    .flatMap((row) => {
      const code = catalogId(row.sap_code);
      return code ? [{
        sapCode: code, name: '整机',
        exLocked: globalLock || guarded.has(String(row.sap_code)),
      }] : [];
    });
  return {
    whereUsed,
    exLocked: globalLock || lockedCodes.size > 0,
    certs,
    protectedCodes: [...(globalLock ? new Set([sapCode, ...lockedCodes]) : lockedCodes)],
    hardLocked: locks.some((lock) => lock.allow_substitute_with_ecr !== true),
  };
}

export function certSummary(row: Row) {
  const raw = row.expires_at;
  const expiry = typeof raw === 'string' || raw instanceof Date ? new Date(raw) : null;
  return {
    ref: catalogId(row.cert_no),
    type: catalogEnum(row.cert_type, ['Ex认证', 'Ex', 'ATEX', 'IECEx', 'CCC-Ex', 'CE', 'FCC', '计量型式批准', 'EMC', 'RoHS', 'REACH']),
    status: catalogEnum(row.status, ['valid', 'expiring_soon', 'expired']),
    expiresAt: expiry && Number.isFinite(expiry.getTime()) ? expiry.toISOString().slice(0, 10) : null,
  };
}
