import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  const [detailError, setDetailError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
  const initialDetailBomIdRef = useRef<number | null>(initialDetail?.bom.id ?? null);

  const resetDraftEditorInteractions = useCallback(() => {
    setShowAddRow(false);
    setAddParentRowId(null);
    setEditingRowId(null);
    setEditQty('');
    setEditRefDes('');
    setShowFreezeBar(false);
    setFreezeNote('');
    setPendingDeleteRow(null);
    setShowCsvModal(false);
  }, []);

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
      setDetailError(null);
      setErrorMsg(null);
      try {
        const res = await api.getDraftBomDetail(id);
        if (reqSeq !== detailReqSeqRef.current) return;
        setDetail(res);
        setDetailError(null);
      } catch (err: any) {
        if (reqSeq !== detailReqSeqRef.current) return;
        setDetail(null);
        const msg = errorText(err, '加载草稿 BOM 明细失败');
        setDetailError(msg);
        setErrorMsg(msg);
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
    if (selectedId === null) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    if (initialDetailBomIdRef.current === selectedId) {
      initialDetailBomIdRef.current = null;
      return;
    }
    setDetail((prev) => (prev?.bom.id === selectedId ? prev : null));
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const isSynced = Boolean(
    detail && selectedId !== null && detail.bom.id === selectedId && !loadingDetail && !detailError,
  );
  const activeDetail = isSynced ? detail : null;
  const isFrozen = activeDetail ? activeDetail.bom.status !== 'draft' : true;

  const getVerifiedWriteTarget = () => {
    if (!isSynced || !detail || selectedId === null || detail.bom.id !== selectedId) {
      return null;
    }
    if (detail.bom.status !== 'draft') {
      return null;
    }
    return {
      bomId: detail.bom.id,
      lockVersion: detail.bom.lockVersion,
      version: detail.bom.version,
      rows: detail.rows,
    };
  };

  const refreshActive = async (bomId: number) => {
    await Promise.all([loadList(), loadDetail(bomId)]);
  };

  const handleCreateBom = async (input: DraftBomCreateInput): Promise<boolean> => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await api.createDraftBom(input);
      resetDraftEditorInteractions();
      setDetail(null);
      setDetailError(null);
      setSelectedId(created.id);
      await refreshActive(created.id);
      return true;
    } catch (err: any) {
      setErrorMsg(errorText(err, '新建草稿 BOM 失败'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleAddRow = async (input: DraftBomRowCreateInput): Promise<boolean> => {
    const target = getVerifiedWriteTarget();
    if (!target) return false;
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.createDraftBomRow(target.bomId, {
        ...input,
        expectedLockVersion: target.lockVersion,
      });
      setShowAddRow(false);
      setAddParentRowId(null);
      await refreshActive(target.bomId);
      return true;
    } catch (err: any) {
      setErrorMsg(errorText(err, '新增 BOM 行失败'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleCommitEdit = async (node: DraftBomTreeNode) => {
    const target = getVerifiedWriteTarget();
    if (!target) return;
    const qtyNum = Number(editQty);
    if (!Number.isFinite(qtyNum) || qtyNum === 0) {
      setErrorMsg('用量必须为非零数值（支持正数或负用量副产品）');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.updateDraftBomRow(target.bomId, node.id, {
        qty: qtyNum,
        refDes: editRefDes.trim(),
        expectedLockVersion: target.lockVersion,
        expectedRowLockVersion: node.lockVersion,
      });
      setEditingRowId(null);
      await refreshActive(target.bomId);
    } catch (err: any) {
      setErrorMsg(errorText(err, '保存行内编辑失败'));
    } finally {
      setBusy(false);
    }
  };

  const executeDeleteRow = async (node: DraftBomTreeNode, cascade: boolean) => {
    const target = getVerifiedWriteTarget();
    if (!target) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.deleteDraftBomRow(target.bomId, node.id, cascade, target.lockVersion);
      setPendingDeleteRow(null);
      await refreshActive(target.bomId);
    } catch (err: any) {
      setErrorMsg(errorText(err, '删除草稿行失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRow = async (node: DraftBomTreeNode) => {
    const target = getVerifiedWriteTarget();
    if (!target) return;
    if (node.children.length > 0) {
      setPendingDeleteRow(node);
      return;
    }
    await executeDeleteRow(node, false);
  };

  const handleMoveSibling = async (node: DraftBomTreeNode, direction: -1 | 1) => {
    const target = getVerifiedWriteTarget();
    if (!target) return;
    const siblings = target.rows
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
      await api.reorderDraftBomRows(target.bomId, {
        expectedLockVersion: target.lockVersion,
        items: nextOrder.map((r, i) => ({
          rowId: r.id,
          parentRowId: r.parentRowId,
          sortOrder: (i + 1) * 10,
        })),
      });
      await refreshActive(target.bomId);
    } catch (err: any) {
      setErrorMsg(errorText(err, '调整排序失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleFreeze = async () => {
    const target = getVerifiedWriteTarget();
    if (!target) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.freezeDraftBom(target.bomId, {
        note: freezeNote.trim() || `${target.version} 阶段基线冻结`,
        expectedLockVersion: target.lockVersion,
      });
      setShowFreezeBar(false);
      setFreezeNote('');
      setEditingRowId(null);
      await refreshActive(target.bomId);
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
          if (id === selectedId) {
            if (detailError) void loadDetail(id);
            return;
          }
          setSelectedId(id);
          setDetail(null);
          setDetailError(null);
          setErrorMsg(null);
          resetDraftEditorInteractions();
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

        {!activeDetail ? (
          <div
            data-draft-ebom-sync-state={
              selectedId === null ? 'empty' : detailError ? 'error' : 'loading'
            }
            style={{ padding: 36, textAlign: 'center', color: DRAFT_EBOM_TOKENS.textSecondary }}
          >
            {selectedId === null ? (
              '请选择左侧草稿 BOM 或新建 NPI 研发草稿'
            ) : detailError ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                <span>草稿 BOM 明细加载失败：{detailError}</span>
                <button
                  type="button"
                  data-action="retry-draft-detail"
                  onClick={() => void loadDetail(selectedId)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: NEUTRAL_BORDER,
                    background: DRAFT_EBOM_TOKENS.surface,
                    color: DRAFT_EBOM_TOKENS.textPrimary,
                    cursor: 'pointer',
                    fontSize: 12,
                  }}
                >
                  重试加载
                </button>
              </div>
            ) : (
              '正在加载草稿 BOM 明细...'
            )}
          </div>
        ) : (
          <>
            <DraftEbomHeaderBar
              detail={activeDetail}
              isFrozen={isFrozen}
              busy={busy || !isSynced}
              showFreezeBar={showFreezeBar}
              freezeNote={freezeNote}
              pendingDeleteRow={pendingDeleteRow}
              onToggleAddRow={() => {
                if (!isSynced || isFrozen) return;
                setAddParentRowId(null);
                setShowAddRow((v) => !v);
              }}
              onOpenCsvModal={() => {
                if (!isSynced || isFrozen) return;
                setShowCsvModal(true);
              }}
              onToggleFreezeBar={() => {
                if (!isSynced || isFrozen) return;
                setShowFreezeBar((v) => !v);
              }}
              onChangeFreezeNote={setFreezeNote}
              onConfirmFreeze={() => void handleFreeze()}
              onCancelPendingDelete={() => setPendingDeleteRow(null)}
              onConfirmCascadeDelete={(row) => void executeDeleteRow(row, true)}
            />

            {showAddRow && !isFrozen ? (
              <DraftEbomAddRowBar
                key={`add-row-${activeDetail.bom.id}-${addParentRowId ?? 'root'}`}
                parentRowId={addParentRowId}
                busy={busy || !isSynced}
                onSubmit={handleAddRow}
                onCancel={() => {
                  setShowAddRow(false);
                  setAddParentRowId(null);
                }}
              />
            ) : null}

            <DraftEbomTreeTable
              key={`tree-${activeDetail.bom.id}`}
              nodes={activeDetail.tree}
              version={activeDetail.bom.version}
              status={activeDetail.bom.status}
              isFrozen={isFrozen}
              busy={busy || !isSynced}
              editingRowId={editingRowId}
              editQty={editQty}
              editRefDes={editRefDes}
              onStartEdit={(node) => {
                if (!isSynced || isFrozen) return;
                setEditingRowId(node.id);
                setEditQty(String(node.qty));
                setEditRefDes(node.refDes);
              }}
              onChangeEditQty={setEditQty}
              onChangeEditRefDes={setEditRefDes}
              onCommitEdit={(node) => void handleCommitEdit(node)}
              onCancelEdit={() => setEditingRowId(null)}
              onAddChild={(parentId) => {
                if (!isSynced || isFrozen) return;
                setAddParentRowId(parentId);
                setShowAddRow(true);
              }}
              onMoveSibling={(node, dir) => void handleMoveSibling(node, dir)}
              onDeleteRow={(node) => void handleDeleteRow(node)}
            />

            <DraftEbomCsvModal
              key={`csv-${activeDetail.bom.id}`}
              open={showCsvModal}
              draftBomId={activeDetail.bom.id}
              draftCode={activeDetail.bom.draftCode}
              expectedLockVersion={activeDetail.bom.lockVersion}
              onClose={() => setShowCsvModal(false)}
              onImportCsv={(input) => api.importCsvToDraftBom(input)}
              onApplied={() => void refreshActive(activeDetail.bom.id)}
            />
          </>
        )}
      </section>
    </div>
  );
}
