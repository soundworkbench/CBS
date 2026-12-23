import { TERMINAL_ENCRYPTED_ERROR } from '../../../shared/drawingPreview';
import { errorText } from '../../api/feedback';
import { injectPlmUiStyles } from '../plm-ui.theme';
import { injectViewer3dStyles } from './viewer3d-panels.theme';

injectPlmUiStyles();
injectViewer3dStyles();
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { OCCT_UNAVAILABLE, resolveOcctAssetBase } from '../occtLoader.js';
import * as THREE from 'three';
import {
  convertPlmFileMarkupToIssue,
  createPlmFileMarkup,
  deletePlmFileMarkup,
  fetchPlmFileMarkups,
  updatePlmFileMarkup,
} from '../plmApi.js';
import type {
  PlmFileMarkup,
  PlmMarkupCategory,
  PlmMarkupStatus,
} from '../../../shared/plm/index.js';
import {
  animateCamera,
  applyCameraStandardView,
  detectDarkTheme,
  is3dViewableFileName,
  mountViewerScene,
  syncExplodeOffsets,
  syncMeasurementObjects,
  syncSceneTheme,
  syncSectionClipping,
  syncWireframeAndSelection,
  type MeasureState,
  type PendingMarkupDraft,
  type Plm3dViewerFileRef,
  type SectionAxis,
  type StandardView,
  type TreeItemState,
  type ViewerSceneContext,
} from './sceneEngine.js';
import {
  ViewerAssemblyTree,
  ViewerHeaderToolbar,
  ViewerPickBanner,
  ViewerViewbar,
} from './toolbar.js';
import { SectionExplodeDock } from './sectionExplodeDock.js';
import { ModelAnnotations } from './markupsSidebar.js';

export { is3dViewableFileName, type Plm3dViewerFileRef };

export interface Plm3dViewerModalProps {
  file: Plm3dViewerFileRef;
  onClose: () => void;
  onToast?: (msg: string) => void;
  onJumpToQualityIssue?: (issueNo: string) => void;
  /** Optional override for self-hosted occt-import-js assets directory (for local tests/QA) */
  assetBaseUrl?: string;
  /** Optional direct model URL override (for local tests/QA) */
  modelUrl?: string;
  readOnly?: boolean;
  /** Optional download callback; strictly gated by caller on canDownloadVault */
  onDownload?: () => void;
  /** When embedded inside Preview shell, omit outer backdrop */
  embedded?: boolean;
  /** Optional preloaded markups (for local tests/QA) */
  initialMarkups?: PlmFileMarkup[];
  /** Optional theme override; auto-detects from host document when omitted */
  themeOverride?: 'light' | 'dark';
}

export function Plm3dViewerModal({
  file,
  onClose,
  onToast,
  onJumpToQualityIssue,
  assetBaseUrl,
  modelUrl,
  readOnly,
  onDownload,
  embedded,
  initialMarkups,
  themeOverride,
}: Plm3dViewerModalProps) {
  const [isDark, setIsDark] = useState<boolean>(() =>
    themeOverride ? themeOverride === 'dark' : detectDarkTheme(),
  );

  // Loading & model metadata
  const [loadingStage, setLoadingStage] = useState<string>('正在获取受控三维模型…');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState<number>(0);
  const [modelDims, setModelDims] = useState<{ x: number; y: number; z: number } | null>(null);
  const [modelBounds, setModelBounds] = useState<{
    min: [number, number, number];
    max: [number, number, number];
  } | null>(null);

  // Progressive disclosure panels & tools
  const [showTree, setShowTree] = useState<boolean>(false);
  const [showMarkups, setShowMarkups] = useState<boolean>(false);
  const [showWireframe, setShowWireframe] = useState<boolean>(false);
  const [activeView, setActiveView] = useState<StandardView | null>('iso');

  // Tool 1: Assembly Tree
  const [treeItems, setTreeItems] = useState<TreeItemState[]>([]);
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null);

  // Tool 2: Exploded View
  const [explodeOpen, setExplodeOpen] = useState<boolean>(false);
  const [explodePct, setExplodePct] = useState<number>(0);

  // Tool 3: XYZ Section Plane
  const [sectionOpen, setSectionOpen] = useState<boolean>(false);
  const [sectionAxis, setSectionAxis] = useState<SectionAxis>('z');
  const [sectionRatio, setSectionRatio] = useState<number>(0.5);
  const [sectionFlip, setSectionFlip] = useState<boolean>(false);

  // Tool 4: Two-Point Distance Measurement (mm)
  const [measureOpen, setMeasureOpen] = useState<boolean>(false);
  const [measurePoints, setMeasurePoints] = useState<MeasureState>({ p1: null, p2: null });

  // Tool 5: 3D Markups & Review Panel
  const [markups, setMarkups] = useState<PlmFileMarkup[]>(initialMarkups ?? []);
  const [markupsLoading, setMarkupsLoading] = useState<boolean>(!initialMarkups);
  const [markupFilter, setMarkupFilter] = useState<'all' | PlmMarkupStatus>('all');
  const [selectedMarkupNo, setSelectedMarkupNo] = useState<string | null>(null);
  const [addMarkupMode, setAddMarkupMode] = useState<boolean>(false);
  const [pendingDraft, setPendingDraft] = useState<PendingMarkupDraft | null>(null);
  const [draftCategory, setDraftCategory] = useState<PlmMarkupCategory>('设计问题');
  const [draftTitle, setDraftTitle] = useState<string>('');
  const [draftComment, setDraftComment] = useState<string>('');
  const [savingMarkup, setSavingMarkup] = useState<boolean>(false);
  const [busyMarkupNo, setBusyMarkupNo] = useState<string | null>(null);
  const [confirmDeleteNo, setConfirmDeleteNo] = useState<string | null>(null);

  // DOM & Three.js refs
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pinDomRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingPinDomRef = useRef<HTMLDivElement | null>(null);
  const measureBadgeDomRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ViewerSceneContext | null>(null);

  // Live refs mirrored for RAF & pointer handlers without rebuilding WebGL context
  const markupsRef = useRef<PlmFileMarkup[]>(markups);
  markupsRef.current = markups;
  const pendingDraftRef = useRef<PendingMarkupDraft | null>(pendingDraft);
  pendingDraftRef.current = pendingDraft;
  const measureOpenRef = useRef<boolean>(measureOpen);
  measureOpenRef.current = measureOpen;
  const addMarkupModeRef = useRef<boolean>(addMarkupMode);
  addMarkupModeRef.current = addMarkupMode;
  const measurePointsRef = useRef<MeasureState>(measurePoints);
  measurePointsRef.current = measurePoints;
  const sectionActiveRef = useRef<boolean>(sectionOpen);
  sectionActiveRef.current = sectionOpen;

  useEffect(() => {
    if (themeOverride) {
      setIsDark(themeOverride === 'dark');
      return;
    }
    setIsDark(detectDarkTheme());
    if (typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => setIsDark(detectDarkTheme()));
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    return () => obs.disconnect();
  }, [themeOverride]);

  useEffect(() => {
    if (readOnly || initialMarkups) {
      setMarkups(initialMarkups ?? []);
      setMarkupsLoading(false);
      return;
    }
    let cancelled = false;
    setMarkupsLoading(true);
    fetchPlmFileMarkups(file.fileId)
      .then((res) => {
        if (!cancelled) setMarkups(res.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setMarkups([]);
      })
      .finally(() => {
        if (!cancelled) setMarkupsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file.fileId, initialMarkups, readOnly]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key !== 'Escape') return;
      if (addMarkupModeRef.current || pendingDraftRef.current) {
        setAddMarkupMode(false);
        setPendingDraft(null);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const applyStandardView = useCallback((view: StandardView, immediate = false) => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    setActiveView(view);
    applyCameraStandardView(ctx, view, immediate);
  }, []);

  useEffect(() => {
    if (sceneRef.current) syncSceneTheme(sceneRef.current, isDark);
  }, [isDark]);

  useEffect(() => {
    if (sceneRef.current) syncMeasurementObjects(sceneRef.current, measurePoints, isDark);
  }, [measurePoints, isDark]);

  useEffect(() => {
    if (sceneRef.current) syncExplodeOffsets(sceneRef.current, explodeOpen, explodePct);
  }, [explodeOpen, explodePct]);

  useEffect(() => {
    if (sceneRef.current) {
      syncWireframeAndSelection(sceneRef.current, showWireframe, selectedPartId, isDark);
    }
  }, [showWireframe, selectedPartId, isDark]);

  useEffect(() => {
    if (sceneRef.current) {
      syncSectionClipping(
        sceneRef.current,
        sectionOpen,
        sectionAxis,
        sectionRatio,
        sectionFlip,
      );
    }
  }, [sectionOpen, sectionAxis, sectionRatio, sectionFlip]);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;
    setTreeItems([]);
    setSelectedPartId(null);
    setModelDims(null);
    setModelBounds(null);
    setMeasurePoints({ p1: null, p2: null });

    if (/\.(?:ste?p|iges?|igs|brep)$/i.test(file.fileName) && !resolveOcctAssetBase(assetBaseUrl)) {
      setLoading(false);
      setErrorMsg(OCCT_UNAVAILABLE);
      return;
    }
    return mountViewerScene({
      container,
      fileId: file.fileId,
      fileName: file.fileName,
      assetBaseUrl,
      modelUrl,
      initialIsDark: isDark,
      sceneRef,
      pinDomRefs,
      pendingPinDomRef,
      measureBadgeDomRef,
      markupsRef,
      pendingDraftRef,
      measureOpenRef,
      addMarkupModeRef,
      measurePointsRef,
      sectionActiveRef,
      onLoadingStage: setLoadingStage,
      onLoadingChange: setLoading,
      onError: setErrorMsg,
      onActiveViewChange: setActiveView,
      onPendingDraft: (draft) => {
        setPendingDraft(draft);
        setAddMarkupMode(false);
        setShowMarkups(true);
      },
      onMeasureHit: (hitPoint) => {
        setMeasurePoints((prev) =>
          !prev.p1 || (prev.p1 && prev.p2)
            ? { p1: hitPoint, p2: null }
            : { p1: prev.p1, p2: hitPoint },
        );
      },
      onPartPick: (partId) => {
        setSelectedPartId((prev) => (prev === partId ? null : partId));
      },
      onModelLoaded: ({ dims, bounds, treeItems: items }) => {
        setModelDims(dims);
        setModelBounds(bounds);
        setTreeItems(items);
      },
    });
  }, [file.fileId, file.fileName, assetBaseUrl, modelUrl, reloadSeq]);

  const handleTogglePartVisibility = (partId: string) => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const target = ctx.parts.find((p) => p.id === partId);
    if (!target) return;
    const nextVis = !target.mesh.visible;
    target.mesh.visible = nextVis;
    target.edges.visible = nextVis;
    target.wireframe.visible = nextVis && showWireframe;
    setTreeItems((prev) => prev.map((it) => (it.id === partId ? { ...it, visible: nextVis } : it)));
  };

  const handleShowAllParts = () => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    for (const p of ctx.parts) {
      p.mesh.visible = true;
      p.edges.visible = true;
      p.wireframe.visible = showWireframe;
    }
    setTreeItems((prev) => prev.map((it) => ({ ...it, visible: true })));
  };

  const handleFocusMarkup = useCallback((markup: PlmFileMarkup) => {
    setSelectedMarkupNo(markup.markupNo);
    setShowMarkups(true);
    const ctx = sceneRef.current;
    if (!ctx) return;
    const pos = new THREE.Vector3(...markup.camera.pos);
    const target = new THREE.Vector3(...markup.camera.target);
    setActiveView(null);
    animateCamera(ctx, pos, target, 460);
  }, []);

  const handleSaveMarkup = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingDraft) return;
    if (!draftTitle.trim()) {
      onToast?.('请填写批注标题');
      return;
    }
    setSavingMarkup(true);
    try {
      const res = await createPlmFileMarkup({
        fileId: file.fileId,
        sapCode: file.sapCode,
        title: draftTitle.trim(),
        comment: draftComment.trim() || undefined,
        category: draftCategory,
        anchor: pendingDraft.anchor,
        camera: pendingDraft.camera,
      });
      setMarkups((prev) => [...prev, res.markup]);
      setSelectedMarkupNo(res.markup.markupNo);
      setPendingDraft(null);
      setDraftTitle('');
      setDraftComment('');
      onToast?.(`已保存 3D 批注 ${res.markup.markupNo}`);
    } catch (err) {
      onToast?.(errorText(err, '保存 3D 批注失败'));
    } finally {
      setSavingMarkup(false);
    }
  };

  const handleToggleMarkupStatus = async (markup: PlmFileMarkup) => {
    const nextStatus: PlmMarkupStatus = markup.status === 'resolved' ? 'open' : 'resolved';
    setBusyMarkupNo(markup.markupNo);
    try {
      const res = await updatePlmFileMarkup({ markupNo: markup.markupNo, status: nextStatus });
      setMarkups((prev) => prev.map((m) => (m.markupNo === res.markup.markupNo ? res.markup : m)));
      onToast?.(
        nextStatus === 'resolved'
          ? `批注 ${markup.markupNo} 已标记解决`
          : `批注 ${markup.markupNo} 已重新打开`,
      );
    } catch (err) {
      onToast?.(errorText(err, '更新批注状态失败'));
    } finally {
      setBusyMarkupNo(null);
    }
  };

  const handleConvertMarkupToIssue = async (markup: PlmFileMarkup) => {
    setBusyMarkupNo(markup.markupNo);
    try {
      const res = await convertPlmFileMarkupToIssue({ markupNo: markup.markupNo, stage: 'DVT' });
      setMarkups((prev) => prev.map((m) => (m.markupNo === res.markup.markupNo ? res.markup : m)));
      onToast?.(`已转为 DVT 质量缺陷 ${res.issue.issueNo}`);
    } catch (err) {
      onToast?.(errorText(err, '转为质量缺陷失败'));
    } finally {
      setBusyMarkupNo(null);
    }
  };

  const handleDeleteMarkup = async (markup: PlmFileMarkup) => {
    setBusyMarkupNo(markup.markupNo);
    try {
      await deletePlmFileMarkup(markup.markupNo);
      setMarkups((prev) => prev.filter((m) => m.markupNo !== markup.markupNo));
      setConfirmDeleteNo(null);
      if (selectedMarkupNo === markup.markupNo) setSelectedMarkupNo(null);
      onToast?.(`已删除批注 ${markup.markupNo}`);
    } catch (err) {
      onToast?.(errorText(err, '删除批注失败'));
    } finally {
      setBusyMarkupNo(null);
    }
  };

  const openMarkupsCount = useMemo(
    () => markups.filter((m) => m.status === 'open').length,
    [markups],
  );

  const filteredMarkups = useMemo(
    () => (markupFilter === 'all' ? markups : markups.filter((m) => m.status === markupFilter)),
    [markups, markupFilter],
  );

  const measureDelta = useMemo(() => {
    if (!measurePoints.p1 || !measurePoints.p2) return null;
    return {
      dist: measurePoints.p1.distanceTo(measurePoints.p2),
      dx: Math.abs(measurePoints.p2.x - measurePoints.p1.x),
      dy: Math.abs(measurePoints.p2.y - measurePoints.p1.y),
      dz: Math.abs(measurePoints.p2.z - measurePoints.p1.z),
    };
  }, [measurePoints]);

  const sectionCoordMm = useMemo(() => {
    if (!modelBounds) return 0;
    const idx = sectionAxis === 'x' ? 0 : sectionAxis === 'y' ? 1 : 2;
    const minVal = modelBounds.min[idx]! - 2;
    const maxVal = modelBounds.max[idx]! + 2;
    return minVal + (maxVal - minVal) * sectionRatio;
  }, [modelBounds, sectionAxis, sectionRatio]);

  const shellContent = (
    <div className={embedded ? 'plm-3d-shell plm-3d-shell--embedded' : 'plm-3d-shell'}>
      <ViewerHeaderToolbar
        file={file}
        modelDims={modelDims}
        showTree={showTree}
        explodeOpen={explodeOpen}
        sectionOpen={sectionOpen}
        measureOpen={measureOpen}
        showMarkups={showMarkups}
        markupsCount={markups.length}
        openMarkupsCount={openMarkupsCount}
        onToggleTree={() => setShowTree((v) => !v)}
        onToggleExplode={() => {
          setExplodeOpen((v) => {
            const next = !v;
            if (next && explodePct === 0) setExplodePct(35);
            return next;
          });
        }}
        onToggleSection={() => setSectionOpen((v) => !v)}
        onToggleMeasure={() => {
          setMeasureOpen((v) => {
            const next = !v;
            if (next) setAddMarkupMode(false);
            if (!next) setMeasurePoints({ p1: null, p2: null });
            return next;
          });
        }}
        onToggleMarkups={readOnly ? undefined : () => setShowMarkups((v) => !v)}
        onDownload={onDownload}
        onClose={onClose}
      />

        <div className="plm-3d-body">
          {showTree && (
            <ViewerAssemblyTree
              treeItems={treeItems}
              selectedPartId={selectedPartId}
              onSelectPart={setSelectedPartId}
              onToggleVisibility={handleTogglePartVisibility}
              onShowAllParts={handleShowAllParts}
            />
          )}

          <div
            className={`plm-3d-stage ${addMarkupMode || measureOpen ? 'is-picking' : ''}`}
          >
            <div ref={viewportRef} className="plm-3d-canvas-host" />

            {!loading && !errorMsg && (
              <ViewerViewbar
                activeView={activeView}
                showWireframe={showWireframe}
                onApplyView={(v) => applyStandardView(v)}
                onToggleWireframe={() => setShowWireframe((v) => !v)}
              />
            )}

            {addMarkupMode && <ViewerPickBanner onCancel={() => setAddMarkupMode(false)} />}

            <div className="plm-3d-overlay" aria-hidden={loading}>
              {markups.map((mkp, idx) => {
                const isSelected = selectedMarkupNo === mkp.markupNo;
                const isResolved = mkp.status === 'resolved';
                return (
                  <button
                    key={mkp.markupNo}
                    type="button"
                    ref={(el) => {
                      if (el) pinDomRefs.current.set(mkp.markupNo, el);
                      else pinDomRefs.current.delete(mkp.markupNo);
                    }}
                    className={`plm-3d-pin ${isResolved ? 'is-resolved' : ''} ${
                      isSelected ? 'is-selected' : ''
                    }`}
                    data-plm-3d-pin={mkp.markupNo}
                    title={`${mkp.markupNo} · ${mkp.title}`}
                    onClick={() => handleFocusMarkup(mkp)}
                  >
                    {idx + 1}
                  </button>
                );
              })}

              <div ref={pendingPinDomRef} className="plm-3d-pin plm-3d-pin--draft">
                +
              </div>

              <div
                ref={measureBadgeDomRef}
                className="plm-3d-measure-pill"
                data-plm-3d-measure-badge="true"
              >
                {measureDelta ? `${measureDelta.dist.toFixed(2)} mm` : ''}
              </div>
            </div>

            {!loading && !errorMsg && (explodeOpen || sectionOpen || measureOpen) && (
              <SectionExplodeDock
                explodeOpen={explodeOpen}
                explodePct={explodePct}
                onExplodePctChange={setExplodePct}
                sectionOpen={sectionOpen}
                sectionAxis={sectionAxis}
                sectionRatio={sectionRatio}
                sectionCoordMm={sectionCoordMm}
                sectionFlip={sectionFlip}
                onSectionAxisChange={setSectionAxis}
                onSectionRatioChange={setSectionRatio}
                onToggleSectionFlip={() => setSectionFlip((f) => !f)}
                measureOpen={measureOpen}
                measurePoints={measurePoints}
                measureDelta={measureDelta}
                onClearMeasure={() => setMeasurePoints({ p1: null, p2: null })}
              />
            )}

            {loading && (
              <div className="plm-3d-state-overlay" data-plm-3d-loading="true">
                <div className="plm-3d-spinner" />
                <div className="plm-3d-state-title">{loadingStage}</div>
                <div className="plm-3d-state-sub">零本地 CAD 安装 · 本地 WASM 几何内核解析</div>
              </div>
            )}

            {errorMsg && (
              <div className="plm-3d-state-overlay" data-plm-3d-error="true" data-plm-3d-encrypted={errorMsg === TERMINAL_ENCRYPTED_ERROR ? 'true' : undefined}>
                <div className="plm-3d-error-card">
                  <strong>
                    {errorMsg === TERMINAL_ENCRYPTED_ERROR
                      ? '该文件受终端加密保护，浏览器无法直接解析'
                      : errorMsg === OCCT_UNAVAILABLE
                        ? '三维预览未配置'
                        : '三维模型加载遇到问题'}
                  </strong>
                  <p>
                    {errorMsg === TERMINAL_ENCRYPTED_ERROR
                      ? '受控原件内容完好，因文件头包含终端加密封装，浏览器无法直接解析三维几何。请在已授权终端下载原件后使用本地 CAD 软件打开，或联系归档人上传解密版本。'
                      : errorMsg}
                  </p>
                  <div className="plm-3d-error-actions">
                    {errorMsg === TERMINAL_ENCRYPTED_ERROR ? (
                      onDownload && (
                        <button
                          type="button"
                          className="cs-btn cs-btn--primary"
                          onClick={onDownload}
                        >
                          下载原件
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        className="cs-btn cs-btn--primary"
                        onClick={() => setReloadSeq((n) => n + 1)}
                      >
                        重新加载
                      </button>
                    )}
                    <button
                      type="button"
                      className="cs-btn cs-btn--secondary"
                      onClick={onClose}
                    >
                      返回图档仓
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {showMarkups && (
            <ModelAnnotations
              markups={markups}
              filteredMarkups={filteredMarkups}
              markupsLoading={markupsLoading}
              openMarkupsCount={openMarkupsCount}
              markupFilter={markupFilter}
              selectedMarkupNo={selectedMarkupNo}
              addMarkupMode={addMarkupMode}
              pendingDraft={pendingDraft}
              draftCategory={draftCategory}
              draftTitle={draftTitle}
              draftComment={draftComment}
              savingMarkup={savingMarkup}
              busyMarkupNo={busyMarkupNo}
              confirmDeleteNo={confirmDeleteNo}
              onToggleAddMode={() => {
                setAddMarkupMode((v) => {
                  const next = !v;
                  if (next) setMeasureOpen(false);
                  return next;
                });
                setPendingDraft(null);
              }}
              onFilterChange={setMarkupFilter}
              onDraftCategoryChange={setDraftCategory}
              onDraftTitleChange={setDraftTitle}
              onDraftCommentChange={setDraftComment}
              onCancelDraft={() => {
                setPendingDraft(null);
                setDraftTitle('');
                setDraftComment('');
              }}
              onSaveMarkup={handleSaveMarkup}
              onFocusMarkup={handleFocusMarkup}
              onToggleMarkupStatus={handleToggleMarkupStatus}
              onConvertMarkupToIssue={handleConvertMarkupToIssue}
              onJumpToQualityIssue={onJumpToQualityIssue}
              onConfirmDeleteNoChange={setConfirmDeleteNo}
              onDeleteMarkup={handleDeleteMarkup}
            />
          )}
        </div>
      </div>
  );

  if (embedded) {
    return (
      <div
        className="sw-workbench-root cry-rd-root plm-3d-embedded"
        data-theme={isDark ? 'dark' : 'light'}
        data-plm-3d-modal={file.fileId}
      >
        {shellContent}
      </div>
    );
  }

  const modalContent = (
    <div
      className="sw-workbench-root cry-rd-root plm-3d-backdrop"
      data-theme={isDark ? 'dark' : 'light'}
      data-plm-3d-modal={file.fileId}
      role="dialog"
      aria-modal="true"
      aria-label={`3D 看图 · ${file.fileName}`}
    >
      {shellContent}
    </div>
  );

  if (!readOnly && typeof document !== 'undefined' && document.body) {
    return createPortal(modalContent, document.body);
  }
  return modalContent;
}
