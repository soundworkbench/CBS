import React, { useCallback, useMemo } from 'react';
import {
  ParametricFilterBar,
  type ParametricFilterField,
  type ParametricFilterRangeValue,
  type ParametricFilterValues,
} from '@soundworkbench/workbench-kit';
import type { ParamTemplateRecord } from '../../shared/parametric-lib';
import type { PlmPartsUnifiedInput } from '../../shared/plm/parts-catalog';

export interface ParamFilterDraft {
  min?: string;
  max?: string;
  unit?: string;
  values?: string[];
  text?: string;
  boolVal?: 'true' | 'false' | '';
}

export type ParamFilterDraftMap = Record<string, ParamFilterDraft>;

export function buildParamFilterCriteria(
  templates: readonly ParamTemplateRecord[],
  drafts: ParamFilterDraftMap,
): NonNullable<PlmPartsUnifiedInput['paramFilters']> {
  const criteria: NonNullable<PlmPartsUnifiedInput['paramFilters']> = [];
  for (const tpl of templates) {
    const draft = drafts[tpl.param_key];
    if (!draft) continue;

    if (tpl.data_type === 'number_si') {
      const min = draft.min?.trim();
      const max = draft.max?.trim();
      if (!min && !max) continue;
      const unit = (draft.unit?.trim() || tpl.display_units_json[0] || tpl.base_unit || '').trim();
      criteria.push({
        param_key: tpl.param_key,
        op: 'range',
        ...(min ? { min } : {}),
        ...(max ? { max } : {}),
        ...(unit ? { unit } : {}),
      });
    } else if (tpl.data_type === 'enum') {
      const values = (draft.values ?? []).map((v) => v.trim()).filter(Boolean);
      if (values.length === 1) {
        criteria.push({
          param_key: tpl.param_key,
          op: 'eq',
          value: values[0]!,
        });
      } else if (values.length > 1) {
        criteria.push({
          param_key: tpl.param_key,
          op: 'in',
          values,
        });
      }
    } else if (tpl.data_type === 'boolean') {
      if (draft.boolVal === 'true' || draft.boolVal === 'false') {
        criteria.push({
          param_key: tpl.param_key,
          op: 'eq',
          value: draft.boolVal === 'true',
        });
      }
    } else {
      const text = draft.text?.trim();
      if (text) {
        criteria.push({
          param_key: tpl.param_key,
          op: 'eq',
          value: text,
        });
      }
    }
  }
  return criteria;
}

export interface PlmPartsParamFiltersProps {
  templates: readonly ParamTemplateRecord[];
  drafts: ParamFilterDraftMap;
  onChangeDraft: (paramKey: string, next: ParamFilterDraft) => void;
  onClearAll: () => void;
  defaultExpanded?: boolean;
}

function resolveTemplateUnits(tpl: ParamTemplateRecord): readonly string[] {
  if (tpl.display_units_json.length > 0) return tpl.display_units_json;
  return tpl.base_unit ? [tpl.base_unit] : [];
}

export function PlmPartsParamFilters({
  templates,
  drafts,
  onChangeDraft,
  onClearAll,
  defaultExpanded = false,
}: PlmPartsParamFiltersProps) {
  const fields = useMemo<ParametricFilterField[]>(() => {
    return templates.map((tpl): ParametricFilterField => {
      if (tpl.data_type === 'number_si') {
        const units = resolveTemplateUnits(tpl);
        return {
          kind: 'range',
          key: tpl.param_key,
          label: tpl.param_label,
          minPlaceholder: '最小',
          maxPlaceholder: '最大',
          ...(units.length > 1
            ? { unitOptions: units, defaultUnit: units[0] }
            : units.length === 1
              ? { unit: units[0] }
              : {}),
        };
      }
      if (tpl.data_type === 'enum' && tpl.enum_options_json.length > 0) {
        return {
          kind: 'chips',
          key: tpl.param_key,
          label: tpl.param_label,
          options: tpl.enum_options_json,
          multiple: true,
        };
      }
      if (tpl.data_type === 'boolean') {
        return {
          kind: 'chips',
          key: tpl.param_key,
          label: tpl.param_label,
          multiple: false,
          options: [
            { value: 'true', label: '是' },
            { value: 'false', label: '否' },
          ],
        };
      }
      return {
        kind: 'text',
        key: tpl.param_key,
        label: tpl.param_label,
        placeholder: `输入${tpl.param_label}…`,
      };
    });
  }, [templates]);

  const value = useMemo<ParametricFilterValues>(() => {
    const next: Record<string, ParametricFilterValues[string]> = {};
    for (const tpl of templates) {
      const draft = drafts[tpl.param_key];
      if (!draft) continue;
      if (tpl.data_type === 'number_si') {
        if (draft.min || draft.max || draft.unit) {
          next[tpl.param_key] = {
            min: draft.min ?? '',
            max: draft.max ?? '',
            ...(draft.unit ? { unit: draft.unit } : {}),
          };
        }
      } else if (tpl.data_type === 'enum' && tpl.enum_options_json.length > 0) {
        if (draft.values?.length) {
          next[tpl.param_key] = draft.values;
        }
      } else if (tpl.data_type === 'boolean') {
        if (draft.boolVal === 'true' || draft.boolVal === 'false') {
          next[tpl.param_key] = [draft.boolVal];
        }
      } else if (draft.text) {
        next[tpl.param_key] = draft.text;
      }
    }
    return next;
  }, [templates, drafts]);

  const handleChange = useCallback(
    (nextValues: ParametricFilterValues) => {
      for (const tpl of templates) {
        const key = tpl.param_key;
        const prevRaw = value[key];
        const nextRaw = nextValues[key];
        if (prevRaw === nextRaw) continue;

        if (tpl.data_type === 'number_si') {
          const prevRange = prevRaw as ParametricFilterRangeValue | undefined;
          const nextRange = nextRaw as ParametricFilterRangeValue | undefined;
          if (
            (prevRange?.min ?? '') === (nextRange?.min ?? '') &&
            (prevRange?.max ?? '') === (nextRange?.max ?? '') &&
            (prevRange?.unit ?? '') === (nextRange?.unit ?? '')
          ) {
            continue;
          }
          if (!nextRange) {
            onChangeDraft(key, {});
          } else {
            const units = resolveTemplateUnits(tpl);
            onChangeDraft(key, {
              min: nextRange.min ?? '',
              max: nextRange.max ?? '',
              unit: nextRange.unit ?? units[0] ?? '',
            });
          }
        } else if (tpl.data_type === 'enum' && tpl.enum_options_json.length > 0) {
          const prevArr = Array.isArray(prevRaw) ? prevRaw : [];
          const nextArr = Array.isArray(nextRaw) ? nextRaw : [];
          if (prevArr.length === nextArr.length && prevArr.every((v, i) => v === nextArr[i])) {
            continue;
          }
          onChangeDraft(key, nextArr.length > 0 ? { values: [...nextArr] } : {});
        } else if (tpl.data_type === 'boolean') {
          const prevVal = Array.isArray(prevRaw) ? (prevRaw[0] ?? '') : '';
          const nextVal = Array.isArray(nextRaw) ? (nextRaw[0] ?? '') : '';
          if (prevVal === nextVal) continue;
          onChangeDraft(
            key,
            nextVal === 'true' || nextVal === 'false' ? { boolVal: nextVal } : {},
          );
        } else {
          const prevText = typeof prevRaw === 'string' ? prevRaw : '';
          const nextText = typeof nextRaw === 'string' ? nextRaw : '';
          if (prevText === nextText) continue;
          onChangeDraft(key, nextText ? { text: nextText } : {});
        }
      }
    },
    [templates, value, onChangeDraft],
  );

  if (templates.length === 0) return null;

  const activeCount = buildParamFilterCriteria(templates, drafts).length;

  return (
    <div
      role="region"
      aria-label="动态物理参数筛选"
      data-plm-param-filters="true"
      data-plm-param-active-count={activeCount}
    >
      <ParametricFilterBar
        title="动态参数筛选"
        ariaLabel="动态参数筛选"
        fields={fields}
        value={value}
        onChange={handleChange}
        onReset={onClearAll}
        defaultExpanded={defaultExpanded}
      />
    </div>
  );
}
