import React, { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Button, Textarea } from '@soundworkbench/workbench-kit/patterns';
import type { PilotBatchRecord } from '../../shared/doc-rma-pilot';
import { errorText } from '../api/feedback';
import type { DocRmaPilotApiClient } from './docRmaPilotApi';

interface Props {
  batch: PilotBatchRecord;
  api: Pick<DocRmaPilotApiClient, 'voidPilotBatch'>;
  onSaved: (record: PilotBatchRecord) => void;
  onRefresh: () => Promise<void>;
}

export function PilotBatchVoidDialog({ batch, api, onSaved, onRefresh }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function confirmVoid() {
    if (!reason.trim() || busy) return;
    setBusy(true);
    try {
      const saved = await api.voidPilotBatch({ id: batch.id, expected_lock_version: batch.lock_version, void_reason: reason.trim() });
      setOpen(false);
      onSaved(saved);
      await onRefresh();
    } catch (err) {
      setError(errorText(err, '作废试制批次失败'));
      if ((err as { status?: number }).status === 409) await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => { setReason(''); setError(''); setOpen(true); }}>
        作废
      </Button>
      <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>作废试制批次</DialogTitle>
            <DialogDescription>作废后，{batch.batch_code} 将保留历史记录，停止编辑并从产量和良率统计中排除。</DialogDescription>
          </DialogHeader>
          <label>作废原因
            <Textarea aria-label="作废原因" required rows={3} maxLength={500} value={reason} disabled={busy}
              placeholder="请说明原因，勿填写个人联系方式" onChange={e => setReason(e.target.value)} />
          </label>
          {error && <div role="alert" style={{ color: 'var(--destructive)' }}>{error}</div>}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>取消</Button>
            <Button type="button" variant="destructive" disabled={!reason.trim() || busy} onClick={() => void confirmVoid()}>
              确认作废
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
