import React, { useMemo } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  parseAndNormalizeRefDes,
  type DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import {
  DRAFT_EBOM_TOKENS,
  ICON_BTN_STYLE,
  INPUT_STYLE,
  NEUTRAL_BORDER,
  TD_STYLE,
  TH_STYLE,
} from './styles';

export interface DraftEbomTreeTableProps {
  nodes: DraftBomTreeNode[];
  collapsedIds: Set<number>;
  isFrozen: boolean;
  busy: boolean;
  editingRowId: number | null;
  editQty: string;
  editRefDes: string;
  onToggleCollapse: (rowId: number) => void;
  onStartEdit: (node: DraftBomTreeNode) => void;
  onChangeEditQty: (value: string) => void;
  onChangeEditRefDes: (value: string) => void;
  onCommitEdit: (node: DraftBomTreeNode) => void;
  onCancelEdit: () => void;
  onAddChild: (parentRowId: number) => void;
  onMoveSibling: (node: DraftBomTreeNode, direction: -1 | 1) => void;
  onDeleteRow: (node: DraftBomTreeNode) => void;
}

export function DraftEbomTreeTable({
  nodes,
  collapsedIds,
  isFrozen,
  busy,
  editingRowId,
  editQty,
  editRefDes,
  onToggleCollapse,
  onStartEdit,
  onChangeEditQty,
  onChangeEditRefDes,
  onCommitEdit,
  onCancelEdit,
  onAddChild,
  onMoveSibling,
  onDeleteRow,
}: DraftEbomTreeTableProps) {
  const editPreviewRef = useMemo(() => {
    if (editingRowId === null) return null;
    const q = Number(editQty);
    return parseAndNormalizeRefDes(editRefDes, Number.isFinite(q) ? q : undefined);
  }, [editingRowId, editQty, editRefDes]);

  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={TH_STYLE}>层级 / 序号</th>
            <th style={TH_STYLE}>SAP 料号 / 临时编码</th>
            <th style={TH_STYLE}>物料名称与规格</th>
            <th style={TH_STYLE}>分类</th>
            <th style={TH_STYLE}>用量</th>
            <th style={TH_STYLE}>电路位号 (RefDes)</th>
            <th style={{ ...TH_STYLE, textAlign: 'right' }}>操作</th>
          </tr>
        </thead>
        <tbody>
          {nodes.length === 0 ? (
            <tr>
              <td
                colSpan={7}
                style={{ ...TD_STYLE, textAlign: 'center', padding: 28, color: DRAFT_EBOM_TOKENS.textSecondary }}
              >
                当前草稿 BOM 尚无明细行，可点击上方「新增物料行」或「导入 CAD/ECAD CSV 落库」
              </td>
            </tr>
          ) : (
            nodes.map((node) => {
              const hasChildren = node.children.length > 0;
              const isCollapsed = collapsedIds.has(node.id);
              const isEditing = editingRowId === node.id;

              return (
                <tr key={node.id} data-draft-row-id={node.id}>
                  <td style={TD_STYLE}>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        paddingLeft: node.depth * 18,
                        fontFamily: 'monospace',
                        fontSize: 12,
                      }}
                    >
                      {hasChildren ? (
                        <button
                          type="button"
                          aria-label={isCollapsed ? '展开子项' : '折叠子项'}
                          onClick={() => onToggleCollapse(node.id)}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            padding: 2,
                            cursor: 'pointer',
                            color: DRAFT_EBOM_TOKENS.textSecondary,
                          }}
                        >
                          {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                        </button>
                      ) : (
                        <span style={{ width: 18, display: 'inline-block' }} />
                      )}
                      <span>{node.itemNo}</span>
                    </div>
                  </td>

                  <td style={TD_STYLE}>
                    {node.sapCode ? (
                      <span style={{ fontFamily: 'monospace', fontSize: 12 }}>{node.sapCode}</span>
                    ) : (
                      <span
                        data-unregistered-sap="true"
                        title="尚未建立正式 SAP 料号"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}
                      >
                        <span
                          aria-hidden="true"
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 999,
                            background: DRAFT_EBOM_TOKENS.amber,
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ fontFamily: 'monospace' }}>
                          {node.tempPartCode || '未建 SAP 料号'}
                        </span>
                      </span>
                    )}
                  </td>

                  <td style={TD_STYLE}>
                    <div style={{ fontWeight: 500 }}>{node.partName}</div>
                    {node.spec ? (
                      <div style={{ fontSize: 11, color: DRAFT_EBOM_TOKENS.textSecondary }}>
                        {node.spec}
                      </div>
                    ) : null}
                  </td>

                  <td style={TD_STYLE}>
                    <span
                      style={{
                        padding: '2px 7px',
                        border: NEUTRAL_BORDER,
                        borderRadius: 999,
                        fontSize: 11,
                        color: DRAFT_EBOM_TOKENS.textSecondary,
                      }}
                    >
                      {node.category}
                    </span>
                  </td>

                  <td style={{ ...TD_STYLE, fontVariantNumeric: 'tabular-nums' }}>
                    {isEditing ? (
                      <input
                        aria-label="编辑用量"
                        type="number"
                        step="any"
                        value={editQty}
                        onChange={(e) => onChangeEditQty(e.target.value)}
                        style={{ ...INPUT_STYLE, width: 78, height: 28 }}
                      />
                    ) : (
                      <span>
                        {node.qty} {node.unit}
                      </span>
                    )}
                  </td>

                  <td style={TD_STYLE}>
                    {isEditing ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <input
                          aria-label="编辑电路位号"
                          value={editRefDes}
                          onChange={(e) => onChangeEditRefDes(e.target.value)}
                          placeholder="R1,R2,C10-C15"
                          style={{
                            ...INPUT_STYLE,
                            width: 170,
                            height: 28,
                            fontFamily: 'monospace',
                            fontSize: 12,
                          }}
                        />
                        {editPreviewRef?.warning ? (
                          <span style={{ fontSize: 11, color: DRAFT_EBOM_TOKENS.amber }}>
                            {editPreviewRef.warning}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <div>
                        <span style={{ fontFamily: 'monospace', fontSize: 12 }}>
                          {node.refDes || '-'}
                        </span>
                        {node.refDesWarning ? (
                          <div
                            data-refdes-warning="true"
                            style={{ fontSize: 11, color: DRAFT_EBOM_TOKENS.amber }}
                          >
                            {node.refDesWarning}
                          </div>
                        ) : null}
                      </div>
                    )}
                  </td>

                  <td style={{ ...TD_STYLE, textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            aria-label="保存行内编辑"
                            data-action="save-inline-row"
                            style={{ ...ICON_BTN_STYLE, color: DRAFT_EBOM_TOKENS.success }}
                            onClick={() => onCommitEdit(node)}
                            disabled={busy}
                          >
                            <Check size={13} />
                          </button>
                          <button
                            type="button"
                            aria-label="取消行内编辑"
                            style={ICON_BTN_STYLE}
                            onClick={onCancelEdit}
                          >
                            <X size={13} />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-label="行内编辑用量与位号"
                            data-action="edit-inline-row"
                            style={ICON_BTN_STYLE}
                            disabled={isFrozen || busy}
                            onClick={() => onStartEdit(node)}
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label="新增子级物料"
                            style={ICON_BTN_STYLE}
                            disabled={isFrozen || busy}
                            onClick={() => onAddChild(node.id)}
                          >
                            <Plus size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label="上移"
                            style={ICON_BTN_STYLE}
                            disabled={isFrozen || busy}
                            onClick={() => onMoveSibling(node, -1)}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label="下移"
                            style={ICON_BTN_STYLE}
                            disabled={isFrozen || busy}
                            onClick={() => onMoveSibling(node, 1)}
                          >
                            <ArrowDown size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label="删除行"
                            style={ICON_BTN_STYLE}
                            disabled={isFrozen || busy}
                            onClick={() => onDeleteRow(node)}
                          >
                            <Trash2 size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
