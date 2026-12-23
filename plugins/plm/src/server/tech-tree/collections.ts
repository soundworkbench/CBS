import { defineCollection, type CollectionFieldOptions, type CollectionOptions, type Database } from '@nocobase/database';
import {
  buildTechTreeDdlStatements,
  ensureTechTreeTables,
  TECH_TREE_DDL_STATEMENTS,
  TECH_TREE_INDEX_NAMES,
} from './ddl';

export {
  buildTechTreeDdlStatements,
  ensureTechTreeTables,
  TECH_TREE_DDL_STATEMENTS,
  TECH_TREE_INDEX_NAMES,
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

export const rdTechTreeNodesCollection = defineCollection({
  name: 'rd_tech_tree_nodes',
  title: '技术树 SSOT 节点主档（领域 / 核心技术 / 子技术）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_tt_node_code', fields: ['node_code'], unique: true },
    { name: 'idx_rd_tt_node_parent', fields: ['parent_code', 'sort_order'] },
    { name: 'idx_rd_tt_node_domain', fields: ['domain_code', 'node_kind'] },
  ],
  fields: [
    fStr('node_code', '技术节点编码', { allowNull: false, unique: true }),
    fStr('node_kind', '节点层级类型', { allowNull: false }),
    fStr('parent_code', '父节点编码', { allowNull: true }),
    fStr('domain_code', '所属技术领域编码', { allowNull: false }),
    fStr('display_name', '节点名称', { allowNull: false }),
    fJson('statuses_json', '掌握状态标签', { allowNull: false, defaultValue: [] }),
    fStr('trl_tech_code', '关联 TRL 评估技术编码', { allowNull: true }),
    fStr('owner_role', '技术责任角色', { allowNull: false, defaultValue: '研发架构师' }),
    fText('summary', '技术说明摘要', { allowNull: false, defaultValue: '' }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('source_origin', '数据来源', { allowNull: false, defaultValue: 'rd_ssot' }),
    fDate('archived_at', '归档时间', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fBigInt('updated_by_user_id', '最近维护人数字 ID', { allowNull: true }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdTechTreePlatformsCollection = defineCollection({
  name: 'rd_tech_tree_platforms',
  title: '技术树 SSOT 技术平台主档',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_tt_plat_code', fields: ['platform_code'], unique: true },
  ],
  fields: [
    fStr('platform_code', '技术平台编码', { allowNull: false, unique: true }),
    fStr('display_name', '技术平台名称', { allowNull: false }),
    fText('technical_scope', '技术平台覆盖范围', { allowNull: false, defaultValue: '' }),
    fStr('owner_role', '平台责任角色', { allowNull: false, defaultValue: '系统架构师' }),
    fInt('sort_order', '排序序号', { allowNull: false, defaultValue: 0 }),
    fStr('source_origin', '数据来源', { allowNull: false, defaultValue: 'rd_ssot' }),
    fDate('archived_at', '归档时间', { allowNull: true }),
    fInt('lock_version', '乐观锁版本', { allowNull: false, defaultValue: 1 }),
    fBigInt('updated_by_user_id', '最近维护人数字 ID', { allowNull: true }),
    fDate('created_at', '创建时间', { allowNull: false }),
    fDate('updated_at', '更新时间', { allowNull: false }),
  ],
});

export const rdTechTreeLinksCollection = defineCollection({
  name: 'rd_tech_tree_links',
  title: '技术树 SSOT 关联边（平台-技术 / 技术-产品 / 技术-CBB）',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'uq_rd_tt_link_edge', fields: ['link_type', 'source_code', 'target_code'], unique: true },
    { name: 'idx_rd_tt_link_src', fields: ['link_type', 'source_code'] },
    { name: 'idx_rd_tt_link_tgt', fields: ['link_type', 'target_code'] },
  ],
  fields: [
    fStr('link_type', '关联类型', { allowNull: false }),
    fStr('source_code', '源编码', { allowNull: false }),
    fStr('target_code', '目标编码', { allowNull: false }),
    fText('note', '关联说明', { allowNull: false, defaultValue: '' }),
    fBigInt('created_by_user_id', '创建人数字 ID', { allowNull: true }),
    fDate('created_at', '创建时间', { allowNull: false }),
  ],
});

export const rdTechTreeAuditsCollection = defineCollection({
  name: 'rd_tech_tree_audits',
  title: '技术树 SSOT 变更审计日志',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_tt_audit_ent', fields: ['entity_type', 'entity_code', 'created_at'] },
  ],
  fields: [
    fStr('entity_type', '对象类型', { allowNull: false }),
    fStr('entity_code', '对象编码', { allowNull: false }),
    fStr('action_type', '操作类型', { allowNull: false }),
    fJson('before_json', '变更前快照', { allowNull: true }),
    fJson('after_json', '变更后快照', { allowNull: true }),
    fBigInt('actor_user_id', '操作人数字 ID', { allowNull: true }),
    fStr('actor_role', '操作角色', { allowNull: false, defaultValue: '' }),
    fDate('created_at', '创建时间', { allowNull: false }),
  ],
});

export const TECH_TREE_COLLECTIONS: readonly CollectionOptions[] = [
  rdTechTreeNodesCollection,
  rdTechTreePlatformsCollection,
  rdTechTreeLinksCollection,
  rdTechTreeAuditsCollection,
];

export const TECH_TREE_COLLECTION_NAMES = [
  'rd_tech_tree_nodes',
  'rd_tech_tree_platforms',
  'rd_tech_tree_links',
  'rd_tech_tree_audits',
] as const;

export const TECH_TREE_RESTRICTED_REST_COLLECTION_NAMES = TECH_TREE_COLLECTION_NAMES;

export function registerTechTreeCollections(db: Database): void {
  for (const def of TECH_TREE_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}
