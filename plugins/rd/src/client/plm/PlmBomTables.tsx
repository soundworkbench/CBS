import { useVisibleColumns } from '../ui/tableFilters';
import { StatusPill, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit/patterns';
import { EbomLevel } from '../ui/EbomTree';
import { PlmServerTable } from './PlmServerTable';
import { Button, WorkbenchDataTableToolbar, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import React, { useState } from 'react';
import type { PlmBomEnrichedRow, PlmPart } from '../../shared/plm/index.js';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { formatCount } from './PlmBomPicker.js';
import { deferPanel } from '../deferPanel';

const PartBulkImportModal = deferPanel(() => import('../part-master/index.js').then(m => m.PartBulkImportModal));

const changes = { add: '+ 新增', mod: '~ 升版', del: '- 移除' };

export interface PlmEbomGridTableProps {
  visible: (key: string) => boolean;
  loading: boolean;
  bomLoading: boolean;
  bomTitle?: string;
  bomError?: string | null;
  onRetryBom?: () => void;
  hasActiveBom?: boolean;
  rawRowCount: number;
  visibleRows: Array<{ row: PlmBomEnrichedRow; rowKey: string; match?: boolean }>;
  collapsedMap: Record<string, boolean>;
  selectedSap: string | null;
  canToggleTreeNodes: boolean;
  onToggleNode: (rowKey: string) => void;
  onSelectPart: (part: PlmPart, opts?: { hasSubBom?: boolean }) => void;
  onSelectPartSap?: (sap: string, opts?: { hasSubBom?: boolean }) => void;
}

export function PlmEbomGridTable({
  visible,
  loading,
  bomLoading,
  bomTitle,
  bomError,
  onRetryBom,
  hasActiveBom = true,
  rawRowCount,
  visibleRows,
  collapsedMap,
  selectedSap,
  canToggleTreeNodes,
  onToggleNode,
  onSelectPart,
  onSelectPartSap,
}: PlmEbomGridTableProps) {
  const headings = Object.entries({
    level: '层级', sap: 'SAP 料号', name: '物料名称', spec: '类别与规格', qty: '单机用量', unit: '单位',
    rev: '版本', status: '受控状态', plant: '工厂 / 工具', diff: '红线差异 / SAP 状态',
  }).filter(([key]) => visible(key));
  if (bomError) {
    return (
      <div className="cs-alert cs-alert--danger" role="alert">
        无法加载 {bomTitle}：{bomError}
        <Button size="sm" variant="outline" onClick={onRetryBom}>重试</Button>
      </div>
    );
  }
  if (bomLoading || (loading && rawRowCount === 0)) {
    return <div className="plm-empty" role="status">正在加载 {bomTitle || '多级 EBOM 结构树'}…</div>;
  }

  return (
    <Table className="rd-ebom" data-plm-table="ebom" aria-label="SAP EBOM 树表">
      <TableHeader>
        <TableRow>
          {headings.map(([key, label]) => <TableHead key={key}>{label}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {visibleRows.length === 0 ? (
          <TableRow>
            <TableCell colSpan={headings.length} className="plm-empty">
              {!hasActiveBom && rawRowCount === 0
                ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
                : '当前筛选条件下无匹配 EBOM 物料'}
            </TableCell>
          </TableRow>
        ) : (
          visibleRows.map(({ row, rowKey, match }) => {
            const part = row.part;
            const isCollapsed = !!collapsedMap[rowKey];
            const isSelected = selectedSap === row.sap;
            const sapType = getSapTypeMeta(part?.productType);
            const plantOrTool = row.plant || part?.plants?.[0] || part?.tool || '—';
            const openPart = () => {
              const hasSubBom = Boolean(row.hasChildren || part?.hasBom);
              if (part) onSelectPart(part, { hasSubBom });
              else onSelectPartSap?.(row.sap, { hasSubBom });
            };

            return (
              <TableRow key={rowKey} data-selected={isSelected} data-plm-bom-row={row.sap}
                data-plm-diff={row.diff} data-plm-bom-match={match} onClick={openPart}>
                <TableCell>
                  <EbomLevel depth={row.lvl} label={`L${row.lvl}`} sap={row.sap} collapsed={isCollapsed}
                    onToggle={row.hasChildren && canToggleTreeNodes ? () => onToggleNode(rowKey) : undefined} />
                </TableCell>
                <TableCell className="font-mono text-xs">{row.sap}</TableCell>
                <TableCell>
                  <Button size="sm" variant="link" className="rd-ebom-name"
                    onClick={event => { event.stopPropagation(); openPart(); }}>
                    {part?.name || row.sap}
                  </Button>
                </TableCell>
                {visible('spec') && <TableCell>
                  {part?.category || sapType?.label || '—'}
                  {sapType && part?.category && <span> · {sapType.label}</span>}
                  <div className="text-xs text-muted-foreground">{part?.spec}</div>
                </TableCell>}
                {visible('qty') && <TableCell>{row.qty}</TableCell>}
                {visible('unit') && <TableCell>{row.unit}</TableCell>}
                {visible('rev') && <TableCell>{part?.rev || '—'}</TableCell>}
                {visible('status') && <TableCell>
                  <StatusPill tone={part?.lifecycle === '已停用' ? 'danger' : 'quiet'}>
                    {part?.lockLabel || part?.lifecycle || '未知'}
                  </StatusPill>
                </TableCell>}
                {visible('plant') && <TableCell>{plantOrTool}</TableCell>}
                {visible('diff') && <TableCell>
                  {row.diff === 'same' ? part?.sapSyncStatus || '—' : <>
                    <StatusPill tone={row.diff === 'del' ? 'danger' : 'warn'}>{changes[row.diff]}</StatusPill>
                    <div className="text-xs text-muted-foreground">{row.diffTxt}</div>
                  </>}
                </TableCell>}
              </TableRow>
            );
          })
        )}
      </TableBody>
    </Table>
  );
}

export interface PlmPartsMasterTableProps {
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
  const canEditPartMaster = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  const display = useVisibleColumns({ productType: 'SAP 类型', unit: '基本单位', plants: '工厂代码', sapSyncStatus: 'SAP 同步状态' });
  const selectPart = (part: PlmPart) => onSelectPart(part, { hasSubBom: Boolean(part.hasBom) });
  const columns: WorkbenchColumn<PlmPart>[] = [
    { key: 'sap', header: 'SAP 料号', cell: p => <span className="plm-code">{p.sap}</span> },
    { key: 'name', header: '物料名称', cell: p => <>
      <button type="button" className="plm-part-name rd-row-link" title={p.name}
        onClick={event => { event.stopPropagation(); selectPart(p); }}>
        {p.name}
      </button>
      {p.spec && p.spec !== p.name && <small className="plm-muted" title={p.spec}>{p.spec}</small>}
    </> },
    { key: 'productType', header: 'SAP 类型', cell: p => {
      const type = getSapTypeMeta(p.productType, typeLabels?.[p.productType?.toUpperCase() ?? '']);
      return type ? <span className={type.className}>{type.label}</span> : <span className="plm-tool">{p.tool}</span>;
    } },
    { key: 'unit', header: '基本单位', cell: p => <span className="plm-qty">{p.baseUnit || p.unit || '—'}</span> },
    { key: 'plants', header: '工厂代码', cell: p => <span className="plm-code">{p.plants?.join(', ') || '—'}</span> },
    { key: 'sapSyncStatus', header: 'SAP 同步状态', cell: p => <StatusPill tone={/失败|异常/.test(p.sapSyncStatus ?? '') ? 'danger' : 'quiet'}>{p.sapSyncStatus || '—'}</StatusPill> },
    { key: 'actions', header: '操作', cell: p => (
      <div className="rd-inline-actions">
        {p.hasBom && <Button size="sm" variant="outline" data-plm-jump-bom={p.sap}
          title={`展开 ${p.sap} 的多级 EBOM`} onClick={event => {
            event.stopPropagation();
            onJumpToBom({ productId: p.sap, plant: p.plants?.[0], label: p.name });
          }}>有 BOM ↗</Button>}
        {onOpenPartDetail && <Button size="sm" variant="outline" aria-label={`进入详情页 ${p.sap}`}
          onClick={event => { event.stopPropagation(); onOpenPartDetail(p.sap); }}>详情 ↗</Button>}
        {!p.hasBom && !onOpenPartDetail && '—'}
      </div>
    ) },
  ];

  return (
    <>
      <div data-plm-parts-enrich-toolbar="true">
        <WorkbenchDataTableToolbar
          search={onSearchChange && {
            id: 'plmPartsSearch', 'aria-label': '搜索物料主数据', placeholder: '搜索 SAP 料号 / 名称 / 规格…',
            value: searchQuery, onChange: event => onSearchChange(event.target.value),
          }}
          filters={filters}
          actions={<>
            {display.toggle}
            {canEditPartMaster && (
              <button type="button" className="cs-btn cs-btn--secondary plm-btn-sm"
                data-plm-open-bulk-enrich="true" onClick={() => setBulkImportOpen(true)}>
                批量富化导入
              </button>
            )}
            {actions}
          </>}
        />
      </div>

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

      <PlmServerTable<PlmPart>
        name="parts" label="物料主数据" rows={partItems} rowKey={p => p.sap}
        loading={partsLoading} empty={partsLoading ? '正在检索物料主数据…' : '未找到匹配物料'}
        selected={p => selectedSap === p.sap}
        onSelect={selectPart}
        columns={columns.filter(c => display.visible(c.key))}
      />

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
