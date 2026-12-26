import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { Plus } from 'lucide-react';
import type { PilotBatchRecord } from '../../shared/doc-rma-pilot/index';
import type { PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import { errorText } from '../api/feedback';
import type {
  DocRmaPilotApiClient,
  PilotShortageRecord,
  PilotShortageSubstituteCandidate,
} from './docRmaPilotApi';
import { SURFACE_MUTED, TEXT_MUTED, TEXT_PRIMARY } from './docRmaPilotStyles';
import {
  EMPTY_REGISTER_DRAFT,
  isShortageOpen,
  PilotBatchShortageRegisterForm,
  ROW_LINE_STYLE,
  type EtaDraft,
  type RegisterDraft,
  type UrgeDraft,
} from './PilotBatchShortageForms';
import { PilotBatchShortageRow, type SubstituteState } from './PilotBatchShortageRow';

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

  const [snapshot, setSnapshot] = useState<{
    rows: PilotShortageRecord[];
    lockVersion: number;
  } | null>(null);
  const rows = snapshot?.rows ?? null;
  const lockVersion = snapshot?.lockVersion ?? batch.lock_version;
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [showRegister, setShowRegister] = useState(false);
  const [registerDraft, setRegisterDraft] = useState<RegisterDraft>(EMPTY_REGISTER_DRAFT);
  const [etaDraft, setEtaDraft] = useState<EtaDraft | null>(null);
  const [substituteState, setSubstituteState] = useState<SubstituteState | null>(null);
  const [urgeDraft, setUrgeDraft] = useState<UrgeDraft | null>(null);

  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadShortages = useCallback(
    async (options?: { preserveError?: boolean }) => {
      const seq = ++loadSeqRef.current;
      if (!options?.preserveError) {
        setError('');
      }
      try {
        const res = await api.listPilotShortages(batch.id);
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setSnapshot({ rows: res.rows, lockVersion: res.lock_version });
      } catch (err) {
        if (!mountedRef.current || seq !== loadSeqRef.current) return;
        setError(errorText(err, '加载物料齐套与缺料明细失败'));
      }
    },
    [api, batch.id],
  );

  useEffect(() => {
    void loadShortages({ preserveError: false });
  }, [loadShortages]);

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
      onLockVersionChange?.(nextLockVersion);
      await Promise.all([loadShortages({ preserveError: false }), onRefresh()]);
    },
    [loadShortages, onLockVersionChange, onRefresh],
  );

  const reloadAfterConflict = useCallback(async () => {
    await Promise.all([loadShortages({ preserveError: true }), onRefresh()]);
  }, [loadShortages, onRefresh]);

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
        await reloadAfterConflict();
      }
    } finally {
      setSaving(false);
    }
  };

  const openEtaForm = (row: PilotShortageRecord) => {
    setError('');
    setSubstituteState(null);
    setUrgeDraft(null);
    if (row.supply_status === 'substituted') {
      setEtaDraft(null);
      return;
    }
    setEtaDraft({
      shortageId: row.id,
      baseLockVersion: lockVersion,
      poNumber: row.po_number ?? '',
      etaDate: row.eta_date ?? '',
      supplyStatus: row.supply_status,
      followUpNotes: row.follow_up_notes ?? '',
      conflicted: false,
    });
  };

  const handleEtaSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canUpdateEta || !etaDraft || saving) return;
    if (etaDraft.conflicted || etaDraft.baseLockVersion !== lockVersion) {
      setEtaDraft((prev) => (prev ? { ...prev, conflicted: true } : prev));
      setError('该缺料记录已被他人更新，请先加载最新数据核对后再保存。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await api.upsertPilotShortage({
        pilot_batch_id: batch.id,
        id: etaDraft.shortageId,
        expected_lock_version: etaDraft.baseLockVersion,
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
        setEtaDraft((prev) => (prev ? { ...prev, conflicted: true } : prev));
        await reloadAfterConflict();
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
        await reloadAfterConflict();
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
        await reloadAfterConflict();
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
        await reloadAfterConflict();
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
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void loadShortages({ preserveError: false })}
          >
            重新加载
          </Button>
        ) : (
          <span style={{ color: TEXT_MUTED, fontSize: 12 }}>正在加载缺料明细…</span>
        ))}

      {canRegister && showRegister && (
        <PilotBatchShortageRegisterForm
          draft={registerDraft}
          canUpdateEta={canUpdateEta}
          saving={saving}
          onChange={setRegisterDraft}
          onSubmit={(e) => void handleRegisterSubmit(e)}
          onCancel={() => {
            setShowRegister(false);
            setError('');
          }}
        />
      )}

      {rows?.length === 0 && !showRegister && (
        <span style={{ color: TEXT_MUTED, fontSize: 12 }}>当前批次暂无缺料记录，物料已齐套</span>
      )}

      {rows?.map((row) => (
        <PilotBatchShortageRow
          key={row.id}
          row={row}
          isVoided={isVoided}
          saving={saving}
          canUpdateEta={canUpdateEta}
          canApplySubstitute={canApplySubstitute}
          canUrge={canUrge}
          canToIssue={canToIssue}
          etaDraft={etaDraft}
          etaConflicted={
            etaDraft?.shortageId === row.id &&
            (Boolean(etaDraft.conflicted) || etaDraft.baseLockVersion !== lockVersion)
          }
          substituteState={substituteState}
          urgeDraft={urgeDraft}
          onToggleEta={(item) => (etaDraft?.shortageId === item.id ? setEtaDraft(null) : openEtaForm(item))}
          onEtaChange={setEtaDraft}
          onEtaReloadLatest={(item) => openEtaForm(item)}
          onEtaSubmit={(e) => void handleEtaSubmit(e)}
          onEtaCancel={() => setEtaDraft(null)}
          onToggleSubstitutes={(item) => void openSubstitutes(item)}
          onSubstituteNoteChange={(note) =>
            setSubstituteState((prev) => (prev ? { ...prev, note } : prev))
          }
          onApplySubstitute={(item, cand) => void handleApplySubstitute(item, cand)}
          onToggleUrge={(item) => {
            setEtaDraft(null);
            setSubstituteState(null);
            setUrgeDraft(urgeDraft?.shortageId === item.id ? null : { shortageId: item.id, note: '' });
          }}
          onUrgeChange={setUrgeDraft}
          onUrgeSubmit={(e) => void handleUrgeSubmit(e)}
          onUrgeCancel={() => setUrgeDraft(null)}
          onToIssue={(item) => void handleToIssue(item)}
        />
      ))}
    </section>
  );
}
