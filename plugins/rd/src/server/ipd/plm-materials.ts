import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';
import { parseJsonArray, toPlainRow } from './ipd-error';

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchesProductToken(text: string, code: string): boolean {
  const cleanText = text.trim();
  const cleanCode = code.trim();
  if (!cleanText || !cleanCode) return false;
  if (cleanText.toUpperCase() === cleanCode.toUpperCase()) return true;
  if (cleanCode.length < 3) return false;
  const re = new RegExp(`(?:^|[^A-Za-z0-9])${escapeRegExp(cleanCode)}(?:[^A-Za-z0-9]|$)`, 'i');
  return re.test(cleanText);
}

function escapePgLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function extractPgRows(res: unknown): Array<Record<string, any>> {
  if (!Array.isArray(res)) return [];
  const first = res[0];
  return Array.isArray(first) ? (first as Array<Record<string, any>>) : (res as Array<Record<string, any>>);
}

/**
 * Resolves all eligible SAP material codes & product identifiers belonging to a project's
 * `planning_product_code` (bridging Planning Center model codes like `GRID18` to real 10-digit
 * SAP material codes like `5011001735` via `rd_plm_parts` and `rd_plm_bom_baselines`).
 *
 * P2-NEW-1: Uses parameterized PostgreSQL pre-filtering when running on Postgres so
 * Large `rd_plm_parts` tables are never full-scanned into Node memory.
 */
export async function resolveProjectEligibleMaterialCodes(
  db: Database,
  planningCode: string | null | undefined,
  txOpts: Record<string, unknown> = {},
): Promise<Set<string>> {
  const codes = new Set<string>();
  const clean = typeof planningCode === 'string' ? planningCode.trim() : '';
  if (!clean) return codes;
  codes.add(clean);

  const usePgSql = isPostgresDb(db) && Boolean(db.sequelize && typeof db.sequelize.query === 'function');
  const likePattern = `%${escapePgLike(clean)}%`;

  const partsCol = db.getCollection('rd_plm_parts');
  if (partsCol) {
    let partRows: Array<Record<string, any>>;
    if (usePgSql) {
      const res = await db.sequelize.query(
        `SELECT sap_code, name, used_in_json
         FROM rd_plm_parts
         WHERE UPPER(sap_code) = UPPER($1)
            OR name ILIKE $2 ESCAPE '\\'
            OR CAST(COALESCE(used_in_json, '[]'::jsonb) AS TEXT) ILIKE $2 ESCAPE '\\'
         LIMIT 200`,
        {
          bind: [clean, likePattern],
          ...(txOpts.transaction ? { transaction: txOpts.transaction } : {}),
        },
      );
      partRows = extractPgRows(res);
    } else {
      partRows = (await partsCol.model.findAll({ ...txOpts })).map(toPlainRow);
    }

    for (const p of partRows) {
      const sap = String(p.sap_code ?? '').trim();
      if (!sap) continue;
      if (sap.toUpperCase() === clean.toUpperCase()) {
        codes.add(sap);
        continue;
      }
      const partName = String(p.name ?? '');
      const usedIn = parseJsonArray<string>(p.used_in_json);
      if (
        matchesProductToken(partName, clean) ||
        usedIn.some((u) => matchesProductToken(String(u ?? ''), clean))
      ) {
        codes.add(sap);
      }
    }
  }

  const baselinesCol = db.getCollection('rd_plm_bom_baselines');
  if (baselinesCol) {
    let baseRows: Array<Record<string, any>>;
    if (usePgSql) {
      const res = await db.sequelize.query(
        `SELECT product_id, material
         FROM rd_plm_bom_baselines
         WHERE UPPER(COALESCE(product_id, '')) = UPPER($1)
            OR COALESCE(product_id, '') ILIKE $2 ESCAPE '\\'
            OR material = $1
         LIMIT 100`,
        {
          bind: [clean, likePattern],
          ...(txOpts.transaction ? { transaction: txOpts.transaction } : {}),
        },
      );
      baseRows = extractPgRows(res);
    } else {
      baseRows = (await baselinesCol.model.findAll({ ...txOpts })).map(toPlainRow);
    }

    for (const b of baseRows) {
      const pid = String(b.product_id ?? '').trim();
      const mat = String(b.material ?? '').trim();
      if (pid && mat && matchesProductToken(pid, clean)) {
        codes.add(mat);
      }
    }
  }

  return codes;
}
