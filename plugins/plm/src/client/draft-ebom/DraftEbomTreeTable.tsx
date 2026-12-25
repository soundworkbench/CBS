import {
  CollectionView,
  type HierarchyTreeColumn,
  type HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import { Button, ConfirmDangerDialog, Input, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  DRAFT_BOM_STATUS_LABELS,
  parseAndNormalizeRefDes,
  type DraftBomStatus,
  type DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';

export interface DraftEbomTreeTableProps {
  nodes: DraftBomTreeNode[];
  version: string;
  status: DraftBomStatus;
  isFrozen: boolean;
  busy: boolean;
  canEdit?: boolean;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  editingRowId: number | null;
  editQty: string;
  editRefDes: string;
  onStartEdit: (node: DraftBomTreeNode) => void;
  onChangeEditQty: (value: string) => void;
  onChangeEditRefDes: (value: string) => void;
  onCommitEdit: (node: DraftBomTreeNode) => void;
  onCancelEdit: () => void;
  onAddChild: (parentRowId: number) => void;
  onMoveSibling: (node: DraftBomTreeNode, direction: -1 | 1) => void;
  onDeleteRow: (node: DraftBomTreeNode, cascade?: boolean) => void | Promise<void>;
}

function getRowInstanceId(node: DraftBomTreeNode): string {
  return String(node.id);
}

function getDraftNodeSearchText(node: DraftBomTreeNode): string {
  return [node.sapCode, node.tempPartCode, node.partName, node.spec, node.refDes]
    .filter(Boolean)
    .join(' ');
}

function flattenDraftNodes(items: readonly DraftBomTreeNode[]): DraftBomTreeNode[] {
  const flat: DraftBomTreeNode[] = [];
  const visit = (list: readonly DraftBomTreeNode[]) => {
    for (const node of list) {
      flat.push(node);
      if (node.children.length > 0) visit(node.children);
    }
  };
  visit(items);
  return flat;
}

function countSubtreeRows(node: DraftBomTreeNode): number {
  let total = 1;
  for (const child of node.children) total += countSubtreeRows(child);
  return total;
}

function draftStatusTone(status: DraftBomStatus): 'ok' | 'info' | 'quiet' {
  if (status === 'promoted_to_sap') return 'ok';
  if (status === 'frozen') return 'info';
  return 'quiet';
}

function buildHierarchyNodes(
  items: readonly DraftBomTreeNode[],
  term: string,
): HierarchyTreeNode<DraftBomTreeNode>[] {
  return items.map((node) => {
    const children = node.children.length > 0 ? buildHierarchyNodes(node.children, term) : undefined;
    const isMatch = term ? getDraftNodeSearchText(node).toLowerCase().includes(term) : false;
    return {
      id: getRowInstanceId(node),
      title: node.partName,
      subtitle: (
        <span
          data-draft-row-id={node.id}
          data-plm-bom-match={isMatch ? 'true' : undefined}
          style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
          title={node.itemNo}
        >
          {node.itemNo}
        </span>
      ),
      data: node,
      ...(children && children.length > 0 ? { children } : {}),
    };
  });
}

export function DraftEbomTreeTable({
  nodes,
  version,
  status,
  isFrozen,
  busy,
  canEdit = true,
  loading = false,
  error = null,
  onRetry,
  editingRowId,
  editQty,
  editRefDes,
  onStartEdit,
  onChangeEditQty,
  onChangeEditRefDes,
  onCommitEdit,
  onCancelEdit,
  onAddChild,
  onMoveSibling,
  onDeleteRow,
}: DraftEbomTreeTableProps) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  const hasError = Boolean(error && error.trim());
  const readOnly = isFrozen || busy || !canEdit || loading || hasError;

  const editPreviewRef = useMemo(() => {
    if (editingRowId === null) return null;
    const q = Number(editQty);
    return parseAndNormalizeRefDes(editRefDes, Number.isFinite(q) ? q : undefined);
  }, [editingRowId, editQty, editRefDes]);

  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingDeleteRow, setPendingDeleteRow] = useState<DraftBomTreeNode | null>(null);
  const deleteInFlightRef = useRef(false);
  const term = query.trim().toLowerCase();

  const flatNodes = useMemo(() => flattenDraftNodes(nodes), [nodes]);
  const effectiveSelectedId = useMemo(
    () => (selectedId && flatNodes.some((node) => getRowInstanceId(node) === selectedId) ? selectedId : null),
    [flatNodes, selectedId],
  );

  const levelCount = useMemo(() => {
    let maxDepth = -1;
    for (const cur of flatNodes) {
      if (cur.depth > maxDepth) maxDepth = cur.depth;
    }
    return maxDepth + 1;
  }, [flatNodes]);

  const hierarchyNodes = useMemo(() => buildHierarchyNodes(nodes, term), [nodes, term]);

  const columns = useMemo<HierarchyTreeColumn<DraftBomTreeNode>[]>(
    () => [
      {
        key: 'sapCode',
        label: 'SAP 料号 / 临时编码',
        render: (node) =>
          node.sapCode ? (
            <span
              style={{
                display: 'inline-block',
                maxWidth: 200,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                fontVariantNumeric: 'tabular-nums',
              }}
              title={node.sapCode}
            >
              {node.sapCode}
            </span>
          ) : (
            <span data-unregistered-sap="true" className="rd-col-nowrap">
              <StatusPill tone="warn" title="尚未建立正式 SAP 料号">
                {node.tempPartCode || '未建 SAP 料号'}
              </StatusPill>
            </span>
          ),
      },
      {
        key: 'categorySpec',
        label: '类别与规格',
        render: (node) => (
          <div>
            <div
              style={{
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                maxWidth: 240,
              }}
              title={node.category}
            >
              {node.category}
            </div>
            {node.spec ? (
              <div
                style={{
                  color: 'var(--muted-foreground)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  maxWidth: 240,
                }}
                title={node.spec}
              >
                {node.spec}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        key: 'qty',
        label: '单机用量',
        align: 'right',
        render: (node) =>
          editingRowId === node.id ? (
            <Input
              aria-label="编辑用量"
              type="number"
              step="any"
              value={editQty}
              onChange={(e) => onChangeEditQty(e.target.value)}
              className="w-20 text-right"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            />
          ) : (
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{node.qty}</span>
          ),
      },
      {
        key: 'unit',
        label: '单位',
        render: (node) => node.unit,
      },
      {
        key: 'version',
        label: '版本',
        render: () => version,
      },
      {
        key: 'status',
        label: '受控状态',
        render: () => <StatusPill tone={draftStatusTone(status)}>{DRAFT_BOM_STATUS_LABELS[status]}</StatusPill>,
      },
      {
        key: 'refDes',
        label: '电路位号 (RefDes)',
        render: (node) =>
          editingRowId === node.id ? (
            <>
              <Input
                aria-label="编辑电路位号"
                value={editRefDes}
                onChange={(e) => onChangeEditRefDes(e.target.value)}
                placeholder="R1,R2,C10-C15"
                className="w-44 font-mono"
              />
              {editPreviewRef?.warning && (
                <span className="text-destructive">{editPreviewRef.warning}</span>
              )}
            </>
          ) : (
            <>
              {node.refDes ? (
                <span
                  style={{
                    display: 'inline-block',
                    maxWidth: 200,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                  title={node.refDes}
                >
                  {node.refDes}
                </span>
              ) : (
                <span style={{ color: 'var(--muted-foreground)' }}>—</span>
              )}
              {node.refDesWarning && (
                <div data-refdes-warning="true" className="text-destructive">
                  {node.refDesWarning}
                </div>
              )}
            </>
          ),
      },
      {
        key: 'actions',
        label: '操作',
        render: (node) => {
          const isEditing = editingRowId === node.id;
          return (
            <div className="inline-flex">
              {isEditing ? (
                <>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="保存行内编辑"
                    data-action="save-inline-row"
                    onClick={() => onCommitEdit(node)}
                    disabled={readOnly}
                  >
                    <Check size={13} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="取消行内编辑"
                    onClick={onCancelEdit}
                  >
                    <X size={13} />
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="行内编辑用量与位号"
                    data-action="edit-inline-row"
                    disabled={readOnly}
                    onClick={() => onStartEdit(node)}
                  >
                    <Pencil size={12} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="新增子级物料"
                    disabled={readOnly}
                    onClick={() => onAddChild(node.id)}
                  >
                    <Plus size={12} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="上移"
                    disabled={readOnly}
                    onClick={() => onMoveSibling(node, -1)}
                  >
                    <ArrowUp size={12} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="下移"
                    disabled={readOnly}
                    onClick={() => onMoveSibling(node, 1)}
                  >
                    <ArrowDown size={12} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="删除行"
                    disabled={readOnly}
                    onClick={() => setPendingDeleteRow(node)}
                  >
                    <Trash2 size={12} />
                  </Button>
                </>
              )}
            </div>
          );
        },
      },
    ],
    [
      editPreviewRef,
      editQty,
      editRefDes,
      editingRowId,
      onAddChild,
      onCancelEdit,
      onChangeEditQty,
      onChangeEditRefDes,
      onCommitEdit,
      onMoveSibling,
      onStartEdit,
      readOnly,
      status,
      version,
    ],
  );

  const pendingDeleteCount = pendingDeleteRow ? countSubtreeRows(pendingDeleteRow) : 0;
  const pendingDeleteIsCascade = Boolean(pendingDeleteRow && pendingDeleteRow.children.length > 0);

  const handleConfirmDelete = async () => {
    if (!pendingDeleteRow || readOnly || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    const targetNode = pendingDeleteRow;
    const cascade = targetNode.children.length > 0;
    try {
      await onDeleteRow(targetNode, cascade);
    } finally {
      deleteInFlightRef.current = false;
      setPendingDeleteRow(null);
    }
  };

  const handleDelegatedRowClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'button, a, input, select, textarea, label, [role="button"], [role="columnheader"], .ag-header, [data-slot="grid-tree-toolbar"]',
      )
    ) {
      return;
    }
    const rowId = target.closest<HTMLElement>('[role="row"][row-id]')?.getAttribute('row-id');
    if (!rowId) return;
    if (flatNodes.some((node) => getRowInstanceId(node) === rowId)) {
      setSelectedId(rowId);
    }
  };

  return (
    <div
      data-draft-ebom-tree-container="true"
      style={{ padding: '8px 12px' }}
      onClick={handleDelegatedRowClick}
    >
      <CollectionView<DraftBomTreeNode>
        label="草稿 EBOM 树表"
        items={flatNodes}
        getItemId={getRowInstanceId}
        modes={['tree']}
        defaultDisplayMode="tree"
        tableEngine="grid"
        gridHeight="max(420px, calc(100vh - 320px))"
        density="compact"
        searchable
        searchPlaceholder="搜索料号或名称"
        search={query}
        onSearchChange={setQuery}
        getSearchText={getDraftNodeSearchText}
        activeId={effectiveSelectedId}
        onActiveIdChange={setSelectedId}
        loading={loading}
        loadingMessage="正在加载草稿 BOM 明细..."
        error={error}
        onRetry={onRetry}
        emptyTitle="当前草稿 BOM 尚无明细行"
        emptyDescription="可点击上方「新增物料行」或「导入 CAD/ECAD CSV 落库」"
        actions={<span className="text-xs text-muted-foreground">{levelCount} 层</span>}
        tree={{
          'aria-label': '草稿 EBOM 树表',
          firstColumnLabel: '物料名称 / 序号',
          nodes: hierarchyNodes,
          columns,
          density: 'compact',
          stickyFirstColumn: true,
          showCounts: true,
          showModeToggle: true,
          defaultExpandedLevel: Infinity,
        }}
      />

      <ConfirmDangerDialog
        open={Boolean(pendingDeleteRow && !isFrozen && canEdit && !loading && !hasError)}
        onOpenChange={(open) => {
          if (!open && !busy) setPendingDeleteRow(null);
        }}
        loading={busy}
        title={
          pendingDeleteRow
            ? pendingDeleteIsCascade
              ? `确认级联删除物料行「${pendingDeleteRow.itemNo} ${pendingDeleteRow.partName}」？`
              : `确认删除物料行「${pendingDeleteRow.itemNo} ${pendingDeleteRow.partName}」？`
            : '确认删除物料行？'
        }
        impactSummary={
          pendingDeleteRow
            ? pendingDeleteIsCascade
              ? `行 ${pendingDeleteRow.itemNo}（${pendingDeleteRow.partName}）包含 ${pendingDeleteRow.children.length} 条直接子项，将级联删除整棵子树共 ${pendingDeleteCount} 条草稿 BOM 物料行。`
              : `将删除 1 条草稿 BOM 物料行（${pendingDeleteRow.itemNo} · ${pendingDeleteRow.partName}），删除后无法直接恢复。`
            : ''
        }
        impactCount={pendingDeleteCount}
        confirmLabel={pendingDeleteIsCascade ? '确认级联删除' : '确认删除'}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
