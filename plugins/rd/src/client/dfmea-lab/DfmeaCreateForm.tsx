import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import {
  DFMEA_CONTROLLED_OWNER_ROLES,
  DFMEA_SUBSYSTEM_LABELS,
  DFMEA_SUBSYSTEMS,
  type DfmeaControlledOwnerRole,
  type DfmeaCreateInput,
  type DfmeaProjectOption,
  type DfmeaSubsystem,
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

export interface DfmeaCreateFormProps {
  projectOptions?: DfmeaProjectOption[];
  submitting: boolean;
  onSubmit: (input: DfmeaCreateInput) => Promise<void>;
  onCancel: () => void;
}

const INITIAL_CREATE_FORM = {
  project_id: '',
  product_sap_code: '',
  subsystem: 'acoustic' as DfmeaSubsystem,
  function_desc: '',
  failure_mode: '',
  failure_effect: '',
  failure_cause: '',
  severity_s: '8',
  occurrence_o: '5',
  detection_d: '4',
  recommended_action: '',
  owner_name: '硬件工程师' as DfmeaControlledOwnerRole,
};

export const DfmeaCreateForm: React.FC<DfmeaCreateFormProps> = ({
  projectOptions = [],
  submitting,
  onSubmit,
  onCancel,
}) => {
  const [form, setForm] = useState(INITIAL_CREATE_FORM);

  const previewS = Number(form.severity_s) || 0;
  const previewO = Number(form.occurrence_o) || 0;
  const previewD = Number(form.detection_d) || 0;
  const previewRpn = previewS * previewO * previewD;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedProjId = form.project_id.trim()
      ? Number.parseInt(form.project_id.trim(), 10)
      : null;
    await onSubmit({
      project_id: parsedProjId !== null && Number.isSafeInteger(parsedProjId) ? parsedProjId : null,
      product_sap_code: form.product_sap_code.trim(),
      subsystem: form.subsystem,
      function_desc: form.function_desc.trim(),
      failure_mode: form.failure_mode.trim(),
      failure_effect: form.failure_effect.trim(),
      failure_cause: form.failure_cause.trim(),
      severity_s: Number.parseInt(form.severity_s, 10),
      occurrence_o: Number.parseInt(form.occurrence_o, 10),
      detection_d: Number.parseInt(form.detection_d, 10),
      recommended_action: form.recommended_action.trim(),
      owner_name: form.owner_name,
    });
    setForm(INITIAL_CREATE_FORM);
  };

  return (
    <form onSubmit={handleSubmit} style={CARD_STYLE} data-testid="dfmea-create-form">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 13, color: TEXT_PRIMARY }}>新增轻量 DFMEA 风险条目</strong>
        <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>
          预估初始 RPN = <strong>{previewRpn}</strong>
          {previewRpn >= 100 || previewS >= 9 ? '（高危红标）' : ''}
        </span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 10 }}>
        <div>
          <label style={LABEL_STYLE}>关联研发项目 (IPD)</label>
          {projectOptions.length > 0 ? (
            <RdSelect
              aria-label="DFMEA 关联研发项目"
              value={form.project_id}
              onValueChange={(nextValue) => setForm({ ...form, project_id: nextValue })}
              style={INPUT_STYLE}
              options={[
                { value: '', label: '暂未绑定项目' },
                ...projectOptions.map((p) => ({ value: String(p.id), label: `${p.name} (${p.work_item_id})` })),
              ]}
            />
          ) : (
            <input
              type="number"
              min={1}
              aria-label="DFMEA 关联研发项目"
              placeholder="输入 rd_projects.id"
              value={form.project_id}
              onChange={(e) => setForm({ ...form, project_id: e.target.value })}
              style={INPUT_STYLE}
            />
          )}
        </div>
        <div>
          <label style={LABEL_STYLE}>产品料号 (SAP) *</label>
          <input
            required
            aria-label="DFMEA 产品料号"
            placeholder="如 7019999919"
            value={form.product_sap_code}
            onChange={(e) => setForm({ ...form, product_sap_code: e.target.value })}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>所属子系统 *</label>
          <RdSelect
            aria-label="DFMEA 子系统"
            value={form.subsystem}
            onValueChange={(nextValue) => setForm({ ...form, subsystem: nextValue as DfmeaSubsystem })}
            style={INPUT_STYLE}
            options={DFMEA_SUBSYSTEMS.map((s) => ({ value: s, label: DFMEA_SUBSYSTEM_LABELS[s] }))}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>责任角色（受控称谓）*</label>
          <RdSelect
            aria-label="DFMEA 责任角色"
            value={form.owner_name}
            onValueChange={(nextValue) => setForm({ ...form, owner_name: nextValue as DfmeaControlledOwnerRole })}
            style={INPUT_STYLE}
            options={DFMEA_CONTROLLED_OWNER_ROLES.map((role) => ({ value: role, label: role }))}
          />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
          <div>
            <label style={LABEL_STYLE}>S (1-10)</label>
            <input
              type="number"
              min={1}
              max={10}
              required
              aria-label="严重度 S"
              value={form.severity_s}
              onChange={(e) => setForm({ ...form, severity_s: e.target.value })}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>O (1-10)</label>
            <input
              type="number"
              min={1}
              max={10}
              required
              aria-label="发生度 O"
              value={form.occurrence_o}
              onChange={(e) => setForm({ ...form, occurrence_o: e.target.value })}
              style={INPUT_STYLE}
            />
          </div>
          <div>
            <label style={LABEL_STYLE}>D (1-10)</label>
            <input
              type="number"
              min={1}
              max={10}
              required
              aria-label="探测度 D"
              value={form.detection_d}
              onChange={(e) => setForm({ ...form, detection_d: e.target.value })}
              style={INPUT_STYLE}
            />
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <div>
          <label style={LABEL_STYLE}>功能要求描述 *</label>
          <input
            required
            aria-label="功能要求描述"
            value={form.function_desc}
            onChange={(e) => setForm({ ...form, function_desc: e.target.value })}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>潜在失效模式 *</label>
          <input
            required
            aria-label="潜在失效模式"
            value={form.failure_mode}
            onChange={(e) => setForm({ ...form, failure_mode: e.target.value })}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>失效后果 *</label>
          <input
            required
            aria-label="失效后果"
            value={form.failure_effect}
            onChange={(e) => setForm({ ...form, failure_effect: e.target.value })}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <label style={LABEL_STYLE}>失效起因 *</label>
          <input
            required
            aria-label="失效起因"
            value={form.failure_cause}
            onChange={(e) => setForm({ ...form, failure_cause: e.target.value })}
            style={INPUT_STYLE}
          />
        </div>
      </div>

      <div>
        <label style={LABEL_STYLE}>建议预防 / 探测措施</label>
        <input
          aria-label="建议预防措施"
          placeholder="填写设计更改、防护器件或核验测试措施..."
          value={form.recommended_action}
          onChange={(e) => setForm({ ...form, recommended_action: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" style={BTN_SECONDARY_STYLE} onClick={onCancel}>
          取消
        </button>
        <button type="submit" disabled={submitting} style={BTN_PRIMARY_STYLE}>
          {submitting ? '保存中...' : '保存 DFMEA 条目'}
        </button>
      </div>
    </form>
  );
};
