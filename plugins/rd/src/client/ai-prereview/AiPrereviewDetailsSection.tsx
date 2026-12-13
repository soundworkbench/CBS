import React from 'react';
import { CheckCircle2, Database as DbIcon, ShieldAlert } from 'lucide-react';
import type {
  AiPrereviewFinding,
  AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  ProvenanceTag,
  SEVERITY_THEME,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './aiPrereviewStyles';

export type FindingFilter = 'ALL' | 'BLOCKERS' | 'EMPTY_TABLES';

const VETO_BADGE_MAP: Record<
  AiPrereviewVetoItem['verdict'],
  { label: string; bg: string; border: string; color: string }
> = {
  pass: { label: '通过', bg: 'var(--cs-success-bg)', border: 'var(--cs-border)', color: 'var(--cs-success-fg)' },
  fail: { label: '否决阻断', bg: 'var(--cs-danger-bg)', border: 'var(--cs-border)', color: 'var(--cs-danger-fg)' },
  conditional_pass: { label: '有条件未闭环', bg: 'var(--cs-warning-bg)', border: 'var(--cs-border)', color: 'var(--cs-warning-fg)' },
  pending: { label: '待核验', bg: 'var(--cs-warning-bg)', border: 'var(--cs-border)', color: 'var(--cs-warning-fg)' },
  not_seeded: { label: '缺失核验记录', bg: 'var(--cs-danger-bg)', border: 'var(--cs-border)', color: 'var(--cs-danger-fg)' },
  not_retained: { label: '历史未留存', bg: 'var(--cs-subtle)', border: 'var(--cs-border)', color: 'var(--cs-text)' },
};

export interface AiPrereviewDetailsSectionProps {
  vetoItems: AiPrereviewVetoItem[];
  filteredFindings: AiPrereviewFinding[];
  findingFilter: FindingFilter;
  onFilterChange: (next: FindingFilter) => void;
  recommendedActions: string[];
  hasActiveRun: boolean;
}

export function AiPrereviewDetailsSection({
  vetoItems,
  filteredFindings,
  findingFilter,
  onFilterChange,
  recommendedActions,
  hasActiveRun,
}: AiPrereviewDetailsSectionProps) {
  return (
    <>
      {vetoItems.length > 0 ? (
        <section style={CARD_STYLE} aria-label="9 条一票否决核验表">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldAlert size={16} color="var(--cs-danger-fg)" />
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
              PMO 9 条一票否决护栏核验表
            </h3>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table
              data-testid="ai-prereview-veto-table"
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
            >
              <thead>
                <tr style={{ borderBottom: BORDER_SUBTLE, textAlign: 'left', color: TEXT_MUTED }}>
                  <th style={{ padding: '8px 10px' }}>阶段</th>
                  <th style={{ padding: '8px 10px' }}>一票否决条款</th>
                  <th style={{ padding: '8px 10px' }}>核验状态</th>
                  <th style={{ padding: '8px 10px' }}>真实库表溯源</th>
                </tr>
              </thead>
              <tbody>
                {vetoItems.map((item) => {
                  const badge = VETO_BADGE_MAP[item.verdict];
                  return (
                    <tr key={item.itemKey} style={{ borderBottom: BORDER_SUBTLE }}>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap', color: TEXT_SECONDARY }}>
                        {item.stage}
                      </td>
                      <td style={{ padding: '8px 10px', color: TEXT_PRIMARY, fontWeight: 500 }}>
                        {item.title}
                      </td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: 999,
                            border: `1px solid ${badge.border}`,
                            backgroundColor: badge.bg,
                            color: badge.color,
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                        <ProvenanceTag
                          sourceTable={item.sourceTable}
                          sourceId={item.sourceId}
                          sourceRecordId={item.sourceRecordId}
                          diagnosticFlag={item.diagnosticFlag}
                          isEmpty={!item.sourceRecordId}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {hasActiveRun ? (
        <section style={CARD_STYLE} aria-label="真实库表溯源发现明细">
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
              <DbIcon size={16} color={TEXT_PRIMARY} />
              <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY }}>
                发现明细与零幻觉溯源 ({filteredFindings.length})
              </h3>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {(
                [
                  ['ALL', '全部'],
                  ['BLOCKERS', '仅看否决/阻断'],
                  ['EMPTY_TABLES', '仅看空表标注'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  style={{
                    ...BTN_SECONDARY_STYLE,
                    backgroundColor: findingFilter === key ? SURFACE_MUTED : SURFACE_BASE,
                    border: findingFilter === key ? '1px solid var(--cs-brand)' : BORDER_SUBTLE,
                  }}
                  onClick={() => onFilterChange(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredFindings.length === 0 ? (
            <div
              style={{
                padding: 16,
                borderRadius: 8,
                border: BORDER_SUBTLE,
                backgroundColor: 'var(--cs-success-bg)',
                color: 'var(--cs-success-fg)',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <CheckCircle2 size={15} />
              <span>当前筛选条件下未发现风险或阻断条目。</span>
            </div>
          ) : (
            <div data-testid="ai-prereview-findings-list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filteredFindings.map((f) => {
                const sev = SEVERITY_THEME[f.severity];
                return (
                  <div
                    key={f.findingId}
                    data-finding-id={f.findingId}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: BORDER_SUBTLE,
                      backgroundColor: SURFACE_BASE,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: 999,
                            border: `1px solid ${sev.border}`,
                            backgroundColor: sev.bg,
                            color: sev.text,
                            fontSize: 11,
                            fontWeight: 600,
                          }}
                        >
                          {sev.label}
                        </span>
                        <span style={{ fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>{f.title}</span>
                      </div>
                      <ProvenanceTag
                        sourceTable={f.sourceTable}
                        sourceId={f.sourceId}
                        sourceRecordId={f.sourceRecordId}
                        diagnosticFlag={f.diagnosticFlag}
                        isEmpty={f.evidenceStatus === 'empty_table' || !f.sourceRecordId}
                      />
                    </div>
                    <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>{f.evidenceSummary}</div>
                    {f.recommendedAction ? (
                      <div style={{ fontSize: 11, color: TEXT_MUTED }}>
                        责任角色：{f.ownerRole ?? 'PDT经理'} ｜ 建议动作：{f.recommendedAction}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {recommendedActions.length > 0 ? (
            <div style={{ padding: '10px 12px', borderRadius: 8, border: BORDER_SUBTLE, backgroundColor: SURFACE_MUTED }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 4 }}>
                本轮建议动作
              </div>
              <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: TEXT_SECONDARY, lineHeight: 1.6 }}>
                {recommendedActions.map((act, i) => (
                  <li key={i}>{act}</li>
                ))}
              </ol>
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
