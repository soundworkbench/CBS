import { QMS_RMA_BLAME, QMS_RMA_CHANNELS, QMS_RMA_SEVERITIES, QMS_RMA_STATUSES, QMS_RMA_TARGETS } from '../../shared/rma';
import type { Definition } from './inspection';

export const rmaDefinitions: Definition[] = [
  {
    name: 'qms_rma_cases', title: '客诉客退',
    fields: [
      ['rma_code', 'string'], ['title', 'string'], ['source_channel', 'string', { values: QMS_RMA_CHANNELS }],
      ['severity', 'string', { values: QMS_RMA_SEVERITIES }], ['sla_hours', 'integer'], ['sla_due_at', 'date'],
      ['serial_no', 'string'], ['part_code', 'string'], ['part_name', 'string'], ['lot_no', 'string'],
      ['affected_products_json', 'jsonb'], ['ex_proof', 'boolean'], ['plm_ex_locked', 'boolean'], ['customer_ref', 'string'],
      ['blame_category', 'string', { values: QMS_RMA_BLAME }], ['status', 'string', { values: QMS_RMA_STATUSES }],
      ['teardown_notes', 'text'], ['internal_memo', 'text'], ['evidence_media_json', 'jsonb'],
      ['linked_capa_id', 'bigInt', { nullable: true, references: 'qms_capa' }],
      ['linked_capa_code', 'string', { nullable: true }], ['linked_plm_issue_code', 'string', { nullable: true }],
      ['external_report_json', 'jsonb', { nullable: true }],
      ['proof_id', 'bigInt', { nullable: true, references: 'qms_decision_proofs' }],
      ['proof_code', 'string', { nullable: true }], ['owner_name', 'string'], ['created_by', 'string'],
      ['closed_at', 'date', { nullable: true }], ['row_version', 'integer', { defaultValue: 1 }],
      ['created_at', 'date'], ['updated_at', 'date'],
    ],
    indexes: [
      { name: 'uq_qms_rma_code', fields: ['rma_code'], unique: true },
      { name: 'idx_qms_rma_status', fields: ['status', 'severity', 'sla_due_at'] },
      { name: 'idx_qms_rma_part', fields: ['part_code', 'serial_no'] },
    ],
    checks: {
      chk_qms_rma_ex: 'NOT plm_ex_locked OR ex_proof',
      chk_qms_rma_media: 'jsonb_array_length(evidence_media_json) <= 10',
    },
  },
  {
    name: 'qms_rma_sync_events', title: '客退处置流水',
    fields: [
      ['rma_id', 'bigInt', { references: 'qms_rma_cases' }], ['rma_code', 'string'],
      ['event_type', 'string', { values: Object.keys(QMS_RMA_TARGETS) }],
      ['target_system', 'string', { values: Object.values(QMS_RMA_TARGETS) }],
      ['summary', 'text'], ['payload_json', 'jsonb'], ['actor_name', 'string'], ['created_at', 'date'],
    ],
    indexes: [{ name: 'idx_qms_rma_events', fields: ['rma_id', 'id'] }],
  },
];
