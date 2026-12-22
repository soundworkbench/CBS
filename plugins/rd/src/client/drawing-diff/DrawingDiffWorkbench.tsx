import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  Drawing2dMarkupRecord,
  DrawingCandidateFile,
  DrawingDiffKind,
  DrawingDiffLayer,
  DrawingDiffSummaryPayload,
  DrawingMarkupSeverity,
} from '../../shared/drawing-diff/index';
import { type DrawingDiffApiClient, useDrawingDiffApi } from './drawingDiffApi';
import { type DraftAnchorPoint, DrawingOverlayCanvas } from './DrawingOverlayCanvas';
import { DrawingAnnotations } from './MarkupSidebar';
import { TEXT_PRIMARY } from './styles';
import { useResolvedPreviewPair } from './usePreviewPair';
import { WorkbenchTopBar } from './WorkbenchTopBar';

export interface DrawingDiffWorkbenchProps {
  api?: DrawingDiffApiClient;
  initialCandidates?: DrawingCandidateFile[];
  initialSummary?: DrawingDiffSummaryPayload | null;
  initialMarkups?: Drawing2dMarkupRecord[];
  initialDrawingKind?: DrawingDiffKind;
  projectId?: string;
}

const CANDIDATE_PAGE_SIZE = 50;
const MARKUP_PAGE_SIZE = 50;

export const DrawingDiffWorkbench: React.FC<DrawingDiffWorkbenchProps> = ({
  api: explicitApi,
  initialCandidates,
  initialSummary = null,
  initialMarkups,
  initialDrawingKind = 'pdf_2d',
  projectId,
}) => {
  const hookApi = useDrawingDiffApi(null);
  const api = explicitApi ?? hookApi;

  const [drawingKind, setDrawingKind] = useState<DrawingDiffKind>(initialDrawingKind);
  const [candidates, setCandidates] = useState<DrawingCandidateFile[]>(initialCandidates ?? []);
  const [candidatesKind, setCandidatesKind] = useState<DrawingDiffKind | null>(
    initialCandidates ? initialDrawingKind : null,
  );
  const [candidatesLoading, setCandidatesLoading] = useState<boolean>(false);
  const [candidateQuery, setCandidateQuery] = useState<string>('');
  const [candidatePage, setCandidatePage] = useState<number>(1);
  const [candidateCursorStack, setCandidateCursorStack] = useState<Array<number | undefined>>([
    undefined,
  ]);
  const [candidateNextCursor, setCandidateNextCursor] = useState<number | null>(null);
  const [candidateTotal, setCandidateTotal] = useState<number>(initialCandidates?.length ?? 0);
  const [candidateHasMore, setCandidateHasMore] = useState<boolean>(false);

  const [baseFileId, setBaseFileId] = useState<number | ''>(
    initialCandidates?.[0]?.id ?? initialSummary?.base_file.id ?? '',
  );
  const [compareFileId, setCompareFileId] = useState<number | ''>(
    initialCandidates?.[1]?.id ?? initialSummary?.compare_file.id ?? '',
  );
  const [summary, setSummary] = useState<DrawingDiffSummaryPayload | null>(initialSummary);
  const [hasComparedCurrentPair, setHasComparedCurrentPair] = useState<boolean>(
    Boolean(initialSummary),
  );
  const [markups, setMarkups] = useState<Drawing2dMarkupRecord[]>(initialMarkups ?? []);
  const [markupPage, setMarkupPage] = useState<number>(1);
  const [markupHasMore, setMarkupHasMore] = useState<boolean>(false);
  const [markupNextCursor, setMarkupNextCursor] = useState<number | null>(null);
  const [loadingMoreMarkups, setLoadingMoreMarkups] = useState<boolean>(false);

  const [selectedMarkupId, setSelectedMarkupId] = useState<number | null>(null);
  const [draftAnchor, setDraftAnchor] = useState<DraftAnchorPoint | null>(null);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const pairEpochRef = useRef<number>(0);
  const candidatesReqSeqRef = useRef<number>(0);
  const candidatesFilterRef = useRef<{
    kind: DrawingDiffKind;
    q: string;
    page: number;
    cursor: number | undefined;
  }>({ kind: initialDrawingKind, q: '', page: 1, cursor: undefined });
  const didInitCandidatesRef = useRef<boolean>(false);
  const skipInitialMarkupsFetchRef = useRef<boolean>(Boolean(initialMarkups));

  const loadCandidates = useCallback(
    async (kind: DrawingDiffKind, qStr: string, pageNum: number, cursorVal?: number) => {
      const normalizedQ = qStr.trim();
      const reqSeq = ++candidatesReqSeqRef.current;
      candidatesFilterRef.current = { kind, q: normalizedQ, page: pageNum, cursor: cursorVal };
      setCandidatesLoading(true);
      const isStale = () => {
        const cur = candidatesFilterRef.current;
        return (
          candidatesReqSeqRef.current !== reqSeq ||
          cur.kind !== kind ||
          cur.q !== normalizedQ ||
          cur.page !== pageNum ||
          cur.cursor !== cursorVal
        );
      };
      try {
        setErrorMsg(null);
        const res = await api.listCandidates({
          drawing_kind: kind,
          q: normalizedQ || undefined,
          page: pageNum,
          pageSize: CANDIDATE_PAGE_SIZE,
          ...(cursorVal !== undefined ? { cursor: cursorVal } : {}),
        });
        if (isStale()) return;
        setCandidates(res.rows);
        setCandidatesKind(kind);
        setCandidateTotal(res.total);
        setCandidateHasMore(Boolean(res.hasMore));
        setCandidateNextCursor(res.nextCursor ?? null);
        const accessible = res.rows.filter((c) => c.accessible);
        const accessibleIds = new Set(accessible.map((c) => c.id));
        setBaseFileId((prev) =>
          typeof prev === 'number' && accessibleIds.has(prev)
            ? prev
            : accessible.length >= 2
              ? accessible[1]!.id
              : accessible.length === 1
                ? accessible[0]!.id
                : '',
        );
        setCompareFileId((prev) =>
          typeof prev === 'number' && accessibleIds.has(prev)
            ? prev
            : accessible.length >= 2
              ? accessible[0]!.id
              : '',
        );
      } catch (err: any) {
        if (isStale()) return;
        setErrorMsg(errorText(err, '加载图档候选列表失败'));
      } finally {
        if (!isStale()) setCandidatesLoading(false);
      }
    },
    [api],
  );

  const loadMarkups = useCallback(
    async (bId: number, cId?: number | null, opts?: { append?: boolean; page?: number; cursor?: number }) => {
      const append = Boolean(opts?.append);
      const reqPage = opts?.page ?? 1;
      const reqEpoch = pairEpochRef.current;
      if (append) setLoadingMoreMarkups(true);
      try {
        const res = await api.listMarkups({
          base_file_id: bId,
          ...(cId ? { compare_file_id: cId } : {}),
          page: reqPage,
          pageSize: MARKUP_PAGE_SIZE,
          ...(opts?.cursor !== undefined ? { cursor: opts.cursor } : {}),
        });
        if (pairEpochRef.current !== reqEpoch) return;
        setMarkups((prev) => {
          if (!append) return res.rows;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...res.rows.filter((m) => !seen.has(m.id))];
        });
        setMarkupPage(reqPage);
        setMarkupHasMore(Boolean(res.hasMore));
        setMarkupNextCursor(res.nextCursor ?? null);
      } catch (err: any) {
        if (pairEpochRef.current !== reqEpoch) return;
        setErrorMsg(errorText(err, '加载审图批注失败'));
      } finally {
        if (append && pairEpochRef.current === reqEpoch) setLoadingMoreMarkups(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (didInitCandidatesRef.current) return;
    didInitCandidatesRef.current = true;
    if (!initialCandidates) {
      void loadCandidates(drawingKind, candidateQuery, 1, undefined);
    }
  }, [initialCandidates, drawingKind, candidateQuery, loadCandidates]);

  useEffect(() => {
    if (skipInitialMarkupsFetchRef.current) {
      skipInitialMarkupsFetchRef.current = false;
      return;
    }
    if (typeof baseFileId === 'number' && baseFileId > 0) {
      void loadMarkups(baseFileId, typeof compareFileId === 'number' ? compareFileId : null);
    }
  }, [baseFileId, compareFileId, loadMarkups]);

  const baseCandidate = useMemo(
    () => candidates.find((c) => c.id === baseFileId) ?? null,
    [candidates, baseFileId],
  );
  const compareCandidate = useMemo(
    () => candidates.find((c) => c.id === compareFileId) ?? null,
    [candidates, compareFileId],
  );

  const summaryMatchesCurrentPair =
    summary !== null &&
    summary.base_file.id === baseFileId &&
    summary.compare_file.id === compareFileId;
  const activeSummary = summaryMatchesCurrentPair ? summary : null;

  const rawBasePreviewUrl = activeSummary?.base_preview_url ?? baseCandidate?.preview_url ?? null;
  const rawComparePreviewUrl =
    activeSummary?.compare_preview_url ?? compareCandidate?.preview_url ?? null;
  const fallbackBaseMime = activeSummary?.base_preview_mime ?? baseCandidate?.preview_mime ?? null;
  const fallbackCompareMime =
    activeSummary?.compare_preview_mime ?? compareCandidate?.preview_mime ?? null;

  const { basePreview, comparePreview, resetPreviews } = useResolvedPreviewPair({
    api,
    baseFileId,
    compareFileId,
    rawBasePreviewUrl,
    rawComparePreviewUrl,
    fallbackBaseMime,
    fallbackCompareMime,
  });

  const resetCurrentPairState = useCallback(() => {
    pairEpochRef.current += 1;
    setSummary(null);
    setHasComparedCurrentPair(false);
    setPageNumber(1);
    setDraftAnchor(null);
    setSelectedMarkupId(null);
    setActionNotice(null);
    setErrorMsg(null);
    setBusy(false);
    setLoadingMoreMarkups(false);
    resetPreviews();
    setMarkups([]);
    setMarkupPage(1);
    setMarkupHasMore(false);
    setMarkupNextCursor(null);
  }, [resetPreviews]);

  const previewLoading = basePreview.status === 'loading' || comparePreview.status === 'loading';
  const previewLoadFailed = basePreview.status === 'failed' || comparePreview.status === 'failed';
  const bothPreviewsLoaded = basePreview.status === 'loaded' && comparePreview.status === 'loaded';

  // Derive honest visual/comparison notice strictly from ACTUAL preview load outcomes
  const derivedCompareNotice = useMemo(() => {
    if (!hasComparedCurrentPair || !activeSummary) return null;
    if (previewLoading) return '已完成两版比对分析，正在加载受控可视化预览流…';
    if (previewLoadFailed) return null;
    if (bothPreviewsLoaded) return '已完成两版可视化红蓝叠加比对并记录差异摘要会话';
    if (activeSummary.analysis_source !== 'metadata_only') {
      return '已完成两版结构化差异比对（无可视化图纸流，请切换差异明细表核验）';
    }
    return '已完成两版元信息与版本链核验（受控电子仓尚未落盘可解析源文件正文）';
  }, [hasComparedCurrentPair, activeSummary, previewLoading, previewLoadFailed, bothPreviewsLoaded]);

  const effectiveErrorMsg =
    errorMsg ??
    (previewLoadFailed
      ? `两版受控预览流加载失败（${basePreview.error || comparePreview.error || '无法读取'}），当前未启用可视化红蓝叠加`
      : null);
  const effectiveNoticeMsg = actionNotice ?? (effectiveErrorMsg ? null : derivedCompareNotice);

  const canRunCompare =
    !busy &&
    !candidatesLoading &&
    candidatesKind === drawingKind &&
    typeof baseFileId === 'number' &&
    typeof compareFileId === 'number' &&
    Boolean(baseCandidate?.accessible) &&
    Boolean(compareCandidate?.accessible);

  const handleRunCompare = async () => {
    if (!canRunCompare || typeof baseFileId !== 'number' || typeof compareFileId !== 'number') {
      setErrorMsg('请先选择当前图纸类型下已确认可用的基准版与新版图档后再启动比对');
      return;
    }
    const reqBase = baseFileId;
    const reqCompare = compareFileId;
    const reqEpoch = pairEpochRef.current;
    setBusy(true);
    setErrorMsg(null);
    setActionNotice(null);
    try {
      const res = await api.analyzeDiff({
        base_file_id: reqBase,
        compare_file_id: reqCompare,
        drawing_kind: drawingKind,
        save_session: true,
      });
      if (pairEpochRef.current !== reqEpoch) return;
      setSummary(res.summary);
      setHasComparedCurrentPair(true);
      setPageNumber(1);
      await loadMarkups(reqBase, reqCompare);
    } catch (err: any) {
      if (pairEpochRef.current !== reqEpoch) return;
      setErrorMsg(errorText(err, '执行两版叠加比对失败'));
    } finally {
      if (pairEpochRef.current === reqEpoch) setBusy(false);
    }
  };

  const runPairMutation = async <T,>(
    task: () => Promise<T>,
    onSuccess: (res: T) => void,
    fallbackErr: string,
  ) => {
    const reqEpoch = pairEpochRef.current;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await task();
      if (pairEpochRef.current !== reqEpoch) return;
      onSuccess(res);
    } catch (err: any) {
      if (pairEpochRef.current !== reqEpoch) return;
      setErrorMsg(errorText(err, fallbackErr));
    } finally {
      if (pairEpochRef.current === reqEpoch) setBusy(false);
    }
  };

  const handleCreateMarkup = async (form: {
    title: string;
    comment_text: string;
    severity: DrawingMarkupSeverity;
    diff_layer: DrawingDiffLayer;
  }) => {
    if (!draftAnchor) return;
    if (typeof baseFileId !== 'number') {
      setErrorMsg('请先选择基准版图档后再保存锚点批注');
      return;
    }
    await runPairMutation(
      () =>
        api.createMarkup({
          base_file_id: baseFileId,
          compare_file_id: typeof compareFileId === 'number' ? compareFileId : null,
          drawing_kind: drawingKind,
          page_number: draftAnchor.page_number,
          x_ratio: draftAnchor.x_ratio,
          y_ratio: draftAnchor.y_ratio,
          diff_layer: form.diff_layer,
          severity: form.severity,
          title: form.title,
          comment_text: form.comment_text,
        }),
      (created) => {
        setMarkups((prev) => [created, ...prev]);
        setSelectedMarkupId(created.id);
        setDraftAnchor(null);
        setActionNotice(`已保存审图批注 #${created.id}`);
      },
      '保存审图批注失败',
    );
  };

  const handleToggleStatus = (markup: Drawing2dMarkupRecord, nextStatus: 'open' | 'resolved') =>
    runPairMutation(
      () => api.updateMarkupStatus({ id: markup.id, status: nextStatus, expected_lock_version: markup.lock_version }),
      (updated) => {
        setMarkups((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setActionNotice(nextStatus === 'resolved' ? `批注 #${updated.id} 已标记解决` : `批注 #${updated.id} 已重新打开`);
      },
      '更新批注状态失败',
    );

  const handleConvertDefect = (markup: Drawing2dMarkupRecord) =>
    runPairMutation(
      () => api.convertMarkupToDefect({ id: markup.id, expected_lock_version: markup.lock_version, project_id: projectId }),
      (res) => {
        setMarkups((prev) => prev.map((m) => (m.id === res.markup.id ? res.markup : m)));
        setActionNotice(`已一键转入缺陷单 ${res.defect_code}`);
      },
      '批注转缺陷失败',
    );

  const handleConvertEcr = (markup: Drawing2dMarkupRecord) =>
    runPairMutation(
      () => api.convertMarkupToEcr({ id: markup.id, expected_lock_version: markup.lock_version }),
      (res) => {
        setMarkups((prev) => prev.map((m) => (m.id === res.markup.id ? res.markup : m)));
        const safetyTag = res.safety_impact_flag
          ? `（涉及安规关键件，自动波及 ${res.affected_products_count} 个成品，须执行安规复测核验）`
          : '';
        setActionNotice(`已生成工程变更申请 ${res.ecr_no}${safetyTag}`);
      },
      '批注转 ECR 失败',
    );

  const baseLabel = baseCandidate
    ? `${baseCandidate.file_name} (${baseCandidate.version})`
    : activeSummary ? `${activeSummary.base_file.file_name} (${activeSummary.base_file.version})` : '未选择基准版';
  const compareLabel = compareCandidate
    ? `${compareCandidate.file_name} (${compareCandidate.version})`
    : activeSummary ? `${activeSummary.compare_file.file_name} (${activeSummary.compare_file.version})` : '未选择新版';

  return (
    <div
      className="cry-rd-root"
      data-testid="drawing-diff-workbench"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, color: TEXT_PRIMARY }}
    >
      <WorkbenchTopBar
        drawingKind={drawingKind}
        candidates={candidates}
        candidateQuery={candidateQuery}
        candidatePage={candidatePage}
        candidateTotal={candidateTotal}
        candidateHasMore={candidateHasMore}
        baseFileId={baseFileId}
        compareFileId={compareFileId}
        summary={activeSummary}
        markupCount={markups.length}
        busy={busy}
        canRunCompare={canRunCompare}
        errorMsg={effectiveErrorMsg}
        noticeMsg={effectiveNoticeMsg}
        onChangeKind={(k) => {
          setDrawingKind(k);
          setCandidates([]);
          setCandidatesKind(null);
          setCandidateTotal(0);
          setCandidateHasMore(false);
          setCandidatePage(1);
          setCandidateCursorStack([undefined]);
          setCandidateNextCursor(null);
          setBaseFileId('');
          setCompareFileId('');
          resetCurrentPairState();
          void loadCandidates(k, candidateQuery, 1, undefined);
        }}
        onChangeBaseFile={(id) => {
          setBaseFileId(id);
          resetCurrentPairState();
        }}
        onChangeCompareFile={(id) => {
          setCompareFileId(id);
          resetCurrentPairState();
        }}
        onChangeQuery={(q) => {
          setCandidateQuery(q);
          setCandidatePage(1);
          setCandidateCursorStack([undefined]);
          setCandidateNextCursor(null);
        }}
        onSearch={() => {
          setCandidatePage(1);
          setCandidateCursorStack([undefined]);
          void loadCandidates(drawingKind, candidateQuery, 1, undefined);
        }}
        onPageChange={(nextPage) => {
          if (nextPage > candidatePage) {
            const nextCur = candidateNextCursor ?? undefined;
            setCandidateCursorStack((prev) => [...prev.slice(0, candidatePage), nextCur]);
            setCandidatePage(nextPage);
            void loadCandidates(drawingKind, candidateQuery, nextPage, nextCur);
          } else {
            const prevCur = candidateCursorStack[Math.max(0, nextPage - 1)];
            setCandidatePage(nextPage);
            void loadCandidates(drawingKind, candidateQuery, nextPage, prevCur);
          }
        }}
        onRunCompare={() => void handleRunCompare()}
      />

      <div
        data-testid="drawing-diff-main-layout"
        style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' }}
      >
        <div style={{ flex: '1.7 1 480px', minWidth: 0, maxWidth: '100%' }}>
        <DrawingOverlayCanvas
          baseLabel={baseLabel}
          compareLabel={compareLabel}
          baseImageUrl={basePreview.url}
          compareImageUrl={comparePreview.url}
          basePreviewMime={basePreview.mimeType}
          comparePreviewMime={comparePreview.mimeType}
          previewLoading={previewLoading}
          pageNumber={pageNumber}
          totalPages={activeSummary?.version_chain.page_count_hint ?? 1}
          onPageChange={setPageNumber}
          markups={markups}
          selectedMarkupId={selectedMarkupId}
          draftAnchor={draftAnchor}
          diffSummary={activeSummary}
          onSelectMarkup={(m) => {
            setSelectedMarkupId(m.id);
            setPageNumber(m.page_number);
          }}
          onCanvasClick={(pt) => {
            setDraftAnchor(pt);
            setErrorMsg(null);
          }}
        />
        </div>

        <div style={{ flex: '1 1 300px', minWidth: 0, maxWidth: '100%' }}>
        <DrawingAnnotations
          markups={markups}
          selectedMarkupId={selectedMarkupId}
          draftAnchor={draftAnchor}
          busy={busy}
          hasMoreMarkups={markupHasMore}
          loadingMoreMarkups={loadingMoreMarkups}
          onLoadMoreMarkups={() => {
            if (typeof baseFileId === 'number') {
              void loadMarkups(baseFileId, typeof compareFileId === 'number' ? compareFileId : null, {
                append: true,
                page: markupPage + 1,
                cursor: markupNextCursor ?? undefined,
              });
            }
          }}
          onSelectMarkup={(m) => {
            setSelectedMarkupId(m.id);
            setPageNumber(m.page_number);
          }}
          onCancelDraft={() => setDraftAnchor(null)}
          onCreateMarkup={handleCreateMarkup}
          onToggleStatus={handleToggleStatus}
          onConvertDefect={handleConvertDefect}
          onConvertEcr={handleConvertEcr}
        />
        </div>
      </div>
    </div>
  );
};
