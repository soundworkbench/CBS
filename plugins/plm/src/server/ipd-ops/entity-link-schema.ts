import type { CollectionFieldOptions, CollectionOptions } from '@nocobase/database';

export const ENTITY_LINKS = 'rd_ipd_entity_links';

function field(name: string, title: string, type = 'string'): CollectionFieldOptions {
  const widget = type === 'date' ? 'datetime' : type === 'bigInt' ? 'integer' : 'input';
  return { name, type, allowNull: false, interface: widget, uiSchema: { title, readOnly: true } };
}

const pair = ['source_type', 'source_id', 'target_type', 'target_id', 'relation_type'];

// One row is read from both ends, so the two directions can never disagree.
export const rdIpdEntityLinksCollection: CollectionOptions = {
  name: 'rd_ipd_entity_links',
  title: '任务、风险与问题关联',
  createdAt: false,
  updatedAt: false,
  indexes: [
    { name: 'uq_rd_ipd_entity_link', fields: pair, unique: true },
    { name: 'idx_rd_ipd_entity_link_tgt', fields: ['target_type', 'target_id'] },
  ],
  fields: [
    field('source_type', '来源类型'), field('source_id', '来源记录', 'bigInt'),
    field('target_type', '去向类型'), field('target_id', '去向记录', 'bigInt'),
    { ...field('relation_type', '关联关系'), defaultValue: 'derived' },
    field('created_by', '创建人标识'), field('created_at', '创建时间', 'date'),
  ],
};

export const entityLinksDdl = [
  `CREATE TABLE IF NOT EXISTS rd_ipd_entity_links (
    id BIGSERIAL PRIMARY KEY,
    source_type VARCHAR(16) NOT NULL CHECK (source_type IN ('task','risk','issue')), source_id BIGINT NOT NULL,
    target_type VARCHAR(16) NOT NULL CHECK (target_type IN ('task','risk','issue')), target_id BIGINT NOT NULL,
    relation_type VARCHAR(32) NOT NULL DEFAULT 'derived',
    created_by VARCHAR(128) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_ipd_entity_link ON rd_ipd_entity_links (${pair.join(', ')})`,
  'CREATE INDEX IF NOT EXISTS idx_rd_ipd_entity_link_tgt ON rd_ipd_entity_links (target_type, target_id)',
  'ALTER TABLE IF EXISTS rd_ipd_issues ADD COLUMN IF NOT EXISTS stage_name VARCHAR(64)',
];
