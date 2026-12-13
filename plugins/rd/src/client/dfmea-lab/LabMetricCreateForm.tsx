import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  assertOverallResultConsistent,
  getLabTestTemplatePreset,
  LAB_OVERALL_RESULT_LABELS,
  LAB_OVERALL_RESULTS,
  LAB_TEST_DOMAIN_LABELS,
  LAB_TEST_DOMAINS,
  type LabMetricDraftItem,
  type LabMetricItem,
  type LabOverallResult,
  type LabTestDomain,
  type LabTestMetricCreateInput,
} from '../../shared/dfmea-lab/index';
import {
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
} from './dfmeaLabStyles';

export interface LabMetricCreateFormProps {
  submitting: boolean;
  onSubmit: (input: LabTestMetricCreateInput) => Promise<void>;
  onCancel: () => void;
}

function toDraftMetrics(domain: LabTestDomain): LabMetricDraftItem[] {
  return getLabTestTemplatePreset(domain).metrics.map((m) => ({
    key: m.key,
    label: m.label,
    targetSpec: m.targetSpec,
    measuredValue: '',
    unit: m.unit,
    margin: '',
    passed: null,
  }));
}

export const LabMetricCreateForm: React.FC<LabMetricCreateFormProps> = ({
  submitting,
  onSubmit,
  onCancel,
}) => {
  const initialPreset = getLabTestTemplatePreset('acoustic');
  const [domain, setDomain] = useState<LabTestDomain>('acoustic');
  const [productSap, setProductSap] = useState('');
  const [testStandard, setTestStandard] = useState(initialPreset.defaultStandard);
  const [hwRev, setHwRev] = useState('V1.0');
  const [fwVersion, setFwVersion] = useState('');
  const [labName, setLabName] = useState('');
  const [testedAt, setTestedAt] = useState('');
  const [overallResult, setOverallResult] = useState<LabOverallResult | ''>('');
  const [metrics, setMetrics] = useState<LabMetricDraftItem[]>(() => toDraftMetrics('acoustic'));
  const [validationError, setValidationError] = useState<string | null>(null);

  const applyDomainPreset = (nextDomain: LabTestDomain) => {
    const preset = getLabTestTemplatePreset(nextDomain);
    setDomain(nextDomain);
    setTestStandard(preset.defaultStandard);
    setMetrics(toDraftMetrics(nextDomain));
    setOverallResult('');
    setValidationError(null);
  };

  const updateMetricRow = (idx: number, patch: Partial<LabMetricDraftItem>) => {
    setMetrics((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
    setValidationError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testedAt.trim()) {
      setValidationError('请明确填写试验日期');
      return;
    }
    if (!overallResult) {
      setValidationError('请明确选择试验总体结论');
      return;
    }
    const incomplete = metrics.find(
      (m) => !m.measuredValue.trim() || m.passed === null,
    );
    if (incomplete) {
      setValidationError(`指标「${incomplete.label || incomplete.key}」尚未录入实测值或单项判定`);
      return;
    }
    const finalizedMetrics: LabMetricItem[] = metrics.map((m) => ({
      key: m.key.trim(),
      label: m.label.trim(),
      targetSpec: m.targetSpec.trim(),
      measuredValue: m.measuredValue.trim(),
      unit: m.unit.trim(),
      margin: m.margin.trim(),
      passed: m.passed === true,
    }));
    const consistencyErr = assertOverallResultConsistent(overallResult, finalizedMetrics);
    if (consistencyErr) {
      setValidationError(consistencyErr);
      return;
    }

    setValidationError(null);
    await onSubmit({
      product_sap_code: productSap.trim(),
      test_domain: domain,
      test_standard: testStandard.trim(),
      hw_rev: hwRev.trim(),
      fw_version: fwVersion.trim(),
      lab_name: labName.trim(),
      tested_at: testedAt.trim(),
      overall_result: overallResult,
      metrics_json: finalizedMetrics,
    });
    setProductSap('');
  };

  return (
    <form onSubmit={handleSubmit} style={CARD_STYLE} data-testid="lab-create-form">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 13, color: TEXT_PRIMARY }}>录入型式试验结构化指标报告</strong>
        <button
          type="button"
          style={BTN_SECONDARY_STYLE}
          onClick={() => applyDomainPreset(domain)}
        >
          套用当前试验域标准模板（仅指标与限值）
        </button>
      </div>

      {validationError && (
        <div
          role="alert"
          data-testid="lab-create-validation-error"
          style={{
            border: '1px solid var(--cs-border)',
            borderRadius: 8,
            backgroundColor: 'var(--cs-danger-bg)',
            color: 'var(--cs-danger-fg)',
            padding: '6px 10px',
            fontSize: 12,
          }}
        >
          {validationError}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10 }}>
        <div>
          <label style={LABEL_STYLE}>试验域 *</label>
          <RdSelect
            aria-label="试验域"
            value={domain}
            onValueChange={(nextValue) => applyDomainPreset(nextValue as LabTestDomain)}
            style={INPUT_STYLE}
            options={LAB_TEST_DOMAINS.map((d) => ({ value: d, label: LAB_TEST_DOMAIN_LABELS[d] }))}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>产品料号 (SAP) *</label>
          <input
            required
            aria-label="试验产品料号"
            placeholder="如 7019999919"
            value={productSap}
            onChange={(e) => setProductSap(e.target.value)}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>执行标准 *</label>
          <input
            required
            aria-label="执行标准"
            value={testStandard}
            onChange={(e) => setTestStandard(e.target.value)}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>综合结论 *</label>
          <RdSelect
            required
            aria-label="综合结论"
            value={overallResult}
            onValueChange={(nextValue) => {
              setOverallResult(nextValue as LabOverallResult | '');
              setValidationError(null);
            }}
            style={INPUT_STYLE}
            options={[
              { value: '', label: '请选择总体判定' },
              ...LAB_OVERALL_RESULTS.map((r) => ({ value: r, label: LAB_OVERALL_RESULT_LABELS[r] })),
            ]}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>硬件版本 (HW Rev) *</label>
          <input
            required
            aria-label="硬件版本"
            value={hwRev}
            onChange={(e) => setHwRev(e.target.value)}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>试验日期 *</label>
          <input
            type="date"
            required
            aria-label="试验日期"
            value={testedAt}
            onChange={(e) => {
              setTestedAt(e.target.value);
              setValidationError(null);
            }}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>固件版本 (FW)</label>
          <input
            aria-label="固件版本"
            placeholder="如 v2.5.0"
            value={fwVersion}
            onChange={(e) => setFwVersion(e.target.value)}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>承检实验室</label>
          <input
            aria-label="承检实验室"
            placeholder="如 国家防爆中心 / 扩展消声室"
            value={labName}
            onChange={(e) => setLabName(e.target.value)}
            style={INPUT_STYLE}
          />
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: TEXT_SECONDARY }}>
          结构化指标明细 ({metrics.length} 项 — 请逐项录入真实实测值与单项判定)
        </div>
        {metrics.map((m, idx) => (
          <div
            key={`${m.key}-${idx}`}
            style={{
              display: 'grid',
              gridTemplateColumns: '1.2fr 1.1fr 1fr 0.7fr 0.9fr 0.9fr',
              gap: 6,
              alignItems: 'center',
            }}
          >
            <input
              aria-label={`指标名-${m.key}`}
              value={m.label}
              onChange={(e) => updateMetricRow(idx, { label: e.target.value })}
              placeholder="指标名"
              style={INPUT_STYLE}
            />
            <input
              aria-label={`目标规格-${m.key}`}
              value={m.targetSpec}
              onChange={(e) => updateMetricRow(idx, { targetSpec: e.target.value })}
              placeholder="目标规格"
              style={INPUT_STYLE}
            />
            <input
              required
              aria-label={`实测值-${m.key}`}
              value={m.measuredValue}
              onChange={(e) => updateMetricRow(idx, { measuredValue: e.target.value })}
              placeholder="待录入实测值"
              style={INPUT_STYLE}
            />
            <input
              aria-label={`单位-${m.key}`}
              value={m.unit}
              onChange={(e) => updateMetricRow(idx, { unit: e.target.value })}
              placeholder="单位"
              style={INPUT_STYLE}
            />
            <input
              aria-label={`余量-${m.key}`}
              value={m.margin}
              onChange={(e) => updateMetricRow(idx, { margin: e.target.value })}
              placeholder="待录余量"
              style={INPUT_STYLE}
            />
            <RdSelect
              required
              aria-label={`单项判定-${m.key}`}
              value={m.passed === null ? '' : m.passed ? 'true' : 'false'}
              onValueChange={(nextValue) => updateMetricRow(idx, {
                  passed: nextValue === '' ? null : nextValue === 'true',
                })}
              style={INPUT_STYLE}
              options={[
                { value: '', label: '待判定' },
                { value: 'true', label: '通过' },
                { value: 'false', label: '不通过' },
              ]}
            />
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" style={BTN_SECONDARY_STYLE} onClick={onCancel}>
          取消
        </button>
        <button type="submit" disabled={submitting} style={BTN_PRIMARY_STYLE}>
          {submitting ? '提交中...' : '保存试验指标报告'}
        </button>
      </div>
    </form>
  );
};
