import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Button,
  Input,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { TestDrawer } from './TestDrawer';
import { TestOwnerPicker } from './TestOwnerPicker';
import { TestPlanRoundModal } from './TestPlanRoundModal';
import {
  DEFAULT_STAGES,
  PLAN_STATUS_LABELS,
  RUN_RESULT_LABELS,
  useTestTypeDictionary,
  type TestMgmtApiClient,
  type TestPlanRecord,
  type TestPlanRoundDiffItem,
  type TestPlanRoundRecord,
  type TestPlanStatus,
} from './testMgmtApi';

export interface TestPlanDetailDrawerProps {
  open: boolean;
  api: TestMgmtApiClient;
  plan: TestPlanRecord | null;
  canWrite: boolean;
  onClose: () => void;
  onPlanUpdated: (updated?: TestPlanRecord) => Promise<void> | void;
  onToast?: (msg: string) => void;
}

function formatVersionsCompact(hw?: string, fw?: string, sw?: string): string {
  const parts = [
    hw?.trim() ? `HW ${hw.trim()}` : '',
    fw?.trim() ? `FW ${fw.trim()}` : '',
    sw?.trim() ? `SW ${sw.trim()}` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : '—';
}

function classifyDiff(item: TestPlanRoundDiffItem): { label: string; tone: 'ok' | 'danger' | 'warn' | 'quiet' } {
  if ((item.from === 'fail' || item.from === 'block') && item.to === 'pass') {
    return { label: '已修复', tone: 'ok' };
  }
  if (item.to === 'fail') {
    return { label: '回归失败', tone: 'danger' };
  }
  if (item.to === 'block') {
    return { label: '新增阻塞', tone: 'warn' };
  }
  return { label: '状态变更', tone: 'quiet' };
}

export function TestPlanDetailDrawer({
  open,
  api,
  plan,
  canWrite,
  onClose,
  onPlanUpdated,
  onToast,
}: TestPlanDetailDrawerProps) {
  const testTypeDict = useTestTypeDictionary();

  const [name, setName] = useState('');
  const [stage, setStage] = useState('DVT');
  const [testType, setTestType] = useState('functional');
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState('');
  const [plannedStart, setPlannedStart] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');
  const [hwVersion, setHwVersion] = useState('');
  const [fwVersion, setFwVersion] = useState('');
  const [swVersion, setSwVersion] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [rounds, setRounds] = useState<TestPlanRoundRecord[]>([]);
  const [roundsLoading, setRoundsLoading] = useState(false);
  const [roundModalOpen, setRoundModalOpen] = useState(false);

  const syncForm = useCallback((p: TestPlanRecord) => {
    setName(p.name);
    setStage(p.stage);
    setTestType(p.testType || 'functional');
    setOwnerUserId(p.ownerUserId ?? null);
    setOwnerName(p.ownerName === '—' ? '' : p.ownerName);
    setPlannedStart(p.plannedStart ?? '');
    setPlannedEnd(p.plannedEnd ?? '');
    setHwVersion(p.hwVersion ?? '');
    setFwVersion(p.fwVersion ?? '');
    setSwVersion(p.swVersion ?? '');
    setError(null);
  }, []);

  const loadRounds = useCallback(async (planId: number | string) => {
    setRoundsLoading(true);
    try {
      const res = await api.listTestPlanRounds(planId);
      setRounds(res.items);
    } catch {
      setRounds([]);
    } finally {
      setRoundsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!open || !plan) return;
    syncForm(plan);
    void loadRounds(plan.id);
  }, [open, plan, syncForm, loadRounds]);

  const diffRows = useMemo(() => {
    const out: Array<TestPlanRoundDiffItem & { roundNo: number }> = [];
    for (const r of rounds) {
      for (const d of r.diff) {
        out.push({ ...d, roundNo: r.roundNo });
      }
    }
    return out;
  }, [rounds]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!plan || !canWrite) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('请填写测试计划名称');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updatePlan({
        id: plan.id,
        name: trimmed,
        stage,
        testType,
        ownerUserId,
        ownerName: ownerName.trim() || null,
        plannedStart: plannedStart || null,
        plannedEnd: plannedEnd || null,
        hwVersion: hwVersion.trim(),
        fwVersion: fwVersion.trim(),
        swVersion: swVersion.trim(),
        expectedLockVersion: plan.lockVersion,
      });
      onToast?.(`已更新测试计划「${updated.name}」`);
      await onPlanUpdated(updated);
    } catch (err) {
      setError(errorText(err, '保存测试计划失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleTransitionStatus = async (nextStatus: TestPlanStatus, label: string) => {
    if (!plan || !canWrite) return;
    setActionBusy(true);
    setError(null);
    try {
      const updated = await api.updatePlan({
        id: plan.id,
        status: nextStatus,
        expectedLockVersion: plan.lockVersion,
      });
      onToast?.(`测试计划「${plan.name}」已${label}`);
      await onPlanUpdated(updated);
    } catch (err) {
      setError(errorText(err, `计划${label}失败`));
    } finally {
      setActionBusy(false);
    }
  };

  const handleArchiveToggle = async (restore: boolean) => {
    if (!plan || !canWrite) return;
    setActionBusy(true);
    setError(null);
    try {
      const updated = await api.archiveOrRestoreTestPlan({
        planId: plan.id,
        restore,
        expectedLockVersion: plan.lockVersion,
      });
      onToast?.(restore ? `已恢复测试计划「${plan.name}」` : `已归档测试计划「${plan.name}」`);
      await onPlanUpdated(updated);
    } catch (err) {
      setError(errorText(err, restore ? '恢复计划失败' : '归档计划失败'));
    } finally {
      setActionBusy(false);
    }
  };

  const canStartNewRound = Boolean(
    plan && canWrite && plan.status !== 'archived' && plan.status !== 'cancelled',
  );
  const statusMeta = plan ? PLAN_STATUS_LABELS[plan.status] : null;

  return (
    <>
      <TestDrawer
        open={open && Boolean(plan)}
        title={plan ? `${plan.name} · 计划详情` : '计划详情'}
        subtitle={plan ? `${plan.planCode} · 第 ${plan.currentRound ?? 1} 轮` : undefined}
        drawerKey="plan-detail"
        onClose={onClose}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              关闭
            </Button>
            {canWrite && plan && plan.status !== 'archived' && (
              <Button
                type="submit"
                form="rd-tm-plan-detail-form"
                className="cs-btn--primary"
                disabled={saving || actionBusy}
                data-save-plan-detail="true"
              >
                {saving ? '保存中…' : '保存计划信息'}
              </Button>
            )}
          </>
        }
      >
        {plan && (
          <>
            {error && <div className="rd-tm-error-box" role="alert">{error}</div>}

            <div className="rd-tm-lifecycle-bar">
              <div className="rd-tm-lifecycle-meta">
                {statusMeta && <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>}
                <StatusPill tone="neutral">当前 R{plan.currentRound ?? 1}</StatusPill>
                {plan.archivedAt && (
                  <span className="rd-tm-cell-sub">归档于 {plan.archivedAt.slice(0, 10)}</span>
                )}
              </div>
              {canWrite && (
                <div className="rd-tm-lifecycle-actions">
                  {plan.status === 'draft' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionBusy}
                      data-detail-plan-start="true"
                      onClick={() => void handleTransitionStatus('in_progress', '启动')}
                    >
                      启动
                    </Button>
                  )}
                  {(plan.status === 'in_progress' || plan.status === 'blocked') && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={actionBusy}
                        data-detail-plan-complete="true"
                        onClick={() => void handleTransitionStatus('completed', '完成')}
                      >
                        完成
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={actionBusy}
                        data-detail-plan-cancel="true"
                        onClick={() => void handleTransitionStatus('cancelled', '取消')}
                      >
                        取消
                      </Button>
                    </>
                  )}
                  {plan.status === 'archived' ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionBusy}
                      data-detail-plan-restore="true"
                      onClick={() => void handleArchiveToggle(true)}
                    >
                      恢复计划
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={actionBusy}
                      data-detail-plan-archive="true"
                      onClick={() => void handleArchiveToggle(false)}
                    >
                      归档
                    </Button>
                  )}
                </div>
              )}
            </div>

            <form
              id="rd-tm-plan-detail-form"
              onSubmit={(e) => void handleSave(e)}
              className="rd-tm-form-stack"
            >
              <div className="rd-tm-field">
                <label className="rd-tm-field-label" htmlFor="tm-detail-plan-name">
                  测试计划名称
                </label>
                <Input
                  id="tm-detail-plan-name"
                  type="text"
                  disabled={!canWrite || plan.status === 'archived'}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="rd-tm-field-grid-2">
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-plan-type">
                    测试类型
                  </label>
                  <RdSelect
                    id="tm-detail-plan-type"
                    aria-label="编辑测试类型"
                    value={testType}
                    disabled={!canWrite || plan.status === 'archived'}
                    onValueChange={setTestType}
                    options={testTypeDict.choices(testType)}
                  />
                </div>
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-plan-stage">
                    研发阶段
                  </label>
                  <RdSelect
                    id="tm-detail-plan-stage"
                    aria-label="编辑研发阶段"
                    value={stage}
                    disabled={!canWrite || plan.status === 'archived'}
                    onValueChange={setStage}
                    options={DEFAULT_STAGES.map((s) => ({ value: s, label: s }))}
                  />
                </div>
              </div>

              <div className="rd-tm-field-grid-2">
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-plan-start">
                    计划开始日期
                  </label>
                  <Input
                    id="tm-detail-plan-start"
                    type="date"
                    disabled={!canWrite || plan.status === 'archived'}
                    value={plannedStart}
                    onChange={(e) => setPlannedStart(e.target.value)}
                  />
                </div>
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-plan-end">
                    计划结束日期
                  </label>
                  <Input
                    id="tm-detail-plan-end"
                    type="date"
                    disabled={!canWrite || plan.status === 'archived'}
                    value={plannedEnd}
                    onChange={(e) => setPlannedEnd(e.target.value)}
                  />
                </div>
              </div>

              <div className="rd-tm-field">
                <label className="rd-tm-field-label" htmlFor="tm-detail-plan-owner">
                  负责人
                </label>
                <TestOwnerPicker
                  api={api}
                  id="tm-detail-plan-owner"
                  ariaLabel="编辑负责人"
                  enabled={open}
                  ownerUserId={ownerUserId}
                  ownerName={ownerName}
                  disabled={!canWrite || plan.status === 'archived'}
                  onChange={(next) => {
                    setOwnerUserId(next.ownerUserId);
                    setOwnerName(next.ownerName);
                  }}
                />
              </div>

              <div className="rd-tm-field-grid-3">
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-hw">
                    被测硬件版本
                  </label>
                  <Input
                    id="tm-detail-hw"
                    type="text"
                    disabled={!canWrite || plan.status === 'archived'}
                    placeholder="HW 版本"
                    value={hwVersion}
                    onChange={(e) => setHwVersion(e.target.value)}
                  />
                </div>
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-fw">
                    被测固件版本
                  </label>
                  <Input
                    id="tm-detail-fw"
                    type="text"
                    disabled={!canWrite || plan.status === 'archived'}
                    placeholder="FW 版本"
                    value={fwVersion}
                    onChange={(e) => setFwVersion(e.target.value)}
                  />
                </div>
                <div className="rd-tm-field">
                  <label className="rd-tm-field-label" htmlFor="tm-detail-sw">
                    被测软件版本
                  </label>
                  <Input
                    id="tm-detail-sw"
                    type="text"
                    disabled={!canWrite || plan.status === 'archived'}
                    placeholder="SW 版本"
                    value={swVersion}
                    onChange={(e) => setSwVersion(e.target.value)}
                  />
                </div>
              </div>
            </form>

            {/* Multi-Round Regression Comparison */}
            <div className="rd-tm-round-section" data-plan-rounds-section="true">
              <div className="rd-tm-section-head">
                <span className="rd-tm-section-title">多轮回归通过率对比</span>
                {canWrite && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!canStartNewRound}
                    data-open-new-round-modal="true"
                    onClick={() => setRoundModalOpen(true)}
                  >
                    发起新一轮回归
                  </Button>
                )}
              </div>

              <div className="rd-tm-step-table-wrap">
                <Table className="rd-tm-table" aria-label="多轮回归对比表">
                  <TableHeader>
                    <TableRow>
                      <TableHead>轮次</TableHead>
                      <TableHead>被测版本</TableHead>
                      <TableHead>通过</TableHead>
                      <TableHead>失败</TableHead>
                      <TableHead>阻塞</TableHead>
                      <TableHead>通过率</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {roundsLoading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="rd-tm-empty-cell">
                          正在加载轮次数据…
                        </TableCell>
                      </TableRow>
                    ) : rounds.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="rd-tm-empty-cell">
                          暂无多轮回归记录
                        </TableCell>
                      </TableRow>
                    ) : (
                      rounds.map((r) => (
                        <TableRow key={r.roundNo} data-round-row={String(r.roundNo)}>
                          <TableCell>
                            <div className="rd-tm-cell-title">R{r.roundNo}</div>
                            <div className="rd-tm-cell-sub">{r.name}</div>
                          </TableCell>
                          <TableCell>
                            <div className="rd-tm-cell-sub">
                              {formatVersionsCompact(r.hwVersion, r.fwVersion, r.swVersion)}
                            </div>
                          </TableCell>
                          <TableCell className="rd-tm-t-ok">{r.summary.pass}</TableCell>
                          <TableCell className="rd-tm-t-err">{r.summary.fail}</TableCell>
                          <TableCell className="rd-tm-t-warn">{r.summary.block}</TableCell>
                          <TableCell>
                            <span
                              className="rd-tm-pass-rate"
                              data-tone={r.summary.passRate >= 85 ? 'ok' : r.summary.passRate >= 60 ? 'neutral' : 'danger'}
                            >
                              {r.summary.passRate}%
                            </span>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Cross-Round Diff Table */}
            <div className="rd-tm-round-section" data-plan-rounds-diff="true">
              <div className="rd-tm-section-title">跨轮失败与修复变化</div>
              <div className="rd-tm-step-table-wrap">
                <Table className="rd-tm-table" aria-label="跨轮变化明细表">
                  <TableHeader>
                    <TableRow>
                      <TableHead>轮次</TableHead>
                      <TableHead>用例编号</TableHead>
                      <TableHead>上一轮</TableHead>
                      <TableHead>本轮</TableHead>
                      <TableHead>变化</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {diffRows.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="rd-tm-empty-cell">
                          暂无跨轮状态变化
                        </TableCell>
                      </TableRow>
                    ) : (
                      diffRows.map((d, idx) => {
                        const kind = classifyDiff(d);
                        return (
                          <TableRow key={`${d.roundNo}-${d.caseId}-${idx}`}>
                            <TableCell className="rd-tm-mono">R{d.roundNo}</TableCell>
                            <TableCell className="rd-tm-mono">{d.caseCode}</TableCell>
                            <TableCell>
                              <StatusPill tone={RUN_RESULT_LABELS[d.from].tone}>
                                {RUN_RESULT_LABELS[d.from].label}
                              </StatusPill>
                            </TableCell>
                            <TableCell>
                              <StatusPill tone={RUN_RESULT_LABELS[d.to].tone}>
                                {RUN_RESULT_LABELS[d.to].label}
                              </StatusPill>
                            </TableCell>
                            <TableCell>
                              <StatusPill tone={kind.tone}>{kind.label}</StatusPill>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </>
        )}
      </TestDrawer>

      {plan && (
        <TestPlanRoundModal
          open={roundModalOpen}
          api={api}
          plan={plan}
          onOpenChange={setRoundModalOpen}
          onCreated={async () => {
            await loadRounds(plan.id);
            await onPlanUpdated();
          }}
          onToast={onToast}
        />
      )}
    </>
  );
}
