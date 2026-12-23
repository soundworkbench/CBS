import type { Database } from '@nocobase/database';
import {
  AiPrereviewRunInputSchema, isReviewNodeKey, reviewNodeFor, type LegacyStageCode,
  type AiPrereviewDimensionSummary,
  type AiPrereviewFinding,
  type AiPrereviewProjectOption,
  type AiPrereviewRunInput,
  type AiPrereviewRunResponse,
  type AiPrereviewSnapshotPayload,
  type AiPrereviewVerdict,
  type ParsedAiPrereviewRunInput,
} from '../../shared/ai-prereview/index';
import { CONFIG } from '../admin-config/collections';
import { defaultPolicies, readPolicy } from '../admin-config/policies';
import { PMO_PREREVIEW_DELIVERABLES } from '../ipd/pmo-prereview-data';
import { loadIpdTemplate } from '../ipd/pmo-prereview-seed';
import {
  auditChecklistsAndVetos,
  auditDeliverablesDimension,
  CANONICAL_NINE_VETOS,
  STAGE_MAPPING,
} from './audit-ipd-dimensions';
import type { TemplateLoadContext } from './audit-ipd-deliverables';
import {
  auditCertsAndCompat,
  auditChangesAndSubstitutes,
  auditIssuesAndDefects,
  auditWorkflowNodes,
  type AuditProjectContext,
} from './audit-plm-dimensions';
import { generateExecutiveBrief } from './brief-generator';
import {
  probeTableState,
  queryEcrsByLinkKeys,
  queryTableRows,
  queryTableUnion,
} from './db-query';
import {
  AiPrereviewServiceError,
  parseSafeBigIntId,
  redactFreeTextPii,
  toPlain,
  type AiPrereviewActor,
} from './errors';
import { auditReviewNode } from './node-audit';
import { normalizeRunRecord } from './run-normalizer';

export { CANONICAL_NINE_VETOS, normalizeRunRecord };

export function parseAndValidateRunInput(rawInput: AiPrereviewRunInput): ParsedAiPrereviewRunInput {
  const parsed = AiPrereviewRunInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AiPrereviewServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '预审请求参数不合法',
      { issues: parsed.error.issues },
    );
  }
  return parsed.data;
}

function toProjectContext(row: Record<string, unknown>): AuditProjectContext {
  const numericId = parseSafeBigIntId(row.id);
  const projectCode = String(row.work_item_id ?? numericId ?? '').trim();
  const canonicalKey = numericId !== null ? `id:${numericId}` : `code:${projectCode}`;
  return {
    numericId,
    canonicalKey,
    projectCode,
    projectName: redactFreeTextPii(String(row.name ?? projectCode ?? '未命名研发项目').trim()),
    productCode: String(row.planning_product_code ?? '').trim(),
    templateKey: String(row.template_key ?? '').trim(),
    source: row.source === 'native' ? 'native' : 'meegle',
  };
}

/**
 * Unambiguously resolves the target project using pushed-down DB queries:
 * - Numeric `project_id` matches PK `id` ONLY; non-numeric `project_id` matches `work_item_id`.
 * - `project_code` matches `work_item_id` first, then `planning_product_code` (409 on >1 match).
 * - When BOTH `project_id` and `project_code` are explicitly provided, BOTH MUST resolve
 *   and point to the exact same project row (400 conflict if one misses or points elsewhere).
 */
export async function resolveTargetProject(
  db: Database,
  projectId: number | string | undefined,
  projectCode: string | undefined,
): Promise<AuditProjectContext> {
  const hasId = projectId !== undefined && String(projectId).trim() !== '';
  const hasCode = projectCode !== undefined && projectCode.trim() !== '';
  const projAttrs = ['id', 'work_item_id', 'name', 'source', 'planning_product_code', 'template_key'];

  let byIdRow: Record<string, unknown> | null = null;
  let byCodeRow: Record<string, unknown> | null = null;

  if (hasId) {
    const rawIdStr = String(projectId).trim();
    const safeNumeric = parseSafeBigIntId(rawIdStr);
    const lookupWhere = safeNumeric !== null ? { id: safeNumeric } : { work_item_id: rawIdStr };
    const res = await queryTableRows(db, 'rd_projects', {
      where: lookupWhere,
      attributes: projAttrs,
      limit: 2,
    });
    if (res.state === 'error' || res.state === 'missing_table' || res.state === 'unregistered') {
      throw new AiPrereviewServiceError('STORAGE_UNAVAILABLE', 503, '研发项目主表查询不可用');
    }
    if (res.rows.length > 1) {
      throw new AiPrereviewServiceError('AMBIGUOUS_PROJECT', 409, `项目标识 ${rawIdStr} 匹配到多条记录`);
    }
    byIdRow = res.rows[0] ?? null;
  }

  if (hasCode) {
    const codeStr = projectCode!.trim();
    const byWorkItem = await queryTableRows(db, 'rd_projects', {
      where: { work_item_id: codeStr },
      attributes: projAttrs,
      limit: 2,
    });
    if (byWorkItem.state === 'error' || byWorkItem.state === 'missing_table' || byWorkItem.state === 'unregistered') {
      throw new AiPrereviewServiceError('STORAGE_UNAVAILABLE', 503, '研发项目主表查询不可用');
    }
    if (byWorkItem.rows.length === 1) {
      byCodeRow = byWorkItem.rows[0]!;
    } else if (byWorkItem.rows.length > 1) {
      throw new AiPrereviewServiceError('AMBIGUOUS_PROJECT', 409, `项目编号 ${codeStr} 匹配到多条记录`);
    } else {
      const byPlanCode = await queryTableRows(db, 'rd_projects', {
        where: { planning_product_code: codeStr },
        attributes: projAttrs,
        limit: 2,
      });
      if (byPlanCode.state === 'error') {
        throw new AiPrereviewServiceError('STORAGE_UNAVAILABLE', 503, '研发项目主表产品编码查询异常');
      }
      if (byPlanCode.rows.length > 1) {
        throw new AiPrereviewServiceError(
          'AMBIGUOUS_PROJECT',
          409,
          `产品编码 ${codeStr} 关联多个研发项目，请改用唯一项目 ID 或工作项编号`,
          { project_code: codeStr },
        );
      }
      byCodeRow = byPlanCode.rows[0] ?? null;
    }
  }

  if (hasId && hasCode) {
    if (!byIdRow && !byCodeRow) {
      throw new AiPrereviewServiceError(
        'PROJECT_NOT_FOUND',
        404,
        `未在 rd_projects 中找到目标项目（project_id=${projectId}, project_code=${projectCode}）`,
      );
    }
    if (!byIdRow || !byCodeRow) {
      throw new AiPrereviewServiceError(
        'PROJECT_IDENTIFIER_CONFLICT',
        400,
        '同时传入的 project_id 与 project_code 未共同指向同一研发项目',
        { project_id: projectId, project_code: projectCode },
      );
    }
    const idKeyA = String(byIdRow.id ?? byIdRow.work_item_id ?? '');
    const idKeyB = String(byCodeRow.id ?? byCodeRow.work_item_id ?? '');
    if (idKeyA !== idKeyB) {
      throw new AiPrereviewServiceError(
        'PROJECT_IDENTIFIER_CONFLICT',
        400,
        '请求同时传入了 project_id 与 project_code，但指向不同研发项目',
        { project_id: projectId, project_code: projectCode },
      );
    }
    return toProjectContext(byIdRow);
  }

  const chosen = byIdRow ?? byCodeRow;
  if (!chosen) {
    throw new AiPrereviewServiceError(
      'PROJECT_NOT_FOUND',
      404,
      `未在 rd_projects 中找到目标项目（project_id=${projectId ?? '—'}, project_code=${projectCode ?? '—'}）`,
      { project_id: projectId, project_code: projectCode },
    );
  }
  return toProjectContext(chosen);
}

export async function loadProjectOptions(
  db: Database,
  limit = 100,
  projectCode?: string,
): Promise<AiPrereviewProjectOption[]> {
  const projTable = await queryTableRows(db, 'rd_projects', {
    where: projectCode ? { work_item_id: projectCode } : {},
    attributes: ['id', 'work_item_id', 'name', 'source', 'stage', 'line_name', 'planning_product_code'],
    limit,
  });
  return projTable.rows
    .filter((r) => Boolean(r.work_item_id || r.id))
    .map((r) => ({
      id: parseSafeBigIntId(r.id),
      project_code: String(r.work_item_id ?? r.id ?? '').trim(),
      name: redactFreeTextPii(String(r.name ?? r.work_item_id ?? '').trim()),
      source: r.source === 'native' ? 'native' : 'meegle',
      stage: typeof r.stage === 'string' ? r.stage : undefined,
      line_name: typeof r.line_name === 'string' ? r.line_name : undefined,
      planning_product_code:
        typeof r.planning_product_code === 'string' && r.planning_product_code.trim()
          ? r.planning_product_code.trim()
          : null,
    }));
}

async function savedPolicyThreshold(db: Database): Promise<number | undefined> {
  // A saved policy can explicitly select 3. An absent policy must leave each node's default intact.
  const module = 'ipd_ai_prereview_policy';
  try {
    const model = db.getCollection?.(CONFIG)?.model;
    if (!model?.findAll) return undefined;
    const rows = await model.findAll({ where: { module }, attributes: ['module', 'payload'], raw: true, limit: 1 });
    const row = rows[0];
    if (row?.module !== module) return undefined;
    const policy = readPolicy(module, row.payload, defaultPolicies());
    return 'maxRegularFailBeforeBlock' in policy ? policy.maxRegularFailBeforeBlock : undefined;
  } catch (error) {
    // Match runtimeSettings for optional config storage. Other query failures abort the audit.
    const e = error as { original?: { code?: string }; parent?: { code?: string }; code?: string; message?: string };
    if (['42P01', '42703'].includes(e.original?.code ?? e.parent?.code ?? e.code ?? '') ||
        /does not exist|no such (table|column)|not registered|unknown (table|collection)/i.test(e.message ?? '')) return undefined;
    throw error;
  }
}

export async function runAiPrereviewAudit(
  db: Database,
  rawInput: AiPrereviewRunInput,
  actor: AiPrereviewActor,
  options: { preResolvedProject?: AuditProjectContext; nowMs?: number } = {},
): Promise<AiPrereviewRunResponse> {
  const { project_id, project_code, stage_code: stage, run_mode } = parseAndValidateRunInput(rawInput);
  const project =
    options.preResolvedProject ?? (await resolveTargetProject(db, project_id, project_code));
  const nowMs = options.nowMs ?? Date.now();
  const node = reviewNodeFor(stage);
  const policyThreshold = await savedPolicyThreshold(db);
  const tpl = project.templateKey ? await loadIpdTemplate(db, project.templateKey).catch(() => null) : null;
  const nodeThreshold = tpl?.nodes.find(n => n.nodeKey === node)?.blockThreshold;
  const regularFailThreshold = [nodeThreshold, tpl?.maxRegularFailBeforeBlock, policyThreshold]
    .find(value => typeof value === 'number' && Number.isFinite(value) && value > 0);
  const nodeAudit = await auditReviewNode(db, project.projectCode, node,
    isReviewNodeKey(stage) && project.source === 'native', regularFailThreshold);
  // Legacy stage requests still need the full evidence audit when the formal node is absent.
  const audit = !isReviewNodeKey(stage) && project.source === 'native' && !nodeAudit.findings.length
    ? await auditLegacyStage(db, project, stage, nowMs)
    : nodeAudit;
  const { stage_code, overallVerdict, readinessScore, vetoFailCount, mandatoryMissingCount,
    dimensions, findings, vetoItems } = audit;

  const createdAtIso = new Date(nowMs).toISOString();
  const { briefMarkdown, briefSafeText, briefCsv, topRisks, recommendedActions } =
    generateExecutiveBrief({
      projectCode: project.projectCode,
      projectName: project.projectName,
      stageCode: stage_code,
      runMode: run_mode,
      overallVerdict,
      readinessScore,
      vetoFailCount,
      mandatoryMissingCount,
      actorName: actor.name,
      createdAtIso,
      dimensions,
      vetoItems,
      findings,
    });

  const snapshotPayload: AiPrereviewSnapshotPayload = {
    schemaVersion: 1,
    projectName: project.projectName,
    projectSource: project.source,
    dimensions,
    vetoItems,
    topRisks,
    recommendedActions,
  };

  const runsCol = db.getCollection?.('rd_ai_prereview_runs');
  if (!runsCol?.model || typeof runsCol.model.create !== 'function') {
    throw new AiPrereviewServiceError(
      'STORAGE_UNAVAILABLE',
      503,
      '预审留痕表 rd_ai_prereview_runs 尚未初始化注册，无法落库',
    );
  }

  const createdRow = await runsCol.model.create({
    project_id: project.numericId,
    project_code: project.projectCode,
    stage_code,
    run_mode,
    overall_verdict: overallVerdict,
    readiness_score: readinessScore,
    veto_fail_count: vetoFailCount,
    mandatory_missing_count: mandatoryMissingCount,
    findings_json: findings,
    snapshot_json: snapshotPayload,
    brief_markdown: briefMarkdown,
    actor_user_id: actor.numericUserId,
    actor_name: actor.name,
    created_at: new Date(nowMs),
  });

  const run = normalizeRunRecord(toPlain(createdRow), project.projectName, {
    trustFreshStructured: true,
  });
  return {
    run,
    briefMarkdown,
    briefSafeText,
    briefCsv,
    dimensions,
    vetoItems,
    topRisks,
    recommendedActions,
    snapshotStatus: 'persisted',
  };
}

async function auditLegacyStage(
  db: Database, project: AuditProjectContext, stage_code: LegacyStageCode, nowMs: number,
) {
  const stageCfg = STAGE_MAPPING[stage_code];

  // Phase 1: Project-scoped core & issue tables + project template catalog
  const ipdIssueWheres: Array<Record<string, unknown>> = [{ project_id: project.projectCode }];
  const plmQualityWheres: Array<Record<string, unknown>> = [
    { project_work_item_id: project.projectCode },
  ];
  if (project.productCode) {
    ipdIssueWheres.push({ product_code: project.productCode });
    plmQualityWheres.push({ material: project.productCode });
  }

  const [delivTable, checklistTable, ipdIssuesTable, plmQualityTable, nodesTable, tplOutcome] =
    await Promise.all([
      queryTableRows(db, 'rd_node_deliverables', {
        where: { project_work_item_id: project.projectCode },
        attributes: [
          'id',
          'project_work_item_id',
          'node_key',
          'deliverable_name',
          'artifact_kind',
          'artifact_ref_id',
          'is_required',
          'status',
          'content_markdown',
          'last_verified_status',
          'bound_by_role',
        ],
        probeGlobalEmpty: true,
      }),
      queryTableRows(db, 'rd_prereview_checklists', {
        where: { project_work_item_id: project.projectCode },
        attributes: [
          'id',
          'project_work_item_id',
          'node_key',
          'item_key',
          'stage',
          'is_veto',
          'verdict',
          'is_checked',
          'checked_by_role',
        ],
        probeGlobalEmpty: true,
      }),
      queryTableUnion(db, 'rd_ipd_issues', ipdIssueWheres, {
        attributes: ['id', 'issue_code', 'source_type', 'severity', 'project_id', 'product_code', 'status', 'owner_name', 'linked_ecr_no'],
        probeGlobalEmpty: true,
      }),
      queryTableUnion(db, 'rd_plm_quality_issues', plmQualityWheres, {
        attributes: ['id', 'issue_no', 'project_work_item_id', 'material', 'stage', 'severity', 'status', 'owner_name', 'linked_ecr_no'],
        probeGlobalEmpty: true,
      }),
      queryTableRows(db, 'rd_workflow_nodes', {
        where: { project_work_item_id: project.projectCode },
        attributes: ['id', 'project_work_item_id', 'node_key', 'code', 'status', 'owner_role', 'owner_name', 'delay_days', 'is_tailored_out'],
        probeGlobalEmpty: true,
      }),
      (async (): Promise<TemplateLoadContext> => {
        if (!project.templateKey) {
          return {
            status: 'default_standard',
            deliverables: PMO_PREREVIEW_DELIVERABLES,
          };
        }
        try {
          const tpl = await loadIpdTemplate(db, project.templateKey);
          if (!tpl) {
            return {
              status: 'not_found',
              templateKey: project.templateKey,
              deliverables: [],
            };
          }
          // Strict exact gate alignment: match by canonical gateNodeKeys or exact stage_code.
          // NEVER match by shared `preReviewStage` alone (prevents gate_tr4 EVT from aliasing TR4A).
          const tplGateNodes = Array.isArray(tpl.nodes)
            ? tpl.nodes
                .filter((n) => {
                  if (n.nodeType !== 'gate') return false;
                  const nodeKey = String(n.nodeKey ?? '').trim();
                  const nodeCode = String(n.code ?? '').trim().toUpperCase();
                  if (stageCfg.gateNodeKeys.includes(nodeKey)) return true;
                  if (nodeCode === stage_code) return true;
                  if (stage_code === 'GA' && nodeCode.split(/[·/\s]+/).includes('GA')) return true;
                  return false;
                })
                .map((n) => n.nodeKey)
            : [];
          return {
            status: 'loaded',
            templateKey: project.templateKey,
            deliverables: tpl.deliverables ?? PMO_PREREVIEW_DELIVERABLES,
            ...(tplGateNodes.length > 0 ? { gateNodeKeysOverride: tplGateNodes } : {}),
          };
        } catch {
          return {
            status: 'error',
            templateKey: project.templateKey,
            deliverables: [],
          };
        }
      })(),
    ]);

  const linkedCertRefIds = new Set<string>();
  const linkedEcrNos = new Set<string>();

  const d1 = auditDeliverablesDimension(
    project,
    stage_code,
    stageCfg,
    delivTable,
    tplOutcome,
    linkedCertRefIds,
  );
  const d2 = auditChecklistsAndVetos(project, stage_code, stageCfg, checklistTable);
  const d3 = auditIssuesAndDefects(project, ipdIssuesTable, plmQualityTable, linkedEcrNos);
  const d6 = auditWorkflowNodes(project, nodesTable);

  // Phase 2: PLM downstream tables queried using ALL resolved keys (productCode + linkedCertRefIds + linkedEcrNos)
  const certWheres: Array<Record<string, unknown>> = [];
  if (project.productCode) certWheres.push({ material: project.productCode });
  if (linkedCertRefIds.size > 0) certWheres.push({ cert_no: Array.from(linkedCertRefIds) });

  const [ecrsTable, subAuditsTable, certsTable, compatTable] = await Promise.all([
    queryEcrsByLinkKeys(db, {
      productCode: project.productCode,
      linkedEcrNos: Array.from(linkedEcrNos),
      attributes: [
        'id',
        'ecr_no',
        'reason_type',
        'target_materials_json',
        'affected_products_json',
        'safety_impact_flag',
        'status',
        'evaluator',
        'applicant',
      ],
      limit: 200,
    }),
    project.productCode
      ? queryTableRows(db, 'rd_plm_substitute_audits', {
          where: { parent_sap_code: project.productCode },
          attributes: ['id', 'action', 'parent_sap_code', 'primary_sap_code', 'result'],
          limit: 200,
          detectTruncation: true,
          probeGlobalEmpty: true,
        })
      : probeTableState(db, 'rd_plm_substitute_audits'),
    certWheres.length > 0
      ? queryTableUnion(db, 'rd_plm_compliance_certs', certWheres, {
          attributes: ['id', 'cert_no', 'cert_type', 'material', 'expires_at', 'safety_critical', 'status'],
          limit: 200,
          detectTruncation: true,
          probeGlobalEmpty: true,
        })
      : probeTableState(db, 'rd_plm_compliance_certs'),
    project.productCode
      ? queryTableRows(db, 'rd_plm_hw_fw_compat', {
          where: { product_sap_code: project.productCode },
          attributes: ['id', 'product_sap_code', 'hw_board_sap_code', 'hw_rev', 'firmware_release_id', 'compat_status'],
          limit: 200,
          detectTruncation: true,
          probeGlobalEmpty: true,
        })
      : probeTableState(db, 'rd_plm_hw_fw_compat'),
  ]);

  const d4 = auditChangesAndSubstitutes(project, ecrsTable, subAuditsTable, linkedEcrNos);
  const d5 = auditCertsAndCompat(project, certsTable, compatTable, linkedCertRefIds, nowMs);

  const findings: AiPrereviewFinding[] = [
    ...d1.findings,
    ...d2.findings,
    ...d3.findings,
    ...d4.findings,
    ...d5.findings,
    ...d6.findings,
  ];
  const dimensions: AiPrereviewDimensionSummary[] = [
    d1.dimension,
    d2.dimension,
    d3.dimension,
    d4.dimension,
    d5.dimension,
    d6.dimension,
  ];

  const vetoFailCount = d2.vetoFailCount;
  const mandatoryMissingCount = d1.mandatoryMissingCount;
  const coreIncompleteCount =
    Number(d1.isIncompleteCore) + Number(d2.isIncompleteCore) + Number(d6.isIncompleteCore);

  let score = 100;
  let criticalCount = 0;
  let warningCount = 0;
  for (const f of findings) {
    if (f.severity === 'critical') criticalCount += 1;
    if (f.severity === 'warning') warningCount += 1;
    score -= Number(f.deductionPoints ?? 0);
  }
  if (vetoFailCount > 0) score = Math.min(score, 59);
  const readinessScore = Math.max(0, Math.min(100, Math.round(score)));

  const hasTruncatedEvidence = Boolean(
    ecrsTable.truncated ||
      subAuditsTable.truncated ||
      certsTable.truncated ||
      compatTable.truncated,
  );
  let overallVerdict: AiPrereviewVerdict;
  if (vetoFailCount > 0) {
    overallVerdict = 'veto_blocked';
  } else if (
    mandatoryMissingCount > 0 ||
    criticalCount > 0 ||
    warningCount > 0 ||
    coreIncompleteCount > 0 ||
    hasTruncatedEvidence ||
    readinessScore < 85
  ) {
    overallVerdict = 'conditional_pass';
  } else {
    overallVerdict = 'ready';
  }

  return { stage_code, findings, dimensions, vetoItems: d2.vetoItems, vetoFailCount,
    mandatoryMissingCount, overallVerdict, readinessScore };
}
