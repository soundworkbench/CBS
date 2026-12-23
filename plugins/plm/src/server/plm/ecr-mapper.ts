import type {
  PlmEcr,
  PlmEcrAffectedProduct,
  PlmEcrInventoryPlan,
  PlmEcrNotifyStatus,
  PlmEcrReasonType,
  PlmEcrReviewNode,
  PlmEcrStatus,
} from '../../shared/plm/index';
import { parseJsonArray, toIso } from './common';

// ==================== P2-E: ECR Pre-Evaluation + JL-QA-005 V1.5 + ECN CCB Signoff ====================

function parseInventoryPlan(raw: unknown): PlmEcrInventoryPlan | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return {
    currentStock: obj.currentStock != null ? Number(obj.currentStock) : null,
    inTransitPo: obj.inTransitPo != null ? Number(obj.inTransitPo) : null,
    supplierWip: obj.supplierWip != null ? Number(obj.supplierWip) : null,
    disposition: obj.disposition != null ? String(obj.disposition) : null,
  };
}

export function mapEcrRow(raw: Record<string, any>): PlmEcr {
  const involvesCert = Boolean(raw.involves_certification ?? raw.safety_impact_flag);
  const notifyStatus: PlmEcrNotifyStatus =
    raw.notify_status === 'notified' || raw.status === 'notified_archived'
      ? 'notified'
      : 'unnotified';

  return {
    id: Number(raw.id ?? 0),
    ecrNo: String(raw.ecr_no),
    title: String(raw.title),
    changeScope: raw.change_scope ?? undefined,
    reasonType: (raw.reason_type || '品质整改') as PlmEcrReasonType,
    targetMaterials: parseJsonArray<string>(raw.target_materials_json).map(String),
    affectedProducts: parseJsonArray<PlmEcrAffectedProduct>(raw.affected_products_json),
    safetyImpactFlag: Boolean(raw.safety_impact_flag),
    moldCostEst: Number(raw.mold_cost_est ?? 0),
    obsoleteStockEst: Number(raw.obsolete_stock_est ?? 0),
    cycleDaysEst: Number(raw.cycle_days_est ?? 0),
    status: (raw.status || 'evaluating') as PlmEcrStatus,
    convertedEcnNo: raw.converted_ecn_no ? String(raw.converted_ecn_no) : null,
    applicant: String(raw.applicant ?? ''),
    applicantUserId: raw.applicant_user_id ? String(raw.applicant_user_id) : null,
    submittedByUserId: raw.submitted_by_user_id ? String(raw.submitted_by_user_id) : null,
    evaluator: raw.evaluator ? String(raw.evaluator) : null,
    evaluatorUserId: raw.evaluator_user_id ? String(raw.evaluator_user_id) : null,
    evalNote: raw.eval_note ? String(raw.eval_note) : null,
    applyDate: raw.apply_date ? String(raw.apply_date) : toIso(raw.created_at ?? raw.createdAt ?? new Date()).slice(0, 10),
    projectName: raw.project_name ? String(raw.project_name) : null,
    productModel: raw.product_model ? String(raw.product_model) : null,
    beforeChangeDesc: raw.before_change_desc ? String(raw.before_change_desc) : null,
    afterChangePlan: raw.after_change_plan ? String(raw.after_change_plan) : null,
    rohsCompliant: Boolean(raw.rohs_compliant),
    rdTestResult: raw.rd_test_result ? String(raw.rd_test_result) : null,
    qaTestResult: raw.qa_test_result ? String(raw.qa_test_result) : null,
    pilotRunQty: raw.pilot_run_qty != null ? Number(raw.pilot_run_qty) : null,
    inventoryPlan: parseInventoryPlan(raw.inventory_plan_json),
    involvesCertification: involvesCert,
    notifyDepartments: parseJsonArray<string>(raw.notify_departments_json).map(String),
    notifyStatus,
    originalEcrNo: raw.original_ecr_no ? String(raw.original_ecr_no) : null,
    externalTableKey: raw.external_table_key ? String(raw.external_table_key) : null,
    externalRecordId: raw.external_record_id ? String(raw.external_record_id) : null,
    isHistoricalImport: Boolean(raw.is_historical_import),
    reviewNodes: parseJsonArray<PlmEcrReviewNode>(raw.review_nodes_json),
    notifiedAt: raw.notified_at ? toIso(raw.notified_at) : null,
    notifiedBy: raw.notified_by ? String(raw.notified_by) : null,
    createdAt: toIso(raw.created_at ?? raw.createdAt ?? new Date()),
    updatedAt: toIso(raw.updatedAt ?? raw.updated_at ?? new Date()),
  };
}
