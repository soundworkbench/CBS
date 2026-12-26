import type { Database } from '@nocobase/database';
import { PRODUCT_SAP_CODE_REGEX } from '../../shared/doc-rma-pilot';
import {
  evaluateExGuardFromPrefetch, findBomAncestorsMap, prefetchExGuardBundle,
} from '../bom-substitute/ex-guard-evaluator';
import { lockAvlGuardEvidence } from '../part-selector/avl-guard';
import { sanitizeEngineeringText } from '../part-selector/projection';
import { scanWorkItemsSyncPii } from '../ipd-ops/pii-check';
import { parseJsonArray } from '../plm/common';
import { buildLockTxOpts, detectContactPii, DocRmaPilotError, sanitizePlainText, toPlain } from './errors';

export async function shortageLocks(db: Database, product: string, codes: string[], tx?: unknown) {
  const locked = new Set<string>();
  if (!codes.length) return locked;
  // Missing evidence must never appear as permission to substitute.
  if (!['rd_plm_parts', 'rd_plm_bom_rows', 'rd_plm_compliance_certs', 'rd_plm_ex_guard_locks']
    .every(name => db.getCollection(name)?.model)) return new Set(codes);
  const ancestorsBySap = await findBomAncestorsMap(db, [product], { transaction: tx });
  const bundle = await prefetchExGuardBundle(db, {
    partCodes: [...codes, product, ...(ancestorsBySap.get(product) ?? [])],
    lockPartCodes: codes, ancestorsBySap,
  }, tx);
  for (const primarySapCode of codes) {
    if (evaluateExGuardFromPrefetch({
      scope: 'local_row', primarySapCode, parentSapCode: product,
    }, bundle).blocked) locked.add(primarySapCode);
  }
  return locked;
}

function safeLabel(raw: unknown) {
  const value = sanitizePlainText(sanitizeEngineeringText(raw));
  return detectContactPii(value) || scanWorkItemsSyncPii(value).length || /成本|cost|price/i.test(value)
    ? '' : value;
}

type Candidate = { source: 'bom' | 'avl'; substitute_sap_code: string; substitute_name: string };

export async function shortageCandidates(db: Database, product: string, primary: string, tx?: unknown) {
  if (tx) await lockAvlGuardEvidence(db, tx as object);
  const ex_proof_locked = (await shortageLocks(db, product, [primary], tx)).has(primary);
  const rows: Candidate[] = [];
  if (ex_proof_locked) return { ex_proof_locked, rows };

  const model = db.getCollection('rd_plm_bom_substitutes')?.model;
  if (!model) throw new DocRmaPilotError('COLLECTION_MISSING', 500, '替代料库尚未注册');
  const relations = await model.findAll({
    attributes: ['scope', 'parent_sap_code', 'substitute_sap_code', 'effective_from', 'effective_to'],
    where: { primary_sap_code: primary, status: 'active' },
    order: [['priority', 'ASC'], ['id', 'ASC']], ...buildLockTxOpts(tx),
  });
  const now = Date.now();
  const codes = new Set<string>();
  for (const relation of relations) {
    const row = toPlain(relation);
    if (row.scope !== 'global_part' && !(row.scope === 'local_row' && row.parent_sap_code === product)) continue;
    if (row.effective_from && !(new Date(row.effective_from).getTime() <= now)) continue;
    if (row.effective_to && !(new Date(row.effective_to).getTime() >= now)) continue;
    const code = row.substitute_sap_code;
    if (code !== primary && PRODUCT_SAP_CODE_REGEX.test(code) && safeLabel(code) === code) codes.add(code);
  }

  const parts = await db.getCollection('rd_plm_parts')!.model.findAll({
    where: { sap_code: [primary, ...codes] }, ...buildLockTxOpts(tx),
  });
  const available = new Map<string, Record<string, unknown>>();
  for (const part of parts) {
    const row = toPlain(part);
    if (row.is_marked_for_deletion || row.sap_deletion_flag || row.preferred_grade === '停产禁选' ||
        ['已停用/冻结', '已停用'].includes(row.lifecycle)) continue;
    available.set(row.sap_code, row);
  }
  for (const code of codes) {
    const part = available.get(code);
    if (part) rows.push({ source: 'bom', substitute_sap_code: code, substitute_name: safeLabel(part.name) });
  }
  // Approved AVL sources keep the same SAP material. Identify them by MPN, never by vendor or notes.
  const seen = new Set<string>();
  for (const entry of parseJsonArray<Record<string, unknown>>(available.get(primary)?.avl_json)) {
    if (entry?.status !== 'approved' || entry.role !== '备') continue;
    const mpn = safeLabel(entry.mpn);
    if (!mpn || seen.has(mpn)) continue;
    seen.add(mpn);
    rows.push({ source: 'avl', substitute_sap_code: primary, substitute_name: mpn });
  }
  return { ex_proof_locked, rows };
}
