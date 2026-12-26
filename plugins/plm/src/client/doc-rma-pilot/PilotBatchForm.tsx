import type { PilotField, PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import { Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import React from 'react';
import {
  calculateFirstPassYield,
  PILOT_BATCH_STATUSES,
  PILOT_BATCH_STATUS_LABELS,
  PILOT_OWNER_ROLE_PRESETS,
  PILOT_PHASE_LABELS,
  PILOT_PHASES,
  validatePilotQuantities,
  PILOT_CREATE_DEFAULTS,
  type PilotBatchRecord,
  type PilotBatchStatus,
  type PilotBatchUpsertInput,
  type PilotPhase,
  type PilotProjectOption,
} from '../../shared/doc-rma-pilot/index';
import { RdSelect } from '../ui/RdSelect';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  INPUT_STYLE,
  LABEL_STYLE,
  SURFACE_MUTED,
  TEXT_MUTED,
} from './docRmaPilotStyles';

const CUSTOM_OWNER_VALUE = '__custom__';
const isPresetOwnerRole = (value: string) =>
  (PILOT_OWNER_ROLE_PRESETS as readonly string[]).includes(value);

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
  imageVersion: string;
  mechRev: string;
  productionOrderCode: string;
  status: PilotBatchStatus;
  ownerName: string;
  ownerMode: 'preset' | 'custom';
  notes: string;
}

export const NEW_PILOT_BATCH_DRAFT: PilotBatchDraft = {
  batchCode: '',
  productSap: '',
  projectId: '',
  phase: 'EVT',
  plannedQty: String(PILOT_CREATE_DEFAULTS.planned_qty),
  builtQty: '0',
  passedQty: '',
  hwRev: '',
  fwVersion: '',
  imageVersion: '',
  mechRev: '',
  productionOrderCode: '',
  status: 'planned',
  ownerName: '试产负责人',
  ownerMode: 'preset',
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
    imageVersion: record.image_version ?? '',
    mechRev: record.mech_rev ?? '',
    productionOrderCode: record.production_order_code ?? '',
    status: record.status,
    ownerName: record.owner_name,
    ownerMode: isPresetOwnerRole(record.owner_name) ? 'preset' : 'custom',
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
  const passed = Number(draft.passedQty ?? 0);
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
      image_version: draft.imageVersion.trim(),
      mech_rev: draft.mechRev.trim(),
      production_order_code: draft.productionOrderCode.trim(),
      status: draft.status,
      owner_name: draft.ownerName.trim() || '试产负责人',
      summary_notes: draft.notes.trim(),
    },
  };
}

export interface PilotBatchFormProps {
  access: PilotFieldPermissions;
  testId: string;
  draft: PilotBatchDraft;
  projects?: PilotProjectOption[];
  currentProjectName?: string | null;
  error: string | null;
  busy: boolean;
  autoFocus?: boolean;
  aggregated?: boolean;
  onChange: (draft: PilotBatchDraft) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

/** Shared by batch creation and the detail drawer's edit mode. */
export function PilotBatchForm({
  access, testId, draft, projects, currentProjectName, error, busy, autoFocus, aggregated, onChange, onSubmit, onCancel,
}: PilotBatchFormProps) {
  const hint = (group: PilotField) => !access[group] && (
    <span style={{ color: TEXT_MUTED, fontWeight: 400 }}> · {access.readOnlyHints[group]}</span>
  );
  const set = (patch: Partial<PilotBatchDraft>) => onChange({ ...draft, ...patch });
  const previewYield = calculateFirstPassYield(Number(draft.passedQty ?? 0), toNumber(draft.builtQty));
  const projectList = projects ?? [];
  const hasSelectedInList = !draft.projectId || projectList.some((p) => String(p.id) === draft.projectId);
  const projectOptions = [
    { value: '', label: projectList.length > 0 || draft.projectId ? '不关联研发项目' : '暂无可选研发项目' },
    ...(!hasSelectedInList && draft.projectId
      ? [{
          value: draft.projectId,
          label: currentProjectName ? `${currentProjectName} (#${draft.projectId})` : `已关联项目 #${draft.projectId}`,
        }]
      : []),
    ...projectList.map((p) => ({
      value: String(p.id),
      label: p.work_item_id ? `${p.name} (${p.work_item_id})` : p.name,
    })),
  ];
  const ownerSelectValue = draft.ownerMode === 'custom' ? CUSTOM_OWNER_VALUE : draft.ownerName;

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
        <label style={LABEL_STYLE}>试制批次号 *{hint('create_and_base')}</label>
        <Input
          disabled={!access.create_and_base}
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
        <label style={LABEL_STYLE}>产品 SAP 料号 *{hint('create_and_base')}</label>
        <Input
          disabled={!access.create_and_base}
          aria-label="试制产品 SAP 料号"
          required
          placeholder="例如 7019991500"
          value={draft.productSap}
          onChange={(e) => set({ productSap: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>关联研发项目{hint('create_and_base')}</label>
        <RdSelect
          disabled={!access.create_and_base || (projectList.length === 0 && !draft.projectId)}
          aria-label="关联研发项目"
          value={draft.projectId}
          onValueChange={(nextValue) => set({ projectId: nextValue })}
          style={INPUT_STYLE}
          options={projectOptions}
        />
        {projectList.length === 0 && (
          <div data-testid="pilot-projects-empty-hint" style={{ fontSize: 12, color: TEXT_MUTED, marginTop: 4 }}>
            暂无可选研发项目，可不关联直接保存
          </div>
        )}
      </div>
      <div>
        <label style={LABEL_STYLE}>试制阶段 *{hint('create_and_base')}</label>
        <RdSelect
          disabled={!access.create_and_base}
          aria-label="试制阶段"
          value={draft.phase}
          onValueChange={(nextValue) => set({ phase: nextValue as PilotPhase })}
          style={INPUT_STYLE}
          options={PILOT_PHASES.map((p) => ({ value: p, label: PILOT_PHASE_LABELS[p] }))}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>计划试制数 *{hint('planned_qty')}</label>
        <Input
          disabled={!access.planned_qty}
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
        <label style={LABEL_STYLE}>实际试制数 *{hint('built_qty')}</label>
        <Input
          disabled={!access.built_qty}
          aria-label="实际试制数"
          readOnly={aggregated}
          type="number"
          min={0}
          required
          value={draft.builtQty}
          onChange={(e) => set({ builtQty: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>一次通过数{hint('passed_qty_and_notes')}</label>
        <Input
          disabled={!access.passed_qty_and_notes}
          aria-label="一次通过数"
          readOnly={aggregated}
          type="number"
          min={0}
          placeholder="选填，默认 0"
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
      {aggregated && (
        <div style={{ gridColumn: '1 / -1', fontSize: 12, color: TEXT_MUTED }}>
          已启用分批投产记录，由各次投产自动汇总
        </div>
      )}
      <div>
        <label style={LABEL_STYLE}>硬件版本 (Rev){hint('hw_version')}</label>
        <Input
          disabled={!access.hw_version}
          aria-label="硬件版本"
          value={draft.hwRev}
          onChange={(e) => set({ hwRev: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>固件版本{hint('sw_versions')}</label>
        <Input
          disabled={!access.sw_versions}
          aria-label="固件版本"
          value={draft.fwVersion}
          onChange={(e) => set({ fwVersion: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>镜像版本{hint('sw_versions')}</label>
        <Input
          disabled={!access.sw_versions}
          aria-label="镜像版本"
          placeholder="例如 img-v1.0.0"
          value={draft.imageVersion}
          onChange={(e) => set({ imageVersion: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>结构版本{hint('mech_version')}</label>
        <Input
          disabled={!access.mech_version}
          aria-label="结构版本"
          placeholder="例如 MECH-V1.0"
          value={draft.mechRev}
          onChange={(e) => set({ mechRev: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>生产订单编码{hint('production_order_and_status')}</label>
        <Input
          disabled={!access.production_order_and_status}
          aria-label="生产订单编码"
          placeholder="例如 MO-202612-001"
          value={draft.productionOrderCode}
          onChange={(e) => set({ productionOrderCode: e.target.value })}
          style={INPUT_STYLE}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>批次状态{hint('production_order_and_status')}</label>
        <RdSelect
          disabled={!access.production_order_and_status}
          aria-label="批次状态"
          value={draft.status}
          onValueChange={(nextValue) => set({ status: nextValue as PilotBatchStatus })}
          style={INPUT_STYLE}
          options={PILOT_BATCH_STATUSES.map((s) => ({ value: s, label: PILOT_BATCH_STATUS_LABELS[s] }))}
        />
      </div>
      <div>
        <label style={LABEL_STYLE}>试制责任角色{hint('create_and_base')}</label>
        <RdSelect
          disabled={!access.create_and_base}
          aria-label="试制责任角色"
          value={ownerSelectValue}
          onValueChange={(nextValue) => {
            if (nextValue === CUSTOM_OWNER_VALUE) {
              set({
                ownerMode: 'custom',
                ownerName: isPresetOwnerRole(draft.ownerName) ? '' : draft.ownerName,
              });
            } else {
              set({ ownerMode: 'preset', ownerName: nextValue });
            }
          }}
          style={INPUT_STYLE}
          options={[
            ...PILOT_OWNER_ROLE_PRESETS.map((role) => ({ value: role, label: role })),
            { value: CUSTOM_OWNER_VALUE, label: '其他（自定义）' },
          ]}
        />
        {draft.ownerMode === 'custom' && (
          <Input
            disabled={!access.create_and_base}
            aria-label="自定义试制责任角色"
            placeholder="输入岗位角色（勿填个人联系方式）"
            value={draft.ownerName}
            onChange={(e) => set({ ownerName: e.target.value })}
            style={{ ...INPUT_STYLE, marginTop: 6 }}
          />
        )}
      </div>
      <div style={{ gridColumn: '1 / -1' }}>
        <label style={LABEL_STYLE}>试制总结与良率异常备注{hint('passed_qty_and_notes')}</label>
        <Textarea
          disabled={!access.passed_qty_and_notes}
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
