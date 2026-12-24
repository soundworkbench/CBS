import type { CollectionFieldOptions } from '@nocobase/database';

export const issueCollaborationFields: CollectionFieldOptions[] = [
  { name: 'due_date', type: 'string', allowNull: true, interface: 'input', uiSchema: { title: '截止日期', readOnly: true } },
  { name: 'doc_links', type: 'jsonb', allowNull: true, interface: 'json', uiSchema: { title: '文档链接', readOnly: true } },
  { name: 'attachment_ids', type: 'jsonb', allowNull: true, interface: 'json', uiSchema: { title: '附件', readOnly: true } },
];

export const workItemDdl = [
  `ALTER TABLE IF EXISTS rd_ipd_issues
    ADD COLUMN IF NOT EXISTS due_date VARCHAR(32),
    ADD COLUMN IF NOT EXISTS doc_links JSONB,
    ADD COLUMN IF NOT EXISTS attachment_ids JSONB`,
  // History follows a record across projects, so it is read by key alone.
  `DO $$ BEGIN IF to_regclass('rd_node_audit_logs') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_rd_node_audit_key ON rd_node_audit_logs (node_key);
  END IF; END $$`,
];
