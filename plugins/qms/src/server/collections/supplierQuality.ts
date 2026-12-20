import {
  QMS_FREEZE_STATUSES, QMS_FREEZE_TARGETS, QMS_PLM_SYNC_STATUSES, QMS_SUPPLIER_GRADES, QMS_SUPPLIER_RISKS,
} from '../../shared/supplierQuality';
import type { Definition } from './inspection';

export const supplierQualityDefinitions: Definition[] = [
  {
    name: 'qms_supplier_scorecards', title: '供应商绩效',
    fields: [
      ['scorecard_code', 'string'], ['period_key', 'string'], ['supplier_code', 'string'], ['supplier_name', 'string'],
      ['lot_count', 'integer'], ['passed_lot_count', 'integer'], ['lot_pass_rate_pct', 'double', { nullable: true }],
      ['sample_qty', 'integer'], ['defect_qty', 'integer'], ['dppm', 'integer', { nullable: true }],
      ['scar_total', 'integer'], ['scar_on_time_count', 'integer'], ['scar_on_time_rate_pct', 'double', { nullable: true }],
      ['composite_score', 'double', { nullable: true }], ['grade', 'string', { values: QMS_SUPPLIER_GRADES }],
      ['trust_level', 'string', { values: ['certified_rule', 'empirical_estimate'] }],
      ['plm_risk_level', 'string', { values: QMS_SUPPLIER_RISKS }], ['snapshot_json', 'jsonb'],
      ['computed_by', 'string'], ['computed_at', 'date'], ['row_version', 'integer', { defaultValue: 1 }],
    ],
    indexes: [
      { name: 'uq_qms_ssc_code', fields: ['scorecard_code'], unique: true },
      { name: 'uq_qms_ssc_period_name', fields: ['period_key', 'supplier_name'], unique: true },
    ],
  },
  {
    name: 'qms_supplier_freezes', title: '供应商预警与优选冻结',
    fields: [
      ['freeze_code', 'string'], ['scorecard_id', 'bigInt', { nullable: true, references: 'qms_supplier_scorecards' }],
      ['supplier_code', 'string'], ['supplier_name', 'string'], ['part_sap_code', 'string', { nullable: true }],
      ['target_risk_level', 'string', { values: QMS_FREEZE_TARGETS }], ['freeze_preferred', 'boolean'],
      ['reason', 'text'], ['status', 'string', { values: QMS_FREEZE_STATUSES }],
      ['requested_by', 'string'], ['requester_key', 'string'], ['approved_by', 'string', { nullable: true }],
      ['approved_at', 'date', { nullable: true }], ['plm_sync_status', 'string', { values: QMS_PLM_SYNC_STATUSES }],
      ['plm_risk_id', 'bigInt', { nullable: true }], ['proof_id', 'bigInt', { nullable: true, references: 'qms_decision_proofs' }],
      ['proof_code', 'string', { nullable: true }], ['row_version', 'integer', { defaultValue: 1 }],
    ],
    indexes: [
      { name: 'uq_qms_sfr_code', fields: ['freeze_code'], unique: true },
      { name: 'idx_qms_sfr_status', fields: ['status', 'id'] },
      { name: 'idx_qms_sfr_card', fields: ['scorecard_id'] },
    ],
    checks: {
      chk_qms_sfr_proof: "status <> 'approved' OR (proof_id IS NOT NULL AND proof_code IS NOT NULL)",
      chk_qms_sfr_sync: "plm_sync_status <> 'synced' OR plm_risk_id IS NOT NULL",
    },
  },
];
