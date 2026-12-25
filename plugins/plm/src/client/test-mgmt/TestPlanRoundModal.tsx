import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@soundworkbench/workbench-kit';
import { Button, Input } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import type {
  TestMgmtApiClient,
  TestPlanRecord,
  TestPlanRoundCreateResponse,
  TestPlanRoundScope,
} from './testMgmtApi';

export interface TestPlanRoundModalProps {
  open: boolean;
  api: TestMgmtApiClient;
  plan: TestPlanRecord;
  onOpenChange: (open: boolean) => void;
  onCreated: (res: TestPlanRoundCreateResponse) => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const SCOPE_OPTIONS: ReadonlyArray<{ value: TestPlanRoundScope; label: string; hint: string }> = [
  { value: 'failed_blocked', label: '仅失败与阻塞项', hint: '仅将上一轮失败与阻塞的用例带入新轮复测' },
  { value: 'all', label: '全部用例', hint: '将上一轮全部有效用例重新生成新一轮执行实例' },
];

export function TestPlanRoundModal({
  open,
  api,
  plan,
  onOpenChange,
  onCreated,
  onToast,
}: TestPlanRoundModalProps) {
  const nextRound = (plan.currentRound ?? 1) + 1;
  const [scope, setScope] = useState<TestPlanRoundScope>('failed_blocked');
  const [name, setName] = useState('');
  const [hwVersion, setHwVersion] = useState('');
  const [fwVersion, setFwVersion] = useState('');
  const [swVersion, setSwVersion] = useState('');
  const [changeNote, setChangeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setScope('failed_blocked');
    setName(`第 ${nextRound} 轮`);
    setHwVersion(plan.hwVersion ?? '');
    setFwVersion(plan.fwVersion ?? '');
    setSwVersion(plan.swVersion ?? '');
    setChangeNote('');
    setError(null);
  }, [open, nextRound, plan.hwVersion, plan.fwVersion, plan.swVersion]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.createTestPlanRound({
        planId: plan.id,
        name: name.trim() || undefined,
        scope,
        hwVersion: hwVersion.trim(),
        fwVersion: fwVersion.trim(),
        swVersion: swVersion.trim(),
        changeNote: changeNote.trim(),
        expectedLockVersion: plan.lockVersion,
      });
      onToast?.(`已发起第 ${res.currentRound} 轮回归，共带入 ${res.copiedCount} 条用例`);
      onOpenChange(false);
      await onCreated(res);
    } catch (err) {
      setError(errorText(err, '发起新一轮回归失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent data-test-plan-round-modal="true">
        <DialogHeader>
          <DialogTitle>发起新一轮回归（R{nextRound}）</DialogTitle>
          <DialogDescription>
            基于「{plan.name}」第 {plan.currentRound ?? 1} 轮结果创建新一轮回归执行记录
          </DialogDescription>
        </DialogHeader>

        <form
          id="rd-tm-new-round-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="rd-tm-form-stack"
        >
          {error && <div className="rd-tm-error-box" role="alert">{error}</div>}

          <div className="rd-tm-field">
            <span className="rd-tm-field-label">回归用例范围</span>
            <div className="rd-tm-choice-group" role="group" aria-label="选择回归范围">
              {SCOPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="rd-tm-choice-pill"
                  data-active={scope === opt.value ? 'true' : undefined}
                  data-round-scope={opt.value}
                  onClick={() => setScope(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="rd-tm-cell-sub">
              {SCOPE_OPTIONS.find((o) => o.value === scope)?.hint}
            </div>
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-round-name">
              轮次名称
            </label>
            <Input
              id="tm-round-name"
              type="text"
              placeholder={`例如：第 ${nextRound} 轮`}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="rd-tm-field-grid-3">
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-round-hw">
                硬件版本
              </label>
              <Input
                id="tm-round-hw"
                type="text"
                placeholder="如 HW-V1.2"
                value={hwVersion}
                onChange={(e) => setHwVersion(e.target.value)}
              />
            </div>
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-round-fw">
                固件版本
              </label>
              <Input
                id="tm-round-fw"
                type="text"
                placeholder="如 FW-2.1.0"
                value={fwVersion}
                onChange={(e) => setFwVersion(e.target.value)}
              />
            </div>
            <div className="rd-tm-field">
              <label className="rd-tm-field-label" htmlFor="tm-round-sw">
                软件版本
              </label>
              <Input
                id="tm-round-sw"
                type="text"
                placeholder="如 SW-3.0.4"
                value={swVersion}
                onChange={(e) => setSwVersion(e.target.value)}
              />
            </div>
          </div>

          <div className="rd-tm-field">
            <label className="rd-tm-field-label" htmlFor="tm-round-note">
              本轮变更说明
            </label>
            <textarea
              id="tm-round-note"
              className="rd-tm-textarea"
              placeholder="记录本轮修复的缺陷编号、固件改动或回归关注点…"
              value={changeNote}
              onChange={(e) => setChangeNote(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              type="submit"
              className="cs-btn--primary"
              disabled={busy}
              data-submit-new-round="true"
            >
              {busy ? '创建中…' : '发起新一轮'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
