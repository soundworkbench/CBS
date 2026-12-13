import React, { useState } from 'react';
import type { PlmBomEnrichedRow, PlmPart } from '../../shared/plm/index.js';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master/index.js';
import { useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { getSapTypeMeta, type ClientPlmBomSelection } from './plmClientTypes.js';
import { formatCount } from './PlmBomPicker.js';
import { deferPanel } from '../deferPanel';

const PartBulkImportModal = deferPanel(() => import('../part-master/index.js').then(m => m.PartBulkImportModal));

function renderDiffPill(row: PlmBomEnrichedRow) {
  if (row.diff === 'add') {
    return (
      <>
        <span className="plm-diff-pill plm-diff-pill--add">+ 新增</span>
        {row.diffTxt && <span className="plm-diff-note">{row.diffTxt}</span>}
      </>
    );
  }
  if (row.diff === 'mod') {
    return (
      <>
        <span className="plm-diff-pill plm-diff-pill--mod">~ 升版</span>
        {row.diffTxt && <span className="plm-diff-note">{row.diffTxt}</span>}
      </>
    );
  }
  if (row.diff === 'del') {
    return (
      <>
        <span className="plm-diff-pill plm-diff-pill--del">- 移除</span>
        {row.diffTxt && <span className="plm-diff-note">{row.diffTxt}</span>}
      </>
    );
  }
  return <span className="plm-muted">{row.part?.sapSyncStatus ?? '已同步 SAP'}</span>;
}

/**
 * Clean EBOM Grid presentation seam — isolates table rendering from PlmBomTree state/filter orchestration
 * so AG Grid Community can be swapped in behind this exact props contract.
 */
export interface PlmEbomGridTableProps {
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
  if (bomError) {
    return (
      <div className="cs-alert cs-alert--danger" role="alert">
        无法加载 {bomTitle}：{bomError}
        <button type="button" className="cs-btn cs-btn--secondary" onClick={onRetryBom}>重试</button>
      </div>
    );
  }
  if (bomLoading || (loading && rawRowCount === 0)) {
    return <div className="plm-empty" role="status">正在加载 {bomTitle || '多级 EBOM 结构树'}…</div>;
  }

  return (
    <div className="cs-table-wrap">
      <table className="cs-table" data-plm-table="ebom">
        <thead>
          <tr>
            <th>EBOM 层级与物料名称</th>
            <th>SAP 料号</th>
            <th>类型 / 版本</th>
            <th>用量</th>
            <th>工厂 / 工具</th>
            <th>红线差异 / SAP 状态</th>
          </tr>
        </thead>
        <tbody>
          {visibleRows.length === 0 ? (
            <tr>
              <td colSpan={6} className="plm-empty">
                {!hasActiveBom && rawRowCount === 0
                  ? '暂无可展开的 SAP EBOM 数据，请先同步 SAP 主数据或点击上方「导入 CAD BOM」'
                  : '当前筛选条件下无匹配 EBOM 物料'}
              </td>
            </tr>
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
                <tr
                  key={rowKey}
                  className={`is-click ${isSelected ? 'plm-row-selected' : ''}`}
                  data-plm-bom-row={row.sap}
                  data-plm-diff={row.diff}
                  data-plm-bom-match={match}
                  style={match ? { background: 'var(--cs-selected)' } : undefined}
                  onClick={openPart}
                >
                  <td>
                    <div className="plm-tree-cell">
                      <span
                        className="plm-indent"
                        style={{ width: `${Math.min(row.lvl, 7) * 18}px` }}
                      />
                      {row.hasChildren && canToggleTreeNodes ? (
                        <button
                          type="button"
                          className={`plm-toggle ${isCollapsed ? 'is-collapsed' : ''}`}
                          data-plm-tree-toggle={row.sap}
                          aria-label={isCollapsed ? '展开子级' : '收起子级'}
                          aria-expanded={!isCollapsed}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleNode(rowKey);
                          }}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            width="12"
                            height="12"
                          >
                            <path d="M6 9l6 6 6-6" />
                          </svg>
                        </button>
                      ) : (
                        <span className="plm-leaf-pad" />
                      )}
                      <span className="plm-lvl-chip">L{row.lvl}</span>
                      <button
                        type="button"
                        className="plm-part-name"
                        style={{ background: 'transparent', border: 0, padding: 0, textAlign: 'inherit', cursor: 'pointer' }}
                        title={part?.name ?? row.sap}
                        onClick={(event) => { event.stopPropagation(); openPart(); }}
                      >
                        {part?.name ?? row.sap}
                      </button>
                    </div>
                  </td>
                  <td>
                    <span className="plm-code">{row.sap}</span>
                  </td>
                  <td>
                    {sapType ? (
                      <span className={sapType.className}>{sapType.code}</span>
                    ) : (
                      <span className="plm-rev">{part?.rev ?? '—'}</span>
                    )}
                  </td>
                  <td className="plm-qty">
                    {row.qty} {row.unit}
                  </td>
                  <td>
                    <span className="plm-tool">{plantOrTool}</span>
                  </td>
                  <td>{renderDiffPill(row)}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Clean Material Master Grid presentation seam — ready for AG Grid Community adoption.
 */
export interface PlmPartsMasterTableProps {
  partItems: PlmPart[];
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
  partItems,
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

  return (
    <>
      <div
        className="plm-bar"
        data-plm-parts-enrich-toolbar="true"
        style={{ paddingTop: 4, paddingBottom: 8 }}
      >
        <div className="plm-bar-left">
          <span className="plm-muted" style={{ fontSize: 12 }}>
            SAP 骨干字段只读同步 · PLM 工程主数据支持在线维护与批量富化
          </span>
        </div>
        {canEditPartMaster && (
          <div className="plm-bar-right">
            <button
              type="button"
              className="cs-btn cs-btn--secondary plm-btn-sm"
              data-plm-open-bulk-enrich="true"
              onClick={() => setBulkImportOpen(true)}
            >
              批量富化导入
            </button>
          </div>
        )}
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

      <div
        className="cs-table-wrap"
        style={{
          opacity: partsLoading && partItems.length > 0 ? 0.65 : 1,
          transition: 'opacity 140ms ease',
        }}
      >
        <table className="cs-table" data-plm-table="parts">
          <thead>
            <tr>
              <th>SAP 料号</th>
              <th>物料名称</th>
              <th>SAP 类型</th>
              <th>基本单位</th>
              <th>工厂代码</th>
              <th>BOM</th>
              <th>SAP 同步状态</th>
              {onOpenPartDetail && <th>详情</th>}
            </tr>
          </thead>
          <tbody>
            {partsLoading && partItems.length === 0 ? (
              <tr>
                <td colSpan={onOpenPartDetail ? 8 : 7} className="plm-empty">
                  正在检索物料主数据…
                </td>
              </tr>
            ) : partItems.length === 0 ? (
              <tr>
                <td colSpan={onOpenPartDetail ? 8 : 7} className="plm-empty">
                  未找到匹配物料
                </td>
              </tr>
            ) : (
              partItems.map((p) => {
                const isSelected = selectedSap === p.sap;
                const sapType = getSapTypeMeta(p.productType);
                const plantText = p.plants && p.plants.length > 0 ? p.plants.join(', ') : '—';
                return (
                  <tr
                    key={p.sap}
                    className={`is-click ${isSelected ? 'plm-row-selected' : ''}`}
                    data-plm-part-row={p.sap}
                    onClick={() => onSelectPart(p, { hasSubBom: Boolean(p.hasBom) })}
                  >
                    <td>
                      <span className="plm-code">{p.sap}</span>
                    </td>
                    <td>
                      <strong className="plm-part-name" title={p.name}>
                        {p.name}
                      </strong>
                      {p.spec && p.spec !== p.name && (
                        <small className="plm-muted" title={p.spec}>
                          {p.spec}
                        </small>
                      )}
                    </td>
                    <td>
                      {sapType ? (
                        <span className={sapType.className}>{sapType.code}</span>
                      ) : (
                        <span className="plm-tool">{p.tool}</span>
                      )}
                    </td>
                    <td className="plm-qty">{p.baseUnit || p.unit || '—'}</td>
                    <td>
                      <span className="plm-code">{plantText}</span>
                    </td>
                    <td>
                      {p.hasBom ? (
                        <button
                          type="button"
                          className="plm-bom-jump-btn"
                          data-plm-jump-bom={p.sap}
                          title={`展开 ${p.sap} 的多级 EBOM`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToBom({
                              productId: p.sap,
                              plant: p.plants?.[0],
                              label: p.name,
                            });
                          }}
                        >
                          有 BOM ↗
                        </button>
                      ) : (
                        <span className="plm-muted">—</span>
                      )}
                    </td>
                    <td className="plm-muted">{p.sapSyncStatus}</td>
                    {onOpenPartDetail && (
                      <td>
                        <button type="button" className="cs-btn cs-btn--secondary plm-btn-xs"
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpenPartDetail(p.sap);
                          }}
                        >
                          进入详情页 ↗
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="plm-pagination" data-plm-parts-pagination="true">
        <span>
          共 <strong>{formatCount(totalParts)}</strong> 条物料
          {totalParts > 0 && ` · 当前第 ${formatCount(pageStart)}–${formatCount(pageEnd)} 条`}
        </span>
        <div className="plm-pagination-controls">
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
