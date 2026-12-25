import { TestMgmtError } from './errors';
import type { StepReading, StepResult, TestCaseStep } from './types';

export function evaluateSteps(steps: TestCaseStep[], readings: StepReading[]): StepResult[] {
  const seen = new Set<number>();
  return readings.map(reading => {
    const { stepIndex, measuredValue } = reading;
    const step = steps[stepIndex];
    if (!step || seen.has(stepIndex)) throw new TestMgmtError('INVALID_STEP', 400, '步骤索引不存在或重复');
    seen.add(stepIndex);
    const minValue = step.minValue ?? reading.minValue;
    const maxValue = step.maxValue ?? reading.maxValue;
    if ((step.unit && reading.unit && step.unit !== reading.unit) ||
        (minValue != null && maxValue != null && minValue > maxValue)) {
      throw new TestMgmtError('INVALID_MEASUREMENT', 400, '实测单位或范围与用例不符');
    }
    const result = { ...reading, unit: step.unit || reading.unit, minValue, maxValue };
    if (measuredValue == null || (minValue == null && maxValue == null)) {
      return { ...result, autoVerdict: 'na', deviation: null };
    }
    // Signed distance to the nearest violated limit, zero inside the inclusive range.
    const deviation = minValue != null && measuredValue < minValue ? measuredValue - minValue
      : maxValue != null && measuredValue > maxValue ? measuredValue - maxValue : 0;
    if (!Number.isFinite(deviation)) throw new TestMgmtError('INVALID_MEASUREMENT', 400, '偏差超过数值范围');
    return { ...result, autoVerdict: deviation === 0 ? 'pass' : 'fail', deviation };
  });
}

export function deviations(run: Record<string, any>): StepResult[] {
  return (run.step_results_json ?? []).filter((step: StepResult) => step.autoVerdict === 'fail');
}
