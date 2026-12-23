import type { z } from 'zod';
import type { ParamTemplateRecord } from '../../shared/parametric-lib';
import type { catalogFilters, UnifiedQuery } from '../../shared/plm/parts-catalog';
import { convertToSiBase } from '../parametric-lib/si-unit-parser';
import { approvedSearch, statusClause } from '../part-catalog/projection';
import { PlmServiceError } from './common';
import { productTypeSql, type Bind } from './parts-catalog';

export function invalidFilter(message: string): never {
  throw new PlmServiceError('INVALID_FILTER', 400, message);
}

export function commonPredicates(input: z.output<typeof catalogFilters>, bind: Bind) {
  const clauses: string[] = [];
  for (const token of input.q ?? []) {
    const term = bind('%' + token.replace(/[\\%_]/g, '\\$&') + '%');
    clauses.push(`(sap_code ILIKE ${term} OR name ILIKE ${term} OR mpn ILIKE ${term}
      OR spec ILIKE ${term} OR ${approvedSearch}${term})
      OR EXISTS (SELECT 1 FROM rd_plm_part_params a WHERE a.sap_code = rd_plm_parts.sap_code
        AND a.raw_display_value ILIKE ${term}))`);
  }
  const types = input.productType?.map(t => t.toUpperCase());
  if (types && !types.includes('ALL')) clauses.push(`${productTypeSql} = ANY(${bind(types)}::text[])`);
  if (input.excludeProductTypes) {
    clauses.push(`${productTypeSql} <> ALL(${bind(input.excludeProductTypes.map(t => t.toUpperCase()))}::text[])`);
  }
  if (input.cleansingStatus) clauses.push('(' + input.cleansingStatus.map(statusClause).join(' OR ') + ')');
  if (input.dataSource === 'sap_live') clauses.push("data_source = 'sap_live'");
  if (input.dataSource === 'seed') clauses.push("data_source IS DISTINCT FROM 'sap_live'");
  if (input.hasBom !== undefined) clauses.push(`COALESCE(has_bom, false) = ${bind(input.hasBom)}`);
  if (input.lockedOnly) clauses.push(`EXISTS (SELECT 1 FROM rd_plm_cad_files f
    WHERE f.sap_code = rd_plm_parts.sap_code AND f.lock_state = 'checked_out')`);
  if (input.tool === 'STD' || input.reuse === 'STD') clauses.push("reuse_grade <> '专用件'");
  if (input.tool && !['ALL', 'STD'].includes(input.tool)) clauses.push(`tool = ${bind(input.tool)}`);
  if (input.reuse && input.reuse !== 'STD') clauses.push(`reuse_grade = ${bind(input.reuse)}`);
  if (input.productGroup) clauses.push(`product_group = ${bind(input.productGroup)}`);
  if (input.lifecycle) clauses.push(`lifecycle = ${bind(input.lifecycle)}`);
  if (input.category) clauses.push(`category = ${bind(input.category)}`);
  if (input.preferredGrade) clauses.push(`preferred_grade = ${bind(input.preferredGrade)}`);
  return clauses;
}

export function paramPredicate(filter: UnifiedQuery['paramFilters'][number], templates: ParamTemplateRecord[], bind: Bind) {
  const template = templates.find(t => t.param_key === filter.param_key);
  if (!template) return invalidFilter('请在所选 IEC 细类的模板中选择参数');
  const numeric = template.data_type === 'number_si';
  const si = (v: string | number | boolean) => {
    const result = typeof v === 'boolean' ? null : convertToSiBase(v, filter.unit, template.base_unit);
    if (result === null) return invalidFilter('参数数值或单位无效');
    return result;
  };

  const clauses = ['a.sap_code = rd_plm_parts.sap_code', `a.category_code = ${bind(template.category_code)}`,
    `a.param_key = ${bind(template.param_key)}`];
  if (filter.op === 'range') {
    if (!numeric || (filter.min === undefined && filter.max === undefined)) return invalidFilter('需要有效数值范围');
    const min = filter.min === undefined ? undefined : si(filter.min);
    const max = filter.max === undefined ? undefined : si(filter.max);
    if (min !== undefined && max !== undefined && min > max) return invalidFilter('下限不能大于上限');
    if (min !== undefined) clauses.push(`a.numeric_base_value >= ${bind(min)}`);
    if (max !== undefined) clauses.push(`a.numeric_base_value <= ${bind(max)}`);
  } else {
    const values = filter.op === 'eq' ? [filter.value] : filter.values;
    if (numeric) {
      clauses.push(`a.numeric_base_value = ANY(${bind(values.map(si))}::double precision[])`);
    } else {
      if (filter.unit) return invalidFilter('非数值参数不支持单位');
      clauses.push(`LOWER(a.raw_display_value) = ANY(${bind(values.map(v => String(v).toLowerCase()))}::text[])`);
    }
  }
  return `EXISTS (SELECT 1 FROM rd_plm_part_params a WHERE ${clauses.join(' AND ')})`;
}
