import React, { useEffect, useMemo, useState } from 'react';
import { Checkbox, DetailDrawer, Input } from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import {
  DEFAULT_PLAN_CHANGE_RULES,
  getPlanChangeRules,
  PLAN_CHANGE_REVIEWS,
  planChangeRoleLabel,
  savePlanChangeDraft,
  submitPlanChange,
  type PlanChangeRequestRecord,
  type PlanChangeRules,
} from './planChangeApi';

export interface PlanChangeApplyDrawerProps {
  open: boolean;
  projectId: string;
  projectName: string;
  projectGradeLabel: '公司级' | '部门级';
  projectLockVersion: number;
  stageBaselines: ReadonlyArray<{
    stageKey: string;
    nodeKey: string;
    plannedEnd?: string | null;
    actualEnd?: string | null;
  }>;
  currentChangeCount: number;
  currentBaseRate?: number | null;
  initialNodeKey?: string;
  initialPlannedEnd?: string;
  existingDraft?: PlanChangeRequestRecord | null;
  onClose: () => void;
  onSaved?: (record: PlanChangeRequestRecord, mode: 'draft' | 'submit') => void | Promise<void>;
  onToast?: (msg: string) => void;
}

function diffCalendarDays(from?: string | null, to?: string | null): number | null {
  if (!from || !to) return null;
  const a = Date.parse(from);
  const b = Date.parse(to);
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : null;
}

const SECTION_STYLE: React.CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: 'var(--radius-md, 8px)',
  padding: '12px 14px',
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  background: 'var(--card)',
};

const TEXTAREA_STYLE: React.CSSProperties = {
  width: '100%',
  minHeight: 56,
  padding: '8px 10px',
  borderRadius: 'var(--radius-sm, 6px)',
  border: '1px solid var(--border)',
  background: 'var(--background)',
  color: 'var(--foreground)',
  fontSize: 13,
  resize: 'vertical',
  fontFamily: 'inherit',
};

const FIELD_LABEL_STYLE: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: 12.5,
};

export function PlanChangeApplyDrawer({
  open,
  projectId,
  projectName,
  projectGradeLabel,
  projectLockVersion,
  stageBaselines,
  currentChangeCount,
  currentBaseRate,
  initialNodeKey,
  initialPlannedEnd,
  existingDraft,
  onClose,
  onSaved,
  onToast,
}: PlanChangeApplyDrawerProps) {
  const [rules, setRules] = useState<PlanChangeRules>(DEFAULT_PLAN_CHANGE_RULES);
  const [selectedDates, setSelectedDates] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [cause, setCause] = useState('');
  const [impactDesc, setImpactDesc] = useState('');
  const [correction, setCorrection] = useState('');
  const [correctionDue, setCorrectionDue] = useState('');
  const [retrospective, setRetrospective] = useState('');
  const [amountCny, setAmountCny] = useState('0');
  const [cumulativeDeviationPct, setCumulativeDeviationPct] = useState('0');
  const [draftRecord, setDraftRecord] = useState<PlanChangeRequestRecord | null>(existingDraft ?? null);
  const [busyMode, setBusyMode] = useState<'draft' | 'submit' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    getPlanChangeRules(ctrl.signal)
      .then((res) => { if (!ctrl.signal.aborted && res?.value) setRules(res.value); })
      .catch(() => {});
    return () => ctrl.abort();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setBusyMode(null);
    if (existingDraft) {
      setDraftRecord(existingDraft);
      setReason(existingDraft.reason ?? '');
      setCause(existingDraft.checklist?.cause ?? '');
      setImpactDesc(existingDraft.checklist?.impact ?? '');
      setCorrection(existingDraft.checklist?.correction ?? '');
      setCorrectionDue(existingDraft.checklist?.correctionDue ?? '');
      setRetrospective(existingDraft.checklist?.retrospective ?? '');
      setAmountCny(String(existingDraft.impact?.amountCny ?? 0));
      setCumulativeDeviationPct(String(existingDraft.impact?.cumulativeDeviationPct ?? 0));
      const map: Record<string, string> = {};
      for (const v of existingDraft.versions ?? []) map[v.nodeKey] = v.plannedEnd;
      setSelectedDates(map);
      return;
    }
    setDraftRecord(null);
    setReason('');
    setCause('');
    setImpactDesc('');
    setCorrection('');
    setCorrectionDue('');
    setRetrospective('');
    setAmountCny('0');
    setCumulativeDeviationPct('0');
    setSelectedDates(initialNodeKey ? { [initialNodeKey]: initialPlannedEnd ?? '' } : {});
  }, [open, projectId, initialNodeKey, initialPlannedEnd, existingDraft]);

  const controlledRows = useMemo(() => {
    const byNode = new Map(stageBaselines.map((b) => [b.nodeKey, b]));
    return PLAN_CHANGE_REVIEWS.filter((r) => rules.controlledReviews.includes(r.nodeKey)).map((r) => ({
      nodeKey: r.nodeKey,
      label: r.label,
      previous: byNode.get(r.nodeKey)?.plannedEnd ?? null,
      selected: Object.hasOwn(selectedDates, r.nodeKey),
      nextDate: selectedDates[r.nodeKey] ?? '',
    }));
  }, [rules.controlledReviews, stageBaselines, selectedDates]);

  const selectedVersions = useMemo(
    () =>
      controlledRows
        .filter((r) => r.selected && r.previous && r.nextDate)
        .map((r) => ({ nodeKey: r.nodeKey, previous: r.previous!, plannedEnd: r.nextDate })),
    [controlledRows],
  );

  const numericAmount = Math.max(0, Number(amountCny) || 0);
  const numericDeviation = Math.max(0, Number(cumulativeDeviationPct) || 0);
  const isSpecial =
    numericAmount > rules.specialApproval.amountCny ||
    numericDeviation > rules.specialApproval.pct ||
    numericDeviation > rules.redlinePct;

  const approvalChain = useMemo(() => {
    const base = projectGradeLabel === '公司级' ? [...rules.companyChain] : [...rules.departmentChain];
    if (isSpecial && !base.includes('general_manager')) base.push('general_manager');
    return base;
  }, [projectGradeLabel, rules.companyChain, rules.departmentChain, isSpecial]);

  const nextChangeCount = currentChangeCount + 1;
  const previewDiscountedRate =
    currentBaseRate != null && Number.isFinite(currentBaseRate)
      ? Math.round(currentBaseRate * rules.completionFactor ** nextChangeCount * 10) / 10
      : null;

  const toggleNode = (nodeKey: string, checked: boolean) => {
    setSelectedDates((prev) => {
      const next = { ...prev };
      if (checked) {
        if (!Object.hasOwn(next, nodeKey)) next[nodeKey] = '';
      } else {
        delete next[nodeKey];
      }
      return next;
    });
  };

  const validateForMode = (mode: 'draft' | 'submit'): string | null => {
    if (selectedVersions.length === 0) return '请至少选择一个已有计划日期的受控评审并填写新计划完成日';
    if (selectedVersions.some((v) => v.plannedEnd <= v.previous)) return '新计划完成日必须晚于原计划完成日';
    if (!reason.trim()) return '请填写变更申请总述';
    if (mode === 'submit') {
      if (!cause.trim() || !impactDesc.trim() || !correction.trim() || !correctionDue.trim()) {
        return '提交审批前请完整填写原因、影响评估、纠偏措施和纠偏截止日';
      }
      if (currentChangeCount > 0 && !retrospective.trim()) return '第二次及以后延期须填写上轮复盘';
    }
    return null;
  };

  const handleAction = async (mode: 'draft' | 'submit') => {
    const err = validateForMode(mode);
    if (err) { setErrorMsg(err); return; }
    setBusyMode(mode);
    setErrorMsg(null);
    try {
      const checklist: Record<string, string> = {};
      if (cause.trim()) checklist.cause = cause.trim();
      if (impactDesc.trim()) checklist.impact = impactDesc.trim();
      if (correction.trim()) checklist.correction = correction.trim();
      if (correctionDue.trim()) checklist.correctionDue = correctionDue.trim();
      if (retrospective.trim()) checklist.retrospective = retrospective.trim();

      const saved = await savePlanChangeDraft({
        projectId,
        expectedLockVersion: draftRecord ? draftRecord.lockVersion : projectLockVersion,
        ...(draftRecord ? { requestNo: draftRecord.requestNo } : {}),
        reason: reason.trim(),
        versions: selectedVersions.map(({ nodeKey, plannedEnd }) => ({ nodeKey, plannedEnd })),
        impact: { amountCny: numericAmount, cumulativeDeviationPct: numericDeviation },
        checklist,
      });
      setDraftRecord(saved);
      if (mode === 'draft') {
        onToast?.(`已保存计划变更草稿 ${saved.requestNo}`);
        await onSaved?.(saved, 'draft');
        return;
      }
      const submitted = await submitPlanChange({
        projectId,
        requestNo: saved.requestNo,
        expectedLockVersion: saved.lockVersion,
      });
      setDraftRecord(submitted);
      onToast?.(`已提交计划变更审批 ${submitted.requestNo}`);
      await onSaved?.(submitted, 'submit');
      onClose();
    } catch (e) {
      setErrorMsg(errorText(e, mode === 'submit' ? '提交计划变更失败' : '保存草稿失败'));
    } finally {
      setBusyMode(null);
    }
  };

  const busy = Boolean(busyMode);

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      size="lg"
      code={draftRecord?.requestNo ?? projectId}
      title="申请计划延期变更"
      description={`${projectName}（${projectGradeLabel}）`}
      status={
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <StatusPill tone={projectGradeLabel === '公司级' ? 'warn' : 'quiet'}>{projectGradeLabel}</StatusPill>
          {isSpecial && (
            <span data-plan-change-special-preview="true">
              <StatusPill tone="danger">触发特批</StatusPill>
            </span>
          )}
        </div>
      }
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
          <Button variant="outline" disabled={busy} onClick={onClose}>取消</Button>
          <Button variant="outline" disabled={busy} data-plan-change-save-draft="true" onClick={() => void handleAction('draft')}>
            {busyMode === 'draft' ? '保存中…' : '保存草稿'}
          </Button>
          <Button disabled={busy} data-plan-change-submit="true" onClick={() => void handleAction('submit')}>
            {busyMode === 'submit' ? '提交中…' : '提交审批'}
          </Button>
        </div>
      }
    >
      <div data-plan-change-apply-drawer="true" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {errorMsg && (
          <div role="alert" style={{ padding: '10px 12px', borderRadius: 6, border: '1px solid var(--border)', color: 'var(--destructive)', fontSize: 13 }}>
            {errorMsg}
          </div>
        )}

        <section style={SECTION_STYLE} aria-label="拟延期评审与折算预览">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13.5 }}>1. 拟延期评审与折算预览</strong>
            <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>缓冲工作日要求：{rules.bufferWorkingDays} 个工作日</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {controlledRows.map((row) => {
              const delayDays = row.selected ? diffCalendarDays(row.previous, row.nextDate) : null;
              const disabled = !row.previous || busy;
              return (
                <div
                  key={row.nodeKey}
                  data-plan-change-review-row={row.nodeKey}
                  style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 1fr) 110px 150px 76px', gap: 8, alignItems: 'center', fontSize: 12.5 }}
                >
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, opacity: disabled ? 0.55 : 1 }}>
                    <Checkbox aria-label={`选择延期 ${row.label}`} checked={row.selected} disabled={disabled}
                      onCheckedChange={(checked) => toggleNode(row.nodeKey, Boolean(checked))} />
                    <span>{row.label}</span>
                  </label>
                  <span style={{ color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>{row.previous ?? '无计划日'}</span>
                  <Input type="date" aria-label={`${row.label}新计划完成日`} disabled={!row.selected || disabled}
                    value={row.nextDate} onChange={(e) => setSelectedDates((prev) => ({ ...prev, [row.nodeKey]: e.target.value }))} />
                  <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: delayDays && delayDays > 0 ? 'var(--destructive)' : 'var(--muted-foreground)' }}>
                    {delayDays != null && delayDays > 0 ? `+${delayDays} 天` : '—'}
                  </span>
                </div>
              );
            })}
          </div>
          <div data-plan-change-discount-preview="true" style={{ padding: '8px 10px', borderRadius: 6, background: 'var(--muted)', fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span>
              折算预览（3.22 研发评审后核准生效）：第 {nextChangeCount} 次 · ×{rules.completionFactor}^{nextChangeCount}
              {previewDiscountedRate != null ? `（预估 ${previewDiscountedRate.toFixed(1)}%）` : ''}
            </span>
            <span>特批门槛：偏差 &gt; {rules.specialApproval.pct}% 或成本 &gt; {rules.specialApproval.amountCny} 元</span>
          </div>
        </section>

        <section style={SECTION_STYLE} aria-label="必填要素与特批评估">
          <strong style={{ fontSize: 13.5 }}>2. 变更说明与五项必填要素</strong>
          <label style={FIELD_LABEL_STYLE}>
            <span>申请总述（必填）</span>
            <Input aria-label="变更申请总述" placeholder="简述本次延期变更的核心诉求" value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={FIELD_LABEL_STYLE}>
              <span>成本影响金额（元）</span>
              <Input type="number" min={0} aria-label="成本影响金额" value={amountCny} disabled={busy} onChange={(e) => setAmountCny(e.target.value)} />
            </label>
            <label style={FIELD_LABEL_STYLE}>
              <span>累计周期偏差（%）</span>
              <Input type="number" min={0} step="0.1" aria-label="累计周期偏差" value={cumulativeDeviationPct} disabled={busy} onChange={(e) => setCumulativeDeviationPct(e.target.value)} />
            </label>
          </div>
          <label style={FIELD_LABEL_STYLE}>
            <span>1. 延期原因（提交必填）</span>
            <textarea aria-label="延期原因" style={TEXTAREA_STYLE} placeholder="说明导致延期的直接原因与根因" value={cause} disabled={busy} onChange={(e) => setCause(e.target.value)} />
          </label>
          <label style={FIELD_LABEL_STYLE}>
            <span>2. 影响评估（提交必填）</span>
            <textarea aria-label="影响评估" style={TEXTAREA_STYLE} placeholder="说明对后续里程碑、交付及资源的连锁影响" value={impactDesc} disabled={busy} onChange={(e) => setImpactDesc(e.target.value)} />
          </label>
          <label style={FIELD_LABEL_STYLE}>
            <span>3. 纠偏措施（提交必填）</span>
            <textarea aria-label="纠偏措施" style={TEXTAREA_STYLE} placeholder="说明具体追赶与纠偏方案" value={correction} disabled={busy} onChange={(e) => setCorrection(e.target.value)} />
          </label>
          <label style={FIELD_LABEL_STYLE}>
            <span>4. 纠偏截止日（提交必填，须早于新评审日至少 {rules.bufferWorkingDays} 个工作日）</span>
            <Input type="date" aria-label="纠偏截止日" value={correctionDue} disabled={busy} onChange={(e) => setCorrectionDue(e.target.value)} />
          </label>
          <label style={FIELD_LABEL_STYLE}>
            <span>5. 上轮复盘（{currentChangeCount > 0 ? '第二次及以后提交必填' : '首次选填'}）</span>
            <textarea aria-label="上轮复盘" style={TEXTAREA_STYLE} placeholder="复盘上一轮纠偏措施的执行情况与经验教训" value={retrospective} disabled={busy} onChange={(e) => setRetrospective(e.target.value)} />
          </label>
        </section>

        <section style={SECTION_STYLE} aria-label="审批路径预览" data-plan-change-approval-preview="true">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13.5 }}>3. 审批路径预览（只读）</strong>
            {rules.dedupeSameApprover && <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>同审批人自动合并去重</span>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {approvalChain.map((roleKey, index) => (
              <React.Fragment key={roleKey}>
                {index > 0 && <span style={{ color: 'var(--muted-foreground)' }}>→</span>}
                <StatusPill tone={roleKey === 'general_manager' && isSpecial ? 'danger' : 'info'}>
                  {planChangeRoleLabel(roleKey)}
                </StatusPill>
              </React.Fragment>
            ))}
          </div>
        </section>
      </div>
    </DetailDrawer>
  );
}
