import { z } from 'zod';
import { PARAM_KEY_REGEX, type ParametricSearchHit, type ParamTemplateRecord } from '../parametric-lib';

const text = z.string().trim().max(120);
const flag = z.union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform(v => v === true || v === 'true' || v === '1');
const list = (max: number) => z.string().max(max * 81)
  .transform(s => s.split(',').map(v => v.trim()))
  .pipe(z.array(z.string().min(1).max(80)).max(max));
const number = z.number().finite();
const value = z.union([text.min(1), number, z.boolean()]);
const param_key = z.string().trim().regex(PARAM_KEY_REGEX);
const unit = z.string().trim().max(32).optional();
const boundary = z.union([number, z.string().trim().min(1).max(64)]).optional();
const criterion = z.discriminatedUnion('op', [
  z.object({ param_key, op: z.literal('eq'), value, unit }).strict(),
  z.object({ param_key, op: z.literal('in'), values: z.array(value).min(1).max(30), unit }).strict(),
  z.object({ param_key, op: z.literal('range'), min: boundary, max: boundary, unit }).strict(),
]);

export const catalogFilters = z.object({
  q: z.string().trim().max(512).transform(q => q.split(/\s+/).filter(Boolean))
    .pipe(z.array(z.string()).max(8)).optional(),
  productType: list(100).optional(),
  excludeProductTypes: list(100).optional(),
  cleansingStatus: list(6).optional(),
  productGroup: text.optional(),
  dataSource: z.enum(['all', 'sap_live', 'seed']).optional(),
  tool: text.optional(),
  lifecycle: text.optional(),
  reuse: text.optional(),
  preferredGrade: text.optional(),
  category: text.optional(),
  hasBom: flag.optional(),
  lockedOnly: flag.optional(),
}).strict();

export const unifiedQuery = catalogFilters.extend({
  nodeKey: text.min(1).default('all'),
  paramFilters: z.array(criterion).max(20).default([]),
  page: z.number().int().min(1).max(100000).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
  sortBy: z.enum(['sap_code', 'name', 'reuse_count', 'updated_at']).default('sap_code'),
  sortOrder: z.enum(['asc', 'desc']).default('asc'),
});

export type UnifiedQuery = z.output<typeof unifiedQuery>;

export type PlmPartsUnifiedInput = z.input<typeof unifiedQuery>;

export interface PlmPartsUnifiedRow {
  sap_code: string;
  leaf: string;
  name: string;
  rev: string;
  product_type: string | null;
  product_group: string | null;
  category: string | null;
  mpn: string | null;
  spec: string | null;
  spec_normalized: string | null;
  reuse_grade: string | null;
  preferred_grade: string | null;
  lifecycle: string | null;
  has_bom: boolean | null;
  data_source: string | null;
  updated_at: string | null;
  reuse_count: number;
  params: ParametricSearchHit['params'];
}

export interface PlmPartsUnifiedResponse {
  rows: PlmPartsUnifiedRow[];
  total: number;
  page: number;
  pageSize: number;
  // Common search and dynamic filters apply before selecting nodeKey.
  treeCounts: Record<string, number>;
  paramTemplates: ParamTemplateRecord[];
}

export interface CatalogNode {
  key: string;
  label: string;
  count: number;
  categoryCode?: string;
  children?: CatalogNode[];
}

export interface PlmPartsCatalogTree {
  shortcuts: CatalogNode[];
  groups: Array<CatalogNode & { productTypes: string[]; children: CatalogNode[] }>;
  treeCounts: Record<string, number>;
}
