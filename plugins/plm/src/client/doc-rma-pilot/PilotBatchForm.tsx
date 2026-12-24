import { Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import {
  calculateFirstPassYield,
  PILOT_BATCH_STATUSES,
  PILOT_BATCH_STATUS_LABELS,
  PILOT_PHASE_LABELS,
  PILOT_PHASES,
  validatePilotQuantities,
  type PilotBatchRecord,
  type PilotBatchStatus,
  type PilotBatchUpsertInput,
  type PilotPhase,
} from '../../shared/doc-rma-pilot/index';
import { RdSelect } from '../ui/RdSelect';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  SURFACE_MUTED,
} from './docRmaPilotStyles';

export interface PilotBatchDraft {
  batchCode: string;
  productSap: string;
  projectId: string;
  phase: PilotPhase;
  plannedQty: string;
  builtQty: string;
  passedQty: string;
  hwRev: string;
  fwVersion: string;
  status: PilotBatchStatus;
  ownerName: string;
  notes: string;
}

export const NEW_PILOT_BATCH_DRAFT: PilotBatchDraft = {
  batchCode: '',
  productSap: '',
  projectId: '',
  phase: 'EVT',
  plannedQty: '20',
  builtQty: '20',
  passedQty: '18',
  hwRev: 'V1.0',
  fwVersion: 'v1.0.0',
  status: 'testing',
  ownerName: '试产负责人',
  notes: '',
};

export function toPilotBatchDraft(record: PilotBatchRecord): PilotBatchDraft {
  return {
    batchCode: record.batch_code,
    productSap: record.product_sap_code,
    projectId: record.project_id ? String(record.project_id) : '',
    phase: record.phase,
    plannedQty: String(record.planned_qty),
    builtQty: String(record.built_qty),
    passedQty: String(record.passed_qty),
    hwRev: record.hw_rev,
    fwVersion: record.fw_version,
    status: record.status,
    ownerName: record.owner_name,
    notes: record.summary_notes,
  };
}

function toNumber(value: string): number {
  return value.trim() ? Number(value) : Number.NaN;
}

export function parsePilotBatchDraft(
  draft: PilotBatchDraft,
): { input: PilotBatchUpsertInput; error: null } | { input: null; error: string } {
  const planned = toNumber(draft.plannedQty);
  const built = toNumber(draft.builtQty);
  const passed = toNumber(draft.passedQty);
  const qtyError = validatePilotQuantities(planned, built, passed);
  if (qtyError) return { input: null, error: qtyError };
  const projectId = draft.projectId.trim() ? Number(draft.projectId) : null;
  if (projectId !== null && (!Number.isInteger(projectId) || projectId < 1)) {
    return { input: null, error: '关联项目 ID 必须为正整数' };
  }
  return {
    error: null,
    input: {
      batch_code: draft.batchCode.trim().toUpperCase(),
      project_id: projectId,
      product_sap_code: draft.productSap.trim(),
      phase: draft.phase,
      planned_qty: planned,
      built_qty: built,
      passed_qty: passed,
      hw_rev: draft.hwRev.trim(),
      fw_version: draft.fwVersion.trim(),
      status: draft.status,
      owner_name: draft.ownerName.trim() || '试产负责人',
      summary_notes: draft.notes.trim(),
    },
  };
}

export interface PilotBatchFormProps {
  testId: string;
  draft: PilotBatchDraft;
  error: string | null;
  busy: boolean;
  autoFocus?: boolean;
  onChange: (draft: PilotBatchDraft) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Shared by batch creation and the detail drawer's edit mode. */
export function PilotBatchForm({
  testId, draft, error, busy, autoFocus, onChange, onSubmit, onCancel,
}: PilotBatchFormProps) {
  const set = (patch: Partial<PilotBatchDraft>) => onChange({ ...draft, ...patch });
  const previewYield = calculateFirstPassYield(toNumber(draft.passedQty), toNumber(draft.builtQty));

  return (
    <form
      data-testid={testId}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit();
      }}
      style={{
        border: BORDER_SUBTLE,
        borderRadius: 8,
        backgroundColor: SURFACE_MUTED,
        padding: 12,
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
        gap: 10,
      }}
    >
      {error && (
        <div
          role="alert"
          data-testid="pilot-form-error"
          style={{ gridColumn: '1 / -1', fontSize: 12, color: 'var(--destructive)', fontWeight: 500 }}
        >
          {error}
        </div>
      )}
      <div>
        <label style={LABEL_STYLE}>试制批次号 *</label>
        <Input
          aria-label="试制批次号"
          autoFocus={autoFocus}
          required
          placeholder="例如 DVT-1500-2026-01"
          value={draft.batchCode}
          onChange={(e) => set({ batchCode: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>产品 SAP 料号 *</label>
        <Input
          aria-label="试制产品 SAP 料号"
          required
          placeholder="例如 7019991500"
          value={draft.productSap}
          onChange={(e) => set({ productSap: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>关联项目 ID</label>
        <Input
          aria-label="关联项目 ID"
          type="number"
          min={1}
          placeholder="可选"
          value={draft.projectId}
          onChange={(e) => set({ projectId: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>试制阶段 *</label>
        <RdSelect
          aria-label="试制阶段"
          value={draft.phase}
          onValueChange={(nextValue) => set({ phase: nextValue as PilotPhase })}
          style={INPUT_STYLE}
          options={PILOT_PHASES.map((p) => ({ value: p, label: PILOT_PHASE_LABELS[p] }))}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>计划试制数 *</label>
        <Input
          aria-label="计划试制数"
          type="number"
          min={1}
          required
          value={draft.plannedQty}
          onChange={(e) => set({ plannedQty: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>实际试制数 *</label>
        <Input
          aria-label="实际试制数"
          type="number"
          min={0}
          required
          value={draft.builtQty}
          onChange={(e) => set({ builtQty: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>一次通过数 *</label>
        <Input
          aria-label="一次通过数"
          type="number"
          min={0}
          required
          value={draft.passedQty}
          onChange={(e) => set({ passedQty: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>实时直通率预估</label>
        <div
          data-testid="pilot-preview-fpy"
          style={{ ...INPUT_STYLE, backgroundColor: 'var(--card)', fontWeight: 600 }}
        >
          {previewYield.toFixed(1)}%
        </div>
      </div>
      <div>
        <label style={LABEL_STYLE}>硬件版本 (Rev)</label>
        <Input
          aria-label="硬件版本"
          value={draft.hwRev}
          onChange={(e) => set({ hwRev: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>固件版本</label>
        <Input
          aria-label="固件版本"
          value={draft.fwVersion}
          onChange={(e) => set({ fwVersion: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>批次状态</label>
        <RdSelect
          aria-label="批次状态"
          value={draft.status}
          onValueChange={(nextValue) => set({ status: nextValue as PilotBatchStatus })}
          style={INPUT_STYLE}
          options={PILOT_BATCH_STATUSES.map((s) => ({ value: s, label: PILOT_BATCH_STATUS_LABELS[s] }))}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>试制责任角色</label>
        <Input
          aria-label="试制责任角色"
          value={draft.ownerName}
          onChange={(e) => set({ ownerName: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div style={{ gridColumn: '1 / -1' }}>
        <label style={LABEL_STYLE}>试制总结与良率异常备注</label>
        <Textarea
          aria-label="试制总结备注"
          rows={2}
          value={draft.notes}
          onChange={(e) => set({ notes: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" style={BTN_SECONDARY_STYLE} onClick={onCancel}>
          取消
        </button>
        <button type="submit" style={BTN_PRIMARY_STYLE} disabled={busy}>
          保存试制批次
        </button>
      </div>
    </form>
  );
}
