import {
  CollectionView,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { RdSelect } from '../ui/RdSelect';
import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  LAB_OVERALL_RESULT_LABELS,
  LAB_OVERALL_RESULTS,
  LAB_TEST_DOMAIN_LABELS,
  LAB_TEST_DOMAINS,
  type LabMetricTrendSeries,
  type LabMetricsCompareResponse,
  type LabOverallResult,
  type LabTestDomain,
  type LabTestMetricCreateInput,
  type LabMetricItem,
  type LabTestMetricListFilter,
  type LabTestMetricRecord,
} from '../../shared/dfmea-lab/index';
import {
  BORDER_SUBTLE,
  formatShortDate,
  INPUT_STYLE,
  LAB_RESULT_DOT_COLOR,
  MarginBadge,
  StatusDot,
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

const LIST_ONLY_MODES = ['list'] as const;
const getCompareRowId = (series: LabMetricTrendSeries) => series.group_key;
const getMetricItemId = (item: LabMetricItem) => item.key;

const REPORT_METRIC_COLUMNS: readonly CollectionColumnOption<LabMetricItem>[] = [
  {
    key: 'label',
    label: '检验指标',
    primary: true,
    pinned: 'left',
    minWidth: 180,
    filter: true,
    render: (m) => <span style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{m.label}</span>,
  },
  {
    key: 'targetSpec',
    label: '目标规格',
    width: 160,
    minWidth: 132,
    filter: true,
    filterValueGetter: (m) => `${m.targetSpec} ${m.unit}`.trim(),
    render: (m) => (
      <span style={{ color: TEXT_SECONDARY }}>
        {m.targetSpec} {m.unit}
      </span>
    ),
  },
  {
    key: 'measuredValue',
    label: '实测值',
    width: 150,
    minWidth: 124,
    filter: true,
    filterValueGetter: (m) => `${m.measuredValue} ${m.unit}`.trim(),
    render: (m) => (
      <span style={{ fontWeight: 600, color: TEXT_PRIMARY }}>
        {m.measuredValue} {m.unit}
      </span>
    ),
  },
  {
    key: 'margin',
    label: '余量与判定',
    width: 164,
    minWidth: 140,
    filter: true,
    filterValueGetter: (m) => `${m.passed ? '通过' : '超标'} ${m.margin}`,
    render: (m) => <MarginBadge margin={m.margin} passed={m.passed} />,
  },
];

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
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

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

  const compareColumns = useMemo<readonly CollectionColumnOption<LabMetricTrendSeries>[]>(() => {
    if (!comparison) return [];
    const cols: CollectionColumnOption<LabMetricTrendSeries>[] = [
      {
        key: 'label',
        label: '关键指标',
        primary: true,
        pinned: 'left',
        minWidth: 180,
        filter: true,
        filterValueGetter: (s) => `${s.label} ${LAB_TEST_DOMAIN_LABELS[s.test_domain]} ${s.test_standard}`,
        render: (s) => (
          <div style={{ lineHeight: 1.35 }}>
            <div style={{ fontWeight: 600 }}>{s.label}</div>
            <div style={{ fontSize: 12, color: TEXT_MUTED }}>
              {LAB_TEST_DOMAIN_LABELS[s.test_domain]} · {s.test_standard}
            </div>
          </div>
        ),
      },
      {
        key: 'targetSpec',
        label: '目标规格',
        width: 156,
        minWidth: 132,
        filter: true,
        filterValueGetter: (s) => `${s.targetSpec} ${!s.limit_changed ? s.unit : ''}`.trim(),
        render: (s) => (
          <div style={{ color: TEXT_SECONDARY, lineHeight: 1.35 }}>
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
                  fontSize: 12,
                  fontWeight: 600,
                  backgroundColor: 'var(--cs-warning-bg)',
                  color: 'var(--cs-warning-fg)',
                  border: '1px solid var(--border)',
                }}
              >
                限值已变更
              </span>
            )}
          </div>
        ),
      },
    ];

    for (const rev of comparison.hw_revs) {
      cols.push({
        key: `rev_${rev}`,
        label: rev,
        minWidth: 148,
        filter: true,
        filterValueGetter: (s) => {
          const pt = s.points.find((p) => p.hw_rev.trim().toLowerCase() === rev.trim().toLowerCase());
          return pt ? `${pt.measuredValue} ${pt.unit}`.trim() : '';
        },
        render: (s) => {
          const pt = s.points.find((p) => p.hw_rev.trim().toLowerCase() === rev.trim().toLowerCase());
          if (!pt) return <span style={{ color: TEXT_MUTED }}>—</span>;
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span>
                {pt.measuredValue}
                {pt.unit && !pt.measuredValue.includes(pt.unit) ? ` ${pt.unit}` : ''}
              </span>
              {pt.normalizedValue !== null &&
                pt.normalizedUnit &&
                pt.unit.toLowerCase() !== pt.normalizedUnit.toLowerCase() && (
                  <span style={{ fontSize: 12, color: TEXT_MUTED }}>
                    (= {pt.normalizedValue} {pt.normalizedUnit})
                  </span>
                )}
              <MarginBadge margin={pt.margin} passed={pt.passed} />
            </div>
          );
        },
      });
    }

    cols.push({
      key: 'deltaSummary',
      label: '版本变化',
      width: 136,
      minWidth: 112,
      filter: true,
      render: (s) => (
        <span
          style={{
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
        </span>
      ),
    });

    return cols;
  }, [comparison]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <Button
            type="button"
            size="sm"
            variant={!filter.test_domain || filter.test_domain === 'ALL' ? 'default' : 'outline'}
            onClick={() => onFilterChange({ test_domain: 'ALL', page: 1 })}
          >
            全部域
          </Button>
          {LAB_TEST_DOMAINS.map((d) => {
            const active = filter.test_domain === d;
            return (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                data-testid={`lab-domain-tab-${d}`}
                onClick={() => onFilterChange({ test_domain: d, page: 1 })}
              >
                <span>{LAB_TEST_DOMAIN_LABELS[d]}</span>
                <span style={{ opacity: 0.75 }}>({countsByDomain[d] ?? 0})</span>
              </Button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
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
            onValueChange={(nextValue) =>
              onFilterChange({ overall_result: nextValue as LabOverallResult | 'ALL', page: 1 })
            }
            style={{ ...INPUT_STYLE, width: 112 }}
            options={[
              { value: 'ALL', label: '全部结论' },
              ...LAB_OVERALL_RESULTS.map((r) => ({ value: r, label: LAB_OVERALL_RESULT_LABELS[r] })),
            ]}
          />
          <Button type="button" size="sm" variant="default" onClick={() => setShowCreate((prev) => !prev)}>
            {showCreate ? '收起录入' : '+ 录入试验指标'}
          </Button>
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '8px 12px',
          borderRadius: 8,
          backgroundColor: SURFACE_MUTED,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>跨硬件版本指标趋势对比</span>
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
          <Button type="button" size="sm" variant="outline" disabled={comparing} onClick={handleCompareClick}>
            {comparing ? '对比中...' : '生成版本对比'}
          </Button>
        </div>
        {comparison && (
          <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>
            已对比版本：{comparison.hw_revs.join(' → ') || '暂无多版本数据'}
          </span>
        )}
      </div>

      {comparison && comparison.series.length > 0 && (
        <div data-testid="lab-compare-panel" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>
            {comparison.product_sap_code} 跨硬件版本指标趋势（{comparison.hw_revs.join(' vs ')}）
          </div>
          <CollectionView<LabMetricTrendSeries>
            label="跨硬件版本指标趋势"
            manual
            items={comparison.series}
            getItemId={getCompareRowId}
            totalCount={comparison.series.length}
            columns={compareColumns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable
            searchable={false}
            emptyTitle="暂无版本对比指标"
          />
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
        <div style={{ textAlign: 'center', color: TEXT_MUTED, padding: 24 }}>
          正在加载型式试验指标库...
        </div>
      ) : rows.length === 0 ? (
        <div style={{ textAlign: 'center', color: TEXT_MUTED, padding: 24 }}>
          暂无匹配的型式试验结构化指标记录
        </div>
      ) : (
        rows.map((report) => (
          <div
            key={report.id}
            data-testid={`lab-report-${report.id}`}
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
          >
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                padding: '6px 2px',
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
                    fontSize: 12,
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
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: TEXT_MUTED }}>
                <span>HW {report.hw_rev}</span>
                {report.fw_version && <span>FW {report.fw_version}</span>}
                {report.lab_name && <span>{report.lab_name}</span>}
                <span>{formatShortDate(report.tested_at)}</span>
                <strong style={{ color: LAB_RESULT_DOT_COLOR[report.overall_result] }}>
                  {LAB_OVERALL_RESULT_LABELS[report.overall_result]}
                </strong>
              </div>
            </div>

            <CollectionView<LabMetricItem>
              label={`${report.report_code} 试验指标`}
              manual
              items={report.metrics_json}
              getItemId={getMetricItemId}
              totalCount={report.metrics_json.length}
              columns={REPORT_METRIC_COLUMNS}
              modes={LIST_ONLY_MODES}
              defaultDisplayMode="list"
              tableEngine="grid"
              density="compact"
              exportable
              searchable={false}
              emptyTitle="暂无试验指标明细"
            />
          </div>
        ))
      )}
    </div>
  );
};
