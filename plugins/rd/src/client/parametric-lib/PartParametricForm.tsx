import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Globe, RefreshCw, Save, Sparkles } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  formatSiValue,
  parseSiValue,
  type CategoryTreeResponse,
  type ParamTemplateRecord,
  type ParamValueSource,
  type PartParamRecord,
  type PartParamsGetResponse,
} from '../../shared/parametric-lib/index';
import {
  ParametricFieldGrid,
  type DraftFieldState,
} from './ParametricFieldGrid';
import {
  useParametricLibApi,
  type ParametricLibApiClient,
} from './parametricLibApi';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './parametricLibStyles';

export interface PartParametricFormProps {
  sapCode: string;
  partName?: string;
  partSpec?: string;
  initialMpn?: string;
  initialCategoryCode?: string;
  api?: ParametricLibApiClient;
  apiClient?: APIClientLike | null;
  onSaved?: (params: PartParamRecord[]) => void;
}

export const PartParametricForm: React.FC<PartParametricFormProps> = ({
  sapCode,
  partName = '',
  partSpec = '',
  initialMpn = '',
  initialCategoryCode = '',
  api: explicitApi,
  apiClient,
  onSaved,
}) => {
  const hookApi = useParametricLibApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [tree, setTree] = useState<CategoryTreeResponse | null>(null);
  const [categoryCode, setCategoryCode] = useState<string>(initialCategoryCode);
  const [hint, setHint] = useState<Pick<PartParamsGetResponse,
    'suggested_category_code' | 'draft_spec_summary' | 'draft_spec_status'>>({});
  const [templates, setTemplates] = useState<ParamTemplateRecord[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftFieldState>>({});
  const [sourceText, setSourceText] = useState<string>(partName);
  const [mpnText, setMpnText] = useState<string>(initialMpn);
  const [detectedMeta, setDetectedMeta] = useState<{ mfr: string | null; mpn: string | null } | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [parsing, setParsing] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = loading || parsing || lookingUp || saving;
  const groups = Array.isArray(tree?.groups) ? tree.groups : [];
  const suggestion = hint.suggested_category_code;
  const suggestedName = groups
    .flatMap((group) => (Array.isArray(group?.categories) ? group.categories : []))
    .find((cat) => cat.category_code === suggestion)?.category_name ?? suggestion;

  useEffect(() => {
    setSourceText(partName);
  }, [partName]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setCategoryCode('');
    setTemplates([]);
    setDrafts({});
    setHint({});
    setNotice(null);
    setError(null);
    Promise.all([api.getCategoryTree(), api.getPartParams(sapCode)])
      .then(async ([treeRes, partRes]) => {
        if (!active) return;
        setTree(treeRes ?? null);
        if (!partName && partRes?.part_name) setSourceText(partRes.part_name);
        const resolvedCat = partRes?.category_code || initialCategoryCode || '';
        setCategoryCode(resolvedCat);
        if (!resolvedCat) {
          setHint(partRes ?? {});
          return;
        }

        let tpls = Array.isArray(partRes?.templates) ? partRes.templates : [];
        if (tpls.length === 0 || partRes?.category_code !== resolvedCat) {
          const res = await api.listTemplates(resolvedCat);
          if (!active) return;
          tpls = Array.isArray(res?.templates) ? res.templates : [];
        }
        setTemplates(tpls);

        const nextDrafts: Record<string, DraftFieldState> = {};
        for (const p of partRes?.params ?? []) {
          nextDrafts[p.param_key] = {
            value: p.raw_display_value,
            source: p.source,
            lockVersion: p.lock_version,
          };
        }
        setDrafts(nextDrafts);
      })
      .catch((err: any) => {
        if (active) setError(errorText(err, '加载分类参数模板失败'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, sapCode, initialCategoryCode, partName]);

  const loadCategory = useCallback(
    async (nextCat: string) => {
      setCategoryCode(nextCat);
      setTemplates([]);
      if (!nextCat) return;
      const res = await api.listTemplates(nextCat);
      setTemplates(res.templates);
    },
    [api],
  );

  const handleCategoryChange = useCallback(
    async (nextCat: string) => {
      setLoading(true);
      setError(null);
      setNotice(null);
      try {
        await loadCategory(nextCat);
      } catch (err: any) {
        setError(errorText(err, '切换分类模板失败'));
      } finally {
        setLoading(false);
      }
    },
    [loadCategory],
  );

  const handleFieldChange = useCallback((paramKey: string, value: string) => {
    setDrafts((prev) => ({
      ...prev,
      [paramKey]: { value, source: 'manual', lockVersion: prev[paramKey]?.lockVersion },
    }));
  }, []);

  const handleAutoParse = useCallback(async () => {
    const queryName = sourceText.trim() || partName.trim() || sapCode;
    if (!queryName && !mpnText.trim()) {
      setError('请先填写物料名称或 MPN 型号再执行自动识别');
      return;
    }
    setParsing(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = await api.autoParsePart({
        sap_code: sapCode,
        name: queryName,
        spec: partSpec || undefined,
        mpn: mpnText.trim() || undefined,
      });

      const targetCat = parsed.category_code || categoryCode;
      if (targetCat !== categoryCode) await loadCategory(targetCat);

      setDetectedMeta({ mfr: parsed.mfr, mpn: parsed.mpn });
      if (parsed.mpn && !mpnText.trim()) setMpnText(parsed.mpn);

      if (parsed.params.length === 0) {
        setNotice('未能从当前名称中识别出结构化参数，请手动填写或补充规格描述');
        return;
      }

      setDrafts((prev) => {
        const next = { ...prev };
        for (const p of parsed.params) {
          next[p.param_key] = {
            value: p.raw_display_value,
            source: 'auto_parsed',
            lockVersion: prev[p.param_key]?.lockVersion,
          };
        }
        return next;
      });
      setNotice(
        `已自动识别分类「${parsed.category_name || targetCat}」共 ${parsed.params.length} 项参数${parsed.mfr ? ` · 品牌：${parsed.mfr}` : ''}${parsed.mpn ? ` · MPN：${parsed.mpn}` : ''}`,
      );
    } catch (err: any) {
      setError(errorText(err, '自动识别参数失败'));
    } finally {
      setParsing(false);
    }
  }, [api, categoryCode, loadCategory, mpnText, partName, partSpec, sapCode, sourceText]);

  const handleExternalLookup = useCallback(async () => {
    const targetMpn = mpnText.trim() || sourceText.trim();
    if (!targetMpn) {
      setError('请先输入 MPN 型号后再执行联网拉参');
      return;
    }
    setLookingUp(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.lookupExternalCatalog({
        mpn: targetMpn,
        part_name: sourceText.trim() || undefined,
        provider: 'auto',
      });
      if (res.category_code && res.category_code !== categoryCode) {
        await loadCategory(res.category_code);
      }
      setDetectedMeta({ mfr: res.mfr, mpn: res.mpn || null });
      if (res.params.length > 0) {
        setDrafts((prev) => {
          const next = { ...prev };
          for (const p of res.params) {
            const paramSource: ParamValueSource = p.source ?? 'auto_parsed';
            next[p.param_key] = {
              value: p.raw_display_value,
              source: paramSource,
              lockVersion: prev[p.param_key]?.lockVersion,
            };
          }
          return next;
        });
      }
      setNotice(res.notice);
    } catch (err: any) {
      setError(errorText(err, '外部器件库拉参失败'));
    } finally {
      setLookingUp(false);
    }
  }, [api, categoryCode, loadCategory, mpnText, sourceText]);

  const handleSave = useCallback(async () => {
    if (!categoryCode) {
      setError('请先选择物料分类');
      return;
    }
    const items = templates
      .map((tpl) => {
        const draft = drafts[tpl.param_key];
        const rawVal = (draft?.value ?? '').trim();
        if (!rawVal) return null;
        return {
          param_key: tpl.param_key,
          raw_display_value: rawVal,
          unit: tpl.base_unit || undefined,
          source: draft?.source ?? 'manual',
          expected_lock_version: draft?.lockVersion,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (items.length === 0) {
      setError('请至少填写一项参数后再保存');
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.savePartParams({
        sap_code: sapCode,
        category_code: categoryCode,
        params: items,
      });
      setDrafts((prev) => {
        const next = { ...prev };
        for (const saved of res.params) {
          next[saved.param_key] = {
            value: saved.raw_display_value,
            source: saved.source,
            lockVersion: saved.lock_version,
          };
        }
        return next;
      });
      setNotice(`已保存 ${res.saved_count} 项结构化参数（已同步标准化 SI 数值）`);
      setHint({});
      onSaved?.(res.params);
    } catch (err: any) {
      setError(errorText(err, '保存结构化参数失败'));
    } finally {
      setSaving(false);
    }
  }, [api, categoryCode, drafts, onSaved, sapCode, templates]);

  const siPreviews = useMemo(() => {
    const map: Record<string, string | null> = {};
    for (const tpl of templates) {
      if (tpl.data_type !== 'number_si') continue;
      const val = (drafts[tpl.param_key]?.value ?? '').trim();
      if (!val) {
        map[tpl.param_key] = null;
        continue;
      }
      const parsed = parseSiValue(val, tpl.base_unit);
      map[tpl.param_key] = parsed
        ? `${parsed.numeric_base_value} ${parsed.base_unit} (${formatSiValue(
            parsed.numeric_base_value,
            parsed.base_unit,
          )})`
        : '无法识别的 SI 数值';
    }
    return map;
  }, [drafts, templates]);

  return (
    <section data-testid="part-parametric-form" style={{ ...CARD_STYLE, color: TEXT_PRIMARY }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          borderBottom: BORDER_SUBTLE,
          paddingBottom: 10,
        }}
      >
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>结构化参数规格 · {sapCode}</div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
            按 IEC 61360 / InvenTree 模板维护参数，支持 SI 基础单位自动换算与区间选型
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="btn-auto-parse-part"
            style={BTN_SECONDARY_STYLE}
            onClick={handleAutoParse}
            disabled={busy}
          >
            <Sparkles size={14} />
            {parsing ? '识别中…' : '一键从料名/MPN 自动识别参数'}
          </button>
          <button
            type="button"
            data-testid="btn-external-catalog-lookup"
            style={BTN_SECONDARY_STYLE}
            onClick={handleExternalLookup}
            disabled={busy || !categoryCode}
            title={!categoryCode ? '请先选择分类或自动识别' : undefined}
          >
            <Globe size={14} />
            {lookingUp ? '拉参中…' : '联网拉参 (LCSC/DigiKey)'}
          </button>
          <button
            type="button"
            data-testid="btn-save-part-params"
            style={BTN_PRIMARY_STYLE}
            onClick={handleSave}
            disabled={busy || !categoryCode}
          >
            <Save size={14} />
            {saving ? '保存中…' : '保存参数'}
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 10,
          padding: 10,
          borderRadius: 8,
          backgroundColor: SURFACE_MUTED,
          border: BORDER_SUBTLE,
        }}
      >
        <div>
          <label htmlFor="parametric-category-select" style={LABEL_STYLE}>
            {typeof tree?.total_categories === 'number'
              ? `参数分类模板（${tree.total_categories} 类）`
              : '参数分类模板'}
          </label>
          <RdSelect
            id="parametric-category-select"
            data-testid="select-part-category"
            style={INPUT_STYLE}
            value={categoryCode}
            onValueChange={(nextValue) => handleCategoryChange(nextValue)}
            disabled={busy}
            options={[
              { value: '', label: '请选择器件分类（未归类）' },
              ...groups.map((grp) => ({
                group: grp.group_label,
                options: (Array.isArray(grp?.categories) ? grp.categories : []).map((cat) => ({ value: cat.category_code, label: `${cat.category_name} (${cat.category_code})` })),
              })),
            ]}
          />
        </div>

        <div>
          <label htmlFor="parametric-source-name" style={LABEL_STYLE}>
            SAP 物料名称 / 规格原文
          </label>
          <input
            id="parametric-source-name"
            data-testid="input-source-part-name"
            style={INPUT_STYLE}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            placeholder="请输入物料名称或规格"
          />
        </div>

        <div>
          <label htmlFor="parametric-mpn-input" style={LABEL_STYLE}>
            制造商型号 (MPN)
          </label>
          <input
            id="parametric-mpn-input"
            data-testid="input-source-mpn"
            style={INPUT_STYLE}
            value={mpnText}
            onChange={(e) => setMpnText(e.target.value)}
            placeholder="请输入制造商型号"
          />
        </div>
      </div>

      {detectedMeta && (detectedMeta.mfr || detectedMeta.mpn) && (
        <div
          data-testid="detected-meta-banner"
          style={{
            display: 'flex',
            gap: 14,
            fontSize: 12,
            color: TEXT_SECONDARY,
            padding: '6px 10px',
            borderRadius: 8,
            backgroundColor: 'var(--accent)',
            border: '1px solid var(--border)',
          }}
        >
          {detectedMeta.mfr && <span>识别品牌：{detectedMeta.mfr}</span>}
          {detectedMeta.mpn && <span>识别 MPN：{detectedMeta.mpn}</span>}
        </div>
      )}

      {notice && (
        <div
          role="status"
          data-testid="part-parametric-notice"
          style={{
            fontSize: 12,
            color: 'var(--cs-success-fg)',
            backgroundColor: 'var(--cs-success-bg)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: '8px 10px',
          }}
        >
          {notice}
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-testid="part-parametric-error"
          style={{
            fontSize: 12,
            color: 'var(--cs-danger-fg)',
            backgroundColor: 'var(--cs-danger-bg)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: '8px 10px',
          }}
        >
          {error}
        </div>
      )}

      {loading ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: TEXT_MUTED }}>
          <RefreshCw size={14} /> 正在加载分类参数模板…
        </div>
      ) : !categoryCode ? (
        <div style={{ fontSize: 13, color: TEXT_SECONDARY, overflowWrap: 'anywhere' }}>
          {suggestion || hint.draft_spec_summary || hint.draft_spec_status ? (
            <>
              <p>当前已有待核准规格草稿（建议分类：{suggestedName || '待确认'}，规格摘要：{hint.draft_spec_summary || '暂无'}），尚未正式落库参数。</p>
              {suggestion && (
                <button type="button" style={BTN_SECONDARY_STYLE} disabled={busy}
                  onClick={() => handleCategoryChange(suggestion)}>
                  采用建议分类
                </button>
              )}
            </>
          ) : '该物料尚未归类与建参，请先选择分类或点击一键自动识别。'}
        </div>
      ) : (
        <ParametricFieldGrid
          templates={templates}
          drafts={drafts}
          siPreviews={siPreviews}
          onFieldChange={handleFieldChange}
        />
      )}
    </section>
  );
};
