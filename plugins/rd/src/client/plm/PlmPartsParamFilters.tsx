import React from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import type { ParamTemplateRecord } from '../../shared/parametric-lib';
import type { PlmPartsUnifiedInput } from '../../shared/plm/parts-catalog';
import { RdSelect } from '../ui/RdSelect';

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
}

export function PlmPartsParamFilters({
  templates,
  drafts,
  onChangeDraft,
  onClearAll,
}: PlmPartsParamFiltersProps) {
  if (templates.length === 0) return null;

  const activeCount = buildParamFilterCriteria(templates, drafts).length;

  return (
    <div
      className="plm-param-filters"
      role="region"
      aria-label="动态物理参数筛选"
      data-plm-param-filters="true"
    >
      <div className="plm-param-filters-head">
        <span className="plm-param-filters-title">
          <SlidersHorizontal size={13} aria-hidden="true" />
          <span>动态参数筛选</span>
          {activeCount > 0 && (
            <span className="plm-param-filters-badge" data-plm-param-active-count={activeCount}>
              已选 {activeCount}
            </span>
          )}
        </span>
        {activeCount > 0 && (
          <button
            type="button"
            className="plm-param-clear-btn"
            data-plm-param-clear="true"
            onClick={onClearAll}
          >
            <RotateCcw size={12} aria-hidden="true" />
            <span>清空参数</span>
          </button>
        )}
      </div>

      <div className="plm-param-filters-grid">
        {templates.map((tpl) => {
          const draft = drafts[tpl.param_key] ?? {};
          const units = tpl.display_units_json.length > 0
            ? tpl.display_units_json
            : tpl.base_unit
              ? [tpl.base_unit]
              : [];
          const activeUnit = draft.unit ?? units[0] ?? '';

          if (tpl.data_type === 'number_si') {
            return (
              <div
                key={tpl.param_key}
                className="plm-param-field plm-param-field--range"
                data-plm-param-field={tpl.param_key}
              >
                <span className="plm-param-field-label">{tpl.param_label}</span>
                <div className="plm-param-range-inputs">
                  <input
                    type="text"
                    inputMode="decimal"
                    className="plm-param-input"
                    aria-label={`${tpl.param_label}最小值`}
                    placeholder="最小"
                    value={draft.min ?? ''}
                    onChange={(event) =>
                      onChangeDraft(tpl.param_key, {
                        ...draft,
                        min: event.target.value,
                        unit: activeUnit,
                      })
                    }
                  />
                  <span className="plm-param-range-sep" aria-hidden="true">–</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    className="plm-param-input"
                    aria-label={`${tpl.param_label}最大值`}
                    placeholder="最大"
                    value={draft.max ?? ''}
                    onChange={(event) =>
                      onChangeDraft(tpl.param_key, {
                        ...draft,
                        max: event.target.value,
                        unit: activeUnit,
                      })
                    }
                  />
                  {units.length > 1 ? (
                    <RdSelect
                      className="plm-param-unit-select"
                      aria-label={`${tpl.param_label}单位`}
                      value={activeUnit}
                      options={units.map((u) => ({ value: u, label: u }))}
                      onValueChange={(nextUnit) =>
                        onChangeDraft(tpl.param_key, {
                          ...draft,
                          unit: nextUnit,
                        })
                      }
                    />
                  ) : activeUnit ? (
                    <span className="plm-param-unit-tag">{activeUnit}</span>
                  ) : null}
                </div>
              </div>
            );
          }

          if (tpl.data_type === 'enum' && tpl.enum_options_json.length > 0) {
            const selected = draft.values ?? [];
            return (
              <div
                key={tpl.param_key}
                className="plm-param-field plm-param-field--enum"
                data-plm-param-field={tpl.param_key}
              >
                <span className="plm-param-field-label">{tpl.param_label}</span>
                <div className="plm-param-chips" role="group" aria-label={tpl.param_label}>
                  {tpl.enum_options_json.map((option) => {
                    const active = selected.includes(option);
                    return (
                      <button
                        key={option}
                        type="button"
                        className={`plm-param-chip${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        data-plm-param-chip={`${tpl.param_key}:${option}`}
                        onClick={() => {
                          const nextValues = active
                            ? selected.filter((v) => v !== option)
                            : [...selected, option];
                          onChangeDraft(tpl.param_key, { ...draft, values: nextValues });
                        }}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          }

          if (tpl.data_type === 'boolean') {
            return (
              <div
                key={tpl.param_key}
                className="plm-param-field plm-param-field--enum"
                data-plm-param-field={tpl.param_key}
              >
                <span className="plm-param-field-label">{tpl.param_label}</span>
                <div className="plm-param-chips" role="group" aria-label={tpl.param_label}>
                  {(['true', 'false'] as const).map((val) => {
                    const active = draft.boolVal === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        className={`plm-param-chip${active ? ' is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() =>
                          onChangeDraft(tpl.param_key, {
                            ...draft,
                            boolVal: active ? '' : val,
                          })
                        }
                      >
                        {val === 'true' ? '是' : '否'}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          }

          return (
            <div
              key={tpl.param_key}
              className="plm-param-field"
              data-plm-param-field={tpl.param_key}
            >
              <span className="plm-param-field-label">{tpl.param_label}</span>
              <input
                type="text"
                className="plm-param-input plm-param-input--text"
                aria-label={tpl.param_label}
                placeholder={`输入${tpl.param_label}…`}
                value={draft.text ?? ''}
                onChange={(event) =>
                  onChangeDraft(tpl.param_key, { ...draft, text: event.target.value })
                }
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
