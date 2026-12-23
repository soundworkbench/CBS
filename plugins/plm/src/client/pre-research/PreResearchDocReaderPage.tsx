import { DownloadOriginal, HtmlPreview } from './PreResearchFile';
import React, { useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { Archive, ArrowLeft, Lock, ShieldCheck } from 'lucide-react';
import {
  fetchPreResearchDocumentMeta,
  formatBytesCompact,
  type PreResearchDocumentMeta,
} from './preResearchApi';
import { PreResearchMarkdown } from './PreResearchMarkdown';

export interface PreResearchDocReaderPageProps {
  docKey: string;
  apiClient?: APIClientLike | null;
  onBackToDocs: () => void;
  onOpenTopic: (topicKey: string) => void;
}

export function PreResearchDocReaderPage({
  docKey,
  apiClient,
  onBackToDocs,
  onOpenTopic,
}: PreResearchDocReaderPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<PreResearchDocumentMeta | null>(null);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMeta(null);
    setError(null);
    void fetchPreResearchDocumentMeta(docKey, apiClient).then(data => {
      if (active) setMeta(data);
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : '加载资料元信息失败');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [docKey, apiClient, attempt]);

  return (
    <WorkbenchPage as="section" className="pr-reader-shell" data-pr-doc-reader-page="true" data-doc-key={docKey}>
      <div className="pr-breadcrumb-bar">
        <div className="pr-breadcrumb-left">
          <button
            type="button"
            className="pr-btn pr-btn--sm"
            data-pr-back-docs="true"
            onClick={onBackToDocs}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            返回资料总库
          </button>
          {meta?.topicKey && (
            <button
              type="button"
              className="pr-btn pr-btn--sm"
              data-pr-back-topic="true"
              onClick={() => onOpenTopic(meta.topicKey!)}
            >
              返回所属课题
            </button>
          )}
          <span className="pr-crumb-current">{meta?.title || docKey}</span>
          {meta?.format && <span className="pr-tag pr-tag--brand">{meta.format.toUpperCase()}</span>}
          {meta?.version && <span className="pr-tag">{meta.version}</span>}
          {meta && (
            <span className="pr-tag">{formatBytesCompact(meta.sizeBytes, meta.sizeLabel)}</span>
          )}
          {meta && (
            <span className={`pr-tag ${meta.sha256Verified ? 'pr-tag--ok' : 'pr-tag--warn'}`}>
              <ShieldCheck size={12} aria-hidden="true" />
              {meta.sha256Verified ? 'SHA-256 已校验' : '待校验'}
            </span>
          )}
        </div>
        <div className="pr-header-right">
          <span className="pr-tag pr-tag--brand">
            <Lock size={12} aria-hidden="true" />
            隔离阅读
          </span>
          {meta && <DownloadOriginal doc={meta} apiClient={apiClient} primary />}
        </div>
      </div>

      <div className="pr-reader-viewport">
        {loading && !meta ? (
          <div className="pr-binary-wrap">
            <div className="pr-empty-box" role="status">正在加载资料元信息…</div>
          </div>
        ) : error && !meta ? (
          <div className="pr-binary-wrap">
            <div className="pr-empty-box" role="alert">
              <div>资料加载失败：{error}</div>
              <button type="button" className="pr-btn pr-btn--sm" style={{ marginTop: 12 }} onClick={() => retry(n => n + 1)}>
                重试
              </button>
            </div>
          </div>
        ) : meta ? (
          meta.isInlineHtml ? (
            <HtmlPreview key={meta.docKey} doc={meta} apiClient={apiClient} />
          ) : meta.isBinary ? (
            <div className="pr-binary-wrap" data-pr-binary-archive-card="true">
              <div className="pr-binary-card">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div className="pr-locked-icon">
                    <Archive size={22} aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="pr-section-title">{meta.title}</h2>
                    <div className="pr-crumb-text">二进制工程归档包 · 不支持在线预览，请校验摘要后下载原件</div>
                  </div>
                </div>

                <div className="pr-kv-grid">
                  <div className="pr-kv-item">
                    <div className="pr-kv-label">格式与版本</div>
                    <div className="pr-kv-val">{meta.format.toUpperCase()}{meta.version ? ` · ${meta.version}` : ''}</div>
                  </div>
                  <div className="pr-kv-item">
                    <div className="pr-kv-label">文件体积</div>
                    <div className="pr-kv-val">{formatBytesCompact(meta.sizeBytes, meta.sizeLabel)}</div>
                  </div>
                  <div className="pr-kv-item">
                    <div className="pr-kv-label">SHA-256 校验状态</div>
                    <div className="pr-kv-val">{meta.sha256Verified ? '已通过完整性校验' : '待校验'}</div>
                  </div>
                  <div className="pr-kv-item">
                    <div className="pr-kv-label">所属课题</div>
                    <div className="pr-kv-val">{meta.topicTitle || '—'}</div>
                  </div>
                </div>

                <div className="pr-kv-item">
                  <div className="pr-kv-label">SHA-256 完整摘要</div>
                  <div className="pr-kv-val">{meta.sha256 || '未提供摘要'}</div>
                </div>

                <div className="pr-kv-item">
                  <div className="pr-kv-label">归档范围说明</div>
                  <div className="pr-kv-val">{meta.archiveScope || meta.summary || '工程原始归档包，包含受控版图、封装或仿真交付物。'}</div>
                </div>

                <div>
                  <DownloadOriginal doc={meta} apiClient={apiClient} primary label="一键下载原件" />
                </div>
              </div>
            </div>
          ) : (
            <PreResearchMarkdown content={meta.content || meta.summary || ''} showToc />
          )
        ) : null}
      </div>
    </WorkbenchPage>
  );
}
