import { weeklyFields } from '../../shared/weekly';
import { deliverableFields } from './agent-collections';
import { echoFields } from '../meegle-writeback/schema';
import {
  defineCollection,
  type CollectionFieldOptions,
  type CollectionOptions,
  type Database,
} from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

// ==================== Additive Field Specs for Existing Tables ====================

export const RD_PROJECTS_ADDITIVE_FIELDS: CollectionFieldOptions[] = [
  ...echoFields(),
  ...weeklyFields.map(({ key, column, label }): CollectionFieldOptions => key === 'required'
    ? { name: column, type: 'boolean', allowNull: true, interface: 'checkbox',
        uiSchema: { title: label, type: 'boolean', 'x-component': 'Checkbox' } }
    : { name: column, type: 'text', allowNull: true, interface: 'textarea',
        uiSchema: { title: label, type: 'string', 'x-component': 'Input.TextArea' } }),
  { name: 'weekly_synced_at', type: 'date', allowNull: true, interface: 'datetime',
    uiSchema: { title: '周会字段同步时间', type: 'string', readOnly: true } },
  {
    type: 'string',
    name: 'source',
    allowNull: false,
    defaultValue: 'meegle',
    index: true,
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '项目来源',
      'x-component': 'Select',
      enum: [
        { value: 'native', label: '工作台原生', color: 'blue' },
        { value: 'meegle', label: '飞书项目只读', color: 'default' },
      ],
    },
  },
  {
    type: 'string',
    name: 'grade',
    allowNull: false,
    defaultValue: 'A',
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '项目等级',
      'x-component': 'Select',
      enum: [
        { value: 'S', label: 'S 级（全新平台/重大战略）', color: 'red' },
        { value: 'A', label: 'A 级（标准整机开发）', color: 'blue' },
        { value: 'B', label: 'B 级（衍生/快速迭代）', color: 'green' },
      ],
    },
  },
  {
    type: 'string',
    name: 'planning_product_code',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '规划中心产品编码', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'template_key',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: 'IPD 流程模板键', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'lpdt_role_code',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '项目经理', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'project_category',
    allowNull: true,
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '项目类别',
      'x-component': 'Select',
      enum: [
        { value: '进行中', label: '进行中', color: 'processing' },
        { value: '维护中', label: '维护中', color: 'blue' },
        { value: '已结项', label: '已结项', color: 'success' },
        { value: '已暂停', label: '已暂停', color: 'warning' },
      ],
    },
  },
  {
    type: 'integer',
    name: 'lock_version',
    allowNull: false,
    defaultValue: 1,
    interface: 'integer',
    uiSchema: { type: 'number', title: '乐观锁版本号', 'x-component': 'InputNumber' },
  },
  {
    type: 'jsonb',
    name: 'project_members',
    allowNull: true,
    interface: 'json',
    uiSchema: { type: 'array', title: '项目成员', 'x-component': 'Input.JSON' },
  },
  {
    type: 'jsonb',
    name: 'local_edited_fields',
    allowNull: false,
    defaultValue: [],
    interface: 'json',
    uiSchema: { type: 'array', title: '本地已编辑字段集合', 'x-component': 'Input.JSON' },
  },
  {
    type: 'date',
    name: 'local_edited_at',
    allowNull: true,
    interface: 'datetime',
    uiSchema: { type: 'string', title: '最近本地编辑时间', 'x-component': 'DatePicker' },
  },
  {
    type: 'string',
    name: 'local_edited_by',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '最近本地编辑人', 'x-component': 'Input' },
  },
  {
    type: 'jsonb',
    name: 'rematch_rollback_json',
    allowNull: true,
    interface: 'json',
    uiSchema: { type: 'object', title: '流程重匹配回滚元数据', 'x-component': 'Input.JSON' },
  },
];

export const RD_WORKFLOW_NODES_ADDITIVE_FIELDS: CollectionFieldOptions[] = [
  ...echoFields({ allowNull: true }),
  { type: 'jsonb', name: 'local_edited_fields', allowNull: true, defaultValue: [],
    interface: 'json', uiSchema: { title: '节点本地编辑字段', type: 'array', readOnly: true } },
  { type: 'text', name: 'note', allowNull: true,
    interface: 'textarea', uiSchema: { title: '进展备注', type: 'string', readOnly: true } },
  { type: 'integer', name: 'sync_order', allowNull: true,
    interface: 'integer', uiSchema: { title: '同步排序', type: 'number', readOnly: true } },
  {
    type: 'string',
    name: 'source',
    allowNull: false,
    defaultValue: 'meegle',
    index: true,
    interface: 'select',
    uiSchema: {
      type: 'string',
      title: '节点来源',
      'x-component': 'Select',
      enum: [
        { value: 'native', label: '工作台原生', color: 'blue' },
        { value: 'meegle', label: '飞书项目只读', color: 'default' },
      ],
    },
  },
  {
    type: 'integer',
    name: 'lock_version',
    allowNull: false,
    defaultValue: 1,
    interface: 'integer',
    uiSchema: { type: 'number', title: '节点乐观锁版本号', 'x-component': 'InputNumber' },
  },
  {
    type: 'string',
    name: 'owner_role',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '责任角色', 'x-component': 'Input' },
  },
  {
    type: 'boolean',
    name: 'is_tailored_out',
    allowNull: false,
    defaultValue: false,
    interface: 'checkbox',
    uiSchema: { type: 'boolean', title: '按等级裁剪跳过', 'x-component': 'Checkbox' },
  },
  {
    type: 'string',
    name: 'planned_start',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '计划开始日期', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'planned_end',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '计划完成日期', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'actual_start',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '实际开始日期', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'actual_end',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '实际完成日期', 'x-component': 'Input' },
  },
  {
    type: 'string',
    name: 'parent_node_key',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '父级节点键', 'x-component': 'Input' },
  },
  {
    type: 'boolean',
    name: 'is_summary',
    allowNull: true,
    interface: 'checkbox',
    uiSchema: { type: 'boolean', title: '是否汇总节点', 'x-component': 'Checkbox' },
  },
  {
    type: 'string',
    name: 'plan_level',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '计划层级', 'x-component': 'Input' },
  },
  {
    type: 'boolean',
    name: 'archived',
    allowNull: true,
    interface: 'checkbox',
    uiSchema: { type: 'boolean', title: '是否已软归档', 'x-component': 'Checkbox' },
  },
  {
    type: 'string',
    name: 'legacy_snapshot_id',
    allowNull: true,
    interface: 'input',
    uiSchema: { type: 'string', title: '归档快照批次号', 'x-component': 'Input' },
  },
];

// ==================== 6 Native IPD Engine Collections ====================

export const rdIpdTemplatesCollection = defineCollection({
  name: 'rd_ipd_templates',
  title: 'IPD 原生流程模板与预评审规则集',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['template_key'], unique: true },
    { fields: ['category'] },
    { fields: ['is_active'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'template_key',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '模板唯一键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '模板名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'category',
      allowNull: false,
      defaultValue: 'PDP',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '流程类别',
        'x-component': 'Select',
        enum: [
          { value: 'PDP', label: 'PDP 产品开发', color: 'blue' },
          { value: 'TDP', label: 'TDP 技术预研', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'version',
      allowNull: false,
      defaultValue: '2.0',
      interface: 'input',
      uiSchema: { type: 'string', title: '模板版本', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'is_active',
      allowNull: false,
      defaultValue: true,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否启用', 'x-component': 'Checkbox' },
    },
    {
      type: 'jsonb',
      name: 'phases_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '6 阶段定义', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'lanes_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '4 泳道定义', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'nodes_schema_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '节点蓝图与裁剪规则', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'deliverables_schema_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '阶段交付件规范清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'criteria_schema_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '预评审要素与否决规则', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'guardrails_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '研发工程护栏清单', 'x-component': 'Input.JSON' },
    },
  ],
});

export const rdNodeDeliverablesCollection = defineCollection({
  name: 'rd_node_deliverables',
  title: 'IPD 节点 × PLM 受控交付件挂接',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_node_deliv_proj_node_art',
      fields: ['project_work_item_id', 'node_key', 'artifact_kind', 'artifact_ref_id'],
      unique: true,
    },
    { fields: ['project_work_item_id', 'node_key'] },
    { fields: ['artifact_kind'] },
  ],
  fields: [
    ...deliverableFields,
    {
      type: 'string',
      name: 'project_work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'node_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'deliverable_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '交付件名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'artifact_kind',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '受控产物类型',
        'x-component': 'Select',
        enum: [
          { value: 'ebom_baseline', label: 'PLM EBOM 基线', color: 'blue' },
          { value: 'vault_file_3d', label: '3D 电子仓受控图档', color: 'geekblue' },
          { value: 'dvt_report', label: 'DVT 测试与验证报告', color: 'cyan' },
          { value: 'release_package', label: '受控外发包', color: 'purple' },
          { value: 'quality_gate', label: '质量缺陷闭环核验', color: 'orange' },
          { value: 'compliance_cert', label: '安规/防护认证', color: 'green' },
          { value: 'document', label: '评审文档资料', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'artifact_ref_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'PLM 产物主键/编号', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'is_required',
      allowNull: false,
      defaultValue: true,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否必交', 'x-component': 'Checkbox' },
    },
    {
      type: 'string',
      name: 'auto_check_rule',
      allowNull: true,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: 'PLM 自动核验规则',
        'x-component': 'Select',
        enum: [
          { value: 'ebom_frozen', label: 'EBOM 基线已冻结', color: 'blue' },
          { value: 'markups_closed', label: '3D 批注已闭环', color: 'geekblue' },
          { value: 'dvt_critical_zero', label: '致命/严重缺陷清零', color: 'red' },
          { value: 'vault_released', label: '受控电子仓/外发包已发布', color: 'green' },
        ],
      },
    },
    {
      type: 'string',
      name: 'last_verified_status',
      allowNull: false,
      defaultValue: 'pending',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '最近核验结论',
        'x-component': 'Select',
        enum: [
          { value: 'pass', label: '通过', color: 'success' },
          { value: 'block', label: '阻断', color: 'error' },
          { value: 'pending', label: '待核验', color: 'default' },
        ],
      },
    },
    {
      type: 'date',
      name: 'last_verified_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '最近核验时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'bound_by_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '绑定操作人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'bound_by_role',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '绑定操作人角色', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'note',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '说明备注', 'x-component': 'Input.TextArea' },
    },
  ],
});

export const rdNodeCommentsCollection = defineCollection({
  name: 'rd_node_comments',
  title: 'IPD 节点协作评论',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['project_work_item_id', 'node_key'] },
    { fields: ['feishu_message_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'project_work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'node_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'author_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '评论人内部用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'author_role',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '评论人角色', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'mention_roles',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '提及角色清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'body',
      allowNull: false,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '评论内容', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'source_channel',
      allowNull: false,
      defaultValue: 'workbench',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '来源渠道',
        'x-component': 'Select',
        enum: [
          { value: 'workbench', label: '研发工作台', color: 'blue' },
          { value: 'feishu_card', label: '飞书交互卡片', color: 'cyan' },
          { value: 'system_guard', label: '系统自动核验', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'feishu_message_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '飞书消息 ID', 'x-component': 'Input' },
    },
  ],
});

export const rdNodeAuditLogsCollection = defineCollection({
  name: 'rd_node_audit_logs',
  title: 'IPD 节点不可变审计轨迹',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { fields: ['project_work_item_id', 'node_key'] },
    { fields: ['action'] },
    { fields: ['idempotency_key'], unique: true },
  ],
  fields: [
    {
      type: 'string',
      name: 'project_work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'node_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'action',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '审计动作', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'actor_role',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人角色', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'source_channel',
      allowNull: false,
      defaultValue: 'workbench',
      interface: 'input',
      uiSchema: { type: 'string', title: '来源渠道', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'before_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '变更前快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'after_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '变更后快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'idempotency_key',
      unique: true,
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '幂等防重键', 'x-component': 'Input' },
    },
  ],
});

export const rdPrereviewChecklistsCollection = defineCollection({
  name: 'rd_prereview_checklists',
  title: 'PMO 预评审核验清单项',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_prereview_proj_node_item',
      fields: ['project_work_item_id', 'node_key', 'item_key'],
      unique: true,
    },
    { fields: ['project_work_item_id', 'node_key'] },
    { fields: ['stage'] },
    { fields: ['is_veto'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'project_work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'node_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'item_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '评审要素键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '预评审阶段', 'x-component': 'Input' },
    },
    {
      type: 'float',
      name: 'sort_order',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '排序号', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '评审要素标题', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'is_veto',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '一票否决项', 'x-component': 'Checkbox' },
    },
    {
      type: 'string',
      name: 'check_mode',
      allowNull: false,
      defaultValue: 'manual',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '核验模式',
        'x-component': 'Select',
        enum: [
          { value: 'auto_plm', label: 'PLM 实时自动核验', color: 'blue' },
          { value: 'ai_doc', label: 'AI 文档预评审', color: 'purple' },
          { value: 'manual', label: '人工自检核验', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'auto_rule',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: 'PLM 自动核验规则键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'cross_stage_ref',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '跨阶段基线引用', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'related_docs_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '关联交付件清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'criteria_prompt',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '判定标准说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'verdict',
      allowNull: false,
      defaultValue: 'pending',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '核验结论',
        'x-component': 'Select',
        enum: [
          { value: 'pending', label: '待评审', color: 'default' },
          { value: 'pass', label: '通过', color: 'success' },
          { value: 'fail', label: '不通过', color: 'error' },
          { value: 'conditional_pass', label: '有条件通过', color: 'warning' },
        ],
      },
    },
    {
      type: 'boolean',
      name: 'is_checked',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否已核验勾选', 'x-component': 'Checkbox' },
    },
    {
      type: 'string',
      name: 'checked_by_role',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '核验人角色', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'checked_by_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '核验人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'checked_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '核验时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'text',
      name: 'evidence_note',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '核验依据与缺件说明', 'x-component': 'Input.TextArea' },
    },
  ],
});

export const rdPrereviewRunsCollection = defineCollection({
  name: 'rd_prereview_runs',
  title: 'PMO 预评审运行批次与快照',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { fields: ['run_key'], unique: true },
    { fields: ['project_work_item_id', 'node_key'] },
    { fields: ['status'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'run_key',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '运行批次键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'project_work_item_id',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'node_key',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '节点键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '预评审阶段', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'completed',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '批次状态',
        'x-component': 'Select',
        enum: [
          { value: 'running', label: '评审中', color: 'processing' },
          { value: 'completed', label: '已完成', color: 'success' },
          { value: 'failed', label: '失败', color: 'error' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'pass_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '通过项数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'fail_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '不通过项数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'pending_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '待评审项数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'veto_failed_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '一票否决失败数', 'x-component': 'InputNumber' },
    },
    {
      type: 'text',
      name: 'summary_text',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '结论汇总', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'trigger_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '触发人用户 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'trigger_role',
      allowNull: false,
      defaultValue: 'PDT经理',
      interface: 'input',
      uiSchema: { type: 'string', title: '触发人角色', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'results_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '要素判定快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'date',
      name: 'started_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '开始时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'finished_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '完成时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const IPD_COLLECTIONS: CollectionOptions[] = [
  rdIpdTemplatesCollection,
  rdNodeDeliverablesCollection,
  rdNodeCommentsCollection,
  rdNodeAuditLogsCollection,
  rdPrereviewChecklistsCollection,
  rdPrereviewRunsCollection,
];

export const IPD_COLLECTION_NAMES: readonly string[] = IPD_COLLECTIONS.map((c) => c.name);

export const IPD_ADDITIVE_FIELDS_BY_COLLECTION: Record<string, CollectionFieldOptions[]> = {
  rd_projects: RD_PROJECTS_ADDITIVE_FIELDS,
  rd_workflow_nodes: RD_WORKFLOW_NODES_ADDITIVE_FIELDS,
};

/**
 * Extended status enum values for rd_workflow_nodes (backwards-compatible with Meegle 'doing'/'finished').
 */
export const RD_WORKFLOW_NODE_STATUS_ENUM = [
  { value: 'not_started', label: '未开始', color: 'default' },
  { value: 'in_progress', label: '进行中', color: 'processing' },
  { value: 'pre_review', label: '预评审中', color: 'purple' },
  { value: 'done', label: '已完成', color: 'success' },
  { value: 'blocked', label: '已阻塞', color: 'error' },
  { value: 'skipped', label: '不适用（跳过）', color: 'default' },
  { value: 'doing', label: '进行中（飞书只读）', color: 'processing' },
  { value: 'finished', label: '已完成（飞书只读）', color: 'success' },
] as const;

/**
 * Idempotent PostgreSQL additive column DDL for existing IPD tables.
 */
export const IPD_ADDITIVE_MIGRATION_SQL: readonly string[] = [
  `ALTER TABLE IF EXISTS rd_ipd_review_findings ADD COLUMN IF NOT EXISTS status VARCHAR(32)`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS content_markdown TEXT`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS active_attachment_ids JSONB`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS artifact_url TEXT`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS ai_draft_meta JSONB`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS precheck_meta JSONB`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS status VARCHAR(255) NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE IF EXISTS rd_node_deliverables ADD COLUMN IF NOT EXISTS lock_version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS source VARCHAR(32) NOT NULL DEFAULT 'meegle'`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS grade VARCHAR(16) NOT NULL DEFAULT 'A'`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS planning_product_code VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS template_key VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS project_members JSONB`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS lpdt_role_code VARCHAR(80)`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS project_category VARCHAR(32)`,
  `ALTER TABLE IF EXISTS rd_projects ALTER COLUMN project_category DROP NOT NULL`,
  `ALTER TABLE IF EXISTS rd_projects ALTER COLUMN project_category DROP DEFAULT`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS lock_version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS local_edited_fields JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS local_edited_at TIMESTAMPTZ`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS local_edited_by VARCHAR(128)`,
  `ALTER TABLE IF EXISTS rd_projects ADD COLUMN IF NOT EXISTS rematch_rollback_json JSONB`,
  `DO $$
DECLARE
  rel regclass := to_regclass('rd_projects');
  has_status boolean := false;
  has_raw_json boolean := false;
  finished_cond text := '';
BEGIN
  IF rel IS NULL THEN
    RETURN;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = rel AND attname = 'status' AND attnum > 0 AND NOT attisdropped
  ) INTO has_status;
  SELECT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = rel AND attname = 'raw_json' AND attnum > 0 AND NOT attisdropped
  ) INTO has_raw_json;
  IF has_status AND has_raw_json THEN
    finished_cond := $c$(status IN ('done', 'archived') OR COALESCE(raw_json->'project'->>'fin', '') IN ('1', 'true'))$c$;
  ELSIF has_status THEN
    finished_cond := $c$(status IN ('done', 'archived'))$c$;
  ELSIF has_raw_json THEN
    finished_cond := $c$(COALESCE(raw_json->'project'->>'fin', '') IN ('1', 'true'))$c$;
  ELSE
    RETURN;
  END IF;
  EXECUTE format(
    $q$UPDATE rd_projects
       SET project_category = '已结项'
       WHERE (%s)
         AND (
           project_category IS NULL
           OR btrim(project_category) = ''
           OR (
             project_category = '进行中'
             AND NOT (
               jsonb_typeof(COALESCE(local_edited_fields, '[]'::jsonb)) = 'array'
               AND COALESCE(local_edited_fields, '[]'::jsonb) ? 'project_category'
             )
           )
         )$q$,
    finished_cond
  );
END $$`,
  `DO $$ BEGIN IF to_regclass('rd_projects') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_projects_source ON rd_projects (source); END IF; END $$`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS local_edited_fields JSONB DEFAULT '[]'::jsonb,
     ADD COLUMN IF NOT EXISTS note TEXT, ADD COLUMN IF NOT EXISTS sync_order INTEGER`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS source VARCHAR(32) NOT NULL DEFAULT 'meegle'`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS lock_version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS owner_role VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS is_tailored_out BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS planned_start VARCHAR(40)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS planned_end VARCHAR(40)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS actual_start VARCHAR(40)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS actual_end VARCHAR(40)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS parent_node_key VARCHAR(120)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS is_summary BOOLEAN`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS plan_level VARCHAR(64)`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS archived BOOLEAN`,
  `ALTER TABLE IF EXISTS rd_workflow_nodes ADD COLUMN IF NOT EXISTS legacy_snapshot_id VARCHAR(120)`,
  `DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('rd_workflow_nodes')
      AND attname = 'status' AND NOT attisdropped) THEN
      CREATE INDEX IF NOT EXISTS idx_rd_workflow_nodes_archived_status ON rd_workflow_nodes (archived, status);
    END IF;
  END $$`,
  `DO $$ BEGIN IF to_regclass('rd_workflow_nodes') IS NOT NULL THEN CREATE INDEX IF NOT EXISTS idx_rd_workflow_nodes_source ON rd_workflow_nodes (source); END IF; END $$`,
];

type MutableCollectionLike = {
  setField?: (name: string, options: CollectionFieldOptions) => unknown;
  hasField?: (name: string) => boolean;
  getField?: (name: string) => { options?: Record<string, unknown> } | undefined;
  def?: { fields?: CollectionFieldOptions[] };
};

/**
 * Mounts the 6 native IPD collections AND registers additive fields onto existing
 * `rd_projects` and `rd_workflow_nodes` collections (both via NocoBase `setField`
 * and declarative `def.fields` for schema-enforcing mocks).
 */
export function registerIpdCollections(db: Database): void {
  for (const def of IPD_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }

  for (const [targetName, additiveFields] of Object.entries(IPD_ADDITIVE_FIELDS_BY_COLLECTION)) {
    const col = db.getCollection(targetName) as MutableCollectionLike | undefined;
    if (!col) continue;

    for (const field of additiveFields) {
      const alreadyExists =
        (typeof col.hasField === 'function' && col.hasField(field.name)) ||
        (Array.isArray(col.def?.fields) && col.def.fields.some((f) => f.name === field.name));

      if (!alreadyExists) {
        if (typeof col.setField === 'function') {
          col.setField(field.name, field);
        }
        if (Array.isArray(col.def?.fields) && !col.def.fields.some((f) => f.name === field.name)) {
          col.def.fields.push(field);
        }
      }
    }

    // Extend rd_workflow_nodes.status enum metadata to include native statuses alongside Meegle values
    if (targetName === 'rd_workflow_nodes') {
      const statusField = Array.isArray(col.def?.fields)
        ? col.def.fields.find((f) => f.name === 'status')
        : undefined;
      if (statusField?.uiSchema) {
        statusField.uiSchema.enum = [...RD_WORKFLOW_NODE_STATUS_ENUM];
      }
    }
  }
}

/**
 * Executes idempotent PostgreSQL ADD COLUMN IF NOT EXISTS statements for existing tables.
 * Guarded by `isPostgresDb(db)` so Postgres-specific DDL is never issued on SQLite or other dialects.
 */
export async function applyIpdAdditiveSchemaMigration(db: Database): Promise<number> {
  if (!isPostgresDb(db)) return 0;
  if (!db.sequelize || typeof db.sequelize.query !== 'function') return 0;
  let executed = 0;
  for (const sql of IPD_ADDITIVE_MIGRATION_SQL) {
    await db.sequelize.query(sql);
    executed += 1;
  }
  return executed;
}
