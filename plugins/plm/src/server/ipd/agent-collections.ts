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
  field('active_attachment_ids', '当前附件标识', 'jsonb', true),
  field('content_markdown', '交付件正文', 'text', true),
  field('artifact_url', '产物链接', 'text', true),
  field('ai_draft_meta', '起草元数据', 'jsonb', true),
  field('precheck_meta', '交付件预检与抽查记录', 'jsonb', true),
  { ...choice('status', '交付状态', deliverableStatuses), defaultValue: 'pending' },
  { ...field('lock_version', '锁版本', 'integer'), defaultValue: 1 },
];

const revision = () => [
  { ...field('version', '版本', 'integer'), defaultValue: 1 },
  field('updated_by', '更新人标识'),
  field('updated_at', '更新时间', 'date'),
];

const roundKey = ['project_id', 'node_key', 'round_no'];
const roundFields = () => [
  field('project_id', '项目编号'), field('node_key', '节点键'), field('round_no', '轮次', 'integer'),
];

export const FORMAL_REVIEW_COLLECTIONS = [
  defineCollection({
    name: 'rd_ipd_formal_review_rounds', title: '正式评审轮次', createdAt: false, updatedAt: false,
    indexes: [{ name: 'uq_rd_ipd_frev_round', fields: roundKey, unique: true }],
    fields: [
      ...roundFields(), field('initiator_id', '发起人标识'), field('started_at', '发起时间', 'date'),
      field('status', '评审状态'), field('snapshot_json', '送审材料', 'jsonb'),
      field('report_json', '汇总报告', 'jsonb', true), field('closed_at', '汇总时间', 'date', true),
    ],
  }),
  defineCollection({
    name: 'rd_ipd_formal_review_items', title: '正式评审会签', createdAt: false, updatedAt: false,
    indexes: [{ name: 'idx_rd_ipd_frev_item_r', fields: [...roundKey, 'item_key', 'reviewer_id'], unique: true }],
    fields: [
      ...roundFields(), field('item_key', '要素键'), field('reviewer_id', '审核人标识'),
      field('verdict', '审核结论'), field('opinion', '整改意见', 'text', true),
      field('submitted_at', '会签时间', 'date', true),
    ],
  }),
  defineCollection({
    name: 'rd_ipd_project_team_members', title: '项目团队成员', createdAt: false, updatedAt: false,
    indexes: [
      { name: 'idx_rd_ipd_team_proj_role', fields: ['project_id', 'role_key'] },
      { name: 'idx_rd_ipd_team_proj_user', fields: ['project_id', 'user_id'] },
    ],
    fields: [
      field('project_id', '项目编号'), field('role_key', '角色键'), field('role_name', '角色名称'),
      field('user_id', '用户标识', 'string', true), field('member_id', '成员标识', 'string', true),
      field('display_name', '人员姓名'), { ...field('sort_order', '排序号', 'integer'), defaultValue: 0 },
      field('updated_by', '更新人标识'), field('updated_at', '更新时间', 'date'),
    ],
  }),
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
      field('status', '评审流转状态', 'string', true),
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
