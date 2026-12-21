import { defineCollection, type CollectionFieldOptions } from '@nocobase/database';

function field(name: string, title: string, type = 'string', allowNull = false): CollectionFieldOptions {
  const widget = type === 'jsonb' ? 'json' : type === 'date' ? 'datetime' :
    type === 'text' ? 'textarea' : type === 'integer' ? 'integer' : 'input';
  return { name, type, allowNull, interface: widget, uiSchema: { title } };
}

export const deliverableStatuses = ['pending', 'draft', 'submitted', 'verified', 'blocked'] as const;
export const skillKinds = ['draft', 'review'] as const;

function choice(name: string, title: string, values: readonly string[]) {
  return {
    ...field(name, title), interface: 'select',
    uiSchema: { title, type: 'string', enum: values.map(value => ({ value, label: value })) },
  };
}

export const deliverableFields = [
  field('content_markdown', '交付件正文', 'text', true),
  field('artifact_url', '产物链接', 'text', true),
  field('ai_draft_meta', '起草元数据', 'jsonb', true),
  { ...choice('status', '交付状态', deliverableStatuses), defaultValue: 'pending' },
  { ...field('lock_version', '锁版本', 'integer'), defaultValue: 1 },
];

const revision = () => [
  { ...field('version', '版本', 'integer'), defaultValue: 1 },
  field('updated_by', '更新人标识'),
  field('updated_at', '更新时间', 'date'),
];

export const IPD_AGENT_COLLECTIONS = [
  defineCollection({
    name: 'rd_ipd_project_contexts', title: '项目定稿基线', createdAt: false, updatedAt: false,
    indexes: [{ name: 'uq_rd_ipd_proj_ctx_slot', fields: ['project_id', 'slot_key'], unique: true }],
    fields: [
      field('project_id', '项目编号'), field('slot_key', '基线键'),
      field('content_markdown', '定稿正文', 'text', true), field('payload_json', '结构化内容', 'jsonb', true),
      ...revision(),
    ],
  }),
  defineCollection({
    name: 'rd_ipd_node_skills', title: '节点共用技能', createdAt: false, updatedAt: false,
    indexes: [{ name: 'uq_rd_ipd_node_skill_key', fields: ['flow_template_code', 'node_key', 'skill_kind'], unique: true }],
    fields: [
      field('flow_template_code', '流程模板编码'), field('node_key', '节点键'),
      choice('skill_kind', '技能类型', skillKinds), field('skill_markdown', '技能正文', 'text'),
      field('template_markdown', '输出模板', 'text', true), field('rules_json', '规则', 'jsonb', true),
      ...revision(),
    ],
  }),
  defineCollection({
    name: 'rd_ipd_review_findings', title: '节点评审发现', createdAt: false, updatedAt: false,
    indexes: [{ name: 'uq_rd_ipd_rev_find_run', fields: ['project_id', 'node_key', 'run_id'], unique: true }],
    fields: [
      field('project_id', '项目编号'), field('node_key', '节点键'), field('run_id', '运行编号'),
      field('verdict_suggestion', '建议结论'), field('summary_markdown', '评审摘要', 'text'),
      field('findings_json', '发现清单', 'jsonb'), field('created_by', '创建人标识'),
      field('created_at', '创建时间', 'date'),
    ],
  }),
  defineCollection({
    name: 'rd_ipd_agent_events', title: '节点事件', createdAt: false, updatedAt: false,
    indexes: [{ name: 'idx_rd_ipd_evt_proj_id', fields: ['project_id', 'id'] }],
    fields: [
      field('project_id', '项目编号'), field('node_key', '节点键'), field('event_type', '事件类型'),
      field('payload_json', '事件内容', 'jsonb'), field('acked_at', '确认时间', 'date', true),
      field('ack_summary', '确认摘要', 'text', true), field('created_at', '创建时间', 'date'),
    ],
  }),
];
