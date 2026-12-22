import type { Database } from '@nocobase/database';
import { z } from 'zod/v4';
import { PLM_BOM_READ_ROLES } from '../../../shared/access-control/roles';
import { normalizeComplaintLine } from '../../../shared/ipd-ops/complaints';
import { parseJsonArray, requireCollection, toPlainRow } from '../../ipd/ipd-error';
import { catalogLeadTime } from '../../part-selector/projection';
import { getBom } from '../../plm/bom-service';
import { PlmServiceError } from '../../plm/common';
import { listEcns } from '../../plm/ecn-service';
import { projectScope } from '../../project-scope';
import { runPgSelect } from '../../sap-plm-service';
import { TEST_MGMT_READ_ALLOWED_ROLES } from '../../test-mgmt/errors';
import { getTestCoverageReport } from '../../test-mgmt/service';
import { McpServiceError } from '../types';
import { id, readTool, text } from './domain-tool';
import { projectRow } from './ipd-agent';

const materialQuery = z.strictObject({
  query: text.optional(), material_codes: z.array(text).min(1).max(100).optional(),
  only_stagnant: z.boolean().default(false), limit: id.max(100).default(20),
});

async function materials(db: Database, input: z.infer<typeof materialQuery>, financial: boolean) {
  // Inventory is a PostgreSQL mirror. Use the same age/usage rule as the deadstock view.
  const rows = await runPgSelect(db, `
    WITH matches AS (
      SELECT p.sap_code,p.name,p.spec,p.lifecycle,p.unit,p.avl_json,
        i.total_stock_qty,i.plant_summary_json,
        COALESCE(i.total_stock_qty>0 AND (i.aging_days>=180 OR i.bom_usage_count=0),false) AS stagnant
        ${financial ? ',i.unit_cost,i.currency' : ''}
      FROM rd_plm_parts p LEFT JOIN rd_plm_part_inventory i ON i.sap_code=p.sap_code
      WHERE ($1::text[] IS NULL OR p.sap_code=ANY($1::text[]))
        AND strpos(lower(concat_ws(' ',p.sap_code,p.name,p.spec)),lower($2::text))>0
    ), page AS (
      SELECT * FROM matches WHERE NOT $3::boolean OR stagnant ORDER BY sap_code LIMIT $4
    )
    SELECT page.*, (
      SELECT c.lead_time_text FROM rd_plm_ext_part_cache c
      WHERE c.expires_at>now() AND c.lead_time_text<>'' AND c.mpn<>'' AND c.mpn IN (
        SELECT a->>'mpn' FROM jsonb_array_elements(page.avl_json::jsonb) a WHERE a->>'status'='approved'
      ) ORDER BY c.fetched_at DESC LIMIT 1
    ) AS lead_time FROM page ORDER BY sap_code`,
  [input.material_codes ?? null, input.query ?? '', input.only_stagnant, input.limit]);
  const items = rows.map(row => ({
    material_code: row.sap_code, name: row.name, spec: row.spec, lifecycle: row.lifecycle, unit: row.unit,
    total_stock_qty: row.total_stock_qty, is_stagnant: row.stagnant, lead_time: catalogLeadTime(row.lead_time) || null,
    plants: parseJsonArray<Record<string, unknown>>(row.plant_summary_json)
      .map(({ plant, total_stock_qty, unrestricted_qty, quality_qty }) =>
        ({ plant, total_stock_qty, unrestricted_qty, quality_qty })),
    ...(financial && { unit_cost: row.unit_cost, currency: row.currency }),
  }));
  return { items, total: items.length };
}

const selectors = { project_id: text.optional(), product_code: text.optional() };
const bomQuery = z.strictObject({
  ...selectors, parent_material_code: text.optional(), plant: text.optional(), bom_mode: z.enum(['draft', 'sap', 'diff']),
}).refine(v => [v.project_id, v.product_code, v.parent_material_code].filter(Boolean).length === 1);

async function resolveProduct(db: Database, input: { project_id?: string; product_code?: string; parent_material_code?: string }) {
  const project = input.project_id ? await projectRow(db, input.project_id) : undefined;
  const planning = input.product_code ?? String(project?.planning_product_code ?? '').trim();
  const products = db.getCollection('rd_products');
  const product = products && (planning || input.parent_material_code)
    ? toPlainRow(await products.model.findOne({
      where: planning ? { product_code: planning } : { primary_sap_code: input.parent_material_code },
    })) : {};
  const material = input.parent_material_code ?? (String(product.primary_sap_code ?? '').trim() || planning);
  const code = planning || String(product.product_code ?? '').trim() || material;
  return { material, code };
}

type Component = { parent: string; material_code: string; qty: number; unit: string };

function compareComponents(draft: Component[], sap: Component[]) {
  // Sum duplicate component positions within each assembly, keeping units distinct.
  const totals = new Map<string, Omit<Component, 'qty'> & { draft_qty: number; sap_qty: number }>();
  function add(rows: Component[], side: 'draft_qty' | 'sap_qty') {
    for (const { parent, material_code, qty, unit } of rows) {
      const key = JSON.stringify([parent, material_code, unit]);
      const item = totals.get(key) ?? { parent, material_code, unit, draft_qty: 0, sap_qty: 0 };
      item[side] += qty;
      totals.set(key, item);
    }
  }
  add(draft, 'draft_qty');
  add(sap, 'sap_qty');
  return [...totals.values()].filter(item => item.draft_qty !== item.sap_qty).map(item => ({
    ...item, change: !item.sap_qty ? 'added' : !item.draft_qty ? 'removed' : 'modified',
  }));
}

async function engineeringBom(db: Database, input: z.infer<typeof bomQuery>) {
  const { project_id, bom_mode } = input;
  const { material, code } = await resolveProduct(db, input);
  const scope = projectScope(db);
  const visible = await scope?.visible();
  let sap: Component[] = [];
  if (bom_mode !== 'draft') {
    if (!material || material === '__default__') throw new McpServiceError('BOM_NOT_FOUND', 404, '缺少关联的母件编码');
    let response;
    try {
      response = await getBom(db, material, { plant: input.plant, maxDepth: 10 });
    } catch (err) {
      if (
        (err instanceof PlmServiceError && (err.status === 404 || err.code === 'BOM_NOT_FOUND')) ||
        (err && typeof err === 'object' && (err as { code?: unknown }).code === 'BOM_NOT_FOUND')
      ) {
        throw new McpServiceError('BOM_NOT_FOUND', 404, '未找到对应的 SAP BOM');
      }
      throw err;
    }
    if (response.bom.dataSource !== 'sap_live' || response.bom.material !== material) {
      throw new McpServiceError('BOM_NOT_FOUND', 404, '未找到对应的 SAP BOM');
    }
    const rows = response.rows.map(r => ({
      level: r.lvl, parent: r.parentMaterial ?? '', material_code: r.sap, name: r.part?.name,
      qty: r.qty, unit: r.unit, item_no: r.itemNo, plant: r.plant,
    }));
    if (bom_mode === 'sap') return { bom_mode, material, rows, truncated: response.truncated };
    if (response.truncated) throw new McpServiceError('BOM_TRUNCATED', 409, '无法用不完整的 SAP BOM 比较差异');
    sap = rows.filter(r => r.level > 0);
  }
  const headers = await requireCollection(db, 'rd_plm_draft_boms').model.findAll({
    where: project_id ? { project_id } : { planning_model_code: code }, order: [['id', 'DESC']],
  });
  const drafts = headers.map(toPlainRow).filter(h => (!h.project_id || !visible || visible.codes.has(String(h.project_id)))
    && (bom_mode !== 'diff' || !h.planning_model_code || h.planning_model_code === code));
  const items = [];
  for (const header of drafts) {
    const records = await requireCollection(db, 'rd_plm_draft_bom_rows').model.findAll({
      where: { draft_bom_id: header.id }, order: [['sort_order', 'ASC'], ['id', 'ASC']],
    });
    const lines = records.map(toPlainRow);
    const part = (r: Record<string, unknown>) => String(r.sap_code || r.temp_part_code || ('draft-' + r.id));
    const codes = new Map(lines.map(r => [String(r.id), part(r)]));
    const rows = lines.map(r => ({
      id: r.id, parent_row_id: r.parent_row_id, item_no: r.item_no, name: r.part_name, spec: r.spec,
      parent: codes.get(String(r.parent_row_id)) ?? material, material_code: part(r), qty: Number(r.qty), unit: String(r.unit),
    }));
    items.push({ draft_code: header.draft_code, version: header.version, status: header.status,
      ...(bom_mode === 'draft' ? { rows } : { differences: compareComponents(rows, sap) }) });
  }
  return { bom_mode, material, items, total: items.length };
}

export const engineeringTools = [
  readTool({
    name: 'eng_materials_search', targetEntity: 'rd_plm_parts', description: '查询物料规格、生命周期、库存、呆滞标记及本地交期。',
  }, materialQuery, (db, input, auth) => materials(db, input, auth.canViewFinancials)),

  readTool({
    name: 'eng_bom_get', targetEntity: 'rd_plm_bom_headers', allowedRoles: PLM_BOM_READ_ROLES,
    description: '按项目、产品或母件编码查询草稿、多级 SAP BOM 或草稿相对 SAP 的差异。',
  }, bomQuery, engineeringBom),

  readTool({
    name: 'eng_ecn_list', targetEntity: 'rd_plm_ecns', description: '分页查询可见变更单，可按项目或产品及状态筛选。',
  }, z.strictObject({
    ...selectors, status: text.optional(), page: id.max(100000).default(1), limit: id.max(100).default(20),
  }).refine(v => !(v.project_id && v.product_code)),
  async (db, input) => {
    const { page, limit } = input;
    const product = input.project_id || input.product_code ? await resolveProduct(db, input) : undefined;
    const visible = await projectScope(db)?.visible();
    const { items: all } = await listEcns(db);
    const matches = all.filter(e => {
      if (input.status && input.status !== e.status) return false;
      if (e.feishuProjId) {
        if (visible && !visible.codes.has(e.feishuProjId)) return false;
        if (input.project_id) return e.feishuProjId === input.project_id;
      }
      if (!product) return !visible || !!e.feishuProjId;
      return !!product.code && e.changes.some(c => c.sap === product.code || c.sap === product.material);
    });
    const items = matches.slice((page - 1) * limit, page * limit).map(e => ({
      ecn_no: e.id, reason: e.title, status: e.status,
      changes: e.changes.map(c => ({ material_code: c.sap, operation: c.op, description: c.desc,
        before: c.fromRev ?? null, after: c.toRev ?? null })),
      signoffs: e.ccbSignoffs?.map(({ dept, decision }) => ({ dept, decision })),
      steps: e.steps.map(({ name, state }) => ({ name, state })),
    }));
    return { items, total: matches.length, page, limit };
  }),

  readTool({
    name: 'ipd_rtm_and_complaints_get', targetEntity: 'rd_ipd_requirements', allowedRoles: TEST_MGMT_READ_ALLOWED_ROLES,
    description: '查询项目需求覆盖率、无用例需求和同产线历史客诉的根因与纠正措施。',
  }, z.strictObject({ project_id: text, product_line: text.optional(), keyword: text.optional() }),
  async (db, { project_id, product_line, keyword }) => {
    const project = await projectRow(db, project_id);
    const line = normalizeComplaintLine(String(project.product_line || project.line_name || ''));
    const requested = product_line ? normalizeComplaintLine(product_line) : line;
    if (line && line !== requested) throw new McpServiceError('INVALID_INPUT', 400, '产线与项目不匹配');
    const report = await getTestCoverageReport(db, { projectId: project_id });
    const rtm = report.rows.map(r => ({
      requirement_id: r.reqId, code: r.reqCode, title: r.reqTitle, case_count: r.linkedCasesCount,
      latest_result: r.latestResult, status: r.coverageStatus,
    }));
    const issues = requested ? await requireCollection(db, 'rd_ipd_issues').model.findAll({
      where: { source_type: 'customer_complaint' }, order: [['id', 'DESC']],
    }) : [];
    const complaints = issues.map(toPlainRow).filter(r => !r.deleted_at &&
      normalizeComplaintLine(String(r.product_line ?? '')) === requested &&
      (!keyword || [r.title, r.root_cause, r.corrective_action].some(v =>
        String(v ?? '').toLowerCase().includes(keyword.toLowerCase()))))
      .map(r => ({ issue_code: r.issue_code, title: r.title, root_cause: r.root_cause, corrective_action: r.corrective_action }));
    return { project_id, product_line: requested, coverage_rate: report.kpis.reqCoverageRate,
      total_requirements: report.totalRequirements, linked_count: report.linkedCount, linked_rate: report.kpis.linkedRate,
      covered_count: report.coveredCount, rtm, uncovered: rtm.filter(r => r.status === 'uncovered'), complaints };
  }),
];
