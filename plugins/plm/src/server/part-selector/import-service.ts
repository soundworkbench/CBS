import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { PROVIDER_LABELS, type ExternalPart, type PartDuplicate, type PartImportResult, type PartProvider } from '../../shared/part-selector';
import { companyPartName } from './company-search';
import { PartSelectorError, selectRows, type PartSelectorTransaction } from './db';
import { catalogEnum, catalogId, catalogManufacturer, catalogPackage, externalParameters, normalizeMpn, object, objects, publicDatasheetUrl } from './projection';
import { lockAvlGuardEvidence } from './avl-guard';
import { allowedPersistenceProviders, requireProviderPersistence } from './persistence-policy';
import { avlKey, findExistingAvlCandidate, findPendingPartRequest, lockPartRequests, lockRequirements } from './workflow-dedup';
import { loadWhereUsed } from './where-used';

function engineeringFields(part: ExternalPart) {
  const mpn = normalizeMpn(part.mpn);
  if (!mpn) throw new PartSelectorError(422, 'INVALID_CATALOG_MPN', '外部器件缺少有效 MPN');
  return {
    mpn,
    manufacturer: catalogManufacturer(part.manufacturer),
    packageCode: catalogPackage(part.packageCode),
    parameters: externalParameters(part.parameters.map(({ key, value }) => [key, value])),
    datasheetUrl: publicDatasheetUrl(part.datasheetUrl),
  };
}

function prefilledSpec(part: ReturnType<typeof engineeringFields>): string {
  return [
    [part.manufacturer, part.mpn, part.packageCode].filter(Boolean).join(' · '),
    ...part.parameters.map(({ label, value }) => `${label}：${value}`),
    part.datasheetUrl ? `公开规格书：${part.datasheetUrl}` : '',
  ].filter(Boolean).join('\n');
}

export async function findDuplicate(
  db: Database, part: ExternalPart, transaction?: PartSelectorTransaction,
): Promise<PartDuplicate | null> {
  const mpn = normalizeMpn(part.mpn);
  const [row] = await selectRows(db, `
    SELECT p.sap_code, p.mpn, p.eng_category, p.category FROM rd_plm_parts p
    WHERE upper(trim(normalize(p.mpn, NFKC))) = $mpn
      OR upper(trim(p.sap_code)) IN ($mpn, $partCode)
      OR EXISTS (
        SELECT 1 FROM rd_plm_part_requests r
        WHERE r.generated_sap_code = p.sap_code AND upper(trim(normalize(r.external_catalog_json ->> 'mpn', NFKC))) = $mpn
      )
    ORDER BY (upper(trim(p.sap_code)) = $mpn) DESC, p.sap_code LIMIT 1`,
  { mpn, partCode: part.externalPartNo.toUpperCase() }, transaction);
  if (!row) return null;
  const sapCode = catalogId(row.sap_code);
  if (!sapCode) throw new PartSelectorError(409, 'DUPLICATE_PART', '公司库已存在匹配物料，请核对物料主档');
  return { sapCode, name: companyPartName(row) };
}

async function retryUniqueConflict(run: () => Promise<PartImportResult>): Promise<PartImportResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const cause = object(error);
      const duplicate = cause.code === '23505' || object(cause.parent).code === '23505' || object(cause.original).code === '23505';
      if (!duplicate) throw error;
      if (attempt === 2) throw new PartSelectorError(409, 'REQUEST_NUMBER_CONFLICT', '编号已被占用，请重新提交');
    }
  }
}

export async function importAsNewPartRequest(
  db: Database, part: ExternalPart, userId: string, now = Date.now(),
  allow: readonly PartProvider[] = allowedPersistenceProviders(),
): Promise<PartImportResult> {
  requireProviderPersistence(part.provider, allow);
  const fields = engineeringFields(part);
  return retryUniqueConflict(() => db.sequelize.transaction(async (transaction) => {
    await lockPartRequests(db, transaction);
    await db.sequelize.query('LOCK TABLE rd_plm_parts IN SHARE MODE', { transaction });
    const existing = await findDuplicate(db, part, transaction);
    if (existing) return { status: 'duplicate', existing };

    const prior = await findPendingPartRequest(db, { mpn: fields.mpn }, transaction);
    if (prior) return { status: 'existing_request', requestNo: prior };

    // The legacy flow allocates PRQ-yyyy-nnnn and ROH-PLM-nnnn from its own numeric sequence.
    const [sequence] = await selectRows(db, `
      SELECT MAX(substring(upper(trim(code)) from '^ROH-PLM-EXT-([0-9]+)$')::numeric) AS part_seq
      FROM (
        SELECT generated_sap_code AS code FROM rd_plm_part_requests
        UNION ALL
        SELECT sap_code AS code FROM rd_plm_parts
      ) occupied`, {}, transaction);
    const next = BigInt(String(sequence?.part_seq ?? 0)) + 1n;
    const code = `ROH-PLM-EXT-${String(next).padStart(4, '0')}`;
    const requestNo = `PRQ-EXT-${randomUUID()}`;
    await db.getCollection('rd_plm_part_requests')!.model.create({
      request_no: requestNo, proposed_name: [fields.manufacturer, fields.mpn].filter(Boolean).join(' ').slice(0, 240),
      spec: prefilledSpec(fields), product_type: 'ROH', base_unit: 'EA', reuse_grade: '专用件',
      similar_hits_json: [], generated_sap_code: code, status: 'review', applicant: '研发工程师',
      applicant_user_id: userId, created_at: new Date(now),
    }, { transaction });
    await db.sequelize.query(`
      UPDATE rd_plm_part_requests SET external_catalog_json = $snapshot::jsonb, created_by_user_id = $userId
      WHERE request_no = $requestNo`, { bind: { snapshot: JSON.stringify(fields), userId, requestNo }, transaction });
    return { status: 'created', requestNo };
  }));
}

export async function importAsAvlCandidate(
  db: Database, part: ExternalPart, sapCode: string, userId: string, now = Date.now(),
  allow: readonly PartProvider[] = allowedPersistenceProviders(),
): Promise<PartImportResult> {
  requireProviderPersistence(part.provider, allow);
  const fields = engineeringFields(part);
  return retryUniqueConflict(() => db.sequelize.transaction(async (transaction) => {
    await lockRequirements(db, transaction);
    await lockAvlGuardEvidence(db, transaction);
    const [target] = await selectRows(db, 'SELECT avl_json FROM rd_plm_parts WHERE sap_code = $sapCode', { sapCode }, transaction);
    if (!target) throw new PartSelectorError(404, 'PART_NOT_FOUND', '目标 SAP 料号不存在');
    const { exLocked, whereUsed } = await loadWhereUsed(db, sapCode, transaction);
    if (exLocked) throw new PartSelectorError(409, 'EX_SUBSTITUTION_LOCKED', '命中防护禁替护栏，请走受控变更评审');

    const supplier = PROVIDER_LABELS[part.provider];
    const key = avlKey({ material: sapCode, supplier, mpn: fields.mpn });
    const prior = await findExistingAvlCandidate(db, key, transaction);
    if (prior) return { status: 'existing_candidate', requestNo: prior };
    if (objects(target.avl_json).some((entry) =>
      catalogEnum(entry.vendor, [supplier], '') === supplier
      && normalizeMpn(entry.mpn) === fields.mpn
      && catalogEnum(entry.status ?? '', ['', 'approved', 'qualified', '合格', '已批准'], '未知') !== '未知')) {
      return { status: 'already_qualified' };
    }

    const requestNo = `AVLQ-EXT-${randomUUID()}`;
    const checkedAt = new Date(now);
    const exPrecheck = { status: 'clear', checkedAt: checkedAt.toISOString(), finishedProductCount: whereUsed.length };
    await db.getCollection('rd_plm_requirements')!.model.create({
      req_no: requestNo, record_type: 'avl_qual', material: sapCode, title: `二供验证 · ${fields.mpn}`,
      category: '二供认证', supplier_name: supplier, mpn: fields.mpn, status: 'in_progress',
      test_result: 'pending', spec_target: prefilledSpec(fields), owner_name: '研发工程师',
      note: '防护前置核验通过，批准入库前须重新核验。',
      created_by_user_id: userId, updated_at: checkedAt,
    }, { transaction });
    await db.sequelize.query(`
      UPDATE rd_plm_requirements SET external_catalog_json = $snapshot::jsonb WHERE req_no = $requestNo`,
    { bind: { snapshot: JSON.stringify({ ...fields, exPrecheck }), requestNo }, transaction });
    return { status: 'created', requestNo };
  }));
}
