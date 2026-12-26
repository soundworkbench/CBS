import React from 'react';
import { Button, Checkbox, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import type {
  PilotShortageEditableSupplyStatus,
  PilotShortageRecord,
  PilotShortageSupplyStatus,
} from './docRmaPilotApi';
import { BORDER_SUBTLE, INPUT_STYLE, LABEL_STYLE } from './docRmaPilotStyles';

export const SUPPLY_STATUS_LABELS: Record<PilotShortageSupplyStatus, string> = {
  pending_po: '待下单',
  in_transit: '采购在途',
  iqc_pending: 'IQC待检',
  arrived: '已到库',
  substituted: '已用替代料',
};

export const EDITABLE_SUPPLY_STATUS_OPTIONS: Array<{ value: PilotShortageEditableSupplyStatus; label: string }> = [
  { value: 'pending_po', label: '待下单' },
  { value: 'in_transit', label: '采购在途' },
  { value: 'iqc_pending', label: 'IQC待检' },
  { value: 'arrived', label: '已到库' },
];

export interface RegisterDraft {
  materialSapCode: string;
  materialName: string;
  materialSpec: string;
  requiredQty: string;
  shortageQty: string;
  isBlocking: boolean;
  notes: string;
}

export const EMPTY_REGISTER_DRAFT: RegisterDraft = {
  materialSapCode: '',
  materialName: '',
  materialSpec: '',
  requiredQty: '',
  shortageQty: '',
  isBlocking: false,
  notes: '',
};

export interface EtaDraft {
  shortageId: number;
  baseLockVersion: number;
  poNumber: string;
  etaDate: string;
  supplyStatus: PilotShortageEditableSupplyStatus;
  followUpNotes: string;
  conflicted?: boolean;
}

export interface UrgeDraft {
  shortageId: number;
  note: string;
}

export const ROW_LINE_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 6,
};

export function isShortageOpen(row: PilotShortageRecord): boolean {
  return row.shortage_qty > 0 && row.supply_status !== 'arrived' && row.supply_status !== 'substituted';
}

export interface PilotBatchShortageRegisterFormProps {
  draft: RegisterDraft;
  canUpdateEta: boolean;
  saving: boolean;
  onChange: (next: RegisterDraft) => void;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
}

export function PilotBatchShortageRegisterForm({
  draft,
  canUpdateEta,
  saving,
  onChange,
  onSubmit,
  onCancel,
}: PilotBatchShortageRegisterFormProps) {
  return (
    <form
      data-testid="pilot-shortage-register-form"
      onSubmit={onSubmit}
      style={{ display: 'grid', gap: 8, border: BORDER_SUBTLE, padding: 10, borderRadius: 8 }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <label style={LABEL_STYLE}>
          SAP 料号 *
          <Input
            aria-label="缺料 SAP 料号"
            required
            style={INPUT_STYLE}
            value={draft.materialSapCode}
            onChange={(e) => onChange({ ...draft, materialSapCode: e.target.value })}
          />
        </label>
        <label style={LABEL_STYLE}>
          物料名称
          <Input
            aria-label="缺料物料名称"
            style={INPUT_STYLE}
            value={draft.materialName}
            onChange={(e) => onChange({ ...draft, materialName: e.target.value })}
          />
        </label>
      </div>
      <label style={LABEL_STYLE}>
        规格型号
        <Input
          aria-label="缺料规格型号"
          style={INPUT_STYLE}
          value={draft.materialSpec}
          onChange={(e) => onChange({ ...draft, materialSpec: e.target.value })}
        />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <label style={LABEL_STYLE}>
          需求数 *
          <Input
            type="number"
            aria-label="缺料需求数"
            required
            min={1}
            style={INPUT_STYLE}
            value={draft.requiredQty}
            onChange={(e) => onChange({ ...draft, requiredQty: e.target.value })}
          />
        </label>
        <label style={LABEL_STYLE}>
          缺口数 *
          <Input
            type="number"
            aria-label="缺料缺口数"
            required
            min={0}
            style={INPUT_STYLE}
            value={draft.shortageQty}
            onChange={(e) => onChange({ ...draft, shortageQty: e.target.value })}
          />
        </label>
      </div>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
        <Checkbox
          aria-label="是否阻塞试制"
          checked={draft.isBlocking}
          onCheckedChange={(checked) => onChange({ ...draft, isBlocking: checked === true })}
        />
        <span>是否阻塞试制</span>
      </label>
      {canUpdateEta && (
        <label style={LABEL_STYLE}>
          备注
          <Textarea
            aria-label="缺料登记备注"
            rows={2}
            maxLength={4000}
            style={INPUT_STYLE}
            placeholder="跟进说明，请勿填写个人联系方式或价格信息"
            value={draft.notes}
            onChange={(e) => onChange({ ...draft, notes: e.target.value })}
          />
        </label>
      )}
      <div style={{ ...ROW_LINE_STYLE, justifyContent: 'flex-end' }}>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          保存缺料
        </Button>
      </div>
    </form>
  );
}

export interface PilotBatchShortageEtaFormProps {
  shortageId: number;
  draft: EtaDraft;
  conflicted: boolean;
  saving: boolean;
  onChange: (next: EtaDraft) => void;
  onReloadLatest: () => void;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
}

export function PilotBatchShortageEtaForm({
  shortageId,
  draft,
  conflicted,
  saving,
  onChange,
  onReloadLatest,
  onSubmit,
  onCancel,
}: PilotBatchShortageEtaFormProps) {
  return (
    <form
      data-testid={`pilot-shortage-eta-form-${shortageId}`}
      onSubmit={onSubmit}
      style={{ display: 'grid', gap: 8, borderTop: BORDER_SUBTLE, paddingTop: 8 }}
    >
      {conflicted && (
        <div
          role="alert"
          data-testid={`pilot-shortage-eta-conflict-${shortageId}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            padding: 8,
            borderRadius: 6,
            border: BORDER_SUBTLE,
            color: 'var(--destructive)',
            fontSize: 12,
          }}
        >
          <span>该缺料记录已被他人更新，请先加载最新数据核对后再保存。</span>
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onReloadLatest}>
            加载最新数据
          </Button>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <label style={LABEL_STYLE}>
          PO 号
          <Input
            aria-label="采购 PO 号"
            style={INPUT_STYLE}
            value={draft.poNumber}
            onChange={(e) => onChange({ ...draft, poNumber: e.target.value })}
          />
        </label>
        <label style={LABEL_STYLE}>
          预计到料日
          <Input
            type="date"
            aria-label="预计到料日"
            style={INPUT_STYLE}
            value={draft.etaDate}
            onChange={(e) => onChange({ ...draft, etaDate: e.target.value })}
          />
        </label>
      </div>
      <label style={LABEL_STYLE}>
        到料进度
        <RdSelect
          aria-label="到料进度"
          value={draft.supplyStatus}
          onValueChange={(value) => onChange({ ...draft, supplyStatus: value as PilotShortageEditableSupplyStatus })}
          options={EDITABLE_SUPPLY_STATUS_OPTIONS}
        />
      </label>
      <label style={LABEL_STYLE}>
        跟进备注
        <Textarea
          aria-label="到料跟进备注"
          rows={2}
          maxLength={4000}
          style={INPUT_STYLE}
          placeholder="到料进展说明，请勿填写个人联系方式或价格信息"
          value={draft.followUpNotes}
          onChange={(e) => onChange({ ...draft, followUpNotes: e.target.value })}
        />
      </label>
      <div style={{ ...ROW_LINE_STYLE, justifyContent: 'flex-end' }}>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={saving || conflicted}>
          保存进度
        </Button>
      </div>
    </form>
  );
}

export interface PilotBatchShortageUrgeFormProps {
  shortageId: number;
  draft: UrgeDraft;
  saving: boolean;
  onChange: (next: UrgeDraft) => void;
  onSubmit: (event: React.FormEvent) => void;
  onCancel: () => void;
}

export function PilotBatchShortageUrgeForm({
  shortageId,
  draft,
  saving,
  onChange,
  onSubmit,
  onCancel,
}: PilotBatchShortageUrgeFormProps) {
  return (
    <form
      data-testid={`pilot-shortage-urge-form-${shortageId}`}
      onSubmit={onSubmit}
      style={{ display: 'grid', gap: 8, borderTop: BORDER_SUBTLE, paddingTop: 8 }}
    >
      <label style={LABEL_STYLE}>
        催办说明
        <Textarea
          aria-label="催办说明"
          rows={2}
          maxLength={2000}
          style={INPUT_STYLE}
          placeholder="填写催办原因或期望到料时间，请勿填写个人联系方式"
          value={draft.note}
          onChange={(e) => onChange({ ...draft, note: e.target.value })}
        />
      </label>
      <div style={{ ...ROW_LINE_STYLE, justifyContent: 'flex-end' }}>
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          提交催办
        </Button>
      </div>
    </form>
  );
}
