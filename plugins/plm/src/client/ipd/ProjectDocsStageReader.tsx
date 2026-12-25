import React, { useEffect, useState } from 'react';
import { Archive, Download, Send } from 'lucide-react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import {
  batchSubmitIpdStageDeliverables,
  downloadDeliverable,
  downloadIpdStageDeliverablesZip,
  fetchIpdProjectDocsList,
} from './ipdEngineApi.js';
import type {
  BatchSubmitStageResultDto,
  ProjectDocItemDto,
  ProjectDocsStageSummaryDto,
} from './ipdClientTypes.js';
import { downloadMarkdownDeliverable } from './DeliverableActions.js';
import { DeliverablePreviewBody, resolveDocStatusPill } from './DeliverablePreviewBody.js';
import { errorText } from '../api/feedback.js';

export interface ProjectDocsStageReaderProps {
  projectId: string;
  stages: ReadonlyArray<ProjectDocsStageSummaryDto>;
  activeStageKey: string;
  onChangeStage: (stageKey: string) => void;
  canEdit: boolean;
  onDataChanged?: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

export function ProjectDocsStageReader({
  projectId,
  stages,
  activeStageKey,
  onChangeStage,
  canEdit,
  onDataChanged,
  onToast,
}: ProjectDocsStageReaderProps) {
  const effectiveStage = activeStageKey || stages.find((s) => s.uploadedCount > 0)?.stageKey || stages[0]?.stageKey || '';
  const stageMeta = stages.find((s) => s.stageKey === effectiveStage);

  const [docs, setDocs] = useState<ProjectDocItemDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeAnchor, setActiveAnchor] = useState<string>('');
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [zipDownloading, setZipDownloading] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchSubmitStageResultDto | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    if (!projectId || !effectiveStage) {
      setDocs([]);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setBatchResult(null);
    setActionError(null);
    fetchIpdProjectDocsList(
      { projectId, stage: effectiveStage, onlyUploaded: true, includeContent: true },
      ctrl.signal,
    )
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setDocs(res.items);
        setActiveAnchor(res.items[0] ? `stage-doc-0` : '');
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(errorText(err, '加载整阶段文档失败'));
        setDocs([]);
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [projectId, effectiveStage, reloadSeq]);

  const handleBatchSubmit = async () => {
    if (!canEdit || !effectiveStage || batchSubmitting) return;
    setBatchSubmitting(true);
    setActionError(null);
    setBatchResult(null);
    try {
      const res = await batchSubmitIpdStageDeliverables({ projectId, stage: effectiveStage });
      setBatchResult(res);
      const summary = `本阶段已批量提审 ${res.submittedCount} 份，跳过 ${res.skippedCount} 份`;
      onToast?.(summary);
      setReloadSeq((n) => n + 1);
      await onDataChanged?.();
    } catch (err) {
      const msg = errorText(err, '本阶段一键批量提审失败');
      setActionError(msg);
      onToast?.(msg);
    } finally {
      setBatchSubmitting(false);
    }
  };

  const handleZipDownload = async () => {
    if (!effectiveStage || zipDownloading) return;
    setZipDownloading(true);
    setActionError(null);
    try {
      await downloadIpdStageDeliverablesZip({
        projectId,
        stage: effectiveStage,
        filename: `${projectId}-${effectiveStage}-docs.zip`,
      });
      onToast?.('本阶段文档压缩包已开始下载');
    } catch (err) {
      const msg = errorText(err, '打包下载本阶段文档失败');
      setActionError(msg);
      onToast?.(msg);
    } finally {
      setZipDownloading(false);
    }
  };

  const scrollToAnchor = (anchorId: string) => {
    setActiveAnchor(anchorId);
    const el = typeof document !== 'undefined' ? document.getElementById(anchorId) : null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      data-testid="project-docs-stage-reader"
      style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, flex: '1 1 auto' }}
    >
      {/* Top stage action header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          padding: '12px 16px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>{stageMeta?.stageLabel || effectiveStage} 整阶段连读</strong>
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
            已上传 {docs.length} 份文档
          </span>
          {stages.length > 1 && (
            <div style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', marginLeft: 4 }}>
              {stages.map((st) => (
                <button
                  key={st.stageKey}
                  type="button"
                  aria-pressed={st.stageKey === effectiveStage}
                  onClick={() => onChangeStage(st.stageKey)}
                  style={{
                    height: 24,
                    padding: '0 8px',
                    borderRadius: 999,
                    border: '1px solid var(--border)',
                    background: st.stageKey === effectiveStage ? 'var(--primary)' : 'var(--muted)',
                    color: st.stageKey === effectiveStage ? 'var(--primary-foreground)' : 'var(--foreground)',
                    fontSize: 12,
                    cursor: 'pointer',
                  }}
                >
                  {st.stageLabel}
                </button>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {canEdit && (
            <Button
              size="sm"
              data-testid="stage-batch-submit-btn"
              disabled={batchSubmitting || !effectiveStage || docs.length === 0}
              onClick={() => void handleBatchSubmit()}
            >
              <Send size={13} aria-hidden="true" />
              <span>{batchSubmitting ? '提审中…' : '本阶段一键批量提审'}</span>
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            data-testid="stage-zip-download-btn"
            disabled={zipDownloading || !effectiveStage || docs.length === 0}
            onClick={() => void handleZipDownload()}
          >
            <Archive size={13} aria-hidden="true" />
            <span>{zipDownloading ? '打包中…' : '打包下载本阶段 (ZIP)'}</span>
          </Button>
        </div>
      </div>

      {batchResult && (
        <div
          role="status"
          data-testid="stage-batch-submit-result"
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--muted)',
            fontSize: 12.5,
            color: 'var(--foreground)',
          }}
        >
          本阶段已批量提审 <strong>{batchResult.submittedCount}</strong> 份，跳过 <strong>{batchResult.skippedCount}</strong> 份。
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          data-testid="stage-action-error"
          style={{
            padding: '10px 14px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--muted)',
            fontSize: 12.5,
            color: 'var(--destructive)',
          }}
        >
          {actionError}
        </div>
      )}

      {loading ? (
        <div role="status" style={{ padding: 28, textAlign: 'center', color: 'var(--muted-foreground)', fontSize: 13 }}>
          正在加载本阶段全部已上传文档…
        </div>
      ) : error ? (
        <div role="alert" style={{ padding: 20, color: 'var(--destructive)', fontSize: 13 }}>
          {error}
        </div>
      ) : docs.length === 0 ? (
        <div
          style={{
            padding: '36px 20px',
            textAlign: 'center',
            color: 'var(--muted-foreground)',
            fontSize: 13,
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--muted)',
          }}
        >
          本阶段暂未上传任何交付件文档。
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) 220px',
            gap: 16,
            alignItems: 'start',
          }}
        >
          {/* Continuous stage document stream */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
            {docs.map((doc, idx) => {
              const anchorId = `stage-doc-${idx}`;
              const pill = resolveDocStatusPill(doc.status, doc.lastVerifiedStatus, doc.hasContent);
              const firstAtt = doc.attachments[0];
              return (
                <article
                  key={`${doc.id ?? doc.nodeKey}-${idx}`}
                  id={anchorId}
                  data-testid={`stage-reader-doc-${idx}`}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    padding: '16px 18px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--border)',
                    background: 'var(--card)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                        {doc.nodeCode || doc.nodeKey} · {doc.nodeName}
                      </span>
                      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--foreground)' }}>
                        {doc.deliverableName}
                      </h3>
                      <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
                    </div>
                    {(firstAtt || doc.contentMarkdown) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (firstAtt) void downloadDeliverable(firstAtt.id, firstAtt.filename, projectId, doc.id);
                          else if (doc.contentMarkdown) downloadMarkdownDeliverable(doc.deliverableName, doc.contentMarkdown);
                        }}
                      >
                        <Download size={12} aria-hidden="true" />
                        <span>下载</span>
                      </Button>
                    )}
                  </div>

                  <DeliverablePreviewBody
                    projectId={projectId}
                    deliverableId={doc.id}
                    deliverableName={doc.deliverableName}
                    attachmentId={!doc.hasMarkdown && firstAtt ? firstAtt.id : undefined}
                    attachmentFilename={!doc.hasMarkdown && firstAtt ? firstAtt.filename : undefined}
                    hasContent={doc.hasContent}
                    inlineMarkdown={doc.hasMarkdown ? doc.contentMarkdown : undefined}
                    compact
                  />
                </article>
              );
            })}
          </div>

          {/* Right-side outline TOC */}
          <nav
            aria-label="本阶段大纲目录"
            data-testid="stage-reader-outline"
            style={{
              position: 'sticky',
              top: 12,
              padding: '12px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              background: 'var(--card)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--foreground)', paddingBottom: 4, borderBottom: '1px solid var(--border)' }}>
              大纲目录（{docs.length}）
            </div>
            {docs.map((doc, idx) => {
              const anchorId = `stage-doc-${idx}`;
              const active = activeAnchor === anchorId;
              return (
                <button
                  key={anchorId}
                  type="button"
                  data-outline-anchor={anchorId}
                  aria-current={active ? 'location' : undefined}
                  onClick={() => scrollToAnchor(anchorId)}
                  style={{
                    border: 0,
                    borderRadius: 'var(--radius-sm, 6px)',
                    padding: '5px 8px',
                    background: active ? 'var(--accent)' : 'transparent',
                    color: active ? 'var(--foreground)' : 'var(--muted-foreground)',
                    fontWeight: active ? 600 : 400,
                    fontSize: 12,
                    textAlign: 'left',
                    cursor: 'pointer',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {idx + 1}. {doc.deliverableName}
                </button>
              );
            })}
          </nav>
        </div>
      )}
    </div>
  );
}
