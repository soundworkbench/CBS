import {
  QMS_AUDIT_STATUSES, QMS_AUDIT_TYPES, QMS_DOC_LEVELS, QMS_DOC_STATUSES,
  QMS_FINDING_SEVERITIES, QMS_FINDING_STATUSES, QMS_STANDARD_SETS,
} from '../../shared/compliance';
import type { Definition } from './inspection';

export const complianceDefinitions: Definition[] = [
  {
    name: 'qms_controlled_docs', title: '受控体系文件',
    fields: [
      ['doc_code', 'string'], ['revision', 'string'], ['title', 'string'],
      ['doc_level', 'string', { values: QMS_DOC_LEVELS }], ['status', 'string', { values: QMS_DOC_STATUSES }],
      ['review_cycle_days', 'integer', { defaultValue: 365 }],
      ['effective_at', 'date', { nullable: true }], ['next_review_at', 'date', { nullable: true }],
      ['obsoleted_at', 'date', { nullable: true }],
      ['superseded_by_id', 'bigInt', { nullable: true, references: 'qms_controlled_docs' }],
      ['plm_file_id', 'string', { nullable: true }], ['plm_doc_rev', 'string', { nullable: true }],
      ['content_summary', 'text'], ['training_triggered', 'boolean'], ['owner_name', 'string'],
      ['approved_by', 'string', { nullable: true }], ['row_version', 'integer', { defaultValue: 1 }],
    ],
    indexes: [
      { name: 'idx_qms_cdoc_code_rev', fields: ['doc_code', 'revision'], unique: true },
      { name: 'idx_qms_cdoc_review', fields: ['status', 'next_review_at'] },
    ],
    checks: { chk_qms_cdoc_cycle: 'review_cycle_days > 0' },
  },
  {
    name: 'qms_audits', title: '体系审核',
    fields: [
      ['audit_code', 'string'], ['title', 'string'], ['audit_type', 'string', { values: QMS_AUDIT_TYPES }],
      ['standard_set', 'string', { values: QMS_STANDARD_SETS }], ['planned_date', 'string'],
      ['lead_auditor', 'string'], ['audit_scope', 'text'], ['checklist_json', 'jsonb'],
      ['status', 'string', { values: QMS_AUDIT_STATUSES }], ['read_only_pack_enabled', 'boolean'],
      ['pack_evidence_codes_json', 'jsonb'], ['row_version', 'integer', { defaultValue: 1 }],
    ],
    indexes: [{ name: 'uq_qms_audit_code', fields: ['audit_code'], unique: true }],
    checks: { chk_qms_pack_codes: "jsonb_typeof(pack_evidence_codes_json) = 'array'" },
  },
  {
    name: 'qms_audit_findings', title: '审核发现项',
    fields: [
      ['finding_code', 'string'], ['audit_id', 'bigInt', { references: 'qms_audits' }],
      ['audit_code', 'string'], ['clause_code', 'string'], ['severity', 'string', { values: QMS_FINDING_SEVERITIES }],
      ['description', 'text'], ['evidence_summary', 'text'], ['status', 'string', { values: QMS_FINDING_STATUSES }],
      ['linked_capa_id', 'bigInt', { nullable: true, references: 'qms_capa' }],
      ['linked_capa_code', 'string', { nullable: true }], ['created_by', 'string'],
      ['row_version', 'integer', { defaultValue: 1 }],
    ],
    indexes: [
      { name: 'uq_qms_finding_code', fields: ['finding_code'], unique: true },
      { name: 'idx_qms_finding_audit', fields: ['audit_id', 'status'] },
    ],
  },
];
