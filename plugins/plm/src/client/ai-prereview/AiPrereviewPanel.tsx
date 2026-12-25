import { useHasAccessControlProvider, useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Sparkles } from 'lucide-react';
import type { APIClientLike } from '@nocobase/client';
import {
  AI_PREREVIEW_RUN_MODE_LABELS,
  AI_PREREVIEW_RUN_MODES,
  REVIEW_NODE_OPTIONS, reviewNodeFor, isReviewNodeKey, AI_PREREVIEW_VERDICT_LABELS,
  AI_PREREVIEW_STAGE_LABELS,
  type AiPrereviewDimensionSummary,
  type AiPrereviewEvidenceStatus,
  type AiPrereviewFinding,
  type AiPrereviewProjectOption,
  type AiPrereviewRunMode,
  type AiPrereviewRunRecord,
  type AiPrereviewRunResponse,
  type AiPrereviewStageCode,
  type AiPrereviewVetoItem,
} from '../../shared/ai-prereview/index';
import { AiPrereviewBriefView } from './AiPrereviewBriefView';
import {
  AiPrereviewDetailsSection,
  type FindingFilter,
} from './AiPrereviewDetailsSection';
import { useAiPrereviewApi, type AiPrereviewApiClient } from './aiPrereviewApi';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_PURPLE_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  SURFACE_BASE,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TrafficLightDot,
  VERDICT_THEME,
} from './aiPrereviewStyles';

const EVIDENCE_BADGE_MAP: Record<
  AiPrereviewEvidenceStatus,
  { label: string; border: string; bg: string; color: string }
> = {
  verified: { label: '实库已核验', border: '1px solid var(--border)', bg: 'var(--cs-success-bg)', color: 'var(--cs-success-fg)' },
  partial: { label: '部分已核验', border: '1px solid var(--border)', bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)' },
  empty_table: { label: '空表/未建表', border: '1px solid var(--border)', bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)' },
  no_match: { label: '目标无匹配', border: '1px solid var(--border)', bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)' },
  unlinked_project: { label: '未关联料号', border: '1px solid var(--border)', bg: 'var(--cs-warning-bg)', color: 'var(--cs-warning-fg)' },
  unavailable: { label: '查询暂不可用', border: '1px solid var(--border)', bg: 'var(--cs-danger-bg)', color: 'var(--cs-danger-fg)' },
  not_retained: { label: '历史未留存', border: '1px solid var(--border)', bg: 'var(--muted)', color: 'var(--foreground)' },
};

export interface AiPrereviewPanelProps {
  apiClient?: APIClientLike | null;
  api?: AiPrereviewApiClient;
  initialProjectCode?: string;
  lockedProjectId?: string;
  readOnly?: boolean;
  initialNodeKey?: string;
  nodeCode?: string | null;
  reviewStage?: string | null;
  initialStageCode?: AiPrereviewStageCode;
  projects?: AiPrereviewProjectOption[];
  onToast?: (msg: string) => void;
}

// The example workflow has multiple review gates per phase. A phase alone
// cannot distinguish the charter from the requirements checklist.
const gateAliases = new Map<string, AiPrereviewStageCode>([
  ['gate_charter', 'node_1_13'], ['立项', 'node_1_13'],
  ['review_1', 'node_2_17'], ['需求', 'node_2_17'],
  ['review_2', 'node_3_10'], ['总设计方案', 'node_3_10'],
  ['review_3', 'node_3_22'], ['研发评审', 'node_3_22'],
  ['review_4', 'node_4_9'], ['详细设计方案', 'node_4_9'],
  ['review_5', 'node_4_17'], ['evt', 'node_4_17'],
  ['dvt', 'node_5_24'], ['mp', 'node_6_15'],
]);

function resolveGate(value?: string | null) {
  const key = value?.trim().toLowerCase() ?? '';
  const node = key.replace(/^(\d+)\.(\d+)$/, 'node_$1_$2');
  if (isReviewNodeKey(node)) return node;
  const legacy = key.replace(/^gate_/, '').toUpperCase();
  if (Object.hasOwn(AI_PREREVIEW_STAGE_LABELS, legacy)) return reviewNodeFor(legacy as AiPrereviewStageCode);
  return gateAliases.get(key);
}

export function AiPrereviewPanel({
  apiClient,
  api: explicitApi,
  initialProjectCode = '',
  lockedProjectId,
  readOnly = false,
  initialNodeKey,
  nodeCode,
  reviewStage,
  initialStageCode,
  projects: initialProjects,
  onToast,
}: AiPrereviewPanelProps) {
  const hookApi = useAiPrereviewApi(apiClient);
  const api = explicitApi ?? hookApi;

  const [projects, setProjects] = useState<AiPrereviewProjectOption[]>(initialProjects ?? []);
  const [selectedProjectCode, setSelectedProjectCode] = useState(initialProjectCode);
  const targetCode = (lockedProjectId ?? selectedProjectCode).trim();
  const targetProject = projects.find(p => p.project_code === targetCode);
  const { capabilities } = useWorkbenchCapabilities();
  const withProvider = useHasAccessControlProvider();
  const isReadOnly = readOnly || (withProvider && !capabilities.canWriteWorkbench);
  const resolved = initialNodeKey === undefined
    ? reviewNodeFor(initialStageCode ?? 'node_1_13')
    : resolveGate(initialNodeKey) ?? resolveGate(nodeCode) ?? resolveGate(reviewStage) ?? resolveGate(initialStageCode);
  // Project details can arrive after history. Resolve the same gate in place so
  // that loading its criteria does not discard a history selection or error.
  const lockedGate = !!lockedProjectId && initialNodeKey !== undefined && !!resolved;
  const [manualStage, setManualStage] = useState<AiPrereviewStageCode>();
  const selectedStageCode = (lockedGate ? resolved : manualStage ?? resolved) ?? '';
  const [runMode, setRunMode] = useState<AiPrereviewRunMode>('deterministic_audit');

  const [history, setHistory] = useState<AiPrereviewRunRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeRun, setActiveRun] = useState<AiPrereviewRunRecord | null>(null);
  const [briefMarkdown, setBriefMarkdown] = useState('');
  const [briefSafeText, setBriefSafeText] = useState('');
  const [briefCsv, setBriefCsv] = useState('');
  const [dimensions, setDimensions] = useState<AiPrereviewDimensionSummary[]>([]);
  const [vetoItems, setVetoItems] = useState<AiPrereviewVetoItem[]>([]);
  const [recommendedActions, setRecommendedActions] = useState<string[]>([]);
  const [findingFilter, setFindingFilter] = useState<FindingFilter>('ALL');

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await api.listHistory({ limit: 30, ...(lockedProjectId && { project_code: lockedProjectId }) });
      if (lockedProjectId) {
        setHistory(res.rows.filter(row => row.project_code === lockedProjectId));
        setProjects(res.projects.filter(p => p.project_code === lockedProjectId));
        return;
      }
      setHistory(res.rows);
      if ((!initialProjects || initialProjects.length === 0) && res.projects.length > 0) {
        setProjects(res.projects);
      }
      setSelectedProjectCode((prev) => {
        if (prev) return prev;
        return (initialProjects?.[0] ?? res.projects[0])?.project_code ?? '';
      });
    } catch (err) {
      setErrorMsg(errorText(err, '加载预审历史记录失败'));
    } finally {
      setLoadingHistory(false);
    }
  }, [api, initialProjects, lockedProjectId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const showBrief = (res: AiPrereviewRunResponse) => {
    if (lockedProjectId && res.run.project_code !== lockedProjectId) {
      setErrorMsg('预审记录不属于当前项目');
      return false;
    }
    setFindingFilter('ALL');
    setActiveRun(res.run);
    setBriefMarkdown(res.briefMarkdown);
    setBriefSafeText(res.briefSafeText);
    setBriefCsv(res.briefCsv);
    setDimensions(res.dimensions);
    setVetoItems(res.vetoItems);
    setRecommendedActions(res.recommendedActions);
    return true;
  };

  const handleRunPrereview = async () => {
    if (isReadOnly || running || !selectedStageCode) return;
    if (!targetCode) {
      setErrorMsg('请先选择需要执行阶段预审的研发项目');
      return;
    }
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await api.runPrereview({
        project_id: targetProject?.id ?? undefined,
        project_code: targetCode,
        stage_code: selectedStageCode,
        run_mode: runMode,
      });
      if (reviewNodeFor(res.run.stage_code) !== selectedStageCode) {
        setErrorMsg('预审结果与所选评审关口不一致，请重新核对节点');
        return;
      }
      if (!showBrief(res)) return;
      onToast?.(
        `预审完成：${res.run.project_code} ${AI_PREREVIEW_STAGE_LABELS[res.run.stage_code]}（就绪分 ${res.run.readiness_score}/100）`,
      );
      await loadHistory();
    } catch (err) {
      setErrorMsg(errorText(err, '执行实时预审失败'));
    } finally {
      setRunning(false);
    }
  };

  const handleSelectHistoryRun = async (runId: number | string) => {
    setErrorMsg(null);
    try {
      const res = await api.getBrief({ run_id: runId, ...(lockedProjectId && { project_code: lockedProjectId }) });
      showBrief(res);
    } catch (err) {
      setErrorMsg(errorText(err, '加载历史预审简报失败'));
    }
  };

  const filteredFindings = useMemo<AiPrereviewFinding[]>(() => {
    const all = activeRun?.findings_json ?? [];
    if (findingFilter === 'BLOCKERS') {
      return all.filter((f) => f.severity === 'veto' || f.severity === 'critical');
    }
    if (findingFilter === 'EMPTY_TABLES') {
      return all.filter((f) => f.evidenceStatus === 'empty_table');
    }
    return all;
  }, [activeRun, findingFilter]);

  const verdictTheme = activeRun ? VERDICT_THEME[activeRun.overall_verdict] : null;

  return (
    <div
      className="cry-rd-root"
      data-testid="ai-prereview-panel"
      style={{ display: 'flex', flexDirection: 'column', gap: 16, color: TEXT_PRIMARY }}
    >
      <section style={CARD_STYLE} aria-label="AI 预审控制栏">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: TEXT_PRIMARY }}>
              基准产品 AI 评审预审与一页纸高管简报引擎
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 12, color: TEXT_MUTED }}>
              逐项核验所选节点的评审清单，按否决项和常规审查项阈值生成结论。预审仅在工作台留痕。
            </p>
          </div>
          {isReadOnly ? (
            <span role="status" data-testid="ai-prereview-readonly" style={{ color: TEXT_MUTED }}>
              当前项目只读，仅可查看预审历史。
            </span>
          ) : (
            <button
              type="button"
              data-testid="ai-prereview-run-btn"
              style={{ ...BTN_PRIMARY_PURPLE_STYLE, opacity: running ? 0.72 : 1 }}
              disabled={running || !selectedStageCode}
              onClick={() => void handleRunPrereview()}
            >
              <Sparkles size={15} />
              {running ? '正在实库预审…' : '执行实时预审'}
            </button>
          )}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
            <span>目标研发项目</span>
            {lockedProjectId ? (
              <strong data-testid="ai-prereview-locked-project">{targetProject?.name || lockedProjectId}</strong>
            ) : projects.length > 0 ? (
              <RdSelect
                aria-label="选择研发项目"
                data-testid="ai-prereview-project-select"
                style={INPUT_STYLE}
                value={selectedProjectCode}
                onValueChange={(nextValue) => setSelectedProjectCode(nextValue)}
                options={[
                  { value: '', label: '请选择研发项目' },
                  ...projects.map((p) => ({ value: p.project_code, label: `${p.name}（${p.project_code}）` })),
                ]}
              />
            ) : (
              <input
                aria-label="输入项目编号"
                data-testid="ai-prereview-project-input"
                style={INPUT_STYLE}
                placeholder="输入项目编号（如 PRJ-GRID8711）"
                value={selectedProjectCode}
                onChange={(e) => setSelectedProjectCode(e.target.value)}
              />
            )}
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
            <span>目标评审关口阶段</span>
            {!resolved && <span>当前节点「{initialNodeKey || '未选择'}」无法自动匹配，请手动选择评审关口</span>}
            <RdSelect
              aria-label="选择评审阶段"
              data-testid="ai-prereview-stage-select"
              disabled={isReadOnly || running || lockedGate}
              style={INPUT_STYLE}
              value={selectedStageCode}
              onValueChange={(nextValue) => setManualStage(nextValue as AiPrereviewStageCode)}
              options={resolved ? REVIEW_NODE_OPTIONS : [{ value: '', label: '请选择评审关口' }, ...REVIEW_NODE_OPTIONS]}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: TEXT_SECONDARY }}>
            <span>预审执行模式</span>
            <RdSelect
              aria-label="选择预审模式"
              data-testid="ai-prereview-mode-select"
              disabled={isReadOnly}
              style={INPUT_STYLE}
              value={runMode}
              onValueChange={(nextValue) => setRunMode(nextValue as AiPrereviewRunMode)}
              options={AI_PREREVIEW_RUN_MODES.map((m) => ({ value: m, label: AI_PREREVIEW_RUN_MODE_LABELS[m] }))}
            />
          </label>
        </div>

        {errorMsg ? (
          <div
            role="alert"
            data-testid="ai-prereview-error"
            style={{
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              backgroundColor: 'var(--cs-danger-bg)',
              color: 'var(--cs-danger-fg)',
              fontSize: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <AlertTriangle size={14} />
            <span>{errorMsg}</span>
          </div>
        ) : null}
      </section>

      {activeRun && verdictTheme ? (
        <section
          data-testid="ai-prereview-verdict-card"
          style={{
            ...CARD_STYLE,
            border: `1px solid ${verdictTheme.border}`,
            backgroundColor: SURFACE_BASE,
          }}
          aria-label="预审红黄绿灯判定卡"
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                data-testid="ai-prereview-verdict-pill"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 7,
                  padding: '5px 12px',
                  borderRadius: 999,
                  border: `1px solid ${verdictTheme.border}`,
                  backgroundColor: verdictTheme.bg,
                  color: verdictTheme.text,
                  fontSize: 13,
                  fontWeight: 700,
                }}
              >
                <TrafficLightDot color={verdictTheme.dot} />
                {isReviewNodeKey(activeRun.stage_code) ? AI_PREREVIEW_VERDICT_LABELS[activeRun.overall_verdict] : verdictTheme.shortLabel}
              </span>
              <span style={{ fontSize: 13, fontWeight: 600, color: TEXT_PRIMARY }}>
                {activeRun.project_name || activeRun.project_code} · {AI_PREREVIEW_STAGE_LABELS[activeRun.stage_code] ?? activeRun.stage_code}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12, color: TEXT_MUTED }}>上会就绪分</div>
                <div
                  data-testid="ai-prereview-score"
                  style={{ fontSize: 22, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: verdictTheme.text }}
                >
                  {activeRun.readiness_score}
                  <span style={{ fontSize: 12, fontWeight: 500, color: TEXT_MUTED }}> / 100</span>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12, color: TEXT_MUTED }}>一票否决未过</div>
                <div
                  data-testid="ai-prereview-veto-count"
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    color: activeRun.veto_fail_count > 0 ? 'var(--cs-danger-fg)' : 'var(--cs-success-fg)',
                  }}
                >
                  {activeRun.veto_fail_count}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 12, color: TEXT_MUTED }}>{isReviewNodeKey(activeRun.stage_code) ? '待核验' : '必交件缺阻'}</div>
                <div
                  data-testid="ai-prereview-missing-count"
                  style={{
                    fontSize: 18,
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    color: activeRun.mandatory_missing_count > 0 ? 'var(--cs-warning-fg)' : 'var(--cs-success-fg)',
                  }}
                >
                  {isReviewNodeKey(activeRun.stage_code) ? dimensions[0]?.warningCount : activeRun.mandatory_missing_count}
                </div>
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 10,
            }}
          >
            {dimensions.map((dim) => {
              const badge = EVIDENCE_BADGE_MAP[dim.evidenceStatus] ?? EVIDENCE_BADGE_MAP.empty_table;
              return (
                <div
                  key={dim.dimension}
                  data-testid={`ai-prereview-dim-${dim.dimension}`}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    border: BORDER_SUBTLE,
                    backgroundColor: SURFACE_MUTED,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 600, color: TEXT_PRIMARY }}>{dim.label}</span>
                    <span
                      style={{
                        fontSize: 12,
                        padding: '1px 6px',
                        borderRadius: 999,
                        border: badge.border,
                        backgroundColor: badge.bg,
                        color: badge.color,
                      }}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: TEXT_SECONDARY, lineHeight: 1.45 }}>{dim.summary}</div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <AiPrereviewDetailsSection
        vetoItems={vetoItems}
        filteredFindings={filteredFindings}
        findingFilter={findingFilter}
        onFilterChange={setFindingFilter}
        recommendedActions={recommendedActions}
        hasActiveRun={Boolean(activeRun)}
      />

      <AiPrereviewBriefView
        briefMarkdown={briefMarkdown}
        briefSafeText={briefSafeText}
        briefCsv={briefCsv}
        activeRun={activeRun}
        history={history}
        loadingHistory={loadingHistory}
        onSelectHistoryRun={(id) => void handleSelectHistoryRun(id)}
        onToast={onToast}
      />
    </div>
  );
}
