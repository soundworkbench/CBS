import {
  CollectionView,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '@soundworkbench/workbench-kit';
import { Button, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Hash, Plus, Sparkles } from 'lucide-react';
import {
  DOC_CATEGORIES,
  DOC_CATEGORY_LABELS,
  DOC_TEMPLATE_STATUS_LABELS,
  type AllocateDocNoResult,
  type DocCategory,
  type DocNumberSequenceRecord,
  type DocTemplateRecord,
  type DocTemplateUpsertInput,
} from '../../shared/doc-rma-pilot/index';
import {
  BORDER_SUBTLE,
  DOC_STATUS_DOT_COLOR,
  INPUT_STYLE,
  LABEL_STYLE,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './docRmaPilotStyles';

export interface DocTemplateTabProps {
  templates: DocTemplateRecord[];
  sequences: DocNumberSequenceRecord[];
  loading: boolean;
  busy: boolean;
  searchQ: string;
  categoryFilter: DocCategory | 'ALL';
  lastAllocated: AllocateDocNoResult | null;
  onSearchChange: (val: string) => void;
  onCategoryChange: (val: DocCategory | 'ALL') => void;
  onSeedDefaults: () => Promise<void>;
  onCreateTemplate: (input: DocTemplateUpsertInput) => Promise<void>;
  onAllocateForTemplate: (tpl: DocTemplateRecord, yearNum?: number) => Promise<void>;
  onCopyText: (text: string, label: string) => Promise<void>;
}

const LIST_ONLY_MODES = ['list'] as const;
const getDocTemplateRowId = (tpl: DocTemplateRecord) => String(tpl.id);

const DOC_FILTERS: readonly CollectionFilterDef<DocTemplateRecord>[] = [
  {
    key: 'doc_category',
    label: '文档分类',
    pinned: true,
    options: DOC_CATEGORIES.map((cat) => ({ value: cat, label: DOC_CATEGORY_LABELS[cat] })),
  },
];

export function DocTemplateTab({
  templates,
  sequences,
  loading,
  busy,
  searchQ,
  categoryFilter,
  lastAllocated,
  onSearchChange,
  onCategoryChange,
  onSeedDefaults,
  onCreateTemplate,
  onAllocateForTemplate,
  onCopyText,
}: DocTemplateTabProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const [showCreate, setShowCreate] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [copiedNo, setCopiedNo] = useState<string | null>(null);
  const [yearInput, setYearInput] = useState<string>(String(new Date().getUTCFullYear()));

  const [tplCode, setTplCode] = useState('');
  const [tplCategory, setTplCategory] = useState<DocCategory>('spec');
  const [tplName, setTplName] = useState('');
  const [tplPrefix, setTplPrefix] = useState('LAB-SPEC');
  const [tplStage, setTplStage] = useState('PDCP');
  const [tplVersion, setTplVersion] = useState('V1.0');
  const [tplOutline, setTplOutline] = useState('# 1. 概述\n# 2. 技术要求\n# 3. 验证核验项');

  const parsedYear = Number.parseInt(yearInput, 10);
  const validYear =
    Number.isInteger(parsedYear) && parsedYear >= 2020 && parsedYear <= 2099 ? parsedYear : undefined;

  const allocateRef = useRef({ onAllocateForTemplate, validYear });
  allocateRef.current = { onAllocateForTemplate, validYear };

  const handleCopyDocNo = async (docNo: string) => {
    await onCopyText(docNo, `已复制受控文档编号：${docNo}`);
    setCopiedNo(docNo);
    setTimeout(() => setCopiedNo((cur) => (cur === docNo ? null : cur)), 1800);
  };

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplCode.trim() || !tplName.trim() || !tplPrefix.trim()) return;
    await onCreateTemplate({
      template_code: tplCode.trim().toUpperCase(),
      doc_category: tplCategory,
      name: tplName.trim(),
      prefix: tplPrefix.trim().toUpperCase(),
      stage_code: tplStage.trim().toUpperCase() || 'PDCP',
      version: tplVersion.trim() || 'V1.0',
      template_outline_md: tplOutline,
      status: 'active',
    });
    setShowCreate(false);
    setTplCode('');
    setTplName('');
  };

  const filterValues = useMemo<CollectionFilterValues>(() => {
    const next: Record<string, readonly string[]> = {};
    if (categoryFilter !== 'ALL') next.doc_category = [categoryFilter];
    return next;
  }, [categoryFilter]);

  const handleFilterValuesChange = useCallback(
    (next: CollectionFilterValues) => {
      const nextCat = (next.doc_category?.[0] as DocCategory | undefined) ?? 'ALL';
      if (nextCat !== categoryFilter) onCategoryChange(nextCat);
    },
    [categoryFilter, onCategoryChange],
  );

  const handleClearAllFilters = useCallback(() => {
    onSearchChange('');
    onCategoryChange('ALL');
  }, [onSearchChange, onCategoryChange]);

  const columns = useMemo<readonly CollectionColumnOption<DocTemplateRecord>[]>(
    () => [
      {
        key: 'template_code',
        label: '模板编号',
        primary: true,
        pinned: 'left',
        width: 184,
        minWidth: 152,
        filter: true,
        render: (tpl) => (
          <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}>
            {tpl.template_code}
          </span>
        ),
      },
      {
        key: 'name',
        label: '模板名称与分类',
        minWidth: 220,
        filter: true,
        filterValueGetter: (tpl) => `${tpl.name} ${DOC_CATEGORY_LABELS[tpl.doc_category]} ${tpl.created_by_name}`,
        render: (tpl) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{tpl.name}</div>
            <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
              {DOC_CATEGORY_LABELS[tpl.doc_category]} · 维护：{tpl.created_by_name}
            </div>
          </div>
        ),
      },
      {
        key: 'prefix',
        label: '编号前缀',
        width: 132,
        minWidth: 112,
        filter: true,
        render: (tpl) => <span style={{ fontFamily: 'ui-monospace, monospace' }}>{tpl.prefix}</span>,
      },
      {
        key: 'stage_version',
        label: '阶段 / 版本',
        width: 128,
        minWidth: 108,
        filter: true,
        filterValueGetter: (tpl) => `${tpl.stage_code} / ${tpl.version}`,
        render: (tpl) => (
          <span>
            {tpl.stage_code} / {tpl.version}
          </span>
        ),
      },
      {
        key: 'status',
        label: '状态',
        width: 104,
        minWidth: 92,
        filter: true,
        filterValueGetter: (tpl) => DOC_TEMPLATE_STATUS_LABELS[tpl.status],
        render: (tpl) => (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
            <StatusDot color={DOC_STATUS_DOT_COLOR[tpl.status]} />
            {DOC_TEMPLATE_STATUS_LABELS[tpl.status]}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 190,
        minWidth: 168,
        render: (tpl) => {
          const expanded = expandedId === tpl.id;
          return (
            <div
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
              onClick={(event) => event.stopPropagation()}
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid={`allocate-btn-${tpl.template_code}`}
                disabled={busy || tpl.status !== 'active'}
                onClick={() => void allocateRef.current.onAllocateForTemplate(tpl, allocateRef.current.validYear)}
              >
                <Hash size={12} />
                一键领号
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setExpandedId(expanded ? null : tpl.id)}
              >
                {expanded ? '收起大纲' : '查看大纲'}
              </Button>
            </div>
          );
        },
      },
    ],
    [busy, expandedId],
  );

  const expandedTemplate = useMemo(
    () => (expandedId == null ? null : templates.find((t) => t.id === expandedId) ?? null),
    [expandedId, templates],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {lastAllocated && (
        <div
          data-testid="allocated-doc-no-banner"
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 10,
            backgroundColor: 'var(--cs-success-bg)',
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <Hash size={15} color="var(--cs-success-fg)" />
            <span style={{ color: 'var(--cs-success-fg)' }}>最新受控文档编号已原子锁定分配：</span>
            <strong
              data-testid="allocated-doc-no-value"
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 14,
                color: 'var(--cs-success-fg)',
                backgroundColor: 'var(--cs-success-bg)',
                padding: '2px 8px',
                borderRadius: 6,
              }}
            >
              {lastAllocated.doc_no}
            </strong>
            {lastAllocated.template_name && (
              <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                （{lastAllocated.template_name}）
              </span>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void handleCopyDocNo(lastAllocated.doc_no)}
          >
            {copiedNo === lastAllocated.doc_no ? <Check size={13} /> : <Copy size={13} />}
            {copiedNo === lastAllocated.doc_no ? '已复制' : '复制编号'}
          </Button>
        </div>
      )}

      {showCreate && (
        <form
          data-testid="doc-template-create-form"
          onSubmit={(e) => void handleSubmitCreate(e)}
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 8,
            backgroundColor: SURFACE_MUTED,
            padding: 12,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 10,
          }}
        >
          <div>
            <label style={LABEL_STYLE}>模板编号 *</label>
            <input
              aria-label="模板编号"
              required
              placeholder="例如 TPL-LAB-MANUAL-01"
              value={tplCode}
              onChange={(e) => setTplCode(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>文档分类 *</label>
            <RdSelect
              aria-label="新建模板分类"
              value={tplCategory}
              onValueChange={(nextValue) => setTplCategory(nextValue as DocCategory)}
              style={INPUT_STYLE}
              options={DOC_CATEGORIES.map((c) => ({ value: c, label: DOC_CATEGORY_LABELS[c] }))}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>模板名称 *</label>
            <input
              aria-label="模板名称"
              required
              placeholder="例如 测量仪用户使用手册"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>编号前缀 *</label>
            <input
              aria-label="编号前缀"
              required
              placeholder="例如 LAB-MAN"
              value={tplPrefix}
              onChange={(e) => setTplPrefix(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>适用阶段</label>
            <input
              aria-label="适用阶段"
              value={tplStage}
              onChange={(e) => setTplStage(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>模板版本</label>
            <input
              aria-label="模板版本"
              value={tplVersion}
              onChange={(e) => setTplVersion(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={LABEL_STYLE}>Markdown 章节大纲</label>
            <Textarea
              aria-label="模板章节大纲"
              rows={3}
              value={tplOutline}
              onChange={(e) => setTplOutline(e.target.value)}
              style={INPUT_STYLE}
            />
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="button" size="sm" variant="outline" onClick={() => setShowCreate(false)}>
              取消
            </Button>
            <Button type="submit" size="sm" variant="default" disabled={busy}>
              保存受控模板
            </Button>
          </div>
        </form>
      )}

      <CollectionView<DocTemplateRecord>
        label="模板"
        manual
        items={templates}
        getItemId={getDocTemplateRowId}
        totalCount={templates.length}
        columns={columns}
        modes={LIST_ONLY_MODES}
        defaultDisplayMode="list"
        tableEngine="grid"
        density="compact"
        exportable
        searchable
        search={searchQ}
        onSearchChange={onSearchChange}
        searchPlaceholder="搜索模板编号、名称、前缀或阶段..."
        filters={DOC_FILTERS}
        filterValues={filterValues}
        onFilterValuesChange={handleFilterValuesChange}
        onClearAllFilters={handleClearAllFilters}
        actions={
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>领号年份</span>
              <input
                aria-label="领号年份"
                type="number"
                min={2020}
                max={2099}
                value={yearInput}
                onChange={(e) => setYearInput(e.target.value)}
                style={{ ...INPUT_STYLE, width: 84 }}
              />
            </div>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void onSeedDefaults()}>
              <Sparkles size={13} />
              导入 6 份标准测量模板
            </Button>
            <Button type="button" size="sm" variant="default" onClick={() => setShowCreate((prev) => !prev)}>
              <Plus size={13} />
              {showCreate ? '收起新建' : '新建受控模板'}
            </Button>
          </div>
        }
        loading={loading}
        loadingMessage="正在加载受控文档模板..."
        emptyTitle="暂无受控文档模板"
        emptyDescription="可点击上方「导入 6 份标准测量模板」快速初始化。"
      />

      {expandedTemplate && (
        <div
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 8,
            backgroundColor: SURFACE_MUTED,
            padding: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <strong style={{ fontSize: 12, color: TEXT_PRIMARY }}>
              {expandedTemplate.template_code} · 章节大纲预览
            </strong>
            <Button type="button" size="sm" variant="ghost" onClick={() => setExpandedId(null)}>
              收起大纲
            </Button>
          </div>
          <pre
            style={{
              margin: 0,
              whiteSpace: 'pre-wrap',
              fontSize: 12,
              color: TEXT_SECONDARY,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            {expandedTemplate.template_outline_md || '（该模板尚未编写 Markdown 章节大纲）'}
          </pre>
        </div>
      )}

      {sequences.length > 0 && (
        <div
          style={{
            borderTop: BORDER_SUBTLE,
            paddingTop: 10,
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 500, color: TEXT_SECONDARY }}>当前年度发号水位：</span>
          {sequences.map((seq) => (
            <span
              key={`${seq.prefix}-${seq.year_num}`}
              style={{
                fontSize: 12,
                fontFamily: 'ui-monospace, monospace',
                padding: '2px 8px',
                borderRadius: 6,
                border: BORDER_SUBTLE,
                backgroundColor: SURFACE_BASE,
                color: TEXT_PRIMARY,
              }}
            >
              {seq.prefix}-{seq.year_num}: #{String(seq.last_seq).padStart(4, '0')}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
