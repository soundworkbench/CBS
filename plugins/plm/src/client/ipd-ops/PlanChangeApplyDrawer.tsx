import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  DetailDrawer,
  Input,
  PropertyGrid,
  StatusPill,
  Textarea,
} from '@soundworkbench/workbench-kit';
import type { PlanCompletionSummary, StageKey } from '../../shared/ipd/planCompletionRate';
import { errorText } from '../api/feedback';
import {
  CONTROLLED_REVIEWS,
  DEFAULT_PLAN_CHANGE_RULES,
  diffCalendarDays,
  fetchPlanChangeRulesSnapshot,
  formatRoleLabel,
  savePlanChangeDraft,
  submitPlanChange,
  type PlanChangeRecord,
  type PlanChangeRules,
  type SavePlanChangeDraftInput,
  type TransitionPlanChangeInput,
} from './planChangeApi';

export interface PlanChangeApplyDrawerProps {
  open: boolean;
  projectId: string;
  projectName: string;
  projectGradeLabel: '公司级' | '部门级';
  projectLockVersion: number;
  stageBaselines: ReadonlyArray<{ stageKey: StageKey; nodeKey: string; plannedEnd?: string | null; actualEnd?: string | null }>;
  summary?: PlanCompletionSummary | null;
  initialStageKey?: StageKey | null;
  initialPlannedEnd?: string;
  onClose: () => void;
  onSuccess?: (record: PlanChangeRecord, mode: 'draft' | 'submit') => void | Promise<void>;
  onSaveDraft?: (input: SavePlanChangeDraftInput) => Promise<PlanChangeRecord>;
  onSubmitChange?: (input: TransitionPlanChangeInput) => Promise<PlanChangeRecord>;
  onFetchRules?: () => Promise<{ value: PlanChangeRules; version: number; source: 'db' | 'default' }>;
}

const SECTION_STYLE: React.CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-md, 8px)',
  padding: '12px 14px',
  background: 'var(--card)',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

export function PlanChangeApplyDrawer({
  open,
  projectId,
  projectName,
  projectGradeLabel,
  projectLockVersion,
  stageBaselines,
  summary,
  initialStageKey,
  initialPlannedEnd,
  onClose,
  onSuccess,
  onSaveDraft = savePlanChangeDraft,
  onSubmitChange = submitPlanChange,
  onFetchRules = fetchPlanChangeRulesSnapshot,
}: PlanChangeApplyDrawerProps) {
  const [rules, setRules] = useState<PlanChangeRules>(DEFAULT_PLAN_CHANGE_RULES);
  const [selectedNodes, setSelectedNodes] = useState<Record<string, boolean>>({});
  const [newDates, setNewDates] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [amountCny, setAmountCny] = useState('0');
  const [cumulativeDeviationPct, setCumulativeDeviationPct] = useState('0');
  const [cause, setCause] = useState('');
  const [impactDesc, setImpactDesc] = useState('');
  const [correction, setCorrection] = useState('');
  const [correctionDue, setCorrectionDue] = useState('');
  const [retrospective, setRetrospective] = useState('');
  const [draftRecord, setDraftRecord] = useState<PlanChangeRecord | null>(null);
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void onFetchRules()
      .then((res) => { if (active && res?.value) setRules(res.value); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [open, onFetchRules]);

  const eligibleReviews = useMemo(() => {
    const allowed = new Set(rules.controlledReviews);
    const baselineMap = new Map(stageBaselines.map((b) => [b.nodeKey, b]));
    return CONTROLLED_REVIEWS.filter((r) => allowed.has(r.nodeKey)).map((r) => ({
      ...r,
      previous: baselineMap.get(r.nodeKey)?.plannedEnd ?? null,
    }));
  }, [rules.controlledReviews, stageBaselines]);

  useEffect(() => {
    if (!open) return;
    const targetReview = initialStageKey
      ? eligibleReviews.find((r) => r.stageKey === initialStageKey && r.previous)
      : eligibleReviews.find((r) => r.previous);
    setSelectedNodes(targetReview ? { [targetReview.nodeKey]: true } : {});
    setNewDates(targetReview && initialPlannedEnd ? { [targetReview.nodeKey]: initialPlannedEnd } : {});
    setReason('');
    setAmountCny('0');
    setCumulativeDeviationPct('0');
    setCause('');
    setImpactDesc('');
    setCorrection('');
    setCorrectionDue('');
    setRetrospective('');
    setDraftRecord(null);
    setErrorMsg(null);
  }, [open, projectId, initialStageKey, initialPlannedEnd]);

  const selectedVersions = useMemo(
    () => eligibleReviews
      .filter((r) => selectedNodes[r.nodeKey] && r.previous)
      .map((r) => ({
        nodeKey: r.nodeKey,
        label: r.label,
        previous: r.previous!,
        plannedEnd: (newDates[r.nodeKey] ?? '').trim(),
        delayDays: diffCalendarDays(r.previous, (newDates[r.nodeKey] ?? '').trim()),
      })),
    [eligibleReviews, selectedNodes, newDates],
  );

  const existingChangeCount = summary?.changeCount ?? 0;
  const isSecondOrLater = existingChangeCount > 0;
  const factor = rules.completionFactor || summary?.changeFactor || 0.9;
  const baseRate = summary?.baseRate ?? summary?.rate ?? null;
  const previewRate = baseRate !== null
    ? Math.round(baseRate * factor ** (existingChangeCount + 1) * 10) / 10
    : null;

  const parsedAmount = Number(amountCny);
  const parsedDeviation = Number(cumulativeDeviationPct);
  const initialCharter = stageBaselines.find((s) => s.stageKey === 'charter')?.plannedEnd ?? summary?.t0 ?? null;
  const initialRelease = stageBaselines.find((s) => s.stageKey === 'release')?.plannedEnd ?? null;
  const nextRelease = selectedVersions.find((v) => v.nodeKey === 'node_6_15')?.plannedEnd || initialRelease;
  const delayPct = useMemo(() => {
    if (!initialCharter || !initialRelease || !nextRelease || initialRelease <= initialCharter) return null;
    const total = Date.parse(initialRelease) - Date.parse(initialCharter);
    if (!Number.isFinite(total) || total <= 0) return null;
    return Math.round(((Date.parse(nextRelease) - Date.parse(initialRelease)) / total) * 1000) / 10;
  }, [initialCharter, initialRelease, nextRelease]);

  const isSpecial =
    (delayPct !== null && delayPct > rules.redlinePct) ||
    (Number.isFinite(parsedAmount) && parsedAmount > rules.specialApproval.amountCny) ||
    (Number.isFinite(parsedDeviation) && parsedDeviation > rules.specialApproval.pct);

  const previewChain = useMemo(() => {
    const base = [...(projectGradeLabel === '公司级' ? rules.companyChain : rules.departmentChain)];
    if (isSpecial && !base.includes('general_manager')) base.push('general_manager');
    return base;
  }, [projectGradeLabel, rules.companyChain, rules.departmentChain, isSpecial]);

  function buildPayload(): SavePlanChangeDraftInput | null {
    if (!selectedVersions.length) {
      setErrorMsg('请至少选择一个已有排期的受控评审节点');
      return null;
    }
    for (const v of selectedVersions) {
      if (!v.plannedEnd || v.plannedEnd <= v.previous) {
        setErrorMsg(`${v.label}的新计划完成日必须晚于原计划完成日（${v.previous}）`);
        return null;
      }
    }
    if (!reason.trim()) {
      setErrorMsg('请填写计划变更原因');
      return null;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      setErrorMsg('成本影响金额须为非负数字');
      return null;
    }
    if (!Number.isFinite(parsedDeviation) || parsedDeviation < 0) {
      setErrorMsg('累计周期偏差须为非负数字');
      return null;
    }
    const checklist: SavePlanChangeDraftInput['checklist'] = {};
    if (cause.trim()) checklist.cause = cause.trim();
    if (impactDesc.trim()) checklist.impact = impactDesc.trim();
    if (correction.trim()) checklist.correction = correction.trim();
    if (correctionDue.trim()) checklist.correctionDue = correctionDue.trim();
    if (retrospective.trim()) checklist.retrospective = retrospective.trim();

    return {
      projectId,
      expectedLockVersion: draftRecord ? draftRecord.lockVersion : projectLockVersion,
      ...(draftRecord ? { requestNo: draftRecord.requestNo } : {}),
      reason: reason.trim(),
      versions: selectedVersions.map((v) => ({ nodeKey: v.nodeKey, plannedEnd: v.plannedEnd })),
      impact: { amountCny: parsedAmount, cumulativeDeviationPct: parsedDeviation },
      checklist,
    };
  }

  async function handleSave(mode: 'draft' | 'submit') {
    setErrorMsg(null);
    const payload = buildPayload();
    if (!payload) return;
    if (mode === 'submit') {
      if (!payload.checklist.cause || !payload.checklist.impact || !payload.checklist.correction || !payload.checklist.correctionDue) {
        setErrorMsg('提交审批前须完整填写延期原因、影响评估、纠偏措施和纠偏截止日');
        return;
      }
      if (isSecondOrLater && !payload.checklist.retrospective) {
        setErrorMsg('第二次及以后计划变更须填写上轮复盘');
        return;
      }
    }
    setBusy(mode);
    try {
      const saved = await onSaveDraft(payload);
      setDraftRecord(saved);
      if (mode === 'draft') {
        await onSuccess?.(saved, 'draft');
        onClose();
        return;
      }
      const submitted = await onSubmitChange({
        projectId,
        requestNo: saved.requestNo,
        expectedLockVersion: saved.lockVersion,
      });
      await onSuccess?.(submitted, 'submit');
      onClose();
    } catch (err) {
      setErrorMsg(errorText(err, mode === 'draft' ? '保存草稿失败' : '提交计划变更审批失败'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      size="lg"
      code={projectId}
      title="申请计划延期变更"
      description={`${projectName} · ${projectGradeLabel}`}
      status={
        <span data-apply-grade-badge={projectGradeLabel}>
          <StatusPill tone={projectGradeLabel === '公司级' ? 'warn' : 'quiet'}>{projectGradeLabel}</StatusPill>
        </span>
      }
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
          <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={onClose}>
            取消
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={Boolean(busy)}
            data-plan-change-save-draft="true"
            onClick={() => void handleSave('draft')}
          >
            {busy === 'draft' ? '保存中…' : '保存草稿'}
          </Button>
          <Button
            type="button"
            disabled={Boolean(busy)}
            data-plan-change-submit="true"
            onClick={() => void handleSave('submit')}
          >
            {busy === 'submit' ? '提交中…' : '提交审批'}
          </Button>
        </div>
      }
    >
      <div data-plan-change-apply-drawer="true" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {errorMsg && <Alert variant="destructive">{errorMsg}</Alert>}

        {/* Section 1: Controlled reviews, new dates & discount preview */}
        <section style={SECTION_STYLE} aria-label="拟延期评审与折算预览" data-apply-section="reviews">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5 }}>1. 拟延期受控评审与折算预览</strong>
            <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
              纠偏截止日须早于新评审日至少 {rules.bufferWorkingDays} 个工作日
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {eligibleReviews.map((review) => {
              const checked = Boolean(selectedNodes[review.nodeKey]);
              const disabled = !review.previous;
              const nextDate = newDates[review.nodeKey] ?? '';
              const delay = diffCalendarDays(review.previous, nextDate);
              return (
                <div
                  key={review.nodeKey}
                  data-apply-review-row={review.nodeKey}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(150px, 1.2fr) minmax(110px, 1fr) minmax(150px, 1fr) auto',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: checked ? 'var(--muted)' : 'transparent',
                    fontSize: 12.5,
                  }}
                >
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: disabled ? 'not-allowed' : 'pointer' }}>
                    <Checkbox
                      aria-label={`选择延期 ${review.label}`}
                      disabled={disabled || Boolean(busy)}
                      checked={checked}
                      onCheckedChange={(v) => setSelectedNodes((prev) => ({ ...prev, [review.nodeKey]: v === true }))}
                    />
                    <span style={{ fontWeight: 500, opacity: disabled ? 0.55 : 1 }}>{review.label}</span>
                  </label>
                  <span style={{ color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                    原：{review.previous ?? '未排期'}
                  </span>
                  <Input
                    type="date"
                    aria-label={`${review.label}新计划完成日`}
                    disabled={!checked || Boolean(busy)}
                    value={nextDate}
                    onChange={(e) => setNewDates((prev) => ({ ...prev, [review.nodeKey]: e.target.value }))}
                  />
                  <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 64, textAlign: 'right' }}>
                    {checked && delay !== null && delay > 0 ? `+${delay} 天` : '—'}
                  </span>
                </div>
              );
            })}
          </div>

          <PropertyGrid
            columns={2}
            items={[
              {
                label: '折算后完成率预览',
                value: (
                  <span data-apply-discount-preview="true" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {baseRate !== null && previewRate !== null
                      ? `${baseRate.toFixed(1)}% × ${factor}^${existingChangeCount + 1} = ${previewRate.toFixed(1)}%`
                      : `批准后乘以 ×${factor}^${existingChangeCount + 1}`}
                  </span>
                ),
              },
              {
                label: '审批级别与特批判定',
                value: (
                  <span data-apply-special-preview={isSpecial ? 'special' : 'normal'}>
                    <StatusPill tone={isSpecial ? 'danger' : 'info'}>
                      {isSpecial ? '触发总经理特批' : `${projectGradeLabel}常规审批`}
                    </StatusPill>
                  </span>
                ),
              },
            ]}
          />
        </section>

        {/* Section 2: Reason, impact & 5 checklist items */}
        <section style={SECTION_STYLE} aria-label="变更原因与五项要素" data-apply-section="checklist">
          <strong style={{ fontSize: 13.5 }}>2. 变更原因、特批指标与五项必填要素</strong>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
            <span>变更摘要原因（必填）</span>
            <Input
              aria-label="变更摘要原因"
              placeholder="简述本次申请评审延期的核心原因"
              value={reason}
              disabled={Boolean(busy)}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>成本影响金额（元，＞{rules.specialApproval.amountCny} 触发特批）</span>
              <Input
                type="number"
                min={0}
                step="any"
                aria-label="成本影响金额"
                value={amountCny}
                disabled={Boolean(busy)}
                onChange={(e) => setAmountCny(e.target.value)}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>累计周期偏差（%，＞{rules.specialApproval.pct}% 触发特批）</span>
              <Input
                type="number"
                min={0}
                step="any"
                aria-label="累计周期偏差"
                value={cumulativeDeviationPct}
                disabled={Boolean(busy)}
                onChange={(e) => setCumulativeDeviationPct(e.target.value)}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
            <span>延期根因分析（提交必填）</span>
            <Textarea
              rows={2}
              aria-label="延期根因分析"
              placeholder="说明导致延期的直接原因与根因"
              value={cause}
              disabled={Boolean(busy)}
              onChange={(e) => setCause(e.target.value)}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
            <span>影响范围评估（提交必填）</span>
            <Textarea
              rows={2}
              aria-label="影响范围评估"
              placeholder="说明对下游评审、试产、交付及客户承诺的影响"
              value={impactDesc}
              disabled={Boolean(busy)}
              onChange={(e) => setImpactDesc(e.target.value)}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 2fr) minmax(150px, 1fr)', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>纠偏措施（提交必填）</span>
              <Input
                aria-label="纠偏措施"
                placeholder="明确具体追赶与纠偏动作"
                value={correction}
                disabled={Boolean(busy)}
                onChange={(e) => setCorrection(e.target.value)}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
              <span>纠偏截止日（提交必填）</span>
              <Input
                type="date"
                aria-label="纠偏截止日"
                value={correctionDue}
                disabled={Boolean(busy)}
                onChange={(e) => setCorrectionDue(e.target.value)}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
            <span>上轮变更复盘（{isSecondOrLater ? '第二次及以后必填' : '首次变更选填'}）</span>
            <Textarea
              rows={2}
              aria-label="上轮变更复盘"
              placeholder={isSecondOrLater ? '必填：说明上轮纠偏措施的执行情况与未闭环原因' : '选填：可补充历史经验教训'}
              value={retrospective}
              disabled={Boolean(busy)}
              onChange={(e) => setRetrospective(e.target.value)}
            />
          </label>
        </section>

        {/* Section 3: Read-only approval chain preview */}
        <section style={SECTION_STYLE} aria-label="审批路径只读预览" data-apply-section="approval-chain">
          <strong style={{ fontSize: 13.5 }}>3. 审批路径只读预览</strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }} data-apply-approval-chain="true">
            {previewChain.map((roleKey, idx) => (
              <React.Fragment key={roleKey}>
                {idx > 0 && <span style={{ color: 'var(--muted-foreground)' }}>→</span>}
                <StatusPill tone={roleKey === 'general_manager' && isSpecial ? 'danger' : 'info'}>
                  {formatRoleLabel(roleKey)}
                  {roleKey === 'general_manager' && isSpecial ? '（特批）' : ''}
                </StatusPill>
              </React.Fragment>
            ))}
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
            审批路径由系统按项目等级与规则自动生成，申请人不可自审；
            {rules.dedupeSameApprover ? '同一审批人多角色将自动合并为一步。' : '多角色按顺序逐级审批。'}
          </span>
        </section>
      </div>
    </DetailDrawer>
  );
}
