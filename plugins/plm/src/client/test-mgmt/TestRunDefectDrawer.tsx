import React, { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Input, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { TestDrawer } from './TestDrawer';
import type {
  StepResultRecord,
  TestMgmtApiClient,
  TestPlanRecord,
  TestPlanRunCreateIssueResponse,
  TestPlanRunRecord,
  TestRunEvidenceItem,
} from './testMgmtApi';

export interface TestRunDefectDrawerProps {
  open: boolean;
  api: TestMgmtApiClient;
  plan: TestPlanRecord;
  roundNo: number;
  run: TestPlanRunRecord | null;
  evidenceItems: TestRunEvidenceItem[];
  stepResults?: StepResultRecord[];
  onClose: () => void;
  onCreated: (res: TestPlanRunCreateIssueResponse, runId: number | string) => void;
}

const SEVERITY_CHOICES = [
  { value: 'S1', label: '严重' },
  { value: 'S0', label: '致命' },
  { value: 'S2', label: '一般' },
] as const;

function buildDeviationLines(results: readonly StepResultRecord[]): string[] {
  return results
    .filter((s) => s.autoVerdict === 'fail')
    .map((s) => {
      const unit = s.unit ? ` ${s.unit}` : '';
      const range =
        s.minValue != null && s.maxValue != null
          ? `${s.minValue}~${s.maxValue}${unit}`
          : s.minValue != null
            ? `>=${s.minValue}${unit}`
            : `<=${s.maxValue}${unit}`;
      const dev = s.deviation != null ? `${s.deviation > 0 ? '+' : ''}${s.deviation}${unit}` : '';
      return `步骤 ${s.stepIndex + 1}：实测 ${s.measuredValue}${unit}，规格 ${range}${dev ? `（偏差 ${dev}）` : ''}`;
    });
}

export function TestRunDefectDrawer({
  open,
  api,
  plan,
  roundNo,
  run,
  evidenceItems,
  stepResults,
  onClose,
  onCreated,
}: TestRunDefectDrawerProps) {
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<string>('S1');
  const [assignee, setAssignee] = useState('');
  const [precondition, setPrecondition] = useState('');
  const [reproSteps, setReproSteps] = useState('');
  const [actual, setActual] = useState('');
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const effectiveStepResults = useMemo(
    () => (stepResults && stepResults.length > 0 ? stepResults : run?.stepResults ?? []),
    [stepResults, run?.stepResults],
  );
  const deviationLines = useMemo(() => buildDeviationLines(effectiveStepResults), [effectiveStepResults]);

  const versionParts = useMemo(
    () => [
      plan.hwVersion ? `HW ${plan.hwVersion}` : '',
      plan.fwVersion ? `FW ${plan.fwVersion}` : '',
      plan.swVersion ? `SW ${plan.swVersion}` : '',
    ].filter(Boolean),
    [plan.hwVersion, plan.fwVersion, plan.swVersion],
  );

  useEffect(() => {
    if (!open || !run) return;
    const stepsText = run.steps
      .map((s) => `${s.no}. ${s.action}${s.expected ? `（预期：${s.expected}）` : ''}`)
      .join('\n');
    const actualParts = [
      run.actualNote || '',
      deviationLines.length > 0 ? `【超标步骤明细】\n${deviationLines.join('\n')}` : '',
    ].filter(Boolean);
    setTitle(`【${plan.stage || '测试'}】${run.title}未通过`);
    setSeverity(run.priority === 'P0' ? 'S0' : 'S1');
    setAssignee('');
    setPrecondition(run.precondition || '');
    setReproSteps(stepsText);
    setActual(actualParts.join('\n\n'));
    const defaultIds = evidenceItems.length > 0
      ? evidenceItems.map((e) => e.id)
      : (run.evidenceAttachmentIds ?? []);
    setSelectedEvidenceIds(defaultIds);
    setErrorMsg(null);
  }, [open, run, plan.stage, deviationLines, evidenceItems]);

  const toggleEvidence = (id: string, checked: boolean) => {
    setSelectedEvidenceIds((prev) =>
      checked ? [...new Set([...prev, id])] : prev.filter((item) => item !== id),
    );
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!run) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg('请填写问题标题');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const versionLine = versionParts.length > 0 ? `【被测版本】${versionParts.join(' · ')}（第 ${roundNo} 轮）` : `【回归轮次】第 ${roundNo} 轮`;
      const descriptionParts = [
        versionLine,
        precondition.trim() ? `【前置条件】\n${precondition.trim()}` : '',
        actual.trim() ? `【实测现象】\n${actual.trim()}` : '',
      ].filter(Boolean);
      const res = await api.createIssueFromRun({
        runId: run.id,
        title: trimmedTitle,
        severity,
        description: descriptionParts.join('\n\n'),
        reproSteps: reproSteps.trim(),
        assigneeRole: assignee.trim() || undefined,
        ...(selectedEvidenceIds.length > 0 ? { evidenceAttachmentIds: selectedEvidenceIds } : {}),
      });
      onCreated(res, run.id);
    } catch (err) {
      setErrorMsg(errorText(err, '转问题提单失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <TestDrawer
      open={open && Boolean(run)}
      title="一键提单至「开发 → 问题」"
      subtitle="自动带出测试版本、轮次、超标明细与证据附件，提单后双向关联用例与缺陷单"
      drawerKey="run-to-issue"
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            form="rd-tm-create-issue-form"
            className="cs-btn--primary"
            disabled={busy}
            data-submit-create-issue="true"
          >
            {busy ? '提单中…' : '确认提单'}
          </Button>
        </>
      }
    >
      {run && (
        <form
          id="rd-tm-create-issue-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="rd-tm-form-stack"
        >
          {errorMsg && <div className="rd-tm-error-box" role="alert">{errorMsg}</div>}

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <span className="rd-tm-field-label">关联项目</span>
              <div className="rd-tm-readonly-box">{formatProjectDisplayName(plan.projectId, plan.projectName)}</div>
            </div>
            <div className="rd-tm-field">
              <span className="rd-tm-field-label">来源测试计划</span>
              <div className="rd-tm-readonly-box">{plan.name} · R{roundNo}</div>
            </div>
          </div>

          <div className="rd-tm-field">
            <span className="rd-tm-field-label">被测版本与来源用例</span>
            <div className="rd-tm-readonly-box" data-defect-context-box="true">
              <div>{run.caseCode} · {run.title}</div>
              <div className="rd-tm-version-row">
                <span className="rd-tm-version-tag">R{roundNo}</span>
                {versionParts.map((v) => (
                  <span key={v} className="rd-tm-version-tag">{v}</span>
                ))}
              </div>
            </div>
          </div>

          {deviationLines.length > 0 && (
            <div className="rd-tm-field" data-defect-deviations-box="true">
              <span className="rd-tm-field-label">自动带出超标步骤明细</span>
              <div className="rd-tm-readonly-box">{deviationLines.join('\n')}</div>
            </div>
          )}

          {(evidenceItems.length > 0 || (run.evidenceAttachmentIds?.length ?? 0) > 0) && (
            <div className="rd-tm-field" data-defect-evidence-picker="true">
              <span className="rd-tm-field-label">随单附带测试证据（默认全选）</span>
              <div className="rd-tm-evidence-box">
                {(evidenceItems.length > 0
                  ? evidenceItems
                  : (run.evidenceAttachmentIds ?? []).map((id) => ({
                      id,
                      filename: `证据附件 ${id}`,
                      mimeType: 'application/octet-stream',
                      sizeBytes: 0,
                    }))
                ).map((item) => {
                  const checked = selectedEvidenceIds.includes(item.id);
                  return (
                    <label key={item.id} className="rd-tm-archived-toggle">
                      <Checkbox
                        aria-label={`随单附带证据 ${item.filename}`}
                        checked={checked}
                        onCheckedChange={(val) => toggleEvidence(item.id, val === true)}
                      />
                      <span>{item.filename}</span>
                      <StatusPill tone="neutral">{item.id}</StatusPill>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-issue-title">
              问题标题
            </label>
            <Input
              id="tm-issue-title"
              className="rd-tm-input"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="rd-tm-field-grid-2">
            <div className="rd-tm-field">
              <span className="rd-tm-field-label">严重程度</span>
              <div className="rd-tm-choice-group" role="group" aria-label="选择严重程度">
                {SEVERITY_CHOICES.map((sev) => (
                  <button
                    key={sev.value}
                    type="button"
                    className="rd-tm-choice-pill"
                    data-active={severity === sev.value ? 'true' : undefined}
                    onClick={() => setSeverity(sev.value)}
                  >
                    {sev.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-issue-assignee">
                指派处理人或角色
              </label>
              <Input
                id="tm-issue-assignee"
                className="rd-tm-input"
                type="text"
                placeholder="例如：硬件结构、嵌入式固件"
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              />
            </div>
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-issue-pre">
              前置条件
            </label>
            <textarea
              id="tm-issue-pre"
              className="rd-tm-textarea"
              style={{ minHeight: 56 }}
              value={precondition}
              onChange={(e) => setPrecondition(e.target.value)}
            />
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-issue-steps">
              复现步骤
            </label>
            <textarea
              id="tm-issue-steps"
              className="rd-tm-textarea"
              style={{ minHeight: 92 }}
              value={reproSteps}
              onChange={(e) => setReproSteps(e.target.value)}
            />
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-issue-actual">
              实测现象
            </label>
            <textarea
              id="tm-issue-actual"
              className="rd-tm-textarea"
              value={actual}
              onChange={(e) => setActual(e.target.value)}
            />
          </div>
        </form>
      )}
    </TestDrawer>
  );
}
