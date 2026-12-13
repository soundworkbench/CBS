import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import {
  buildCommercialLoopDdlStatements,
  COMMERCIAL_LOOP_DDL_STATEMENTS,
  COMMERCIAL_LOOP_INDEX_NAMES,
  ensureCommercialLoopTables,
} from './ddl';

export {
  buildCommercialLoopDdlStatements,
  COMMERCIAL_LOOP_DDL_STATEMENTS,
  COMMERCIAL_LOOP_INDEX_NAMES,
  ensureCommercialLoopTables,
};

export const rdBusinessCasesCollection = defineCollection({
  name: 'rd_business_cases',
  title: '单页商业论证（Charter 与 3 年财务模型）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_bizcase_proj_scen', fields: ['project_code', 'scenario'], unique: true },
    { name: 'idx_rd_bizcase_proj_id', fields: ['project_id'] },
    { name: 'idx_rd_bizcase_status', fields: ['status', 'product_line'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'project_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联研发项目 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'project_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '项目代号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_line',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '所属产品线', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '商业论证标题', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'scenario',
      allowNull: false,
      defaultValue: 'base',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '测算情景',
        'x-component': 'Select',
        enum: [
          { value: 'base', label: '基准情景 (Base)', color: 'blue' },
          { value: 'bull', label: '乐观情景 (Bull)', color: 'green' },
          { value: 'bear', label: '保守情景 (Bear)', color: 'orange' },
        ],
      },
    },
    {
      type: 'double',
      name: 'discount_rate_pct',
      allowNull: false,
      defaultValue: 10,
      interface: 'number',
      uiSchema: { type: 'number', title: '折现率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'rd_capex_k',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '研发资本化投入 (千元)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'rd_opex_k',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '研发费用化投入 (千元)', 'x-component': 'InputNumber' },
    },
    {
      type: 'jsonb',
      name: 'yearly_plan_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '3 年财务预测明细', 'x-component': 'Input.JSON' },
    },
    {
      type: 'double',
      name: 'npv_k',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '净现值 NPV (千元)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'irr_pct',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '内部收益率 IRR (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'payback_months',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '投资回收期 (月)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'gross_margin_pct',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '综合毛利率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '论证状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿测算', color: 'default' },
          { value: 'under_review', label: '评审中', color: 'blue' },
          { value: 'baseline_frozen', label: '基线已冻结', color: 'green' },
          { value: 'superseded', label: '已被取代', color: 'orange' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: 'PDT经理',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdRoadmapDependenciesCollection = defineCollection({
  name: 'rd_roadmap_dependencies',
  title: '多代产品路标跨项目依赖红线',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_rm_dep_pair',
      fields: [
        'upstream_project_id',
        'upstream_milestone',
        'downstream_project_id',
        'downstream_milestone',
      ],
      unique: true,
    },
    { name: 'idx_rd_rm_dep_upstream', fields: ['upstream_project_id'] },
    { name: 'idx_rd_rm_dep_downstream', fields: ['downstream_project_id'] },
    { name: 'idx_rd_rm_dep_status', fields: ['status', 'risk_level'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'upstream_project_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '上游项目 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'upstream_milestone',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '上游里程碑', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'downstream_project_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '下游项目 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'downstream_milestone',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '下游里程碑', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'dependency_type',
      allowNull: false,
      defaultValue: 'finish_to_start',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '依赖类型',
        'x-component': 'Select',
        enum: [
          { value: 'finish_to_start', label: '完成-开始 (FS)', color: 'blue' },
          { value: 'start_to_start', label: '开始-开始 (SS)', color: 'cyan' },
          { value: 'cbb_ready', label: 'CBB 货架就绪', color: 'purple' },
          { value: 'cert_ready', label: '认证/安规就绪', color: 'orange' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'lag_days',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '依赖提前/滞后天数', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'risk_level',
      allowNull: false,
      defaultValue: 'medium',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '风险等级',
        'x-component': 'Select',
        enum: [
          { value: 'low', label: '低风险', color: 'default' },
          { value: 'medium', label: '中风险', color: 'blue' },
          { value: 'high', label: '高风险', color: 'orange' },
          { value: 'critical', label: '红线关键', color: 'red' },
        ],
      },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'active',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '跟踪状态',
        'x-component': 'Select',
        enum: [
          { value: 'active', label: '生效跟踪中', color: 'red' },
          { value: 'mitigated', label: '已采取缓释措施', color: 'orange' },
          { value: 'resolved', label: '已解除', color: 'green' },
        ],
      },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '依赖说明与应对备注', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: 'PDT经理',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdPostLaunchReviewsCollection = defineCollection({
  name: 'rd_post_launch_reviews',
  title: '上市后商业复盘台账（90/180/365天）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_plr_proj_win', fields: ['project_id', 'review_window'], unique: true },
    { name: 'idx_rd_plr_bizcase', fields: ['business_case_id'] },
    { name: 'idx_rd_plr_verdict', fields: ['verdict'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'project_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '研发项目 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'business_case_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联商业论证 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'review_window',
      allowNull: false,
      defaultValue: 'day_90',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '复盘窗口',
        'x-component': 'Select',
        enum: [
          { value: 'day_90', label: '上市 90 天', color: 'blue' },
          { value: 'day_180', label: '上市 180 天', color: 'cyan' },
          { value: 'day_365', label: '上市 365 天', color: 'purple' },
        ],
      },
    },
    {
      type: 'double',
      name: 'planned_revenue_k',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '计划营收 (千元)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'actual_revenue_k',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '实际营收 (千元)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'planned_margin_pct',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '计划毛利率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'actual_margin_pct',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '实际毛利率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'variance_pct',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '营收偏差率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'verdict',
      allowNull: false,
      defaultValue: 'on_track',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '商业达成判定',
        'x-component': 'Select',
        enum: [
          { value: 'exceeded', label: '超额达成', color: 'green' },
          { value: 'on_track', label: '符合预期', color: 'blue' },
          { value: 'below_plan', label: '低于预期', color: 'orange' },
          { value: 'pivot_needed', label: '需商业纠偏', color: 'red' },
        ],
      },
    },
    {
      type: 'text',
      name: 'lessons_learned_md',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '商业与研发经验复盘', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'jsonb',
      name: 'action_items_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '闭环改进措施清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: 'PDT经理',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const COMMERCIAL_LOOP_COLLECTIONS: readonly CollectionOptions[] = [
  rdBusinessCasesCollection,
  rdRoadmapDependenciesCollection,
  rdPostLaunchReviewsCollection,
];

export const COMMERCIAL_LOOP_COLLECTION_NAMES = [
  'rd_business_cases',
  'rd_roadmap_dependencies',
  'rd_post_launch_reviews',
] as const;

/**
 * Security Redline: all 3 commercial-loop tables carry financial baseline freeze guards,
 * DAG cycle invariants, and CAS optimistic locking, so raw NocoBase REST mutations MUST
 * be restricted and routed exclusively through `/api/rdWorkbench:*` actions.
 */
export const COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_business_cases',
  'rd_roadmap_dependencies',
  'rd_post_launch_reviews',
] as const;

export const RESTRICTED_REST_COLLECTION_NAMES =
  COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES;

export function registerCommercialLoopCollections(db: Database): void {
  for (const def of COMMERCIAL_LOOP_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}
