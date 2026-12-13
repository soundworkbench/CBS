import { errorText } from '../api/feedback';
import { TabList } from '../ui/TabList';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  formatYearMonth,
  type BaselineProjectOption,
  type BigIntId,
  type CapacityBudgetUpsertInput,
  type CapacityDeptCode,
  type CapacityHeatmapResponse,
  type DeptCapacityBudgetRecord,
  type ProjectScheduleBaselineRecord,
  type ScheduleBaselineComparisonResponse,
  type ScheduleBaselineFreezeInput,
  type ScheduleBaselinesListResponse,
} from '../../shared/capacity-baseline/index';
import {
  compareScheduleBaselineApi,
  fetchCapacityHeatmapApi,
  fetchScheduleBaselinesApi,
  freezeScheduleBaselineApi,
  upsertCapacityBudgetApi,
  useCapacityBaselineAuth,
} from './capacityBaselineApi';
import { CapacityBudgetModal } from './CapacityBudgetModal';
import {
  CB_TOKENS,
  panelRootStyle,
  secondaryBtnStyle,
  segmentedBarStyle,
  segmentBtnStyle,
} from './capacityBaselineStyles';
import { CapacityHeatmapView } from './CapacityHeatmapView';
import { ScheduleBaselineView } from './ScheduleBaselineView';

export type CapacityBaselineSegment = 'heatmap' | 'baseline';

export interface CapacityBaselinePanelProps {
  apiClient?: APIClientLike | null;
  defaultSegment?: CapacityBaselineSegment;
  initialStartMonth?: string;
  initialProjectId?: BigIntId;
  onFetchHeatmap?: (params: { startMonth?: string; months?: number }) => Promise<CapacityHeatmapResponse>;
  onUpsertBudget?: (input: CapacityBudgetUpsertInput) => Promise<DeptCapacityBudgetRecord>;
  onFetchBaselines?: (params?: { projectId?: BigIntId }) => Promise<ScheduleBaselinesListResponse>;
  onCompareBaseline?: (params: {
    projectId?: BigIntId;
    baselineId?: BigIntId;
  }) => Promise<ScheduleBaselineComparisonResponse>;
  onFreezeBaseline?: (input: ScheduleBaselineFreezeInput) => Promise<ProjectScheduleBaselineRecord>;
}

export const CapacityBaselinePanel: React.FC<CapacityBaselinePanelProps> = ({
  apiClient,
  defaultSegment = 'heatmap',
  initialStartMonth,
  initialProjectId,
  onFetchHeatmap,
  onUpsertBudget,
  onFetchBaselines,
  onCompareBaseline,
  onFreezeBaseline,
}) => {
  useCapacityBaselineAuth(apiClient);

  const [segment, setSegment] = useState<CapacityBaselineSegment>(defaultSegment);
  const [startMonth, setStartMonth] = useState<string>(
    initialStartMonth || formatYearMonth(new Date()),
  );
  const [heatmap, setHeatmap] = useState<CapacityHeatmapResponse | null>(null);
  const [heatmapLoading, setHeatmapLoading] = useState(false);

  const [projects, setProjects] = useState<BaselineProjectOption[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<BigIntId | null>(
    initialProjectId ?? null,
  );
  const selectedProjectIdRef = useRef<BigIntId | null>(initialProjectId ?? null);
  selectedProjectIdRef.current = selectedProjectId;
  const [selectedBaselineId, setSelectedBaselineId] = useState<BigIntId | null>(null);
  const [comparison, setComparison] = useState<ScheduleBaselineComparisonResponse | null>(null);
  const [baselineLoading, setBaselineLoading] = useState(false);
  const [freezing, setFreezing] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  const [budgetModal, setBudgetModal] = useState<{
    open: boolean;
    deptCode: CapacityDeptCode;
    yearMonth: string;
    headcountFte?: number;
    availableHours?: number;
    lockVersion?: number | null;
  }>({
    open: false,
    deptCode: 'measurement',
    yearMonth: initialStartMonth || formatYearMonth(new Date()),
  });
  const [budgetSubmitting, setBudgetSubmitting] = useState(false);
  const [budgetError, setBudgetError] = useState<string | null>(null);

  const loadHeatmap = useCallback(
    async (month: string) => {
      setHeatmapLoading(true);
      setBannerError(null);
      try {
        const fetcher = onFetchHeatmap ?? fetchCapacityHeatmapApi;
        const data = await fetcher({ startMonth: month, months: 6 });
        setHeatmap(data);
      } catch (err: any) {
        setBannerError(errorText(err, '加载部门 FTE 产能热力图失败'));
      } finally {
        setHeatmapLoading(false);
      }
    },
    [onFetchHeatmap],
  );

  const loadBaselineComparison = useCallback(
    async (projectId: BigIntId, baselineId?: BigIntId | null) => {
      setBaselineLoading(true);
      setBannerError(null);
      try {
        const compareFn = onCompareBaseline ?? compareScheduleBaselineApi;
        const data = await compareFn({
          projectId,
          baselineId: baselineId ?? undefined,
        });
        setComparison(data);
        setSelectedBaselineId(data.baseline?.id ?? null);
      } catch (err: any) {
        setBannerError(errorText(err, '加载项目计划基线偏差失败'));
      } finally {
        setBaselineLoading(false);
      }
    },
    [onCompareBaseline],
  );

  const loadBaselinesIndex = useCallback(async () => {
    setBaselineLoading(true);
    setBannerError(null);
    try {
      const listFn = onFetchBaselines ?? fetchScheduleBaselinesApi;
      const data = await listFn();
      setProjects(data.projects);
      const nextProjectId =
        selectedProjectIdRef.current ?? initialProjectId ?? data.projects[0]?.projectId ?? null;
      if (nextProjectId) {
        setSelectedProjectId(nextProjectId);
        await loadBaselineComparison(nextProjectId, null);
      }
    } catch (err: any) {
      setBannerError(errorText(err, '加载计划基线项目列表失败'));
    } finally {
      setBaselineLoading(false);
    }
  }, [onFetchBaselines, initialProjectId, loadBaselineComparison]);

  useEffect(() => {
    if (segment === 'heatmap') {
      void loadHeatmap(startMonth);
    }
  }, [segment, startMonth, loadHeatmap]);

  useEffect(() => {
    if (segment === 'baseline') {
      void loadBaselinesIndex();
    }
  }, [segment, loadBaselinesIndex]);

  const handleBudgetSubmit = async (payload: CapacityBudgetUpsertInput) => {
    setBudgetSubmitting(true);
    setBudgetError(null);
    setBannerNotice(null);
    try {
      const upsertFn = onUpsertBudget ?? upsertCapacityBudgetApi;
      const saved = await upsertFn(payload);
      setBudgetModal((prev) => ({ ...prev, open: false }));
      setBannerNotice(
        `已更新 ${saved.deptName}（${saved.yearMonth}）产能池：${saved.headcountFte} FTE / ${saved.availableHours}h`,
      );
      await loadHeatmap(startMonth);
    } catch (err: any) {
      setBudgetError(errorText(err, '保存产能预算失败'));
    } finally {
      setBudgetSubmitting(false);
    }
  };

  const handleFreezeBaseline = async (payload: ScheduleBaselineFreezeInput) => {
    setFreezing(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      const freezeFn = onFreezeBaseline ?? freezeScheduleBaselineApi;
      const created = await freezeFn(payload);
      setBannerNotice(
        `已成功冻结基线「${created.baselineTag}」（${created.milestones.length} 个阶段节点已锁定）`,
      );
      await loadBaselinesIndex();
      if (payload.projectId) {
        await loadBaselineComparison(payload.projectId, created.id);
      }
    } catch (err: any) {
      setBannerError(errorText(err, '冻结计划基线失败'));
    } finally {
      setFreezing(false);
    }
  };

  return (
    <section
      className="cry-rd-root"
      data-testid="capacity-baseline-panel"
      style={panelRootStyle}
    >
      {/* Header + 2-Segment Switcher */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: CB_TOKENS.textPrimary }}>
            IPD 部门产能负荷与计划基线看板
          </h2>
          <div style={{ fontSize: 12, color: CB_TOKENS.textSecondary, marginTop: 2 }}>
            7 大研发专业组 6 个月 FTE 负荷热力矩阵 · PDCP/CDCP 不可变计划基线冻结与滑坡偏差核验
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <TabList aria-label="产能与基线视图切换" style={segmentedBarStyle}>
            <button
              type="button"
              title="部门 FTE 产能负荷热力图"
              role="tab"
              aria-selected={segment === 'heatmap'}
              data-testid="segment-heatmap-btn"
              style={segmentBtnStyle(segment === 'heatmap')}
              onClick={() => setSegment('heatmap')}
            >
              产能热图
            </button>
            <button
              type="button"
              title="PDCP 计划基线与偏差对比"
              role="tab"
              aria-selected={segment === 'baseline'}
              data-testid="segment-baseline-btn"
              style={segmentBtnStyle(segment === 'baseline')}
              onClick={() => setSegment('baseline')}
            >
              基线偏差
            </button>
          </TabList>

          <button
            type="button"
            style={secondaryBtnStyle(heatmapLoading || baselineLoading)}
            disabled={heatmapLoading || baselineLoading}
            onClick={() =>
              segment === 'heatmap'
                ? void loadHeatmap(startMonth)
                : void loadBaselinesIndex()
            }
          >
            刷新
          </button>
        </div>
      </div>

      {bannerError && (
        <div
          role="alert"
          data-testid="capacity-baseline-error"
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            border: `1px solid ${CB_TOKENS.dangerBorder}`,
            background: CB_TOKENS.dangerSoft,
            color: CB_TOKENS.danger,
            fontSize: 12.5,
          }}
        >
          {bannerError}
        </div>
      )}

      {bannerNotice && (
        <div
          role="status"
          data-testid="capacity-baseline-notice"
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            border: `1px solid ${CB_TOKENS.successBorder}`,
            background: CB_TOKENS.successSoft,
            color: CB_TOKENS.success,
            fontSize: 12.5,
          }}
        >
          {bannerNotice}
        </div>
      )}

      {segment === 'heatmap' ? (
        <CapacityHeatmapView
          heatmap={heatmap}
          loading={heatmapLoading}
          startMonth={startMonth}
          onChangeStartMonth={setStartMonth}
          onOpenBudgetModal={(cell) => {
            setBudgetError(null);
            setBudgetModal({
              open: true,
              deptCode: cell?.deptCode ?? 'measurement',
              yearMonth: cell?.yearMonth ?? startMonth,
              headcountFte: cell?.headcountFte,
              availableHours: cell?.availableHours,
              lockVersion: cell?.lockVersion ?? null,
            });
          }}
        />
      ) : (
        <ScheduleBaselineView
          projects={projects}
          selectedProjectId={selectedProjectId}
          selectedBaselineId={selectedBaselineId}
          comparison={comparison}
          loading={baselineLoading}
          freezing={freezing}
          onSelectProject={(pid) => {
            setSelectedProjectId(pid);
            setSelectedBaselineId(null);
            void loadBaselineComparison(pid, null);
          }}
          onSelectBaseline={(bid) => {
            setSelectedBaselineId(bid);
            if (selectedProjectId) {
              void loadBaselineComparison(selectedProjectId, bid);
            }
          }}
          onFreezeBaseline={handleFreezeBaseline}
        />
      )}

      <CapacityBudgetModal
        open={budgetModal.open}
        initialDeptCode={budgetModal.deptCode}
        initialYearMonth={budgetModal.yearMonth}
        initialFte={budgetModal.headcountFte}
        initialAvailableHours={budgetModal.availableHours}
        initialLockVersion={budgetModal.lockVersion}
        submitting={budgetSubmitting}
        errorMessage={budgetError}
        onClose={() => setBudgetModal((prev) => ({ ...prev, open: false }))}
        onSubmit={handleBudgetSubmit}
      />
    </section>
  );
};
