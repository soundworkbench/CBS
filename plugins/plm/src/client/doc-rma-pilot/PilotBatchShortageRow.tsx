import React from 'react';
import { Button, Input } from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle } from 'lucide-react';
import type { PilotShortageRecord, PilotShortageSubstituteCandidate } from './docRmaPilotApi';
import { BORDER_SUBTLE, INPUT_STYLE, LABEL_STYLE, SURFACE_MUTED, TEXT_MUTED, TEXT_PRIMARY } from './docRmaPilotStyles';
import {
  isShortageOpen,
  PilotBatchShortageEtaForm,
  PilotBatchShortageUrgeForm,
  ROW_LINE_STYLE,
  SUPPLY_STATUS_LABELS,
  type EtaDraft,
  type UrgeDraft,
} from './PilotBatchShortageForms';

export interface SubstituteState {
  shortageId: number;
  loading: boolean;
  error: string;
  exProofLocked: boolean;
  candidates: PilotShortageSubstituteCandidate[];
  note: string;
}

export interface PilotBatchShortageRowProps {
  row: PilotShortageRecord;
  isVoided: boolean;
  saving: boolean;
  canUpdateEta: boolean;
  canApplySubstitute: boolean;
  canUrge: boolean;
  canToIssue: boolean;
  etaDraft: EtaDraft | null;
  etaConflicted: boolean;
  substituteState: SubstituteState | null;
  urgeDraft: UrgeDraft | null;
  onToggleEta: (row: PilotShortageRecord) => void;
  onEtaChange: (next: EtaDraft) => void;
  onEtaReloadLatest: (row: PilotShortageRecord) => void;
  onEtaSubmit: (event: React.FormEvent) => void;
  onEtaCancel: () => void;
  onToggleSubstitutes: (row: PilotShortageRecord) => void;
  onSubstituteNoteChange: (note: string) => void;
  onApplySubstitute: (row: PilotShortageRecord, candidate: PilotShortageSubstituteCandidate) => void;
  onToggleUrge: (row: PilotShortageRecord) => void;
  onUrgeChange: (next: UrgeDraft) => void;
  onUrgeSubmit: (event: React.FormEvent) => void;
  onUrgeCancel: () => void;
  onToIssue: (row: PilotShortageRecord) => void;
}

export function PilotBatchShortageRow({
  row,
  isVoided,
  saving,
  canUpdateEta,
  canApplySubstitute,
  canUrge,
  canToIssue,
  etaDraft,
  etaConflicted,
  substituteState,
  urgeDraft,
  onToggleEta,
  onEtaChange,
  onEtaReloadLatest,
  onEtaSubmit,
  onEtaCancel,
  onToggleSubstitutes,
  onSubstituteNoteChange,
  onApplySubstitute,
  onToggleUrge,
  onUrgeChange,
  onUrgeSubmit,
  onUrgeCancel,
  onToIssue,
}: PilotBatchShortageRowProps) {
  const open = isShortageOpen(row);
  const editingEta = etaDraft?.shortageId === row.id;
  const viewingSub = substituteState?.shortageId === row.id;
  const urging = urgeDraft?.shortageId === row.id;

  return (
    <div
      data-testid={`pilot-shortage-item-${row.id}`}
      style={{
        border: BORDER_SUBTLE,
        borderRadius: 8,
        padding: 10,
        display: 'grid',
        gap: 6,
        overflowWrap: 'anywhere',
      }}
    >
      <div style={ROW_LINE_STYLE}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}>
            {row.material_sap_code}
          </span>
          {row.is_blocking && (
            <span style={{ fontSize: 12, color: 'var(--destructive)', fontWeight: 600 }}>
              阻塞
            </span>
          )}
          {row.ex_proof_locked && (
            <span style={{ fontSize: 12, color: 'var(--destructive)', fontWeight: 600 }}>
              防爆禁替
            </span>
          )}
        </div>
        <span style={{ fontSize: 12, color: TEXT_MUTED }}>
          {SUPPLY_STATUS_LABELS[row.supply_status] ?? row.supply_status}
        </span>
      </div>

      {(row.material_name || row.material_spec) && (
        <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>
          {row.material_name}
          {row.material_name && row.material_spec ? ' · ' : ''}
          {row.material_spec && <span style={{ color: TEXT_MUTED }}>{row.material_spec}</span>}
        </div>
      )}

      <div style={{ ...ROW_LINE_STYLE, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
        <span>
          需求 <strong>{row.required_qty}</strong> · 缺口{' '}
          <strong style={{ color: row.shortage_qty > 0 && open ? 'var(--destructive)' : TEXT_PRIMARY }}>
            {row.shortage_qty}
          </strong>
        </span>
        <span style={{ color: row.is_overdue ? 'var(--destructive)' : TEXT_MUTED, fontWeight: row.is_overdue ? 600 : 400 }}>
          预计到料：{row.eta_date || '—'}
          {row.is_overdue ? `（逾期${row.days_overdue ? ` ${row.days_overdue} 天` : ''}）` : ''}
        </span>
      </div>

      {row.po_number && (
        <div style={{ fontSize: 12, color: TEXT_MUTED, fontFamily: 'ui-monospace, monospace' }}>
          PO：{row.po_number}
        </div>
      )}

      {row.substitute_sap_code && (
        <div style={{ fontSize: 12, color: TEXT_PRIMARY }}>
          已用替代料：<span style={{ fontFamily: 'ui-monospace, monospace' }}>{row.substitute_sap_code}</span>
          {row.substitute_name ? `（${row.substitute_name}）` : ''}
          {row.substitute_note ? ` · ${row.substitute_note}` : ''}
        </div>
      )}

      {row.follow_up_notes && (
        <div style={{ fontSize: 12, color: TEXT_MUTED, whiteSpace: 'pre-wrap' }}>
          跟进备注：{row.follow_up_notes}
        </div>
      )}

      {row.urge_count > 0 && (
        <div style={{ fontSize: 12, color: TEXT_MUTED }}>
          催办 {row.urge_count} 次
          {row.last_urged_by_name ? ` · 最近由 ${row.last_urged_by_name}` : ''}
          {row.last_urge_note ? `：${row.last_urge_note}` : ''}
        </div>
      )}

      {row.linked_issue_id != null && (
        <div style={{ fontSize: 12, color: 'var(--primary)', fontWeight: 500 }}>
          已关联试制问题 #{row.linked_issue_id}
        </div>
      )}

      {!isVoided && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 2 }}>
          {canUpdateEta && row.supply_status !== 'substituted' && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => onToggleEta(row)}
            >
              {editingEta ? '收起更新' : '更新到料'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => onToggleSubstitutes(row)}
          >
            {viewingSub ? '收起替代料' : '查替代料'}
          </Button>
          {canUrge && open && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => onToggleUrge(row)}
            >
              {urging ? '收起催办' : '催办'}
            </Button>
          )}
          {canToIssue && row.linked_issue_id == null && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => onToIssue(row)}
            >
              转试制问题
            </Button>
          )}
        </div>
      )}

      {canUpdateEta && editingEta && etaDraft && (
        <PilotBatchShortageEtaForm
          shortageId={row.id}
          draft={etaDraft}
          conflicted={etaConflicted}
          saving={saving}
          onChange={onEtaChange}
          onReloadLatest={() => onEtaReloadLatest(row)}
          onSubmit={onEtaSubmit}
          onCancel={onEtaCancel}
        />
      )}

      {viewingSub && substituteState && (
        <div
          data-testid={`pilot-shortage-substitutes-${row.id}`}
          style={{ display: 'grid', gap: 8, borderTop: BORDER_SUBTLE, paddingTop: 8 }}
        >
          {substituteState.loading && (
            <span style={{ fontSize: 12, color: TEXT_MUTED }}>正在查询已批准替代料…</span>
          )}
          {substituteState.error && (
            <div role="alert" style={{ fontSize: 12, color: 'var(--destructive)' }}>
              {substituteState.error}
            </div>
          )}
          {!substituteState.loading && !substituteState.error && substituteState.exProofLocked && (
            <div
              role="alert"
              data-testid={`pilot-shortage-ex-lock-${row.id}`}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 6,
                padding: 8,
                borderRadius: 6,
                backgroundColor: SURFACE_MUTED,
                color: 'var(--destructive)',
                fontSize: 12,
                fontWeight: 500,
              }}
            >
              <AlertTriangle size={14} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>命中防爆禁替锁，禁止在试制现场直接选用替代料，请改走工程变更流程。</span>
            </div>
          )}
          {!substituteState.loading && !substituteState.error && !substituteState.exProofLocked && (
            <>
              {substituteState.candidates.length === 0 ? (
                <span style={{ fontSize: 12, color: TEXT_MUTED }}>暂无已批准的候选替代料</span>
              ) : (
                <>
                  {canApplySubstitute && open && (
                    <label style={LABEL_STYLE}>
                      替代说明
                      <Input
                        aria-label="替代料使用说明"
                        style={INPUT_STYLE}
                        placeholder="选填，记录试制替代救火说明"
                        value={substituteState.note}
                        onChange={(e) => onSubstituteNoteChange(e.target.value)}
                      />
                    </label>
                  )}
                  {substituteState.candidates.map((cand) => (
                    <div
                      key={`${cand.source}-${cand.substitute_sap_code}-${cand.substitute_name}`}
                      style={{
                        ...ROW_LINE_STYLE,
                        border: BORDER_SUBTLE,
                        borderRadius: 6,
                        padding: '6px 8px',
                        fontSize: 12,
                      }}
                    >
                      <div>
                        <span style={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}>
                          {cand.substitute_sap_code}
                        </span>
                        {cand.substitute_name ? ` · ${cand.substitute_name}` : ''}
                        <span style={{ color: TEXT_MUTED, marginLeft: 6 }}>
                          {cand.source === 'bom' ? 'BOM 替代' : 'AVL 备选'}
                        </span>
                      </div>
                      {canApplySubstitute && open && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={saving}
                          onClick={() => onApplySubstitute(row, cand)}
                        >
                          选用替代救火
                        </Button>
                      )}
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}

      {canUrge && urging && urgeDraft && (
        <PilotBatchShortageUrgeForm
          shortageId={row.id}
          draft={urgeDraft}
          saving={saving}
          onChange={onUrgeChange}
          onSubmit={onUrgeSubmit}
          onCancel={onUrgeCancel}
        />
      )}
    </div>
  );
}
