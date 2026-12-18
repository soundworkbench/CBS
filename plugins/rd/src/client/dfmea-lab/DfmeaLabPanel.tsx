import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  DfmeaCreateInput,
  DfmeaItemRecord,
  DfmeaListFilter,
  DfmeaListResponse,
  DfmeaListSummary,
  DfmeaProjectOption,
  DfmeaUpdateInput,
  LabMetricsCompareResponse,
  LabTestDomain,
  LabTestMetricCreateInput,
  LabTestMetricListFilter,
  LabTestMetricListResponse,
  LabTestMetricRecord,
} from '../../shared/dfmea-lab/index';
import { useDfmeaLabApi, type DfmeaLabApiClient } from './dfmeaLabApi';
import {
  BORDER_SUBTLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './dfmeaLabStyles';
import { DfmeaSection } from './DfmeaSection';
import { LabMetricsSection } from './LabMetricsSection';

export type DfmeaLabSegment = 'dfmea' | 'lab';

export interface DfmeaLabPanelProps {
  apiClient?: DfmeaLabApiClient;
  nbApiClient?: APIClientLike | null;
  projectOptions?: DfmeaProjectOption[];
  defaultSegment?: DfmeaLabSegment;
  defaultProductSapCode?: string;
  embedded?: boolean;
}

const EMPTY_DFMEA_SUMMARY: DfmeaListSummary = {
  total: 0,
  highRiskCount: 0,
  openCount: 0,
  actionAssignedCount: 0,
  mitigatedCount: 0,
  acceptedCount: 0,
  maxRpnInitial: 0,
};

const EMPTY_DOMAIN_COUNTS: Record<LabTestDomain, number> = {
  acoustic: 0,
  emc: 0,
  ex_proof: 0,
  ip_ingress: 0,
  reliability_env: 0,
};

export const DfmeaLabPanel: React.FC<DfmeaLabPanelProps> = ({
  apiClient,
  nbApiClient,
  projectOptions: propProjectOptions,
  defaultSegment = 'dfmea',
  defaultProductSapCode,
  embedded = false,
}) => {
  const hookApi = useDfmeaLabApi(nbApiClient);
  const api = apiClient ?? hookApi;
  const swrScopeKey = useSwrScopeKey(nbApiClient);
  const useSwr = !apiClient;

  const [segment, setSegment] = useState<DfmeaLabSegment>(defaultSegment);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [loadedProjects, setLoadedProjects] = useState<DfmeaProjectOption[]>([]);
  const projectOptions = propProjectOptions ?? loadedProjects;

  const [dfmeaFilter, setDfmeaFilter] = useState<DfmeaListFilter>({
    product_sap_code: defaultProductSapCode,
    subsystem: 'ALL',
    status: 'ALL',
    high_risk_only: false,
    page: 1,
    pageSize: 50,
  });
  const dfmeaKey = `dfmea-lab:dfmea:${JSON.stringify(dfmeaFilter)}`;
  const initialDfmea = useSwr ? getCached<DfmeaListResponse>(swrScopeKey, dfmeaKey) : undefined;
  const [dfmeaRows, setDfmeaRows] = useState<DfmeaItemRecord[]>(() => initialDfmea?.rows ?? []);
  const [dfmeaSummary, setDfmeaSummary] = useState<DfmeaListSummary>(() => initialDfmea?.summary ?? EMPTY_DFMEA_SUMMARY);
  const [dfmeaLoading, setDfmeaLoading] = useState(false);

  const [labFilter, setLabFilter] = useState<LabTestMetricListFilter>({
    product_sap_code: defaultProductSapCode,
    test_domain: 'ALL',
    overall_result: 'ALL',
    page: 1,
    pageSize: 50,
  });
  const labKey = `dfmea-lab:lab:${JSON.stringify(labFilter)}`;
  const initialLab = useSwr ? getCached<LabTestMetricListResponse>(swrScopeKey, labKey) : undefined;
  const [labRows, setLabRows] = useState<LabTestMetricRecord[]>(() => initialLab?.rows ?? []);
  const [labDomainCounts, setLabDomainCounts] =
    useState<Record<LabTestDomain, number>>(() => initialLab?.countsByDomain ?? EMPTY_DOMAIN_COUNTS);
  const [labTotal, setLabTotal] = useState(() => initialLab?.total ?? 0);
  const [labPassCount, setLabPassCount] = useState(() => initialLab?.countsByResult?.pass ?? 0);
  const [labLoading, setLabLoading] = useState(false);
  const [comparison, setComparison] = useState<LabMetricsCompareResponse | null>(null);
  const [comparing, setComparing] = useState(false);

  const loadDfmea = useCallback(async (forceRefresh = false) => {
    const cached = useSwr && !forceRefresh ? getCached<DfmeaListResponse>(swrScopeKey, dfmeaKey) : undefined;
    if (cached) {
      setDfmeaRows(cached.rows);
      setDfmeaSummary(cached.summary);
    } else {
      setDfmeaLoading(true);
    }
    try {
      const res = useSwr
        ? await swrFetch(swrScopeKey, dfmeaKey, () => api.listDfmea(dfmeaFilter), { forceRefresh })
        : await api.listDfmea(dfmeaFilter);
      setDfmeaRows(res.rows);
      setDfmeaSummary(res.summary);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(errorText(err, '加载 DFMEA 风险库失败'));
    } finally {
      setDfmeaLoading(false);
    }
  }, [api, dfmeaFilter, dfmeaKey, swrScopeKey, useSwr]);

  const loadLabMetrics = useCallback(async (forceRefresh = false) => {
    const cached = useSwr && !forceRefresh ? getCached<LabTestMetricListResponse>(swrScopeKey, labKey) : undefined;
    if (cached) {
      setLabRows(cached.rows);
      setLabDomainCounts(cached.countsByDomain);
      setLabTotal(cached.total);
      setLabPassCount(cached.countsByResult.pass ?? 0);
    } else {
      setLabLoading(true);
    }
    try {
      const res = useSwr
        ? await swrFetch(swrScopeKey, labKey, () => api.listLabMetrics(labFilter), { forceRefresh })
        : await api.listLabMetrics(labFilter);
      setLabRows(res.rows);
      setLabDomainCounts(res.countsByDomain);
      setLabTotal(res.total);
      setLabPassCount(res.countsByResult.pass ?? 0);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(errorText(err, '加载型式试验指标库失败'));
    } finally {
      setLabLoading(false);
    }
  }, [api, labFilter, labKey, swrScopeKey, useSwr]);

  useEffect(() => {
    void loadDfmea(false);
  }, [loadDfmea]);

  useEffect(() => {
    void loadLabMetrics(false);
  }, [loadLabMetrics]);

  useEffect(() => {
    if (propProjectOptions !== undefined || !api.listProjects) return;
    let active = true;
    void api
      .listProjects()
      .then((res) => {
        if (active && Array.isArray(res?.projects)) setLoadedProjects(res.projects);
      })
      .catch(() => {
        // Optional project option pre-load; user can still supply project IDs explicitly
      });
    return () => {
      active = false;
    };
  }, [api, propProjectOptions]);

  const handleCreateDfmea = async (input: DfmeaCreateInput) => {
    try {
      const created = await api.createDfmea(input);
      invalidateSwr('dfmea-lab:');
      setNoticeMsg(`已新增 DFMEA 条目 ${created.dfmea_code}（初始 RPN ${created.rpn_initial}）`);
      setErrorMsg(null);
      await loadDfmea(true);
    } catch (err: any) {
      setErrorMsg(errorText(err, '新增 DFMEA 失败'));
      throw err;
    }
  };

  const handleUpdateDfmea = async (input: DfmeaUpdateInput) => {
    try {
      const updated = await api.updateDfmea(input);
      invalidateSwr('dfmea-lab:');
      setNoticeMsg(
        `已更新 ${updated.dfmea_code} 措施闭环${
          updated.rpn_residual !== null ? `（残余 RPN ${updated.rpn_residual}）` : ''
        }`,
      );
      setErrorMsg(null);
      await loadDfmea(true);
    } catch (err: any) {
      setErrorMsg(errorText(err, '更新 DFMEA 失败'));
      throw err;
    }
  };

  const handleConvertToTask = async (item: DfmeaItemRecord, projectId: number | string) => {
    try {
      const res = await api.convertDfmeaToTask({
        id: item.id,
        expected_lock_version: item.lock_version,
        project_id: projectId,
      });
      invalidateSwr('dfmea-lab:');
      setNoticeMsg(
        `已将 ${res.dfmea.dfmea_code} 预防措施转为研发任务 ${res.task.task_code}（${res.task.priority}）`,
      );
      setErrorMsg(null);
      await loadDfmea(true);
    } catch (err: any) {
      setErrorMsg(errorText(err, '转为研发任务失败'));
    }
  };

  const handleCreateLabMetric = async (input: LabTestMetricCreateInput) => {
    try {
      const created = await api.createLabMetric(input);
      invalidateSwr('dfmea-lab:');
      setNoticeMsg(`已录入试验指标报告 ${created.report_code}（HW ${created.hw_rev}）`);
      setErrorMsg(null);
      await loadLabMetrics(true);
    } catch (err: any) {
      setErrorMsg(errorText(err, '录入型式试验指标失败'));
      throw err;
    }
  };

  const handleCompareLab = async (productSapCode: string, domain?: LabTestDomain) => {
    setComparing(true);
    try {
      const res = await api.compareLabMetrics({
        product_sap_code: productSapCode,
        test_domain: domain,
      });
      setComparison(res);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(errorText(err, '跨版本指标对比失败'));
    } finally {
      setComparing(false);
    }
  };

  const passRate = labTotal > 0 ? Math.round((labPassCount / labTotal) * 100) : 0;

  return (
    <div
      className="swb-rd-root"
      data-testid="dfmea-lab-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        color: TEXT_PRIMARY,
      }}
    >
      {/* Header + 2-Segment Switcher (hidden when embedded under single-level parent tabs) */}
      {!embedded && (
        <div
          style={{
            ...CARD_STYLE,
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 16px',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: TEXT_PRIMARY }}>
              DFMEA 风险措施库与型式试验指标库
            </h2>
            <div style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 2 }}>
              硬件研发工程质量核心资产 · 初始/残余 RPN 闭环与测量/EMC/防爆/IP 结构化试验余量追踪
            </div>
          </div>

          <TabList
            aria-label="质量资产视图切换"
            style={{
              display: 'inline-flex',
              padding: 3,
              borderRadius: 10,
              border: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              gap: 4,
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={segment === 'dfmea'}
              data-testid="segment-tab-dfmea"
              onClick={() => setSegment('dfmea')}
              style={{
                ...BTN_SECONDARY_STYLE,
                border: 'none',
                backgroundColor: segment === 'dfmea' ? TEXT_PRIMARY : 'transparent',
                color: segment === 'dfmea' ? 'var(--primary-foreground)' : TEXT_SECONDARY,
              }}
            >
              风险库 <span>({dfmeaSummary.total})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={segment === 'lab'}
              data-testid="segment-tab-lab"
              onClick={() => setSegment('lab')}
              style={{
                ...BTN_SECONDARY_STYLE,
                border: 'none',
                backgroundColor: segment === 'lab' ? TEXT_PRIMARY : 'transparent',
                color: segment === 'lab' ? 'var(--primary-foreground)' : TEXT_SECONDARY,
              }}
            >
              试验指标 <span>({labTotal})</span>
            </button>
          </TabList>
        </div>
      )}

      {/* Compact KPI Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
        {[
          { label: 'DFMEA 风险总数', value: String(dfmeaSummary.total), accent: TEXT_PRIMARY },
          {
            label: '高危警报 (RPN≥100 / S≥9)',
            value: String(dfmeaSummary.highRiskCount),
            accent: dfmeaSummary.highRiskCount > 0 ? 'var(--cs-danger-fg)' : 'var(--cs-success-fg)',
          },
          { label: '型式试验报告数', value: String(labTotal), accent: TEXT_PRIMARY },
          { label: '试验一次性通过率', value: `${passRate}%`, accent: 'var(--cs-success-fg)' },
        ].map((kpi) => (
          <div
            key={kpi.label}
            style={{
              border: BORDER_SUBTLE,
              borderRadius: 10,
              backgroundColor: SURFACE_BASE,
              padding: '10px 14px',
            }}
          >
            <div style={{ fontSize: 11, color: TEXT_MUTED }}>{kpi.label}</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: kpi.accent, marginTop: 2 }}>
              {kpi.value}
            </div>
          </div>
        ))}
      </div>

      {/* Feedback Banners */}
      {errorMsg && (
        <div
          role="alert"
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            padding: '8px 12px',
            fontSize: 12,
          }}
        >
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div
          role="status"
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            backgroundColor: 'var(--cs-success-bg)',
            color: 'var(--cs-success-fg)',
            padding: '8px 12px',
            fontSize: 12,
          }}
        >
          {noticeMsg}
        </div>
      )}

      {segment === 'dfmea' ? (
        <DfmeaSection
          rows={dfmeaRows}
          projectOptions={projectOptions}
          loading={dfmeaLoading}
          filter={dfmeaFilter}
          onFilterChange={(patch) => setDfmeaFilter((prev) => ({ ...prev, ...patch }))}
          onCreate={handleCreateDfmea}
          onUpdate={handleUpdateDfmea}
          onConvertToTask={handleConvertToTask}
        />
      ) : (
        <LabMetricsSection
          rows={labRows}
          countsByDomain={labDomainCounts}
          loading={labLoading}
          filter={labFilter}
          comparison={comparison}
          comparing={comparing}
          onFilterChange={(patch) => setLabFilter((prev) => ({ ...prev, ...patch }))}
          onCreate={handleCreateLabMetric}
          onCompare={handleCompareLab}
        />
      )}
    </div>
  );
};
