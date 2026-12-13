import type { SyncSection } from '../sync/contracts';

export const MIRROR_TABLE_BY_SECTION = {
  news: 'ins_news_items',
  tenders: 'ins_tenders',
  companies: 'ins_companies',
  products: 'ins_products',
  industries: 'ins_markets',
  applications: 'ins_markets',
  exhibitions: 'ins_exhibitions',
  taxonomy: 'ins_taxonomy_nodes',
} as const satisfies Record<SyncSection, string>;

export const SEARCH_COLUMNS_BY_TABLE = {
  ins_news_items: ['id', 'section', 'source_id', 'changed_at', 'published_at'],
  ins_tenders: ['id', 'section', 'source_id', 'changed_at', 'published_at'],
  ins_companies: ['id', 'section', 'source_id', 'changed_at'],
  ins_products: ['id', 'section', 'source_id', 'changed_at'],
  ins_markets: ['id', 'section', 'source_id', 'changed_at'],
} as const satisfies Record<string, readonly string[]>;

export const WATERMARK_TABLE = 'ins_sync_watermarks';
export const FOLLOW_TABLE = 'ins_user_follows';
export const TRIAGE_TABLE = 'ins_triage_records';
export const DIGEST_TABLE = 'ins_digest_editions';
export const EMPLOYEE_TABLES = new Set([FOLLOW_TABLE, TRIAGE_TABLE, 'ins_ontology_conversions', DIGEST_TABLE]);
export const CONVERSION_TABLE = 'ins_ontology_conversions';

export interface FieldDefinition {
  name: string;
  type: 'string' | 'text' | 'integer' | 'bigInt' | 'boolean' | 'json' | 'date';
  allowNull: boolean;
  length?: number;
  defaultValue?: string | boolean;
  interface: string;
  filterable: boolean;
  sortable: boolean;
  uiSchema: { type: string; title: string; 'x-component': string; enum?: { value: string; label: string }[] };
}
interface IndexDefinition {
  fields: string[];
  unique?: boolean;
}
export interface CollectionDefinition {
  name: string;
  tableName: string;
  title: string;
  readOnly: boolean;
  uiManageable: true;
  loadedFromCollectionManager: true;
  template: 'general';
  autoGenId: true;
  createdAt: false;
  updatedAt: false;
  fields: FieldDefinition[];
  indexes: IndexDefinition[];
}

const FIELD_UI = {
  string: ['input', 'string', 'Input'],
  text: ['textarea', 'string', 'Input.TextArea'],
  integer: ['integer', 'number', 'InputNumber'],
  bigInt: ['integer', 'number', 'InputNumber'],
  boolean: ['checkbox', 'boolean', 'Checkbox'],
  json: ['json', 'object', 'Input.JSON'],
  date: ['datetime', 'string', 'DatePicker'],
} as const;

const FIELD_TITLES: Record<string, string> = {
  section: '来源栏目', source_id: '来源编号', deleted: '已软删除', content_hash: '内容摘要哈希',
  changed_at: '上游变更时间', payload_json: '结构化载荷', node_type: '节点类型',
  snapshot_position: '快照位置', image_proxy_url: '受控图片源', as_of: '投影水位',
  last_successful_at: '最近同步时间', revision: '水位版本', policy_mode: '机型可见策略',
  user_id: '宿主用户编号', source_urn: '来源 URN', created_at: '创建时间', target_type: '关注类型',
  target_key: '关注键', label: '关注名称', status: '状态', note: '研判备注', tags: '标签',
  updated_at: '更新时间', action: '转化动作', idempotency_key: '幂等键', payload_hash: '提报载荷哈希',
  target_ref: '目标回执', ontology_ref: '本体回执', edition_key: '简报期号', title: '标题', summary: '摘要',
  source_urns: '来源记录', published_at: '发布时间', previous_status: '收藏前研判状态',
  company_id: '关联公司编号', company_name_key: '公司名称查询键', company_ref_keys: '公司关联查询键',
  reader_visible: '资讯可展示', reader_category: '资讯类别查询键', reader_search: '资讯关键词查询文本',
  digest_eligible: '可进入速览', digest_deadline: '速览招标截止时间',
  kind: '刊种', period_label: '归档周期', issue_no: '期号', highlights_json: '同期要点', sections_json: '主题分组',
  item_count: '条目数', source_count: '来源数', read_minutes: '阅读分钟', origin: '刊期来源',
};

function field(name: string, type: FieldDefinition['type'] = 'string', allowNull = false): FieldDefinition {
  const [fieldInterface, schemaType, component] = FIELD_UI[type];
  return {
    name, type, allowNull, interface: fieldInterface, sortable: type !== 'json', filterable: type !== 'json',
    uiSchema: { type: schemaType, title: FIELD_TITLES[name] ?? name, 'x-component': component },
  };
}
const text = (name: string, allowNull = false) => field(name, 'text', allowNull);
const hash = (name: string, allowNull = false): FieldDefinition => ({
  ...field(name, 'string', allowNull), length: 64,
});
const unique = (...fields: string[]): IndexDefinition => ({ fields, unique: true });
const index = (...fields: string[]): IndexDefinition => ({ fields });
const userId = () => field('user_id', 'bigInt');
const status = (entries: [string, string][]): FieldDefinition => ({
  ...field('status'),
  interface: 'select',
  uiSchema: {
    type: 'string', title: FIELD_TITLES.status, 'x-component': 'Select',
    enum: entries.map(([value, label]) => ({ value, label })),
  },
});

function collection(
  name: string, title: string, readOnly: boolean, fields: FieldDefinition[], indexes: IndexDefinition[],
): CollectionDefinition {
  return {
    name, tableName: name, title, readOnly, uiManageable: true, loadedFromCollectionManager: true,
    template: 'general', autoGenId: true, createdAt: false, updatedAt: false, fields, indexes,
  };
}

function mirror(name: string, title: string, taxonomy = false) {
  const keys = taxonomy ? ['section', 'node_type', 'source_id'] : ['section', 'source_id'];
  const fields = [
    field('section'), field('source_id', 'text'), { ...field('deleted', 'boolean'), defaultValue: false },
    hash('content_hash', true), field('changed_at', 'string', true), field('payload_json', 'json', true),
  ];
  const indexes = [unique(...keys), index('section', 'deleted')];
  if (name === MIRROR_TABLE_BY_SECTION.news || name === MIRROR_TABLE_BY_SECTION.tenders) {
    fields.push(field('published_at', 'date', true), field('digest_eligible', 'boolean', true));
    indexes.push(index('section', 'deleted', 'digest_eligible', 'published_at', 'id'));
  }
  if (name === MIRROR_TABLE_BY_SECTION.tenders) fields.push(field('digest_deadline', 'date', true));
  if (name === MIRROR_TABLE_BY_SECTION.news) {
    fields.push(text('company_ref_keys', true));
    fields.push(field('reader_visible', 'boolean', true), text('reader_category', true), text('reader_search', true));
    indexes.push(index('section', 'deleted', 'published_at'));
  }
  if (name === MIRROR_TABLE_BY_SECTION.products) {
    fields.push(text('image_proxy_url', true), text('company_id', true), text('company_name_key', true));
    indexes.push(index('section', 'deleted', 'company_id'), index('section', 'deleted', 'company_name_key'));
  }
  if (taxonomy) fields.push(field('node_type'), field('snapshot_position', 'integer', true));
  return collection(name, title, true, fields, indexes);
}

export const INSIGHTS_COLLECTIONS = [
  mirror('ins_news_items', '行业动态'),
  mirror('ins_tenders', '招投标线索'),
  mirror('ins_companies', '对标企业'),
  // The product payload retains statusEvidence and launchEvidence with the rest of the projection.
  mirror('ins_products', '对标机型'),
  mirror('ins_taxonomy_nodes', '分类节点', true),
  mirror('ins_markets', '行业场景'),
  mirror('ins_exhibitions', '行业展会'),
  collection(WATERMARK_TABLE, '同步水位', true, [
    field('section'), field('as_of'), field('last_successful_at', 'date'), field('revision', 'integer'),
    field('policy_mode', 'string', true),
  ], [unique('section')]),
  collection(FOLLOW_TABLE, '我的关注', false, [
    userId(), field('source_urn', 'text'), field('target_type', 'string', true), text('target_key', true),
    field('label', 'string', true), field('created_at', 'date'),
  ], [unique('user_id', 'source_urn'), unique('user_id', 'target_type', 'target_key')]),
  collection(TRIAGE_TABLE, '洞察研判', false, [
    userId(), field('source_urn', 'text'),
    status([['useful', '有用'], ['noise', '噪音'], ['watchlist', '待观察'], ['converted', '已转化'], ['unreviewed', '待研判']]),
    field('previous_status', 'string', true), text('note', true), field('tags', 'json', true),
    field('created_at', 'date'), field('updated_at', 'date'),
  ], [unique('user_id', 'source_urn'), index('status')]),
  collection(CONVERSION_TABLE, '本体转化', false, [
    userId(), field('source_urn', 'text'), field('action'), hash('idempotency_key'), hash('payload_hash'),
    status([['pending', '待处理'], ['queued_for_target', '待目标工作台处理'], ['failed', '待重试'], ['completed', '已完成'], ['converted', '已转化']]),
    field('payload_json', 'json', true), field('target_ref', 'text', true), field('ontology_ref', 'text', true), field('created_at', 'date'), field('updated_at', 'date'),
  ], [unique('idempotency_key'), index('status')]),
  collection(DIGEST_TABLE, '洞察简报', false, [
    userId(), field('edition_key'), field('title'), text('summary', true), field('status'),
    field('source_urns', 'json'), field('published_at', 'date', true), field('created_at', 'date'),
    field('updated_at', 'date'),
    field('kind', 'string', true), field('period_label', 'string', true), field('issue_no', 'integer', true),
    field('highlights_json', 'json', true), field('sections_json', 'json', true), field('item_count', 'integer', true),
    field('source_count', 'integer', true), field('read_minutes', 'integer', true), field('origin', 'string', true),
  ], [unique('edition_key'), index('status'), index('kind', 'published_at'), index('kind', 'status', 'edition_key')]),
] as const;

export const READONLY_COLLECTION_NAMES = new Set(
  INSIGHTS_COLLECTIONS.filter((definition) => definition.readOnly).map((definition) => definition.name),
);
