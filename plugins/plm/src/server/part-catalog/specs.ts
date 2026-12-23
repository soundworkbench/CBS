import { getCategoryRegistry, type CategoryRegistry } from '../plm/category-registry';
import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { runPgSelect } from '../sap-plm-service';
import { audit, cleanText, code, fail, positive, readPart, type Actor } from '../plm-media/common';
import { parseSapPartText } from '../parametric-lib/sap-part-auto-parser';
import { parseSiValue } from '../parametric-lib/si-unit-parser';
import { evaluate, extractLookupCandidate, searchKey } from './candidates';
import { parameter, type CatalogItem, type Parameter } from './providers/mapping';
import { publicItem, type Catalog } from './lookup';
import { invalidatePartFacets } from '../plm/parts-facet-cache';

const ref = z.object({ sap_code: code, id: positive, expected_lock_version: positive }).strict();
const draftInput = z.object({
  sap_code: code, expected_revision: z.number().int().nonnegative(),
  source: z.enum(['digikey_v4','mouser','lcsc','rule','manual']),
  override_conflicts: z.boolean().optional(),
  provider_part_id: z.string().max(255).default(''),
  manual: z.object({
    taxonomy_standard: z.enum(['digikey_v4','whole_machine','gb_iso_mech']),
    category_path: cleanText(255), manufacturer: cleanText(120), mpn: cleanText(120),
    spec_normalized: cleanText(300).refine(Boolean),
    parameters: z.array(z.object({ label: cleanText(120).refine(Boolean), value: cleanText(255).refine(Boolean) }).strict()).min(1).max(80),
  }).strict().optional(),
}).strict();

export function partHash(part: Record<string, unknown>) {
  return createHash('sha256').update(JSON.stringify([part.sap_code,part.name,part.product_type,part.spec,
    part.eng_lock_version,part.lifecycle,part.sap_deletion_flag])).digest('hex');
}

async function manualProposal(db: Database, part: Record<string, any>, input: NonNullable<z.infer<typeof draftInput>['manual']>) {
  const registry = await getCategoryRegistry(db);
  const { parameters, ...fields } = input;
  const parameters_json = parameters.map(p => parameter(p.label, p.value));
  const field = (key: string) => parameters_json.find(p => searchKey(p, registry) === key)?.valueText ?? '';
  return evaluate({
    ...fields, parameters_json, cleansing_source: 'manual', lifecycle_status: 'Unknown', provider_part_id: '',
    package_case: field('package_case'), mounting_type: field('mounting_type'), operating_temp: field('operating_temperature'),
    rohs_status: '', datasheet_url: null, catalog_photo_url: null,
  }, extractLookupCandidate(part.name, part.spec, registry), part.name);
}

export async function saveDraft(db: Database, actor: Actor, body: unknown, catalog: Catalog) {
  const input = draftInput.parse(body);
  const sap = input.sap_code;
  if (input.override_conflicts === true && input.source !== 'manual') {
    fail(400, 'INVALID_DRAFT', '仅手工草稿可覆盖冲突');
  }
  if ((input.source === 'manual') !== Boolean(input.manual)) fail(400,'INVALID_DRAFT','请核对草稿来源');
  const origin = await readPart(db, sap);
  const evaluated = input.manual ? await manualProposal(db, origin, input.manual)
    : await catalog.proposal(origin, input.source, input.provider_part_id);
  const overridden = input.source === 'manual' && input.override_conflicts === true ? evaluated.conflicts_json : [];
  // evaluate sets confidence to zero on conflict. Restore the normal manual value for independent review.
  const proposal = overridden.length ? { ...evaluated, conflicts_json: [], cleansing_confidence: 1 } : evaluated;
  const status = proposal.conflicts_json.length ? 'conflict' : 'external_draft';
  const saved = await db.sequelize.transaction(async (tx: unknown) => {
    const part = await readPart(db, sap, tx);
    const [previous] = await runPgSelect(db, `SELECT * FROM rd_plm_part_specs WHERE sap_code=$1
      ORDER BY revision DESC LIMIT 1 FOR UPDATE`, [sap], tx);
    if (partHash(origin) !== partHash(part) || (previous?.revision ?? 0) !== input.expected_revision) {
      fail(409, 'STALE_DRAFT', '物料或规格已变更，请刷新');
    }
    return insertDraft(db, tx, actor, part, input.expected_revision, proposal, status, overridden);
  });
  invalidatePartFacets(db);
  return saved;
}

export async function insertDraft(db: Database, tx: unknown, actor: Actor, part: Record<string, any>,
  revision: number, proposal: ReturnType<typeof evaluate>, status: 'pending_review' | 'external_draft' | 'conflict',
  overridden: readonly string[] = []) {
  const sap = part.sap_code;
  await runPgSelect(db, `UPDATE rd_plm_part_specs SET superseded_at=now(),lock_version=lock_version+1
    WHERE sap_code=$1 AND superseded_at IS NULL AND cleansing_status <> 'approved'`, [sap], tx);
  const [row] = await runPgSelect(db, `INSERT INTO rd_plm_part_specs
    (sap_code,revision,taxonomy_standard,category_path,manufacturer,mpn,package_case,mounting_type,
     rohs_status,lifecycle_status,operating_temp,datasheet_url,catalog_photo_url,parameters_json,
     spec_normalized,cleansing_status,cleansing_source,provider_part_id,cleansing_confidence,
     conflicts_json,input_hash,proposed_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20::jsonb,$21,$22)
    RETURNING *`, [sap, revision + 1, proposal.taxonomy_standard, proposal.category_path,
    proposal.manufacturer, proposal.mpn, proposal.package_case, proposal.mounting_type, proposal.rohs_status,
    proposal.lifecycle_status, proposal.operating_temp, proposal.datasheet_url, proposal.catalog_photo_url,
    JSON.stringify(proposal.parameters_json), proposal.spec_normalized, status, proposal.cleansing_source,
    proposal.provider_part_id, proposal.cleansing_confidence, JSON.stringify(proposal.conflicts_json), partHash(part), actor.userId], tx);
  await audit(db, tx, actor, sap, 'spec.draft', { revision },
    { revision: row.revision, cleansing_status: status, spec_normalized: row.spec_normalized, lock_version: row.lock_version,
      ...(overridden.length ? { overridden_conflicts: overridden } : {}) });
  return { ...publicItem(row), id: Number(row.id) };
}

function widthPackage(value: string) {
  const match = /^([1-9]\d{0,2})-(SOIC|SOP|SSOP|TSSOP|MSOP)\s*\((\d\.\d{2,4})"\s*,\s*(\d{1,2}(?:\.\d{1,3})?)\s*mm\s+Width\)$/i.exec(value);
  if (!match) return;
  const [, pins, family, inches, mm] = match;
  if (+pins < 2 || +pins % 2 || +mm <= 0 || +inches <= 0 || Math.abs(+inches * 25.4 - +mm) > 0.05) return;
  return `${family.toUpperCase()}-${pins}`;
}

function exactLeafCategory(categoryPath: string | null | undefined, registry: CategoryRegistry): string | undefined {
  const trimmed = (categoryPath ?? '').trim();
  if (!trimmed) return undefined;
  const byCode = registry.leaves.get(trimmed);
  if (byCode) return byCode.code;
  for (const leaf of registry.leaves.values()) {
    if (leaf.name === trimmed) return leaf.code;
  }
  return undefined;
}

async function publishParameters(db: Database, tx: unknown, sap: string, spec: CatalogItem, name: string, confidence: number, registry: CategoryRegistry) {
  const category = exactLeafCategory(spec.category_path, registry)
    ?? parseSapPartText({ name: spec.category_path + ' ' + name, spec: spec.spec_normalized }, registry).category_code
    ?? spec.taxonomy_standard;
  const templates = await runPgSelect(db, 'SELECT * FROM rd_plm_param_templates WHERE category_code=$1 AND is_enabled', [category], tx);
  const keys = new Set<string>();
  for (const p of spec.parameters_json as Parameter[]) {
    const mapped = searchKey(p, registry, category) ?? standardKey(p, spec);
    // Store absolute tolerances in farads so percentage filters cannot match them.
    const absolute = mapped === 'tolerance_pct' && (category === 'capacitor_mlcc' || category === 'capacitor_elec')
      && /^±\s*\d+(?:\.\d+)?\s*pF$/.test(p.valueText);
    const key = absolute ? 'tolerance_f' : mapped;
    if (registry.disabled.has(category + ':' + key)) fail(409, 'DISABLED_PARAMETER', '参数已停用');
    if (keys.has(key)) fail(409, 'DUPLICATE_PARAMETER', '参数重复，请核对规格');
    keys.add(key);
    const template = templates.find(t => t.param_key === key);
    let value = p.valueText;
    const widthCase = key === 'package_case' && spec.cleansing_source === 'digikey_v4' ? widthPackage(value) : undefined;
    if (key === 'package_case') value = widthCase ?? value.replace(/\s*\(\d{4} Metric\)$/i, '');
    const options = template?.data_type === 'enum' ? template.enum_options_json : [];
    if (options.length && !options.includes(value) && !widthCase) {
      fail(409, 'INVALID_ENUM', '参数与分类模板不符');
    }
    const numeric = absolute || template?.data_type === 'number_si';
    const si = numeric ? parseSiValue(value, absolute ? 'F' : template!.base_unit) : null;
    if (numeric && !si) fail(409, 'INVALID_UNIT', '参数单位不符');
    // A confirmed key is protected from subsequent bulk auto-parsing, just like manual engineering data.
    const rows = await runPgSelect(db, `INSERT INTO rd_plm_part_params
      (sap_code,category_code,param_key,raw_display_value,numeric_base_value,unit,source,confidence,updated_by_name,
       lock_version,created_at,updated_at,"createdAt","updatedAt")
      VALUES ($1,$2,$3,$4,$5,$6,'manual',$7,'规格核准',1,now(),now(),now(),now())
      ON CONFLICT(sap_code,param_key) DO UPDATE SET raw_display_value=excluded.raw_display_value,
        numeric_base_value=excluded.numeric_base_value,unit=excluded.unit,source='manual',confidence=excluded.confidence,
        lock_version=rd_plm_part_params.lock_version+1,updated_at=now(),"updatedAt"=now(),updated_by_name='规格核准'
      WHERE rd_plm_part_params.category_code=excluded.category_code AND rd_plm_part_params.source='auto_parsed'
      RETURNING param_key`, [sap,category,key,value,si?.numeric_base_value ?? p.siBaseValue,si?.base_unit ?? p.unit,confidence],tx);
    if (!rows.length) {
      const [existing] = await runPgSelect(db, `SELECT * FROM rd_plm_part_params
        WHERE sap_code=$1 AND param_key=$2 FOR UPDATE`, [sap,key], tx);
      if (existing?.category_code !== category || existing.raw_display_value !== value) {
        fail(409,'PARAM_CONFLICT','现有工程参数不同，请先人工核对');
      }
    }
  }
  if (!keys.size) fail(409,'EMPTY_PARAMETERS','缺少可核准参数');
}

function standardKey(p: Parameter, spec: CatalogItem) {
  const key = p.parameterId == null ? p.parameterText : String(p.parameterId);
  const label = p.parameterId == null ? key : spec.cleansing_source + '_' + key;
  if (!label || label.length > 64) fail(409,'INVALID_PARAMETER','参数标识不符合要求');
  return label;
}

export async function approve(db: Database, actor: Actor, body: unknown, batch: boolean) {
  const refs = batch ? z.object({ items: z.array(ref).min(1).max(50) }).strict().parse(body).items : [ref.parse(body)];
  if (new Set(refs.map(i => i.sap_code)).size !== refs.length) fail(400,'DUPLICATE_PART','批次内料号重复');
  const registry = await getCategoryRegistry(db);
  const res = await db.sequelize.transaction(async (tx: unknown) => {
    const approved = [];
    for (const item of refs.sort((a,b) => a.sap_code.localeCompare(b.sap_code))) {
      const sap = item.sap_code;
      const part = await readPart(db, sap, tx);
      const [draft] = await runPgSelect(db, `SELECT * FROM rd_plm_part_specs WHERE id=$1 AND sap_code=$2
        AND lock_version=$3 AND superseded_at IS NULL AND cleansing_status <> 'approved' FOR UPDATE`,
      [item.id, sap, item.expected_lock_version], tx);
      if (!draft || draft.input_hash !== partHash(part)) fail(409, 'STALE_DRAFT', '物料或草稿已变更，请重新核对');
      if (draft.proposed_by === actor.userId) fail(403, 'DISTINCT_REVIEWER', '请由另一位工程师核准');
      if (!['external_draft','pending_review'].includes(draft.cleansing_status) || draft.conflicts_json.length || draft.cleansing_confidence < 0.95) {
        fail(409,'REVIEW_REQUIRED','草稿存在冲突或置信度不足');
      }
      await publishParameters(db, tx, sap, draft as CatalogItem, part.name, draft.cleansing_confidence, registry);
      await runPgSelect(db, `UPDATE rd_plm_part_specs SET superseded_at=now(),lock_version=lock_version+1
        WHERE sap_code=$1 AND superseded_at IS NULL AND cleansing_status='approved'`, [sap], tx);
      const [updated] = await runPgSelect(db, `UPDATE rd_plm_part_specs SET approved_by=$1,approved_at=now(),
        cleansing_status='approved',lock_version=lock_version+1 WHERE id=$2 AND lock_version=$3 RETURNING *`,
      [actor.userId,item.id,item.expected_lock_version], tx);
      if (!updated) fail(409,'STALE_DRAFT','草稿已变更');
      await audit(db, tx, actor, sap, 'spec.approve', { cleansing_status: draft.cleansing_status, lock_version: draft.lock_version },
        { cleansing_status: 'approved', revision: draft.revision, spec_normalized: draft.spec_normalized,
          parameters_json: draft.parameters_json, lock_version: updated.lock_version });
      approved.push({ sap_code: sap, revision: updated.revision });
    }
    return { approved };
  });
  invalidatePartFacets(db);
  return res;
}
