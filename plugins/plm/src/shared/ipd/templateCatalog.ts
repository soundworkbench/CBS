import { DEFAULT_IPD_TEMPLATE_KEY } from './demo';

export const STANDARD_IPD_TEMPLATE_KEY = 'ipd_v1_standard';

export const IPD_TEMPLATE_CATALOG = {
  ipd_product_dev_flow_20260923: { sortOrder: 1, description: '自主创新产品开发' },
  ipd_trend_dev_v1: { sortOrder: 2, description: '市场跟随/产品仿制开发' },
  ipd_product_improvement_v1: { sortOrder: 3, description: '现有产品迭代优化' },
  ipd_customer_custom_v1: { sortOrder: 4, description: '客户需求定制开发' },
  ipd_pre_research_v1: { sortOrder: 5, description: '前沿技术探索验证' },
  ipd_software_v1: { sortOrder: 6, description: '独立软件研发' },
  ipd_cbb_v1: { sortOrder: 7, description: '公共模块复用开发' },
  ipd_public_rd_task_v1: { sortOrder: 8, description: '公共研发支撑、专项支援与非立项研发任务' },
  [STANDARD_IPD_TEMPLATE_KEY]: { sortOrder: 9, description: '旧 7 阶段标准模板（立项至发布MP）' },
} as const;

// Existing seven-stage projects and their managed configuration retain their stored key.
export function catalogKey(key: string) {
  return key === DEFAULT_IPD_TEMPLATE_KEY ? STANDARD_IPD_TEMPLATE_KEY : key;
}

export function templateMetadata(key: string): { sortOrder: number; description?: string } {
  const name = catalogKey(key);
  return Object.hasOwn(IPD_TEMPLATE_CATALOG, name)
    ? IPD_TEMPLATE_CATALOG[name as keyof typeof IPD_TEMPLATE_CATALOG] : { sortOrder: 999 };
}

export function orderedTemplates<T extends { templateKey: string; sortOrder?: number }>(items: readonly T[]): T[] {
  // Stable sort preserves the database's ascending id order within a rank.
  return items.map(t => ({ ...t, ...templateMetadata(t.templateKey) }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
