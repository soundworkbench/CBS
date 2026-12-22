import type { Database } from '@nocobase/database';
import { parseJsonObject, toPlainRow } from './ipd-error';
import { resolveProjectEligibleMaterialCodes } from './plm-materials';
import type { AutoRuleEvalResult } from './plm-link-verifier';

type Row = Record<string, unknown>;

export function isReleaseReview(node: Row): boolean {
  if (node.node_type === 'activity') return false;
  const raw = parseJsonObject(node.raw_json);
  const key = String(node.node_key ?? raw?.k ?? '').trim();
  const code = String(node.code || raw?.t || '').trim();
  if (key === 'node_6_15' || code === '6.15') return true;
  if (/^node_\d+_/.test(key)) return false;
  return raw?.preReviewStage === 'MP' || key === 'gate_tr6' || key === 'gate_ga' || code === 'MP';
}

export async function evaluateReleaseBom(
  db: Database,
  project: Row,
  txOpts: Row = {},
): Promise<AutoRuleEvalResult> {
  const base = { rule: 'ebom_frozen' as const, label: 'SAP 正式 BOM 基线已冻结', passed: false, refIds: [] };
  const product = String(project.planning_product_code ?? '').trim();
  if (!product) return { ...base, code: 'PLM_LINK_MISSING', detail: '项目未关联规划产品编码，无法确认 SAP 正式 BOM 基线' };
  const baselines = db.getCollection('rd_plm_bom_baselines');
  const headers = db.getCollection('rd_plm_bom_headers');
  if (!baselines || !headers) {
    return { ...base, code: 'PLM_COLLECTION_MISSING', detail: '缺少 SAP BOM 抬头或冻结基线数据集' };
  }

  const materials = await resolveProjectEligibleMaterialCodes(db, product, txOpts);
  const rows = await headers.model.findAll({ where: { material: [...materials] }, ...txOpts });
  const sap = new Map<string, string>();
  for (const row of rows) {
    const h = toPlainRow(row);
    if (h.bom_key && (h.data_source ?? 'sap_live') === 'sap_live') sap.set(String(h.bom_key), String(h.material));
  }
  const candidates = sap.size ? await baselines.model.findAll({
    where: { stage_tag: 'MP', material: [...materials] }, ...txOpts,
  }) : [];
  const refIds: string[] = [];
  for (const row of candidates) {
    const b = toPlainRow(row);
    const owner = b.project_id ?? b.project_work_item_id;
    if (owner && owner !== project.work_item_id) continue;
    // SAP freezes store the header key as product_id and, on newer rows, bom_key.
    const key = String(b.bom_key || b.product_id || '');
    if (sap.get(key) === b.material && b.baseline_no) refIds.push(String(b.baseline_no));
  }
  return {
    ...base, passed: refIds.length > 0, refIds,
    detail: refIds.length
      ? `已冻结 ${refIds.length} 份 SAP 正式 BOM 的 MP 基线（${refIds.slice(0, 3).join('、')}）`
      : '请先为本项目关联的 SAP 正式 BOM 冻结 MP 基线',
  };
}
