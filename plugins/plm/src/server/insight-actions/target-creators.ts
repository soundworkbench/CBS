import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import type {
  InsightConvertTargetType,
  InsightEvidenceItem,
  InsightProductLine,
  InsightRecommendationRecord,
} from '../../shared/insight-actions/index';
import {
  buildTxOpts,
  resolveCanonicalRoleTitle,
  InsightActionsError,
  toPlainRow,
  type InsightActionsActor,
} from './errors';
import { safeBusinessId } from './payload-guards';
import { projectEvidence } from './recommendation-projection';

export interface TargetCreationInput {
  targetType: InsightConvertTargetType;
  rec: InsightRecommendationRecord;
  productLine: InsightProductLine;
  project_id?: string | number | null;
  project_code?: string;
  product_id?: string;
  tech_domain?: 'signal' | 'imaging' | 'daq_sensor' | 'embedded_ai' | 'ex_safety';
  actor: InsightActionsActor;
  now: Date;
}

export interface TargetCreationResult {
  targetId: number;
  targetCode: string;
  targetRecord: Record<string, unknown>;
}

export function requireCollectionModel(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col?.model) {
    throw new InsightActionsError('COLLECTION_NOT_READY', 500, `数据表 ${name} 尚未注册`);
  }
  return col.model;
}

function formatEvidenceLines(evidence: InsightEvidenceItem[]): string {
  return projectEvidence(evidence)
    .slice(0, 5)
    .map((e) => `[${e.section}/${e.entityId}] ${e.title}${e.url ? ` (${e.url})` : ''}`)
    .join('\n');
}

function inferTechDomain(
  productLine: InsightProductLine,
  title: string,
): 'signal' | 'imaging' | 'daq_sensor' | 'embedded_ai' | 'ex_safety' {
  const lower = title.toLowerCase();
  if (/ai|算法|波形|神经网络|边缘/.test(lower)) return 'embedded_ai';
  if (/防护|atex|iecex|本安|安全/.test(lower)) return 'ex_safety';
  if (/成像|热成像|红外|光电/.test(lower) || productLine === 'IM') return 'imaging';
  if (/采集|传感|daq|无线|低功耗/.test(lower) || productLine === 'DA') return 'daq_sensor';
  return 'signal';
}

async function resolveTargetProject(
  db: Database,
  rawProjectId: string | number | null | undefined,
  tx: unknown,
): Promise<string> {
  const trimmed =
    rawProjectId !== undefined && rawProjectId !== null ? String(rawProjectId).trim() : '';
  if (!trimmed) {
    throw new InsightActionsError(
      'PROJECT_REQUIRED',
      400,
      '招标/认证合规攻关任务必须选择关联研发项目（请指定 project_id）',
    );
  }

  const projModel = requireCollectionModel(db, 'rd_projects');
  const byWorkItem = await projModel.findOne({
    where: { work_item_id: trimmed },
    ...buildTxOpts(tx),
  });
  if (byWorkItem) {
    const p = toPlainRow(byWorkItem);
    const projectKey = safeBusinessId(p.work_item_id, 120);
    if (projectKey) return projectKey;
  }

  if (/^\d+$/.test(trimmed)) {
    const byId = await projModel.findOne({
      where: { id: Number.parseInt(trimmed, 10) },
      ...buildTxOpts(tx),
    });
    if (byId) {
      const p = toPlainRow(byId);
      const projectKey = safeBusinessId(p.work_item_id ?? p.id, 120);
      if (projectKey) return projectKey;
    }
  }

  throw new InsightActionsError(
    'PROJECT_NOT_FOUND',
    404,
    '未找到关联的研发项目，请确认项目存在后重试',
  );
}

export async function createConvertedTargetRecord(
  db: Database,
  tx: unknown,
  opts: TargetCreationInput,
): Promise<TargetCreationResult> {
  const { targetType, rec, productLine, actor, now } = opts;
  const roleTitle = resolveCanonicalRoleTitle(actor.roles);
  const evidenceText = formatEvidenceLines(rec.evidence_json);
  const comparisonText = rec.comparison_json?.summary
    ? `竞品/基线差距：${rec.comparison_json.summary}`
    : '';

  if (targetType === 'business_case') {
    const bcModel = requireCollectionModel(db, 'rd_business_cases');
    const baseCode = opts.project_code ?? `BC-${rec.rec_code || rec.id}`;
    const conflict = await bcModel.findOne({
      where: { project_code: baseCode, scenario: 'base' },
      ...buildTxOpts(tx),
    });
    const suffix = conflict ? `-${randomUUID()}` : '';
    const projectCode = `${baseCode.slice(0, 64 - suffix.length)}${suffix}`;
    const created = await bcModel.create(
      {
        project_id: null,
        project_code: projectCode,
        product_line: productLine,
        title: rec.title.slice(0, 200),
        scenario: 'base',
        discount_rate_pct: 10,
        rd_capex_k: 0,
        rd_opex_k: 0,
        yearly_plan_json: [{ year: 1, units: 0, asp: 0, unitCost: 0, opexK: 0 }],
        npv_k: 0,
        irr_pct: null,
        payback_months: null,
        gross_margin_pct: 0,
        status: 'draft',
        lock_version: 1,
        created_by_name: roleTitle,
        created_at: now,
        updated_at: now,
      },
      buildTxOpts(tx),
    );
    const id = Number(toPlainRow(created).id);
    return {
      targetId: id,
      targetCode: projectCode,
      targetRecord: { id, project_code: projectCode, status: 'draft' },
    };
  }

  if (targetType === 'requirement') {
    const reqModel = requireCollectionModel(db, 'rd_plm_requirements');
    const reqNo = `RTM-INS-${randomUUID()}`;
    const specParts = [rec.rationale, comparisonText, evidenceText ? `来源证据：\n${evidenceText}` : '']
      .filter(Boolean)
      .join('\n\n');
    const created = await reqModel.create(
      {
        req_no: reqNo,
        record_type: 'rtm',
        product_id: opts.product_id || rec.target_model_or_sap || '',
        material: rec.target_model_or_sap ?? '',
        title: rec.title.slice(0, 255),
        category: '竞品与质量改进',
        spec_target: specParts,
        design_ref: rec.rec_code,
        test_case_ref: '',
        test_result: 'pending',
        supplier_name: '',
        mpn: '',
        status: 'in_progress',
        owner_name: roleTitle,
        created_by_user_id: safeBusinessId(actor.numericUserId),
        note: `由研发洞察建议 ${rec.rec_code} 一键转化（置信度 ${rec.confidence_score}）`,
        updated_at: now,
      },
      buildTxOpts(tx),
    );
    const id = Number(toPlainRow(created).id);
    return {
      targetId: id,
      targetCode: reqNo,
      targetRecord: { id, req_no: reqNo, record_type: 'rtm', status: 'in_progress' },
    };
  }

  if (targetType === 'tech_trl') {
    const trlModel = requireCollectionModel(db, 'rd_tech_trl_assessments');
    const techCode = `TECH-INS-${randomUUID()}`;
    const domain = opts.tech_domain ?? inferTechDomain(productLine, rec.title);
    const summaryParts = [
      rec.rationale,
      rec.recommended_action,
      evidenceText ? `来源证据：\n${evidenceText}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const created = await trlModel.create(
      {
        tech_code: techCode,
        tech_name: rec.title.slice(0, 200),
        tech_domain: domain,
        current_trl: 1,
        target_trl_for_npi: 6,
        evidence_summary: summaryParts,
        linked_project_codes_json: [],
        risk_flag: 'blocked_low_trl',
        owner_name: roleTitle,
        assessed_at: now,
        lock_version: 1,
        updated_by_name: roleTitle,
        updated_by_user_id: safeBusinessId(actor.numericUserId) ? actor.numericUserId : null,
        created_at: now,
        updated_at: now,
      },
      buildTxOpts(tx),
    );
    const id = Number(toPlainRow(created).id);
    return {
      targetId: id,
      targetCode: techCode,
      targetRecord: { id, tech_code: techCode, current_trl: 1, target_trl_for_npi: 6 },
    };
  }

  if (targetType === 'ipd_task') {
    const projectKey = await resolveTargetProject(db, opts.project_id, tx);
    const taskModel = requireCollectionModel(db, 'rd_ipd_tasks');
    const taskCode = `TSK-INS-${randomUUID()}`;
    const created = await taskModel.create(
      {
        task_code: taskCode,
        created_by_user_id: actor.numericUserId,
        parent_task_id: null,
        project_id: projectKey,
        phase: '开发',
        title: `[${rec.rec_code}] ${rec.title}`.slice(0, 255),
        task_type: 'review_action',
        priority: rec.priority,
        status: 'todo',
        owner_role: roleTitle,
        assignee_name: roleTitle,
        planned_start: null,
        planned_end: null,
        actual_end: null,
        lock_version: 1,
      },
      buildTxOpts(tx),
    );
    const id = Number(toPlainRow(created).id);
    return {
      targetId: id,
      targetCode: taskCode,
      targetRecord: { id, task_code: taskCode, status: 'todo' },
    };
  }

  throw new InsightActionsError('INVALID_TARGET_TYPE', 400, `暂不支持直接转化为 ${targetType}`);
}
