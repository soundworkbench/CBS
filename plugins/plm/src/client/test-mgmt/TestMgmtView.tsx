import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert,
  Button,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { deferPanel } from '../deferPanel';
import type { RdSubmoduleOverviewBoardProps } from '../components/RdSubmoduleOverviewBoard';
import { TestCaseLibraryTab } from './TestCaseLibraryTab';
import { TestCoverageReportTab } from './TestCoverageReportTab';
import { TestPlanExecutionView } from './TestPlanExecutionView';
import { TestPlansTab, type TestProjectOption } from './TestPlansTab';
import {
  buildCoverageReportCsv,
  normalizePlanListResponse,
  normalizeSuiteListResponse,
  triggerCsvDownload,
  useTestMgmtApi,
  useTestMgmtStyles,
  type TestCaseListResponse,
  type TestCoverageReportResponse,
  type TestCoverageRtmItem,
  type TestPlanListResponse,
  type TestPlanRecord,
  type TestSuiteListResponse,
} from './testMgmtApi';

const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

export type TestMgmtTabKey = 'plans' | 'cases' | 'report' | 'board';

export interface TestMgmtViewProps {
  apiClient?: APIClientLike | null;
  canWrite?: boolean;
  projectId?: string;
  projectOptions?: TestProjectOption[];
  initialTab?: TestMgmtTabKey;
  initialPlanId?: string;
  onOpenProjectReview?: (projectId: string, nodeKey?: string) => void;
  onNavigateToIssues?: (projectId?: string) => void;
  onToast?: (msg: string) => void;
  onFetchDashboard?: RdSubmoduleOverviewBoardProps['onFetchDashboard'];
}

const TAB_ITEMS: ReadonlyArray<{ key: TestMgmtTabKey; label: string }> = [
  { key: 'plans', label: '测试计划' },
  { key: 'cases', label: '用例库' },
  { key: 'report', label: '覆盖与报告' },
  { key: 'board', label: '看板' },
];

export function TestMgmtView({
  apiClient,
  canWrite = true,
  projectId,
  projectOptions = [],
  initialTab = 'plans',
  initialPlanId,
  onOpenProjectReview,
  onNavigateToIssues,
  onToast,
  onFetchDashboard,
}: TestMgmtViewProps) {
  useTestMgmtStyles();
  const api = useTestMgmtApi(apiClient);
  const swrScopeKey = useSwrScopeKey();

  const [includeArchived, setIncludeArchived] = useState(false);

  const plansCacheKey = `test-mgmt:plans:${projectId || 'all'}${includeArchived ? ':archived' : ''}`;
  const suitesCacheKey = 'test-mgmt:suites';
  const casesCacheKey = 'test-mgmt:cases:all';
  const reportCacheKey = `test-mgmt:coverage:${projectId || 'all'}`;

  const rawCachedPlans = getCached<unknown>(swrScopeKey, plansCacheKey);
  const cachedPlans = rawCachedPlans ? normalizePlanListResponse(rawCachedPlans) : undefined;
  const rawCachedSuites = getCached<unknown>(swrScopeKey, suitesCacheKey);
  const cachedSuites = rawCachedSuites ? normalizeSuiteListResponse(rawCachedSuites) : undefined;
  const cachedCases = getCached<TestCaseListResponse>(swrScopeKey, casesCacheKey);
  const cachedReport = getCached<TestCoverageReportResponse>(swrScopeKey, reportCacheKey);

  const [activeTab, setActiveTab] = useState<TestMgmtTabKey>(
    initialTab === 'cases' || initialTab === 'report' || initialTab === 'board' ? initialTab : 'plans',
  );
  const [activePlan, setActivePlan] = useState<TestPlanRecord | null>(null);

  const [plans, setPlans] = useState<TestPlanRecord[]>(cachedPlans?.items ?? []);
  const [suites, setSuites] = useState(cachedSuites?.items ?? []);
  const [cases, setCases] = useState(cachedCases?.items ?? []);
  const [report, setReport] = useState<TestCoverageReportResponse | null>(cachedReport ?? null);

  const [loadingPlans, setLoadingPlans] = useState(!cachedPlans);
  const [loadingCases, setLoadingCases] = useState(!cachedCases);
  const [loadingReport, setLoadingReport] = useState(!cachedReport);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [createPlanOpen, setCreatePlanOpen] = useState(false);
  const [createCaseOpen, setCreateCaseOpen] = useState(false);
  const [importCaseOpen, setImportCaseOpen] = useState(false);
  const [aiReviewOpen, setAiReviewOpen] = useState(false);
  const [showFullReport, setShowFullReport] = useState(false);
  const [prefillReqCode, setPrefillReqCode] = useState<string | undefined>(undefined);

  const hasPlansRef = useRef(Boolean(cachedPlans));
  hasPlansRef.current = plans.length > 0;
  const hasCasesRef = useRef(Boolean(cachedCases));
  hasCasesRef.current = cases.length > 0;
  const hasReportRef = useRef(Boolean(cachedReport));
  hasReportRef.current = Boolean(report);

  const loadPlans = useCallback(async (forceRefresh = false) => {
    if (!hasPlansRef.current) setLoadingPlans(true);
    setErrorMsg(null);
    try {
      const raw = await swrFetch<unknown>(
        swrScopeKey,
        plansCacheKey,
        () =>
          api.listPlans({
            ...(projectId ? { projectId } : {}),
            ...(includeArchived ? { includeArchived: true } : {}),
          }),
        { forceRefresh },
      );
      const res = normalizePlanListResponse(raw);
      setPlans(res.items);
      if (initialPlanId && !activePlan) {
        const matched = res.items.find(
          (p) => String(p.id) === String(initialPlanId) || p.planCode === initialPlanId,
        );
        if (matched) setActivePlan(matched);
      }
    } catch (err) {
      setErrorMsg(errorText(err, '加载测试计划失败'));
    } finally {
      setLoadingPlans(false);
    }
  }, [api, swrScopeKey, plansCacheKey, projectId, includeArchived, initialPlanId, activePlan]);

  const loadCasesAndSuites = useCallback(async (forceRefresh = false) => {
    if (!hasCasesRef.current) setLoadingCases(true);
    setErrorMsg(null);
    try {
      const [rawSuitesRes, casesRes] = await Promise.all([
        swrFetch<unknown>(swrScopeKey, suitesCacheKey, () => api.listSuites(), { forceRefresh }),
        swrFetch(swrScopeKey, casesCacheKey, () => api.listCases({ page: 1, pageSize: 200 }), { forceRefresh }),
      ]);
      const suitesRes = normalizeSuiteListResponse(rawSuitesRes);
      setSuites(suitesRes.items);
      setCases(casesRes.items);
    } catch (err) {
      setErrorMsg(errorText(err, '加载测试用例库失败'));
    } finally {
      setLoadingCases(false);
    }
  }, [api, swrScopeKey, suitesCacheKey, casesCacheKey]);

  const loadReport = useCallback(async (forceRefresh = false) => {
    if (!hasReportRef.current) setLoadingReport(true);
    setErrorMsg(null);
    try {
      const res = await swrFetch(
        swrScopeKey,
        reportCacheKey,
        () => api.getCoverageReport(projectId ? { projectId } : {}),
        { forceRefresh },
      );
      setReport(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载测试覆盖与报告失败'));
    } finally {
      setLoadingReport(false);
    }
  }, [api, swrScopeKey, reportCacheKey, projectId]);

  useEffect(() => {
    void loadPlans(false);
  }, [loadPlans]);

  useEffect(() => {
    if (activeTab === 'cases') void loadCasesAndSuites(false);
    if (activeTab === 'report') void loadReport(false);
  }, [activeTab, loadCasesAndSuites, loadReport]);

  const handleRefreshAll = useCallback(async () => {
    invalidateSwr('test-mgmt:');
    const jobs: Array<Promise<unknown>> = [loadPlans(true)];
    if (activeTab === 'cases' || cases.length > 0) jobs.push(loadCasesAndSuites(true));
    if (activeTab === 'report' || report) jobs.push(loadReport(true));
    await Promise.all(jobs);
  }, [activeTab, cases.length, report, loadPlans, loadCasesAndSuites, loadReport]);

  const handleExportReportCsv = () => {
    const target: TestCoverageReportResponse = report ?? {
      kpis: {
        activePlans: 0,
        totalPlans: 0,
        completedPlans: 0,
        overallPassRate: 0,
        passedRuns: 0,
        totalRuns: 0,
        reqCoverageRate: 0,
        linkedRequirementsCount: 0,
        coveredRequirements: 0,
        totalRequirements: 0,
        openIssuesFromTests: 0,
      },
      rtm: [],
      total: 0,
    };
    const csv = buildCoverageReportCsv(target);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `test-coverage-report-${stamp}.csv`);
    onToast?.('已导出测试覆盖与需求追踪报告（CSV）');
  };

  const handleFillMissingCase = (reqCode: string) => {
    if (!canWrite) return;
    setActivePlan(null);
    setActiveTab('cases');
    setPrefillReqCode(reqCode);
    setCreateCaseOpen(true);
  };

  const handleTraceRequirement = (item: TestCoverageRtmItem) => {
    if (item.latestPlanId !== null && item.latestPlanId !== undefined) {
      const matched = plans.find((p) => String(p.id) === String(item.latestPlanId));
      if (matched) {
        setActiveTab('plans');
        setActivePlan(matched);
        onToast?.(`已定位需求 ${item.reqCode} 对应测试执行台`);
        return;
      }
    }
    setActiveTab('cases');
    onToast?.(`已切换至用例库查看需求 ${item.reqCode} 关联用例`);
  };

  if (activePlan) {
    return (
      <TestPlanExecutionView
        api={api}
        plan={activePlan}
        canWrite={canWrite}
        onBack={() => {
          setActivePlan(null);
          void loadPlans(true);
        }}
        onPlanChanged={() => {
          invalidateSwr('test-mgmt:');
        }}
        onOpenProjectReview={onOpenProjectReview}
        onNavigateToIssues={onNavigateToIssues}
        onToast={onToast}
      />
    );
  }

  const primaryAction =
    activeTab === 'plans' ? (
      canWrite ? (
        <Button
          type="button"
          className="cs-btn--primary"
          data-test-mgmt-primary-cta="true"
          data-create-plan-cta="true"
          onClick={() => setCreatePlanOpen(true)}
        >
          + 新建计划
        </Button>
      ) : null
    ) : activeTab === 'cases' ? (
      <div className="rd-tm-header-actions">
        {canWrite && (
          <Button
            type="button"
            variant="outline"
            data-open-case-import="true"
            onClick={() => setImportCaseOpen(true)}
          >
            批量导入
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          data-open-case-ai-review="true"
          onClick={() => setAiReviewOpen(true)}
        >
          AI 评审
        </Button>
        {canWrite && (
          <Button
            type="button"
            className="cs-btn--primary"
            data-test-mgmt-primary-cta="true"
            data-create-case-cta="true"
            onClick={() => {
              setPrefillReqCode(undefined);
              setCreateCaseOpen(true);
            }}
          >
            + 新建用例
          </Button>
        )}
      </div>
    ) : activeTab === 'report' ? (
      <div className="rd-tm-header-actions">
        <Button
          type="button"
          variant="outline"
          data-open-full-report="true"
          onClick={() => setShowFullReport((prev) => !prev)}
        >
          {showFullReport ? '覆盖与追踪矩阵' : '完整测试报告'}
        </Button>
        <Button
          type="button"
          className="cs-btn--primary"
          data-test-mgmt-primary-cta="true"
          data-export-coverage-csv="true"
          onClick={handleExportReportCsv}
        >
          导出测试报告
        </Button>
      </div>
    ) : null;

  return (
    <WorkbenchPage className="rd-tm" data-test-mgmt-view="true">
      <WorkbenchPageHeader title="测试验证" actions={primaryAction} />

      <div className="rd-tm-seg-row">
        <WorkbenchTabs<TestMgmtTabKey>
          label="测试视图切换"
          value={activeTab}
          onChange={(next) => {
            setActiveTab(next);
            setErrorMsg(null);
          }}
          items={TAB_ITEMS}
        />
      </div>

      {errorMsg && (
        <Alert
          variant="destructive"
          onRetry={() => {
            if (activeTab === 'plans') void loadPlans(true);
            else if (activeTab === 'cases') void loadCasesAndSuites(true);
            else void loadReport(true);
          }}
        >
          {errorMsg}
        </Alert>
      )}

      {activeTab === 'plans' && (
        <TestPlansTab
          api={api}
          plans={plans}
          loading={loadingPlans}
          canWrite={canWrite}
          projectOptions={projectOptions}
          includeArchived={includeArchived}
          onIncludeArchivedChange={(next) => setIncludeArchived(next)}
          createOpen={createPlanOpen}
          onCloseCreate={() => setCreatePlanOpen(false)}
          onOpenPlan={(plan) => setActivePlan(plan)}
          onRefresh={handleRefreshAll}
          onToast={onToast}
        />
      )}

      {activeTab === 'cases' && (
        <TestCaseLibraryTab
          api={api}
          suites={suites}
          cases={cases}
          plans={plans}
          projectOptions={projectOptions}
          loading={loadingCases}
          canWrite={canWrite}
          createOpen={createCaseOpen}
          importOpen={importCaseOpen}
          onCloseImport={() => setImportCaseOpen(false)}
          aiReviewOpen={aiReviewOpen}
          onCloseAiReview={() => setAiReviewOpen(false)}
          prefillReqCode={prefillReqCode}
          onCloseCreate={() => {
            setCreateCaseOpen(false);
            setPrefillReqCode(undefined);
          }}
          onRefresh={handleRefreshAll}
          onToast={onToast}
        />
      )}

      {activeTab === 'report' && (
        <TestCoverageReportTab
          api={api}
          plans={plans}
          showFullReport={showFullReport}
          report={report}
          loading={loadingReport}
          canWrite={canWrite}
          onFillMissingCase={handleFillMissingCase}
          onTraceRequirement={handleTraceRequirement}
          onToast={onToast}
        />
      )}

      {activeTab === 'board' && (
        <RdSubmoduleOverviewBoard module="testing" onFetchDashboard={onFetchDashboard} />
      )}
    </WorkbenchPage>
  );
}
