import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import {
  DISPOSITION_STATUS_LABELS,
  FIELD_ACTION_LABELS,
  FIELD_ACTIONS,
  ON_ORDER_ACTION_LABELS,
  ON_ORDER_ACTIONS,
  STOCK_ACTION_LABELS,
  STOCK_ACTIONS,
  WIP_ACTION_LABELS,
  WIP_ACTIONS,
  type DispositionStatus,
  type EcnDispositionRecord,
  type EcnDispositionUpsertInput,
  type FieldAction,
  type OnOrderAction,
  type StockAction,
  type WipAction,
} from '../../shared/ecn-impact/index';
import {
  CARD_STYLE,
  ECN_IMPACT_TOKENS,
  INPUT_STYLE,
  makePillStyle,
  MONO_CODE_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
  SELECT_STYLE,
  SMALL_BTN_STYLE,
  TD_STYLE,
  TEXTAREA_STYLE,
  TH_STYLE,
} from './styles';

export interface DispositionDraftForm {
  id?: number;
  ecn_no: string;
  affected_part_sap_code: string;
  affected_parent_sap_code: string;
  wip_action: WipAction;
  stock_action: StockAction;
  on_order_action: OnOrderAction;
  field_action: FieldAction;
  resulting_part_sap_code: string;
  notes: string;
  expected_lock_version?: number;
}

export interface DispositionTableSectionProps {
  items: EcnDispositionRecord[];
  loading: boolean;
  submitting: boolean;
  filterEcnNo: string;
  draftForm: DispositionDraftForm;
  onFilterEcnNoChange: (val: string) => void;
  onRefresh: () => void;
  onDraftFormChange: (next: DispositionDraftForm) => void;
  onSubmitDisposition: (payload: EcnDispositionUpsertInput) => Promise<void>;
  onTransitionStatus: (record: EcnDispositionRecord, nextStatus: DispositionStatus) => Promise<void>;
  onDeleteDisposition: (record: EcnDispositionRecord) => Promise<void>;
}

function getStatusTone(status: DispositionStatus) {
  if (status === 'executed') return 'success' as const;
  if (status === 'confirmed') return 'info' as const;
  return 'neutral' as const;
}

export const DispositionTableSection: React.FC<DispositionTableSectionProps> = ({
  items,
  loading,
  submitting,
  filterEcnNo,
  draftForm,
  onFilterEcnNoChange,
  onRefresh,
  onDraftFormChange,
  onSubmitDisposition,
  onTransitionStatus,
  onDeleteDisposition,
}) => {
  const [formOpen, setFormOpen] = useState(true);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmitDisposition({
      id: draftForm.id,
      ecn_no: draftForm.ecn_no.trim(),
      affected_part_sap_code: draftForm.affected_part_sap_code.trim(),
      affected_parent_sap_code: draftForm.affected_parent_sap_code.trim(),
      wip_action: draftForm.wip_action,
      stock_action: draftForm.stock_action,
      on_order_action: draftForm.on_order_action,
      field_action: draftForm.field_action,
      resulting_part_sap_code: draftForm.resulting_part_sap_code.trim() || null,
      notes: draftForm.notes.trim() || null,
      expected_lock_version: draftForm.expected_lock_version,
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="ecn-disposition-section">
      {/* Toolbar */}
      <div
        style={{
          ...CARD_STYLE,
          padding: 12,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <input
            aria-label="按 ECN 单号筛选"
            data-testid="disposition-filter-ecn"
            placeholder="按 ECN 编号筛选（如 ECN-2026-0102）"
            value={filterEcnNo}
            onChange={(e) => onFilterEcnNoChange(e.target.value)}
            style={{ ...INPUT_STYLE, width: 240 }}
          />
          <button type="button" onClick={onRefresh} style={SECONDARY_BTN_STYLE} disabled={loading}>
            {loading ? '刷新中...' : '刷新台账'}
          </button>
        </div>

        <button
          type="button"
          data-testid="disposition-toggle-form-btn"
          onClick={() => setFormOpen((prev) => !prev)}
          style={PRIMARY_BTN_STYLE}
        >
          <Plus size={14} />
          {formOpen ? '收起处置表单' : '新增/编辑库存处置'}
        </button>
      </div>

      {/* 4-Quadrant Form */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          data-testid="disposition-form"
          style={{ ...CARD_STYLE, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              {draftForm.id ? `编辑四象限处置 #${draftForm.id} (v${draftForm.expected_lock_version ?? 1})` : '登记 ECN 四象限库存处置'}
            </span>
            {draftForm.id && (
              <button
                type="button"
                style={SMALL_BTN_STYLE}
                onClick={() =>
                  onDraftFormChange({
                    ...draftForm,
                    id: undefined,
                    expected_lock_version: undefined,
                  })
                }
              >
                切换为新建
              </button>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ECN 编号 *
              <input
                data-testid="disp-input-ecn"
                value={draftForm.ecn_no}
                onChange={(e) => onDraftFormChange({ ...draftForm, ecn_no: e.target.value })}
                placeholder="ECN-2026-0102"
                style={INPUT_STYLE}
                required
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              受影响旧料号 *
              <input
                data-testid="disp-input-part"
                value={draftForm.affected_part_sap_code}
                onChange={(e) =>
                  onDraftFormChange({ ...draftForm, affected_part_sap_code: e.target.value })
                }
                placeholder="7004001235"
                style={INPUT_STYLE}
                required
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              受影响整机/上级 *
              <input
                data-testid="disp-input-parent"
                value={draftForm.affected_parent_sap_code}
                onChange={(e) =>
                  onDraftFormChange({ ...draftForm, affected_parent_sap_code: e.target.value })
                }
                placeholder="7001002758"
                style={INPUT_STYLE}
                required
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              变更后新料号（Resulting）
              <input
                data-testid="disp-input-resulting"
                value={draftForm.resulting_part_sap_code}
                onChange={(e) =>
                  onDraftFormChange({ ...draftForm, resulting_part_sap_code: e.target.value })
                }
                placeholder="7004001237"
                style={INPUT_STYLE}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ① 在制 (WIP)
              <RdSelect
                data-testid="disp-select-wip"
                value={draftForm.wip_action}
                onValueChange={(nextValue) => onDraftFormChange({ ...draftForm, wip_action: nextValue as WipAction })}
                style={SELECT_STYLE}
                options={WIP_ACTIONS.map((a) => ({ value: a, label: WIP_ACTION_LABELS[a] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ② 现有库存 (Stock)
              <RdSelect
                data-testid="disp-select-stock"
                value={draftForm.stock_action}
                onValueChange={(nextValue) => onDraftFormChange({ ...draftForm, stock_action: nextValue as StockAction })}
                style={SELECT_STYLE}
                options={STOCK_ACTIONS.map((a) => ({ value: a, label: STOCK_ACTION_LABELS[a] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ③ 在途采购 (On-Order)
              <RdSelect
                data-testid="disp-select-on-order"
                value={draftForm.on_order_action}
                onValueChange={(nextValue) => onDraftFormChange({
                    ...draftForm,
                    on_order_action: nextValue as OnOrderAction,
                  })}
                style={SELECT_STYLE}
                options={ON_ORDER_ACTIONS.map((a) => ({ value: a, label: ON_ORDER_ACTION_LABELS[a] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ④ 已出货现场 (Field)
              <RdSelect
                data-testid="disp-select-field"
                value={draftForm.field_action}
                onValueChange={(nextValue) => onDraftFormChange({ ...draftForm, field_action: nextValue as FieldAction })}
                style={SELECT_STYLE}
                options={FIELD_ACTIONS.map((a) => ({ value: a, label: FIELD_ACTION_LABELS[a] }))}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            处置说明 / 防爆安全评估（防爆机型 WIP 或 Stock 选择原样使用时必填）
            <Textarea
              data-testid="disp-input-notes"
              rows={2}
              value={draftForm.notes}
              onChange={(e) => onDraftFormChange({ ...draftForm, notes: e.target.value })}
              placeholder="填写库存切料批次、返工指导或防爆安规评估结论"
              style={TEXTAREA_STYLE}
            />
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="submit"
              data-testid="disp-submit-btn"
              disabled={submitting}
              style={{ ...PRIMARY_BTN_STYLE, opacity: submitting ? 0.6 : 1 }}
            >
              {submitting ? '保存中...' : draftForm.id ? '保存修改' : '保存四象限处置'}
            </button>
          </div>
        </form>
      )}

      {/* Dispositions Table */}
      <div style={{ ...CARD_STYLE, overflow: 'hidden' }}>
        <div style={{ padding: '10px 14px', borderBottom: NEUTRAL_BORDER, fontSize: 13, fontWeight: 600 }}>
          ECN 四象限库存处置台账（{items.length}）
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={TH_STYLE}>ECN / 对象</th>
                <th style={TH_STYLE}>在制 (WIP)</th>
                <th style={TH_STYLE}>库存 (Stock)</th>
                <th style={TH_STYLE}>在途 (On-Order)</th>
                <th style={TH_STYLE}>现场 (Field)</th>
                <th style={TH_STYLE}>状态 / 版本</th>
                <th style={TH_STYLE}>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ ...TD_STYLE, textAlign: 'center', color: ECN_IMPACT_TOKENS.textSecondary }}>
                    暂无四象限库存处置记录。
                  </td>
                </tr>
              ) : (
                items.map((rec) => (
                  <tr key={rec.id} data-testid={`disp-row-${rec.id}`}>
                    <td style={TD_STYLE}>
                      <div style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{rec.ecn_no}</div>
                      <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
                        {rec.affected_part_sap_code}
                        {rec.resulting_part_sap_code ? ` → ${rec.resulting_part_sap_code}` : ''} · 整机{' '}
                        {rec.affected_parent_sap_code}
                      </div>
                      {rec.notes && (
                        <div style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary, marginTop: 2 }}>
                          {rec.notes}
                        </div>
                      )}
                    </td>
                    <td style={TD_STYLE}>{WIP_ACTION_LABELS[rec.wip_action]}</td>
                    <td style={TD_STYLE}>{STOCK_ACTION_LABELS[rec.stock_action]}</td>
                    <td style={TD_STYLE}>{ON_ORDER_ACTION_LABELS[rec.on_order_action]}</td>
                    <td style={TD_STYLE}>{FIELD_ACTION_LABELS[rec.field_action]}</td>
                    <td style={TD_STYLE}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                        <span style={makePillStyle(getStatusTone(rec.status))}>
                          {DISPOSITION_STATUS_LABELS[rec.status]}
                        </span>
                        <span style={{ fontSize: 11, color: ECN_IMPACT_TOKENS.textSecondary }}>
                          v{rec.lock_version} · {rec.updated_by_name}
                        </span>
                      </div>
                    </td>
                    <td style={TD_STYLE}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {rec.status === 'draft' && (
                          <>
                            <button
                              type="button"
                              style={SMALL_BTN_STYLE}
                              onClick={() => onTransitionStatus(rec, 'confirmed')}
                            >
                              <CheckCircle2 size={12} />
                              确认
                            </button>
                            <button
                              type="button"
                              style={SMALL_BTN_STYLE}
                              onClick={() => onDeleteDisposition(rec)}
                            >
                              <Trash2 size={12} />
                              删除
                            </button>
                          </>
                        )}
                        {rec.status === 'confirmed' && (
                          <button
                            type="button"
                            style={SMALL_BTN_STYLE}
                            onClick={() => onTransitionStatus(rec, 'executed')}
                          >
                            标记已执行
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
