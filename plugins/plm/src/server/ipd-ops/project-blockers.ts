import type { Database } from '@nocobase/database';
import { findProjectDownstreamReference } from '../rd-project-archive-guard';
import { resolveProjectEligibleMaterialCodes } from '../ipd/plm-link-verifier';
import { toPlain } from './errors';

type Row = Record<string, any>;

export async function projectBlockers(db: Database, project: Row, nodes: Row[], transaction: unknown) {
  const code = String(project.work_item_id);
  const found = new Set<string>();
  const product = project.planning_product_code;
  const materials = await resolveProjectEligibleMaterialCodes(db, product, { transaction });
  const keys = [...new Set([code, ...materials])];
  const checks: [string, string, Row][] = [
    ...Object.entries({ tasks: '任务', issues: '问题', risks: '风险', requirements: '需求', timesheets: '工时' })
      .map(([name, label]): [string, string, Row] => ['rd_ipd_' + name, label, { project_id: code }]),
    ['rd_ipd_formal_review_rounds', '正式评审轮次', { project_id: code }],
    ['rd_ipd_formal_review_items', '正式评审会签', { project_id: code }],
    ['rd_ipd_project_contexts', '项目定稿基线', { project_id: code }],
    ['rd_ipd_review_findings', '评审发现', { project_id: code }],
    ['rd_plm_draft_boms', '草稿 EBOM', { project_id: code }],
    ...['launch_plans', 'value_propositions', 'sales_kits', 'first_orders']
      .map((name): [string, string, Row] => ['rd_gtm_' + name, 'GTM', { project_id: project.id }]),
    ['rd_test_plans', '测试计划', { project_id: code }],
    ['rd_prereview_runs', '审批评审', { project_work_item_id: code }],
    ['rd_node_deliverables', 'BOM/图档或交付物', { project_work_item_id: code }],
    ['rd_node_comments', '节点评论', { project_work_item_id: code }],
    ['rd_product_project_links', '产品绑定', { project_work_item_id: code }],
    ['rd_plm_quality_issues', '质量问题', { project_work_item_id: code }],
    ['rd_plm_bom_baselines', 'BOM', { product_id: keys }],
    ['rd_plm_bom_baselines', 'BOM', { material: keys }],
    ['rd_plm_bom_headers', 'BOM', { material: keys }],
    ['rd_plm_cad_files', '图档', { sap_code: keys }],
    ['rd_plm_files', '图档', { sap_code: keys }],
    ['rd_plm_ecrs', '工程变更 ECR', { project_name: [project.name, code] }],
    ['rd_plm_ecrs', '工程变更 ECR', { product_model: keys }],
    ['rd_plm_ecns', '工程变更 ECN', { feishu_proj_id: code }],
  ];
  const softDeletable = new Set(['rd_ipd_tasks', 'rd_ipd_issues', 'rd_ipd_risks']);
  for (const [table, label, where] of checks) {
    const model = db.getCollection(table)?.model;
    if (!model || found.has(label)) continue;
    if (softDeletable.has(table)) {
      const tasks = table === 'rd_ipd_tasks';
      const attributes = tasks ? ['id', 'deleted_at', 'status'] : ['id', 'deleted_at'];
      const rows = await model.findAll({ where, transaction, attributes });
      if (rows.map(toPlain).some(row => !row.deleted_at && !(tasks && row.status === 'cancelled'))) found.add(label);
    } else if (await model.findOne({ where, transaction, attributes: ['id'] })) {
      found.add(label);
    }
  }

  const checklists = await db.getCollection('rd_prereview_checklists')?.model.findAll({
    where: { project_work_item_id: code }, transaction, lock: true,
  });
  if (checklists?.map(toPlain).some(r => r.is_checked || r.checked_at || r.evidence_note ||
    (r.verdict && r.verdict !== 'pending'))) found.add('审批评审');
  const active = nodes.filter(n => !n.archived && !n.deleted_at);
  const activeLeafCount = active.filter(n => !n.is_summary && ['in_progress', 'doing'].includes(n.status)).length;
  if (activeLeafCount > 1 || active.some(n =>
    (n.source !== 'native' && !(project.source === 'meegle' && n.source === 'meegle')) ||
    Boolean(n.raw_json?.af || n.raw_json?.as || n.raw_json?.dv?.some((item: Row) => item.f?.length)) ||
    Boolean(n.actual_end) ||
    Boolean(n.completed_at) ||
    Number(n.progress_done ?? 0) > 0 ||
    Number(n.actual_progress ?? 0) > 0 ||
    !['not_started', 'in_progress', 'doing', 'skipped'].includes(String(n.status ?? ''))
  )) found.add('已有流程进展');
  const targets = new Set(nodes.map(n => String(n.id)));
  const cards = await db.getCollection('rd_feishu_approval_cards')?.model.findAll({
    where: { target_type: 'ipd_review' }, attributes: ['target_id'], transaction,
  });
  if (cards?.some(r => {
    const target = String(toPlain(r).target_id);
    return targets.has(target) || target === code || target.startsWith(code + ':') || target.startsWith(code + '/');
  })) found.add('审批评审');

  // ECRs can identify the project solely by an affected product. ECNs carry impact in JSON.
  const related = (value: unknown): boolean => Array.isArray(value) ? value.some(related)
    : value != null && typeof value === 'object' ? Object.values(value).some(related)
    : typeof value === 'string' && keys.includes(value);
  for (const [table, label, attributes] of [
    ['rd_plm_ecrs', '工程变更 ECR', ['affected_products_json', 'target_materials_json']],
    ['rd_plm_ecns', '工程变更 ECN', ['impact_json', 'changes_json']],
  ] as const) {
    if (found.has(label)) continue;
    const rows = await db.getCollection(table)?.model.findAll({ attributes, transaction, raw: true });
    if (rows?.some(row => attributes.some(field => related(toPlain(row)[field])))) found.add(label);
  }
  const downstream = await findProjectDownstreamReference(db, code, project, { transaction });
  if (downstream.referenced) found.add('项目基线、评审或下游业务记录');
  return [...found];
}
