import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type {
  DraftBomCreateInput,
  DraftBomDetailResponse,
  DraftBomListResponse,
  DraftBomRowCreateInput,
  DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import { DraftEbomAddRowBar } from './DraftEbomAddRowBar';
import { DraftEbomCsvModal } from './DraftEbomCsvModal';
import { DraftEbomHeaderBar } from './DraftEbomHeaderBar';
import { DraftList } from './DraftEbomSidebar';
import { DraftEbomTreeTable } from './DraftEbomTreeTable';
import { useDraftEbomApi, type DraftEbomApiClient } from './draftEbomApi';
import { CARD_STYLE, DRAFT_EBOM_TOKENS, NEUTRAL_BORDER } from './styles';

export interface DraftEbomEditorViewProps {
  api?: DraftEbomApiClient;
  initialList?: DraftBomListResponse;
  initialDetail?: DraftBomDetailResponse | null;
  defaultProjectId?: string;
}

function flattenVisibleNodes(
  nodes: DraftBomTreeNode[],
  collapsedIds: Set<number>,
): DraftBomTreeNode[] {
  const out: DraftBomTreeNode[] = [];
  const walk = (list: DraftBomTreeNode[]) => {
    for (const node of list) {
      out.push(node);
      if (node.children.length > 0 && !collapsedIds.has(node.id)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

export function DraftEbomEditorView({
  api: injectedApi,
  initialList,
  initialDetail,
  defaultProjectId = '',
}: DraftEbomEditorViewProps) {
  const hookApi = useDraftEbomApi();
  const api = injectedApi ?? hookApi;

  const [listData, setListData] = useState<DraftBomListResponse | null>(initialList ?? null);
  const [selectedId, setSelectedId] = useState<number | null>(
    initialDetail?.bom.id ?? initialList?.items[0]?.id ?? null,
  );
  const [detail, setDetail] = useState<DraftBomDetailResponse | null>(initialDetail ?? null);
  const [loadingList, setLoadingList] = useState(!initialList);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());

  const [showAddRow, setShowAddRow] = useState(false);
  const [addParentRowId, setAddParentRowId] = useState<number | null>(null);
  const [editingRowId, setEditingRowId] = useState<number | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editRefDes, setEditRefDes] = useState('');

  const [showFreezeBar, setShowFreezeBar] = useState(false);
  const [freezeNote, setFreezeNote] = useState('');
  const [pendingDeleteRow, setPendingDeleteRow] = useState<DraftBomTreeNode | null>(null);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const detailReqSeqRef = useRef(0);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    try {
      const res = await api.listDraftBoms();
      setListData(res);
      setSelectedId((prev) => prev ?? res.items[0]?.id ?? null);
    } catch (err: any) {
      setErrorMsg(errorText(err, '加载 NPI 草稿 BOM 列表失败'));
    } finally {
      setLoadingList(false);
    }
  }, [api]);

  const loadDetail = useCallback(
    async (id: number) => {
      const reqSeq = ++detailReqSeqRef.current;
      setLoadingDetail(true);
      setErrorMsg(null);
      try {
        const res = await api.getDraftBomDetail(id);
        if (reqSeq !== detailReqSeqRef.current) return;
        setDetail(res);
      } catch (err: any) {
        if (reqSeq !== detailReqSeqRef.current) return;
        setErrorMsg(errorText(err, '加载草稿 BOM 明细失败'));
      } finally {
        if (reqSeq === detailReqSeqRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [api],
  );

  useEffect(() => {
    if (!initialList) void loadList();
  }, [initialList, loadList]);

  useEffect(() => {
    if (selectedId !== null && detail?.bom.id !== selectedId) {
      void loadDetail(selectedId);
    }
  }, [selectedId, detail?.bom.id, loadDetail]);

  const visibleNodes = useMemo(
    () => (detail ? flattenVisibleNodes(detail.tree, collapsedIds) : []),
    [detail, collapsedIds],
  );

  const isFrozen = detail ? detail.bom.status !== 'draft' : true;

  const refreshActive = async (bomId: number) => {
    await Promise.all([loadList(), loadDetail(bomId)]);
  };

  const handleCreateBom = async (input: DraftBomCreateInput) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await api.createDraftBom(input);
      setSelectedId(created.id);
      await refreshActive(created.id);
    } catch (err: any) {
      setErrorMsg(errorText(err, '新建草稿 BOM 失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddRow = async (input: DraftBomRowCreateInput) => {
    if (!detail || isFrozen) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.createDraftBomRow(detail.bom.id, {
        ...input,
        expectedLockVersion: detail.bom.lockVersion,
      });
      setShowAddRow(false);
      setAddParentRowId(null);
      await refreshActive(detail.bom.id);
    } catch (err: any) {
      setErrorMsg(errorText(err, '新增 BOM 行失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleCommitEdit = async (node: DraftBomTreeNode) => {
    if (!detail || isFrozen) return;
    const qtyNum = Number(editQty);
    if (!Number.isFinite(qtyNum) || qtyNum === 0) {
      setErrorMsg('用量必须为非零数值（支持正数或负用量副产品）');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.updateDraftBomRow(detail.bom.id, node.id, {
        qty: qtyNum,
        refDes: editRefDes.trim(),
        expectedLockVersion: detail.bom.lockVersion,
        expectedRowLockVersion: node.lockVersion,
      });
      setEditingRowId(null);
      await refreshActive(detail.bom.id);
    } catch (err: any) {
      setErrorMsg(errorText(err, '保存行内编辑失败'));
    } finally {
      setBusy(false);
    }
  };

  const executeDeleteRow = async (node: DraftBomTreeNode, cascade: boolean) => {
    if (!detail || isFrozen) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.deleteDraftBomRow(detail.bom.id, node.id, cascade, detail.bom.lockVersion);
      setPendingDeleteRow(null);
      await refreshActive(detail.bom.id);
    } catch (err: any) {
      setErrorMsg(errorText(err, '删除草稿行失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRow = async (node: DraftBomTreeNode) => {
    if (!detail || isFrozen) return;
    if (node.children.length > 0) {
      setPendingDeleteRow(node);
      return;
    }
    await executeDeleteRow(node, false);
  };

  const handleMoveSibling = async (node: DraftBomTreeNode, direction: -1 | 1) => {
    if (!detail || isFrozen) return;
    const siblings = detail.rows
      .filter((r) => r.parentRowId === node.parentRowId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    const idx = siblings.findIndex((s) => s.id === node.id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return;
    const nextOrder = [...siblings];
    const [moved] = nextOrder.splice(idx, 1);
    nextOrder.splice(swapIdx, 0, moved!);

    setBusy(true);
    setErrorMsg(null);
    try {
      await api.reorderDraftBomRows(detail.bom.id, {
        expectedLockVersion: detail.bom.lockVersion,
        items: nextOrder.map((r, i) => ({
          rowId: r.id,
          parentRowId: r.parentRowId,
          sortOrder: (i + 1) * 10,
        })),
      });
      await refreshActive(detail.bom.id);
    } catch (err: any) {
      setErrorMsg(errorText(err, '调整排序失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleFreeze = async () => {
    if (!detail || isFrozen) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.freezeDraftBom(detail.bom.id, {
        note: freezeNote.trim() || `${detail.bom.version} 阶段基线冻结`,
        expectedLockVersion: detail.bom.lockVersion,
      });
      setShowFreezeBar(false);
      setFreezeNote('');
      setEditingRowId(null);
      await refreshActive(detail.bom.id);
    } catch (err: any) {
      setErrorMsg(errorText(err, '冻结阶段基线失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-draft-ebom-editor="true"
      style={{
        display: 'grid',
        gridTemplateColumns: '280px minmax(0, 1fr)',
        gap: 16,
        color: DRAFT_EBOM_TOKENS.textPrimary,
        fontSize: 13,
      }}
    >
      <DraftList
        items={listData?.items ?? []}
        selectedId={selectedId}
        loading={loadingList}
        busy={busy}
        defaultProjectId={defaultProjectId}
        onSelect={(id) => {
          setSelectedId(id);
          setEditingRowId(null);
          setShowFreezeBar(false);
          setPendingDeleteRow(null);
        }}
        onCreateBom={handleCreateBom}
      />

      <section style={{ ...CARD_STYLE, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {errorMsg ? (
          <div
            role="alert"
            style={{
              padding: '10px 14px',
              borderBottom: NEUTRAL_BORDER,
              background: DRAFT_EBOM_TOKENS.dangerBg,
              color: DRAFT_EBOM_TOKENS.danger,
              fontSize: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: DRAFT_EBOM_TOKENS.danger }}
            >
              <X size={14} />
            </button>
          </div>
        ) : null}

        {!detail ? (
          <div style={{ padding: 36, textAlign: 'center', color: DRAFT_EBOM_TOKENS.textSecondary }}>
            {loadingDetail ? '正在加载草稿 BOM 明细...' : '请选择左侧草稿 BOM 或新建 NPI 研发草稿'}
          </div>
        ) : (
          <>
            <DraftEbomHeaderBar
              detail={detail}
              isFrozen={isFrozen}
              busy={busy}
              showFreezeBar={showFreezeBar}
              freezeNote={freezeNote}
              pendingDeleteRow={pendingDeleteRow}
              onToggleAddRow={() => {
                setAddParentRowId(null);
                setShowAddRow((v) => !v);
              }}
              onOpenCsvModal={() => setShowCsvModal(true)}
              onToggleFreezeBar={() => setShowFreezeBar((v) => !v)}
              onChangeFreezeNote={setFreezeNote}
              onConfirmFreeze={() => void handleFreeze()}
              onCancelPendingDelete={() => setPendingDeleteRow(null)}
              onConfirmCascadeDelete={(row) => void executeDeleteRow(row, true)}
            />

            {showAddRow && !isFrozen ? (
              <DraftEbomAddRowBar
                parentRowId={addParentRowId}
                busy={busy}
                onSubmit={handleAddRow}
                onCancel={() => setShowAddRow(false)}
              />
            ) : null}

            <DraftEbomTreeTable
              nodes={visibleNodes}
              collapsedIds={collapsedIds}
              isFrozen={isFrozen}
              busy={busy}
              editingRowId={editingRowId}
              editQty={editQty}
              editRefDes={editRefDes}
              onToggleCollapse={(rowId) =>
                setCollapsedIds((prev) => {
                  const next = new Set(prev);
                  if (next.has(rowId)) next.delete(rowId);
                  else next.add(rowId);
                  return next;
                })
              }
              onStartEdit={(node) => {
                if (isFrozen) return;
                setEditingRowId(node.id);
                setEditQty(String(node.qty));
                setEditRefDes(node.refDes);
              }}
              onChangeEditQty={setEditQty}
              onChangeEditRefDes={setEditRefDes}
              onCommitEdit={(node) => void handleCommitEdit(node)}
              onCancelEdit={() => setEditingRowId(null)}
              onAddChild={(parentId) => {
                setAddParentRowId(parentId);
                setShowAddRow(true);
              }}
              onMoveSibling={(node, dir) => void handleMoveSibling(node, dir)}
              onDeleteRow={(node) => void handleDeleteRow(node)}
            />

            <DraftEbomCsvModal
              open={showCsvModal}
              draftBomId={detail.bom.id}
              draftCode={detail.bom.draftCode}
              expectedLockVersion={detail.bom.lockVersion}
              onClose={() => setShowCsvModal(false)}
              onImportCsv={(input) => api.importCsvToDraftBom(input)}
              onApplied={() => void refreshActive(detail.bom.id)}
            />
          </>
        )}
      </section>
    </div>
  );
}
