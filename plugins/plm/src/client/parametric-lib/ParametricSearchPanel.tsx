import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Filter, Play, RotateCcw, Search, Sparkles } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BatchAutoParseResponse,
  CategoryTreeResponse,
  ParamFilterCriterion,
  ParamTemplateRecord,
  ParametricSearchHit,
} from '../../shared/parametric-lib/index';
import { CategoryTree } from './ParametricCategorySidebar';
import { ParametricResultsTable } from './ParametricResultsTable';
import {
  useParametricLibApi,
  type ParametricLibApiClient,
} from './parametricLibApi';
import {
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './parametricLibStyles';

export interface ParametricSearchPanelProps {
  initialCategoryCode?: string;
  api?: ParametricLibApiClient;
  apiClient?: APIClientLike | null;
  onSelectPart?: (hit: ParametricSearchHit) => void;
}

interface RangeDraft {
  min: string;
  max: string;
  unit: string;
  equals: string;
}

export const ParametricSearchPanel: React.FC<ParametricSearchPanelProps> = ({
  initialCategoryCode = 'resistor_smd',
  api: explicitApi,
  apiClient,
  onSelectPart,
}) => {
  const hookApi = useParametricLibApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [tree, setTree] = useState<CategoryTreeResponse | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategoryCode);
  const [templates, setTemplates] = useState<ParamTemplateRecord[]>([]);
  const [filterDrafts, setFilterDrafts] = useState<Record<string, RangeDraft>>({});
  const [reuseGrade, setReuseGrade] = useState<string>('');
  const [keyword, setKeyword] = useState<string>('');
  const [rows, setRows] = useState<ParametricSearchHit[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchSummary, setBatchSummary] = useState<BatchAutoParseResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runSearch = useCallback(
    async (
      catCode: string,
      drafts: Record<string, RangeDraft>,
      grade: string,
      kw: string,
    ) => {
      setSearching(true);
      setError(null);
      try {
        const filters: ParamFilterCriterion[] = [];
        for (const [paramKey, d] of Object.entries(drafts)) {
          const min = d.min.trim();
          const max = d.max.trim();
          const eq = d.equals.trim();
          if (min || max || eq) {
            filters.push({
              param_key: paramKey,
              ...(min ? { min } : {}),
              ...(max ? { max } : {}),
              ...(d.unit ? { unit: d.unit } : {}),
              ...(eq ? { equals: eq } : {}),
            });
          }
        }
        const res = await api.searchParts({
          category_code: catCode,
          filters,
          reuse_grade: grade || undefined,
          keyword: kw.trim() || undefined,
          page: 1,
          pageSize: 30,
        });
        setTemplates(res.templates);
        setRows(res.rows);
        setTotal(res.total);
      } catch (err: any) {
        setError(errorText(err, '参数化选型检索失败'));
      } finally {
        setSearching(false);
      }
    },
    [api],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getCategoryTree()
      .then(async (treeRes) => {
        if (!active) return;
        setTree(treeRes);
        const cat =
          initialCategoryCode || treeRes.groups[0]?.categories[0]?.category_code || 'resistor_smd';
        setSelectedCategory(cat);
        await runSearch(cat, {}, '', '');
      })
      .catch((err: any) => {
        if (active) setError(errorText(err, '加载参数分类树失败'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, initialCategoryCode, runSearch]);

  const handleSelectCategory = useCallback(
    async (catCode: string) => {
      setSelectedCategory(catCode);
      setFilterDrafts({});
      setReuseGrade('');
      setKeyword('');
      await runSearch(catCode, {}, '', '');
    },
    [runSearch],
  );

  const updateFilterDraft = useCallback(
    (paramKey: string, patch: Partial<RangeDraft>, defaultUnit = '') => {
      setFilterDrafts((prev) => ({
        ...prev,
        [paramKey]: {
          min: prev[paramKey]?.min ?? '',
          max: prev[paramKey]?.max ?? '',
          unit: prev[paramKey]?.unit ?? defaultUnit,
          equals: prev[paramKey]?.equals ?? '',
          ...patch,
        },
      }));
    },
    [],
  );

  const handleReset = useCallback(() => {
    setFilterDrafts({});
    setReuseGrade('');
    setKeyword('');
    void runSearch(selectedCategory, {}, '', '');
  }, [runSearch, selectedCategory]);

  const handleBatchAutoParse = useCallback(
    async (mode: 'dry_run' | 'apply') => {
      setBatchRunning(true);
      setError(null);
      try {
        const res = await api.batchAutoParse({ mode, limit: 500, offset: 0 });
        setBatchSummary(res);
        if (mode === 'apply') {
          const updatedTree = await api.getCategoryTree();
          setTree(updatedTree);
          await runSearch(selectedCategory, filterDrafts, reuseGrade, keyword);
        }
      } catch (err: any) {
        setError(errorText(err, '批量自动解析 SAP 物料失败'));
      } finally {
        setBatchRunning(false);
      }
    },
    [api, filterDrafts, keyword, reuseGrade, runSearch, selectedCategory],
  );

  const categoryName = tree?.groups.flatMap((group) => group.categories)
    .find((category) => category.category_code === selectedCategory)?.category_name;
  const visibleColumns = useMemo(() => templates.slice(0, 5), [templates]);

  return (
    <div
      data-testid="parametric-search-panel"
      style={{
        display: 'grid',
        gridTemplateColumns: '250px minmax(0, 1fr)',
        gap: 14,
        alignItems: 'start',
        color: TEXT_PRIMARY,
      }}
    >
      <CategoryTree
        tree={tree}
        loading={loading}
        selectedCategory={selectedCategory}
        onSelectCategory={handleSelectCategory}
      />

      <main style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        <div
          style={{
            ...CARD_STYLE,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            padding: '10px 14px',
          }}
        >
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              PLM 参数化规格选型库{categoryName && ` · ${categoryName}`}
            </div>
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>
              按参数范围和复用等级筛选物料，也可从 SAP 物料中批量提取参数。
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="btn-batch-parse-dry-run"
              style={BTN_SECONDARY_STYLE}
              onClick={() => handleBatchAutoParse('dry_run')}
              disabled={batchRunning}
            >
              <Sparkles size={14} />
              {batchRunning ? '解析中…' : '预览 SAP 物料解析结果'}
            </button>
            <button
              type="button"
              data-testid="btn-batch-parse-apply"
              style={BTN_PRIMARY_STYLE}
              onClick={() => handleBatchAutoParse('apply')}
              disabled={batchRunning}
            >
              <Play size={14} />
              保存参数（保留手工录入值）
            </button>
          </div>
        </div>

        {batchSummary && (
          <div
            data-testid="batch-parse-summary"
            style={{
              ...CARD_STYLE,
              backgroundColor: 'var(--muted)',
              padding: '10px 12px',
              fontSize: 12,
              color: TEXT_SECONDARY,
              gap: 4,
            }}
          >
            <div style={{ fontWeight: 600, color: TEXT_PRIMARY }}>
              批量解析结果（{batchSummary.mode === 'dry_run' ? '仅预览，未保存' : '已写入参数库'}）
            </div>
            <div>
              检查 {batchSummary.scanned_count} 条 · 识别 {batchSummary.matched_parts_count} 种物料 ·
              {batchSummary.mode === 'dry_run' ? '预计新增' : '已新增'} {batchSummary.created_params_count} 项 · 更新 {batchSummary.updated_params_count}{' '}
              项 · 跳过保护手工录入 {batchSummary.skipped_manual_count} 项
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            data-testid="parametric-search-error"
            style={{
              fontSize: 12,
              color: 'var(--cs-danger-fg)',
              backgroundColor: 'var(--cs-danger-bg)',
              border: '1px solid var(--border)',
              borderRadius: 8,
              padding: '8px 10px',
            }}
          >
            {error.replace(/rd_builder\s*\/\s*admin\s*\/\s*plm_admin/g, '系统管理员、平台管理员或 PLM 管理员')}
          </div>
        )}

        <section data-testid="parametric-filter-bar" style={CARD_STYLE}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
            <Filter size={13} /> 动态参数区间筛选
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 10,
            }}
          >
            <div>
              <label htmlFor="filter-keyword" style={LABEL_STYLE}>
                料号 / 名称关键字
              </label>
              <input
                id="filter-keyword"
                data-testid="filter-keyword"
                style={INPUT_STYLE}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="输入 SAP 料号、型号或品牌"
              />
            </div>

            <div>
              <label htmlFor="filter-reuse-grade" style={LABEL_STYLE}>
                优选 / 复用等级
              </label>
              <RdSelect
                id="filter-reuse-grade"
                data-testid="filter-reuse-grade"
                style={INPUT_STYLE}
                value={reuseGrade}
                onValueChange={(nextValue) => setReuseGrade(nextValue)}
                options={[
                  { value: '', label: '全部等级' },
                  { value: 'CBB 复用', label: 'CBB 复用' },
                  { value: '优选标准件', label: '优选标准件' },
                  { value: '专用件', label: '专用件' },
                ]}
              />
            </div>

            {templates.map((tpl) => {
              const d = filterDrafts[tpl.param_key] ?? {
                min: '',
                max: '',
                unit: tpl.base_unit,
                equals: '',
              };
              if (tpl.data_type === 'number_si') {
                const unitOpts =
                  tpl.display_units_json.length > 0
                    ? tpl.display_units_json
                    : tpl.base_unit
                      ? [tpl.base_unit]
                      : [];
                return (
                  <div key={tpl.param_key} data-testid={`filter-range-${tpl.param_key}`}>
                    <label style={LABEL_STYLE}>
                      {tpl.param_label} {tpl.base_unit ? `(${tpl.base_unit})` : ''}
                    </label>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <input
                        aria-label={`${tpl.param_label}最小值`}
                        data-testid={`filter-min-${tpl.param_key}`}
                        style={INPUT_STYLE}
                        value={d.min}
                        onChange={(e) =>
                          updateFilterDraft(tpl.param_key, { min: e.target.value }, tpl.base_unit)
                        }
                        placeholder="最小值"
                      />
                      <input
                        aria-label={`${tpl.param_label}最大值`}
                        data-testid={`filter-max-${tpl.param_key}`}
                        style={INPUT_STYLE}
                        value={d.max}
                        onChange={(e) =>
                          updateFilterDraft(tpl.param_key, { max: e.target.value }, tpl.base_unit)
                        }
                        placeholder="最大值"
                      />
                      {unitOpts.length > 0 && (
                        <RdSelect
                          aria-label={`${tpl.param_label}单位`}
                          data-testid={`filter-unit-${tpl.param_key}`}
                          style={{ ...INPUT_STYLE, width: 72, flexShrink: 0 }}
                          value={d.unit || unitOpts[0]}
                          onValueChange={(nextValue) => updateFilterDraft(tpl.param_key, { unit: nextValue }, tpl.base_unit)}
                          options={unitOpts.map((u) => ({ value: u, label: u }))}
                        />
                      )}
                    </div>
                  </div>
                );
              }

              if (tpl.data_type === 'enum' && tpl.enum_options_json.length > 0) {
                return (
                  <div key={tpl.param_key} data-testid={`filter-enum-${tpl.param_key}`}>
                    <label htmlFor={`filter-eq-${tpl.param_key}`} style={LABEL_STYLE}>
                      {tpl.param_label}
                    </label>
                    <RdSelect
                      id={`filter-eq-${tpl.param_key}`}
                      data-testid={`filter-eq-${tpl.param_key}`}
                      style={INPUT_STYLE}
                      value={d.equals}
                      onValueChange={(nextValue) => updateFilterDraft(tpl.param_key, { equals: nextValue })}
                      options={[
                        { value: '', label: '全部' },
                        ...tpl.enum_options_json.map((opt) => ({ value: opt, label: opt })),
                      ]}
                    />
                  </div>
                );
              }

              return null;
            })}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              data-testid="btn-reset-parametric-search"
              style={BTN_SECONDARY_STYLE}
              onClick={handleReset}
            >
              <RotateCcw size={13} /> 重置
            </button>
            <button
              type="button"
              data-testid="btn-run-parametric-search"
              style={BTN_PRIMARY_STYLE}
              onClick={() => runSearch(selectedCategory, filterDrafts, reuseGrade, keyword)}
              disabled={searching}
            >
              <Search size={13} /> {searching ? '检索中…' : '执行参数选型'}
            </button>
          </div>
        </section>

        <ParametricResultsTable
          rows={rows}
          total={total}
          searching={searching}
          visibleColumns={visibleColumns}
          onSelectPart={onSelectPart}
        />
      </main>
    </div>
  );
};
