import React from 'react';
import { CheckCircle2, Database as DbIcon, RefreshCw } from 'lucide-react';
import type { FeishuSunsetReadinessReport } from '../../shared/wave4-readiness/index';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatShortDateTime,
  SUNSET_STATUS_DOT_COLOR,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './wave4ReadinessStyles';

export interface FeishuSunsetTabProps {
  report: FeishuSunsetReadinessReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

export function FeishuSunsetTab({
  report,
  loading,
  error,
  onRefresh,
}: FeishuSunsetTabProps) {
  const breakdown = report?.projectBreakdown;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top Score & Integrity Header */}
      <div
        style={{
          ...CARD_STYLE,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div style={{ fontSize: 12, color: TEXT_MUTED }}>飞书项目研发空间退场总就绪度（100% 实时库表计算）</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, marginTop: 6 }}>
            <span
              data-testid="feishu-sunset-score"
              style={{ fontSize: 34, fontWeight: 700, color: TEXT_PRIMARY }}
            >
              {report ? `${report.overallScore}%` : '—'}
            </span>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--cs-info-fg)' }}>
              {report?.readinessLabel ?? '正在聚合现网库表数据...'}
            </span>
          </div>
          {report && (
            <div style={{ fontSize: 12, color: TEXT_SECONDARY, marginTop: 6 }}>
              {report.dataIntegrityNote}（统计时间：{formatShortDateTime(report.computedAt)}）
            </div>
          )}
        </div>

        <button type="button" onClick={onRefresh} style={BTN_SECONDARY_STYLE} disabled={loading}>
          <RefreshCw size={14} /> 实时重算就绪度
        </button>
      </div>

      {error && (
        <div
          style={{
            padding: '10px 14px',
            borderRadius: 8,
            border: '1px solid var(--cs-border)',
            background: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      {/* Legacy Feishu Projects vs Native IPD Engine Projects Breakdown */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        <div style={CARD_STYLE}>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>存量飞书同步老项目（自然收尾中）</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: TEXT_PRIMARY, marginTop: 6 }}>
            {breakdown?.legacyFeishuOpenCount ?? 0}
            <span style={{ fontSize: 13, fontWeight: 500, color: TEXT_MUTED, marginLeft: 6 }}>
              / 共 {breakdown?.legacyFeishuTotalCount ?? 0} 个
            </span>
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 4 }}>
            已自然结项：{breakdown?.legacyFeishuClosedCount ?? 0} 个（严禁再于飞书新建项目）
          </div>
        </div>

        <div style={CARD_STYLE}>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>原生 IPD 引擎新项目</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: 'var(--cs-info-fg)', marginTop: 6 }}>
            {breakdown?.nativeProjectCount ?? 0}
            <span style={{ fontSize: 13, fontWeight: 500, color: TEXT_MUTED, marginLeft: 6 }}>
              个（在研 {breakdown?.nativeOpenCount ?? 0}）
            </span>
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 4 }}>
            已结项原生项目：{breakdown?.nativeClosedCount ?? 0} 个
          </div>
        </div>

        <div style={CARD_STYLE}>
          <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>生产在管研发项目总数</div>
          <div style={{ fontSize: 26, fontWeight: 700, color: TEXT_PRIMARY, marginTop: 6 }}>
            {breakdown?.totalProductionProjects ?? 0}
          </div>
          <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 4 }}>
            已自动剔除测试项目：{breakdown?.testProjectCount ?? 0} 个
          </div>
        </div>
      </div>

      {/* 6 Real-Time Sunset Verification Checks */}
      <div style={CARD_STYLE}>
        <div style={{ fontSize: 14, fontWeight: 600, color: TEXT_PRIMARY, marginBottom: 12 }}>
          6 项飞书项目退场核验项实时达标明细
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 12 }}>
          {(report?.checks ?? []).map((item) => (
            <div
              key={item.key}
              data-testid={`sunset-check-${item.key}`}
              style={{
                padding: 14,
                borderRadius: 8,
                border: `1px solid ${BORDER_SUBTLE}`,
                background: SURFACE_MUTED,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: SUNSET_STATUS_DOT_COLOR[item.status],
                    }}
                  />
                  {item.label}
                </div>
                <span style={{ fontSize: 14, fontWeight: 700, color: TEXT_PRIMARY }}>
                  {item.attainmentRate}%
                </span>
              </div>

              <div style={{ height: 6, borderRadius: 999, background: 'var(--cs-border-subtle)', overflow: 'hidden' }}>
                <div
                  style={{
                    height: '100%',
                    width: `${Math.min(100, Math.max(0, item.attainmentRate))}%`,
                    background: SUNSET_STATUS_DOT_COLOR[item.status],
                    borderRadius: 999,
                  }}
                />
              </div>

              <div style={{ fontSize: 12, color: TEXT_SECONDARY }}>{item.evidenceText}</div>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: TEXT_MUTED }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <DbIcon size={12} /> 实表：{item.sourceTable}
                </span>
                <span>
                  达标比：{item.numerator}/{item.denominator} · 权重 {item.weight}%
                </span>
              </div>
            </div>
          ))}
        </div>
        {!loading && (!report || report.checks.length === 0) && (
          <div style={{ padding: 20, textAlign: 'center', color: TEXT_MUTED, fontSize: 13 }}>
            暂无退场核验数据。
          </div>
        )}
      </div>

      {report && report.blockingReasons.length > 0 && (
        <div
          data-testid="feishu-sunset-blockers"
          style={{
            padding: '12px 16px',
            borderRadius: 10,
            border: '1px solid var(--cs-border)',
            background: 'var(--cs-warning-bg)',
            color: 'var(--cs-warning-fg)',
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 4 }}>
            当前退场阻断项（{report.blockingReasons.length} 项未满足退场门槛）：
          </div>
          {report.blockingReasons.map((reason, idx) => (
            <div key={idx}>• {reason}</div>
          ))}
        </div>
      )}

      {report?.readinessLevel === 'ready_to_sunset' && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 10,
            border: '1px solid var(--cs-border)',
            background: 'var(--cs-success-bg)',
            color: 'var(--cs-success-fg)',
            fontSize: 13,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <CheckCircle2 size={16} /> 全部 6 项退场核验项已达标且无在研存量飞书项目，可安排飞书项目研发空间只读归档与退场评审。
        </div>
      )}
    </div>
  );
}
