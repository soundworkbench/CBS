import React, { useState } from 'react';
import { Check, Copy, Download, FileText, History, Printer } from 'lucide-react';
import {
  AI_PREREVIEW_VERDICT_LABELS, AI_PREREVIEW_STAGE_LABELS,
  type AiPrereviewRunRecord,
} from '../../shared/ai-prereview/index';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatRunTimestamp,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TrafficLightDot,
  VERDICT_THEME,
} from './aiPrereviewStyles';

export interface AiPrereviewBriefViewProps {
  briefMarkdown: string;
  briefSafeText: string;
  briefCsv: string;
  activeRun: AiPrereviewRunRecord | null;
  history: AiPrereviewRunRecord[];
  loadingHistory: boolean;
  onSelectHistoryRun: (runId: number | string) => void;
  onToast?: (msg: string) => void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  if (typeof document !== 'undefined') {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand?.('copy') ?? false;
    document.body.removeChild(el);
    return ok;
  }
  return false;
}

export function AiPrereviewBriefView({
  briefMarkdown,
  briefSafeText,
  briefCsv,
  activeRun,
  history,
  loadingHistory,
  onSelectHistoryRun,
  onToast,
}: AiPrereviewBriefViewProps) {
  const [copiedMode, setCopiedMode] = useState<'md' | 'csv' | null>(null);

  const handleCopy = async (mode: 'md' | 'csv') => {
    const content = mode === 'csv' ? briefCsv || briefSafeText : briefMarkdown;
    if (!content) return;
    await copyText(content);
    setCopiedMode(mode);
    onToast?.(
      mode === 'csv'
        ? '已复制按单元格防公式注入转义的 CSV 表格'
        : '已复制一页纸高管简报 Markdown',
    );
    setTimeout(() => {
      setCopiedMode((cur) => (cur === mode ? null : cur));
    }, 1800);
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)', gap: 14 }}>
      <section style={CARD_STYLE} aria-label="一页纸高管评审简报预览">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <FileText size={16} color={TEXT_PRIMARY} />
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
              一页纸高管评审简报
            </h3>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="ai-prereview-copy-md"
              style={BTN_SECONDARY_STYLE}
              disabled={!briefMarkdown}
              onClick={() => void handleCopy('md')}
            >
              {copiedMode === 'md' ? <Check size={14} /> : <Copy size={14} />}
              {copiedMode === 'md' ? '已复制 Markdown' : '复制 Markdown'}
            </button>
            <button
              type="button"
              data-testid="ai-prereview-copy-safe"
              style={BTN_SECONDARY_STYLE}
              disabled={!briefMarkdown}
              onClick={() => void handleCopy('csv')}
            >
              {copiedMode === 'csv' ? <Check size={14} /> : <Download size={14} />}
              {copiedMode === 'csv' ? '已复制安全 CSV' : '防注入 CSV 导出'}
            </button>
            <button
              type="button"
              data-testid="ai-prereview-print"
              style={BTN_SECONDARY_STYLE}
              disabled={!briefMarkdown}
              onClick={handlePrint}
            >
              <Printer size={14} />
              打印简报
            </button>
          </div>
        </div>

        {briefMarkdown ? (
          <pre
            data-testid="ai-prereview-brief-preview"
            style={{
              margin: 0,
              padding: 14,
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              color: TEXT_PRIMARY,
              fontSize: 12,
              lineHeight: 1.65,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              maxHeight: 420,
              overflowY: 'auto',
            }}
          >
            {briefMarkdown}
          </pre>
        ) : (
          <div
            style={{
              padding: 20,
              borderRadius: 8,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              color: TEXT_MUTED,
              fontSize: 13,
              textAlign: 'center',
            }}
          >
            选择项目与评审关口后，点击「执行实时预审」自动生成一页纸高管简报。
          </div>
        )}
      </section>

      <aside style={CARD_STYLE} aria-label="预审历史留痕">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <History size={16} color={TEXT_PRIMARY} />
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
            历史预审留痕 ({history.length})
          </h3>
        </div>

        {loadingHistory ? (
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>正在加载历史留痕…</div>
        ) : history.length === 0 ? (
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>暂无历史预审留痕记录。</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 420, overflowY: 'auto' }}>
            {history.map((item) => {
              const theme = VERDICT_THEME[item.overall_verdict];
              const selected = activeRun?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`ai-prereview-history-item-${item.id}`}
                  onClick={() => onSelectHistoryRun(item.id)}
                  style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: selected ? '1px solid var(--cs-brand)' : BORDER_SUBTLE,
                    backgroundColor: selected ? SURFACE_MUTED : SURFACE_BASE,
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
                      {item.project_code} · {AI_PREREVIEW_STAGE_LABELS[item.stage_code] ?? item.stage_code}
                    </span>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 12,
                        fontWeight: 600,
                        color: theme.text,
                      }}
                    >
                      <TrafficLightDot color={theme.dot} />
                      {item.readiness_score} 分
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                    {AI_PREREVIEW_VERDICT_LABELS[item.overall_verdict]} · 否决未过 {item.veto_fail_count} 项
                  </div>
                  <div style={{ fontSize: 12, color: TEXT_MUTED }}>
                    {item.actor_name} · {formatRunTimestamp(item.created_at)}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>
    </div>
  );
}
