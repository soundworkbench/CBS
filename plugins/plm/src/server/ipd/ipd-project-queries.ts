import { catalogKey, orderedTemplates, STANDARD_IPD_TEMPLATE_KEY } from '../../shared/ipd/templateCatalog';
import { projectPlans } from './stage-baseline-service';
import type { Database } from '@nocobase/database';
import { IpdServiceError, parseJsonArray, parseJsonObject, toPlainRow } from './ipd-error';
import {
  completionRates, mapAuditRow, mapCommentRow, mapCriterionRow, mapDeliverableRow, mapProjectRow, mapWorkflowNodeRow,
} from './ipd-mappers';
import {
  BUILTIN_IPD_TEMPLATES, DEFAULT_IPD_PDP_TEMPLATE, DEFAULT_IPD_TEMPLATE_KEY, mapTemplateRow, loadIpdTemplate,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
} from './pmo-prereview-seed';
import { resolveProjectEligibleMaterialCodes } from './plm-link-verifier';
import { applyReviewReferences, projectTemplateKey, resolveNodeDeliverables } from './node-deliverables';
import { projectScope } from '../project-scope';
import { identifier } from '../meegle-writeback/contract';
import { projectSchedules } from '../project-release';
import { isPostgresDb } from '../sap-plm-service';

const LANE_LABELS: Record<string, string> = {
  gate: '评审关口',
  biz: '市场与业务',
  eng: '研发与工程',
  mfg: '制造与供应链',
};

export async function listIpdTemplates(db: Database) {
  const tplCol = db.getCollection('rd_ipd_templates');
  const rows = tplCol
    ? await tplCol.model.findAll({ where: { is_active: true }, order: [['id', 'ASC']] })
    : [];
  const rawTemplates =
    rows.length > 0
      ? rows.map((r) => mapTemplateRow(toPlainRow(r)))
      : [...BUILTIN_IPD_TEMPLATES];
  if (!rawTemplates.some(t => catalogKey(t.templateKey) === STANDARD_IPD_TEMPLATE_KEY)) {
    rawTemplates.push(DEFAULT_IPD_PDP_TEMPLATE);
  }
  const hasStandard = rawTemplates.some(t => t.templateKey === STANDARD_IPD_TEMPLATE_KEY);
  const templates = orderedTemplates(rawTemplates
    .filter(t => !hasStandard || t.templateKey !== DEFAULT_IPD_TEMPLATE_KEY)
    .map(t => ({ ...t, templateKey: catalogKey(t.templateKey) })));
  return { templates, defaultTemplateKey: templates[0]?.templateKey ?? PRODUCT_DEV_FLOW_TEMPLATE_KEY };
}

async function listAvailablePlmArtifacts(db: Database, productCode: string | null) {
  const candidates: Array<{
    deliverableName: string;
    artifactKind: string;
    artifactRefId: string;
    autoCheckRule?: string | null;
    note?: string | null;
    previewStatus?: 'pass' | 'block' | 'pending';
  }> = [];

  const cleanCode = typeof productCode === 'string' ? productCode.trim() : '';
  if (!cleanCode) {
    return candidates;
  }

  const eligibleCodes = await resolveProjectEligibleMaterialCodes(db, cleanCode);
  const eligibleList = Array.from(eligibleCodes);
  const usePgSql =
    isPostgresDb(db) && Boolean(db.sequelize && typeof db.sequelize.query === 'function');

  const extractRows = (res: unknown): Array<Record<string, any>> => {
    if (!Array.isArray(res)) return [];
    const first = res[0];
    return Array.isArray(first)
      ? (first as Array<Record<string, any>>)
      : (res as Array<Record<string, any>>);
  };

  const baselinesCol = db.getCollection('rd_plm_bom_baselines');
  const filesCol = db.getCollection('rd_plm_files');
  const pkgCol = db.getCollection('rd_plm_release_packages');

  const [baselineRows, fileRows, pkgRows] = await Promise.all([
    baselinesCol && eligibleList.length > 0
      ? usePgSql
        ? db.sequelize
            .query(
              `SELECT id, baseline_no, material, product_id, name, stage_tag
               FROM rd_plm_bom_baselines
               WHERE material = ANY($1::text[])
                  OR UPPER(COALESCE(product_id, '')) = UPPER($2)
               ORDER BY id DESC
               LIMIT 50`,
              { bind: [eligibleList, cleanCode] },
            )
            .then(extractRows)
        : baselinesCol.model.findAll({ order: [['id', 'DESC']] }).then((r) => r.map(toPlainRow))
      : Promise.resolve<Array<Record<string, any>>>([]),
    filesCol && eligibleList.length > 0
      ? usePgSql
        ? db.sequelize
            .query(
              `SELECT file_id, sap_code, file_name, file_category, version, lifecycle, signoff_locked
               FROM rd_plm_files
               WHERE sap_code = ANY($1::text[])
                 AND COALESCE(lifecycle, '') <> '已作废'
                 AND COALESCE(signoff_locked, FALSE) = FALSE
               ORDER BY id DESC
               LIMIT 50`,
              { bind: [eligibleList] },
            )
            .then(extractRows)
        : filesCol.model
            .findAll({
              where: { sap_code: eligibleList },
              order: [['id', 'DESC']],
              limit: 50,
            })
            .then((r) => r.map(toPlainRow))
      : Promise.resolve<Array<Record<string, any>>>([]),
    pkgCol
      ? pkgCol.model
          .findAll({
            where: { status: 'active' },
            order: [['id', 'DESC']],
            limit: 100,
          })
          .then((r) => r.map(toPlainRow))
      : Promise.resolve<Array<Record<string, any>>>([]),
  ]);

  for (const row of baselineRows) {
    const refId = String(row.baseline_no ?? row.id ?? '').trim();
    if (!refId) continue;
    const mat = String(row.material ?? '').trim();
    const pid = String(row.product_id ?? '').trim();
    const belongs =
      eligibleCodes.has(mat) || (pid && pid.toUpperCase() === cleanCode.toUpperCase());
    if (!belongs) continue;
    candidates.push({
      deliverableName: `${String(row.stage_tag ?? 'EBOM')} 基线 · ${String(row.name ?? refId)}`,
      artifactKind: 'ebom_baseline',
      artifactRefId: refId,
      autoCheckRule: 'ebom_frozen',
      note: mat ? `关联料号 ${mat}` : pid ? `产品 ${pid}` : null,
      // All records persisted in rd_plm_bom_baselines are frozen EBOM baselines
      previewStatus: 'pass',
    });
  }

  for (const row of fileRows) {
    const refId = String(row.file_id ?? '').trim();
    if (!refId) continue;
    const sap = String(row.sap_code ?? '').trim();
    if (!eligibleCodes.has(sap)) continue;
    const lifecycle = String(row.lifecycle ?? '');
    if (lifecycle === '已作废' || row.signoff_locked === true) continue;
    const cat = String(row.file_category ?? '');
    candidates.push({
      deliverableName: String(row.file_name ?? refId),
      artifactKind: cat === 'step_3d' ? 'vault_file_3d' : 'dvt_report',
      artifactRefId: refId,
      autoCheckRule: cat === 'step_3d' ? 'markups_closed' : 'vault_released',
      note: `${sap} · ${String(row.version ?? 'A.1')}`.trim(),
      previewStatus: lifecycle === '已发布' ? 'pass' : 'pending',
    });
  }

  for (const row of pkgRows) {
    const refId = String(row.pkg_no ?? '').trim();
    if (!refId) continue;
    const sapCodes = parseJsonArray<string>(row.sap_codes_json).map((s) => String(s).trim());
    if (!sapCodes.some((s) => eligibleCodes.has(s))) continue;
    candidates.push({
      deliverableName: `受控外发包 · ${String(row.supplier_name ?? refId)}`,
      artifactKind: 'release_package',
      artifactRefId: refId,
      autoCheckRule: 'vault_released',
      note: sapCodes.join(', ') || null,
      previewStatus: String(row.status ?? '') === 'active' ? 'pass' : 'block',
    });
  }

  return candidates.slice(0, 50);
}

export async function loadIpdProjectDetail(db: Database, projectId: string) {
  const cleanId = projectId.trim();
  if (!cleanId) {
    throw new IpdServiceError('INVALID_INPUT', 400, '缺少有效的项目编号（projectId）');
  }
  await projectScope(db)?.requireProject(cleanId);
  const projCol = db.getCollection('rd_projects');
  const nodeCol = db.getCollection('rd_workflow_nodes');
  if (!projCol || !nodeCol) {
    throw new IpdServiceError('COLLECTION_NOT_REGISTERED', 500, 'IPD 集合尚未初始化');
  }

  const projRow = await projCol.model.findOne({ where: { work_item_id: cleanId } });
  if (!projRow) {
    throw new IpdServiceError('PROJECT_NOT_FOUND', 404, `未找到研发项目 ${cleanId}`, {
      projectId: cleanId,
    });
  }
  const projectRow = toPlainRow(projRow);
  const project = mapProjectRow(projectRow);

  const delivCol = db.getCollection('rd_node_deliverables');
  const critCol = db.getCollection('rd_prereview_checklists');
  const commentCol = db.getCollection('rd_node_comments');
  const auditCol = db.getCollection('rd_node_audit_logs');

  const templateKey = projectTemplateKey(projectRow);
  const [nodeRows, delivRows, critRows, commentRows, auditRows, availableArtifacts, template] =
    await Promise.all([
      nodeCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['id', 'ASC']] }),
      delivCol
        ? delivCol.model.findAll({ where: { project_work_item_id: cleanId }, order: [['id', 'ASC']] })
        : Promise.resolve([]),
      critCol
        ? critCol.model.findAll({
            where: { project_work_item_id: cleanId },
            order: [['sort_order', 'ASC']],
          })
        : Promise.resolve([]),
      commentCol
        ? commentCol.model.findAll({
            where: { project_work_item_id: cleanId },
            order: [['id', 'DESC']],
          })
        : Promise.resolve([]),
      auditCol
        ? auditCol.model.findAll({
            where: { project_work_item_id: cleanId },
            order: [['id', 'DESC']],
          })
        : Promise.resolve([]),
      listAvailablePlmArtifacts(db, project.planningProductCode),
      loadIpdTemplate(db, templateKey),
    ]);

  const delivsByNode = new Map<string, ReturnType<typeof mapDeliverableRow>[]>();
  for (const r of delivRows) {
    const mapped = mapDeliverableRow(toPlainRow(r));
    const list = delivsByNode.get(mapped.nodeKey) ?? [];
    list.push(mapped);
    delivsByNode.set(mapped.nodeKey, list);
  }

  const critsByNode = new Map<string, ReturnType<typeof mapCriterionRow>[]>();
  for (const r of critRows) {
    const mapped = mapCriterionRow(toPlainRow(r));
    const list = critsByNode.get(mapped.nodeKey) ?? [];
    list.push(mapped);
    critsByNode.set(mapped.nodeKey, list);
  }

  const commentsByNode = new Map<string, ReturnType<typeof mapCommentRow>[]>();
  for (const r of commentRows) {
    const mapped = mapCommentRow(toPlainRow(r));
    const list = commentsByNode.get(mapped.nodeKey) ?? [];
    list.push(mapped);
    commentsByNode.set(mapped.nodeKey, list);
  }

  const auditsByNode = new Map<string, ReturnType<typeof mapAuditRow>[]>();
  for (const r of auditRows) {
    const mapped = mapAuditRow(toPlainRow(r));
    const list = auditsByNode.get(mapped.nodeKey) ?? [];
    list.push(mapped);
    auditsByNode.set(mapped.nodeKey, list);
  }

  const activeNodes = nodeRows.map((row) => toPlainRow(row)).filter((row) => row.archived !== true);
  const latest = new Map<string, string>();
  if (project.source === 'meegle' && isPostgresDb(db) &&
      activeNodes.some(row => (row.local_edited_fields as unknown[])?.length)) {
    const [states] = await db.sequelize.query(`
      SELECT DISTINCT ON (local_id) local_id,status FROM rd_meegle_writeback_outbox
      WHERE entity_type='node' AND project_id=$1 ORDER BY local_id,id DESC`, { bind: [cleanId] });
    for (const state of states) latest.set(state.local_id, state.status);
  }
  const nodes = activeNodes.map((plain) => {
    const base = mapWorkflowNodeRow(plain);
    if (base.source === 'meegle') {
      base.syncedEditable = projectRow.source === 'meegle' && projectRow.data_source === 'live' &&
        project.status !== 'archived' && !/^NAT-/i.test(cleanId) && !base.isTailoredOut &&
        identifier.safeParse(base.nodeKey).success && identifier.safeParse(cleanId).success;
      const status = latest.get(String(base.id));
      if (status === 'dead_letter' || status === 'failed') base.syncState = 'failed';
      if (status === 'pending' || status === 'claimed') base.syncState = 'queued';
    }
    const rawMeta = parseJsonObject<Record<string, unknown>>(plain.raw_json);
    const resolved = resolveNodeDeliverables(templateKey, plain, delivsByNode.get(base.nodeKey) ?? [], template);
    applyReviewReferences(template, plain, resolved.deliverables);
    return {
      ...base,
      projectName: project.name,
      laneLabel: LANE_LABELS[base.laneKey] ?? base.laneKey,
      foolproofTip: typeof rawMeta?.foolproofTip === 'string' ? rawMeta.foolproofTip : null,
      ...resolved,
      criteria: (critsByNode.get(base.nodeKey) ?? []).filter(c =>
        c.autoRule !== 'ebom_frozen' || base.autoRules?.includes('ebom_frozen')),
      comments: commentsByNode.get(base.nodeKey) ?? [],
      auditLogs: auditsByNode.get(base.nodeKey) ?? [],
    };
  });

  const now = Date.now();
  const [schedules, plans] = await Promise.all([
    projectSchedules(db, [projectRow], nodeRows, now), projectPlans(db, [projectRow], nodeRows, now, auditRows),
  ]);
  const release = schedules.get(cleanId)!;
  return {
    project: { ...project, ...plans.get(cleanId), ...completionRates(activeNodes), plannedReleaseDate: release.rel, od: release.od },
    nodes,
    availableArtifacts,
  };
}
