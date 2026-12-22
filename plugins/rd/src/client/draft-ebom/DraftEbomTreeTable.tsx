import {
  HierarchyTreeTable,
  type HierarchyTreeColumn,
  type HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import { Badge, Button, ConfirmDangerDialog, Input } from '@soundworkbench/workbench-kit/patterns';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  DRAFT_BOM_STATUS_LABELS,
  parseAndNormalizeRefDes,
  type DraftBomStatus,
  type DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { DRAFT_EBOM_TOKENS, NEUTRAL_BORDER } from './styles';

export interface DraftEbomTreeTableProps {
  nodes: DraftBomTreeNode[];
  version: string;
  status: DraftBomStatus;
  isFrozen: boolean;
  busy: boolean;
  canEdit?: boolean;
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

function countSubtreeRows(node: DraftBomTreeNode): number {
  let total = 1;
  for (const child of node.children) total += countSubtreeRows(child);
  return total;
}

interface DraftEbomTreeRowData {
  node: DraftBomTreeNode;
  match?: boolean;
}

function buildHierarchyNodes(
  items: readonly DraftBomTreeNode[],
  term: string,
): HierarchyTreeNode<DraftEbomTreeRowData>[] {
  const result: HierarchyTreeNode<DraftEbomTreeRowData>[] = [];
  for (const node of items) {
    const children = node.children.length > 0 ? buildHierarchyNodes(node.children, term) : undefined;
    const isMatch = term
      ? [node.sapCode, node.tempPartCode, node.partName, node.spec, node.refDes].some((field) =>
          field?.toLowerCase().includes(term),
        )
      : false;
    if (term && !isMatch && (!children || children.length === 0)) {
      continue;
    }
    result.push({
      id: String(node.id),
      title: node.partName,
      subtitle: (
        <span
          data-draft-row-id={node.id}
          data-plm-bom-match={isMatch ? 'true' : undefined}
          className="font-mono text-xs"
        >
          {node.itemNo}
        </span>
      ),
      data: { node, match: isMatch || undefined },
      ...(children && children.length > 0 ? { children } : {}),
    });
  }
  return result;
}

export function DraftEbomTreeTable({
  nodes,
  version,
  status,
  isFrozen,
  busy,
  canEdit = true,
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

  const readOnly = isFrozen || busy || !canEdit;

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

  const levelCount = useMemo(() => {
    let maxDepth = -1;
    const stack = [...nodes];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur.depth > maxDepth) maxDepth = cur.depth;
      for (const child of cur.children) stack.push(child);
    }
    return maxDepth + 1;
  }, [nodes]);

  const hierarchyNodes = useMemo(() => buildHierarchyNodes(nodes, term), [nodes, term]);

  const columns = useMemo<HierarchyTreeColumn<DraftEbomTreeRowData>[]>(
    () => [
      {
        key: 'sapCode',
        label: 'SAP 料号 / 临时编码',
        render: ({ node }) => (
          <span className="font-mono text-xs">
            {node.sapCode || (
              <Badge variant="outline" data-unregistered-sap="true" title="尚未建立正式 SAP 料号">
                {node.tempPartCode || '未建 SAP 料号'}
              </Badge>
            )}
          </span>
        ),
      },
      {
        key: 'categorySpec',
        label: '类别与规格',
        render: ({ node }) => (
          <div>
            <div>{node.category}</div>
            {node.spec ? <div className="text-xs text-muted-foreground">{node.spec}</div> : null}
          </div>
        ),
      },
      {
        key: 'qty',
        label: '单机用量',
        align: 'right',
        render: ({ node }) =>
          editingRowId === node.id ? (
            <Input
              aria-label="编辑用量"
              type="number"
              step="any"
              value={editQty}
              onChange={(e) => onChangeEditQty(e.target.value)}
              className="w-20"
            />
          ) : (
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{node.qty}</span>
          ),
      },
      {
        key: 'unit',
        label: '单位',
        render: ({ node }) => node.unit,
      },
      {
        key: 'version',
        label: '版本',
        render: () => version,
      },
      {
        key: 'status',
        label: '受控状态',
        render: () => <Badge>{DRAFT_BOM_STATUS_LABELS[status]}</Badge>,
      },
      {
        key: 'refDes',
        label: '电路位号 (RefDes)',
        render: ({ node }) =>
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
                <span className="text-xs text-destructive">{editPreviewRef.warning}</span>
              )}
            </>
          ) : (
            <>
              <span className="font-mono text-xs">{node.refDes || '—'}</span>
              {node.refDesWarning && (
                <div data-refdes-warning="true" className="text-xs text-destructive">
                  {node.refDesWarning}
                </div>
              )}
            </>
          ),
      },
      {
        key: 'actions',
        label: '操作',
        render: ({ node }) => {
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

  return (
    <div data-draft-ebom-tree-container="true">
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '8px 12px',
          borderBottom: NEUTRAL_BORDER,
        }}
      >
        <Input
          type="search"
          aria-label="筛选草稿 EBOM 节点"
          placeholder="搜索料号或名称"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ maxWidth: 280 }}
        />
        <span className="text-xs text-muted-foreground">{levelCount} 层</span>
      </div>

      {!hierarchyNodes.length ? (
        <div
          style={{
            padding: '28px 16px',
            textAlign: 'center',
            color: DRAFT_EBOM_TOKENS.textSecondary,
            fontSize: 13,
          }}
        >
          {term
            ? '当前筛选条件下无匹配 EBOM 物料'
            : '当前草稿 BOM 尚无明细行，可点击上方「新增物料行」或「导入 CAD/ECAD CSV 落库」'}
        </div>
      ) : (
        <HierarchyTreeTable
          key={term ? 'filtered' : 'browse'}
          aria-label="草稿 EBOM 树表"
          firstColumnLabel="物料名称 / 序号"
          nodes={hierarchyNodes}
          columns={columns}
          density="compact"
          showCounts
          showModeToggle
          defaultExpandedLevel={Infinity}
          selectedId={selectedId}
          onSelect={(node) => setSelectedId(node.id)}
        />
      )}

      <ConfirmDangerDialog
        open={Boolean(pendingDeleteRow && !isFrozen && canEdit)}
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
