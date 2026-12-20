import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { Archive, ArrowLeft, Download, Lock, ShieldCheck } from 'lucide-react';
import {
  buildPreResearchDownloadUrl,
  buildPreResearchHtmlUrl,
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
  const [iframeLoading, setIframeLoading] = useState(true);
  const [iframeError, setIframeError] = useState(false);

  const loadMeta = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIframeLoading(true);
    setIframeError(false);
    try {
      const data = await fetchPreResearchDocumentMeta(docKey, apiClient);
      setMeta(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载资料元信息失败');
    } finally {
      setLoading(false);
    }
  }, [docKey, apiClient]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const downloadUrl = buildPreResearchDownloadUrl(docKey);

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
          <a
            className="pr-btn pr-btn--primary pr-btn--sm"
            href={downloadUrl}
            download
            data-pr-download-original="true"
          >
            <Download size={13} aria-hidden="true" />
            下载原件
          </a>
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
              <button type="button" className="pr-btn pr-btn--sm" style={{ marginTop: 12 }} onClick={() => void loadMeta()}>
                重试
              </button>
            </div>
          </div>
        ) : meta ? (
          meta.isInlineHtml ? (
            <div className="pr-iframe-wrap" data-pr-html-viewport="true">
              {iframeLoading && !iframeError && (
                <div className="pr-empty-box" role="status" style={{ margin: 24 }}>
                  正在受控沙箱中加载 HTML 资料…
                </div>
              )}
              {iframeError ? (
                <div className="pr-empty-box" role="alert" style={{ margin: 24 }}>
                  <div>在线 HTML 视图加载失败，请重试或直接下载原件查看。</div>
                  <div style={{ marginTop: 12, display: 'inline-flex', gap: 8 }}>
                    <button
                      type="button"
                      className="pr-btn pr-btn--sm"
                      onClick={() => {
                        setIframeError(false);
                        setIframeLoading(true);
                      }}
                    >
                      重试加载
                    </button>
                    <a className="pr-btn pr-btn--primary pr-btn--sm" href={downloadUrl} download>
                      下载原件
                    </a>
                  </div>
                </div>
              ) : (
                <iframe
                  className="pr-iframe"
                  title={meta.title}
                  sandbox="allow-scripts"
                  src={buildPreResearchHtmlUrl(meta.docKey)}
                  onLoad={() => setIframeLoading(false)}
                  onError={() => {
                    setIframeLoading(false);
                    setIframeError(true);
                  }}
                />
              )}
            </div>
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
                  <a className="pr-btn pr-btn--primary" href={downloadUrl} download>
                    <Download size={14} aria-hidden="true" />
                    一键下载原件
                  </a>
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
