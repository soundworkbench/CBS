import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@soundworkbench/workbench-kit';
import { RdSelect } from '../ui/RdSelect';
import {
  CAPACITY_DEPT_CODES,
  CAPACITY_DEPT_META,
  DEFAULT_MONTHLY_HOURS_PER_FTE,
  roundTo2,
  YEAR_MONTH_REGEX,
  type CapacityBudgetUpsertInput,
  type CapacityDeptCode,
} from '../../shared/capacity-baseline/index';
import { CB_TOKENS, inputControlStyle } from './capacityBaselineStyles';

export interface CapacityBudgetModalProps {
  open: boolean;
  initialDeptCode: CapacityDeptCode;
  initialYearMonth: string;
  initialFte?: number;
  initialAvailableHours?: number;
  initialLockVersion?: number | null;
  submitting?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSubmit: (payload: CapacityBudgetUpsertInput) => Promise<void> | void;
}

export const CapacityBudgetModal: React.FC<CapacityBudgetModalProps> = ({
  open,
  initialDeptCode,
  initialYearMonth,
  initialFte,
  initialAvailableHours,
  initialLockVersion,
  submitting = false,
  errorMessage = null,
  onClose,
  onSubmit,
}) => {
  const [deptCode, setDeptCode] = useState<CapacityDeptCode>(initialDeptCode);
  const [yearMonth, setYearMonth] = useState<string>(initialYearMonth);
  const [fteText, setFteText] = useState<string>(
    initialFte && initialFte > 0 ? String(initialFte) : '4',
  );
  const [hoursText, setHoursText] = useState<string>(
    initialAvailableHours && initialAvailableHours > 0
      ? String(initialAvailableHours)
      : String(4 * DEFAULT_MONTHLY_HOURS_PER_FTE),
  );
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDeptCode(initialDeptCode);
    setYearMonth(initialYearMonth);
    const defaultFte = initialFte && initialFte > 0 ? initialFte : 4;
    const defaultHours =
      initialAvailableHours && initialAvailableHours > 0
        ? initialAvailableHours
        : roundTo2(defaultFte * DEFAULT_MONTHLY_HOURS_PER_FTE);
    setFteText(String(defaultFte));
    setHoursText(String(defaultHours));
    setLocalError(null);
  }, [open, initialDeptCode, initialYearMonth, initialFte, initialAvailableHours]);

  if (!open) return null;

  const handleFteChange = (value: string) => {
    setFteText(value);
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      setHoursText(String(roundTo2(parsed * DEFAULT_MONTHLY_HOURS_PER_FTE)));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!YEAR_MONTH_REGEX.test(yearMonth.trim())) {
      setLocalError('月份格式必须为 YYYY-MM（例如 2026-06）');
      return;
    }
    const fte = Number(fteText);
    const hours = Number(hoursText);
    if (!Number.isFinite(fte) || fte <= 0) {
      setLocalError('标准可用 FTE 人力数必须大于 0');
      return;
    }
    if (!Number.isFinite(hours) || hours <= 0) {
      setLocalError('月度可用总工时必须大于 0');
      return;
    }

    await onSubmit({
      deptCode,
      deptName: CAPACITY_DEPT_META[deptCode].name,
      yearMonth: yearMonth.trim(),
      headcountFte: roundTo2(fte),
      availableHours: roundTo2(hours),
      lockVersion:
        deptCode === initialDeptCode &&
        yearMonth.trim() === initialYearMonth &&
        initialLockVersion
          ? initialLockVersion
          : undefined,
    });
  };

  const displayError = localError || errorMessage;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose(); }}>
      <DialogContent
        aria-label="配置专业组月度 FTE 产能池"
        data-testid="capacity-budget-modal"
        style={{ maxWidth: 460 }}
      >
        <form noValidate onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <DialogHeader>
            <DialogTitle style={{ fontSize: 15, fontWeight: 600, color: CB_TOKENS.textPrimary }}>
              配置专业组月度 FTE 产能池
            </DialogTitle>
            <DialogDescription style={{ fontSize: 12, color: CB_TOKENS.textSecondary }}>
              按 1 FTE ≈ {DEFAULT_MONTHLY_HOURS_PER_FTE} 小时/月自动换算，可按节假日手动微调
            </DialogDescription>
          </DialogHeader>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>研发专业组</span>
              <RdSelect
                data-testid="budget-dept-select"
                value={deptCode}
                onValueChange={(nextValue) => setDeptCode(nextValue as CapacityDeptCode)}
                style={inputControlStyle}
                options={CAPACITY_DEPT_CODES.map((code) => ({ value: code, label: CAPACITY_DEPT_META[code].name }))}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>月份 (YYYY-MM)</span>
              <Input
                data-testid="budget-month-input"
                type="text"
                value={yearMonth}
                onChange={(e) => setYearMonth(e.target.value)}
                placeholder="2026-06"
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>标准可用人力 (FTE)</span>
              <Input
                data-testid="budget-fte-input"
                type="number"
                step="any"
                min="0.1"
                value={fteText}
                onChange={(e) => handleFteChange(e.target.value)}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
              <span style={{ color: CB_TOKENS.textSecondary }}>月度可用总工时 (h)</span>
              <Input
                data-testid="budget-hours-input"
                type="number"
                step="1"
                min="1"
                value={hoursText}
                onChange={(e) => setHoursText(e.target.value)}
              />
            </label>
          </div>

          {displayError && (
            <Alert variant="destructive">
              {displayError}
            </Alert>
          )}

          <DialogFooter style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={submitting}
            >
              取消
            </Button>
            <Button
              type="submit"
              size="sm"
              data-testid="budget-save-btn"
              disabled={submitting}
            >
              {submitting ? '保存中…' : '保存产能预算'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
