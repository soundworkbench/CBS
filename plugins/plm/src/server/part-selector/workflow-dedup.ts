import type { Database } from '@nocobase/database';
import { isPostgresDb, runPgSelect } from '../sap-plm-service';
import { selectRows, type PartSelectorTransaction } from './db';
import { catalogId, catalogPackage, normalizeMpn, object, TECHNICAL_VALUES } from './projection';

const PENDING_REQUESTS = ['draft', 'review', 'pending'];
const INACTIVE_CANDIDATES = ['rejected', 'cancelled', 'canceled', 'withdrawn', '已驳回', '已撤回', '已作废'];

export function textKey(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFKC').trim() : '';
}

function plainRow(row: { toJSON?: () => unknown }) {
  return object(typeof row.toJSON === 'function' ? row.toJSON() : row);
}

export async function lockPartRequests(db: Database, transaction: PartSelectorTransaction) {
  if (!isPostgresDb(db)) return;
  await db.sequelize.query("SET LOCAL lock_timeout = '3s'", { transaction });
  await db.sequelize.query('LOCK TABLE rd_plm_part_requests IN SHARE ROW EXCLUSIVE MODE', { transaction });
}

export async function lockRequirements(db: Database, transaction: PartSelectorTransaction) {
  if (!isPostgresDb(db)) return;
  await db.sequelize.query("SET LOCAL lock_timeout = '3s'", { transaction });
  await db.sequelize.query('LOCK TABLE rd_plm_requirements IN SHARE ROW EXCLUSIVE MODE', { transaction });
}

function hasMpn(text: string, mpn: string): boolean {
  const literal = mpn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Z0-9./#_+-])${literal}($|[^A-Z0-9./#_+-]|[.](?![A-Z0-9]))`).test(text);
}

function manualMpnKey(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === '.') end--;
  return normalizeMpn(value.slice(0, end));
}

function manualMpnKeys(text: string): string[] {
  const token = /[A-Z0-9][A-Z0-9./_+#()-]{0,119}/g;
  const explicit = Array.from(
    text.matchAll(/(?:\bMPN\b|(?:原厂|制造商|厂家)(?:型|料)号|原厂订货号|型号)\s*(?:[:=]\s*)?([A-Z0-9][A-Z0-9./_+#()-]{0,119})/g),
    ([, mpn]) => manualMpnKey(mpn),
  ).filter(Boolean);
  if (explicit.length) return [...new Set(explicit)];
  const keys = (text.match(token) ?? []).map(manualMpnKey);
  return [...new Set(keys.filter((mpn) =>
    mpn.length >= 4 && /[A-Z]/.test(mpn) && /[0-9]/.test(mpn)
    && !/^\d+(?:[.]\d+)?(?:PF|NF|UF|MF|F|OHM|MH|NH|UH|V|MA|A|MW|W|HZ|KHZ|MHZ|GHZ|MM|PPM|DB|MB|GB)$/.test(mpn)
    && !catalogPackage(mpn) && !TECHNICAL_VALUES.some((value) => value.toUpperCase() === mpn)))];
}

function specKey(value: unknown): string {
  return textKey(value).toUpperCase()
    .replace(/(?:供应商|供方|供货商|SUPPLIER)\s*[:=]?\s*[^,;、\n]+$/u, '')
    .replace(/[\s,;、·]+/gu, '');
}

export async function findExistingPart(
  db: Database, input: { proposedName: string; spec: string; mpn?: unknown },
  transaction: PartSelectorTransaction, approving: boolean,
): Promise<string | null> {
  const name = textKey(input.proposedName).toUpperCase();
  const spec = specKey(input.spec);
  const selected = normalizeMpn(input.mpn);
  const models = selected ? [selected] : manualMpnKeys(name + ' ' + textKey(input.spec).toUpperCase())
    .filter(key => !/^\d+(?:\.\d+)?(?:[KMR]|[KM]OHM|\/\d+W)$/.test(key));

  // The advisory similarity list is capped. Search the current master independently
  // and hold the lock through the write so two approvals cannot both pass.
  let rows: Record<string, unknown>[];
  if (isPostgresDb(db)) {
    await db.sequelize.query(approving
      ? 'LOCK TABLE rd_plm_parts IN SHARE ROW EXCLUSIVE MODE'
      : 'LOCK TABLE rd_plm_parts IN SHARE MODE', { transaction });
    const patterns = [...models, spec].filter(Boolean).map(key => '%' + key.replace(/[\\%_]/g, '\\$&') + '%');
    rows = await runPgSelect(db, `
      SELECT p.sap_code, p.name, p.spec, p.mpn FROM rd_plm_parts p
      WHERE upper(trim(normalize(p.mpn, NFKC))) = ANY($1::text[])
         OR regexp_replace(upper(normalize(concat_ws(' ', p.name, p.spec), NFKC)),
              '[[:space:],;、·]+', '', 'g') LIKE ANY($2::text[])
      ORDER BY p.sap_code`, [models, patterns], transaction);
  } else {
    rows = (await db.getCollection('rd_plm_parts')!.model.findAll({
      transaction, order: [['sap_code', 'ASC']],
    })).map(plainRow);
  }

  for (const row of rows) {
    const storedName = textKey(row.name).toUpperCase();
    const storedText = storedName + ' ' + textKey(row.spec).toUpperCase();
    const sameModel = models.includes(normalizeMpn(row.mpn)) || models.some(key => hasMpn(storedText, key));
    // A shared material description or package alone cannot identify different parts.
    const sameSpec = spec && spec === specKey(row.spec)
      && (name === storedName || /\d[^\d.]+\d/u.test(spec));
    if (sameModel || sameSpec) return String(row.sap_code);
  }
  return null;
}

export async function findPendingPartRequest(
  db: Database, input: { mpn?: string; proposedName?: string; spec?: string }, transaction: PartSelectorTransaction,
): Promise<string | null> {
  const selectedMpn = normalizeMpn(input.mpn);
  const incomingText = textKey(`${input.proposedName ?? ''} ${input.spec ?? ''}`).toUpperCase();
  const manualKeys = selectedMpn ? [] : manualMpnKeys(incomingText);
  const pending = isPostgresDb(db)
    ? await selectRows(db, `
        SELECT request_no, proposed_name, spec, to_jsonb(request) -> 'external_catalog_json' ->> 'mpn' AS catalog_mpn
        FROM rd_plm_part_requests request WHERE lower(trim(status)) = ANY($statuses::text[])
        ORDER BY request_no`, { statuses: PENDING_REQUESTS }, transaction)
    : (await db.getCollection('rd_plm_part_requests')!.model.findAll({ transaction, order: [['request_no', 'ASC']] }))
      .map(plainRow).filter((row) => PENDING_REQUESTS.includes(textKey(row.status).toLowerCase()));

  for (const row of pending) {
    const storedMpn = normalizeMpn(row.catalog_mpn ?? object(row.external_catalog_json).mpn);
    const storedText = textKey(`${row.proposed_name ?? ''} ${row.spec ?? ''}`).toUpperCase();
    const matches = selectedMpn
      ? storedMpn === selectedMpn || (!storedMpn && hasMpn(storedText, selectedMpn))
      : storedMpn ? hasMpn(incomingText, storedMpn) : manualKeys.some((mpn) => hasMpn(storedText, mpn));
    if (matches) return catalogId(row.request_no) || '编号待核验';
  }
  return null;
}

export function avlKey(input: { material: unknown; supplier: unknown; mpn: unknown }) {
  return { material: textKey(input.material), supplier: textKey(input.supplier).toLowerCase(), mpn: textKey(input.mpn).toUpperCase() };
}

export function isActiveAvlCandidate(status: unknown): boolean {
  return !INACTIVE_CANDIDATES.includes(textKey(status).toLowerCase());
}

export async function findExistingAvlCandidate(
  db: Database, input: Parameters<typeof avlKey>[0], transaction: PartSelectorTransaction, exclude?: string,
): Promise<string | null> {
  const { material, supplier, mpn } = avlKey(input);
  if (!material || !supplier || !mpn) return null;
  const rows = isPostgresDb(db)
    ? await selectRows(db, `
        SELECT req_no FROM rd_plm_requirements
        WHERE record_type = 'avl_qual' AND trim(normalize(material, NFKC)) = $material
          AND lower(trim(normalize(supplier_name, NFKC))) = $supplier AND upper(trim(normalize(mpn, NFKC))) = $mpn
          AND COALESCE(lower(trim(status)), '') <> ALL($inactive::text[])
          AND req_no IS DISTINCT FROM $exclude
        ORDER BY req_no LIMIT 1`, { material, supplier, mpn, inactive: INACTIVE_CANDIDATES, exclude: exclude ?? null }, transaction)
    : (await db.getCollection('rd_plm_requirements')!.model.findAll({
      where: { record_type: 'avl_qual' }, transaction, order: [['req_no', 'ASC']],
    })).map(plainRow).filter((row) => {
      const key = avlKey({ material: row.material, supplier: row.supplier_name, mpn: row.mpn });
      return row.req_no !== exclude && isActiveAvlCandidate(row.status)
        && key.material === material && key.supplier === supplier && key.mpn === mpn;
    });
  return rows.length ? catalogId(rows[0].req_no) || '编号待核验' : null;
}
