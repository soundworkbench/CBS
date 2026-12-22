import { productModels, modelDocument } from '../plm/product-model';
import { vaultVisibility } from '../plm/vault-access';
import type { Database } from '@nocobase/database';
import { PROVIDER_LABELS, type PartDetail, type PartDocument, type PartParameter, type PartProvider } from '../../shared/part-selector';
import { searchKey } from '../part-catalog/candidates';
import { scanZeroPiiStrict } from '../pii-guard';
import { companyCleansedSpecs, companyParameters, companyPart, PART_FIELDS } from './company-search';
import { PartSelectorError, selectRows, type Row } from './db';
import { AVL_STATUSES, catalogEnum, catalogId, catalogManufacturer, catalogText, normalizeMpn, objects, sanitizeEngineeringText } from './projection';
import { DELETE_EXPIRED_PART_CACHE, storedPublicPrices } from './external-cache';
import { certSummary, loadWhereUsed } from './where-used';

export { partFindSimilarByParams } from './company-search';

const FILE_CATEGORIES = {
  native_cad: '原生 CAD', step_3d: 'STEP 模型', pdf_2d: '工程图纸', gerber: '生产资料',
  spec: '规格书', cert: '认证证书', avl_report: '二供验证报告',
} as const;

function fileProjection(row: Row): PartDocument {
  const category = catalogEnum(row.file_category, Object.keys(FILE_CATEGORIES), 'other');
  const name = FILE_CATEGORIES[category as keyof typeof FILE_CATEGORIES] ?? '受控图档';
  const suffix = typeof row.file_name === 'string' ? row.file_name.match(/\.(step|stp|pdf|png|jpe?g|webp|gif)$/i)?.[1].toLowerCase() : undefined;
  const media = category === 'step_3d' || suffix === 'step' || suffix === 'stp' ? 'step'
    : row.mime_type === 'application/pdf' || suffix === 'pdf' ? 'pdf'
    : suffix ? 'image' : 'other';
  const extension = media === 'step' ? '.step' : media === 'pdf' ? '.pdf' : media === 'image' ? `.${suffix}` : '';
  const version = typeof row.version === 'string' && /^[A-Z](?:[.-]?\d{1,5})?$/i.test(row.version) ? row.version : '';
  return { id: catalogId(row.file_id), name: name + extension, category, version, media };
}

function companySupplier(value: unknown): string {
  return catalogEnum(value, Object.values(PROVIDER_LABELS), '')
    || catalogManufacturer(value) || '供应商';
}

function detailParameters(parameters: PartParameter[], approved: unknown): PartParameter[] {
  const result = [...parameters];
  const keys = new Set(parameters.map(p => p.key === 'operating_temp_range' ? 'operating_temperature' : p.key));
  const labels = new Set(parameters.map(p => p.label.toLowerCase()));
  const placeholder = /^(?:not\s+verified|[-–—]+)$/i;
  for (const entry of objects(approved)) {
    const label = catalogText(sanitizeEngineeringText(entry.parameterText, 255), 255);
    const value = catalogText(sanitizeEngineeringText(entry.valueText, 255), 255);
    if (!label || !value || placeholder.test(label) || placeholder.test(value)
      || scanZeroPiiStrict({ [label]: value }).length || !sanitizeEngineeringText(`${label}: ${value}`)) continue;
    const parameterId = typeof entry.parameterId === 'number' || typeof entry.parameterId === 'string' ? entry.parameterId : null;
    const key = searchKey({ parameterId, parameterText: label, valueText: value }) ?? `spec:${label.toLowerCase()}`;
    if (keys.has(key) || labels.has(label.toLowerCase())) continue;
    keys.add(key);
    labels.add(label.toLowerCase());
    result.push({ key, label, value, displayOnly: true });
  }
  return result;
}

export async function getPartDetail(
  db: Database, sapCode: string, allowCache: readonly PartProvider[] = [], roles: readonly string[] = [],
): Promise<PartDetail> {
  const [base] = await selectRows(db, `
    SELECT ${PART_FIELDS}, p.avl_json, p.datasheet_file_id, p.product_type
    FROM rd_plm_parts p WHERE p.sap_code = $sapCode`, { sapCode });
  if (!base) throw new PartSelectorError(404, 'PART_NOT_FOUND', '未找到物料');

  const visibility = vaultVisibility(roles);
  const [parameters, cleansed, genealogy, documents, candidates, changes, pricing] = await Promise.all([
    companyParameters(db, [sapCode]),
    companyCleansedSpecs(db, [sapCode], undefined, true),
    loadWhereUsed(db, sapCode),
    selectRows(db, `
      SELECT file_id, file_name, file_category, version, mime_type, note
      FROM rd_plm_files f WHERE ${visibility.predicate || 'TRUE'}
        AND ((sap_code = $sapCode AND lifecycle = '已发布'
        AND (is_latest IS DISTINCT FROM false OR file_id = $datasheetId))
        OR (upper(f.sap_code)=ANY($models::text[]) AND ${modelDocument}))
      ORDER BY (sap_code = $sapCode) DESC, (file_id = $datasheetId) DESC NULLS LAST, file_id LIMIT 80`,
    { sapCode, models: productModels(base.name,base.product_type), datasheetId: catalogId(base.datasheet_file_id) || null }),
    selectRows(db, `
      SELECT req_no, supplier_name, mpn, status FROM rd_plm_requirements
      WHERE record_type = 'avl_qual' AND material = $sapCode AND status IS DISTINCT FROM 'approved'
      ORDER BY req_no DESC LIMIT 80`, { sapCode }),
    selectRows(db, `
      SELECT ecn_no, status FROM rd_plm_ecns
      WHERE changes_json @> jsonb_build_array(jsonb_build_object('sap', $sapCode::text))
      ORDER BY ecn_date DESC NULLS LAST, ecn_no DESC LIMIT 80`, { sapCode }),
    publicCompanyPrices(db, base, allowCache),
  ]);
  const rmaRows = await selectRows(db, `
    SELECT rma_code, product_sap_code, root_cause_category, severity, status
    FROM rd_rma_feedbacks WHERE product_sap_code = ANY($codes::varchar[])
    ORDER BY rma_code DESC LIMIT 80`, { codes: [sapCode, ...genealogy.whereUsed.map((parent) => parent.sapCode)] });
  const files = documents.filter(visibility.accepts).map(fileProjection).filter((doc) => doc.id);
  const part = companyPart({ ...base, reuse_count: genealogy.whereUsed.length }, parameters.get(sapCode), cleansed.get(sapCode));
  part.parameters = detailParameters(part.parameters, cleansed.get(sapCode)?.approvedParameters);
  part.publicTierPrices = pricing;
  const avl = [
    ...objects(base.avl_json).map((supplier) => ({
      supplier: companySupplier(supplier.vendor), mpn: normalizeMpn(supplier.mpn),
      status: catalogEnum(supplier.status, AVL_STATUSES), ref: '',
    })),
    ...candidates.map((candidate) => ({
      supplier: companySupplier(candidate.supplier_name), mpn: normalizeMpn(candidate.mpn),
      status: catalogEnum(candidate.status, AVL_STATUSES), ref: catalogId(candidate.req_no),
    })),
  ];
  return {
    part,
    ecadKey: [part.manufacturer, part.mpn, part.packageCode].every(Boolean)
      ? [part.manufacturer, part.mpn, part.packageCode].join('|')
      : '',
    files,
    datasheetFileId: (files.find((doc) => doc.media === 'pdf' && doc.id === base.datasheet_file_id)
      ?? files.find((doc) => doc.media === 'pdf' && doc.category === 'spec'))?.id ?? null,
    whereUsed: genealogy.whereUsed,
    exLocked: genealogy.exLocked,
    avl,
    changes: changes.flatMap((row) => {
      const ref = catalogId(row.ecn_no);
      return ref ? [{ ref, status: catalogEnum(row.status, ['草稿', '评审中', '待推 SAP', '已生效', '已驳回']) }] : [];
    }),
    compliance: genealogy.certs.map(certSummary).filter((cert) => cert.ref),
    rma: rmaRows.flatMap((row) => {
      const ref = catalogId(row.rma_code);
      return ref ? [{
        ref, productSapCode: catalogId(row.product_sap_code), category: catalogEnum(row.root_cause_category, ['design', 'hardware', 'firmware', 'process', 'supplier', 'usage']),
        severity: catalogEnum(row.severity, ['minor', 'major', 'critical', 'safety']),
        status: catalogEnum(row.status, ['open', 'analyzing', 'action_assigned', 'verified', 'closed']),
      }] : [];
    }),
  };
}

async function publicCompanyPrices(db: Database, row: Row, allowCache: readonly PartProvider[]) {
  const mpn = normalizeMpn(row.mpn);
  const manufacturer = catalogManufacturer(row.mfr_brand);
  const providers = allowCache.filter((provider) => provider === 'digikey' || provider === 'mouser');
  if (!mpn || !manufacturer || !providers.length) return [];
  try {
    await db.sequelize.query(DELETE_EXPIRED_PART_CACHE);
    const prices = await selectRows(db, `
      SELECT provider, public_tier_prices_json FROM rd_plm_ext_part_cache
      WHERE provider = ANY($providers::text[]) AND upper(mpn) = $mpn AND lower(manufacturer) = lower($manufacturer)
        AND expires_at > NOW() AND public_tier_prices_json <> '[]'::jsonb
      ORDER BY fetched_at DESC, provider, external_part_no LIMIT 12`, { mpn, manufacturer, providers });
    for (const row of prices) {
      if (row.provider !== 'digikey' && row.provider !== 'mouser') continue;
      if (!providers.includes(row.provider)) continue;
      const tiers = storedPublicPrices(row.provider, row.public_tier_prices_json);
      if (tiers.length) return tiers;
    }
  } catch {
    // Catalog prices are optional for company parts.
  }
  return [];
}
