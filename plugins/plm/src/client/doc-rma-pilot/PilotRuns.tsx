import type { PilotFieldPermissions } from '../../shared/doc-rma-pilot/field-policy';
import React, { useEffect, useState } from 'react';
import { Button, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { Plus } from 'lucide-react';
import {
  calculateFirstPassYield, type PilotBatchRecord, type PilotRunRecord, type PilotRunResult,
} from '../../shared/doc-rma-pilot';
import { errorText } from '../api/feedback';
import type { DocRmaPilotApiClient } from './docRmaPilotApi';
import {
  BORDER_SUBTLE, INPUT_STYLE, LABEL_STYLE, PILOT_STATUS_DOT_COLOR, SURFACE_MUTED, TEXT_MUTED,
} from './docRmaPilotStyles';

export type PilotRunApi = Pick<DocRmaPilotApiClient, 'listPilotRuns' | 'upsertPilotRun' | 'deletePilotRun'>;

interface Props {
  batch: PilotBatchRecord;
  api: PilotRunApi;
  access: PilotFieldPermissions | null;
  onSaved: (result: PilotRunResult) => void;
  onRefresh: () => Promise<void>;
}

function draftFor(run?: PilotRunRecord) {
  const now = new Date();
  return {
    id: run?.id,
    date: run?.run_date ?? new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    built: run ? String(run.built_qty) : '',
    passed: run ? String(run.passed_qty) : '',
    notes: run?.notes ?? '',
  };
}

const line: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6,
};

export function PilotRuns({ batch, api, access, onSaved, onRefresh }: Props) {
  const builtAccess = !batch.voided_at && !!access?.built_qty;
  const passedAccess = !batch.voided_at && !!access?.passed_qty_and_notes;
  const canWrite = builtAccess || passedAccess;
  const canCreate = builtAccess && (passedAccess || batch.run_count > 0 || !batch.passed_qty);
  const [rows, setRows] = useState<PilotRunRecord[] | null>(null);
  const [draft, setDraft] = useState<ReturnType<typeof draftFor> | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    api.listPilotRuns(batch.id).then(
      result => { if (active) setRows(result.rows); },
      err => { if (active) setError(errorText(err, '加载分批投产记录失败')); },
    );
    return () => { active = false; };
  }, [api, batch.id, reload]);

  const built = Number(draft?.built);
  const passed = Number(draft?.passed ?? 0);
  const valid = !!draft?.date && !!draft.built && Number.isInteger(built)
    && Number.isInteger(passed) && passed >= 0 && passed <= built;

  const editingRun = draft?.id ? rows?.find((r) => r.id === draft.id) : undefined;
  const parsedBuiltForPreview = draft && draft.built !== '' && Number.isFinite(built) && built >= 0 ? built : 0;
  const projectedBuilt = !draft
    ? batch.built_qty
    : batch.run_count === 0
      ? parsedBuiltForPreview
      : batch.built_qty - (editingRun?.built_qty ?? 0) + parsedBuiltForPreview;
  const overKitableWarning = !!draft
    && (batch.blocking_shortage_count ?? 0) > 0
    && typeof batch.kitable_qty === 'number'
    && projectedBuilt > batch.kitable_qty;

  async function save() {
    if (!canWrite || saving || (!removing && !draft)) return;
    setError('');
    if (draft && !valid) {
      setError('请填写投产日期和非负整数，本次一次通过数不能大于本次实制数');
      return;
    }
    setSaving(true);
    const target = { pilot_batch_id: batch.id, expected_lock_version: batch.lock_version };
    try {
      const result = draft
        ? await api.upsertPilotRun({
            ...target, id: draft.id, run_date: draft.date, built_qty: built, passed_qty: passed, notes: draft.notes.trim(),
          })
        : await api.deletePilotRun({ ...target, id: removing! });
      onSaved(result);
      await onRefresh();
    } catch (err) {
      setError(errorText(err, '保存分批投产记录失败'));
      if ((err as { status?: number })?.status === 409) await onRefresh();
    } finally {
      setSaving(false);
    }
  }

  function cancel() {
    setDraft(null);
    setRemoving(null);
    setError('');
  }

  return (
    <section aria-label="分批投产记录" style={{ marginTop: 16, display: 'grid', gap: 10, fontSize: 13 }}>
      <div style={line}>
        <strong>分批投产记录</strong>
        {canCreate && rows && !draft && !removing && (
          <Button type="button" size="sm" onClick={() => setDraft(draftFor())}>
            <Plus size={14} aria-hidden="true" />登记本次投产
          </Button>
        )}
      </div>
      <div style={{ backgroundColor: SURFACE_MUTED, padding: 10, borderRadius: 8 }}>
        <div style={line}>
          <span>已实制 {batch.built_qty} / 计划 {batch.planned_qty} 台（{batch.remaining_qty ? `剩余 ${batch.remaining_qty} 台` : '已投满'}）</span>
          <strong>累计直通率 {batch.first_pass_yield.toFixed(1)}%</strong>
        </div>
        <div style={{ marginTop: 8, height: 5, borderRadius: 8, overflow: 'hidden', backgroundColor: 'var(--border)' }}>
          <div style={{ height: '100%', width: `${Math.min(100, batch.built_qty * 100 / batch.planned_qty)}%`,
            backgroundColor: batch.remaining_qty ? 'var(--primary)' : PILOT_STATUS_DOT_COLOR.passed }} />
        </div>
      </div>
      {error && <div role="alert" style={{ color: 'var(--destructive)' }}>{error}</div>}
      {!rows && (error
        ? <Button type="button" size="sm" variant="ghost" onClick={() => setReload(n => n + 1)}>重新加载</Button>
        : <span>正在加载投产记录…</span>)}
      {canWrite && draft && (
        <form onSubmit={event => { event.preventDefault(); void save(); }}
          style={{ display: 'grid', gap: 8, border: BORDER_SUBTLE, padding: 10, borderRadius: 8 }}>
          {!batch.run_count && batch.built_qty > 0 && (
            <span>首次登记会替代主单手填总数。请将已有产量也登记为投产记录。</span>
          )}
          {!builtAccess && <span style={{ color: TEXT_MUTED }}>日期和实制数{access?.readOnlyHints.built_qty}</span>}
          {!passedAccess && <span style={{ color: TEXT_MUTED }}>通过数和备注{access?.readOnlyHints.passed_qty_and_notes}</span>}
          <label style={LABEL_STYLE}>投产日期
            <Input type="date" disabled={!builtAccess} aria-label="投产日期" required style={INPUT_STYLE} value={draft.date}
              onChange={e => setDraft({ ...draft, date: e.target.value })} />
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            <label style={LABEL_STYLE}>本次实制数
              <Input type="number" disabled={!builtAccess} aria-label="本次实制数" required min={0} style={INPUT_STYLE} value={draft.built}
                onChange={e => setDraft({ ...draft, built: e.target.value })} />
            </label>
            <label style={LABEL_STYLE}>本次一次通过数
              <Input type="number" disabled={!passedAccess} aria-label="本次一次通过数" placeholder="选填，默认 0"
                min={0} style={INPUT_STYLE} value={draft.passed}
                onChange={e => setDraft({ ...draft, passed: e.target.value })} />
            </label>
          </div>
          <span>本次直通率 {valid ? `${calculateFirstPassYield(passed, built).toFixed(2)}%` : '—'}</span>
          <Textarea disabled={!passedAccess} aria-label="投产备注" placeholder="投产说明或异常备注，请勿填写个人联系方式" rows={2}
            style={INPUT_STYLE} maxLength={4000} value={draft.notes} onChange={e => setDraft({ ...draft, notes: e.target.value })} />
          {overKitableWarning && (
            <div
              role="status"
              data-testid="pilot-run-over-kitable-warning"
              style={{
                border: '1px solid var(--destructive)',
                borderRadius: 8,
                padding: '8px 10px',
                backgroundColor: SURFACE_MUTED,
                color: 'var(--destructive)',
                fontSize: 12,
                fontWeight: 500,
              }}
            >
              警示：当前存在 {batch.blocking_shortage_count} 项阻塞缺料，预计累计实制 {projectedBuilt} 台已超过当前可齐套数 {batch.kitable_qty} 台（不阻断保存，请确认投产齐套风险）。
            </div>
          )}
          <div style={{ ...line, justifyContent: 'flex-end' }}>
            <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={cancel}>取消</Button>
            <Button type="submit" size="sm" disabled={saving}>保存投产记录</Button>
          </div>
        </form>
      )}
      {rows?.length === 0 && !draft && <span style={{ color: TEXT_MUTED }}>暂无分批投产记录</span>}
      {rows?.map(run => (
        <div key={run.id} style={{ borderTop: BORDER_SUBTLE, paddingTop: 8, display: 'grid', gap: 4 }}>
          <div style={line}>
            <strong>第 {run.run_seq} 次</strong>
            <time style={{ color: TEXT_MUTED }}>{run.run_date}</time>
            {canWrite && !draft && !removing && (
              <div>
                <Button size="sm" type="button" variant="ghost" aria-label={`编辑第 ${run.run_seq} 次投产`}
                  onClick={() => setDraft(draftFor(run))}>编辑</Button>
                {builtAccess && (passedAccess || (!run.passed_qty && !run.notes)) &&
                  <Button size="sm" type="button" variant="ghost" aria-label={`移除第 ${run.run_seq} 次投产`}
                  onClick={() => setRemoving(run.id)}>移除</Button>}
              </div>
            )}
          </div>
          <div style={line}>
            <span>实制 {run.built_qty} 台 · 通过 {run.passed_qty} 台</span>
            <strong style={{ color: run.run_fpy >= 95 ? PILOT_STATUS_DOT_COLOR.passed
              : run.run_fpy >= 85 ? PILOT_STATUS_DOT_COLOR.testing : PILOT_STATUS_DOT_COLOR.hold }}>
              直通率 {run.run_fpy.toFixed(2)}%
            </strong>
          </div>
          {run.notes && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{run.notes}</div>}
          {canWrite && removing === run.id && (
            <div style={line}>
              <span>{rows.length === 1 ? '移除后汇总清零，可手填主单。' : '移除后将重算主单。'}</span>
              <Button size="sm" type="button" variant="ghost" disabled={saving} onClick={cancel}>取消</Button>
              <Button size="sm" type="button" disabled={saving} onClick={() => void save()}>确认移除</Button>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
