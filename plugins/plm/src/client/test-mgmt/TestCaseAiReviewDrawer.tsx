import React, { useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { TestDrawer } from './TestDrawer';
import type { TestProjectOption } from './TestPlansTab';
import type {
  TestCaseAiFinding,
  TestCaseAiReviewResponse,
  TestMgmtApiClient,
  TestSuiteRecord,
} from './testMgmtApi';

export interface TestCaseAiReviewDrawerProps {
  open: boolean;
  api: TestMgmtApiClient;
  suites: TestSuiteRecord[];
  projectOptions: TestProjectOption[];
  canWrite: boolean;
  onClose: () => void;
  onAdopted: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const SEVERITY_META: Record<'high' | 'medium' | 'low', { label: string; tone: 'danger' | 'warn' | 'quiet' }> = {
  high: { label: '高优风险', tone: 'danger' },
  medium: { label: '中优缺口', tone: 'warn' },
  low: { label: '低优建议', tone: 'quiet' },
};

const KIND_LABELS: Record<string, string> = {
  coverage: '需求未覆盖',
  boundary: '缺少边界条件',
  recovery: '异常恢复',
  firmware: '固件回归',
  preconditions: '前置条件',
  expected: '预期结果',
};

export function TestCaseAiReviewDrawer({
  open,
  api,
  suites,
  projectOptions,
  canWrite,
  onClose,
  onAdopted,
  onToast,
}: TestCaseAiReviewDrawerProps) {
  const [projectId, setProjectId] = useState('');
  const [suiteId, setSuiteId] = useState('');
  const [loading, setLoading] = useState(false);
  const [adoptingKey, setAdoptingKey] = useState<string | null>(null);
  const [adoptedIndices, setAdoptedIndices] = useState<Set<number>>(() => new Set());
  const [result, setResult] = useState<TestCaseAiReviewResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const highRiskCount = useMemo(
    () => (result?.findings ?? []).filter((f) => f.severity === 'high').length,
    [result],
  );

  const handleProjectChange = (nextProjectId: string) => {
    requestSeqRef.current += 1;
    setProjectId(nextProjectId);
    setResult(null);
    setErrorMsg(null);
    setAdoptedIndices(new Set());
  };

  const handleSuiteChange = (nextSuiteId: string) => {
    requestSeqRef.current += 1;
    setSuiteId(nextSuiteId);
    setResult(null);
    setErrorMsg(null);
    setAdoptedIndices(new Set());
  };

  const handleRunReview = async () => {
    const reqSeq = ++requestSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    setAdoptedIndices(new Set());
    try {
      const res = await api.runTestCaseAiReview({
        projectId: projectId || null,
        suiteId: suiteId || null,
      });
      if (requestSeqRef.current === reqSeq) {
        setResult(res);
      }
    } catch (err) {
      if (requestSeqRef.current === reqSeq) {
        setResult(null);
        setErrorMsg(errorText(err, '执行 AI 用例评审失败'));
      }
    } finally {
      if (requestSeqRef.current === reqSeq) {
        setLoading(false);
      }
    }
  };

  const handleAdopt = async (findings: TestCaseAiFinding[], indices: number[], key: string) => {
    if (!canWrite || findings.length === 0) return;
    setAdoptingKey(key);
    setErrorMsg(null);
    try {
      const res = await api.adoptTestCaseAiFindings({
        projectId: projectId || null,
        suiteId: suiteId || null,
        items: findings,
      });
      setAdoptedIndices((prev) => {
        const next = new Set(prev);
        for (const i of indices) next.add(i);
        return next;
      });
      onToast?.(`已采纳并写入 ${res.createdCount} 条测试用例草案`);
      await onAdopted();
    } catch (err) {
      setErrorMsg(errorText(err, '采纳评审建议失败'));
    } finally {
      setAdoptingKey(null);
    }
  };

  const remainingIndices = useMemo(() => {
    if (!result) return [];
    return result.findings
      .map((_, idx) => idx)
      .filter((idx) => !adoptedIndices.has(idx));
  }, [result, adoptedIndices]);

  return (
    <TestDrawer
      open={open}
      title="AI 用例覆盖评审"
      subtitle="基于需求与现有用例自动识别覆盖缺口、边界条件与固件回归风险"
      drawerKey="case-ai-review"
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            关闭
          </Button>
          {canWrite && result && remainingIndices.length > 0 && (
            <Button
              type="button"
              className="cs-btn--primary"
              disabled={adoptingKey !== null}
              data-adopt-all-findings="true"
              onClick={() =>
                void handleAdopt(
                  remainingIndices.map((idx) => result.findings[idx]),
                  remainingIndices,
                  'all',
                )
              }
            >
              {adoptingKey === 'all' ? '采纳中…' : `一键采纳全部（${remainingIndices.length}）`}
            </Button>
          )}
        </>
      }
    >
      <div className="rd-tm-form-stack" data-case-ai-review-panel="true">
        {errorMsg && <div className="rd-tm-error-box" role="alert">{errorMsg}</div>}

        <div className="rd-tm-field-grid-2">
          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-ai-project">
              评审项目
            </label>
            <RdSelect
              id="tm-ai-project"
              aria-label="评审项目"
              value={projectId}
              disabled={loading || adoptingKey !== null}
              onValueChange={handleProjectChange}
              options={[
                { value: '', label: '全部项目' },
                ...projectOptions.map((p) => ({
                  value: p.projectId,
                  label: formatProjectDisplayName(p.projectId, p.projectName),
                })),
              ]}
            />
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-ai-suite">
              目标目录
            </label>
            <RdSelect
              id="tm-ai-suite"
              aria-label="目标目录"
              value={suiteId}
              disabled={loading || adoptingKey !== null}
              onValueChange={handleSuiteChange}
              options={[
                { value: '', label: '全部目录' },
                ...suites.map((s) => ({ value: String(s.id), label: s.name })),
              ]}
            />
          </div>
        </div>

        <div>
          <Button
            type="button"
            className="cs-btn--primary"
            disabled={loading}
            data-run-ai-review="true"
            onClick={() => void handleRunReview()}
          >
            <Sparkles size={13} aria-hidden="true" />
            {loading ? '正在分析用例覆盖…' : '运行 AI 评审'}
          </Button>
        </div>

        {result && (
          <>
            <div className="rd-tm-ai-kpi-grid" data-ai-review-metrics="true">
              <div className="rd-tm-ai-kpi">
                <div className="rd-tm-meta-label">覆盖评分</div>
                <div className="rd-tm-ai-kpi-val" data-ai-score="true">{result.score}</div>
              </div>
              <div className="rd-tm-ai-kpi">
                <div className="rd-tm-meta-label">需求覆盖率</div>
                <div className="rd-tm-ai-kpi-val" data-ai-coverage-rate="true">{result.coverageRate}%</div>
              </div>
              <div className="rd-tm-ai-kpi">
                <div className="rd-tm-meta-label">缺口发现数</div>
                <div className="rd-tm-ai-kpi-val" data-ai-findings-count="true">{result.summary.findings}</div>
              </div>
              <div className="rd-tm-ai-kpi">
                <div className="rd-tm-meta-label">高优风险数</div>
                <div className="rd-tm-ai-kpi-val" data-ai-high-risk-count="true">{highRiskCount}</div>
              </div>
            </div>

            {result.findings.length === 0 ? (
              <div className="rd-tm-readonly-box">当前范围内未发现明显用例覆盖缺口。</div>
            ) : (
              <div className="rd-tm-form-stack" data-ai-findings-list="true">
                {result.findings.map((finding, idx) => {
                  const sevMeta = SEVERITY_META[finding.severity];
                  const isAdopted = adoptedIndices.has(idx);
                  return (
                    <div key={`${finding.kind}-${idx}`} className="rd-tm-finding-card" data-ai-finding-card={idx}>
                      <div className="rd-tm-finding-head">
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <StatusPill tone={sevMeta.tone}>{sevMeta.label}</StatusPill>
                          <StatusPill tone="neutral">{KIND_LABELS[finding.kind] ?? finding.kind}</StatusPill>
                        </div>
                        {canWrite && (
                          <Button
                            type="button"
                            size="sm"
                            variant={isAdopted ? 'ghost' : 'outline'}
                            disabled={isAdopted || adoptingKey !== null}
                            data-adopt-finding={String(idx)}
                            onClick={() => void handleAdopt([finding], [idx], String(idx))}
                          >
                            {isAdopted ? '已采纳' : adoptingKey === String(idx) ? '采纳中…' : '采纳写入'}
                          </Button>
                        )}
                      </div>
                      <div className="rd-tm-cell-title">{finding.message}</div>
                      <div className="rd-tm-readonly-box">
                        <div style={{ fontWeight: 500 }}>建议补充用例：{finding.draft.title}</div>
                        <div className="rd-tm-cell-sub">
                          优先级 {finding.draft.priority}
                          {finding.draft.linkedReqIds.length > 0
                            ? ` · 关联需求 ${finding.draft.linkedReqIds.join(', ')}`
                            : ''}
                        </div>
                        {finding.draft.steps[0] && (
                          <div className="rd-tm-cell-sub">
                            步骤：{finding.draft.steps[0].step} → 预期：{finding.draft.steps[0].expected}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </TestDrawer>
  );
}
