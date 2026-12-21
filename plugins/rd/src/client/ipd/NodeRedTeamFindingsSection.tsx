/**
 * Read-only AI Red-Team Review Findings section for IPD workflow node drawers.
 * Strictly never mutates engineer deliverable content or human final review status.
 */

import React from 'react';
import { PlusCircle } from 'lucide-react';
import type { IpdIssueCreateInput, IpdIssueSeverity } from '../../shared/ipd-ops/types.js';
import {
  formatIpdTimestamp,
  type IpdReviewFindingItem,
  type IpdReviewFindingRecord,
  type IpdReviewVerdictSuggestion,
} from './ipdClientTypes.js';
import {
  cardSurfaceStyle,
  compactButtonStyle,
  IPD_TOKENS,
  sectionCardStyle,
  sectionHeaderStyle,
  sectionTitleStyle,
} from './ipdStyles.js';
import { SafeMarkdownPreview } from './SafeMarkdownPreview.js';

export const agentTextCapsuleStyle = (color: string): React.CSSProperties => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1px 7px',
  borderRadius: '3px',
  border: `1px solid ${IPD_TOKENS.border}`,
  backgroundColor: IPD_TOKENS.surfaceSubtle,
  color,
  fontSize: '11px',
  fontWeight: 500,
  lineHeight: '18px',
  whiteSpace: 'nowrap',
});

function getVerdictLamp(verdict: IpdReviewVerdictSuggestion): { label: string; color: string } {
  if (verdict === 'ready') return { label: '建议上会', color: IPD_TOKENS.okText };
  if (verdict === 'veto_blocked') return { label: '命中否决', color: IPD_TOKENS.errText };
  return { label: '有条件推进', color: IPD_TOKENS.warnText };
}

export function normalizeFindingSeverity(raw: unknown): IpdIssueSeverity {
  const val = String(raw ?? '').trim().toUpperCase();
  if (val === 'S0' || val === 'P0' || val === 'BLOCKER' || val === 'CRITICAL' || val === '严重') return 'S0';
  if (val === 'S1' || val === 'P1' || val === 'HIGH' || val === '高') return 'S1';
  if (val === 'S2' || val === 'P2' || val === 'MEDIUM' || val === '中') return 'S2';
  return 'S3';
}

export function buildIssueDraftFromFinding(
  projectId: string,
  nodeName: string,
  finding: IpdReviewFindingItem,
  idx: number,
): IpdIssueCreateInput {
  const domain = String(finding.domain ?? finding.discipline ?? '综合评审').trim();
  const titleCore = String(finding.title ?? finding.description ?? `质询项 #${idx + 1}`).trim();
  const evidence = String(finding.quantitative_evidence ?? finding.evidence ?? '').trim();
  const remediation = String(finding.remediation ?? finding.suggestion ?? '').trim();
  const severity = normalizeFindingSeverity(finding.severity);
  const priority = severity === 'S0' ? 'P0' : severity === 'S1' ? 'P1' : 'P2';
  const details = [
    `来源节点：${nodeName}`,
    `专业域：${domain}`,
    evidence ? `定量证据：${evidence}` : '',
    remediation ? `整改建议：${remediation}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    projectId,
    sourceType: 'risk',
    priority,
    severity,
    title: `[评审质询][${domain}] ${titleCore}`.slice(0, 240),
    reproSteps: details.slice(0, 4000),
    rootCause: remediation.slice(0, 4000),
  };
}

export interface NodeRedTeamFindingsSectionProps {
  latestFinding: IpdReviewFindingRecord | null;
  convertingIdx: number | null;
  convertedMap: Record<number, string>;
  onConvertFinding: (finding: IpdReviewFindingItem, idx: number) => void;
}

export function NodeRedTeamFindingsSection({
  latestFinding,
  convertingIdx,
  convertedMap,
  onConvertFinding,
}: NodeRedTeamFindingsSectionProps) {
  return (
    <section style={sectionCardStyle} data-testid="node-redteam-findings-section">
      <div style={sectionHeaderStyle}>
        <span style={sectionTitleStyle}>AI 红队质询单</span>
        {latestFinding && (
          <span
            data-testid="redteam-verdict-lamp"
            style={agentTextCapsuleStyle(getVerdictLamp(latestFinding.verdictSuggestion).color)}
          >
            {getVerdictLamp(latestFinding.verdictSuggestion).label}
          </span>
        )}
      </div>

      {!latestFinding ? (
        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
          暂无红队评审记录。交付件提审后可点击「请求 AI 评审」生成质询单。
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ fontSize: '11px', color: IPD_TOKENS.textMuted }}>
            批次 {latestFinding.runId}
            {latestFinding.createdAt ? ` · ${formatIpdTimestamp(latestFinding.createdAt)}` : ''}
          </div>

          <div
            data-testid="redteam-summary-box"
            style={{
              padding: '7px 9px',
              border: `1px solid ${IPD_TOKENS.border}`,
              borderRadius: IPD_TOKENS.radius,
              backgroundColor: IPD_TOKENS.surfaceSubtle,
            }}
          >
            <SafeMarkdownPreview content={latestFinding.summaryMarkdown} emptyText="无总体简报。" />
          </div>

          {latestFinding.findings.length === 0 ? (
            <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>本轮未提出具体质询项。</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {latestFinding.findings.map((finding, idx) => {
                const sevText = String(finding.severity ?? '中').trim();
                const sevNorm = normalizeFindingSeverity(finding.severity);
                const sevColor =
                  sevNorm === 'S0' || sevNorm === 'S1'
                    ? IPD_TOKENS.errText
                    : sevNorm === 'S2'
                      ? IPD_TOKENS.warnText
                      : IPD_TOKENS.textMuted;
                const domain = String(finding.domain ?? finding.discipline ?? '综合').trim();
                const title = String(finding.title ?? finding.description ?? `质询项 #${idx + 1}`).trim();
                const evidence = String(finding.quantitative_evidence ?? finding.evidence ?? '').trim();
                const remediation = String(finding.remediation ?? finding.suggestion ?? '').trim();
                const convertedLabel = convertedMap[idx];

                return (
                  <div
                    key={String(finding.id ?? idx)}
                    data-testid={`redteam-finding-item-${idx}`}
                    style={{
                      ...cardSurfaceStyle,
                      padding: '8px 10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '5px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={agentTextCapsuleStyle(sevColor)}>{sevText}</span>
                        <span style={agentTextCapsuleStyle(IPD_TOKENS.textSecondary)}>{domain}</span>
                      </div>
                      {convertedLabel ? (
                        <span
                          data-testid={`redteam-finding-converted-${idx}`}
                          style={agentTextCapsuleStyle(IPD_TOKENS.okText)}
                        >
                          已转建 {convertedLabel}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="cry-ipd-btn-secondary"
                          data-testid={`redteam-convert-issue-${idx}`}
                          disabled={convertingIdx !== null}
                          onClick={() => onConvertFinding(finding, idx)}
                          style={{ ...compactButtonStyle, height: '24px', fontSize: '11.5px' }}
                        >
                          <PlusCircle size={11} />
                          {convertingIdx === idx ? '转建中...' : '转建问题单'}
                        </button>
                      )}
                    </div>

                    <div style={{ fontSize: '12.5px', fontWeight: 500, color: IPD_TOKENS.textPrimary }}>
                      {title}
                    </div>

                    {evidence && (
                      <div style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted, lineHeight: 1.45 }}>
                        定量证据：{evidence}
                      </div>
                    )}

                    {remediation && (
                      <div style={{ fontSize: '11.5px', color: IPD_TOKENS.textSecondary, lineHeight: 1.45 }}>
                        整改建议：{remediation}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
