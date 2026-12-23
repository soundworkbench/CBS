import { defineCollection, type CollectionFieldOptions, type CollectionOptions, type Database } from '@nocobase/database';
import {
  buildProductWorkbenchDdlStatements,
  buildSsotTreeImageDdlStatements,
  ensureProductWorkbenchTables,
  PRODUCT_WORKBENCH_DDL_STATEMENTS,
  PRODUCT_WORKBENCH_INDEX_NAMES,
  SSOT_TREE_IMAGE_DDL_STATEMENTS,
  SSOT_TREE_IMAGE_INDEX_NAMES,
} from './ddl';

export {
  buildProductWorkbenchDdlStatements,
  buildSsotTreeImageDdlStatements,
  ensureProductWorkbenchTables,
  PRODUCT_WORKBENCH_DDL_STATEMENTS,
  PRODUCT_WORKBENCH_INDEX_NAMES,
  SSOT_TREE_IMAGE_DDL_STATEMENTS,
  SSOT_TREE_IMAGE_INDEX_NAMES,
};

const fStr = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'string',
  name,
  interface: 'input',
  uiSchema: { type: 'string', title, 'x-component': 'Input' },
  ...extra,
});
const fText = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'text',
  name,
  interface: 'textarea',
  uiSchema: { type: 'string', title, 'x-component': 'Input.TextArea' },
  ...extra,
});
const fInt = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'integer',
  name,
  interface: 'integer',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});
const fBigInt = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'bigInt',
  name,
  interface: 'integer',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});
const fNum = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'double',
  name,
  interface: 'number',
  uiSchema: { type: 'number', title, 'x-component': 'InputNumber' },
  ...extra,
});
const fBool = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'boolean',
  name,
  interface: 'checkbox',
  uiSchema: { type: 'boolean', title, 'x-component': 'Checkbox' },
  ...extra,
});
const fJson = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'jsonb',
  name,
  interface: 'json',
  uiSchema: { type: 'object', title, 'x-component': 'Input.JSON' },
  ...extra,
});
const fDate = (name: string, title: string, extra: Partial<CollectionFieldOptions> = {}): CollectionFieldOptions => ({
  type: 'date',
  name,
  interface: 'datetime',
  uiSchema: { type: 'string', title, 'x-component': 'DatePicker' },
  ...extra,
});

export const rdProductsCollection = defineCollection({
  name: 'rd_products',
  title: '产品全生命周期治理主档（复用 Planning/Ontology 身份）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_prod_code', fields: ['product_code'], unique: true },
    { name: 'idx_rd_prod_ont_id', fields: ['ontology_entity_id'] },
    { name: 'idx_rd_prod_line_stage', fields: ['planning_line_code', 'lifecycle_stage'] },
  ],
  fields: [
    fStr('product_code', '产品编码', { allowNull: false, unique: true }),
    fStr('lifecycle_kind', '身份类型', { allowNull: false, defaultValue: 'candidate' }),
    fStr('lifecycle_stage', '生命周期阶段', { allowNull: false, defaultValue: 'planning' }),
    fStr('planning_line_code', '所属产品线编码', { allowNull: true }),
    fStr('planning_product_id', '规划中心产品锚点 ID', { allowNull: true }),
    fStr('ontology_entity_id', '本体实体锚点 ID', { allowNull: true }),
    fStr('primary_sap_code', '主整机 SAP 料号', { allowNull: true }),
    fStr('display_name', '产品名称', { allowNull: false }),
    fStr('family_code', '所属产品族编码', { allowNull: true }),
    fStr('series_key', '所属系列键', { allowNull: true }),
    fStr('maturity_code', '产品成熟度 (M1-M4)', { allowNull: true }),
    fJson('tags_json', '产品标签', { allowNull: false, defaultValue: [] }),
    fText('note', '产品备注', { allowNull: false, defaultValue: '' }),
    fJson('specs_json', '核心规格参数', { allowNull: false, defaultValue: [] }),
    fJson('counterparts_json', '竞品对标列表', { allowNull: false, defaultValue: [] }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('eol_date', '退市日期', { allowNull: true }),
    fBigInt('eol_replacement_product_id', '替代产品 ID', { allowNull: true }),
    fStr('quality_health_override', '质量健康度覆写', { allowNull: true }),
    fStr('owner_role', '产品责任角色', { allowNull: false, defaultValue: '产品经理' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdProductVersionsCollection = defineCollection({
  name: 'rd_product_versions',
  title: '产品版本轨道与 BOM 基线映射',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_prod_ver_code', fields: ['product_id', 'version_code'], unique: true },
    { name: 'idx_rd_prod_ver_track', fields: ['product_id', 'version_track', 'status'] },
  ],
  fields: [
    fBigInt('product_id', '所属产品 ID', { allowNull: false }),
    fStr('version_code', '版本号', { allowNull: false }),
    fStr('version_track', '版本轨道', { allowNull: false, defaultValue: 'in_dev' }),
    fStr('status', '版本状态', { allowNull: false, defaultValue: 'draft' }),
    fStr('bom_key', '关联 BOM 键', { allowNull: true }),
    fStr('bom_plant', 'BOM 工厂代码', { allowNull: true }),
    fStr('frozen_baseline_no', '冻结基线编号', { allowNull: true }),
    fStr('launch_date', '上市日期', { allowNull: true }),
    fStr('target_ga_date', '目标 GA 日期', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdProductProjectLinksCollection = defineCollection({
  name: 'rd_product_project_links',
  title: '产品与研发项目显式 N:M 绑定关系',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_prod_proj_item', fields: ['project_work_item_id'] },
    { name: 'idx_rd_prod_proj_prod', fields: ['product_id'] },
  ],
  fields: [
    fBigInt('product_id', '产品 ID', { allowNull: false }),
    fStr('project_work_item_id', '研发项目工作项 ID', { allowNull: false }),
    fBigInt('target_version_id', '目标版本 ID', { allowNull: true }),
    fStr('link_role', '绑定关系角色', { allowNull: false, defaultValue: 'primary_delivery' }),
    fBool('is_primary', '是否主交付项目', { allowNull: false, defaultValue: false }),
    fStr('linked_by_user_id', '绑定操作人 ID', { allowNull: false, defaultValue: '' }),
    fStr('linked_by_role', '绑定操作角色', { allowNull: false, defaultValue: '' }),
    fText('note', '绑定说明', { allowNull: false, defaultValue: '' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdProductLeadAttributionsCollection = defineCollection({
  name: 'rd_product_lead_attributions',
  title: '消费/入门产品向专业设备导流归因（非叠加口径）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_lead_attr_src', fields: ['source_product_id', 'review_window'] },
    { name: 'idx_rd_lead_attr_tgt', fields: ['target_pro_product_id'] },
  ],
  fields: [
    fBigInt('source_product_id', '来源产品 ID', { allowNull: false }),
    fBigInt('source_version_id', '来源版本 ID', { allowNull: true }),
    fStr('review_window', '复盘窗口', { allowNull: false, defaultValue: 'day_90' }),
    fBigInt('target_pro_product_id', '目标专业产品 ID', { allowNull: false }),
    fInt('qualified_leads_count', '有效线索数', { allowNull: true }),
    fInt('converted_orders_count', '转化订单数', { allowNull: true }),
    fNum('attributed_pipeline_k', '归因商机额 (千元)', { allowNull: true }),
    fNum('attributed_booked_rev_k', '归因签约额 (千元·非叠加)', { allowNull: true }),
    fStr('attribution_rule', '归因规则', { allowNull: false, defaultValue: 'assist_non_additive' }),
    fStr('verification_status', '核验状态', { allowNull: false, defaultValue: 'pending_verify' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdCommercialSimulationsCollection = defineCollection({
  name: 'rd_commercial_simulations',
  title: '商业测算与沙盘推演隔离表（严禁计入实际 KPI）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_comm_sim_prod', fields: ['product_id', 'product_version_id'] },
    { name: 'idx_rd_comm_sim_plr', fields: ['base_plr_id'] },
  ],
  fields: [
    fBigInt('product_id', '产品 ID', { allowNull: false }),
    fBigInt('product_version_id', '产品版本 ID', { allowNull: true }),
    fBigInt('base_plr_id', '基准复盘记录 ID', { allowNull: true }),
    fStr('scenario_name', '沙盘情景名称', { allowNull: false }),
    fJson('assumptions_json', '推演假设参数', { allowNull: false, defaultValue: {} }),
    fJson('simulated_metrics_json', '推演结果指标', { allowNull: false, defaultValue: {} }),
    fStr('created_by_user_id', '创建人 ID', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdMetricGapActionsCollection = defineCollection({
  name: 'rd_metric_gap_actions',
  title: '上市复盘偏差转改进闭环台账（幂等）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_gap_act_idemp', fields: ['idempotency_key'], unique: true },
    { name: 'idx_rd_gap_act_plr', fields: ['plr_id', 'status'] },
    { name: 'idx_rd_gap_act_prod', fields: ['product_id', 'metric_key'] },
  ],
  fields: [
    fStr('idempotency_key', '幂等键', { allowNull: false, unique: true }),
    fBigInt('plr_id', '上市复盘 ID', { allowNull: false }),
    fBigInt('product_id', '产品 ID', { allowNull: true }),
    fBigInt('product_version_id', '产品版本 ID', { allowNull: true }),
    fStr('metric_key', '偏差指标键', { allowNull: false }),
    fNum('target_value', '目标值', { allowNull: true }),
    fNum('actual_value', '实际值', { allowNull: true }),
    fText('gap_summary', '偏差说明', { allowNull: false, defaultValue: '' }),
    fBigInt('requirement_id', '关联改进需求 ID', { allowNull: true }),
    fBigInt('verification_task_id', '关联验证任务 ID', { allowNull: true }),
    fStr('assignee_user_id', '执行人用户 ID', { allowNull: false }),
    fStr('status', '闭环状态', { allowNull: false, defaultValue: 'open' }),
    fInt('verification_round', '验证轮次', { allowNull: false, defaultValue: 1 }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fStr('created_by_user_id', '创建人 ID', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdDataGapRegistryCollection = defineCollection({
  name: 'rd_data_gap_registry',
  title: '指标接入与数据缺口治理台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_data_gap_key', fields: ['metric_key'], unique: true },
    { name: 'idx_rd_data_gap_domain', fields: ['domain', 'status'] },
  ],
  fields: [
    fStr('metric_key', '指标键', { allowNull: false, unique: true }),
    fStr('metric_label', '指标名称', { allowNull: false }),
    fStr('domain', '业务域', { allowNull: false, defaultValue: 'commercial' }),
    fBool('is_financial', '是否财务指标', { allowNull: false, defaultValue: false }),
    fStr('source_system', '来源系统', { allowNull: false, defaultValue: '' }),
    fStr('source_field', '来源字段', { allowNull: false, defaultValue: '' }),
    fText('definition', '口径定义', { allowNull: false, defaultValue: '' }),
    fStr('owner_role', '责任角色', { allowNull: false, defaultValue: '' }),
    fStr('status', '接入状态', { allowNull: false, defaultValue: 'not_connected' }),
    fText('gap_description', '缺口说明', { allowNull: false, defaultValue: '' }),
    fStr('integration_plan_status', '接入计划状态', { allowNull: false, defaultValue: 'planned' }),
    fStr('probe_table', '探测数据表', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fStr('updated_by_user_id', '更新人 ID', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const PRODUCT_WORKBENCH_COLLECTIONS: readonly CollectionOptions[] = [
  rdProductsCollection,
  rdProductVersionsCollection,
  rdProductProjectLinksCollection,
  rdProductLeadAttributionsCollection,
  rdCommercialSimulationsCollection,
  rdMetricGapActionsCollection,
  rdDataGapRegistryCollection,
];

export const PRODUCT_WORKBENCH_COLLECTION_NAMES = [
  'rd_products',
  'rd_product_versions',
  'rd_product_project_links',
  'rd_product_lead_attributions',
  'rd_commercial_simulations',
  'rd_metric_gap_actions',
  'rd_data_gap_registry',
] as const;

/**
 * Security Redline: ALL 7 Product Workbench collections are strictly restricted from raw
 * NocoBase REST endpoints so zero unguarded REST call can read financial or governed records.
 */
export const PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES =
  PRODUCT_WORKBENCH_COLLECTION_NAMES;

export const rdProductFamiliesCollection = defineCollection({
  name: 'rd_product_families',
  title: '产品树 SSOT 产品族主档（5条权威产品线）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_prod_fam_code', fields: ['family_code'], unique: true },
    { name: 'idx_rd_prod_fam_line', fields: ['canonical_line_code', 'sort_order'] },
  ],
  fields: [
    fStr('canonical_line_code', '规范产品线编码 (L1-L5)', { allowNull: false }),
    fStr('family_code', '产品族编码', { allowNull: false, unique: true }),
    fStr('display_name', '产品族名称', { allowNull: false }),
    fStr('status', '状态', { allowNull: false, defaultValue: 'active' }),
    fText('note', '备注', { allowNull: false, defaultValue: '' }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('source_origin', '数据来源', { allowNull: false, defaultValue: 'rd_ssot' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdProductSeriesCollection = defineCollection({
  name: 'rd_product_series',
  title: '产品树 SSOT 产品系列主档',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_prod_ser_key', fields: ['series_key'], unique: true },
    { name: 'idx_rd_prod_ser_fam', fields: ['family_code', 'sort_order'] },
  ],
  fields: [
    fStr('canonical_line_code', '规范产品线编码 (L1-L5)', { allowNull: false }),
    fStr('family_code', '所属产品族编码', { allowNull: false }),
    fStr('series_key', '系列唯一键', { allowNull: false, unique: true }),
    fStr('display_name', '系列名称', { allowNull: false }),
    fStr('status', '状态', { allowNull: false, defaultValue: 'active' }),
    fBool('in_research', '是否在研系列', { allowNull: false, defaultValue: false }),
    fText('note', '备注', { allowNull: false, defaultValue: '' }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('source_origin', '数据来源', { allowNull: false, defaultValue: 'rd_ssot' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdProductImagesCollection = defineCollection({
  name: 'rd_product_images',
  title: '产品受控图片台账（零外链・魔数校验）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_prod_img_sha', fields: ['sha256'] },
  ],
  fields: [
    fStr('product_code', '产品编码', { allowNull: false }),
    fBigInt('product_id', '产品记录 ID', { allowNull: true }),
    fStr('image_role', '图片角色', { allowNull: false, defaultValue: 'primary' }),
    fBool('is_primary', '是否主图', { allowNull: false, defaultValue: false }),
    fStr('storage_key', '受控存储路径键', { allowNull: false }),
    fStr('sha256', '内容 SHA-256 摘要', { allowNull: false }),
    fStr('mime_type', '受控 MIME 类型', { allowNull: false }),
    fInt('byte_size', '字节大小', { allowNull: false }),
    fInt('width_px', '宽度像素', { allowNull: true }),
    fInt('height_px', '高度像素', { allowNull: true }),
    fStr('alt_text', '图片说明', { allowNull: false, defaultValue: '' }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('uploaded_by_user_id', '上传人 ID', { allowNull: false, defaultValue: '' }),
    fStr('uploaded_by_role', '上传角色', { allowNull: false, defaultValue: '' }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fDate('deleted_at', '软删除时间', { allowNull: true }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const SSOT_TREE_IMAGE_COLLECTIONS: readonly CollectionOptions[] = [
  rdProductFamiliesCollection,
  rdProductSeriesCollection,
  rdProductImagesCollection,
];

export const SSOT_TREE_IMAGE_COLLECTION_NAMES = [
  'rd_product_families',
  'rd_product_series',
  'rd_product_images',
] as const;

export const SSOT_TREE_IMAGE_RESTRICTED_REST_COLLECTION_NAMES =
  SSOT_TREE_IMAGE_COLLECTION_NAMES;

export function registerProductWorkbenchCollections(db: Database): void {
  for (const def of [...PRODUCT_WORKBENCH_COLLECTIONS, ...SSOT_TREE_IMAGE_COLLECTIONS]) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}
