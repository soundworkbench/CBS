import type { APIClientLike } from '@nocobase/client';
import {
  DetailDrawer,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import { DownloadOriginal, HtmlPreview } from './PreResearchFile';
import React from 'react';
import { ExternalLink, FileText, Lock, ShieldCheck } from 'lucide-react';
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
    <Dialog modal={false} open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        className="pr-isolation-popover"
        aria-label="技术预研全链路隔离说明"
        aria-describedby={undefined}
        data-pr-isolation-popover="true"
        style={{ maxWidth: 520 }}
      >
        <DialogHeader>
          <DialogTitle className="pr-isolation-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Lock size={14} aria-hidden="true" />
            全链路隔离保护机制（5 项）
          </DialogTitle>
        </DialogHeader>
        <ul className="pr-isolation-list">
          {ISOLATION_RULES.map((rule, idx) => (
            <li key={idx} className="pr-isolation-item">
              <span className="pr-isolation-dot" aria-hidden="true" />
              <span>{rule}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export interface TopicQuickDrawerProps {
  topic: PreResearchTopicSummary | null;
  onClose: () => void;
  onOpenDetailPage: (topicKey: string) => void;
}

function useDrawerSessionKey(isOpen: boolean): number {
  const stateRef = React.useRef({ wasOpen: false, key: 0 });
  if (isOpen && !stateRef.current.wasOpen) {
    stateRef.current.key += 1;
  }
  stateRef.current.wasOpen = isOpen;
  return stateRef.current.key;
}

export function TopicQuickDrawer({
  topic,
  onClose,
  onOpenDetailPage,
}: TopicQuickDrawerProps) {
  const isOpen = Boolean(topic);
  const drawerKey = useDrawerSessionKey(isOpen);

  return (
    <DetailDrawer
      key={drawerKey}
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="lg"
      code={topic ? `${topic.domainLabel} · ${topic.trl}` : undefined}
      status={
        topic ? (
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
        ) : undefined
      }
      title={topic?.title ?? ''}
      closeLabel="关闭快速预览抽屉"
      headerExtra={
        topic ? (
          <div className="pr-drawer-actions">
            <div className="pr-badges">
              <span className="pr-tag pr-tag--brand">{topic.domainLabel}</span>
              <span className="pr-tag">{topic.trl}</span>
            </div>
            <button
              type="button"
              className="pr-btn pr-btn--primary pr-btn--sm"
              data-pr-drawer-open-topic="true"
              onClick={() => onOpenDetailPage(topic.topicKey)}
            >
              <ExternalLink size={13} aria-hidden="true" />
              打开独立详情页
            </button>
          </div>
        ) : undefined
      }
    >
      {topic && (
        <div className="pr-drawer-body" data-pr-topic-drawer="true">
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
      )}
    </DetailDrawer>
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
  const isOpen = Boolean(doc);
  const drawerKey = useDrawerSessionKey(isOpen);

  return (
    <DetailDrawer
      key={drawerKey}
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      size="lg"
      code={doc ? `${doc.format.toUpperCase()}${doc.version ? ` · ${doc.version}` : ''}` : undefined}
      status={doc ? <span className="pr-tag">{doc.topicTitle}</span> : undefined}
      title={doc?.title ?? ''}
      closeLabel="关闭资料快捷预览抽屉"
      headerExtra={
        doc ? (
          <div className="pr-drawer-actions">
            <div className="pr-badges">
              <span className="pr-tag pr-tag--brand">{doc.format.toUpperCase()}</span>
              {doc.version && <span className="pr-tag">{doc.version}</span>}
            </div>
            <div className="pr-drawer-action-btns">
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
            </div>
          </div>
        ) : undefined
      }
    >
      {doc && (
        <div className="pr-drawer-body" data-pr-doc-drawer="true">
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
      )}
    </DetailDrawer>
  );
}
