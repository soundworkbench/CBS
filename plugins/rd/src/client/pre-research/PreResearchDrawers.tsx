import type { APIClientLike } from '@nocobase/client';
import { DownloadOriginal, HtmlPreview } from './PreResearchFile';
import React from 'react';
import { ExternalLink, FileText, Lock, ShieldCheck, X } from 'lucide-react';
import {
  formatBytesCompact,
  type PreResearchDocumentItem,
  type PreResearchTopicSummary,
} from './preResearchApi';

export const ISOLATION_RULES: readonly string[] = [
  '入口动态准入：仅授权负责人动态挂载左侧「技术预研」菜单，非负责人零入口可见。',
  '独立接口鉴权：每次请求均在服务端校验负责人权限，越权直接返回锁定空态。',
  '全局检索隔离：严禁向全局搜索与命令面板注入任何预研课题或文档索引。',
  '待办消息隔离：不向跨台待办计数、提醒与公开看板推送任何预研条目。',
  '受控沙箱阅读：在线 HTML 资料强制受控沙箱渲染，禁用同源脚本访问权限。',
];

export function IsolationInfoPopover({ onClose }: { onClose: () => void }) {
  return (
    <div
      className="pr-isolation-popover"
      role="dialog"
      aria-label="技术预研全链路隔离说明"
      data-pr-isolation-popover="true"
    >
      <div className="pr-isolation-head">
        <span className="pr-isolation-title">
          <Lock size={14} aria-hidden="true" />
          全链路隔离保护机制（5 项）
        </span>
        <button
          type="button"
          className="pr-btn pr-btn--ghost pr-btn--sm"
          aria-label="关闭隔离说明"
          onClick={onClose}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <ul className="pr-isolation-list">
        {ISOLATION_RULES.map((rule, idx) => (
          <li key={idx} className="pr-isolation-item">
            <span className="pr-isolation-dot" aria-hidden="true" />
            <span>{rule}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface TopicQuickDrawerProps {
  topic: PreResearchTopicSummary | null;
  onClose: () => void;
  onOpenDetailPage: (topicKey: string) => void;
}

export function TopicQuickDrawer({
  topic,
  onClose,
  onOpenDetailPage,
}: TopicQuickDrawerProps) {
  if (!topic) return null;

  return (
    <div
      className="pr-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`课题快速预览：${topic.title}`}
      data-pr-topic-drawer="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pr-drawer-panel" style={{ width: 680 }}>
        <div className="pr-drawer-head">
          <div style={{ minWidth: 0 }}>
            <div className="pr-badges" style={{ marginBottom: 4 }}>
              <span className="pr-tag pr-tag--brand">{topic.domainLabel}</span>
              <span className="pr-tag">{topic.trl}</span>
              <span className="pr-status-dot-wrap">
                <span
                  className={`pr-status-dot ${
                    topic.statusTone === 'warn'
                      ? 'pr-status-dot--warn'
                      : topic.statusTone === 'muted'
                        ? 'pr-status-dot--muted'
                        : ''
                  }`}
                />
                {topic.statusLabel}
              </span>
            </div>
            <h3 className="pr-card-title">{topic.title}</h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="pr-btn pr-btn--primary pr-btn--sm"
              data-pr-drawer-open-topic="true"
              onClick={() => onOpenDetailPage(topic.topicKey)}
            >
              <ExternalLink size={13} aria-hidden="true" />
              打开独立详情页
            </button>
            <button
              type="button"
              className="pr-btn pr-btn--ghost pr-btn--sm"
              aria-label="关闭快速预览抽屉"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="pr-drawer-body">
          <div className="pr-section-card" style={{ marginBottom: 0 }}>
            <div className="pr-section-title" style={{ marginBottom: 6 }}>课题定位</div>
            <p className="pr-positioning">{topic.positioning || '暂无定位说明。'}</p>
          </div>

          <div className="pr-section-card" style={{ marginBottom: 0 }}>
            <div className="pr-section-title" style={{ marginBottom: 10 }}>核心实测指标</div>
            {topic.coreMetrics.length === 0 ? (
              <div className="pr-positioning">暂无核心指标。</div>
            ) : (
              <div className="pr-metrics-strip">
                {topic.coreMetrics.slice(0, 6).map((m, idx) => (
                  <div key={idx} className="pr-metric-mini">
                    <span className="pr-metric-mini-label">{m.label}</span>
                    <span className="pr-metric-mini-val">{m.value}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pr-kv-grid">
            <div className="pr-kv-item">
              <div className="pr-kv-label">原始资料统计</div>
              <div className="pr-kv-val">{topic.docSummary || `${topic.docCount} 份受控资料`}</div>
            </div>
            <div className="pr-kv-item">
              <div className="pr-kv-label">专利与盲审摘要</div>
              <div className="pr-kv-val">
                {topic.patentSummary || `${topic.patentCount} 项核心卡位`}
                {topic.reviewSummary ? ` · ${topic.reviewSummary}` : ''}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface DocQuickDrawerProps {
  apiClient?: APIClientLike | null;
  doc: PreResearchDocumentItem | null;
  onClose: () => void;
  onOpenReaderPage: (docKey: string) => void;
}

export function DocQuickDrawer({
  apiClient,
  doc,
  onClose,
  onOpenReaderPage,
}: DocQuickDrawerProps) {
  if (!doc) return null;

  return (
    <div
      className="pr-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`资料快捷预览：${doc.title}`}
      data-pr-doc-drawer="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pr-drawer-panel" style={{ width: 720 }}>
        <div className="pr-drawer-head">
          <div style={{ minWidth: 0 }}>
            <div className="pr-badges" style={{ marginBottom: 4 }}>
              <span className="pr-tag pr-tag--brand">{doc.format.toUpperCase()}</span>
              {doc.version && <span className="pr-tag">{doc.version}</span>}
              <span className="pr-tag">{doc.topicTitle}</span>
            </div>
            <h3 className="pr-card-title">{doc.title}</h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="pr-btn pr-btn--primary pr-btn--sm"
              data-pr-drawer-open-doc="true"
              onClick={() => onOpenReaderPage(doc.docKey)}
            >
              <ExternalLink size={13} aria-hidden="true" />
              独立阅读页
            </button>
            <DownloadOriginal doc={doc} apiClient={apiClient} />
            <button
              type="button"
              className="pr-btn pr-btn--ghost pr-btn--sm"
              aria-label="关闭资料快捷预览抽屉"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="pr-drawer-body">
          {doc.isInlineHtml && <HtmlPreview key={doc.docKey} doc={doc} apiClient={apiClient} />}
          <div className="pr-kv-grid">
            <div className="pr-kv-item">
              <div className="pr-kv-label">所属分类</div>
              <div className="pr-kv-val">{doc.category}</div>
            </div>
            <div className="pr-kv-item">
              <div className="pr-kv-label">文件体积</div>
              <div className="pr-kv-val">{formatBytesCompact(doc.sizeBytes, doc.sizeLabel)}</div>
            </div>
            <div className="pr-kv-item">
              <div className="pr-kv-label">完整性校验</div>
              <div className="pr-kv-val" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <ShieldCheck size={14} aria-hidden="true" />
                {doc.sha256Verified ? 'SHA-256 已校验' : '待校验'}
              </div>
            </div>
            <div className="pr-kv-item">
              <div className="pr-kv-label">更新时间</div>
              <div className="pr-kv-val">{doc.updatedAt || '—'}</div>
            </div>
          </div>

          {doc.sha256 && (
            <div className="pr-kv-item">
              <div className="pr-kv-label">SHA-256 摘要</div>
              <div className="pr-kv-val">{doc.sha256}</div>
            </div>
          )}

          <div className="pr-section-card" style={{ marginBottom: 0 }}>
            <div className="pr-section-title" style={{ marginBottom: 6, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FileText size={14} aria-hidden="true" />
              资料摘要
            </div>
            <p className="pr-positioning">
              {doc.summary || doc.archiveScope || '点击右上角「独立阅读页」进入满幅沉浸式阅读视图。'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
