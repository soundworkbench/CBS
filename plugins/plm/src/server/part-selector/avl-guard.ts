import type { Database } from '@nocobase/database';
import { evaluateApprovedEcrRecord, evaluateExGuard } from '../bom-substitute/ex-guard-evaluator';
import { assertActiveEcnForMaterial, parseJsonArray, PlmServiceError, toPlain } from '../plm/common';
import { isPostgresDb } from '../sap-plm-service';
import type { PartSelectorTransaction } from './db';
import { object } from './projection';
import { loadWhereUsed } from './where-used';

export async function lockAvlGuardEvidence(db: Database, transaction: PartSelectorTransaction, approving = false) {
  if (!isPostgresDb(db)) return;
  await db.sequelize.query(approving
    ? 'LOCK TABLE rd_plm_parts IN SHARE ROW EXCLUSIVE MODE'
    : 'LOCK TABLE rd_plm_parts IN SHARE MODE', { transaction });
  await db.sequelize.query(
    'LOCK TABLE rd_plm_bom_rows, rd_plm_compliance_certs, rd_plm_ex_guard_locks IN SHARE MODE', { transaction },
  );
  if (approving) {
    await db.sequelize.query('LOCK TABLE rd_plm_ecns, rd_plm_ecrs IN SHARE MODE', { transaction });
  }
}

function blockedAvl(): PlmServiceError {
  return new PlmServiceError('EX_SUBSTITUTION_LOCKED', 409,
    '命中防护禁替护栏，批准入库须符合适用的变更特批条件');
}

export async function assertAvlApprovalAllowed(
  db: Database, sapCode: string, lifecycle: unknown, ecnNo: string | undefined, transaction: PartSelectorTransaction,
): Promise<string | undefined> {
  const evidence = isPostgresDb(db) ? await loadWhereUsed(db, sapCode, transaction) : null;
  const fallback = evidence ? null : await evaluateExGuard(db, { scope: 'global_part', primarySapCode: sapCode }, { transaction });
  const guarded = evidence?.exLocked ?? fallback?.triggered ?? false;
  if (evidence?.hardLocked || (fallback?.triggered && !fallback.allow_substitute_with_ecr)) throw blockedAvl();
  if (!guarded) {
    return lifecycle === '已发布' ? assertActiveEcnForMaterial(db, sapCode, ecnNo, transaction) : undefined;
  }

  const activeEcn = await assertActiveEcnForMaterial(db, sapCode, ecnNo, transaction).catch((error: unknown) => {
    if (error instanceof PlmServiceError && error.code === 'LIFECYCLE_LOCKED') throw blockedAvl();
    throw error;
  });
  const ecn = await db.getCollection('rd_plm_ecns')?.model.findOne({ where: { ecn_no: activeEcn }, transaction });
  const sourceEcrNo = ecn && String(toPlain(ecn).source_ecr_no ?? '').trim();
  if (!sourceEcrNo) throw blockedAvl();

  const entry = await db.getCollection('rd_plm_ecrs')?.model.findOne({ where: { ecr_no: sourceEcrNo }, transaction });
  if (!entry) throw blockedAvl();
  const row = toPlain(entry);
  if (row.status === 'converted' && row.converted_ecn_no !== activeEcn) throw blockedAvl();
  if (!evidence) {
    const decision = await evaluateExGuard(db, {
      scope: 'global_part', primarySapCode: sapCode, approvalEcrNo: sourceEcrNo,
    }, { transaction });
    if (decision.blocked) throw blockedAvl();
    return activeEcn;
  }

  const affected = parseJsonArray<unknown>(row.affected_products_json)
    .map((value) => typeof value === 'string' ? value : object(value).material)
    .filter((value): value is string => typeof value === 'string');
  const ecr = { ...row, affected_products_json: affected };
  // A global AVL change must be covered for the primary material or for every protected assembly.
  for (const code of evidence.protectedCodes) {
    if (!evaluateApprovedEcrRecord(ecr, sourceEcrNo, {
      primarySapCode: sapCode, parentAncestors: code === sapCode ? [] : [code],
    }).valid) throw blockedAvl();
  }
  return activeEcn;
}
