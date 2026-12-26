import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { AlertTriangle, Plus } from 'lucide-react';
import type { PilotBatchRecord } from '../../shared/doc-rma-pilot/index';
import type { PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import type {
  DocRmaPilotApiClient,
  PilotShortageEditableSupplyStatus,
  PilotShortageRecord,
  PilotShortageSubstituteCandidate,
  PilotShortageSupplyStatus,
} from './docRmaPilotApi';
import { BORDER_SUBTLE, INPUT_STYLE, LABEL_STYLE, SURFACE_MUTED, TEXT_MUTED, TEXT_PRIMARY } from './docRmaPilotStyles';

export type PilotShortageApi = Pick<
  DocRmaPilotApiClient,
  | 'listPilotShortages'
  | 'upsertPilotShortage'
  | 'listPilotShortageSubstitutes'
  | 'applyPilotShortageSubstitute'
  | 'urgePilotShortage'
  | 'convertPilotShortageToIssue'
>;

export interface PilotBatchShortagesSectionProps {
  batch: PilotBatchRecord;
  api: PilotShortageApi;
  access: PilotFieldPermissions | null;
  onLockVersionChange?: (lockVersion: number) => void;
  onRefresh: () => Promise<void>;
  onIssueCreated?: () => void;
}

const SUPPLY_STATUS_LABELS: Record<PilotShortageSupplyStatus, string> = {
  pending_po: '待下单',
  in_transit: '采购在途',
  iqc_pending: 'IQC待检',
  arrived: '已到库',
  substituted: '已用替代料',
};

const EDITABLE_SUPPLY_STATUS_OPTIONS: Array<{ value: PilotShortageEditableSupplyStatus; label: string }> = [
  { value: 'pending_po', label: '待下单' },
  { value: 'in_transit', label: '采购在途' },
  { value: 'iqc_pending', label: 'IQC待检' },
  { value: 'arrived', label: '已到库' },
];

interface RegisterDraft {
  materialSapCode: string;
  materialName: string;
  materialSpec: string;
  requiredQty: string;
  shortageQty: string;
  isBlocking: boolean;
  notes: string;
}

const EMPTY_REGISTER_DRAFT: RegisterDraft = {
  materialSapCode: '',
  materialName: '',
  materialSpec: '',
  requiredQty: '',
  shortageQty: '',
  isBlocking: false,
  notes: '',
};

interface EtaDraft {
  shortageId: number;
  poNumber: string;
  etaDate: string;
  supplyStatus: PilotShortageEditableSupplyStatus;
  followUpNotes: string;
}

interface SubstituteState {
  shortageId: number;
  loading: boolean;
  error: string;
  exProofLocked: boolean;
  candidates: PilotShortageSubstituteCandidate[];
  note: string;
}

interface UrgeDraft {
  shortageId: number;
  note: string;
}

const ROW_LINE_STYLE: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 6,
};

function isShortageOpen(row: PilotShortageRecord): boolean {
  return row.shortage_qty > 0 && row.supply_status !== 'arrived' && row.supply_status !== 'substituted';
}

export function PilotBatchShortagesSection({
  batch,
  api,
  access,
  onLockVersionChange,
  onRefresh,
  onIssueCreated,
}: PilotBatchShortagesSectionProps) {
  const isVoided = !!batch.voided_at;
  const canRegister = !isVoided && !!access?.register_shortage;
  const canUpdateEta = !isVoided && !!access?.update_shortage_eta;
  const canApplySubstitute = !isVoided && !!access?.apply_shortage_substitute;
  const canUrge = !isVoided && !!access?.urge_shortage;
  const canToIssue = !isVoided && !!access?.manage_issues;

  const [rows, setRows] = useState<PilotShortageRecord[] | null>(null);
  const [lockVersion, setLockVersion] = useState<number>(batch.lock_version);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const [showRegister, setShowRegister] = useState(false);
  const [registerDraft, setRegisterDraft] = useState<RegisterDraft>(EMPTY_REGISTER_DRAFT);
  const [etaDraft, setEtaDraft] = useState<EtaDraft | null>(null);
  const [substituteState, setSubstituteState] = useState<SubstituteState | null>(null);
  const [urgeDraft, setUrgeDraft] = useState<UrgeDraft | null>(null);

  useEffect(() => {
    setLockVersion(batch.lock_version);
  }, [batch.lock_version]);

  useEffect(() => {
    let active = true;
    setError('');
    api.listPilotShortages(batch.id).then(
      (res) => {
        if (!active) return;
        setRows(res.rows);
        setLockVersion(res.lock_version);
      },
      (err) => {
        if (active) setError(errorText(err, '加载物料齐套与缺料明细失败'));
      },
    );
    return () => {
      active = false;
    };
  }, [api, batch.id, reloadTick]);

  const summary = useMemo(() => {
    if (!rows) {
      return {
        openCount: batch.shortage_count ?? 0,
        blockingCount: batch.blocking_shortage_count ?? 0,
        overdueCount: batch.overdue_shortage_count ?? 0,
        latestEta: batch.latest_eta_date ?? null,
        kitableQty: typeof batch.kitable_qty === 'number' ? batch.kitable_qty : batch.planned_qty,
      };
    }
    const openRows = rows.filter(isShortageOpen);
    let latestEta: string | null = null;
    let kitableQty = isVoided ? 0 : batch.planned_qty;
    for (const item of openRows) {
      if (item.eta_date && (!latestEta || item.eta_date > latestEta)) {
        latestEta = item.eta_date;
      }
      if (!isVoided && item.required_qty > 0) {
        const covered = Math.floor(((item.required_qty - item.shortage_qty) * batch.planned_qty) / item.required_qty);
        if (covered < kitableQty) kitableQty = Math.max(0, covered);
      }
    }
    return {
      openCount: openRows.length,
      blockingCount: openRows.filter((item) => item.is_blocking).length,
      overdueCount: openRows.filter((item) => item.is_overdue).length,
      latestEta,
      kitableQty,
    };
  }, [rows, batch, isVoided]);

  const syncAfterMutation = useCallback(
    async (nextLockVersion: number) => {
      setLockVersion(nextLockVersion);
      onLockVersionChange?.(nextLockVersion);
      setReloadTick((n) => n + 1);
      await onRefresh();
    },
    [onLockVersionChange, onRefresh],
  );

  const handleRegisterSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canRegister || saving) return;
    const sapCode = registerDraft.materialSapCode.trim();
    const requiredQty = Number(registerDraft.requiredQty);
    const shortageQty = Number(registerDraft.shortageQty);
    if (!sapCode) {
      setError('请填写物料 SAP 料号');
      return;
    }
    if (!Number.isInteger(requiredQty) || requiredQty < 1) {
      setError('需求数量必须为大于等于 1 的整数');
      return;
    }
    if (!Number.isInteger(shortageQty) || shortageQty < 0 || shortageQty > requiredQty) {
      setError('缺口数量必须为 0 到需求数量之间的整数');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const notes = registerDraft.notes.trim();
      const result = await api.upsertPilotShortage({
        pilot_batch_id: batch.id,
        expected_lock_version: lockVersion,
        material_sap_code: sapCode,
        material_name: registerDraft.materialName.trim(),
        material_spec: registerDraft.materialSpec.trim(),
        required_qty: requiredQty,
        shortage_qty: shortageQty,
        is_blocking: registerDraft.isBlocking,
        ...(canUpdateEta && notes ? { follow_up_notes: notes } : {}),
      });
      setShowRegister(false);
      setRegisterDraft(EMPTY_REGISTER_DRAFT);
      await syncAfterMutation(result.lock_version);
    } catch (err) {
      setError(errorText(err, '登记缺料失败'));
      if ((err as { status?: number })?.status === 409) {
        setReloadTick((n) => n + 1);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const openEtaForm = (row: PilotShortageRecord) => {
    setError('');
    setSubstituteState(null);
    setUrgeDraft(null);
    setEtaDraft({
      shortageId: row.id,
      poNumber: row.po_number ?? '',
      etaDate: row.eta_date ?? '',
      supplyStatus: row.supply_status === 'substituted' ? 'pending_po' : row.supply_status,
      followUpNotes: row.follow_up_notes ?? '',
    });
  };

  const handleEtaSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canUpdateEta || !etaDraft || saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await api.upsertPilotShortage({
        pilot_batch_id: batch.id,
        id: etaDraft.shortageId,
        expected_lock_version: lockVersion,
        po_number: etaDraft.poNumber.trim(),
        eta_date: etaDraft.etaDate.trim() ? etaDraft.etaDate.trim() : null,
        supply_status: etaDraft.supplyStatus,
        follow_up_notes: etaDraft.followUpNotes.trim(),
      });
      setEtaDraft(null);
      await syncAfterMutation(result.lock_version);
    } catch (err) {
      setError(errorText(err, '更新到料进度失败'));
      if ((err as { status?: number })?.status === 409) {
        setReloadTick((n) => n + 1);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const openSubstitutes = async (row: PilotShortageRecord) => {
    if (substituteState?.shortageId === row.id) {
      setSubstituteState(null);
      return;
    }
    setError('');
    setEtaDraft(null);
    setUrgeDraft(null);
    setSubstituteState({
      shortageId: row.id,
      loading: true,
      error: '',
      exProofLocked: !!row.ex_proof_locked,
      candidates: [],
      note: '',
    });
    try {
      const res = await api.listPilotShortageSubstitutes({
        pilot_batch_id: batch.id,
        id: row.id,
      });
      setLockVersion(res.lock_version);
      setSubstituteState({
        shortageId: row.id,
        loading: false,
        error: '',
        exProofLocked: res.ex_proof_locked,
        candidates: res.rows,
        note: '',
      });
    } catch (err) {
      setSubstituteState((prev) =>
        prev && prev.shortageId === row.id
          ? { ...prev, loading: false, error: errorText(err, '查询替代料失败') }
          : prev,
      );
    }
  };

  const handleApplySubstitute = async (
    row: PilotShortageRecord,
    candidate: PilotShortageSubstituteCandidate,
  ) => {
    if (!canApplySubstitute || saving || substituteState?.exProofLocked) return;
    setSaving(true);
    setError('');
    try {
      const result = await api.applyPilotShortageSubstitute({
        pilot_batch_id: batch.id,
        id: row.id,
        expected_lock_version: lockVersion,
        substitute_sap_code: candidate.substitute_sap_code,
        substitute_name: candidate.substitute_name,
        substitute_note: substituteState?.note.trim() ?? '',
      });
      setSubstituteState(null);
      await syncAfterMutation(result.lock_version);
    } catch (err) {
      setError(errorText(err, '选用替代料失败'));
      if ((err as { status?: number })?.status === 409) {
        setReloadTick((n) => n + 1);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUrgeSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canUrge || !urgeDraft || saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await api.urgePilotShortage({
        pilot_batch_id: batch.id,
        id: urgeDraft.shortageId,
        expected_lock_version: lockVersion,
        note: urgeDraft.note.trim(),
      });
      setUrgeDraft(null);
      await syncAfterMutation(result.lock_version);
    } catch (err) {
      setError(errorText(err, '提交催办失败'));
      if ((err as { status?: number })?.status === 409) {
        setReloadTick((n) => n + 1);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToIssue = async (row: PilotShortageRecord) => {
    if (!canToIssue || saving || row.linked_issue_id != null) return;
    setSaving(true);
    setError('');
    try {
      const result = await api.convertPilotShortageToIssue({
        pilot_batch_id: batch.id,
        id: row.id,
        expected_lock_version: lockVersion,
      });
      onIssueCreated?.();
      await syncAfterMutation(result.lock_version);
    } catch (err) {
      setError(errorText(err, '转为试制问题失败'));
      if ((err as { status?: number })?.status === 409) {
        setReloadTick((n) => n + 1);
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const kitablePct = batch.planned_qty > 0
    ? Math.min(100, Math.max(0, (summary.kitableQty / batch.planned_qty) * 100))
    : 0;

  return (
    <section
      aria-label="物料齐套与缺料"
      data-testid="pilot-shortages-section"
      style={{ marginTop: 16, display: 'grid', gap: 10, fontSize: 13 }}
    >
      <div style={ROW_LINE_STYLE}>
        <strong>物料齐套与缺料</strong>
        {canRegister && rows && (
          <Button
            type="button"
            size="sm"
            aria-expanded={showRegister}
            disabled={saving}
            onClick={() => {
              setShowRegister((prev) => !prev);
              setError('');
            }}
          >
            <Plus size={13} aria-hidden="true" />
            {showRegister ? '收起登记' : '+ 登记缺料'}
          </Button>
        )}
      </div>

      <div
        data-testid="pilot-shortage-summary-bar"
        style={{ backgroundColor: SURFACE_MUTED, padding: 10, borderRadius: 8, display: 'grid', gap: 6 }}
      >
        <div style={{ ...ROW_LINE_STYLE, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
          <span>
            缺料 <strong>{summary.openCount}</strong> 项 · 阻塞{' '}
            <strong style={{ color: summary.blockingCount > 0 ? 'var(--destructive)' : TEXT_PRIMARY }}>
              {summary.blockingCount}
            </strong>{' '}
            项 · 逾期{' '}
            <strong style={{ color: summary.overdueCount > 0 ? 'var(--destructive)' : TEXT_PRIMARY }}>
              {summary.overdueCount}
            </strong>{' '}
            项 · 最晚预计齐套日 <strong>{summary.latestEta || '—'}</strong>
          </span>
        </div>
        <div style={{ ...ROW_LINE_STYLE, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
          <span style={{ color: TEXT_MUTED }}>
            可齐套 {summary.kitableQty}/{batch.planned_qty} 台
          </span>
          <span style={{ color: TEXT_MUTED }}>{kitablePct.toFixed(0)}%</span>
        </div>
        <div style={{ height: 5, borderRadius: 8, overflow: 'hidden', backgroundColor: 'var(--border)' }}>
          <div
            style={{
              height: '100%',
              width: `${kitablePct}%`,
              backgroundColor: summary.blockingCount > 0 ? 'var(--destructive)' : 'var(--primary)',
            }}
          />
        </div>
      </div>

      {error && (
        <div role="alert" data-testid="pilot-shortage-error" style={{ color: 'var(--destructive)', fontSize: 12 }}>
          {error}
        </div>
      )}

      {!rows &&
        (error ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setReloadTick((n) => n + 1)}>
            重新加载
          </Button>
        ) : (
          <span style={{ color: TEXT_MUTED, fontSize: 12 }}>正在加载缺料明细…</span>
        ))}

      {canRegister && showRegister && (
        <form
          data-testid="pilot-shortage-register-form"
          onSubmit={(e) => void handleRegisterSubmit(e)}
          style={{ display: 'grid', gap: 8, border: BORDER_SUBTLE, padding: 10, borderRadius: 8 }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <label style={LABEL_STYLE}>
              SAP 料号 *
              <Input
                aria-label="缺料 SAP 料号"
                required
                style={INPUT_STYLE}
                value={registerDraft.materialSapCode}
                onChange={(e) => setRegisterDraft({ ...registerDraft, materialSapCode: e.target.value })}
              />
            </label>
            <label style={LABEL_STYLE}>
              物料名称
              <Input
                aria-label="缺料物料名称"
                style={INPUT_STYLE}
                value={registerDraft.materialName}
                onChange={(e) => setRegisterDraft({ ...registerDraft, materialName: e.target.value })}
              />
            </label>
          </div>
          <label style={LABEL_STYLE}>
            规格型号
            <Input
              aria-label="缺料规格型号"
              style={INPUT_STYLE}
              value={registerDraft.materialSpec}
              onChange={(e) => setRegisterDraft({ ...registerDraft, materialSpec: e.target.value })}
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
                value={registerDraft.requiredQty}
                onChange={(e) => setRegisterDraft({ ...registerDraft, requiredQty: e.target.value })}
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
                value={registerDraft.shortageQty}
                onChange={(e) => setRegisterDraft({ ...registerDraft, shortageQty: e.target.value })}
              />
            </label>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <Checkbox
              aria-label="是否阻塞试制"
              checked={registerDraft.isBlocking}
              onCheckedChange={(checked) => setRegisterDraft({ ...registerDraft, isBlocking: checked === true })}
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
                value={registerDraft.notes}
                onChange={(e) => setRegisterDraft({ ...registerDraft, notes: e.target.value })}
              />
            </label>
          )}
          <div style={{ ...ROW_LINE_STYLE, justifyContent: 'flex-end' }}>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setShowRegister(false);
                setError('');
              }}
            >
              取消
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              保存缺料
            </Button>
          </div>
        </form>
      )}

      {rows?.length === 0 && !showRegister && (
        <span style={{ color: TEXT_MUTED, fontSize: 12 }}>当前批次暂无缺料记录，物料已齐套</span>
      )}

      {rows?.map((row) => {
        const open = isShortageOpen(row);
        const editingEta = etaDraft?.shortageId === row.id;
        const viewingSub = substituteState?.shortageId === row.id;
        const urging = urgeDraft?.shortageId === row.id;

        return (
          <div
            key={row.id}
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
                    onClick={() => (editingEta ? setEtaDraft(null) : openEtaForm(row))}
                  >
                    {editingEta ? '收起更新' : '更新到料'}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => void openSubstitutes(row)}
                >
                  {viewingSub ? '收起替代料' : '查替代料'}
                </Button>
                {canUrge && open && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setEtaDraft(null);
                      setSubstituteState(null);
                      setUrgeDraft(urging ? null : { shortageId: row.id, note: '' });
                    }}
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
                    onClick={() => void handleToIssue(row)}
                  >
                    转试制问题
                  </Button>
                )}
              </div>
            )}

            {canUpdateEta && editingEta && etaDraft && (
              <form
                data-testid={`pilot-shortage-eta-form-${row.id}`}
                onSubmit={(e) => void handleEtaSubmit(e)}
                style={{ display: 'grid', gap: 8, borderTop: BORDER_SUBTLE, paddingTop: 8 }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                  <label style={LABEL_STYLE}>
                    PO 号
                    <Input
                      aria-label="采购 PO 号"
                      style={INPUT_STYLE}
                      value={etaDraft.poNumber}
                      onChange={(e) => setEtaDraft({ ...etaDraft, poNumber: e.target.value })}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    预计到料日
                    <Input
                      type="date"
                      aria-label="预计到料日"
                      style={INPUT_STYLE}
                      value={etaDraft.etaDate}
                      onChange={(e) => setEtaDraft({ ...etaDraft, etaDate: e.target.value })}
                    />
                  </label>
                </div>
                <label style={LABEL_STYLE}>
                  到料进度
                  <RdSelect
                    aria-label="到料进度"
                    value={etaDraft.supplyStatus}
                    onValueChange={(value) =>
                      setEtaDraft({ ...etaDraft, supplyStatus: value as PilotShortageEditableSupplyStatus })
                    }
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
                    value={etaDraft.followUpNotes}
                    onChange={(e) => setEtaDraft({ ...etaDraft, followUpNotes: e.target.value })}
                  />
                </label>
                <div style={{ ...ROW_LINE_STYLE, justifyContent: 'flex-end' }}>
                  <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setEtaDraft(null)}>
                    取消
                  </Button>
                  <Button type="submit" size="sm" disabled={saving}>
                    保存进度
                  </Button>
                </div>
              </form>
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
                              onChange={(e) =>
                                setSubstituteState((prev) => (prev ? { ...prev, note: e.target.value } : prev))
                              }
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
                                onClick={() => void handleApplySubstitute(row, cand)}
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
              <form
                data-testid={`pilot-shortage-urge-form-${row.id}`}
                onSubmit={(e) => void handleUrgeSubmit(e)}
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
                    value={urgeDraft.note}
                    onChange={(e) => setUrgeDraft({ ...urgeDraft, note: e.target.value })}
                  />
                </label>
                <div style={{ ...ROW_LINE_STYLE, justifyContent: 'flex-end' }}>
                  <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => setUrgeDraft(null)}>
                    取消
                  </Button>
                  <Button type="submit" size="sm" disabled={saving}>
                    提交催办
                  </Button>
                </div>
              </form>
            )}
          </div>
        );
      })}
    </section>
  );
}
