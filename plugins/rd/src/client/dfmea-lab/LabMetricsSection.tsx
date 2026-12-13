import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  LAB_OVERALL_RESULT_LABELS,
  LAB_OVERALL_RESULTS,
  LAB_TEST_DOMAIN_LABELS,
  LAB_TEST_DOMAINS,
  type LabMetricsCompareResponse,
  type LabOverallResult,
  type LabTestDomain,
  type LabTestMetricCreateInput,
  type LabTestMetricListFilter,
  type LabTestMetricRecord,
} from '../../shared/dfmea-lab/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatShortDate,
  INPUT_STYLE,
  LAB_RESULT_DOT_COLOR,
  MarginBadge,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './dfmeaLabStyles';
import { LabMetricCreateForm } from './LabMetricCreateForm';

export interface LabMetricsSectionProps {
  rows: LabTestMetricRecord[];
  countsByDomain: Record<LabTestDomain, number>;
  loading: boolean;
  filter: LabTestMetricListFilter;
  comparison: LabMetricsCompareResponse | null;
  comparing: boolean;
  onFilterChange: (patch: Partial<LabTestMetricListFilter>) => void;
  onCreate: (input: LabTestMetricCreateInput) => Promise<void>;
  onCompare: (productSapCode: string, domain?: LabTestDomain) => Promise<void>;
}

export const LabMetricsSection: React.FC<LabMetricsSectionProps> = ({
  rows,
  countsByDomain,
  loading,
  filter,
  comparison,
  comparing,
  onFilterChange,
  onCreate,
  onCompare,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [compareSap, setCompareSap] = useState('');
  const [compareDomain, setCompareDomain] = useState<LabTestDomain | ''>('');

  const handleCreate = async (input: LabTestMetricCreateInput) => {
    setSubmitting(true);
    try {
      await onCreate(input);
      setShowCreate(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompareClick = async () => {
    const sap = compareSap.trim() || rows[0]?.product_sap_code || '';
    if (!sap) return;
    setCompareSap(sap);
    await onCompare(sap, compareDomain || undefined);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          ...CARD_STYLE,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 14px',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <button
            type="button"
            onClick={() => onFilterChange({ test_domain: 'ALL', page: 1 })}
            style={{
              ...BTN_SECONDARY_STYLE,
              backgroundColor:
                !filter.test_domain || filter.test_domain === 'ALL' ? TEXT_PRIMARY : SURFACE_BASE,
              color:
                !filter.test_domain || filter.test_domain === 'ALL' ? 'var(--cs-on-brand)' : TEXT_PRIMARY,
            }}
          >
            全部域
          </button>
          {LAB_TEST_DOMAINS.map((d) => {
            const active = filter.test_domain === d;
            return (
              <button
                key={d}
                type="button"
                data-testid={`lab-domain-tab-${d}`}
                onClick={() => onFilterChange({ test_domain: d, page: 1 })}
                style={{
                  ...BTN_SECONDARY_STYLE,
                  backgroundColor: active ? TEXT_PRIMARY : SURFACE_BASE,
                  color: active ? 'var(--cs-on-brand)' : TEXT_PRIMARY,
                }}
              >
                <span>{LAB_TEST_DOMAIN_LABELS[d]}</span>
                <span style={{ opacity: 0.75 }}>({countsByDomain[d] ?? 0})</span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            aria-label="搜索型式试验报告"
            placeholder="搜索产品料号 / 标准 / 指标..."
            value={filter.q ?? ''}
            onChange={(e) => onFilterChange({ q: e.target.value, page: 1 })}
            style={{ ...INPUT_STYLE, width: 200 }}
          />
          <RdSelect
            aria-label="结论筛选"
            value={filter.overall_result ?? 'ALL'}
            onValueChange={(nextValue) => onFilterChange({ overall_result: nextValue as LabOverallResult | 'ALL', page: 1 })}
            style={{ ...INPUT_STYLE, width: 112 }}
            options={[
              { value: 'ALL', label: '全部结论' },
              ...LAB_OVERALL_RESULTS.map((r) => ({ value: r, label: LAB_OVERALL_RESULT_LABELS[r] })),
            ]}
          />
          <button
            type="button"
            style={BTN_PRIMARY_STYLE}
            onClick={() => setShowCreate((prev) => !prev)}
          >
            {showCreate ? '收起录入' : '+ 录入试验指标'}
          </button>
        </div>
      </div>

      <div
        style={{
          ...CARD_STYLE,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '9px 14px',
          backgroundColor: SURFACE_MUTED,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
            跨硬件版本指标趋势对比
          </span>
          <input
            aria-label="对比产品料号"
            placeholder="输入产品 SAP 料号（如 7019999919）"
            value={compareSap}
            onChange={(e) => setCompareSap(e.target.value)}
            style={{ ...INPUT_STYLE, width: 210 }}
          />
          <RdSelect
            aria-label="对比试验域"
            value={compareDomain}
            onValueChange={(nextValue) => setCompareDomain(nextValue as LabTestDomain | '')}
            style={{ ...INPUT_STYLE, width: 140 }}
            options={[
              { value: '', label: '全部试验域' },
              ...LAB_TEST_DOMAINS.map((d) => ({ value: d, label: LAB_TEST_DOMAIN_LABELS[d] })),
            ]}
          />
          <button
            type="button"
            disabled={comparing}
            style={BTN_SECONDARY_STYLE}
            onClick={handleCompareClick}
          >
            {comparing ? '对比中...' : '生成版本对比'}
          </button>
        </div>
        {comparison && (
          <span style={{ fontSize: 11, color: TEXT_SECONDARY }}>
            已对比版本：{comparison.hw_revs.join(' → ') || '暂无多版本数据'}
          </span>
        )}
      </div>

      {comparison && comparison.series.length > 0 && (
        <div style={{ ...CARD_STYLE, padding: 12 }} data-testid="lab-compare-panel">
          <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
            {comparison.product_sap_code} 跨硬件版本指标趋势（{comparison.hw_revs.join(' vs ')}）
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ backgroundColor: SURFACE_MUTED, borderBottom: BORDER_SUBTLE, textAlign: 'left' }}>
                  <th style={{ padding: '7px 8px' }}>关键指标</th>
                  <th style={{ padding: '7px 8px' }}>目标规格</th>
                  {comparison.hw_revs.map((rev) => (
                    <th key={rev} style={{ padding: '7px 8px' }}>
                      {rev}
                    </th>
                  ))}
                  <th style={{ padding: '7px 8px' }}>版本变化</th>
                </tr>
              </thead>
              <tbody>
                {comparison.series.map((s) => (
                  <tr key={s.group_key} style={{ borderBottom: BORDER_SUBTLE }}>
                    <td style={{ padding: '7px 8px' }}>
                      <div style={{ fontWeight: 600 }}>{s.label}</div>
                      <div style={{ fontSize: 10, color: TEXT_MUTED }}>
                        {LAB_TEST_DOMAIN_LABELS[s.test_domain]} · {s.test_standard}
                      </div>
                    </td>
                    <td style={{ padding: '7px 8px', color: TEXT_SECONDARY }}>
                      <div>
                        {s.targetSpec} {!s.limit_changed ? s.unit : ''}
                      </div>
                      {s.limit_changed && (
                        <span
                          data-testid={`limit-changed-${s.key}`}
                          style={{
                            display: 'inline-block',
                            marginTop: 2,
                            padding: '1px 6px',
                            borderRadius: 999,
                            fontSize: 10,
                            fontWeight: 600,
                            backgroundColor: 'var(--cs-warning-bg)',
                            color: 'var(--cs-warning-fg)',
                            border: '1px solid var(--cs-border)',
                          }}
                        >
                          限值已变更
                        </span>
                      )}
                    </td>
                    {comparison.hw_revs.map((rev) => {
                      const pt = s.points.find(
                        (p) => p.hw_rev.trim().toLowerCase() === rev.trim().toLowerCase(),
                      );
                      return (
                        <td key={rev} style={{ padding: '7px 8px' }}>
                          {pt ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span>
                                {pt.measuredValue}
                                {pt.unit && !pt.measuredValue.includes(pt.unit) ? ` ${pt.unit}` : ''}
                              </span>
                              {pt.normalizedValue !== null &&
                                pt.normalizedUnit &&
                                pt.unit.toLowerCase() !== pt.normalizedUnit.toLowerCase() && (
                                  <span style={{ fontSize: 10, color: TEXT_MUTED }}>
                                    (= {pt.normalizedValue} {pt.normalizedUnit})
                                  </span>
                                )}
                              <MarginBadge margin={pt.margin} passed={pt.passed} />
                            </div>
                          ) : (
                            <span style={{ color: TEXT_MUTED }}>—</span>
                          )}
                        </td>
                      );
                    })}
                    <td
                      style={{
                        padding: '7px 8px',
                        fontWeight: 600,
                        color:
                          s.improved === true
                            ? 'var(--cs-success-fg)'
                            : s.improved === false
                              ? 'var(--cs-danger-fg)'
                              : TEXT_SECONDARY,
                      }}
                    >
                      {s.deltaSummary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showCreate && (
        <LabMetricCreateForm
          submitting={submitting}
          onSubmit={handleCreate}
          onCancel={() => setShowCreate(false)}
        />
      )}

      {loading && rows.length === 0 ? (
        <div style={{ ...CARD_STYLE, textAlign: 'center', color: TEXT_MUTED, padding: 24 }}>
          正在加载型式试验指标库...
        </div>
      ) : rows.length === 0 ? (
        <div style={{ ...CARD_STYLE, textAlign: 'center', color: TEXT_MUTED, padding: 24 }}>
          暂无匹配的型式试验结构化指标记录
        </div>
      ) : (
        rows.map((report) => (
          <div key={report.id} style={CARD_STYLE} data-testid={`lab-report-${report.id}`}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <StatusDot color={LAB_RESULT_DOT_COLOR[report.overall_result]} />
                <strong style={{ fontSize: 13, color: TEXT_PRIMARY }}>{report.report_code}</strong>
                <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                  {report.product_sap_code} · {LAB_TEST_DOMAIN_LABELS[report.test_domain]}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 6,
                    backgroundColor: SURFACE_MUTED,
                    border: BORDER_SUBTLE,
                    color: TEXT_SECONDARY,
                  }}
                >
                  {report.test_standard}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, color: TEXT_MUTED }}>
                <span>HW {report.hw_rev}</span>
                {report.fw_version && <span>FW {report.fw_version}</span>}
                {report.lab_name && <span>{report.lab_name}</span>}
                <span>{formatShortDate(report.tested_at)}</span>
                <strong style={{ color: LAB_RESULT_DOT_COLOR[report.overall_result] }}>
                  {LAB_OVERALL_RESULT_LABELS[report.overall_result]}
                </strong>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ backgroundColor: SURFACE_MUTED, borderBottom: BORDER_SUBTLE, textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px', color: TEXT_SECONDARY }}>检验指标</th>
                    <th style={{ padding: '6px 8px', color: TEXT_SECONDARY }}>目标规格</th>
                    <th style={{ padding: '6px 8px', color: TEXT_SECONDARY }}>实测值</th>
                    <th style={{ padding: '6px 8px', color: TEXT_SECONDARY }}>余量与判定</th>
                  </tr>
                </thead>
                <tbody>
                  {report.metrics_json.map((m) => (
                    <tr key={m.key} style={{ borderBottom: BORDER_SUBTLE }}>
                      <td style={{ padding: '6px 8px', fontWeight: 500, color: TEXT_PRIMARY }}>{m.label}</td>
                      <td style={{ padding: '6px 8px', color: TEXT_SECONDARY }}>
                        {m.targetSpec} {m.unit}
                      </td>
                      <td style={{ padding: '6px 8px', fontWeight: 600, color: TEXT_PRIMARY }}>
                        {m.measuredValue} {m.unit}
                      </td>
                      <td style={{ padding: '6px 8px' }}>
                        <MarginBadge margin={m.margin} passed={m.passed} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
