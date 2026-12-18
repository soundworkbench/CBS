import { formatProjectDisplayName } from '../ui/formatFileSize';
import React from 'react';
import { FileSpreadsheet, Lock, Plus } from 'lucide-react';
import {
  DRAFT_BOM_STATUS_LABELS,
  type DraftBomDetailResponse,
  type DraftBomStatus,
  type DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import {
  DRAFT_EBOM_TOKENS,
  INPUT_STYLE,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
} from './styles';

const STATUS_DOT_COLOR: Record<DraftBomStatus, string> = {
  draft: DRAFT_EBOM_TOKENS.info,
  frozen: DRAFT_EBOM_TOKENS.amber,
  promoted_to_sap: DRAFT_EBOM_TOKENS.success,
};

export interface DraftEbomHeaderBarProps {
  detail: DraftBomDetailResponse;
  isFrozen: boolean;
  busy: boolean;
  showFreezeBar: boolean;
  freezeNote: string;
  pendingDeleteRow: DraftBomTreeNode | null;
  onToggleAddRow: () => void;
  onOpenCsvModal: () => void;
  onToggleFreezeBar: () => void;
  onChangeFreezeNote: (value: string) => void;
  onConfirmFreeze: () => void;
  onCancelPendingDelete: () => void;
  onConfirmCascadeDelete: (row: DraftBomTreeNode) => void;
}

export function DraftEbomHeaderBar({
  detail,
  isFrozen,
  busy,
  showFreezeBar,
  freezeNote,
  pendingDeleteRow,
  onToggleAddRow,
  onOpenCsvModal,
  onToggleFreezeBar,
  onChangeFreezeNote,
  onConfirmFreeze,
  onCancelPendingDelete,
  onConfirmCascadeDelete,
}: DraftEbomHeaderBarProps) {
  return (
    <>
      <div
        style={{
          padding: '14px 16px',
          borderBottom: NEUTRAL_BORDER,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 16, fontWeight: 600 }}>{detail.bom.productName}</span>
            <span
              style={{
                fontFamily: 'monospace',
                fontSize: 12,
                padding: '2px 8px',
                border: NEUTRAL_BORDER,
                borderRadius: 6,
                background: DRAFT_EBOM_TOKENS.surfaceMuted,
              }}
            >
              {detail.bom.draftCode} · {detail.bom.version}
            </span>
            <span
              data-bom-status={detail.bom.status}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '2px 9px',
                border: NEUTRAL_BORDER,
                borderRadius: 999,
                fontSize: 12,
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  background: STATUS_DOT_COLOR[detail.bom.status],
                }}
              />
              {DRAFT_BOM_STATUS_LABELS[detail.bom.status]}
            </span>
          </div>
          <div style={{ marginTop: 4, fontSize: 12, color: DRAFT_EBOM_TOKENS.textSecondary }}>
            项目：{formatProjectDisplayName(detail.bom.projectId)} · 规划型号：{detail.bom.planningModelCode || '-'} · 负责人：{detail.bom.ownerName}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-action="add-root-row"
            style={SECONDARY_BTN_STYLE}
            disabled={isFrozen || busy}
            onClick={onToggleAddRow}
          >
            <Plus size={14} />
            <span>新增物料行</span>
          </button>
          <button
            type="button"
            data-action="open-csv-import"
            style={SECONDARY_BTN_STYLE}
            disabled={isFrozen || busy}
            onClick={onOpenCsvModal}
          >
            <FileSpreadsheet size={14} />
            <span>导入 CAD/ECAD CSV 落库</span>
          </button>
          <button
            type="button"
            data-action="freeze-baseline"
            style={SECONDARY_BTN_STYLE}
            disabled={isFrozen || busy}
            onClick={onToggleFreezeBar}
          >
            <Lock size={14} />
            <span>{isFrozen ? '已冻结只读' : '冻结阶段基线'}</span>
          </button>
        </div>
      </div>

      {showFreezeBar && !isFrozen ? (
        <div
          data-freeze-confirm-bar="true"
          style={{
            padding: '10px 16px',
            borderBottom: NEUTRAL_BORDER,
            background: DRAFT_EBOM_TOKENS.surfaceMuted,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <input
            aria-label="冻结基线说明"
            placeholder="输入阶段冻结说明（冻结后将生成不可变快照并进入只读保护）"
            value={freezeNote}
            onChange={(e) => onChangeFreezeNote(e.target.value)}
            style={{ ...INPUT_STYLE, flex: 1, minWidth: 240 }}
          />
          <button type="button" style={SECONDARY_BTN_STYLE} onClick={onToggleFreezeBar}>
            取消
          </button>
          <button
            type="button"
            data-action="confirm-freeze"
            style={PRIMARY_BTN_STYLE}
            disabled={busy}
            onClick={onConfirmFreeze}
          >
            确认冻结基线
          </button>
        </div>
      ) : null}

      {isFrozen ? (
        <div
          data-frozen-banner="true"
          style={{
            padding: '9px 16px',
            borderBottom: NEUTRAL_BORDER,
            background: DRAFT_EBOM_TOKENS.surfaceMuted,
            color: DRAFT_EBOM_TOKENS.textSecondary,
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Lock size={13} color={DRAFT_EBOM_TOKENS.amber} />
          <span>
            该草稿 BOM 已于 {detail.bom.frozenAt || '-'} 由 {detail.bom.frozenByName || '-'} 冻结为只读基线快照
            {detail.bom.frozenNote ? `（${detail.bom.frozenNote}）` : ''}。
          </span>
        </div>
      ) : null}

      <div
        style={{
          padding: '10px 16px',
          borderBottom: NEUTRAL_BORDER,
          display: 'flex',
          gap: 16,
          flexWrap: 'wrap',
          fontSize: 12,
          color: DRAFT_EBOM_TOKENS.textSecondary,
        }}
      >
        <span>
          总物料行：<strong style={{ color: DRAFT_EBOM_TOKENS.textPrimary }}>{detail.summary.totalRows}</strong>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span
            aria-hidden="true"
            style={{ width: 6, height: 6, borderRadius: 999, background: DRAFT_EBOM_TOKENS.amber }}
          />
          未建 SAP 料号：<strong style={{ color: DRAFT_EBOM_TOKENS.textPrimary }}>{detail.summary.newPartCount}</strong>
        </span>
        <span>
          位号告警：
          <strong
            style={{
              color:
                detail.summary.refDesWarningCount > 0
                  ? DRAFT_EBOM_TOKENS.amber
                  : DRAFT_EBOM_TOKENS.textPrimary,
            }}
          >
            {detail.summary.refDesWarningCount}
          </strong>
        </span>
        <span>
          负用量副产品：<strong style={{ color: DRAFT_EBOM_TOKENS.textPrimary }}>{detail.summary.byProductCount}</strong>
        </span>
      </div>

      {pendingDeleteRow && !isFrozen ? (
        <div
          data-cascade-delete-confirm="true"
          style={{
            padding: '10px 16px',
            borderBottom: NEUTRAL_BORDER,
            background: DRAFT_EBOM_TOKENS.dangerBg,
            color: DRAFT_EBOM_TOKENS.danger,
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span>
            行 {pendingDeleteRow.itemNo}（{pendingDeleteRow.partName}）包含 {pendingDeleteRow.children.length} 条直接子项，确认级联删除整棵子树？
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" style={SECONDARY_BTN_STYLE} onClick={onCancelPendingDelete}>
              取消
            </button>
            <button
              type="button"
              data-action="confirm-cascade-delete"
              style={PRIMARY_BTN_STYLE}
              disabled={busy}
              onClick={() => onConfirmCascadeDelete(pendingDeleteRow)}
            >
              确认级联删除
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
