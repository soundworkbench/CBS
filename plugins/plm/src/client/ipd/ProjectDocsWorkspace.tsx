import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  RotateCcw,
  Send,
} from 'lucide-react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  downloadDeliverable,
  fetchIpdProjectDocsList,
  saveIpdDeliverableContent,
} from './ipdEngineApi.js';
import type {
  ProjectDocItemDto,
  ProjectDocsListResultDto,
} from './ipdClientTypes.js';
import { downloadMarkdownDeliverable } from './DeliverableActions.js';
import { DeliverablePreviewBody, resolveDocStatusPill } from './DeliverablePreviewBody.js';
import { docItemKey, ProjectDocsTreeNav } from './ProjectDocsSidebar.js';
import { ProjectDocsStageReader } from './ProjectDocsStageReader.js';
import { ProjectDocsSpotCheckView } from './ProjectDocsSpotCheckPanel.js';
import { errorText } from '../api/feedback.js';

export {
  DeliverablePreviewModal,
  type DeliverablePreviewModalProps,
  type PreviewModalItem,
} from './DeliverablePreviewModal.js';

export interface ProjectDocsWorkspaceProps {
  projectId: string;
  initialStageKey?: string;
  initialMode?: 'single' | 'stage' | 'spot_check';
  initialDocTarget?: { deliverableId?: number | string | null; nodeKey?: string; deliverableName?: string } | null;
  canEdit?: boolean;
  onCompleteNode?: (nodeKey: string) => Promise<boolean>;
  onDataChanged?: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

type ReadingMode = 'single' | 'stage' | 'spot_check';

export function ProjectDocsWorkspace({
  projectId,
  initialStageKey = '',
  initialMode = 'single',
  initialDocTarget,
  canEdit = false,
  onCompleteNode,
  onDataChanged,
  onToast,
}: ProjectDocsWorkspaceProps) {
  const [docsList, setDocsList] = useState<ProjectDocsListResultDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStage, setSelectedStage] = useState('');
  const [onlyUploaded, setOnlyUploaded] = useState(false);
  const [readingMode, setReadingMode] = useState<ReadingMode>(initialMode);
  const [selectedDocKey, setSelectedDocKey] = useState<string | null>(null);
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string | undefined>(undefined);
  const [savingAction, setSavingAction] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadDocs = useCallback(
    async (signal?: AbortSignal) => {
      if (!projectId) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchIpdProjectDocsList({ projectId }, signal);
        if (signal?.aborted) return;
        setDocsList(res);
        setLoading(false);
      } catch (err) {
        if (signal?.aborted) return;
        setError(errorText(err, '加载项目文档目录失败'));
        setLoading(false);
      }
    },
    [projectId],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadDocs(ctrl.signal);
    return () => ctrl.abort();
  }, [loadDocs]);

  const filteredItems = useMemo(() => {
    const all = docsList?.items ?? [];
    const kw = searchQuery.trim().toLowerCase();
    return all.filter((item) => {
      if (selectedStage && item.stageKey !== selectedStage) return false;
      if (onlyUploaded && !item.hasContent) return false;
      if (kw) {
        const hay = `${item.deliverableName} ${item.nodeName} ${item.nodeCode} ${item.stageLabel}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [docsList, searchQuery, selectedStage, onlyUploaded]);

  const appliedInitialTargetRef = useRef<ProjectDocsWorkspaceProps['initialDocTarget']>(null);

  // Apply initial target once per target reference, or keep valid selection / pick first uploaded item
  useEffect(() => {
    if (!filteredItems.length) {
      setSelectedDocKey(null);
      return;
    }
    if (initialDocTarget && appliedInitialTargetRef.current !== initialDocTarget) {
      appliedInitialTargetRef.current = initialDocTarget;
      const target = filteredItems.find(
        (item) =>
          (initialDocTarget.deliverableId != null && String(item.id) === String(initialDocTarget.deliverableId)) ||
          (initialDocTarget.nodeKey && item.nodeKey === initialDocTarget.nodeKey && (!initialDocTarget.deliverableName || item.deliverableName === initialDocTarget.deliverableName)),
      );
      if (target) {
        setSelectedDocKey(docItemKey(target));
        return;
      }
    }
    setSelectedDocKey((prev) => {
      if (prev && filteredItems.some((item) => docItemKey(item) === prev)) {
        return prev;
      }
      const firstUploaded = filteredItems.find((item) => item.hasContent) ?? filteredItems[0]!;
      return docItemKey(firstUploaded);
    });
  }, [filteredItems, initialDocTarget]);

  const activeIndex = useMemo(
    () => filteredItems.findIndex((item) => docItemKey(item) === selectedDocKey),
    [filteredItems, selectedDocKey],
  );
  const activeDoc: ProjectDocItemDto | null = activeIndex >= 0 ? filteredItems[activeIndex]! : null;

  useEffect(() => {
    setActionNotice(null);
    setActionError(null);
    if (!activeDoc) {
      setSelectedAttachmentId(undefined);
      return;
    }
    if (!activeDoc.hasMarkdown && activeDoc.attachments.length > 0) {
      setSelectedAttachmentId(activeDoc.attachments[0]!.id);
    } else {
      setSelectedAttachmentId(undefined);
    }
  }, [activeDoc?.id, activeDoc?.nodeKey, activeDoc?.deliverableName]);

  // Keyboard ↑/↓ navigation in single-doc reading mode
  useEffect(() => {
    if (readingMode !== 'single' || filteredItems.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'ArrowUp' && activeIndex > 0) {
        e.preventDefault();
        setSelectedDocKey(docItemKey(filteredItems[activeIndex - 1]!));
      } else if (e.key === 'ArrowDown' && activeIndex >= 0 && activeIndex < filteredItems.length - 1) {
        e.preventDefault();
        setSelectedDocKey(docItemKey(filteredItems[activeIndex + 1]!));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [readingMode, filteredItems, activeIndex]);

  const handleSingleDocStatus = async (status: 'submitted' | 'verified' | 'blocked') => {
    if (!canEdit || !activeDoc || activeDoc.id == null || savingAction) return;
    setSavingAction(true);
    setActionError(null);
    setActionNotice(null);
    try {
      await saveIpdDeliverableContent({
        projectId,
        nodeKey: activeDoc.nodeKey,
        deliverableId: activeDoc.id,
        status,
        ...(activeDoc.lockVersion > 0 ? { expectedLockVersion: activeDoc.lockVersion } : {}),
      });
      const label = status === 'verified' ? '已核验通过' : status === 'blocked' ? '已退回' : '已提审';
      setActionNotice(`交付件「${activeDoc.deliverableName}」${label}。`);
      onToast?.(`交付件${label}`);
      await loadDocs();
      await onDataChanged?.();
    } catch (err) {
      const msg = errorText(err, '更新交付件状态失败');
      setActionError(msg);
      onToast?.(msg);
    } finally {
      setSavingAction(false);
    }
  };

  const handleDownloadActive = () => {
    if (!activeDoc) return;
    const att = selectedAttachmentId
      ? activeDoc.attachments.find((a) => a.id === selectedAttachmentId)
      : activeDoc.attachments[0];
    if (att) {
      void downloadDeliverable(att.id, att.filename, projectId, activeDoc.id);
    } else if (activeDoc.contentMarkdown?.trim()) {
      downloadMarkdownDeliverable(activeDoc.deliverableName, activeDoc.contentMarkdown);
    }
  };

  if (loading && !docsList) {
    return (
      <div role="status" data-testid="project-docs-loading" style={{ padding: 32, textAlign: 'center', color: 'var(--muted-foreground)', fontSize: 13 }}>
        正在加载项目文档库…
      </div>
    );
  }

  if (error && !docsList) {
    return (
      <div role="alert" data-testid="project-docs-error" style={{ padding: 24, color: 'var(--destructive)', fontSize: 13 }}>
        {error}
      </div>
    );
  }

  const stages = docsList?.stages ?? [];
  const activeAttachment = selectedAttachmentId
    ? activeDoc?.attachments.find((a) => a.id === selectedAttachmentId)
    : undefined;
  const activePill = activeDoc
    ? resolveDocStatusPill(activeDoc.status, activeDoc.lastVerifiedStatus, activeDoc.hasContent)
    : null;

  return (
    <div
      data-testid="project-docs-workspace"
      style={{
        display: 'grid',
        gridTemplateColumns: 'clamp(260px, 26%, 320px) minmax(0, 1fr)',
        minHeight: 560,
        background: 'var(--background)',
        borderTop: '1px solid var(--border)',
      }}
    >
      <ProjectDocsTreeNav
        stages={stages}
        items={filteredItems}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        selectedStage={selectedStage}
        onSelectStage={setSelectedStage}
        onlyUploaded={onlyUploaded}
        onToggleOnlyUploaded={() => setOnlyUploaded((prev) => !prev)}
        selectedDocKey={selectedDocKey}
        onSelectDoc={(doc) => {
          setSelectedDocKey(docItemKey(doc));
          if (readingMode !== 'single') setReadingMode('single');
        }}
      />

      <main
        aria-label="文档阅读区"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          padding: '16px 22px 24px',
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        {/* Reading mode switch & prev/next bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div
            role="group"
            aria-label="阅读模式切换"
            style={{
              display: 'inline-flex',
              padding: 3,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--muted)',
              gap: 3,
            }}
          >
            <button
              type="button"
              data-docs-mode="single"
              aria-pressed={readingMode === 'single'}
              onClick={() => setReadingMode('single')}
              style={{
                height: 28,
                padding: '0 12px',
                border: 0,
                borderRadius: 'calc(var(--radius-md) - 2px)',
                background: readingMode === 'single' ? 'var(--card)' : 'transparent',
                color: readingMode === 'single' ? 'var(--foreground)' : 'var(--muted-foreground)',
                fontWeight: readingMode === 'single' ? 600 : 500,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              单篇阅读
            </button>
            <button
              type="button"
              data-docs-mode="stage"
              aria-pressed={readingMode === 'stage'}
              onClick={() => setReadingMode('stage')}
              style={{
                height: 28,
                padding: '0 12px',
                border: 0,
                borderRadius: 'calc(var(--radius-md) - 2px)',
                background: readingMode === 'stage' ? 'var(--card)' : 'transparent',
                color: readingMode === 'stage' ? 'var(--foreground)' : 'var(--muted-foreground)',
                fontWeight: readingMode === 'stage' ? 600 : 500,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              整阶段连读
            </button>
            <button
              type="button"
              data-docs-mode="spot_check"
              aria-pressed={readingMode === 'spot_check'}
              onClick={() => setReadingMode('spot_check')}
              style={{
                height: 28,
                padding: '0 12px',
                border: 0,
                borderRadius: 'calc(var(--radius-md) - 2px)',
                background: readingMode === 'spot_check' ? 'var(--card)' : 'transparent',
                color: readingMode === 'spot_check' ? 'var(--foreground)' : 'var(--muted-foreground)',
                fontWeight: readingMode === 'spot_check' ? 600 : 500,
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              待核验与抽查
            </button>
          </div>

          {readingMode === 'single' && filteredItems.length > 0 && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                {activeIndex >= 0 ? `${activeIndex + 1} / ${filteredItems.length}` : `0 / ${filteredItems.length}`}
              </span>
              <Button
                size="sm"
                variant="outline"
                data-testid="docs-prev-btn"
                disabled={activeIndex <= 0}
                onClick={() => setSelectedDocKey(docItemKey(filteredItems[activeIndex - 1]!))}
              >
                <ArrowUp size={13} aria-hidden="true" />
                <span>上一篇</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                data-testid="docs-next-btn"
                disabled={activeIndex < 0 || activeIndex >= filteredItems.length - 1}
                onClick={() => setSelectedDocKey(docItemKey(filteredItems[activeIndex + 1]!))}
              >
                <ArrowDown size={13} aria-hidden="true" />
                <span>下一篇</span>
              </Button>
            </div>
          )}
        </div>

        {readingMode === 'spot_check' ? (
          <ProjectDocsSpotCheckView
            projectId={projectId}
            stages={stages}
            initialStageKey={selectedStage}
            canEdit={canEdit}
            onCompleteNode={onCompleteNode}
            onDataChanged={async () => {
              await loadDocs();
              await onDataChanged?.();
            }}
            onToast={onToast}
          />
        ) : readingMode === 'stage' ? (
          <ProjectDocsStageReader
            projectId={projectId}
            stages={stages}
            activeStageKey={selectedStage || initialStageKey}
            onChangeStage={(st) => setSelectedStage(st)}
            canEdit={canEdit}
            onDataChanged={async () => {
              await loadDocs();
              await onDataChanged?.();
            }}
            onToast={onToast}
          />
        ) : !activeDoc ? (
          <div style={{ padding: 36, textAlign: 'center', color: 'var(--muted-foreground)', fontSize: 13 }}>
            请从左侧目录选择一篇交付件文档进行阅读。
          </div>
        ) : (
          <div data-testid="project-docs-single-reader" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
            {/* Single doc header & actions */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                padding: '14px 18px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border)',
                background: 'var(--card)',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h2 data-testid="single-doc-title" style={{ margin: 0, fontSize: 16, fontWeight: 600, color: 'var(--foreground)' }}>
                    {activeDoc.deliverableName}
                  </h2>
                  {activePill && <StatusPill tone={activePill.tone}>{activePill.label}</StatusPill>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                  {activeDoc.stageLabel} · {activeDoc.nodeCode ? `${activeDoc.nodeCode} ` : ''}{activeDoc.nodeName}
                  {activeDoc.owner.role ? ` · ${activeDoc.owner.role}` : ''}
                </div>
              </div>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {canEdit && activeDoc.id != null && activeDoc.hasContent && (
                  <>
                    {(activeDoc.status === 'draft' || activeDoc.status === 'pending' || activeDoc.status === 'returned') && (
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid="single-doc-submit-btn"
                        disabled={savingAction}
                        onClick={() => void handleSingleDocStatus('submitted')}
                      >
                        <Send size={13} aria-hidden="true" />
                        <span>提审</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      data-testid="single-doc-verify-btn"
                      disabled={savingAction}
                      onClick={() => void handleSingleDocStatus('verified')}
                    >
                      <Check size={13} aria-hidden="true" />
                      <span>核验通过</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="single-doc-reject-btn"
                      disabled={savingAction}
                      onClick={() => void handleSingleDocStatus('blocked')}
                    >
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>退回</span>
                    </Button>
                  </>
                )}
                {(activeDoc.attachments.length > 0 || activeDoc.hasMarkdown) && (
                  <Button
                    size="sm"
                    variant="outline"
                    data-testid="single-doc-download-btn"
                    onClick={handleDownloadActive}
                  >
                    <Download size={13} aria-hidden="true" />
                    <span>下载原文件</span>
                  </Button>
                )}
              </div>
            </div>

            {actionNotice && (
              <div role="status" data-testid="single-doc-notice" style={{ fontSize: 12.5, color: 'var(--foreground)', padding: '8px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--muted)' }}>
                {actionNotice}
              </div>
            )}
            {actionError && (
              <div role="alert" data-testid="single-doc-error" style={{ fontSize: 12.5, color: 'var(--destructive)', padding: '8px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--muted)' }}>
                {actionError}
              </div>
            )}

            {/* Attachment switcher when multiple files or both markdown + attachments exist */}
            {(activeDoc.attachments.length > 1 || (activeDoc.hasMarkdown && activeDoc.attachments.length > 0)) && (
              <div role="group" aria-label="附件切换" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {activeDoc.hasMarkdown && (
                  <button
                    type="button"
                    aria-pressed={!selectedAttachmentId}
                    onClick={() => setSelectedAttachmentId(undefined)}
                    style={{
                      height: 26,
                      padding: '0 10px',
                      borderRadius: 999,
                      border: '1px solid var(--border)',
                      background: !selectedAttachmentId ? 'var(--primary)' : 'var(--card)',
                      color: !selectedAttachmentId ? 'var(--primary-foreground)' : 'var(--foreground)',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    Markdown 正文
                  </button>
                )}
                {activeDoc.attachments.map((att) => {
                  const selected = selectedAttachmentId === att.id;
                  return (
                    <button
                      key={att.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedAttachmentId(att.id)}
                      style={{
                        height: 26,
                        padding: '0 10px',
                        borderRadius: 999,
                        border: '1px solid var(--border)',
                        background: selected ? 'var(--primary)' : 'var(--card)',
                        color: selected ? 'var(--primary-foreground)' : 'var(--foreground)',
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      {att.filename}
                    </button>
                  );
                })}
              </div>
            )}

            <DeliverablePreviewBody
              projectId={projectId}
              deliverableId={activeDoc.id}
              deliverableName={activeDoc.deliverableName}
              attachmentId={activeAttachment?.id}
              attachmentFilename={activeAttachment?.filename}
              hasContent={activeDoc.hasContent}
              inlineMarkdown={!activeAttachment && activeDoc.hasMarkdown ? activeDoc.contentMarkdown : undefined}
              onDownload={handleDownloadActive}
            />
          </div>
        )}
      </main>
    </div>
  );
}
