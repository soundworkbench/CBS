import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import {
  buildGtmDdlStatements,
  ensureGtmTables,
  GTM_CONSTRAINT_NAMES,
  GTM_DDL_STATEMENTS,
  GTM_INDEX_NAMES,
} from './ddl';

export {
  buildGtmDdlStatements,
  ensureGtmTables,
  GTM_CONSTRAINT_NAMES,
  GTM_DDL_STATEMENTS,
  GTM_INDEX_NAMES,
};

export const rdGtmLaunchPlansCollection = defineCollection({
  name: 'rd_gtm_launch_plans',
  title: 'GTM 上市计划与就绪（营销二级计划）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gtm_lp_plan_code', fields: ['plan_code'], unique: true },
    { name: 'idx_rd_gtm_lp_proj_node', fields: ['project_id', 'product_tree_node_id'] },
    { name: 'idx_rd_gtm_lp_status_gate', fields: ['status', 'ipd_gate_anchor'] },
  ],
  fields: [
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '项目 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'product_tree_node_id', allowNull: true, interface: 'input', uiSchema: { type: 'string', title: '产品树节点', 'x-component': 'Input' } },
    { type: 'string', name: 'plan_code', allowNull: false, unique: true, interface: 'input', uiSchema: { type: 'string', title: '计划编号', 'x-component': 'Input' } },
    { type: 'string', name: 'title', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '标题', 'x-component': 'Input' } },
    { type: 'string', name: 'product_line', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '产品线', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'launch_tier',
      allowNull: false,
      defaultValue: 'tier2_major',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '上市分级',
        'x-component': 'Select',
        enum: [
          { value: 'tier1_flagship', label: 'Tier 1 旗舰发布', color: 'purple' },
          { value: 'tier2_major', label: 'Tier 2 重点迭代', color: 'blue' },
          { value: 'tier3_update', label: 'Tier 3 常规更新', color: 'default' },
        ],
      },
    },
    { type: 'string', name: 'target_ga_date', allowNull: true, interface: 'input', uiSchema: { type: 'string', title: '目标上市日期', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'ipd_gate_anchor',
      allowNull: false,
      defaultValue: 'PDCP',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '对齐 IPD 评审里程碑',
        'x-component': 'Select',
        enum: [
          { value: 'CDCP', label: 'CDCP' },
          { value: 'PDCP', label: 'PDCP' },
          { value: 'TR4A', label: 'TR4A' },
          { value: 'TR5', label: 'TR5' },
          { value: 'LDCP_GA', label: 'LDCP_GA' },
        ],
      },
    },
    { type: 'jsonb', name: 'readiness_items_json', allowNull: false, defaultValue: [], interface: 'json', uiSchema: { type: 'array', title: '就绪核验项', 'x-component': 'Input.JSON' } },
    { type: 'integer', name: 'readiness_score', allowNull: false, defaultValue: 0, interface: 'integer', uiSchema: { type: 'number', title: '就绪度', 'x-component': 'InputNumber' } },
    { type: 'integer', name: 'blocking_count', allowNull: false, defaultValue: 0, interface: 'integer', uiSchema: { type: 'number', title: '阻塞项数', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '上市计划状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿规划' },
          { value: 'active', label: '执行推进中' },
          { value: 'ready_for_ga', label: 'GA 就绪待发' },
          { value: 'launched', label: '已正式上市' },
          { value: 'archived', label: '已归档' },
        ],
      },
    },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '锁版本', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'created_by_user_id', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '创建账号 ID', 'x-component': 'Input' } },
    { type: 'string', name: 'updated_by_user_id', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '更新账号 ID', 'x-component': 'Input' } },
    { type: 'date', name: 'created_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdGtmValuePropositionsCollection = defineCollection({
  name: 'rd_gtm_value_propositions',
  title: 'GTM 卖点与竞争工作台（$APPEALS / FFAB / Battlecard）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_gtm_vp_proj_node', fields: ['project_id', 'product_tree_node_id'] },
    { name: 'idx_rd_gtm_vp_type_status', fields: ['item_type', 'status'] },
  ],
  fields: [
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '项目 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'product_tree_node_id', allowNull: true, interface: 'input', uiSchema: { type: 'string', title: '产品树节点', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'item_type',
      allowNull: false,
      defaultValue: 'ffab_card',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '价值条目类型',
        'x-component': 'Select',
        enum: [
          { value: 'appeals_profile', label: '$APPEALS 8 维评分' },
          { value: 'ffab_card', label: 'FFAB 卖点卡' },
          { value: 'battlecard', label: '竞品攻防卡' },
        ],
      },
    },
    { type: 'string', name: 'title', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '标题', 'x-component': 'Input' } },
    { type: 'string', name: 'target_segment', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '目标客群', 'x-component': 'Input' } },
    { type: 'jsonb', name: 'appeals_scores_json', allowNull: true, interface: 'json', uiSchema: { type: 'object', title: '竞品维度评分', 'x-component': 'Input.JSON' } },
    { type: 'jsonb', name: 'ffab_json', allowNull: true, interface: 'json', uiSchema: { type: 'object', title: '卖点资料', 'x-component': 'Input.JSON' } },
    { type: 'jsonb', name: 'battlecard_json', allowNull: true, interface: 'json', uiSchema: { type: 'object', title: '攻防卡', 'x-component': 'Input.JSON' } },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '核验状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿编写' },
          { value: 'verified', label: '已核验生效' },
          { value: 'archived', label: '已归档' },
        ],
      },
    },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '锁版本', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'created_by_user_id', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '创建账号 ID', 'x-component': 'Input' } },
    { type: 'date', name: 'created_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdGtmSalesKitsCollection = defineCollection({
  name: 'rd_gtm_sales_kits',
  title: 'GTM 六五六销售工具包中心',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gtm_sk_kit_code', fields: ['kit_code'], unique: true },
    { name: 'idx_rd_gtm_sk_proj_node', fields: ['project_id', 'product_tree_node_id'] },
    { name: 'idx_rd_gtm_sk_type_status', fields: ['kit_type', 'approval_status'] },
  ],
  fields: [
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '项目 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'product_tree_node_id', allowNull: true, interface: 'input', uiSchema: { type: 'string', title: '产品树节点', 'x-component': 'Input' } },
    { type: 'string', name: 'kit_code', allowNull: false, unique: true, interface: 'input', uiSchema: { type: 'string', title: '工具包编号', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'kit_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '工具包类型',
        'x-component': 'Select',
        enum: [
          { value: 'one_pager', label: '销售一纸禅' },
          { value: 'presales_deck', label: '分角色售前胶片' },
          { value: 'config_quote', label: '标准配置与目录价' },
          { value: 'sales_playbook', label: '销售指导书' },
          { value: 'internal_faq', label: '内部 FAQ（严禁外发）' },
          { value: 'case_study', label: '行业成功案例' },
        ],
      },
    },
    { type: 'jsonb', name: 'target_roles_json', allowNull: false, defaultValue: [], interface: 'json', uiSchema: { type: 'array', title: '目标角色', 'x-component': 'Input.JSON' } },
    { type: 'string', name: 'title', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '标题', 'x-component': 'Input' } },
    { type: 'text', name: 'summary_content', allowNull: false, defaultValue: '', interface: 'textarea', uiSchema: { type: 'string', title: '摘要', 'x-component': 'Input.TextArea' } },
    { type: 'integer', name: 'word_count', allowNull: false, defaultValue: 0, interface: 'integer', uiSchema: { type: 'number', title: '字数', 'x-component': 'InputNumber' } },
    {
      type: 'string',
      name: 'audience_scope',
      allowNull: false,
      defaultValue: 'internal_only',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '受众范围',
        'x-component': 'Select',
        enum: [
          { value: 'internal_only', label: '仅限内部' },
          { value: 'channel', label: '渠道伙伴' },
          { value: 'customer', label: '客户可见' },
        ],
      },
    },
    { type: 'boolean', name: 'external_share_allowed', allowNull: false, defaultValue: false, interface: 'checkbox', uiSchema: { type: 'boolean', title: '允许外发', 'x-component': 'Checkbox' } },
    { type: 'string', name: 'version_label', allowNull: false, defaultValue: 'v1.0', interface: 'input', uiSchema: { type: 'string', title: '版本', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'approval_status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '发布评审状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿编制' },
          { value: 'in_review', label: '待评审发布' },
          { value: 'published', label: '已发布生效' },
          { value: 'superseded', label: '已被取代' },
        ],
      },
    },
    { type: 'string', name: 'created_by_user_id', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '创建账号 ID', 'x-component': 'Input' } },
    { type: 'string', name: 'reviewer_user_id', allowNull: true, interface: 'input', uiSchema: { type: 'string', title: '评审账号 ID', 'x-component': 'Input' } },
    { type: 'date', name: 'published_at', allowNull: true, interface: 'datetime', uiSchema: { type: 'string', title: '发布时间', 'x-component': 'DatePicker' } },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '锁版本', 'x-component': 'InputNumber' } },
    { type: 'date', name: 'created_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const rdGtmFirstOrdersCollection = defineCollection({
  name: 'rd_gtm_first_orders',
  title: 'GTM 前三单样板点与商业复盘',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_gtm_fo_proj_node', fields: ['project_id', 'product_tree_node_id'] },
    { name: 'idx_rd_gtm_fo_line_stage', fields: ['product_line', 'funnel_stage'] },
    { name: 'idx_rd_gtm_fo_type_outcome', fields: ['record_type', 'outcome'] },
  ],
  fields: [
    { type: 'bigInt', name: 'project_id', allowNull: true, interface: 'integer', uiSchema: { type: 'number', title: '项目 ID', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'product_tree_node_id', allowNull: true, interface: 'input', uiSchema: { type: 'string', title: '产品树节点', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'record_type',
      allowNull: false,
      defaultValue: 'lighthouse_order',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '记录类型',
        'x-component': 'Select',
        enum: [
          { value: 'lighthouse_order', label: '前三单样板点' },
          { value: 'win_loss_review', label: 'Win/Loss 商业复盘' },
        ],
      },
    },
    { type: 'string', name: 'order_slot', allowNull: true, interface: 'select', uiSchema: { type: 'string', title: '样板单序号', 'x-component': 'Select' } },
    { type: 'string', name: 'customer_segment_label', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '客户分群', 'x-component': 'Input' } },
    {
      type: 'string',
      name: 'funnel_stage',
      allowNull: false,
      defaultValue: 'target_customer',
      interface: 'select',
      uiSchema: { type: 'string', title: '漏斗阶段', 'x-component': 'Select' },
    },
    { type: 'boolean', name: 'is_existing_customer', allowNull: false, defaultValue: true, interface: 'checkbox', uiSchema: { type: 'boolean', title: '存量客户', 'x-component': 'Checkbox' } },
    {
      type: 'string',
      name: 'outcome',
      allowNull: false,
      defaultValue: 'in_progress',
      interface: 'select',
      uiSchema: { type: 'string', title: '输赢结果', 'x-component': 'Select' },
    },
    { type: 'jsonb', name: 'win_loss_reasons_json', allowNull: false, defaultValue: [], interface: 'json', uiSchema: { type: 'array', title: '输赢原因', 'x-component': 'Input.JSON' } },
    { type: 'string', name: 'product_line', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '产品线', 'x-component': 'Input' } },
    {
      type: 'boolean',
      name: 'shelf_promotion_recommended',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '建议收归货架', 'x-component': 'Checkbox' },
    },
    { type: 'integer', name: 'lock_version', allowNull: false, defaultValue: 1, interface: 'integer', uiSchema: { type: 'number', title: '锁版本', 'x-component': 'InputNumber' } },
    { type: 'string', name: 'created_by_user_id', allowNull: false, interface: 'input', uiSchema: { type: 'string', title: '创建账号 ID', 'x-component': 'Input' } },
    { type: 'date', name: 'created_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' } },
    { type: 'date', name: 'updated_at', allowNull: false, interface: 'datetime', uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' } },
  ],
});

export const GTM_COLLECTIONS: readonly CollectionOptions[] = [
  rdGtmLaunchPlansCollection,
  rdGtmValuePropositionsCollection,
  rdGtmSalesKitsCollection,
  rdGtmFirstOrdersCollection,
];

export const GTM_COLLECTION_NAMES = [
  'rd_gtm_launch_plans',
  'rd_gtm_value_propositions',
  'rd_gtm_sales_kits',
  'rd_gtm_first_orders',
] as const;

/**
 * Strictly blocks native NocoBase REST reads/writes for non-privileged roles;
 * all GTM access MUST go through DB-RBAC/SoD/CAS-guarded `plmWorkbench:gtm*` actions.
 */
export const GTM_RESTRICTED_REST_COLLECTION_NAMES = [...GTM_COLLECTION_NAMES] as const;
export const RESTRICTED_REST_COLLECTION_NAMES = [...GTM_COLLECTION_NAMES] as const;

export type GtmDbOrPlugin = Plugin | { db: Database } | Database;

function resolveDb(dbOrPlugin: GtmDbOrPlugin): Database {
  if (dbOrPlugin && typeof dbOrPlugin === 'object' && 'db' in dbOrPlugin && dbOrPlugin.db) {
    return dbOrPlugin.db;
  }
  return dbOrPlugin as Database;
}

/**
 * Idempotently registers all 4 GTM native collections onto the NocoBase Database instance.
 */
export function registerGtmCollections(dbOrPlugin: GtmDbOrPlugin): readonly string[] {
  const db = resolveDb(dbOrPlugin);
  const registered: string[] = [];

  for (const colDef of GTM_COLLECTIONS) {
    const exists = typeof db.hasCollection === 'function' ? db.hasCollection(colDef.name) : false;
    if (!exists && typeof db.collection === 'function') {
      db.collection(colDef);
    }
    registered.push(colDef.name);
  }
  return registered;
}
