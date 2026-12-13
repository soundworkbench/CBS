import { defineCollection } from '@nocobase/database';

export const RESTRICTED_REST_COLLECTION_NAMES = ['rd_plm_ext_part_cache'] as const;

export const externalPartCacheCollection = defineCollection({
  name: RESTRICTED_REST_COLLECTION_NAMES[0],
  title: 'PLM 外部器件按需缓存',
  createdAt: false,
  updatedAt: false,
  fields: [
    { name: 'provider', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '供应来源' } },
    { name: 'external_part_no', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '外部目录料号' } },
    { name: 'manufacturer', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '制造商' } },
    { name: 'mpn', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '制造商料号' } },
    { name: 'package_code', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '封装' } },
    { name: 'lifecycle_status', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '生命周期' } },
    { name: 'description_text', type: 'text', allowNull: false, interface: 'textarea', uiSchema: { title: '目录描述' } },
    { name: 'parametric_json', type: 'jsonb', allowNull: false, interface: 'json', uiSchema: { title: '器件参数' } },
    { name: 'public_tier_prices_json', type: 'jsonb', allowNull: false, interface: 'json', uiSchema: { title: '公开阶梯价' } },
    { name: 'stock_qty', type: 'integer', interface: 'integer', uiSchema: { title: '目录库存' } },
    { name: 'lead_time_text', type: 'string', allowNull: false, interface: 'input', uiSchema: { title: '交期' } },
    { name: 'datasheet_url', type: 'text', interface: 'textarea', uiSchema: { title: '规格书链接' } },
    { name: 'search_terms_json', type: 'jsonb', allowNull: false, interface: 'json', uiSchema: { title: '检索词' } },
    { name: 'fetched_at', type: 'date', allowNull: false, interface: 'datetime', uiSchema: { title: '抓取时间' } },
    { name: 'expires_at', type: 'date', allowNull: false, interface: 'datetime', uiSchema: { title: '失效时间' } },
    { name: 'lock_version', type: 'integer', allowNull: false, interface: 'integer', uiSchema: { title: '锁版本' } },
  ],
});
