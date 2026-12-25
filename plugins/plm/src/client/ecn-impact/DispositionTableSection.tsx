import React, { useLayoutEffect, useMemo, useState } from 'react';
import {
  Button,
  CollectionView,
  StatusPill,
  Textarea,
  type CollectionColumnOption,
  type StatusPillProps,
} from '@soundworkbench/workbench-kit';
import { CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { RdSelect } from '../ui/RdSelect';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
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
  MONO_CODE_STYLE,
  SELECT_STYLE,
  TEXTAREA_STYLE,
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

function getStatusTone(status: DispositionStatus): StatusPillProps['tone'] {
  if (status === 'executed') return 'ok';
  if (status === 'confirmed') return 'info';
  return 'quiet';
}

const getDispositionId = (rec: EcnDispositionRecord) => String(rec.id);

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
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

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

  const columns = useMemo<readonly CollectionColumnOption<EcnDispositionRecord>[]>(
    () => [
      {
        key: 'ecn_no',
        label: 'ECN 与对象',
        primary: true,
        locked: true,
        pinned: 'left',
        width: 240,
        minWidth: 200,
        maxWidth: 340,
        filter: true,
        filterValueGetter: (rec) =>
          `${rec.ecn_no} ${rec.affected_part_sap_code} ${rec.affected_parent_sap_code} ${rec.resulting_part_sap_code ?? ''}`,
        render: (rec) => (
          <div data-testid={`disp-row-${rec.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <div style={{ ...MONO_CODE_STYLE, fontWeight: 600 }}>{rec.ecn_no}</div>
            <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
              {rec.affected_part_sap_code}
              {rec.resulting_part_sap_code ? ` → ${rec.resulting_part_sap_code}` : ''} · 整机{' '}
              {rec.affected_parent_sap_code}
            </div>
            {rec.notes && (
              <div style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
                {rec.notes}
              </div>
            )}
          </div>
        ),
      },
      {
        key: 'wip_action',
        label: '在制 (WIP)',
        width: 112,
        minWidth: 96,
        maxWidth: 152,
        filter: true,
        filterValueGetter: (rec) => WIP_ACTION_LABELS[rec.wip_action],
        render: (rec) => <span className="rd-col-nowrap">{WIP_ACTION_LABELS[rec.wip_action]}</span>,
      },
      {
        key: 'stock_action',
        label: '库存 (Stock)',
        width: 112,
        minWidth: 96,
        maxWidth: 152,
        filter: true,
        filterValueGetter: (rec) => STOCK_ACTION_LABELS[rec.stock_action],
        render: (rec) => <span className="rd-col-nowrap">{STOCK_ACTION_LABELS[rec.stock_action]}</span>,
      },
      {
        key: 'on_order_action',
        label: '在途 (On-Order)',
        width: 124,
        minWidth: 104,
        maxWidth: 164,
        filter: true,
        filterValueGetter: (rec) => ON_ORDER_ACTION_LABELS[rec.on_order_action],
        render: (rec) => (
          <span className="rd-col-nowrap">{ON_ORDER_ACTION_LABELS[rec.on_order_action]}</span>
        ),
      },
      {
        key: 'field_action',
        label: '现场 (Field)',
        width: 124,
        minWidth: 104,
        maxWidth: 164,
        filter: true,
        filterValueGetter: (rec) => FIELD_ACTION_LABELS[rec.field_action],
        render: (rec) => <span className="rd-col-nowrap">{FIELD_ACTION_LABELS[rec.field_action]}</span>,
      },
      {
        key: 'status',
        label: '状态与版本',
        width: 136,
        minWidth: 116,
        maxWidth: 180,
        filter: true,
        filterValueGetter: (rec) =>
          `${DISPOSITION_STATUS_LABELS[rec.status]} v${rec.lock_version} ${rec.updated_by_name}`,
        render: (rec) => (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
            <StatusPill tone={getStatusTone(rec.status)}>
              {DISPOSITION_STATUS_LABELS[rec.status]}
            </StatusPill>
            <span style={{ fontSize: 12, color: ECN_IMPACT_TOKENS.textSecondary }}>
              v{rec.lock_version} · {rec.updated_by_name}
            </span>
          </div>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        width: 156,
        minWidth: 132,
        maxWidth: 200,
        render: (rec) => (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {rec.status === 'draft' && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void onTransitionStatus(rec, 'confirmed')}
                >
                  <CheckCircle2 size={12} />
                  确认
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void onDeleteDisposition(rec)}
                >
                  <Trash2 size={12} />
                  删除
                </Button>
              </>
            )}
            {rec.status === 'confirmed' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void onTransitionStatus(rec, 'executed')}
              >
                标记已执行
              </Button>
            )}
          </div>
        ),
      },
    ],
    [onDeleteDisposition, onTransitionStatus],
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="ecn-disposition-section">
      {/* 4-Quadrant Form */}
      {formOpen && (
        <form
          onSubmit={handleSubmit}
          data-testid="disposition-form"
          style={{ ...CARD_STYLE, padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              {draftForm.id
                ? `编辑四象限处置 #${draftForm.id} (v${draftForm.expected_lock_version ?? 1})`
                : '登记 ECN 四象限库存处置'}
            </span>
            {draftForm.id && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  onDraftFormChange({
                    ...draftForm,
                    id: undefined,
                    expected_lock_version: undefined,
                  })
                }
              >
                切换为新建
              </Button>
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
                onValueChange={(nextValue) =>
                  onDraftFormChange({ ...draftForm, wip_action: nextValue as WipAction })
                }
                style={SELECT_STYLE}
                options={WIP_ACTIONS.map((a) => ({ value: a, label: WIP_ACTION_LABELS[a] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ② 现有库存 (Stock)
              <RdSelect
                data-testid="disp-select-stock"
                value={draftForm.stock_action}
                onValueChange={(nextValue) =>
                  onDraftFormChange({ ...draftForm, stock_action: nextValue as StockAction })
                }
                style={SELECT_STYLE}
                options={STOCK_ACTIONS.map((a) => ({ value: a, label: STOCK_ACTION_LABELS[a] }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ③ 在途采购 (On-Order)
              <RdSelect
                data-testid="disp-select-on-order"
                value={draftForm.on_order_action}
                onValueChange={(nextValue) =>
                  onDraftFormChange({
                    ...draftForm,
                    on_order_action: nextValue as OnOrderAction,
                  })
                }
                style={SELECT_STYLE}
                options={ON_ORDER_ACTIONS.map((a) => ({
                  value: a,
                  label: ON_ORDER_ACTION_LABELS[a],
                }))}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
              ④ 已出货现场 (Field)
              <RdSelect
                data-testid="disp-select-field"
                value={draftForm.field_action}
                onValueChange={(nextValue) =>
                  onDraftFormChange({ ...draftForm, field_action: nextValue as FieldAction })
                }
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
            <Button
              type="submit"
              size="sm"
              data-testid="disp-submit-btn"
              disabled={submitting}
            >
              {submitting ? '保存中...' : draftForm.id ? '保存修改' : '保存四象限处置'}
            </Button>
          </div>
        </form>
      )}

      {/* Dispositions Table */}
      <CollectionView<EcnDispositionRecord>
        label="ECN 四象限库存处置台账"
        items={items}
        getItemId={getDispositionId}
        columns={columns}
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: 'ecn-dispositions' }}
        loading={loading && items.length === 0}
        loadingMessage="正在加载库存处置台账…"
        emptyTitle="暂无四象限库存处置记录。"
        contextBar={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              ECN 四象限库存处置台账（{items.length}）
            </span>
            <input
              aria-label="按 ECN 单号筛选"
              data-testid="disposition-filter-ecn"
              placeholder="按 ECN 编号筛选（如 ECN-2026-0102）"
              value={filterEcnNo}
              onChange={(e) => onFilterEcnNoChange(e.target.value)}
              style={{ ...INPUT_STYLE, width: 220 }}
            />
          </div>
        }
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRefresh}
              disabled={loading}
            >
              {loading ? '刷新中...' : '刷新台账'}
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="disposition-toggle-form-btn"
              onClick={() => setFormOpen((prev) => !prev)}
            >
              <Plus size={14} />
              {formOpen ? '收起处置表单' : '新增/编辑库存处置'}
            </Button>
          </div>
        }
      />
    </div>
  );
};
