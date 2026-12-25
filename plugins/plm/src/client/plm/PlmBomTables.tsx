import { PartSpecBatchBar } from './PartSpecBatchBar';
import { useVisibleColumns } from '../ui/tableFilters';
import {
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  StatusPill,
  WorkbenchFacetedFilter,
  WorkbenchFacetFilterBar,
} from '@soundworkbench/workbench-kit/patterns';
import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import type { PlmCleansingSummary, PlmPart } from '../../shared/plm/index.js';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { formatCount } from './PlmBomPicker.js';
import { deferPanel } from '../deferPanel';

const PartImage = deferPanel(() => import('../part-master').then(m => m.PartImage));
const Review = deferPanel(() => import('../part-master').then(m => m.PartSpecCleansingDrawer));
const PartBulkImportModal = deferPanel(() => import('../part-master/index.js').then(m => m.PartBulkImportModal));

export interface PlmPartsMasterTableProps {
  cleansingMode?: boolean;
  cleansing?: string[];
  cleansingSummary?: PlmCleansingSummary;
  onCleansing?: (values: string[]) => void;
  hasActiveFilters?: boolean;
  onReset?: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  partItems: PlmPart[];
  typeLabels?: Record<string, string | undefined>;
  partsLoading: boolean;
  partsError: string | null;
  selectedSap: string | null;
  totalParts: number;
  currentPage: number;
  totalPages: number;
  pageStart: number;
  pageEnd: number;
  onRetry: () => void;
  onSelectPart: (part: PlmPart, opts?: { hasSubBom?: boolean }) => void;
  onOpenPartDetail?: (sapCode: string) => void;
  onJumpToBom: (selection: ClientPlmBomSelection) => void;
  onPrevPage: () => void;
  onNextPage: () => void;
}

export function PlmPartsMasterTable({
  cleansingMode, cleansing = [], cleansingSummary, onCleansing, hasActiveFilters, onReset,
  searchQuery = '',
  onSearchChange,
  filters,
  actions,
  partItems,
  typeLabels,
  partsLoading,
  partsError,
  selectedSap,
  totalParts,
  currentPage,
  totalPages,
  pageStart,
  pageEnd,
  onRetry,
  onSelectPart,
  onOpenPartDetail,
  onJumpToBom,
  onPrevPage,
  onNextPage,
}: PlmPartsMasterTableProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const canEditPartMaster = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  const [review, setReview] = useState<PlmPart[]>([]);
  const [checked, setChecked] = useState<number[]>([]);
  const selected = partItems.filter(p => p.specDraft && checked.includes(p.specDraft.id));
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  const display = useVisibleColumns(cleansingMode ? { productType: 'SAP 类型', unit: '基本单位' } : { productType: 'SAP 类型', unit: '基本单位', plants: '工厂代码', sapSyncStatus: 'SAP 同步状态' });
  const selectPart = useCallback(
    (part: PlmPart) => onSelectPart(part, { hasSubBom: Boolean(part.hasBom) }),
    [onSelectPart],
  );
  const openPartDetailOrDrawer = (part: PlmPart) => (event: React.MouseEvent) => {
    event.stopPropagation();
    if (onOpenPartDetail) onOpenPartDetail(part.sap);
    else selectPart(part);
  };
  const columns: CollectionColumnOption<PlmPart>[] = [
    { key: 'sap', label: 'SAP 料号', primary: true, locked: true, pinned: 'left', width: 132, minWidth: 112, render: p => (
      <button
        type="button"
        className="rd-part-link"
        style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500, whiteSpace: 'nowrap' }}
        data-plm-part-link="sap"
        title={`查看 ${p.sap} 物料详情`}
        onClick={openPartDetailOrDrawer(p)}
      >
        {p.sap}
      </button>
    ) },
    { key: 'image', label: '图片', width: 56, minWidth: 48, render: p => <PartImage part={p} /> },
    { key: 'name', label: '物料名称', width: 220, minWidth: 160, render: p => <>
      <button
        type="button"
        className="plm-part-name rd-row-link rd-part-link"
        style={{
          display: 'block',
          minWidth: 150,
          maxWidth: 320,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          textAlign: 'left',
        }}
        data-plm-part-link="name"
        title={p.name}
        onClick={openPartDetailOrDrawer(p)}
      >
        {p.name}
      </button>
    </> },
    { key: 'spec', label: '规格', width: 220, minWidth: 160, render: p => {
      const approved = p.specNormalized || p.spec?.trim();
      if (approved) {
        return (
          <div
            style={{
              minWidth: 140,
              maxWidth: 280,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={approved}
          >
            {approved}
          </div>
        );
      }
      const draftSpec = p.specDraft?.specNormalized?.trim();
      if (draftSpec) {
        return (
          <div
            style={{
              minWidth: 140,
              maxWidth: 280,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
            title={draftSpec}
          >
            <StatusPill tone="quiet">草稿</StatusPill>{' '}
            <span style={{ color: 'var(--muted-foreground)' }}>{draftSpec}</span>
          </div>
        );
      }
      return <span style={{ color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}>未清洗</span>;
    } },
    { key: 'cleansing', label: '清洗状态', width: 170, minWidth: 140, render: p => {
      const label = p.cleansingStatus === 'approved' ? '已核准' : p.cleansingStatus === 'conflict' ? '有冲突'
        : p.cleansingStatus === 'pending_review' ? '待复核' : p.cleansingStatus === 'external_draft' ? '待核准' : '待清洗';
      const draft = p.specDraft;
      const canBatchApprove = Boolean(
        draft &&
        (p.cleansingStatus === 'external_draft' || p.cleansingStatus === 'pending_review') &&
        draft.confidence >= 0.95 &&
        (draft.conflictsCount ?? 0) === 0,
      );
      const sourceCue = draft?.source === 'rule'
        ? '规则解析'
        : draft?.source && draft.source !== 'manual'
          ? '官方目录'
          : null;
      return canEditPartMaster ? <div className="rd-inline-actions" onClick={e => e.stopPropagation()}>
        {canBatchApprove && draft &&
          <input type="checkbox" aria-label={'选择核准 ' + p.sap} checked={checked.includes(draft.id)}
            onChange={e => setChecked(e.target.checked ? [...checked,draft.id] : checked.filter(id => id !== draft.id))} />}
        <button type="button" className="rd-row-link" onClick={() => setReview([p])}>{label}</button>
        {sourceCue && <span style={{ color: 'var(--muted-foreground)', fontSize: 12 }}>{sourceCue}</span>}
      </div> : label;
    } },
    { key: 'productType', label: 'SAP 类型', width: 116, minWidth: 96, render: p => {
      const type = getSapTypeMeta(p.productType, typeLabels?.[p.productType?.toUpperCase() ?? '']);
      if (type) return <span style={{ whiteSpace: 'nowrap' }}>{type.label}</span>;
      return p.tool
        ? <span style={{ whiteSpace: 'nowrap' }}>{p.tool}</span>
        : <span style={{ color: 'var(--muted-foreground)' }}>—</span>;
    } },
    { key: 'unit', label: '基本单位', width: 88, minWidth: 72, render: p => (
      p.baseUnit || p.unit
        ? <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{p.baseUnit || p.unit}</span>
        : <span style={{ color: 'var(--muted-foreground)' }}>—</span>
    ) },
    { key: 'plants', label: '工厂代码', width: 120, minWidth: 96, render: p => (
      p.plants?.length
        ? <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{p.plants.join(', ')}</span>
        : <span style={{ color: 'var(--muted-foreground)' }}>—</span>
    ) },
    { key: 'sapSyncStatus', label: 'SAP 同步状态', width: 124, minWidth: 104, render: p => (
      p.sapSyncStatus
        ? <span style={{ whiteSpace: 'nowrap' }}><StatusPill tone={/失败|异常/.test(p.sapSyncStatus) ? 'danger' : 'quiet'}>{p.sapSyncStatus}</StatusPill></span>
        : <span style={{ color: 'var(--muted-foreground)' }}>—</span>
    ) },
    { key: 'actions', label: '操作', align: 'right', width: 96, minWidth: 84, render: p => (
      <div className="rd-inline-actions">
        {p.hasBom ? <Button size="sm" variant="ghost" data-plm-jump-bom={p.sap}
          title={`展开 ${p.sap} 的多级 EBOM`} onClick={event => {
            event.stopPropagation();
            onJumpToBom({ productId: p.sap, plant: p.plants?.[0], label: p.name });
          }}>有 BOM ↗</Button> : <span style={{ color: 'var(--muted-foreground)' }}>—</span>}
      </div>
    ) },
  ];

  const visibleColumns = columns.filter(c => display.visible(c.key) &&
    (cleansingMode ? !['plants', 'sapSyncStatus'].includes(c.key) : c.key !== 'cleansing'));
  const visibleColumnKeys = visibleColumns.map(c => c.key);

  const partBySap = useMemo(() => new Map(partItems.map(p => [p.sap, p])), [partItems]);
  const handleDelegatedRowClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          'button, a, input, select, textarea, label, [role="button"], [role="columnheader"], .ag-header, .sw-cv-toolbar',
        )
      ) {
        return;
      }
      const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
      if (!rowId) return;
      const matched = partBySap.get(rowId);
      if (!matched) return;
      selectPart(matched);
    },
    [partBySap, selectPart],
  );

  return (
    <>
      <div data-plm-parts-enrich-toolbar="true" style={{padding: 16, borderBottom: '1px solid var(--sw-border)'}}>
        <WorkbenchFacetFilterBar
          hasActiveFilters={hasActiveFilters}
          onReset={onReset && (() => { setChecked([]); onReset(); })}
          search={onSearchChange && {
            id: 'plmPartsSearch', 'aria-label': '搜索物料主数据', placeholder: '搜索 SAP 料号 / 名称 / 规格…',
            value: searchQuery, onChange: event => onSearchChange(event.target.value),
          }}
          children={<>{filters}
            {cleansingMode && <WorkbenchFacetedFilter title="清洗状态" value={cleansing}
              options={[
                {value:'review',label:'待审草稿'},
                {value:'external_draft',label:'待核准'},
                {value:'pending_review',label:'待复核'},
                {value:'conflict',label:'有冲突'},
                {value:'pending',label:'待清洗'},
                {value:'approved',label:'已核准'},
              ]}
              onChange={value => { setChecked([]); onCleansing?.(value); }} />}
          </>}
          actions={<>
            {display.toggle}
            {canEditPartMaster && selected.length > 0 && <Button size="sm" disabled={selected.length > 50}
              onClick={() => setReview(selected)}>批量核准 ({selected.length})</Button>}
            {canEditPartMaster && !cleansingMode && (
              <button type="button" className="cs-btn cs-btn--secondary plm-btn-sm"
                data-plm-open-bulk-enrich="true" onClick={() => setBulkImportOpen(true)}>
                批量富化导入
              </button>
            )}
            {actions}
          </>}
        />
        {cleansingMode && cleansingSummary && (() => {
          const pct = cleansingSummary.cleansableTotal > 0
            ? Math.round((cleansingSummary.approved / cleansingSummary.cleansableTotal) * 100)
            : 0;
          const selectChip = (status: string) => {
            setChecked([]);
            const active = cleansing.length === 1 && cleansing[0] === status;
            onCleansing?.(active ? ['review', 'pending'] : [status]);
          };
          const chips: Array<{ key: string; label: string; count: number }> = [
            { key: 'external_draft', label: '待核准', count: cleansingSummary.externalDraft },
            { key: 'pending_review', label: '待复核', count: cleansingSummary.pendingReview },
            { key: 'pending', label: '待清洗', count: cleansingSummary.pending },
            { key: 'approved', label: '已核准', count: cleansingSummary.approved },
            ...(cleansingSummary.conflict > 0
              ? [{ key: 'conflict', label: '有冲突', count: cleansingSummary.conflict }]
              : []),
          ];
          return (
            <div
              data-plm-cleansing-progress="true"
              className="rd-inline-actions"
              style={{ flexWrap: 'wrap', marginTop: 8, gap: 8, alignItems: 'center', fontSize: 12 }}
            >
              <span className="plm-muted">
                清洗进度 {pct}% ({formatCount(cleansingSummary.approved)}/{formatCount(cleansingSummary.cleansableTotal)})
              </span>
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-block', width: 72, height: 6, borderRadius: 3,
                  background: 'var(--sw-border)', overflow: 'hidden',
                }}
              >
                <span style={{ display: 'block', width: `${pct}%`, height: '100%', background: 'var(--sw-primary)' }} />
              </span>
              {chips.map(chip => {
                const active = cleansing.length === 1 && cleansing[0] === chip.key;
                return (
                  <Button
                    key={chip.key}
                    size="sm"
                    variant={active ? 'secondary' : 'outline'}
                    data-plm-cleansing-chip={chip.key}
                    aria-pressed={active}
                    onClick={() => selectChip(chip.key)}
                  >
                    {chip.label} {formatCount(chip.count)}
                  </Button>
                );
              })}
              {cleansingSummary.excludedTotal > 0 && (
                <span className="plm-muted" data-plm-cleansing-excluded="true">
                  已排除非采购件 {formatCount(cleansingSummary.excludedTotal)}
                </span>
              )}
            </div>
          );
        })()}
        {cleansingMode && <PartSpecBatchBar onChanged={() => { setChecked([]); onRetry(); }} />}
      </div>

      {canEditPartMaster && review.length > 0 && <Review parts={review} onClose={() => setReview([])}
        onOpenPartDetail={onOpenPartDetail}
        onChanged={() => { setChecked([]); onRetry(); }} />}
      {canEditPartMaster && bulkImportOpen && <PartBulkImportModal
        open={canEditPartMaster && bulkImportOpen}
        onClose={() => setBulkImportOpen(false)}
        onImported={() => {
          onRetry();
        }}
      />}

      {partsError && (
        <div className="plm-error-bar" role="alert">
          <span>{partsError}</span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            onClick={onRetry}
          >
            重试
          </button>
        </div>
      )}

      <div data-plm-table="parts" onClick={handleDelegatedRowClick}>
        <CollectionView<PlmPart>
          label="物料主数据"
          manual
          items={partItems}
          getItemId={p => p.sap}
          totalCount={totalParts}
          columns={visibleColumns}
          visibleColumns={visibleColumnKeys}
          modes={['list']}
          defaultDisplayMode="list"
          tableEngine="grid"
          density="compact"
          searchable={false}
          activeId={selectedSap}
          loading={partsLoading}
          loadingMessage="正在检索物料主数据…"
          emptyTitle={partsLoading ? '正在检索物料主数据…' : '未找到匹配物料'}
        />
      </div>

      <div
        className="plm-table-footer"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 12,
          padding: '10px 16px',
          borderTop: '1px solid var(--border)',
        }}
      >
        <div className="plm-pagination-controls" data-plm-parts-pagination="true">
          <span className="plm-muted" style={{ fontSize: 12 }} data-plm-parts-total="true">
            {totalParts > 0 ? `第 ${formatCount(pageStart)}–${formatCount(pageEnd)} / ${formatCount(totalParts)} 条` : `共 ${formatCount(totalParts)} 条`}
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-page-prev="true"
            disabled={currentPage <= 1 || partsLoading}
            onClick={onPrevPage}
          >
            上一页
          </button>
          <span className="plm-pagination-page">
            第 {formatCount(currentPage)} / {formatCount(totalPages)} 页
          </span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            data-plm-page-next="true"
            disabled={currentPage >= totalPages || partsLoading}
            onClick={onNextPage}
          >
            下一页
          </button>
        </div>
      </div>
    </>
  );
}
