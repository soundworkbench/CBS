import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Input,
  StatusPill,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ArrowDown,
  ArrowUp,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import type {
  ParamDataType,
  ParamTemplateRecord,
  SapPartParseResult,
} from '../../shared/parametric-lib/types';
import { requestAccessControlAction } from '../access-control/accessControlApi';
import { RdSelect } from '../ui/RdSelect';

const CATEGORY_CODE_RE = /^[a-z][a-z0-9_]{0,63}$/;
const PARAM_KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
const DATA_TYPES: readonly ParamDataType[] = ['number_si', 'enum', 'text', 'boolean'];

export type CategoryNodeKind = 'sap_group' | 'subgroup' | 'leaf_category' | 'fallback_unclassified';

export interface CategoryParseRule {
  pattern: string;
  priority?: number;
}

export interface AdminCategoryRecord {
  id?: number;
  code: string;
  name: string;
  parent_code: string | null;
  node_kind: CategoryNodeKind;
  sap_product_types_json: string[];
  parse_rules_json: Array<CategoryParseRule | string>;
  is_mechanical: boolean;
  is_enabled: boolean;
  sort_order: number;
  lock_version: number;
  updated_by_name?: string;
  updated_at?: string;
}

interface CategoryListResponse {
  categories: AdminCategoryRecord[];
  templates: ParamTemplateRecord[];
}

interface ParseRuleTestResponse {
  matched: boolean;
  category_code?: string | null;
  category_name?: string | null;
  params?: SapPartParseResult['params'];
}

interface CategoryDraft {
  code: string;
  name: string;
  parent_code: string;
  node_kind: CategoryNodeKind;
  sapTypesText: string;
  is_mechanical: boolean;
  is_enabled: boolean;
  sort_order: string;
}

interface RuleDraft {
  pattern: string;
  priority: string;
}

interface TemplateDraft {
  param_key: string;
  param_label: string;
  data_type: ParamDataType;
  base_unit: string;
  displayUnitsText: string;
  enumOptionsText: string;
  externalAliasesText: string;
  is_required: boolean;
  is_enabled: boolean;
  sort_order: string;
}

interface FlatTreeNode {
  category: AdminCategoryRecord;
  depth: number;
  siblingIndex: number;
  siblingCount: number;
}

const NODE_KIND_LABELS: Record<CategoryNodeKind, string> = {
  sap_group: '大类（SAP 家族）',
  subgroup: '中类分组',
  leaf_category: '细类（参数模板）',
  fallback_unclassified: '兜底未归类',
};

const NODE_KIND_SHORT: Record<CategoryNodeKind, string> = {
  sap_group: '大类',
  subgroup: '中类',
  leaf_category: '细类',
  fallback_unclassified: '兜底',
};

const DATA_TYPE_LABELS: Record<ParamDataType, string> = {
  number_si: 'SI 数值',
  enum: '枚举选项',
  text: '文本',
  boolean: '布尔',
};

const styles = `
.rd-plm-cat-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
}
.rd-plm-cat-tree,
.rd-plm-cat-section {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
}
.rd-plm-cat-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  min-width: 0;
}
.rd-plm-cat-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.rd-plm-cat-tree-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 760px;
  overflow-y: auto;
}
.rd-plm-cat-node {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
}
.rd-plm-cat-node[data-selected="true"] {
  border-color: var(--border);
  background: var(--accent);
}
.rd-plm-cat-node-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--foreground);
  text-align: left;
  font-size: 13px;
  cursor: pointer;
  padding: 2px 0;
}
.rd-plm-cat-node-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.rd-plm-cat-node-meta {
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
  flex-shrink: 0;
}
.rd-plm-cat-form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
}
.rd-plm-cat-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.rd-plm-cat-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--muted-foreground);
}
.rd-plm-cat-switch-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
  margin-top: 12px;
}
.rd-plm-cat-switch-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.rd-plm-cat-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}
.rd-plm-cat-rule-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px solid var(--border);
}
.rd-plm-cat-rule-pattern {
  flex: 1 1 260px;
  min-width: 0;
}
.rd-plm-cat-rule-priority {
  width: 96px;
  flex-shrink: 0;
}
.rd-plm-cat-trial-box {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  display: grid;
  gap: 10px;
}
.rd-plm-cat-trial-result {
  padding: 10px 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--muted);
  font-size: 13px;
  display: grid;
  gap: 6px;
}
.rd-plm-cat-tpl-form {
  padding: 12px;
  margin-bottom: 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--muted);
}
.rd-plm-cat-scroll {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
}
.rd-plm-cat-arrows {
  display: inline-flex;
  gap: 2px;
  flex-shrink: 0;
}
.rd-plm-cat-arrows button {
  width: 28px;
  padding-inline: 0;
}
@media (min-width: 1024px) {
  .rd-plm-cat-layout {
    grid-template-columns: 340px minmax(0, 1fr);
    align-items: start;
  }
}
`;

function parseCsvList(raw: string): string[] {
  return raw
    .split(/[,，\n]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseCsvUpper(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[,，\s]+/)
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}

function parseNonNegInt(raw: string, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.trunc(num);
}

function normalizeRulesToDrafts(rules: AdminCategoryRecord['parse_rules_json']): RuleDraft[] {
  if (!Array.isArray(rules)) return [];
  return rules.map((entry) => {
    if (typeof entry === 'string') {
      return { pattern: entry, priority: '100' };
    }
    return {
      pattern: entry.pattern ?? '',
      priority: entry.priority != null ? String(entry.priority) : '100',
    };
  });
}

function serializeRuleDrafts(drafts: RuleDraft[]): CategoryParseRule[] {
  const result: CategoryParseRule[] = [];
  for (const item of drafts) {
    const pattern = item.pattern.trim();
    if (!pattern) continue;
    const priority = parseNonNegInt(item.priority, 100);
    result.push({ pattern, priority });
  }
  return result;
}

function categoryToDraft(cat: AdminCategoryRecord): CategoryDraft {
  return {
    code: cat.code,
    name: cat.name,
    parent_code: cat.parent_code ?? '',
    node_kind: cat.node_kind,
    sapTypesText: Array.isArray(cat.sap_product_types_json)
      ? cat.sap_product_types_json.join(', ')
      : '',
    is_mechanical: Boolean(cat.is_mechanical),
    is_enabled: cat.is_enabled !== false,
    sort_order: String(cat.sort_order ?? 10),
  };
}

function emptyCategoryDraft(defaultParent: string): CategoryDraft {
  return {
    code: '',
    name: '',
    parent_code: defaultParent,
    node_kind: 'leaf_category',
    sapTypesText: '',
    is_mechanical: false,
    is_enabled: true,
    sort_order: '10',
  };
}

function templateToDraft(tpl: ParamTemplateRecord): TemplateDraft {
  return {
    param_key: tpl.param_key,
    param_label: tpl.param_label,
    data_type: tpl.data_type,
    base_unit: tpl.base_unit ?? '',
    displayUnitsText: Array.isArray(tpl.display_units_json) ? tpl.display_units_json.join(', ') : '',
    enumOptionsText: Array.isArray(tpl.enum_options_json) ? tpl.enum_options_json.join(', ') : '',
    externalAliasesText: Array.isArray(tpl.external_aliases_json)
      ? tpl.external_aliases_json.join(', ')
      : '',
    is_required: Boolean(tpl.is_required),
    is_enabled: tpl.is_enabled !== false,
    sort_order: String(tpl.sort_order ?? 10),
  };
}

function emptyTemplateDraft(nextSort: number): TemplateDraft {
  return {
    param_key: '',
    param_label: '',
    data_type: 'number_si',
    base_unit: '',
    displayUnitsText: '',
    enumOptionsText: '',
    externalAliasesText: '',
    is_required: false,
    is_enabled: true,
    sort_order: String(nextSort),
  };
}

function sortCategories(list: AdminCategoryRecord[]): AdminCategoryRecord[] {
  return [...list].sort((a, b) => {
    const diff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
    if (diff !== 0) return diff;
    return a.code.localeCompare(b.code);
  });
}

function buildFlatTree(categories: AdminCategoryRecord[]): FlatTreeNode[] {
  const byParent = new Map<string, AdminCategoryRecord[]>();
  const codeSet = new Set(categories.map((c) => c.code));
  for (const cat of categories) {
    const parentKey = cat.parent_code && codeSet.has(cat.parent_code) ? cat.parent_code : '__root__';
    const list = byParent.get(parentKey) ?? [];
    list.push(cat);
    byParent.set(parentKey, list);
  }
  for (const [key, list] of byParent.entries()) {
    byParent.set(key, sortCategories(list));
  }
  const visited = new Set<string>();
  const result: FlatTreeNode[] = [];
  function walk(parentKey: string, depth: number) {
    const siblings = byParent.get(parentKey) ?? [];
    siblings.forEach((cat, idx) => {
      if (visited.has(cat.code)) return;
      visited.add(cat.code);
      result.push({
        category: cat,
        depth,
        siblingIndex: idx,
        siblingCount: siblings.length,
      });
      walk(cat.code, depth + 1);
    });
  }
  walk('__root__', 0);
  for (const cat of sortCategories(categories)) {
    if (!visited.has(cat.code)) {
      visited.add(cat.code);
      result.push({ category: cat, depth: 0, siblingIndex: 0, siblingCount: 1 });
    }
  }
  return result;
}

function collectDescendantCodes(categories: AdminCategoryRecord[], rootCode: string): Set<string> {
  const blocked = new Set<string>([rootCode]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const cat of categories) {
      if (cat.parent_code && blocked.has(cat.parent_code) && !blocked.has(cat.code)) {
        blocked.add(cat.code);
        expanded = true;
      }
    }
  }
  return blocked;
}

export function PlmCategoryConfigPanel() {
  const [categories, setCategories] = useState<AdminCategoryRecord[]>([]);
  const [templates, setTemplates] = useState<ParamTemplateRecord[]>([]);
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [isCreating, setIsCreating] = useState(false);

  const [catDraft, setCatDraft] = useState<CategoryDraft>(() => emptyCategoryDraft(''));
  const [ruleDrafts, setRuleDrafts] = useState<RuleDraft[]>([]);

  const [tplFormOpen, setTplFormOpen] = useState(false);
  const [editingTplKey, setEditingTplKey] = useState<string | null>(null);
  const [tplDraft, setTplDraft] = useState<TemplateDraft>(() => emptyTemplateDraft(10));

  const [trialText, setTrialText] = useState('');
  const [trialBusy, setTrialBusy] = useState(false);
  const [trialResult, setTrialResult] = useState<{
    matched: boolean;
    categoryName: string;
    categoryCode: string;
    autoCategoryCode?: string | null;
    autoCategoryName?: string | null;
    mfr?: string | null;
    mpn?: string | null;
    params: SapPartParseResult['params'];
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const flatNodes = useMemo(() => buildFlatTree(categories), [categories]);

  const templateCountByCode = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tpl of templates) {
      counts.set(tpl.category_code, (counts.get(tpl.category_code) ?? 0) + 1);
    }
    return counts;
  }, [templates]);

  const selectedCategory = useMemo(
    () => (isCreating ? null : categories.find((c) => c.code === selectedCode) ?? null),
    [categories, isCreating, selectedCode],
  );

  const selectedTemplates = useMemo(() => {
    if (!selectedCategory) return [];
    return templates
      .filter((t) => t.category_code === selectedCategory.code)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.param_key.localeCompare(b.param_key));
  }, [selectedCategory, templates]);

  const parentOptions = useMemo(() => {
    const blocked = selectedCategory
      ? collectDescendantCodes(categories, selectedCategory.code)
      : new Set<string>();
    return categories
      .filter((c) => (c.node_kind === 'sap_group' || c.node_kind === 'subgroup') && !blocked.has(c.code))
      .map((c) => ({
        value: c.code,
        label: `${c.name} (${c.code})`,
      }));
  }, [categories, selectedCategory]);

  const syncEditorFromCategory = useCallback((cat: AdminCategoryRecord) => {
    setIsCreating(false);
    setSelectedCode(cat.code);
    setCatDraft(categoryToDraft(cat));
    setRuleDrafts(normalizeRulesToDrafts(cat.parse_rules_json));
    setTplFormOpen(false);
    setEditingTplKey(null);
    setTrialResult(null);
  }, []);

  const loadList = useCallback(
    async (preferCode?: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await requestAccessControlAction<CategoryListResponse>('parametricCategoryList', {
          method: 'GET',
        });
        const nextCats = Array.isArray(res?.categories) ? res.categories : [];
        const nextTpls = Array.isArray(res?.templates) ? res.templates : [];
        setCategories(nextCats);
        setTemplates(nextTpls);
        const targetCode = preferCode ?? selectedCode;
        const matched =
          nextCats.find((c) => c.code === targetCode) ??
          nextCats.find((c) => c.node_kind === 'leaf_category') ??
          nextCats[0];
        if (matched) {
          syncEditorFromCategory(matched);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载物料分类配置失败');
      } finally {
        setLoading(false);
      }
    },
    [selectedCode, syncEditorFromCategory],
  );

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleStartCreate = () => {
    const defaultParent =
      selectedCategory && (selectedCategory.node_kind === 'sap_group' || selectedCategory.node_kind === 'subgroup')
        ? selectedCategory.code
        : parentOptions[0]?.value ?? '';
    setIsCreating(true);
    setCatDraft(emptyCategoryDraft(defaultParent));
    setRuleDrafts([]);
    setTplFormOpen(false);
    setEditingTplKey(null);
    setTrialResult(null);
    setMessage('');
    setError('');
  };

  const handleSaveCategory = async () => {
    const trimmedCode = catDraft.code.trim();
    const trimmedName = catDraft.name.trim();
    if (!CATEGORY_CODE_RE.test(trimmedCode)) {
      setError('分类编码须以小写字母开头，仅含小写字母、数字和下划线');
      return;
    }
    if (!trimmedName) {
      setError('请填写分类中文名');
      return;
    }
    if (catDraft.node_kind !== 'sap_group' && !catDraft.parent_code) {
      setError('非大类节点必须选择父级节点');
      return;
    }
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const payload: Record<string, unknown> = {
        code: trimmedCode,
        name: trimmedName,
        node_kind: catDraft.node_kind,
        parent_code: catDraft.node_kind === 'sap_group' ? null : catDraft.parent_code,
        sap_product_types_json:
          catDraft.node_kind === 'sap_group' ? parseCsvUpper(catDraft.sapTypesText) : [],
        is_mechanical: catDraft.is_mechanical,
        is_enabled: catDraft.is_enabled,
        sort_order: parseNonNegInt(catDraft.sort_order, 10),
        expected_lock_version: isCreating ? 0 : (selectedCategory?.lock_version ?? 0),
      };
      if (catDraft.node_kind === 'leaf_category') {
        payload.parse_rules_json = serializeRuleDrafts(ruleDrafts);
      }
      await requestAccessControlAction<AdminCategoryRecord>('parametricCategoryUpsert', {
        method: 'POST',
        data: payload,
      });
      setMessage(isCreating ? `已新增分类「${trimmedName}」` : `已保存分类「${trimmedName}」`);
      await loadList(trimmedCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存分类失败');
    } finally {
      setBusy(false);
    }
  };

  const handleReorder = async (node: FlatTreeNode, direction: -1 | 1) => {
    const parentKey = node.category.parent_code ?? null;
    const siblings = sortCategories(
      categories.filter((c) => (c.parent_code ?? null) === parentKey),
    );
    const currentIndex = siblings.findIndex((c) => c.code === node.category.code);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= siblings.length) return;
    const current = siblings[currentIndex]!;
    const target = siblings[targetIndex]!;
    const currentOrder = current.sort_order ?? (currentIndex + 1) * 10;
    const targetOrder = target.sort_order ?? (targetIndex + 1) * 10;
    const nextCurrentOrder = currentOrder === targetOrder ? (targetIndex + 1) * 10 : targetOrder;
    const nextTargetOrder = currentOrder === targetOrder ? (currentIndex + 1) * 10 : currentOrder;

    setBusy(true);
    setMessage('');
    setError('');
    try {
      await requestAccessControlAction('parametricCategoryReorder', {
        method: 'POST',
        data: {
          items: [
            {
              code: current.code,
              sort_order: nextCurrentOrder,
              expected_lock_version: current.lock_version ?? 0,
            },
            {
              code: target.code,
              sort_order: nextTargetOrder,
              expected_lock_version: target.lock_version ?? 0,
            },
          ],
        },
      });
      setMessage(`已调整「${current.name}」排序`);
      await loadList(selectedCode || current.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : '调整分类排序失败');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenNewTemplate = () => {
    const nextSort = (selectedTemplates.length + 1) * 10;
    setEditingTplKey(null);
    setTplDraft(emptyTemplateDraft(nextSort));
    setTplFormOpen(true);
    setMessage('');
    setError('');
  };

  const handleEditTemplate = (tpl: ParamTemplateRecord) => {
    setEditingTplKey(tpl.param_key);
    setTplDraft(templateToDraft(tpl));
    setTplFormOpen(true);
    setMessage('');
    setError('');
  };

  const handleSaveTemplate = async () => {
    if (!selectedCategory) return;
    const key = tplDraft.param_key.trim();
    const label = tplDraft.param_label.trim();
    if (!PARAM_KEY_RE.test(key)) {
      setError('参数键须以小写字母开头，仅含小写字母、数字和下划线');
      return;
    }
    if (!label) {
      setError('请填写参数名称');
      return;
    }
    const existing = editingTplKey
      ? selectedTemplates.find((t) => t.param_key === editingTplKey)
      : undefined;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await requestAccessControlAction<ParamTemplateRecord>('parametricTemplateUpsert', {
        method: 'POST',
        data: {
          category_code: selectedCategory.code,
          param_key: key,
          param_label: label,
          data_type: tplDraft.data_type,
          base_unit: tplDraft.base_unit.trim(),
          display_units_json: parseCsvList(tplDraft.displayUnitsText),
          enum_options_json: parseCsvList(tplDraft.enumOptionsText),
          external_aliases_json: parseCsvList(tplDraft.externalAliasesText),
          is_required: tplDraft.is_required,
          sort_order: parseNonNegInt(tplDraft.sort_order, 10),
          is_enabled: tplDraft.is_enabled,
          expected_lock_version: existing ? (existing.lock_version ?? 0) : 0,
        },
      });
      setMessage(existing ? `已更新参数「${label}」` : `已新增参数「${label}」`);
      setTplFormOpen(false);
      setEditingTplKey(null);
      await loadList(selectedCategory.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存参数模板失败');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTemplate = async (tpl: ParamTemplateRecord) => {
    if (!selectedCategory) return;
    const nextEnabled = tpl.is_enabled === false;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await requestAccessControlAction<ParamTemplateRecord>('parametricTemplateUpsert', {
        method: 'POST',
        data: {
          category_code: tpl.category_code,
          param_key: tpl.param_key,
          is_enabled: nextEnabled,
          expected_lock_version: tpl.lock_version ?? 0,
        },
      });
      setMessage(`已${nextEnabled ? '启用' : '停用'}参数「${tpl.param_label}」`);
      await loadList(selectedCategory.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换参数状态失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRules = async () => {
    if (!selectedCategory) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await requestAccessControlAction<AdminCategoryRecord>('parametricCategoryUpsert', {
        method: 'POST',
        data: {
          code: selectedCategory.code,
          parse_rules_json: serializeRuleDrafts(ruleDrafts),
          expected_lock_version: selectedCategory.lock_version ?? 0,
        },
      });
      setMessage(`已保存「${selectedCategory.name}」解析规则`);
      await loadList(selectedCategory.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存解析规则失败');
    } finally {
      setBusy(false);
    }
  };

  const handleRunRuleTest = async () => {
    if (!selectedCategory) return;
    const text = trialText.trim();
    const rules = serializeRuleDrafts(ruleDrafts);
    if (!text) {
      setError('请输入待试跑的物料名称或规格文本');
      return;
    }
    if (rules.length === 0) {
      setError('请先配置至少一条解析规则后再试跑');
      return;
    }
    setTrialBusy(true);
    setError('');
    try {
      const ruleRes = await requestAccessControlAction<ParseRuleTestResponse>(
        'parametricParseRuleTest',
        {
          method: 'POST',
          data: {
            text,
            parse_rules_json: rules,
          },
        },
      );
      let autoRes: SapPartParseResult | null = null;
      if (!Array.isArray(ruleRes?.params)) {
        try {
          autoRes = await requestAccessControlAction<SapPartParseResult>(
            'parametricPartAutoParse',
            {
              method: 'POST',
              data: { name: text },
            },
          );
        } catch {
          autoRes = null;
        }
      }
      setTrialResult({
        matched: Boolean(ruleRes?.matched),
        categoryName: selectedCategory.name,
        categoryCode: selectedCategory.code,
        autoCategoryCode: ruleRes?.category_code ?? autoRes?.category_code ?? null,
        autoCategoryName: ruleRes?.category_name ?? autoRes?.category_name ?? null,
        mfr: autoRes?.mfr ?? null,
        mpn: autoRes?.mpn ?? null,
        params: Array.isArray(ruleRes?.params)
          ? ruleRes.params
          : Array.isArray(autoRes?.params)
            ? autoRes.params
            : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '试跑解析规则失败');
    } finally {
      setTrialBusy(false);
    }
  };

  const isLeaf = !isCreating && selectedCategory?.node_kind === 'leaf_category';

  return (
    <div className="rd-plm-cat-panel" data-testid="plm-category-config-panel" aria-busy={busy || loading}>
      <style data-rd-plm-category-config-styles="">{styles}</style>
      {error && (
        <p role="alert" className="mb-3 text-[13px] text-destructive">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="mb-3 text-[13px]">
          {message}
        </p>
      )}

      <div className="rd-plm-cat-layout">
        <div className="rd-plm-cat-tree" data-testid="rd-plm-cat-tree">
          <div className="rd-plm-cat-header">
            <div>
              <h3 className="text-sm font-medium">分类树</h3>
              <span className="rd-plm-cat-node-meta">共 {categories.length} 个节点</span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                aria-label="刷新分类树"
                disabled={busy || loading}
                onClick={() => void loadList()}
              >
                <RefreshCw size={14} />
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={handleStartCreate}>
                <Plus size={14} /> 新增分类
              </Button>
            </div>
          </div>

          {loading && categories.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">正在加载物料分类树…</p>
          ) : flatNodes.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">暂无分类节点，点击「新增分类」创建。</p>
          ) : (
            <div className="rd-plm-cat-tree-list" role="list" aria-label="物料分类清单">
              {flatNodes.map((node) => {
                const { category, depth, siblingIndex, siblingCount } = node;
                const isSelected = !isCreating && category.code === selectedCode;
                const tplCount = templateCountByCode.get(category.code) ?? 0;
                return (
                  <div
                    key={category.code}
                    role="listitem"
                    className="rd-plm-cat-node"
                    data-testid={`plm-cat-row-${category.code}`}
                    data-selected={isSelected ? 'true' : 'false'}
                    style={{ paddingLeft: 8 + depth * 16 }}
                  >
                    <button
                      type="button"
                      className="rd-plm-cat-node-btn"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => {
                        setMessage('');
                        setError('');
                        syncEditorFromCategory(category);
                      }}
                    >
                      <span className="rd-plm-cat-node-name">{category.name}</span>
                      <span className="rd-plm-cat-node-meta">{NODE_KIND_SHORT[category.node_kind]}</span>
                    </button>
                    {category.node_kind === 'leaf_category' && (
                      <span className="rd-plm-cat-node-meta">{tplCount} 项</span>
                    )}
                    <StatusPill tone={category.is_enabled ? 'ok' : 'quiet'}>
                      {category.is_enabled ? '启用' : '停用'}
                    </StatusPill>
                    <span className="rd-plm-cat-arrows">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`上移${category.name}`}
                        disabled={busy || siblingIndex === 0}
                        onClick={() => void handleReorder(node, -1)}
                      >
                        <ArrowUp size={14} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`下移${category.name}`}
                        disabled={busy || siblingIndex === siblingCount - 1}
                        onClick={() => void handleReorder(node, 1)}
                      >
                        <ArrowDown size={14} />
                      </Button>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rd-plm-cat-editor">
          <section className="rd-plm-cat-section" aria-label="分类属性配置">
            <div className="rd-plm-cat-header">
              <div>
                <h3 className="text-sm font-medium">
                  {isCreating
                    ? '新增物料分类'
                    : selectedCategory
                      ? `分类属性 · ${selectedCategory.name}`
                      : '分类属性'}
                </h3>
                {selectedCategory && !isCreating && (
                  <span className="rd-plm-cat-node-meta">
                    版本 v{selectedCategory.lock_version} · 编码 {selectedCategory.code}
                  </span>
                )}
              </div>
              {isCreating && selectedCode && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const prev = categories.find((c) => c.code === selectedCode);
                    if (prev) syncEditorFromCategory(prev);
                    else setIsCreating(false);
                  }}
                >
                  取消新增
                </Button>
              )}
            </div>

            {!isCreating && !selectedCategory ? (
              <p className="text-[13px] text-muted-foreground">请在左侧选择一个分类节点，或点击「新增分类」。</p>
            ) : (
              <>
                <div className="rd-plm-cat-form-grid">
                  <div className="rd-plm-cat-field">
                    <label className="rd-plm-cat-label" htmlFor="plm-cat-code">
                      分类编码 (code)
                    </label>
                    <Input
                      id="plm-cat-code"
                      aria-label="分类编码"
                      value={catDraft.code}
                      disabled={!isCreating || busy}
                      placeholder="例如 resistor_precision"
                      onChange={(e) => setCatDraft((d) => ({ ...d, code: e.target.value }))}
                    />
                  </div>
                  <div className="rd-plm-cat-field">
                    <label className="rd-plm-cat-label" htmlFor="plm-cat-name">
                      中文名 (name)
                    </label>
                    <Input
                      id="plm-cat-name"
                      aria-label="分类中文名"
                      value={catDraft.name}
                      disabled={busy}
                      placeholder="例如 精密电阻"
                      onChange={(e) => setCatDraft((d) => ({ ...d, name: e.target.value }))}
                    />
                  </div>
                  <div className="rd-plm-cat-field">
                    <label className="rd-plm-cat-label" htmlFor="plm-cat-kind">
                      节点类型 (node_kind)
                    </label>
                    <RdSelect
                      id="plm-cat-kind"
                      aria-label="节点类型"
                      value={catDraft.node_kind}
                      disabled={!isCreating || busy}
                      options={(Object.keys(NODE_KIND_LABELS) as CategoryNodeKind[]).map((k) => ({
                        value: k,
                        label: NODE_KIND_LABELS[k],
                      }))}
                      onValueChange={(v) =>
                        setCatDraft((d) => ({
                          ...d,
                          node_kind: v as CategoryNodeKind,
                          parent_code: v === 'sap_group' ? '' : d.parent_code,
                        }))
                      }
                    />
                  </div>
                  <div className="rd-plm-cat-field">
                    <label className="rd-plm-cat-label" htmlFor="plm-cat-parent">
                      父级节点 (parent_code)
                    </label>
                    <RdSelect
                      id="plm-cat-parent"
                      aria-label="父级节点"
                      value={catDraft.node_kind === 'sap_group' ? '' : catDraft.parent_code}
                      disabled={catDraft.node_kind === 'sap_group' || busy}
                      options={[
                        { value: '', label: catDraft.node_kind === 'sap_group' ? '无（顶层大类）' : '请选择父级节点' },
                        ...parentOptions,
                      ]}
                      onValueChange={(v) => setCatDraft((d) => ({ ...d, parent_code: v }))}
                    />
                  </div>
                  <div className="rd-plm-cat-field">
                    <label className="rd-plm-cat-label" htmlFor="plm-cat-sort">
                      排序权重 (sort_order)
                    </label>
                    <Input
                      id="plm-cat-sort"
                      aria-label="分类排序"
                      type="number"
                      min={0}
                      value={catDraft.sort_order}
                      disabled={busy}
                      onChange={(e) => setCatDraft((d) => ({ ...d, sort_order: e.target.value }))}
                    />
                  </div>
                  <div className="rd-plm-cat-field">
                    <label className="rd-plm-cat-label" htmlFor="plm-cat-sap-types">
                      SAP 类型列表（逗号分隔，仅大类）
                    </label>
                    <Input
                      id="plm-cat-sap-types"
                      aria-label="SAP 类型列表"
                      value={catDraft.sapTypesText}
                      disabled={catDraft.node_kind !== 'sap_group' || busy}
                      placeholder="例如 9005, 9007"
                      onChange={(e) => setCatDraft((d) => ({ ...d, sapTypesText: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="rd-plm-cat-switch-row">
                  <label className="rd-plm-cat-switch-item">
                    <Switch
                      aria-label="是否机械件"
                      checked={catDraft.is_mechanical}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setCatDraft((d) => ({ ...d, is_mechanical: checked }))
                      }
                    />
                    机械件分类
                  </label>
                  <label className="rd-plm-cat-switch-item">
                    <Switch
                      aria-label="启用分类"
                      checked={catDraft.is_enabled}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setCatDraft((d) => ({ ...d, is_enabled: checked }))
                      }
                    />
                    启用该分类
                  </label>
                </div>

                <div className="rd-plm-cat-actions">
                  <Button disabled={busy} onClick={() => void handleSaveCategory()}>
                    <Save size={14} /> {isCreating ? '创建分类' : '保存分类'}
                  </Button>
                </div>
              </>
            )}
          </section>

          {isLeaf && selectedCategory && (
            <>
              <section className="rd-plm-cat-section" aria-label="参数模板配置">
                <div className="rd-plm-cat-header">
                  <div>
                    <h3 className="text-sm font-medium">参数模板（含停用）</h3>
                    <span className="rd-plm-cat-node-meta">
                      共 {selectedTemplates.length} 项参数字段
                    </span>
                  </div>
                  <Button size="sm" variant="outline" disabled={busy} onClick={handleOpenNewTemplate}>
                    <Plus size={14} /> 新增参数
                  </Button>
                </div>

                {tplFormOpen && (
                  <div className="rd-plm-cat-tpl-form" data-testid="plm-template-form">
                    <div className="rd-plm-cat-form-grid">
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-key">
                          参数键 (param_key)
                        </label>
                        <Input
                          id="plm-tpl-key"
                          aria-label="参数键"
                          value={tplDraft.param_key}
                          disabled={editingTplKey !== null || busy}
                          placeholder="例如 resistance"
                          onChange={(e) => setTplDraft((d) => ({ ...d, param_key: e.target.value }))}
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-label">
                          参数名称 (param_label)
                        </label>
                        <Input
                          id="plm-tpl-label"
                          aria-label="参数名称"
                          value={tplDraft.param_label}
                          disabled={busy}
                          placeholder="例如 阻值"
                          onChange={(e) => setTplDraft((d) => ({ ...d, param_label: e.target.value }))}
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-type">
                          数据类型 (data_type)
                        </label>
                        <RdSelect
                          id="plm-tpl-type"
                          aria-label="参数数据类型"
                          value={tplDraft.data_type}
                          disabled={busy}
                          options={DATA_TYPES.map((dt) => ({
                            value: dt,
                            label: DATA_TYPE_LABELS[dt],
                          }))}
                          onValueChange={(v) =>
                            setTplDraft((d) => ({ ...d, data_type: v as ParamDataType }))
                          }
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-unit">
                          基础单位 (base_unit)
                        </label>
                        <Input
                          id="plm-tpl-unit"
                          aria-label="基础单位"
                          value={tplDraft.base_unit}
                          disabled={busy}
                          placeholder="例如 Ω / F / V"
                          onChange={(e) => setTplDraft((d) => ({ ...d, base_unit: e.target.value }))}
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-display-units">
                          展示单位（逗号分隔）
                        </label>
                        <Input
                          id="plm-tpl-display-units"
                          aria-label="展示单位"
                          value={tplDraft.displayUnitsText}
                          disabled={busy}
                          placeholder="例如 Ω, kΩ, MΩ"
                          onChange={(e) =>
                            setTplDraft((d) => ({ ...d, displayUnitsText: e.target.value }))
                          }
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-enum">
                          枚举选项（逗号分隔）
                        </label>
                        <Input
                          id="plm-tpl-enum"
                          aria-label="枚举选项"
                          value={tplDraft.enumOptionsText}
                          disabled={busy}
                          placeholder="例如 0402, 0603, 0805"
                          onChange={(e) =>
                            setTplDraft((d) => ({ ...d, enumOptionsText: e.target.value }))
                          }
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-aliases">
                          外部别名（逗号分隔）
                        </label>
                        <Input
                          id="plm-tpl-aliases"
                          aria-label="外部别名"
                          value={tplDraft.externalAliasesText}
                          disabled={busy}
                          placeholder="例如 Resistance, 标称阻值"
                          onChange={(e) =>
                            setTplDraft((d) => ({ ...d, externalAliasesText: e.target.value }))
                          }
                        />
                      </div>
                      <div className="rd-plm-cat-field">
                        <label className="rd-plm-cat-label" htmlFor="plm-tpl-sort">
                          排序 (sort_order)
                        </label>
                        <Input
                          id="plm-tpl-sort"
                          aria-label="参数排序"
                          type="number"
                          min={0}
                          value={tplDraft.sort_order}
                          disabled={busy}
                          onChange={(e) => setTplDraft((d) => ({ ...d, sort_order: e.target.value }))}
                        />
                      </div>
                    </div>
                    <div className="rd-plm-cat-switch-row">
                      <label className="rd-plm-cat-switch-item">
                        <Switch
                          aria-label="参数必填"
                          checked={tplDraft.is_required}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setTplDraft((d) => ({ ...d, is_required: checked }))
                          }
                        />
                        必填项
                      </label>
                      <label className="rd-plm-cat-switch-item">
                        <Switch
                          aria-label="参数启用"
                          checked={tplDraft.is_enabled}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setTplDraft((d) => ({ ...d, is_enabled: checked }))
                          }
                        />
                        启用该参数
                      </label>
                    </div>
                    <div className="rd-plm-cat-actions">
                      <Button size="sm" disabled={busy} onClick={() => void handleSaveTemplate()}>
                        <Save size={14} /> 保存参数
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          setTplFormOpen(false);
                          setEditingTplKey(null);
                        }}
                      >
                        取消
                      </Button>
                    </div>
                  </div>
                )}

                {selectedTemplates.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">该细类尚未配置参数字段。</p>
                ) : (
                  <div className="rd-plm-cat-scroll">
                    <Table className="w-full text-left text-[13px]">
                      <TableHeader className="bg-muted">
                        <TableRow>
                          <TableHead className="p-2 font-medium">参数键</TableHead>
                          <TableHead className="p-2 font-medium">名称</TableHead>
                          <TableHead className="p-2 font-medium">类型</TableHead>
                          <TableHead className="p-2 font-medium">单位</TableHead>
                          <TableHead className="p-2 font-medium">选项</TableHead>
                          <TableHead className="p-2 font-medium">必填</TableHead>
                          <TableHead className="p-2 font-medium">状态</TableHead>
                          <TableHead className="p-2 font-medium">操作</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {selectedTemplates.map((tpl) => {
                          const enabled = tpl.is_enabled !== false;
                          const unitText =
                            tpl.base_unit || (tpl.display_units_json ?? []).join(', ') || '—';
                          const optionsText = (tpl.enum_options_json ?? []).join(', ') || '—';
                          return (
                            <TableRow key={tpl.param_key} className="border-t border-border">
                              <TableCell className="p-2 font-mono text-xs">{tpl.param_key}</TableCell>
                              <TableCell className="p-2">{tpl.param_label}</TableCell>
                              <TableCell className="p-2">{DATA_TYPE_LABELS[tpl.data_type]}</TableCell>
                              <TableCell className="p-2 text-muted-foreground">{unitText}</TableCell>
                              <TableCell className="p-2 text-muted-foreground">{optionsText}</TableCell>
                              <TableCell className="p-2">{tpl.is_required ? '是' : '否'}</TableCell>
                              <TableCell className="p-2">
                                <StatusPill tone={enabled ? 'ok' : 'quiet'}>
                                  {enabled ? '启用' : '停用'}
                                </StatusPill>
                              </TableCell>
                              <TableCell className="p-2">
                                <div className="flex items-center gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`编辑参数${tpl.param_label}`}
                                    disabled={busy}
                                    onClick={() => handleEditTemplate(tpl)}
                                  >
                                    <Pencil size={14} />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => void handleToggleTemplate(tpl)}
                                  >
                                    {enabled ? '停用' : '启用'}
                                  </Button>
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </section>

              <section className="rd-plm-cat-section" aria-label="解析规则与试跑">
                <div className="rd-plm-cat-header">
                  <div>
                    <h3 className="text-sm font-medium">关键词规则与试跑</h3>
                    <span className="rd-plm-cat-node-meta">
                      支持正则关键词与排除词表达式，按优先级从小到大匹配
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        setRuleDrafts((prev) => [...prev, { pattern: '', priority: '100' }])
                      }
                    >
                      <Plus size={14} /> 添加规则
                    </Button>
                    <Button size="sm" disabled={busy} onClick={() => void handleSaveRules()}>
                      <Save size={14} /> 保存规则
                    </Button>
                  </div>
                </div>

                {ruleDrafts.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">暂无解析规则，点击「添加规则」配置。</p>
                ) : (
                  <div>
                    {ruleDrafts.map((rule, idx) => (
                      <div key={idx} className="rd-plm-cat-rule-row">
                        <div className="rd-plm-cat-rule-pattern">
                          <Input
                            aria-label={`规则表达式 ${idx + 1}`}
                            value={rule.pattern}
                            disabled={busy}
                            placeholder="关键词或正则，如 电阻|resistor"
                            onChange={(e) =>
                              setRuleDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, pattern: e.target.value } : item,
                                ),
                              )
                            }
                          />
                        </div>
                        <div className="rd-plm-cat-rule-priority">
                          <Input
                            aria-label={`规则优先级 ${idx + 1}`}
                            type="number"
                            min={0}
                            value={rule.priority}
                            disabled={busy}
                            placeholder="优先级"
                            onChange={(e) =>
                              setRuleDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, priority: e.target.value } : item,
                                ),
                              )
                            }
                          />
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`删除规则 ${idx + 1}`}
                          disabled={busy}
                          onClick={() =>
                            setRuleDrafts((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <X size={14} />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="rd-plm-cat-trial-box">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <Input
                        aria-label="试跑料名文本"
                        value={trialText}
                        disabled={trialBusy}
                        placeholder="输入物料名称或规格原文，例如：贴片电阻 10kΩ 0603 1%"
                        onChange={(e) => setTrialText(e.target.value)}
                      />
                    </div>
                    <Button
                      variant="outline"
                      disabled={trialBusy || busy}
                      onClick={() => void handleRunRuleTest()}
                    >
                      <Play size={14} /> {trialBusy ? '试跑中…' : '试跑识别'}
                    </Button>
                  </div>

                  {trialResult && (
                    <div className="rd-plm-cat-trial-result" data-testid="parse-rule-test-result">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill tone={trialResult.matched ? 'ok' : 'quiet'}>
                          {trialResult.matched ? '命中规则' : '未命中'}
                        </StatusPill>
                        <span>
                          当前分类：{trialResult.categoryName} ({trialResult.categoryCode})
                        </span>
                      </div>
                      {trialResult.autoCategoryCode && (
                        <div className="text-xs text-muted-foreground">
                          自动识别分类：{trialResult.autoCategoryName || trialResult.autoCategoryCode}
                          {trialResult.mfr ? ` · 品牌：${trialResult.mfr}` : ''}
                          {trialResult.mpn ? ` · MPN：${trialResult.mpn}` : ''}
                        </div>
                      )}
                      {trialResult.params.length > 0 && (
                        <div className="flex flex-wrap gap-2 text-xs">
                          {trialResult.params.map((p) => (
                            <span
                              key={p.param_key}
                              className="rounded border border-border bg-card px-2 py-1"
                            >
                              {p.param_key}: {p.raw_display_value}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
